-- Daily source discovery can add review drafts only. The 11:00 library
-- process skips brands already present. Older drafts and decisions stay put.
ALTER TABLE private.autopilot_items ADD COLUMN IF NOT EXISTS discovered boolean NOT NULL DEFAULT false;
ALTER TABLE private.autopilot_items DROP CONSTRAINT IF EXISTS autopilot_items_day_brand_channel_key;
DO $constraint$
BEGIN
  IF NOT EXISTS (SELECT FROM pg_catalog.pg_constraint WHERE conrelid='private.autopilot_items'::regclass
    AND conname='autopilot_items_day_brand_channel_discovered_key') THEN
    ALTER TABLE private.autopilot_items ADD CONSTRAINT autopilot_items_day_brand_channel_discovered_key
      UNIQUE(day,brand,channel,discovered);
  END IF;
END;
$constraint$;

-- One request, one claim and at most one accepted result per New York date.
-- Retain only branch IDs, outcomes and aggregate usage in this ledger.
CREATE TABLE IF NOT EXISTS private.autopilot_discovery_runs (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  day date NOT NULL UNIQUE,
  status text NOT NULL CHECK (status IN ('requested','claimed','finished','failed')),
  request_id bigint,
  nonce_hash bytea,
  requested_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  expires_at timestamptz NOT NULL,
  claimed_at timestamptz,
  finished_at timestamptz,
  branches jsonb NOT NULL,
  issues text[],
  usage jsonb,
  created_count integer CHECK (created_count BETWEEN 0 AND 10),
  CHECK ((status='requested')=(nonce_hash IS NOT NULL))
);
ALTER TABLE private.autopilot_discovery_runs ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON private.autopilot_discovery_runs FROM PUBLIC, anon, authenticated, service_role;

-- The timer is installed disabled. Explicit activation gates even a manual
-- first run. Disabling the timer also blocks any queued or in-flight work.
CREATE OR REPLACE FUNCTION private.autopilot_discovery_active()
RETURNS boolean LANGUAGE plpgsql STABLE SET search_path = pg_catalog AS $active$
BEGIN
  IF to_regclass('cron.job') IS NULL
    OR coalesce(current_setting('cron.timezone',true),'GMT') NOT IN ('GMT','UTC','Etc/UTC')
    THEN RETURN false; END IF;
  RETURN (SELECT count(*)=1 AND bool_and(j.schedule='30 10 * * *'
      AND j.command='SELECT private.autopilot_discover()' AND j.active
      AND j.username=current_user AND j.database=current_database()) IS TRUE
    FROM cron.job j WHERE j.jobname='trellis-autopilot-discovery');
END;
$active$;
REVOKE ALL ON FUNCTION private.autopilot_discovery_active() FROM PUBLIC, anon, authenticated, service_role;

-- The daily library refreshes its own notices at 11:00. Preserve a single
-- concise discovery result alongside them without changing any draft rows.
CREATE OR REPLACE FUNCTION private.autopilot_discovery_notice()
RETURNS trigger LANGUAGE plpgsql SET search_path = pg_catalog AS $notice$
DECLARE
  message text;
BEGIN
  SELECT CASE
    WHEN d.status='finished' AND cardinality(d.issues)>0 THEN
      'No fresh draft for '||array_to_string(d.issues,', ')||'. Check the daily library run for available alternatives.'
    WHEN d.status='failed' OR (d.status IN ('requested','claimed') AND d.expires_at<=clock_timestamp()) THEN
      'Discovery did not finish. Check the daily library run for available alternatives.'
  END INTO message FROM private.autopilot_discovery_runs d WHERE d.day=NEW.day;
  IF message IS NOT NULL AND NOT (message=ANY(NEW.notices)) THEN
    NEW.notices := array_append(NEW.notices,message);
  END IF;
  IF TG_OP='UPDATE' AND NEW IS NOT DISTINCT FROM OLD THEN RETURN NULL; END IF;
  RETURN NEW;
