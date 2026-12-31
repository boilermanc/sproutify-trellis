-- Manual decisions refer to an existing saved outcome. No site content,
-- profile, email address or synthetic draft is required for a broken site.
CREATE TABLE IF NOT EXISTS private.sw_nightly_resolutions (
  id uuid PRIMARY KEY DEFAULT extensions.uuid_generate_v4(),
  domain text NOT NULL UNIQUE,
  night date NOT NULL REFERENCES private.sw_nightly_runs(night),
  action text NOT NULL CHECK (action IN ('dismiss','suppress')),
  reviewed_by uuid NOT NULL,
  reviewed_at timestamptz NOT NULL DEFAULT now()
);
ALTER TABLE private.sw_nightly_resolutions ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON private.sw_nightly_resolutions FROM PUBLIC, anon, authenticated, service_role;
GRANT SELECT ON private.sw_nightly_resolutions TO service_role;
DROP POLICY IF EXISTS sw_resolution_worker ON private.sw_nightly_resolutions;
CREATE POLICY sw_resolution_worker ON private.sw_nightly_resolutions FOR SELECT TO service_role USING (true);

-- Extend the existing exclusion source used by preflight, draft creation
-- and approval. Both dispositions reserve their domain permanently.
CREATE OR REPLACE FUNCTION private.sw_nightly_exclusions()
RETURNS TABLE(domain text, name_key text) LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog AS $$
DECLARE
  branch_keys text[];
BEGIN
  -- Campaign Builder uses branch slugs, with older domain/UUID variants.
  -- Hub-native profile sources can also use the hub:<slug> identifier.
  SELECT ARRAY[b.slug,b.id::text,'hub:'||b.slug,'sweetwater.technology','sweetwatertechnology','Sweetwater Technology']
    INTO STRICT branch_keys FROM public.branches b
    WHERE b.slug='sweetwater-technology' AND b.is_active IS TRUE;
  RETURN QUERY
    WITH sweetwater_campaigns AS (
      SELECT c.id FROM public.campaigns c WHERE c.branches ?| branch_keys
    )
    SELECT regexp_replace(lower(btrim(src.host)), '^www[.]|[.]$', '', 'g'), private.sw_nightly_name(src.company)
    FROM (
      SELECT split_part(s.email,'@',2) AS host, NULL::text AS company FROM public.email_suppressions s
        WHERE s.scope='global' OR s.scope=ANY(branch_keys)
      UNION ALL SELECT split_part(p.email,'@',2), NULL FROM public.profiles p
        WHERE p.branches ?| branch_keys OR p.branch_consent ?| branch_keys
           OR p.status IS DISTINCT FROM 'active' OR p.is_subscribed IS NOT TRUE OR p.marketing_pause IS NOT FALSE
      UNION ALL SELECT split_part(s.email,'@',2), NULL FROM public.campaign_sends s
        JOIN sweetwater_campaigns c ON c.id=s.campaign_id
      UNION ALL SELECT split_part(r.email,'@',2), NULL FROM public.campaign_recipients r
        JOIN sweetwater_campaigns c ON c.id=r.campaign_id
      UNION ALL SELECT split_part(p.email,'@',2), NULL FROM public.leads l
        JOIN public.branches b ON b.id=l.branch_id AND b.slug='sweetwater-technology'
        JOIN public.profiles p ON p.id=l.profile_id
      UNION ALL SELECT split_part(m.recipient_email,'@',2), NULL FROM public.lead_email_messages m
        JOIN public.leads l ON l.id=m.lead_id
        JOIN public.branches b ON b.id=l.branch_id AND b.slug='sweetwater-technology'
      UNION ALL SELECT split_part(i.email,'@',2), i.context->>'business' FROM public.sweetwater_inquiries i
        WHERE i.is_test IS FALSE
      UNION ALL SELECT split_part(a.email,'@',2), NULL FROM public.sw_client_accounts a
      UNION ALL SELECT NULL, e.client FROM public.sw_portal_engagements e
      UNION ALL SELECT substring(s.website FROM '^https?://([^/:?#]+)'), s.name FROM public.sw_signalscout_prospects s
      UNION ALL SELECT a.domain, a.business FROM public.sw_ai_visibility_audits a WHERE a.is_owner_test IS FALSE
      UNION ALL SELECT split_part(a.email,'@',2), NULL FROM public.sw_ai_visibility_audits a WHERE a.is_owner_test IS FALSE
      UNION ALL SELECT r.domain, NULL FROM private.sw_nightly_resolutions r
    ) src;
