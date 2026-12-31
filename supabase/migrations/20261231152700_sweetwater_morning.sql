-- Keep only the public domain, trade and first screening result for each
-- selection. This history is separate from draft identities and exclusions.
CREATE OR REPLACE FUNCTION private.sw_nightly_valid_outcomes(
  items jsonb, run_status text, n_checked integer, n_failed integer, n_added integer
)
RETURNS boolean LANGUAGE plpgsql IMMUTABLE STRICT SECURITY INVOKER SET search_path = pg_catalog AS $$
DECLARE
  item jsonb;
  host text;
  seen text[] := ARRAY[]::text[];
  attempted integer := 0;
  unavailable integer := 0;
  queued integer := 0;
  incomplete integer := 0;
BEGIN
  IF jsonb_typeof(items) <> 'array' THEN RETURN false; END IF;
  IF jsonb_array_length(items) > 5 THEN RETURN false; END IF;
  FOR item IN SELECT value FROM jsonb_array_elements(items) LOOP
    IF jsonb_typeof(item) <> 'object' THEN RETURN false; END IF;
    IF jsonb_typeof(item->'domain') IS DISTINCT FROM 'string'
      OR jsonb_typeof(item->'category') IS DISTINCT FROM 'string'
      OR jsonb_typeof(item->'reason') IS DISTINCT FROM 'string'
      OR item - ARRAY['domain','category','reason'] <> '{}'::jsonb
      OR item->>'category' NOT IN ('landscaping','painting','home improvement')
      OR item->>'reason' NOT IN ('excluded','unavailable','invalid','restricted','franchise',
                                 'trade','area','inbox','ownership','name','noFinding','duplicate','queued','incomplete')
    THEN RETURN false; END IF;
    host := item->>'domain';
    IF length(host) > 253 OR host LIKE 'www.%' OR host = ANY(seen)
      OR host !~ '^([a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?[.])+[a-z]{2,63}$'
    THEN RETURN false; END IF;
    seen := array_append(seen, host);
    IF item->>'reason' NOT IN ('excluded','incomplete') THEN attempted := attempted + 1; END IF;
    CASE item->>'reason'
      WHEN 'unavailable' THEN unavailable := unavailable + 1;
      WHEN 'queued' THEN queued := queued + 1;
      WHEN 'incomplete' THEN incomplete := incomplete + 1;
      ELSE NULL;
    END CASE;
  END LOOP;
  -- On a failure the worker may have lost a response after an insert, or
  -- stopped partway through a visit. Incomplete rows cover both cases.
  RETURN run_status IN ('completed','failed') AND (incomplete=0 OR run_status='failed')
    AND n_failed=unavailable AND n_checked BETWEEN attempted AND attempted+incomplete
    AND n_added BETWEEN queued AND queued+incomplete;
END;
$$;
REVOKE ALL ON FUNCTION private.sw_nightly_valid_outcomes(jsonb,text,integer,integer,integer)
  FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION private.sw_nightly_valid_outcomes(jsonb,text,integer,integer,integer) TO service_role;

-- NULL distinguishes unfinished or legacy runs from a search with no selections.
ALTER TABLE private.sw_nightly_runs ADD COLUMN IF NOT EXISTS outcomes jsonb
  CONSTRAINT sw_nightly_outcomes_check CHECK (
    outcomes IS NULL OR private.sw_nightly_valid_outcomes(outcomes,status,checked,failed,added)
  );
CREATE INDEX IF NOT EXISTS sw_nightly_outcomes_idx
  ON private.sw_nightly_runs USING gin (outcomes jsonb_path_ops);

-- Leave the original four-argument function available for in-flight workers.
CREATE OR REPLACE FUNCTION public.sw_nightly_finish_v2(
  p_night date, p_checked integer, p_failed integer, p_error text, p_outcomes jsonb
) RETURNS void LANGUAGE plpgsql SECURITY INVOKER SET search_path = pg_catalog AS $$
BEGIN
  IF p_outcomes IS NULL OR p_checked NOT BETWEEN 0 AND 5 OR p_failed NOT BETWEEN 0 AND p_checked
    THEN RAISE EXCEPTION 'Invalid nightly result' USING ERRCODE='22023'; END IF;
  UPDATE private.sw_nightly_runs
    SET status=CASE WHEN p_error IS NULL THEN 'completed' ELSE 'failed' END,
        checked=p_checked, failed=p_failed, error=p_error, outcomes=p_outcomes, finished_at=now()
    WHERE night=p_night AND status='running';
  IF NOT FOUND THEN RAISE EXCEPTION 'Run unavailable' USING ERRCODE='22023'; END IF;
END;
$$;

-- The service supplies its configured destination solely to recheck suppressions.
-- Never return or persist the address, and fail closed if the check is unavailable.
CREATE OR REPLACE FUNCTION public.sw_morning_digest(p_night date, p_recipient text)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY INVOKER SET search_path = pg_catalog AS $$
BEGIN
  IF p_recipient IS NULL OR p_recipient !~ '^[^@[:space:]]+@[^@[:space:]]+[.][^@[:space:]]+$'
    OR EXISTS (SELECT 1 FROM public.email_suppressions s WHERE lower(btrim(s.email))=lower(p_recipient))
  THEN RAISE EXCEPTION 'Digest unavailable' USING ERRCODE='42501'; END IF;
  RETURN (SELECT jsonb_build_object('night',night,'status',status,'checked',checked,
                            'failed',failed,'added',added,'outcomes',outcomes)
    FROM private.sw_nightly_runs WHERE night=p_night);
END;
$$;
REVOKE ALL ON FUNCTION public.sw_nightly_finish_v2(date,integer,integer,text,jsonb), public.sw_morning_digest(date,text)
  FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.sw_nightly_finish_v2(date,integer,integer,text,jsonb), public.sw_morning_digest(date,text)
  TO service_role;
NOTIFY pgrst, 'reload schema';