END;
$notice$;
REVOKE ALL ON FUNCTION private.autopilot_discovery_notice() FROM PUBLIC, anon, authenticated, service_role;
CREATE OR REPLACE TRIGGER autopilot_discovery_notice BEFORE INSERT OR UPDATE OF notices ON private.autopilot_days
  FOR EACH ROW EXECUTE FUNCTION private.autopilot_discovery_notice();

-- Share the exact allowlist, canonical card and source selection across both
-- sides of the handoff. Never infer a target from names supplied by the worker.
CREATE OR REPLACE FUNCTION private.autopilot_discovery_brands()
RETURNS TABLE (branch_id uuid, brand text, paired boolean, sources jsonb, card jsonb)
LANGUAGE sql STABLE SET search_path = pg_catalog AS $scope$
  SELECT b.id,b.slug,r.paired,jsonb_agg(DISTINCT jsonb_build_object('title',idea->'source'->>'title',
    'path',idea->'source'->>'path','evidence',idea->'source'->>'evidence')),
    (array_agg(idea->'card' ORDER BY (idea->>'position')::integer))[1]
  FROM (VALUES
    ('atlurbanfarms','ATL Urban Farms',true),('rekkrd','Rekkrd',true),('rejoice','Rejoice',true),
    ('frontageiq','Frontage IQ',false),('247-morning-brief','24/7 Morning Brief',false),
    ('sweetwater-technology','Sweetwater Technology',false),('pera','Pera',false)
  ) AS r(slug,label,paired)
  JOIN public.branches b ON b.slug=r.slug AND b.is_active IS TRUE
  CROSS JOIN private.autopilot_sources s
  CROSS JOIN LATERAL jsonb_array_elements(s.content) AS e(idea)
  WHERE s.singleton AND (b.slug<>'pera' OR b.website_url ~* '^https://hellopera[.]com(/|$)')
    AND idea->>'brand'=b.slug AND starts_with(idea->>'topicId','topic_'||b.slug||'_')
    AND idea->'card'->>'logoText'=r.label AND idea->'card'->>'template'='statement'
    AND idea->'source'->>'title'=idea->'card'->>'eyebrow'
    AND btrim(idea->'source'->>'path')<>'' AND btrim(idea->'source'->>'evidence')<>''
  GROUP BY b.id,b.slug,r.paired
$scope$;
REVOKE ALL ON FUNCTION private.autopilot_discovery_brands() FROM PUBLIC, anon, authenticated, service_role;

CREATE OR REPLACE FUNCTION private.autopilot_discover()
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $request$
DECLARE
  today date;
  run_id uuid;
  nonce text;
  req bigint;
  scope_ids jsonb;
BEGIN
  PERFORM 1 FROM private.autopilot_control WHERE singleton AND NOT paused FOR UPDATE;
  IF NOT FOUND OR NOT private.autopilot_discovery_active() THEN RETURN; END IF;
  today := (clock_timestamp() AT TIME ZONE 'America/New_York')::date;
  IF EXISTS (SELECT FROM private.autopilot_discovery_runs d WHERE d.day=today) THEN RETURN; END IF;
  SELECT jsonb_object_agg(b.brand,b.branch_id) INTO scope_ids FROM private.autopilot_discovery_brands() b
    WHERE NOT EXISTS (SELECT FROM private.autopilot_items i WHERE i.day=today AND i.brand=b.brand AND i.discovered);
  IF scope_ids IS NULL THEN RETURN; END IF;

  IF to_regprocedure('extensions.gen_random_bytes(integer)') IS NOT NULL THEN
    nonce := encode(extensions.gen_random_bytes(32),'hex');
  ELSE
    nonce := replace(gen_random_uuid()::text||gen_random_uuid()::text,'-','');
  END IF;
  INSERT INTO private.autopilot_discovery_runs(day,status,nonce_hash,expires_at,branches)
    VALUES (today,'requested',sha256(convert_to(nonce,'UTF8')),clock_timestamp()+interval '5 minutes',scope_ids)
    ON CONFLICT (day) DO NOTHING RETURNING id INTO run_id;
  IF run_id IS NULL THEN RETURN; END IF;
  BEGIN
    SELECT net.http_post(
      url := 'https://horvjqqifgrzxesuxtfm.supabase.co/functions/v1/autopilot-discovery',
      body := '{}'::jsonb,
      headers := jsonb_build_object('Content-Type','application/json','x-trellis-discovery',nonce),
      timeout_milliseconds := 150000
    ) INTO STRICT req;
    IF req IS NULL THEN RAISE EXCEPTION 'Request unavailable'; END IF;
    UPDATE private.autopilot_discovery_runs SET request_id=req WHERE id=run_id;
  EXCEPTION WHEN OTHERS THEN
    -- Never forward provider, transport or header diagnostics to cron.
    UPDATE private.autopilot_discovery_runs SET status='failed',nonce_hash=NULL,finished_at=clock_timestamp()
      WHERE id=run_id;
    UPDATE private.autopilot_days SET notices=notices WHERE day=today;
  END;
