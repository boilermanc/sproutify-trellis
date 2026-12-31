-- Reuse the discovery timer, fixed worker endpoint, pause switch and protected
-- review queue. A comparison never enters the queue. The original discovery
-- ledger and all existing editorial decisions are immutable to this workflow.
CREATE TABLE IF NOT EXISTS private.autopilot_agency_runs (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  day date NOT NULL UNIQUE,
  mode text NOT NULL CHECK (mode IN ('daily','comparison')),
  status text NOT NULL CHECK (status IN ('requested','claimed','finished','failed')),
  request_id bigint,
  nonce_hash bytea,
  requested_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  expires_at timestamptz NOT NULL,
  claimed_at timestamptz,
  finished_at timestamptz,
  branches jsonb NOT NULL CHECK (jsonb_typeof(branches)='object'),
  progress jsonb NOT NULL DEFAULT '{}'::jsonb CHECK (jsonb_typeof(progress)='object'),
  usage jsonb,
  traces jsonb NOT NULL DEFAULT '{}'::jsonb CHECK (jsonb_typeof(traces)='object'),
  items jsonb NOT NULL DEFAULT '[]'::jsonb CHECK (jsonb_typeof(items)='array'),
  created_count integer CHECK (created_count BETWEEN 0 AND 10),
  CHECK ((status='requested')=(nonce_hash IS NOT NULL)),
  CHECK (mode='comparison' OR items='[]'::jsonb)
);
ALTER TABLE private.autopilot_agency_runs ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON private.autopilot_agency_runs FROM PUBLIC,anon,authenticated,service_role;
CREATE INDEX IF NOT EXISTS autopilot_agency_audit_idx ON private.autopilot_agency_runs
  USING gin (branches jsonb_path_ops,progress jsonb_path_ops,usage jsonb_path_ops,traces jsonb_path_ops,items jsonb_path_ops);

-- Once the agency has claimed a day, neither manual preparation nor the
-- library timer may silently replace an editorial hold or a failed run.
CREATE OR REPLACE FUNCTION private.autopilot_catalog()
RETURNS jsonb LANGUAGE sql STABLE SET search_path=pg_catalog AS $catalog$
  SELECT coalesce(jsonb_agg(jsonb_build_object(
    'brand',idea->>'brand','position',idea->'position','topicId',idea->>'topicId',
    'channel',v.channel,'question',idea->>'question','source',idea->'source',
    'caption',v.caption,'card',(idea->'card') || jsonb_build_object(
      'id',(idea->>'topicId') || '_' || v.channel,'caption',v.caption)
  )), '[]'::jsonb)
  FROM private.autopilot_sources s
  CROSS JOIN LATERAL jsonb_array_elements(s.content) AS e(idea)
  CROSS JOIN LATERAL (VALUES
    ('facebook',(idea->>'question') || E'\n\n' || (idea->>'answer')),
    ('instagram',idea->>'instagram')
  ) v(channel,caption)
  WHERE s.singleton AND v.caption IS NOT NULL AND NOT EXISTS (
    SELECT FROM private.autopilot_agency_runs r
    WHERE r.day=(clock_timestamp() AT TIME ZONE 'America/New_York')::date AND r.mode='daily')
$catalog$;
REVOKE ALL ON FUNCTION private.autopilot_catalog() FROM PUBLIC,anon,authenticated,service_role;

-- The one-off shadow comparison shares its day's budget with the seven
-- already recorded calls. Never assign the previous run a new nonce.
CREATE OR REPLACE FUNCTION private.autopilot_agency_budget(d date, run_mode text, calls integer)
RETURNS boolean LANGUAGE plpgsql STABLE SET search_path=pg_catalog AS $budget$
DECLARE
  previous private.autopilot_discovery_runs%ROWTYPE;