END;
$$;
REVOKE ALL ON FUNCTION private.sw_nightly_exclusions() FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION private.sw_nightly_exclusions() TO service_role;

-- Pick the latest recorded outcome before filtering so an old unavailable
-- site cannot resurface after a later exclusion, restriction or no finding.
CREATE OR REPLACE FUNCTION private.sw_nightly_manual()
RETURNS TABLE(night date, domain text, category text, reason text)
LANGUAGE sql STABLE SECURITY INVOKER SET search_path = pg_catalog AS $$
  WITH latest AS (
    SELECT DISTINCT ON (o->>'domain')
      r.night, o->>'domain' AS domain, o->>'category' AS category, o->>'reason' AS reason
    FROM private.sw_nightly_runs r CROSS JOIN LATERAL jsonb_array_elements(r.outcomes) AS o
    ORDER BY o->>'domain', r.night DESC
  ), exclusions AS MATERIALIZED (SELECT x.domain FROM private.sw_nightly_exclusions() x)
  SELECT l.night, l.domain, l.category, l.reason
  FROM latest l
  WHERE l.reason IN ('unavailable','invalid','franchise','area','inbox','ownership','name')
    AND NOT EXISTS (SELECT 1 FROM private.sw_nightly_items i WHERE i.domain=l.domain)
    AND NOT EXISTS (SELECT 1 FROM exclusions x WHERE x.domain=l.domain)
$$;
REVOKE ALL ON FUNCTION private.sw_nightly_manual() FROM PUBLIC, anon, authenticated, service_role;

CREATE OR REPLACE FUNCTION private.sw_nightly_review_queue()
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $$
DECLARE
  drafts jsonb;
  pending jsonb;
BEGIN
  -- The existing private queue verifies the active owner and session first.
  drafts := private.sw_nightly_queue();
  SELECT jsonb_agg(to_jsonb(m) ORDER BY (m.reason='unavailable') DESC, m.night DESC, m.domain)
    INTO pending FROM private.sw_nightly_manual() m;
  RETURN drafts || jsonb_build_object('needsReview', coalesce(pending,'[]'::jsonb));
END;
$$;

CREATE OR REPLACE FUNCTION private.sw_nightly_resolve(p_night date, p_domain text, p_action text)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $$
DECLARE
  reviewer uuid := private.sw_nightly_owner();
BEGIN
  IF p_action IS NULL OR p_action NOT IN ('dismiss','suppress') OR p_night IS NULL OR p_domain IS NULL
    THEN RAISE EXCEPTION 'Invalid review action' USING ERRCODE='22023'; END IF;
  -- Serialize with sw_nightly_add before rechecking the current outcome.
  PERFORM 1 FROM private.sw_nightly_runs WHERE status='running' FOR UPDATE;
  INSERT INTO private.sw_nightly_resolutions(night,domain,action,reviewed_by)
    SELECT m.night,m.domain,p_action,reviewer FROM private.sw_nightly_manual() m
    WHERE m.night=p_night AND m.domain=p_domain
    ON CONFLICT (domain) DO NOTHING;
  IF NOT FOUND THEN RAISE EXCEPTION 'Review changed. Refresh and retry.' USING ERRCODE='40001'; END IF;
END;
$$;

CREATE OR REPLACE FUNCTION public.sw_nightly_queue()
RETURNS jsonb LANGUAGE sql SECURITY INVOKER SET search_path = pg_catalog
RETURN private.sw_nightly_review_queue();

CREATE OR REPLACE FUNCTION public.sw_nightly_resolve(p_night date, p_domain text, p_action text)
RETURNS void LANGUAGE sql SECURITY INVOKER SET search_path = pg_catalog
RETURN private.sw_nightly_resolve(p_night,p_domain,p_action);

REVOKE ALL ON FUNCTION private.sw_nightly_review_queue(), public.sw_nightly_queue(),
  private.sw_nightly_resolve(date,text,text), public.sw_nightly_resolve(date,text,text)
  FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION private.sw_nightly_review_queue(), public.sw_nightly_queue(),
  private.sw_nightly_resolve(date,text,text), public.sw_nightly_resolve(date,text,text)
  TO authenticated;
NOTIFY pgrst, 'reload schema';