END;
$request$;
REVOKE ALL ON FUNCTION private.autopilot_discover() FROM PUBLIC, anon, authenticated, service_role;

CREATE OR REPLACE FUNCTION public.autopilot_discovery_claim(p_nonce text)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $claim$
DECLARE
  today date;
  run private.autopilot_discovery_runs%ROWTYPE;
  scope_ids jsonb;
  payload jsonb;
  claimed_time timestamptz;
BEGIN
  IF auth.jwt()->>'role' IS DISTINCT FROM 'service_role' OR p_nonce IS NULL OR p_nonce !~ '^[0-9a-f]{64}$'
    THEN RAISE EXCEPTION 'Invalid discovery request' USING ERRCODE='42501'; END IF;
  PERFORM 1 FROM private.autopilot_control WHERE singleton AND NOT paused FOR UPDATE;
  IF NOT FOUND OR NOT private.autopilot_discovery_active()
    THEN RAISE EXCEPTION 'Discovery paused' USING ERRCODE='42501'; END IF;
  today := (clock_timestamp() AT TIME ZONE 'America/New_York')::date;
  SELECT d.* INTO run FROM private.autopilot_discovery_runs d
    WHERE d.day=today AND d.status='requested' AND d.expires_at>clock_timestamp()
      AND d.nonce_hash=sha256(convert_to(p_nonce,'UTF8')) FOR UPDATE;
  IF NOT FOUND OR EXISTS (SELECT FROM private.autopilot_audit a WHERE a.action='pause' AND a.occurred_at>=run.requested_at)
    THEN RAISE EXCEPTION 'Discovery unavailable' USING ERRCODE='42501'; END IF;

  SELECT jsonb_object_agg(b.brand,b.branch_id),jsonb_agg(jsonb_build_object(
    'brand',b.brand,'sources',b.sources,'recent',coalesce((
      SELECT jsonb_agg(jsonb_build_object('question',i.question,'caption',i.caption,
        'statement',i.card->>'statement','url',i.source->>'url') ORDER BY i.day DESC,i.channel)
      FROM private.autopilot_items i WHERE i.branch_id=b.branch_id AND i.brand=b.brand
        AND i.day BETWEEN today-89 AND today
    ),'[]'::jsonb)) ORDER BY b.brand)
    INTO scope_ids,payload FROM private.autopilot_discovery_brands() b
    WHERE run.branches->>b.brand=b.branch_id::text
      AND NOT EXISTS (SELECT FROM private.autopilot_items i WHERE i.day=today AND i.brand=b.brand AND i.discovered);
  IF payload IS NULL THEN RAISE EXCEPTION 'Discovery unavailable' USING ERRCODE='42501'; END IF;
  -- A delayed trigger must still be fresh at claim. The nonce is consumed
  -- permanently and the worker receives a separate window for completion.
  claimed_time := clock_timestamp();
  IF claimed_time>=run.expires_at THEN RAISE EXCEPTION 'Discovery unavailable' USING ERRCODE='42501'; END IF;
  UPDATE private.autopilot_discovery_runs
    SET nonce_hash=NULL,status='claimed',claimed_at=claimed_time,expires_at=claimed_time+interval '5 minutes',
      branches=scope_ids WHERE id=run.id;
  RETURN jsonb_build_object('day',today,'runId',run.id,'brands',payload);
