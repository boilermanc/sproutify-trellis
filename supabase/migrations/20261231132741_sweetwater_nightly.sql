-- Review-only. No triggers, mail, campaigns, follow-ups or profile writes.
CREATE SCHEMA IF NOT EXISTS private;
GRANT USAGE ON SCHEMA private TO service_role;

CREATE TABLE IF NOT EXISTS private.sw_nightly_runs (
  id uuid PRIMARY KEY DEFAULT extensions.uuid_generate_v4(),
  night date NOT NULL UNIQUE,
  status text NOT NULL DEFAULT 'running' CHECK (status IN ('running','completed','failed')),
  checked integer NOT NULL DEFAULT 0 CHECK (checked BETWEEN 0 AND 80),
  failed integer NOT NULL DEFAULT 0 CHECK (failed BETWEEN 0 AND 80),
  added integer NOT NULL DEFAULT 0 CHECK (added BETWEEN 0 AND 5),
  error text CHECK (error IN ('discovery_unavailable','capture_unavailable','worker_failed','queue_unavailable')),
  started_at timestamptz NOT NULL DEFAULT now(),
  finished_at timestamptz,
  CHECK (status='running' OR checked>=added+failed),
  CHECK ((status='failed') = (error IS NOT NULL)),
  CHECK ((status='running') = (finished_at IS NULL))
);

-- Keep closed rows, including explicit opt-outs. The three identity keys
-- remain reserved regardless of review outcome or changes to draft text.
CREATE TABLE IF NOT EXISTS private.sw_nightly_items (
  id uuid PRIMARY KEY DEFAULT extensions.uuid_generate_v4(),
  night date NOT NULL REFERENCES private.sw_nightly_runs(night),
  domain text NOT NULL UNIQUE,
  email text NOT NULL UNIQUE,
  name_key text NOT NULL UNIQUE CHECK (name_key <> ''),
  report jsonb NOT NULL CHECK (jsonb_typeof(report)='object'),
  subject text NOT NULL CHECK (length(subject) BETWEEN 1 AND 150 AND subject ~ '[^[:space:]]' AND subject !~ '[[:cntrl:]]'),
  body text NOT NULL CHECK (length(body) BETWEEN 1 AND 4000 AND body ~ '[^[:space:]]'),
  status text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','approved','dismissed','suppressed')),
  revision integer NOT NULL DEFAULT 1 CHECK (revision > 0),
  reviewed_by uuid,
  reviewed_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS sw_nightly_report_idx ON private.sw_nightly_items USING gin (report jsonb_path_ops);
CREATE INDEX IF NOT EXISTS sw_nightly_recent_idx ON private.sw_nightly_items(night DESC,created_at DESC);

ALTER TABLE private.sw_nightly_runs ENABLE ROW LEVEL SECURITY;
ALTER TABLE private.sw_nightly_items ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON private.sw_nightly_runs, private.sw_nightly_items FROM PUBLIC, anon, authenticated, service_role;
GRANT SELECT, INSERT, UPDATE ON private.sw_nightly_runs TO service_role;
GRANT SELECT, INSERT ON private.sw_nightly_items TO service_role;
DROP POLICY IF EXISTS sw_nightly_worker ON private.sw_nightly_runs;
CREATE POLICY sw_nightly_worker ON private.sw_nightly_runs FOR ALL TO service_role USING (true) WITH CHECK (true);
DROP POLICY IF EXISTS sw_nightly_worker ON private.sw_nightly_items;
CREATE POLICY sw_nightly_worker ON private.sw_nightly_items FOR ALL TO service_role USING (true) WITH CHECK (true);

-- The calendar date is the local evening, including a delayed run after midnight.
CREATE OR REPLACE FUNCTION private.sw_nightly_night(at_time timestamptz DEFAULT clock_timestamp())
RETURNS date LANGUAGE sql STABLE SET search_path = pg_catalog AS $$
  SELECT CASE WHEN local_time::time >= TIME '21:00' THEN local_time::date
              WHEN local_time::time < TIME '06:00' THEN local_time::date-1 END
  FROM (SELECT at_time AT TIME ZONE 'America/New_York' AS local_time) t
$$;

CREATE OR REPLACE FUNCTION private.sw_nightly_name(company text)
RETURNS text LANGUAGE sql IMMUTABLE STRICT SET search_path = pg_catalog AS $$
  SELECT regexp_replace(regexp_replace(replace(lower(normalize(company,NFKC)), '&','and'),
    '[^[:alnum:]]','','g'), '(llc|incorporated|inc|corporation|corp)$','')
$$;

-- A shared read-only blocklist at candidate selection, insertion, listing and
-- approval. Never treat an unavailable history source as an empty history.
-- Restrict brand history to Sweetwater, alongside global opt-outs and pauses.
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
    ) src;