BEGIN
  IF calls IS NULL OR calls NOT BETWEEN 1 AND 42 OR calls*5800>250000 THEN RETURN false; END IF;
  SELECT * INTO previous FROM private.autopilot_discovery_runs WHERE day=d;
  IF run_mode='daily' THEN RETURN NOT FOUND; END IF;
  RETURN coalesce(run_mode='comparison' AND d=date '2026-12-31' AND calls=35
    AND previous.status='finished' AND previous.created_count=10
    AND previous.usage->>'model'='gemini-3.1-flash-lite'
    AND previous.usage->'calls'='7'::jsonb
    AND jsonb_typeof(previous.usage->'estimatedMicros')='number'
    AND previous.usage->>'estimatedMicros' ~ '^[0-9]{1,6}$'
    AND (previous.usage->>'estimatedMicros')::integer+calls*5800<=250000
    AND (SELECT count(*)=1 AND bool_and(active IS FALSE) FROM cron.job
         WHERE jobname='trellis-autopilot-delivery'),false);
END;
$budget$;
REVOKE ALL ON FUNCTION private.autopilot_agency_budget(date,text,integer) FROM PUBLIC,anon,authenticated,service_role;

CREATE OR REPLACE FUNCTION private.autopilot_agency_request(run_mode text)
RETURNS void LANGUAGE plpgsql SET search_path=pg_catalog AS $request$
DECLARE
  today date;
  run_id uuid;
  nonce text;
  req bigint;
  scope_ids jsonb;
  calls integer;
BEGIN
  PERFORM 1 FROM private.autopilot_control WHERE singleton AND NOT paused FOR UPDATE;
  IF NOT FOUND OR NOT private.autopilot_discovery_active() THEN RETURN; END IF;
  today := (clock_timestamp() AT TIME ZONE 'America/New_York')::date;
  IF EXISTS (SELECT FROM private.autopilot_agency_runs r WHERE r.day=today) THEN RETURN; END IF;
  SELECT jsonb_object_agg(b.brand,b.branch_id), count(*) * CASE WHEN run_mode='daily' THEN 6 ELSE 5 END
    INTO scope_ids,calls FROM private.autopilot_discovery_brands() b
    WHERE CASE WHEN run_mode='daily' THEN
      NOT EXISTS (SELECT FROM private.autopilot_items i WHERE i.day=today AND i.brand=b.brand AND i.discovered)
    ELSE
      EXISTS (SELECT FROM private.autopilot_discovery_runs l WHERE l.day=today AND l.branches->>b.brand=b.branch_id::text)
      AND (SELECT count(*) FROM private.autopilot_items i WHERE i.day=today AND i.brand=b.brand
        AND i.branch_id=b.branch_id AND i.discovered)=CASE WHEN b.paired THEN 2 ELSE 1 END
    END;
  IF scope_ids IS NULL OR NOT private.autopilot_agency_budget(today,run_mode,calls) THEN RETURN; END IF;
  IF to_regprocedure('extensions.gen_random_bytes(integer)') IS NOT NULL THEN
    nonce := encode(extensions.gen_random_bytes(32),'hex');
  ELSE
    nonce := replace(gen_random_uuid()::text||gen_random_uuid()::text,'-','');
  END IF;
  INSERT INTO private.autopilot_agency_runs(day,mode,status,nonce_hash,expires_at,branches)
    VALUES(today,run_mode,'requested',sha256(convert_to(nonce,'UTF8')),clock_timestamp()+interval '5 minutes',scope_ids)
    ON CONFLICT (day) DO NOTHING RETURNING id INTO run_id;
  IF run_id IS NULL THEN RETURN; END IF;
  IF run_mode='daily' THEN
    INSERT INTO private.autopilot_days(day) VALUES(today) ON CONFLICT DO NOTHING;
  END IF;
  BEGIN
    SELECT net.http_post(
      url := 'https://horvjqqifgrzxesuxtfm.supabase.co/functions/v1/autopilot-discovery',
      body := '{}'::jsonb,
      headers := jsonb_build_object('Content-Type','application/json','x-trellis-discovery',nonce),
      timeout_milliseconds := 150000
    ) INTO STRICT req;
    IF req IS NULL THEN RAISE EXCEPTION 'Request unavailable'; END IF;
    UPDATE private.autopilot_agency_runs SET request_id=req WHERE id=run_id;
  EXCEPTION WHEN OTHERS THEN
    UPDATE private.autopilot_agency_runs SET status='failed',nonce_hash=NULL,finished_at=clock_timestamp()
      WHERE id=run_id;
  END;