END;
$claim$;
REVOKE ALL ON FUNCTION public.autopilot_discovery_claim(text) FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.autopilot_discovery_claim(text) TO service_role;

-- Authorization at claim cannot be reused as authorization for a later
-- billable step. Serialize both reservation and completion with the pause UI.
CREATE OR REPLACE FUNCTION private.autopilot_discovery_claimed(p_run_id uuid)
RETURNS private.autopilot_discovery_runs LANGUAGE plpgsql SET search_path = pg_catalog AS $claimed$
DECLARE
  run private.autopilot_discovery_runs%ROWTYPE;
BEGIN
  IF auth.jwt()->>'role' IS DISTINCT FROM 'service_role'
    THEN RAISE EXCEPTION 'Service required' USING ERRCODE='42501'; END IF;
  PERFORM 1 FROM private.autopilot_control WHERE singleton AND NOT paused FOR UPDATE;
  IF NOT FOUND OR NOT private.autopilot_discovery_active()
    THEN RAISE EXCEPTION 'Discovery paused' USING ERRCODE='42501'; END IF;
  SELECT d.* INTO run FROM private.autopilot_discovery_runs d
    WHERE d.id=p_run_id AND d.status='claimed' AND d.expires_at>clock_timestamp()
      AND d.day=(clock_timestamp() AT TIME ZONE 'America/New_York')::date FOR UPDATE;
  IF NOT FOUND OR EXISTS (SELECT FROM private.autopilot_audit a WHERE a.action='pause' AND a.occurred_at>=run.requested_at)
    THEN RAISE EXCEPTION 'Discovery unavailable' USING ERRCODE='42501'; END IF;
  RETURN run;
END;
$claimed$;
REVOKE ALL ON FUNCTION private.autopilot_discovery_claimed(uuid) FROM PUBLIC, anon, authenticated, service_role;

-- Once the public feeds have been examined, authorize one bounded generation
-- pass. Keep the full estimate if the worker is interrupted before reporting.
CREATE OR REPLACE FUNCTION public.autopilot_discovery_reserve(p_run_id uuid)
RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $reserve$
DECLARE
  run private.autopilot_discovery_runs%ROWTYPE;
  calls integer;
BEGIN
  run := private.autopilot_discovery_claimed(p_run_id);
  IF run.usage IS NOT NULL THEN RAISE EXCEPTION 'Discovery already reserved' USING ERRCODE='42501'; END IF;
  PERFORM 1 FROM public.branches b WHERE run.branches->>b.slug=b.id::text ORDER BY b.slug FOR SHARE;
  SELECT count(*) INTO calls FROM private.autopilot_discovery_brands() b
    WHERE run.branches->>b.brand=b.branch_id::text;
  IF calls NOT BETWEEN 1 AND 7 OR calls<>(SELECT count(*) FROM jsonb_object_keys(run.branches))
    OR run.expires_at<=clock_timestamp() THEN RAISE EXCEPTION 'Discovery unavailable' USING ERRCODE='42501'; END IF;
  UPDATE private.autopilot_discovery_runs SET usage=jsonb_build_object(
    'model','gemini-3.1-flash-lite','calls',calls,'estimatedMicros',calls*5000) WHERE id=run.id;
  RETURN true;
END;
$reserve$;
REVOKE ALL ON FUNCTION public.autopilot_discovery_reserve(uuid) FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.autopilot_discovery_reserve(uuid) TO service_role;