END;
$$;
REVOKE ALL ON FUNCTION private.sw_nightly_night(timestamptz), private.sw_nightly_name(text),
  private.sw_nightly_exclusions() FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION private.sw_nightly_night(timestamptz), private.sw_nightly_name(text),
  private.sw_nightly_exclusions() TO service_role;

CREATE OR REPLACE FUNCTION public.sw_nightly_claim(p_night date)
RETURNS boolean LANGUAGE plpgsql SECURITY INVOKER SET search_path = pg_catalog AS $$
BEGIN
  IF p_night IS NULL OR p_night IS DISTINCT FROM private.sw_nightly_night() THEN RETURN false; END IF;
  INSERT INTO private.sw_nightly_runs(night) VALUES (p_night) ON CONFLICT (night) DO NOTHING;
  RETURN FOUND;
END;
$$;

CREATE OR REPLACE FUNCTION public.sw_nightly_candidates(p_night date, p_domains text[])
RETURNS text[] LANGUAGE plpgsql SECURITY INVOKER SET search_path = pg_catalog AS $$
BEGIN
  IF p_domains IS NULL OR cardinality(p_domains)>1000 OR EXISTS (
    SELECT 1 FROM unnest(p_domains) AS d WHERE d IS NULL OR length(d)>253 OR d LIKE 'www.%'
      OR d !~ '^([a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?[.])+[a-z]{2,63}$'
  ) THEN RAISE EXCEPTION 'Invalid discovery batch' USING ERRCODE='22023'; END IF;
  IF p_night IS DISTINCT FROM private.sw_nightly_night() OR NOT EXISTS (
    SELECT 1 FROM private.sw_nightly_runs WHERE night=p_night AND status='running' AND added<5
  ) THEN RETURN ARRAY[]::text[]; END IF;
  RETURN ARRAY(
    SELECT d FROM unnest(p_domains) WITH ORDINALITY AS candidates(d,pos)
    WHERE NOT EXISTS (SELECT 1 FROM private.sw_nightly_items i WHERE i.domain=d)
      AND NOT EXISTS (SELECT 1 FROM private.sw_nightly_exclusions() x WHERE x.domain=d)
    GROUP BY d ORDER BY min(pos)
  );
END;
$$;

CREATE OR REPLACE FUNCTION public.sw_nightly_add(p_night date, p_item jsonb)
RETURNS boolean LANGUAGE plpgsql SECURITY INVOKER SET search_path = pg_catalog AS $$
DECLARE
  host text := p_item->>'domain';
  inbox text := p_item->>'email';
  company text := private.sw_nightly_name(p_item->>'name');
  fields text[] := ARRAY['name','domain','category','email','website','contactUrl','capturedAt','summary','subject','body'];
  facts text[] := ARRAY['title','evidence','why','fix'];
BEGIN
  -- Serialize appends against both the nightly limit and the finish operation.
  PERFORM 1 FROM private.sw_nightly_runs WHERE night=p_night AND status='running' AND added<5 FOR UPDATE;
  IF NOT FOUND OR p_night IS DISTINCT FROM private.sw_nightly_night() THEN RETURN false; END IF;
  IF jsonb_typeof(p_item) IS DISTINCT FROM 'object' OR octet_length(p_item::text)>49152
    OR (p_item-fields-'findings') <> '{}'::jsonb
    OR EXISTS (SELECT 1 FROM unnest(fields) f WHERE jsonb_typeof(p_item->f) IS DISTINCT FROM 'string'
      OR p_item->>f !~ '[^[:space:]]')
    OR length(p_item->>'name') NOT BETWEEN 2 AND 160 OR company=''
    OR length(host)>253 OR host LIKE 'www.%' OR host !~ '^([a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?[.])+[a-z]{2,63}$'
    OR p_item->>'category' NOT IN ('landscaping','painting','home improvement')
    OR length(inbox)>254 OR inbox !~ '^(info|office|contact|hello|estimates?|quotes?|sales|services?|team|inquiries|admin|support|bookings|scheduling|reception|projects|request)@[^@]+$'
    OR split_part(inbox,'@',2)<>host OR length(p_item->>'summary')>3000
    OR EXISTS (SELECT 1 FROM unnest(ARRAY[p_item->>'website',p_item->>'contactUrl']) url
      WHERE length(url)>2048 OR url !~ '^https://[a-z0-9.-]+(/[^[:space:]?#\\]*)?$'
        OR regexp_replace(split_part(url,'/',3),'^www[.]','')<>host)
    OR p_item->>'capturedAt' !~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}T[0-9]{2}:[0-9]{2}:[0-9]{2}([.][0-9]+)?Z$'
    OR private.sw_nightly_night((p_item->>'capturedAt')::timestamptz) IS DISTINCT FROM p_night
    OR jsonb_typeof(p_item->'findings') IS DISTINCT FROM 'array'
    OR jsonb_array_length(p_item->'findings') NOT BETWEEN 1 AND 10
    OR EXISTS (SELECT 1 FROM jsonb_array_elements(p_item->'findings') e
      WHERE jsonb_typeof(e)<>'object' OR e-facts<>'{}'::jsonb OR EXISTS (
        SELECT 1 FROM unnest(facts) f WHERE jsonb_typeof(e->f) IS DISTINCT FROM 'string'
          OR length(e->>f)>2000 OR e->>f !~ '[^[:space:]]'))
  THEN RAISE EXCEPTION 'Invalid review item' USING ERRCODE='22023'; END IF;

  IF EXISTS (SELECT 1 FROM private.sw_nightly_exclusions() x WHERE x.domain=host OR x.name_key=company)
    THEN RETURN false; END IF;
  INSERT INTO private.sw_nightly_items(night,domain,email,name_key,report,subject,body)
    VALUES (p_night,host,inbox,company,p_item-ARRAY['domain','email','subject','body'],p_item->>'subject',p_item->>'body')
    ON CONFLICT DO NOTHING;
  IF NOT FOUND THEN RETURN false; END IF;
  UPDATE private.sw_nightly_runs SET added=added+1 WHERE night=p_night;
  RETURN true;