END;
$request$;
REVOKE ALL ON FUNCTION private.autopilot_agency_request(text) FROM PUBLIC,anon,authenticated,service_role;

CREATE OR REPLACE FUNCTION private.autopilot_discover()
RETURNS void LANGUAGE sql SECURITY DEFINER SET search_path=pg_catalog AS $$
  SELECT private.autopilot_agency_request('daily')
$$;
CREATE OR REPLACE FUNCTION private.autopilot_compare()
RETURNS void LANGUAGE sql SECURITY DEFINER SET search_path=pg_catalog AS $$
  SELECT private.autopilot_agency_request('comparison')
$$;
REVOKE ALL ON FUNCTION private.autopilot_discover(),private.autopilot_compare()
  FROM PUBLIC,anon,authenticated,service_role;

-- Recheck pause, date, lease, switch, prior spend and branch scope before
-- every paid step. All transitions lock control, then the run, in that order.
CREATE OR REPLACE FUNCTION private.autopilot_agency_lock(p_run_id uuid, p_state text)
RETURNS private.autopilot_agency_runs LANGUAGE plpgsql SET search_path=pg_catalog AS $lock$
DECLARE
  run private.autopilot_agency_runs%ROWTYPE;
  n integer;
BEGIN
  IF auth.jwt()->>'role' IS DISTINCT FROM 'service_role' THEN
    RAISE EXCEPTION 'Service required' USING ERRCODE='42501';
  END IF;
  PERFORM 1 FROM private.autopilot_control WHERE singleton AND NOT paused FOR UPDATE;
  IF NOT FOUND OR NOT private.autopilot_discovery_active() THEN
    RAISE EXCEPTION 'Agency paused' USING ERRCODE='42501';
  END IF;
  SELECT * INTO run FROM private.autopilot_agency_runs r WHERE r.id=p_run_id AND r.status=p_state
    AND r.day=(clock_timestamp() AT TIME ZONE 'America/New_York')::date FOR UPDATE;
  IF NOT FOUND OR EXISTS (SELECT FROM private.autopilot_audit a WHERE a.action='pause' AND a.occurred_at>=run.requested_at)
    THEN RAISE EXCEPTION 'Agency unavailable' USING ERRCODE='42501'; END IF;
  PERFORM 1 FROM public.branches b WHERE run.branches->>b.slug=b.id::text ORDER BY b.slug FOR SHARE;
  SELECT count(*) INTO n FROM private.autopilot_discovery_brands() b WHERE run.branches->>b.brand=b.branch_id::text;
  IF n NOT BETWEEN 1 AND 7 OR n<>(SELECT count(*) FROM jsonb_object_keys(run.branches))
    OR NOT private.autopilot_agency_budget(run.day,run.mode,n * CASE WHEN run.mode='daily' THEN 6 ELSE 5 END)
    OR run.expires_at<=clock_timestamp() THEN
    RAISE EXCEPTION 'Agency unavailable' USING ERRCODE='42501';
  END IF;
  RETURN run;
END;
$lock$;
REVOKE ALL ON FUNCTION private.autopilot_agency_lock(uuid,text) FROM PUBLIC,anon,authenticated,service_role;

-- Comparison-only drafts never gain item IDs in the delivery table. They do
-- count as prior creative work, scoped to the exact original branch.
CREATE OR REPLACE FUNCTION private.autopilot_agency_history(slug text, branch_uuid uuid)
RETURNS TABLE(day date,topic_id text,channel text,question text,caption text,card jsonb,source jsonb,discovered boolean)
LANGUAGE sql STABLE SET search_path=pg_catalog AS $history$
  SELECT i.day,i.topic_id,i.channel,i.question,i.caption,i.card,i.source,i.discovered
    FROM private.autopilot_items i WHERE i.brand=slug AND i.branch_id=branch_uuid
  UNION ALL
  SELECT r.day,item->>'topicId',item->>'channel',item->>'question',item->>'caption',item->'card',item->'source',true
    FROM private.autopilot_agency_runs r CROSS JOIN LATERAL jsonb_array_elements(r.items) item
    WHERE r.mode='comparison' AND r.status='finished' AND r.branches->>slug=branch_uuid::text
      AND item->>'brand'=slug