CREATE OR REPLACE FUNCTION private.autopilot_copy_key(value text)
RETURNS text LANGUAGE sql IMMUTABLE STRICT SET search_path = pg_catalog AS $$
  SELECT btrim(regexp_replace(lower(value),'[^[:alnum:]]+',' ','g'))
$$;
REVOKE ALL ON FUNCTION private.autopilot_copy_key(text) FROM PUBLIC, anon, authenticated, service_role;

-- Keep the same brand evidence routes as the worker and signed-in review.
-- These links are stored for reviewers. The database never fetches them.
CREATE OR REPLACE FUNCTION private.autopilot_discovery_url(brand text, url text)
RETURNS boolean LANGUAGE sql IMMUTABLE STRICT SET search_path = pg_catalog AS $urls$
  SELECT CASE brand
    WHEN 'atlurbanfarms' THEN url='https://atlurbanfarms.com/'
      OR url ~ '^https://api[.]weather[.]gov/gridpoints/FFC/51,87/forecast#[0-9]{4}-[0-9]{2}-[0-9]{2}$'
    WHEN 'rekkrd' THEN url='https://rekkrd.com/'
      OR url ~ '^https://craftrecordings[.]com/blogs/news/[a-z0-9-]+$'
    WHEN 'rejoice' THEN url='https://letsrejoice.app/'
      OR url ~ '^https://aa[.]usno[.]navy[.]mil/api/rstt/oneday[?]date=[0-9]{4}-[0-9]{2}-[0-9]{2}&coords=33[.]749,-84[.]388&tz=-5&dst=true$'
    WHEN 'frontageiq' THEN url='https://frontageiq.com/'
      OR url ~ '^https://geo[.]forsythco[.]com/gis3/rest/services/Public_EnerGovPlans/Building_Permits/FeatureServer/0#[0-9]{4}-[0-9]{2}-[0-9]{2}$'
    WHEN '247-morning-brief' THEN url='https://247morningbrief.com/'
      OR url ~ '^https://api[.]weather[.]gov/gridpoints/FFC/(51,99|53,101)/forecast/hourly#[0-9]{4}-[0-9]{2}-[0-9]{2}$'
    WHEN 'sweetwater-technology' THEN url='https://sweetwater.technology/'
      OR url ~ '^https://workspaceupdates[.]googleblog[.]com/[0-9]{4}/[0-9]{2}/[a-zA-Z0-9_-]+[.]html$'
    WHEN 'pera' THEN url='https://hellopera.com/'
      OR url ~ '^https://blogs[.]loc[.]gov/folklife/[0-9]{4}/[0-9]{2}/[a-z0-9-]+/$'
    ELSE false
  END
$urls$;
REVOKE ALL ON FUNCTION private.autopilot_discovery_url(text,text) FROM PUBLIC, anon, authenticated, service_role;

CREATE OR REPLACE FUNCTION public.autopilot_discovery_finish(
  p_run_id uuid,p_topics jsonb,p_issues jsonb,p_usage jsonb
) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $finish$
DECLARE
  today date;
  run private.autopilot_discovery_runs%ROWTYPE;
  topic jsonb;
  proof jsonb;
  route record;
  brand_key text;
  question_text text;
  fb text;
  ig text;
  headline text;
  missing text[];
  duplicate_day date;
  accepted_brands integer := 0;
  result_count integer := 0;
  inserted integer;
