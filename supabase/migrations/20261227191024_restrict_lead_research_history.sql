-- One atomic, metadata-only change. The master schema also runs on installations
-- without the optional Manus tables. Do not create or backfill history here.
DO $history$
DECLARE
  sweetwater_id uuid;
  prior_rule text;
BEGIN
  IF to_regclass('public.lead_research') IS NULL THEN
    RETURN;
  END IF;

  LOCK TABLE public.lead_research IN ACCESS EXCLUSIVE MODE NOWAIT;
  IF EXISTS (
    SELECT 1 FROM pg_catalog.pg_policy
    WHERE polrelid = 'public.lead_research'::regclass
      AND polname <> 'lead_research_read' AND polcmd IN ('r', '*')
  ) THEN
    RAISE EXCEPTION 'Unexpected lead research read policy. Review before replacing access.';
  END IF;

  -- Pin the portal to the verified branch at installation. A later schema
  -- stamp must not silently follow a transferred slug.
  LOCK TABLE public.branches IN SHARE MODE NOWAIT;
  SELECT id INTO STRICT sweetwater_id FROM public.branches WHERE slug = 'sweetwater-technology';
  SELECT pg_get_expr(polqual, polrelid) INTO prior_rule FROM pg_catalog.pg_policy
    WHERE polrelid = 'public.lead_research'::regclass AND polname = 'lead_research_read';
  IF prior_rule IS NOT NULL AND prior_rule <> 'true'
    AND strpos(prior_rule, quote_literal(sweetwater_id::text)) = 0
  THEN
    RAISE EXCEPTION 'Review the existing history policy and Sweetwater branch identity';
  END IF;

  ALTER TABLE public.lead_research ENABLE ROW LEVEL SECURITY;
  REVOKE ALL ON TABLE public.lead_research FROM PUBLIC, anon, authenticated;
  GRANT SELECT ON TABLE public.lead_research TO authenticated;
  DROP POLICY IF EXISTS lead_research_read ON public.lead_research;

  -- Run as the caller so the existing self-membership and MFA policies apply.
  -- Require the original branch and profile to agree with the current lead.
  EXECUTE format($policy$
    CREATE POLICY lead_research_read ON public.lead_research
    FOR SELECT TO authenticated USING (
      (SELECT auth.uid()) IS NOT NULL
      AND (SELECT auth.jwt()->>'role') = 'authenticated'
      AND coalesce((SELECT auth.jwt()->>'is_anonymous'), 'false') = 'false'
      AND EXISTS (
        SELECT 1 FROM public.leads l
        JOIN public.branches b ON b.id = l.branch_id AND b.is_active
        WHERE l.id = lead_research.lead_id
          AND l.branch_id = lead_research.branch_id
          AND l.profile_id IS NOT DISTINCT FROM lead_research.profile_id
          AND (
            EXISTS (
              SELECT 1 FROM public.trellis_users u
              WHERE u.auth_user_id = (SELECT auth.uid()) AND u.status = 'active'
                AND (u.role IN ('owner', 'admin') OR (u.role = 'operator' AND EXISTS (
                  SELECT 1 FROM public.trellis_user_branches a
                  WHERE a.trellis_user_id = u.id AND a.branch_id = b.id
                    AND a.branch_role IN ('lead', 'member')
                )))
            )
            OR (
              b.id = %L::uuid AND b.slug = 'sweetwater-technology'
              AND NOT EXISTS (
                SELECT 1 FROM public.trellis_users u WHERE u.auth_user_id = (SELECT auth.uid())
              )
              AND (SELECT public.sw_signalscout_can_access()) IS TRUE
            )
          )
      )
    )
  $policy$, sweetwater_id);

  -- Reject unexpected inherited or column-level grants without touching workers.
  IF has_table_privilege('anon', 'public.lead_research', 'SELECT, INSERT, UPDATE, DELETE, TRUNCATE, REFERENCES, TRIGGER')
    OR has_any_column_privilege('anon', 'public.lead_research', 'SELECT, INSERT, UPDATE, REFERENCES')
    OR has_table_privilege('authenticated', 'public.lead_research', 'INSERT, UPDATE, DELETE, TRUNCATE, REFERENCES, TRIGGER')
    OR has_any_column_privilege('authenticated', 'public.lead_research', 'INSERT, UPDATE, REFERENCES')
    OR NOT has_table_privilege('service_role', 'public.lead_research', 'SELECT')
    OR NOT has_table_privilege('service_role', 'public.lead_research', 'INSERT')
    OR NOT has_table_privilege('service_role', 'public.lead_research', 'UPDATE')
    OR NOT EXISTS (SELECT 1 FROM pg_catalog.pg_roles WHERE rolname = 'service_role' AND rolbypassrls)
  THEN
    RAISE EXCEPTION 'Unexpected lead research grants or worker role';
  END IF;
END
$history$;