$history$;
REVOKE ALL ON FUNCTION private.autopilot_agency_history(text,uuid) FROM PUBLIC,anon,authenticated,service_role;

CREATE OR REPLACE FUNCTION public.autopilot_agency_claim(p_nonce text)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $claim$
DECLARE
  run_id uuid;
  run private.autopilot_agency_runs%ROWTYPE;
  payload jsonb;
  started timestamptz;
BEGIN
  IF auth.jwt()->>'role' IS DISTINCT FROM 'service_role' OR p_nonce IS NULL OR p_nonce !~ '^[0-9a-f]{64}$'
    THEN RAISE EXCEPTION 'Invalid agency request' USING ERRCODE='42501'; END IF;
  SELECT r.id INTO run_id FROM private.autopilot_agency_runs r
    WHERE r.status='requested' AND r.nonce_hash=sha256(convert_to(p_nonce,'UTF8'));
  run := private.autopilot_agency_lock(run_id,'requested');
  SELECT jsonb_agg(jsonb_build_object(
    'brand',b.brand,'sources',b.sources,'recent',coalesce((
      SELECT jsonb_agg(jsonb_build_object('day',i.day,'question',i.question,'caption',i.caption,
        'statement',i.card->>'statement','url',i.source->>'url',
        'art',CASE WHEN starts_with(i.card->>'creativeDirectionId','agency:')
          THEN substr(i.card->>'creativeDirectionId',8) END) ORDER BY i.day DESC,i.topic_id,i.channel)
      FROM private.autopilot_agency_history(b.brand,b.branch_id) i
      WHERE i.day BETWEEN run.day-90 AND run.day
    ),'[]'::jsonb)) ORDER BY b.brand) INTO payload
  FROM private.autopilot_discovery_brands() b WHERE run.branches->>b.brand=b.branch_id::text;
  started := clock_timestamp();
  IF payload IS NULL OR started>=run.expires_at THEN
    RAISE EXCEPTION 'Agency unavailable' USING ERRCODE='42501';
  END IF;
  UPDATE private.autopilot_agency_runs SET status='claimed',nonce_hash=NULL,claimed_at=started,
    expires_at=started+interval '5 minutes' WHERE id=run.id;
  RETURN jsonb_build_object('day',run.day,'runId',run.id,'mode',run.mode,
    'steps',CASE WHEN run.mode='daily' THEN 6 ELSE 5 END,'brands',payload);
END;
$claim$;
REVOKE ALL ON FUNCTION public.autopilot_agency_claim(text) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.autopilot_agency_claim(text) TO service_role;

-- Reserve the entire worst case up front, including failed or timed-out calls.
-- The unique Eastern date never reopens, even after an interrupted worker.
CREATE OR REPLACE FUNCTION public.autopilot_agency_reserve(p_run_id uuid)
RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $reserve$
DECLARE
  run private.autopilot_agency_runs%ROWTYPE;
  calls integer;
BEGIN
  run := private.autopilot_agency_lock(p_run_id,'claimed');
  IF run.usage IS NOT NULL THEN RAISE EXCEPTION 'Already reserved' USING ERRCODE='42501'; END IF;
  SELECT count(*) * CASE WHEN run.mode='daily' THEN 6 ELSE 5 END INTO calls FROM jsonb_object_keys(run.branches);
  UPDATE private.autopilot_agency_runs SET usage=jsonb_build_object(
    'model','gemini-3.1-flash-lite','calls',calls,'estimatedMicros',calls*5800) WHERE id=run.id;
  RETURN true;
END;
$reserve$;
REVOKE ALL ON FUNCTION public.autopilot_agency_reserve(uuid) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.autopilot_agency_reserve(uuid) TO service_role;

CREATE OR REPLACE FUNCTION public.autopilot_agency_step(p_run_id uuid,p_brand text,p_step integer)
RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $step$
DECLARE
  run private.autopilot_agency_runs%ROWTYPE;