BEGIN
  run := private.autopilot_discovery_claimed(p_run_id);
  today := run.day;

  IF jsonb_typeof(p_topics) IS DISTINCT FROM 'array' OR jsonb_typeof(p_issues) IS DISTINCT FROM 'array'
    OR jsonb_typeof(p_usage) IS DISTINCT FROM 'object'
    OR p_usage-ARRAY['calls','estimatedMicros','model']<>'{}'::jsonb
    OR p_usage->>'model' IS DISTINCT FROM 'gemini-3.1-flash-lite'
    OR jsonb_typeof(p_usage->'calls') IS DISTINCT FROM 'number'
    OR jsonb_typeof(p_usage->'estimatedMicros') IS DISTINCT FROM 'number'
    OR p_usage->>'calls' !~ '^[0-7]$' OR p_usage->>'estimatedMicros' !~ '^[0-9]{1,6}$'
    OR (p_usage->>'estimatedMicros')::integer>250000
    OR (p_usage->>'estimatedMicros')::integer>(p_usage->>'calls')::integer*5000
    OR (p_usage->>'calls')::integer>(run.usage->>'calls')::integer
    OR jsonb_array_length(p_topics)+jsonb_array_length(p_issues)>7
    OR EXISTS (SELECT FROM jsonb_array_elements(p_issues) issue WHERE jsonb_typeof(issue)<>'string')
    THEN RAISE EXCEPTION 'Invalid discovery report' USING ERRCODE='22023'; END IF;
  IF run.usage IS NULL AND (p_usage->>'calls')::integer>0
    THEN RAISE EXCEPTION 'Discovery reservation required' USING ERRCODE='42501'; END IF;
  -- Each claimed brand must occur exactly once, as a topic or a missing slug.
  IF EXISTS (
    SELECT FROM (SELECT t->>'brand' AS slug FROM jsonb_array_elements(p_topics) t
                 UNION ALL SELECT jsonb_array_elements_text(p_issues)) reported
    FULL JOIN jsonb_object_keys(run.branches) expected(slug) USING (slug)
    GROUP BY slug HAVING count(reported.slug)<>1 OR count(expected.slug)<>1
  ) THEN RAISE EXCEPTION 'Unexpected discovery brands' USING ERRCODE='22023'; END IF;
  missing := ARRAY(SELECT jsonb_array_elements_text(p_issues));
  INSERT INTO private.autopilot_days(day) VALUES(today) ON CONFLICT DO NOTHING;

  FOR topic IN SELECT value FROM jsonb_array_elements(p_topics) ORDER BY value->>'brand' LOOP
    brand_key := topic->>'brand';
    PERFORM 1 FROM public.branches b WHERE b.slug=brand_key AND b.is_active IS TRUE
      AND b.id=(run.branches->>brand_key)::uuid FOR SHARE;
    IF NOT FOUND THEN RAISE EXCEPTION 'Brand changed' USING ERRCODE='42501'; END IF;
    SELECT * INTO route FROM private.autopilot_discovery_brands() b
      WHERE b.brand=brand_key AND b.branch_id=(run.branches->>brand_key)::uuid;
    IF NOT FOUND THEN RAISE EXCEPTION 'Brand unavailable' USING ERRCODE='42501'; END IF;

    proof := topic->'source';
    question_text := topic->>'question';
    headline := topic->>'headline';
    fb := question_text || E'\n\n' || (topic->>'answer');
    ig := topic->>'instagram';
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
      OR NOT isfinite((proof->>'observedAt')::timestamptz)
      OR length(proof->>'url')>500 OR NOT private.autopilot_discovery_url(brand_key,proof->>'url')
      OR NOT EXISTS (SELECT FROM jsonb_array_elements(route.sources) src
        WHERE src->>'title'=proof->>'title' AND src->>'path'=proof->>'path'
          AND starts_with(proof->>'evidence',src->>'evidence')
          AND length(btrim(proof->>'evidence'))>length(src->>'evidence'))
      THEN RAISE EXCEPTION 'Invalid topic or evidence' USING ERRCODE='22023'; END IF;

    -- The worker sees only the last 90 days. A prior match outside that
    -- history or after normalization should hold only this brand. A second
    -- fresh draft or repeated content today is a conflicting submission.
    SELECT max(i.day) INTO duplicate_day FROM private.autopilot_items i WHERE i.brand=brand_key AND (
      (i.day=today AND i.discovered) OR i.topic_id=topic->>'topicId'
      OR private.autopilot_copy_key(i.question)=private.autopilot_copy_key(question_text)
      OR private.autopilot_copy_key(i.card->>'statement')=private.autopilot_copy_key(headline)
      OR private.autopilot_copy_key(i.caption) IN (private.autopilot_copy_key(fb),private.autopilot_copy_key(ig))
    );
    IF duplicate_day>=today THEN
      RAISE EXCEPTION 'Repeated discovery topic' USING ERRCODE='22023';
    ELSIF duplicate_day IS NOT NULL THEN
      missing := array_append(missing,brand_key);
      CONTINUE;
    END IF;

    INSERT INTO private.autopilot_items(day,branch_id,brand,channel,position,topic_id,question,caption,card,source,discovered)
      SELECT today,route.branch_id,brand_key,v.channel,1000000+(today-date '2020-01-01'),topic->>'topicId',
        question_text,v.caption,(route.card-'subline') || jsonb_build_object(
          'id',(topic->>'topicId')||'_'||v.channel,'statement',headline,'eyebrow',proof->>'title','caption',v.caption),
        proof,true
      FROM (VALUES ('facebook',fb),('instagram',ig)) v(channel,caption) WHERE v.caption IS NOT NULL;
    GET DIAGNOSTICS inserted = ROW_COUNT;
    accepted_brands := accepted_brands+1;
    result_count := result_count+inserted;
  END LOOP;
  UPDATE private.autopilot_discovery_runs SET status='finished',finished_at=clock_timestamp(),
    issues=missing,usage=p_usage,created_count=result_count WHERE id=run.id;
  IF cardinality(missing)>0 THEN
    -- Refresh the discovery notice while retaining existing library notices.
    UPDATE private.autopilot_days SET notices=notices WHERE day=today;
  END IF;
  RETURN jsonb_build_object('created',result_count,'brands',accepted_brands);