END;
$$;

CREATE OR REPLACE FUNCTION public.sw_nightly_finish(p_night date, p_checked integer, p_failed integer, p_error text)
RETURNS void LANGUAGE plpgsql SECURITY INVOKER SET search_path = pg_catalog AS $$
BEGIN
  UPDATE private.sw_nightly_runs SET status=CASE WHEN p_error IS NULL THEN 'completed' ELSE 'failed' END,
    checked=p_checked, failed=p_failed, error=p_error, finished_at=now()
    WHERE night=p_night AND status='running';
  IF NOT FOUND THEN RAISE EXCEPTION 'Run unavailable' USING ERRCODE='22023'; END IF;
END;
$$;
REVOKE ALL ON FUNCTION public.sw_nightly_claim(date), public.sw_nightly_candidates(date,text[]),
  public.sw_nightly_add(date,jsonb), public.sw_nightly_finish(date,integer,integer,text)
  FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.sw_nightly_claim(date), public.sw_nightly_candidates(date,text[]),
  public.sw_nightly_add(date,jsonb), public.sw_nightly_finish(date,integer,integer,text) TO service_role;

-- The browser cannot supply an actor, branch, recipient, status or report.
-- Validate the live session and single active owner before accessing any item.
CREATE OR REPLACE FUNCTION private.sw_nightly_owner()
RETURNS uuid LANGUAGE plpgsql SECURITY INVOKER SET search_path = pg_catalog AS $$
DECLARE
  owner_id uuid;
  owner_user uuid;
BEGIN
  SELECT id, auth_user_id INTO STRICT owner_id, owner_user FROM public.trellis_users
    WHERE role='owner' AND status='active' FOR SHARE;
  IF owner_user IS NULL OR owner_user IS DISTINCT FROM auth.uid()
    THEN RAISE EXCEPTION 'Owner required'; END IF;
  PERFORM 1 FROM auth.sessions s WHERE s.user_id=owner_user AND s.id=(auth.jwt()->>'session_id')::uuid
    AND coalesce((to_jsonb(s)->>'not_after')::timestamptz,'infinity')>clock_timestamp() FOR SHARE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Session required'; END IF;
  RETURN owner_id;
EXCEPTION WHEN OTHERS THEN
  RAISE EXCEPTION 'Active Trellis owner session required' USING ERRCODE='42501';
END;
$$;
REVOKE ALL ON FUNCTION private.sw_nightly_owner() FROM PUBLIC, anon, authenticated, service_role;

CREATE OR REPLACE FUNCTION private.sw_nightly_queue()
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $$
DECLARE
  latest private.sw_nightly_runs%ROWTYPE;
  result jsonb;