BEGIN
  run := private.autopilot_agency_lock(p_run_id,'claimed');
  IF run.usage IS NULL OR p_brand IS NULL OR NOT (run.branches ? p_brand)
    OR p_step IS DISTINCT FROM coalesce((run.progress->>p_brand)::integer,0)+1
    OR p_step>(CASE WHEN run.mode='daily' THEN 6 ELSE 5 END)
    THEN RAISE EXCEPTION 'Agency step unavailable' USING ERRCODE='42501'; END IF;
  UPDATE private.autopilot_agency_runs SET progress=jsonb_set(progress,ARRAY[p_brand],to_jsonb(p_step)) WHERE id=run.id;
  RETURN true;
END;
$step$;
REVOKE ALL ON FUNCTION public.autopilot_agency_step(uuid,text,integer) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.autopilot_agency_step(uuid,text,integer) TO service_role;

-- Expose only the small editorial decision record. No arbitrary media URLs,
-- generated HTML, provider payloads or additional object fields are accepted.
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
      WHEN 'atlurbanfarms' THEN trace->>'art' IN ('transplant','greenhouse','seedlings')
      WHEN 'rekkrd' THEN trace->>'art' IN ('headphones','needle','shelf')
      WHEN 'rejoice' THEN trace->>'art' IN ('table','dawn','prayer')
      WHEN 'frontageiq' THEN trace->>'art' IN ('boundary','estimate','terrain')
      WHEN '247-morning-brief' THEN trace->>'art' IN ('weather','meeting','commute')
      WHEN 'sweetwater-technology' THEN trace->>'art' IN ('phone','measure','intake','notes')
      WHEN 'pera' THEN trace->>'art' IN ('kitchen','dance','marbles','photo')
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

CREATE OR REPLACE FUNCTION public.autopilot_agency_finish(
  p_run_id uuid,p_topics jsonb,p_issues jsonb,p_usage jsonb,p_traces jsonb
) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $finish$
DECLARE
  run private.autopilot_agency_runs%ROWTYPE;
  steps integer;
  authorized integer;
  reported integer;
  cost integer;
  topic jsonb;
  proof jsonb;
  route record;
  brand_key text;
  question_text text;
  fb text;
  ig text;
  headline text;
  variant record;
  card_value jsonb;
  comparison jsonb := '[]'::jsonb;
  accepted integer := 0;
  result_count integer := 0;
  traces_out jsonb := p_traces;