EXCEPTION WHEN invalid_text_representation OR invalid_datetime_format OR datetime_field_overflow OR numeric_value_out_of_range THEN
  RAISE EXCEPTION 'Invalid discovery report' USING ERRCODE='22023';
END;
$finish$;
REVOKE ALL ON FUNCTION public.autopilot_discovery_finish(uuid,jsonb,jsonb,jsonb) FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.autopilot_discovery_finish(uuid,jsonb,jsonb,jsonb) TO service_role;

-- Install inactive in one transaction. A replay preserves the operator's switch.
DO $timer$
DECLARE
  job_name CONSTANT text := 'trellis-autopilot-discovery';
  timetable CONSTANT text := '30 10 * * *';
  statement CONSTANT text := 'SELECT private.autopilot_discover()';
  job_id bigint;
BEGIN
  IF to_regclass('cron.job') IS NOT NULL THEN
    PERFORM pg_advisory_xact_lock(hashtext(job_name));
    IF coalesce(current_setting('cron.timezone',true),'GMT') NOT IN ('GMT','UTC','Etc/UTC') THEN
      RAISE EXCEPTION 'Discovery requires a UTC timer';
    END IF;
    IF EXISTS (SELECT FROM cron.job j WHERE j.jobname=job_name) THEN
      IF (SELECT count(*) FROM cron.job j WHERE j.jobname=job_name)<>1
        OR NOT EXISTS (SELECT FROM cron.job j WHERE j.jobname=job_name AND j.schedule=timetable
          AND j.command=statement AND j.username=current_user AND j.database=current_database())
      THEN RAISE EXCEPTION 'Conflicting discovery timer'; END IF;
    ELSE
      job_id := cron.schedule(job_name,timetable,statement);
      PERFORM cron.alter_job(job_id,active := false);
      IF NOT EXISTS (SELECT FROM cron.job j WHERE j.jobid=job_id AND NOT j.active) THEN
        RAISE EXCEPTION 'Could not stage disabled discovery timer';
      END IF;
    END IF;
  ELSIF EXISTS (SELECT FROM pg_catalog.pg_extension WHERE extname='pg_cron') THEN
    RAISE EXCEPTION 'Discovery timer unavailable';
  END IF;
END;
$timer$;
