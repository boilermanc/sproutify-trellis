-- Extend only the per-brand artwork allowlists. Existing pins and review
-- decisions stay intact. The worker and review UI gate new artwork by day.
CREATE OR REPLACE FUNCTION private.autopilot_agency_trace(slug text, trace jsonb, held boolean)
RETURNS boolean LANGUAGE plpgsql IMMUTABLE SET search_path=pg_catalog AS $trace$
DECLARE
  entry jsonb;
  score jsonb;
  mean integer;
  lowest integer;
BEGIN
  IF jsonb_typeof(trace) IS DISTINCT FROM 'object' OR length(trace::text)>12000 THEN RETURN false; END IF;
  IF held THEN
    RETURN trace-'hold'='{}'::jsonb AND jsonb_typeof(trace->'hold') IS NOT DISTINCT FROM 'string'
      AND length(btrim(trace->>'hold')) BETWEEN 1 AND 300;
  END IF;
  IF NOT (trace ?& ARRAY['ideas','drafts','idea','draft','art','editor','score'])
    OR trace-ARRAY['ideas','drafts','idea','draft','art','editor','score']<>'{}'::jsonb
    OR jsonb_typeof(trace->'editor')<>'string' OR length(btrim(trace->>'editor')) NOT BETWEEN 1 AND 300
    OR jsonb_typeof(trace->'score')<>'number' OR trace->>'score' !~ '^([0-9]{1,2}|100)$'
    OR jsonb_typeof(trace->'idea')<>'number' OR trace->>'idea' !~ '^[0-4]$'
    OR jsonb_typeof(trace->'draft')<>'number' OR trace->>'draft' !~ '^[0-2]$'
    OR jsonb_typeof(trace->'ideas')<>'array' OR jsonb_array_length(trace->'ideas')<>5
    OR jsonb_typeof(trace->'drafts')<>'array' OR jsonb_array_length(trace->'drafts')<>3
    OR jsonb_typeof(trace->'art')<>'string'
    THEN RETURN false; END IF;
  IF trace->'ideas'->((trace->>'idea')::integer)->'eligible' IS DISTINCT FROM 'true'::jsonb
    OR trace->'drafts'->((trace->>'draft')::integer)->'eligible' IS DISTINCT FROM 'true'::jsonb
    OR (trace->>'art'<>'type' AND NOT CASE slug
      WHEN 'atlurbanfarms' THEN trace->>'art' IN ('transplant','greenhouse','seedlings','propagation','entrance')
      WHEN 'rekkrd' THEN trace->>'art' IN ('headphones','needle','shelf','cleaning','screen-spins','screen-gear','screen-wantlist')
      WHEN 'rejoice' THEN trace->>'art' IN ('table','dawn','prayer','path','screen-feelings','screen-notes','screen-library')
      WHEN 'frontageiq' THEN trace->>'art' IN ('boundary','estimate','terrain','drainage','utilities')
      WHEN '247-morning-brief' THEN trace->>'art' IN ('weather','meeting','commute','trail','records')
      WHEN 'sweetwater-technology' THEN trace->>'art' IN ('phone','measure','intake','notes','estimate-form','calendar')
      WHEN 'pera' THEN trace->>'art' IN ('kitchen','dance','marbles','photo','postcard','concept')
      ELSE false END)
    THEN RETURN false; END IF;
  FOR entry IN SELECT value FROM jsonb_array_elements((trace->'ideas')||(trace->'drafts')) LOOP
    IF jsonb_typeof(entry)<>'object' OR NOT (entry ?& ARRAY['label','scores','reason','eligible'])
      OR entry-ARRAY['label','scores','reason','eligible']<>'{}'::jsonb
      OR jsonb_typeof(entry->'eligible')<>'boolean'
      OR jsonb_typeof(entry->'label')<>'string' OR length(btrim(entry->>'label')) NOT BETWEEN 1 AND 200
      OR jsonb_typeof(entry->'reason')<>'string' OR length(btrim(entry->>'reason')) NOT BETWEEN 1 AND 300
      OR jsonb_typeof(entry->'scores')<>'array' OR jsonb_array_length(entry->'scores')<>3
      THEN RETURN false; END IF;
    FOR score IN SELECT value FROM jsonb_array_elements(entry->'scores') LOOP
      IF jsonb_typeof(score)<>'number' OR score::text !~ '^([0-9]{1,2}|100)$' THEN RETURN false; END IF;
    END LOOP;
  END LOOP;
  -- Independent vetoes cannot be erased by an optimistic total.
  FOR entry IN SELECT * FROM (VALUES
      (trace->'ideas'->((trace->>'idea')::integer)),
      (trace->'drafts'->((trace->>'draft')::integer))) winners(choice)
  LOOP
    SELECT round(avg(value::integer)),min(value::integer) INTO mean,lowest
      FROM jsonb_array_elements_text(entry->'scores');
    IF lowest<65 OR mean<85 OR (entry=trace->'drafts'->((trace->>'draft')::integer)
      AND mean<>(trace->>'score')::integer) THEN RETURN false; END IF;
  END LOOP;
  RETURN true;
END;
$trace$;
REVOKE ALL ON FUNCTION private.autopilot_agency_trace(text,jsonb,boolean) FROM PUBLIC,anon,authenticated,service_role;