BEGIN
  run := private.autopilot_agency_lock(p_run_id,'claimed');
  steps := CASE WHEN run.mode='daily' THEN 6 ELSE 5 END;
  SELECT coalesce(sum(value::integer),0) INTO authorized FROM jsonb_each_text(run.progress);
  IF jsonb_typeof(p_topics) IS DISTINCT FROM 'array' OR jsonb_typeof(p_issues) IS DISTINCT FROM 'array'
    OR jsonb_typeof(p_traces) IS DISTINCT FROM 'object'
    OR jsonb_typeof(p_usage) IS DISTINCT FROM 'object'
    OR p_usage-ARRAY['calls','estimatedMicros','model']<>'{}'::jsonb
    OR p_usage->>'model' IS DISTINCT FROM 'gemini-3.1-flash-lite'
    OR jsonb_typeof(p_usage->'calls') IS DISTINCT FROM 'number'
    OR jsonb_typeof(p_usage->'estimatedMicros') IS DISTINCT FROM 'number'
    OR p_usage->>'calls' !~ '^[0-9]{1,2}$' OR p_usage->>'estimatedMicros' !~ '^[0-9]{1,6}$'
    OR jsonb_array_length(p_topics)+jsonb_array_length(p_issues)>7
    OR EXISTS (SELECT FROM jsonb_array_elements(p_issues) issue WHERE jsonb_typeof(issue)<>'string')
    THEN RAISE EXCEPTION 'Invalid agency report' USING ERRCODE='22023'; END IF;
  -- The worker may not know whether a step authorization reached it. Account
  -- for every such missing response at the full per-call reservation.
  reported := (p_usage->>'calls')::integer;
  cost := (p_usage->>'estimatedMicros')::integer + (authorized-reported)*5800;
  IF reported NOT BETWEEN jsonb_array_length(p_topics)*steps AND authorized
    OR authorized>coalesce((run.usage->>'calls')::integer,0)
    OR cost>authorized*5800 OR cost>250000
    THEN RAISE EXCEPTION 'Invalid agency usage' USING ERRCODE='22023'; END IF;

  -- A report must account for each sealed branch and each trace exactly once.
  IF p_traces-ARRAY(SELECT jsonb_object_keys(run.branches))<>'{}'::jsonb OR EXISTS (
    SELECT FROM (SELECT t->>'brand' AS slug FROM jsonb_array_elements(p_topics) t
                 UNION ALL SELECT jsonb_array_elements_text(p_issues)) reported_brand
    FULL JOIN jsonb_object_keys(run.branches) expected(slug) USING (slug)
    GROUP BY slug HAVING count(reported_brand.slug)<>1 OR count(expected.slug)<>1
  ) OR EXISTS (
    SELECT FROM jsonb_object_keys(run.branches) b(slug)
    WHERE private.autopilot_agency_trace(slug,p_traces->slug,p_issues ? slug) IS NOT TRUE
  ) THEN RAISE EXCEPTION 'Invalid agency decisions' USING ERRCODE='22023'; END IF;

  FOR topic IN SELECT value FROM jsonb_array_elements(p_topics) ORDER BY value->>'brand' LOOP
    brand_key := topic->>'brand';
    IF (run.progress->>brand_key)::integer IS DISTINCT FROM steps
      THEN RAISE EXCEPTION 'Incomplete agency review' USING ERRCODE='22023'; END IF;
    SELECT * INTO route FROM private.autopilot_discovery_brands() b
      WHERE b.brand=brand_key AND b.branch_id=(run.branches->>brand_key)::uuid;
    IF NOT FOUND THEN RAISE EXCEPTION 'Brand unavailable' USING ERRCODE='42501'; END IF;
    proof := topic->'source';
    question_text := topic->>'question';
    fb := question_text || E'\n\n' || (topic->>'answer');
    ig := topic->>'instagram';
    headline := topic->>'headline';
    IF NOT (topic ?& ARRAY['brand','topicId','question','answer','headline','source'])
      OR topic-ARRAY['brand','topicId','question','answer','headline','source','instagram']<>'{}'::jsonb
      OR EXISTS (SELECT FROM jsonb_each(topic-'source') f WHERE jsonb_typeof(f.value)<>'string' OR btrim(f.value#>>'{}')='')
      OR (topic ? 'instagram')<>route.paired
      OR topic->>'topicId' !~ ('^topic_'||brand_key||'_fresh_[0-9a-f]{16}$')
      OR length(fb)>5000 OR length(ig)>2200 OR length(headline)>5000
      OR private.autopilot_copy_key(fb)=private.autopilot_copy_key(ig)
      OR jsonb_typeof(proof) IS DISTINCT FROM 'object'
      OR NOT (proof ?& ARRAY['title','path','evidence','url','observedAt'])
      OR proof-ARRAY['title','path','evidence','url','observedAt']<>'{}'::jsonb
      OR EXISTS (SELECT FROM jsonb_each(proof) f WHERE jsonb_typeof(f.value)<>'string' OR length(f.value#>>'{}')>5000)
      OR proof->>'observedAt' !~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}T[0-9]{2}:[0-9]{2}:[0-9]{2}([.][0-9]+)?Z$'
      OR ((proof->>'observedAt')::timestamptz AT TIME ZONE 'America/New_York')::date<>run.day
      OR length(proof->>'url')>500 OR NOT private.autopilot_discovery_url(brand_key,proof->>'url')
      OR NOT EXISTS (SELECT FROM jsonb_array_elements(route.sources) src
        WHERE src->>'title'=proof->>'title' AND src->>'path'=proof->>'path'
          AND starts_with(proof->>'evidence',src->>'evidence')
          AND length(btrim(proof->>'evidence'))>length(src->>'evidence'))
      THEN RAISE EXCEPTION 'Invalid topic or evidence' USING ERRCODE='22023'; END IF;

    -- Always check actual saved history, including this morning's originals.
    -- Hold only the affected brand when an older or normalized match appears.
    IF EXISTS (SELECT FROM private.autopilot_agency_history(brand_key,route.branch_id) i WHERE (
        (run.mode='daily' AND i.day=run.day AND i.discovered)
        OR i.topic_id=topic->>'topicId'
        OR private.autopilot_copy_key(i.question)=private.autopilot_copy_key(question_text)
        OR private.autopilot_copy_key(i.card->>'statement')=private.autopilot_copy_key(headline)
        OR private.autopilot_copy_key(i.caption) IN (private.autopilot_copy_key(fb),private.autopilot_copy_key(ig))
    )) THEN
      traces_out := jsonb_set(traces_out,ARRAY[brand_key],jsonb_build_object('hold','This draft repeats a saved topic or caption.'));
      CONTINUE;
    END IF;
    FOR variant IN SELECT * FROM (VALUES ('facebook',fb),('instagram',ig)) v(channel,caption)
      WHERE v.caption IS NOT NULL LOOP
      card_value := (route.card-'subline') || jsonb_build_object(
        'id',(topic->>'topicId')||'_'||variant.channel,'statement',headline,
        'eyebrow',proof->>'title','caption',variant.caption,
        'creativeDirectionId','agency:'||(p_traces->brand_key->>'art'));
      IF run.mode='comparison' THEN
        comparison := comparison || jsonb_build_array(jsonb_build_object(
          'id',gen_random_uuid(),'revision',0,'status','pending','brand',brand_key,'channel',variant.channel,
          'topicId',topic->>'topicId','question',question_text,'caption',variant.caption,'card',card_value,'source',proof));
      ELSE
        INSERT INTO private.autopilot_items(day,branch_id,brand,channel,position,topic_id,question,caption,card,source,discovered)
          VALUES(run.day,route.branch_id,brand_key,variant.channel,1000000+(run.day-date '2020-01-01'),
            topic->>'topicId',question_text,variant.caption,card_value,proof,true);
      END IF;
      result_count := result_count+1;
    END LOOP;
    accepted := accepted+1;
  END LOOP;
  UPDATE private.autopilot_agency_runs SET status='finished',finished_at=clock_timestamp(),
    traces=traces_out,items=comparison,created_count=result_count,
    usage=jsonb_build_object('model','gemini-3.1-flash-lite','calls',authorized,'estimatedMicros',cost)
    WHERE id=run.id;
  RETURN jsonb_build_object('created',result_count,'brands',accepted);
EXCEPTION WHEN invalid_text_representation OR invalid_datetime_format OR datetime_field_overflow OR numeric_value_out_of_range THEN
  RAISE EXCEPTION 'Invalid agency report' USING ERRCODE='22023';
END;
$finish$;
REVOKE ALL ON FUNCTION public.autopilot_agency_finish(uuid,jsonb,jsonb,jsonb,jsonb)
  FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.autopilot_agency_finish(uuid,jsonb,jsonb,jsonb,jsonb) TO service_role;

-- No action, approval or scheduling path. Reuse the review session gate
-- before returning any rationale, hold or comparison-only preview.
CREATE OR REPLACE FUNCTION public.autopilot_agency_snapshot(p_day date)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $snapshot$
DECLARE
  result jsonb;
BEGIN
  PERFORM public.autopilot_review('snapshot',jsonb_build_object('day',p_day));
  SELECT jsonb_build_object('day',r.day,'mode',r.mode,'usage',r.usage,'items',r.items,'traces',r.traces,
    'status',CASE WHEN r.status IN ('requested','claimed') AND r.expires_at<=clock_timestamp()
      THEN 'failed' ELSE r.status END)
    INTO result FROM private.autopilot_agency_runs r WHERE r.day=p_day;
  RETURN result;
END;
$snapshot$;
REVOKE ALL ON FUNCTION public.autopilot_agency_snapshot(date) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.autopilot_agency_snapshot(date) TO authenticated;

NOTIFY pgrst, 'reload schema';