BEGIN
  PERFORM private.sw_nightly_owner();
  SELECT * INTO latest FROM private.sw_nightly_runs ORDER BY night DESC LIMIT 1;
  IF NOT FOUND THEN RETURN jsonb_build_object('run',NULL,'items','[]'::jsonb); END IF;
  IF latest.status='running' AND latest.night IS DISTINCT FROM private.sw_nightly_night() THEN
    latest.status := 'failed';
    latest.error := 'worker_failed';
  END IF;

  -- Recheck new opt-outs and prior contact even for previously approved copy.
  WITH history AS MATERIALIZED (
    SELECT * FROM private.sw_nightly_items WHERE status<>'pending'
      ORDER BY night DESC,created_at DESC LIMIT 100
  ), visible AS (
    SELECT * FROM private.sw_nightly_items WHERE status='pending'
    UNION ALL SELECT * FROM history
  ), exclusions AS MATERIALIZED (SELECT * FROM private.sw_nightly_exclusions()),
  reviewed AS (
    SELECT v.*, (v.status='suppressed' OR EXISTS (
      SELECT 1 FROM exclusions x WHERE x.domain=v.domain OR x.name_key=v.name_key
    )) AS blocked FROM visible v
  )
  SELECT jsonb_agg(report || jsonb_build_object(
    'id',id,'night',night,'revision',revision,'domain',domain,
    'status',CASE WHEN blocked THEN 'suppressed' ELSE status END,
    'email',CASE WHEN blocked THEN '' ELSE email END,
    'contactUrl',CASE WHEN blocked THEN '' ELSE report->>'contactUrl' END,
    'subject',CASE WHEN blocked THEN '' ELSE subject END,
    'body',CASE WHEN blocked THEN '' ELSE body END
  ) ORDER BY night DESC,created_at DESC,id) INTO result FROM reviewed;
  RETURN jsonb_build_object('run',jsonb_build_object('night',latest.night,'status',latest.status,
    'checked',latest.checked,'failed',latest.failed,'added',latest.added,'error',latest.error),
    'items',coalesce(result,'[]'::jsonb));
END;
$$;

CREATE OR REPLACE FUNCTION private.sw_nightly_review(p_id uuid, p_revision integer, p_action text,
  p_subject text, p_body text)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $$
DECLARE
  reviewer uuid := private.sw_nightly_owner();
  item private.sw_nightly_items%ROWTYPE;
BEGIN
  SELECT * INTO item FROM private.sw_nightly_items WHERE id=p_id FOR UPDATE;
  IF NOT FOUND OR item.revision IS DISTINCT FROM p_revision THEN
    RAISE EXCEPTION 'Review changed. Refresh and retry.' USING ERRCODE='40001';
  END IF;
  IF p_action IS NULL OR p_action NOT IN ('save','approve','dismiss','suppress')
    OR item.status='suppressed' OR (item.status='dismissed' AND p_action<>'suppress')
    OR (p_action='approve' AND (item.status<>'pending' OR p_subject IS DISTINCT FROM item.subject
      OR p_body IS DISTINCT FROM item.body))
    OR (p_action='save' AND (p_subject IS NULL OR p_body IS NULL OR length(p_subject)>150
      OR p_subject !~ '[^[:space:]]' OR p_subject ~ '[[:cntrl:]]' OR length(p_body)>4000 OR p_body !~ '[^[:space:]]'))
  THEN RAISE EXCEPTION 'Invalid review action' USING ERRCODE='22023'; END IF;

  IF p_action IN ('save','approve') AND EXISTS (
    SELECT 1 FROM private.sw_nightly_exclusions() x WHERE x.domain=item.domain OR x.name_key=item.name_key
  ) THEN RAISE EXCEPTION 'Prospect no longer eligible' USING ERRCODE='22023'; END IF;

  UPDATE private.sw_nightly_items SET
    subject=CASE WHEN p_action='save' THEN p_subject ELSE subject END,
    body=CASE WHEN p_action='save' THEN p_body ELSE body END,
    status=CASE p_action WHEN 'save' THEN 'pending' WHEN 'approve' THEN 'approved'
      WHEN 'dismiss' THEN 'dismissed' WHEN 'suppress' THEN 'suppressed' END,
    revision=revision+1, reviewed_by=reviewer, reviewed_at=now()
    WHERE id=p_id;
END;
$$;

-- PostgREST only exposes these invoker wrappers. The two private functions
-- independently require the owner check, even if invoked directly.
CREATE OR REPLACE FUNCTION public.sw_nightly_queue()
RETURNS jsonb LANGUAGE sql SECURITY INVOKER SET search_path = pg_catalog
RETURN private.sw_nightly_queue();

CREATE OR REPLACE FUNCTION public.sw_nightly_review(p_id uuid, p_revision integer, p_action text,
  p_subject text, p_body text)
RETURNS void LANGUAGE sql SECURITY INVOKER SET search_path = pg_catalog
RETURN private.sw_nightly_review(p_id,p_revision,p_action,p_subject,p_body);

REVOKE ALL ON FUNCTION private.sw_nightly_queue(), public.sw_nightly_queue(),
  private.sw_nightly_review(uuid,integer,text,text,text), public.sw_nightly_review(uuid,integer,text,text,text)
  FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION private.sw_nightly_queue(), public.sw_nightly_queue(),
  private.sw_nightly_review(uuid,integer,text,text,text), public.sw_nightly_review(uuid,integer,text,text,text)
  TO authenticated;
NOTIFY pgrst, 'reload schema';
