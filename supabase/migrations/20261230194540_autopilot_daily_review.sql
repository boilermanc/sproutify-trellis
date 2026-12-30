-- Daily editorial drafts only. No external calls or delivery lifecycle.
CREATE SCHEMA IF NOT EXISTS private;

-- The authenticated UI receives only the selected day's outputs. Load the
-- verified source pack separately so it is never in the public web bundle.
CREATE TABLE IF NOT EXISTS private.autopilot_sources (
  singleton boolean PRIMARY KEY DEFAULT true CHECK (singleton),
  content jsonb NOT NULL CHECK (jsonb_typeof(content)='array' AND jsonb_array_length(content)>0)
);
ALTER TABLE private.autopilot_sources ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON private.autopilot_sources FROM PUBLIC, anon, authenticated, service_role;

-- Adapt each question to the allowed channels. Keep the graphic and caption
-- together as an immutable Card Studio concept when the daily plan is saved.
CREATE OR REPLACE FUNCTION private.autopilot_catalog()
RETURNS jsonb LANGUAGE sql STABLE SET search_path = pg_catalog AS $catalog$
  SELECT coalesce(jsonb_agg(jsonb_build_object(
    'brand', idea->>'brand', 'position', idea->'position', 'topicId', idea->>'topicId',
    'channel', variant.channel, 'question', idea->>'question', 'source', idea->'source',
    'caption', variant.caption, 'card', (idea->'card') || jsonb_build_object(
      'id', (idea->>'topicId') || '_' || variant.channel, 'caption', variant.caption)
  )), '[]'::jsonb)
  FROM private.autopilot_sources s
  CROSS JOIN LATERAL jsonb_array_elements(s.content) AS e(idea)
  CROSS JOIN LATERAL (VALUES
    ('facebook', (idea->>'question') || E'\n\n' || (idea->>'answer')),
    ('instagram', idea->>'instagram')
  ) AS variant(channel,caption)
  WHERE s.singleton AND variant.caption IS NOT NULL
$catalog$;
REVOKE ALL ON FUNCTION private.autopilot_catalog() FROM PUBLIC, anon, authenticated, service_role;

CREATE TABLE IF NOT EXISTS private.autopilot_control (
  singleton boolean PRIMARY KEY DEFAULT true CHECK (singleton),
  paused boolean NOT NULL DEFAULT false
);
INSERT INTO private.autopilot_control(singleton) VALUES (true) ON CONFLICT DO NOTHING;

CREATE TABLE IF NOT EXISTS private.autopilot_days (
  day date PRIMARY KEY,
  notices text[] NOT NULL DEFAULT '{}'
);

CREATE TABLE IF NOT EXISTS private.autopilot_items (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  day date NOT NULL REFERENCES private.autopilot_days(day),
  branch_id uuid NOT NULL REFERENCES public.branches(id),
  brand text NOT NULL,
  channel text NOT NULL CHECK (channel='facebook' OR
    (channel='instagram' AND brand IN ('atlurbanfarms','rekkrd','rejoice'))),
  position integer NOT NULL CHECK (position>0),
  topic_id text NOT NULL,
  question text NOT NULL,
  caption text NOT NULL,
  card jsonb NOT NULL,
  source jsonb NOT NULL,
  status text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','held','reviewed')),
  revision integer NOT NULL DEFAULT 0 CHECK (revision>=0),
  created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  UNIQUE(day,brand,channel),
  UNIQUE(brand,position,channel),
  UNIQUE(brand,topic_id,channel)
);

CREATE TABLE IF NOT EXISTS private.autopilot_audit (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  occurred_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  action text NOT NULL CHECK (action IN ('prepare','pause','resume','decide')),
  day date NOT NULL,
  actor_id uuid,
  session_id uuid,
  item_id uuid REFERENCES private.autopilot_items(id),
  revision integer,
  status text,
  created_count integer,
  CHECK (action='prepare' OR (actor_id IS NOT NULL AND session_id IS NOT NULL))
);

-- Owner-executed functions are the sole access path, including for writes.
ALTER TABLE private.autopilot_control ENABLE ROW LEVEL SECURITY;
ALTER TABLE private.autopilot_days ENABLE ROW LEVEL SECURITY;
ALTER TABLE private.autopilot_items ENABLE ROW LEVEL SECURITY;
ALTER TABLE private.autopilot_audit ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON private.autopilot_control, private.autopilot_days, private.autopilot_items,
  private.autopilot_audit FROM PUBLIC, anon, authenticated, service_role;

CREATE OR REPLACE FUNCTION private.autopilot_prepare()
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $prepare$
DECLARE
  catalog jsonb;
  paused_now boolean;
  review_day date;
  route record;
  branch_uuid uuid;
  expected text[];
  messages text[] := '{}';
  added integer := 0;
  count_new integer;
  first_run boolean;
BEGIN
  -- The same row serializes the timer, manual recovery and the pause switch.
  SELECT c.paused INTO STRICT paused_now FROM private.autopilot_control c WHERE c.singleton FOR UPDATE;
  IF paused_now THEN RETURN; END IF;
  catalog := private.autopilot_catalog();
  IF catalog = '[]'::jsonb THEN RETURN; END IF;
  review_day := (clock_timestamp() AT TIME ZONE 'America/New_York')::date;
  INSERT INTO private.autopilot_days(day) VALUES (review_day) ON CONFLICT DO NOTHING;
  first_run := FOUND;

  FOR route IN
    SELECT * FROM (VALUES
      ('atlurbanfarms','ATL Urban Farms',true),('rekkrd','Rekkrd',true),('rejoice','Rejoice',true),
      ('frontageiq','Frontage IQ',false),('247-morning-brief','24/7 Morning Brief',false),
      ('sweetwater-technology','Sweetwater Technology',false),('pera','Pera',false)
    ) r(slug,label,paired) ORDER BY r.slug
  LOOP
    SELECT b.id INTO branch_uuid FROM public.branches b WHERE b.slug=route.slug AND b.is_active IS TRUE
      AND (b.slug<>'pera' OR b.website_url ~* '^https://hellopera[.]com(/|$)') FOR SHARE;
    IF NOT FOUND THEN
      messages := array_append(messages,route.label || ' is inactive or unavailable.');
      CONTINUE;
    END IF;
    IF EXISTS (SELECT FROM private.autopilot_items i WHERE i.day=review_day AND i.brand=route.slug)
      THEN CONTINUE; END IF;
    expected := CASE WHEN route.paired THEN ARRAY['facebook','instagram'] ELSE ARRAY['facebook'] END;

    -- Choose one complete unused topic. Never split an adapted pair, recycle
    -- a caption, or fill an exhausted catalog with a previously reviewed idea.
    WITH candidates AS (
      SELECT c.*,lower(btrim(regexp_replace(c.caption,'[[:space:]]+',' ','g'))) AS caption_key
      FROM jsonb_to_recordset(catalog) AS c(brand text,channel text,"topicId" text,question text,
        caption text,card jsonb,source jsonb,position integer)
      WHERE c.brand=route.slug AND c.position>0
    ), next_topic AS (
      SELECT c.position FROM candidates c
      LEFT JOIN private.autopilot_items past ON past.brand=route.slug AND (
        past.position=c.position OR past.topic_id=c."topicId"
        OR lower(btrim(regexp_replace(past.caption,'[[:space:]]+',' ','g')))=c.caption_key
        OR lower(btrim(regexp_replace(past.question,'[[:space:]]+',' ','g')))=
           lower(btrim(regexp_replace(c.question,'[[:space:]]+',' ','g'))))
      GROUP BY c.position
      HAVING count(past.id)=0 AND array_agg(c.channel ORDER BY c.channel)=expected
        AND count(DISTINCT c."topicId")=1 AND count(DISTINCT c.caption_key)=cardinality(expected)
        AND count(DISTINCT c.question)=1 AND count(DISTINCT c.source)=1
        AND bool_and(coalesce(starts_with(c."topicId",'topic_' || route.slug || '_')
          AND btrim(c.question)<>'' AND c.caption_key<>'' AND c.card->>'template'='statement'
          AND c.card->>'logoText'=route.label AND c.card->>'eyebrow'=c.source->>'title'
          AND c.card->>'id'=c."topicId" || '_' || c.channel AND c.card->>'caption'=c.caption
          AND btrim(c.source->>'title')<>'' AND btrim(c.source->>'path')<>''
          AND btrim(c.source->>'evidence')<>'',false))
      ORDER BY c.position LIMIT 1
    )
    INSERT INTO private.autopilot_items(day,branch_id,brand,channel,position,topic_id,question,caption,card,source)
      SELECT review_day,branch_uuid,route.slug,c.channel,c.position,c."topicId",c.question,c.caption,c.card,c.source
      FROM candidates c JOIN next_topic n USING (position);
    GET DIAGNOSTICS count_new = ROW_COUNT;
    added := added+count_new;
    IF count_new=0 THEN
      messages := array_append(messages,route.label || ' needs another verified topic. No unused complete draft was available.');
    END IF;
  END LOOP;

  UPDATE private.autopilot_days SET notices=messages WHERE day=review_day AND notices IS DISTINCT FROM messages;
  IF FOUND OR first_run OR added>0 THEN
    INSERT INTO private.autopilot_audit(action,day,actor_id,session_id,created_count)
      VALUES ('prepare',review_day,(SELECT id FROM public.trellis_users WHERE auth_user_id=auth.uid()),
        (auth.jwt()->>'session_id')::uuid,added);
  END IF;
END;
$prepare$;
REVOKE ALL ON FUNCTION private.autopilot_prepare() FROM PUBLIC, anon, authenticated, service_role;

CREATE OR REPLACE FUNCTION public.autopilot_review(p_action text, p_data jsonb DEFAULT '{}'::jsonb)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $review$
DECLARE
  actor uuid;
  sid uuid;
  today date := (clock_timestamp() AT TIME ZONE 'America/New_York')::date;
  selected_day date := today;
  item private.autopilot_items%ROWTYPE;
  blocked boolean;
  history jsonb;
  items jsonb;
BEGIN
  -- The authenticated caller cannot choose the actor, session or staff role.
  BEGIN
    sid := (auth.jwt()->>'session_id')::uuid;
    SELECT u.id INTO STRICT actor FROM public.trellis_users u JOIN auth.sessions s ON s.user_id=u.auth_user_id
      WHERE u.auth_user_id=auth.uid() AND u.status='active' AND u.role IN ('owner','admin')
        AND s.id=sid AND coalesce((to_jsonb(s)->>'not_after')::timestamptz,'infinity')>clock_timestamp();
    IF p_action IS DISTINCT FROM 'snapshot' THEN
      PERFORM 1 FROM public.trellis_users u JOIN auth.sessions s ON s.user_id=u.auth_user_id
        WHERE u.id=actor AND u.auth_user_id=auth.uid() AND u.status='active' AND u.role IN ('owner','admin')
          AND s.id=sid AND coalesce((to_jsonb(s)->>'not_after')::timestamptz,'infinity')>clock_timestamp()
        FOR SHARE OF u,s;
      IF NOT FOUND THEN RAISE EXCEPTION 'Invalid session'; END IF;
    END IF;
  EXCEPTION WHEN OTHERS THEN
    RAISE EXCEPTION 'Active administrator session required' USING ERRCODE='42501';
  END;

  IF p_action IS NULL OR p_action NOT IN ('snapshot','prepare','pause','resume','decide')
    OR jsonb_typeof(p_data) IS DISTINCT FROM 'object'
    OR (p_action='snapshot' AND p_data-'day'<>'{}'::jsonb)
    OR (p_action IN ('prepare','pause','resume') AND p_data<>'{}'::jsonb)
    OR (p_action='decide' AND (p_data-ARRAY['id','revision','status','day']<>'{}'::jsonb
      OR jsonb_typeof(p_data->'id') IS DISTINCT FROM 'string'
      OR jsonb_typeof(p_data->'revision') IS DISTINCT FROM 'number'
      OR p_data->>'revision' !~ '^(0|[1-9][0-9]{0,9})$'
      OR jsonb_typeof(p_data->'status') IS DISTINCT FROM 'string'
      OR p_data->>'status' NOT IN ('held','reviewed','pending')))
  THEN RAISE EXCEPTION 'Invalid review request' USING ERRCODE='22023'; END IF;
  IF p_data ? 'day' THEN
    IF jsonb_typeof(p_data->'day') IS DISTINCT FROM 'string' OR p_data->>'day' !~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$'
      THEN RAISE EXCEPTION 'Invalid review date' USING ERRCODE='22023'; END IF;
    selected_day := (p_data->>'day')::date;
    IF selected_day>today THEN RAISE EXCEPTION 'Invalid review date' USING ERRCODE='22023'; END IF;
  END IF;

  IF p_action='prepare' THEN
    PERFORM private.autopilot_prepare();
  ELSIF p_action IN ('pause','resume') THEN
    PERFORM 1 FROM private.autopilot_control WHERE singleton FOR UPDATE;
    UPDATE private.autopilot_control SET paused=(p_action='pause')
      WHERE singleton AND paused IS DISTINCT FROM (p_action='pause');
    IF FOUND THEN
      INSERT INTO private.autopilot_audit(action,day,actor_id,session_id) VALUES(p_action,today,actor,sid);
    END IF;
  ELSIF p_action='decide' THEN
    SELECT i.* INTO item FROM private.autopilot_items i WHERE i.id=(p_data->>'id')::uuid FOR UPDATE;
    IF NOT FOUND OR (p_data ? 'day' AND selected_day<>item.day)
      THEN RAISE EXCEPTION 'Invalid review item' USING ERRCODE='22023'; END IF;
    IF item.revision<>(p_data->>'revision')::integer
      THEN RAISE EXCEPTION 'Draft changed. Refresh before reviewing.' USING ERRCODE='40001'; END IF;
    selected_day := item.day;
    IF item.status<>p_data->>'status' THEN
      UPDATE private.autopilot_items SET status=p_data->>'status', revision=revision+1
        WHERE id=item.id RETURNING * INTO item;
      INSERT INTO private.autopilot_audit(action,day,actor_id,session_id,item_id,revision,status)
        VALUES(p_action,item.day,actor,sid,item.id,item.revision,item.status);
    END IF;
  END IF;

  SELECT c.paused INTO STRICT blocked FROM private.autopilot_control c WHERE c.singleton;
  SELECT jsonb_agg(to_jsonb(h) ORDER BY h.day DESC) INTO history FROM (
    SELECT d.day,count(i.id) AS total,count(*) FILTER (WHERE i.status='reviewed') AS reviewed,
      count(*) FILTER (WHERE i.status='held') AS held
    FROM private.autopilot_days d LEFT JOIN private.autopilot_items i USING (day) GROUP BY d.day
  ) h;
  SELECT jsonb_agg(jsonb_build_object(
      'id',i.id,'revision',i.revision,'status',i.status,'brand',i.brand,'channel',i.channel,
      'topicId',i.topic_id,'question',i.question,'caption',i.caption,'card',i.card,'source',i.source)
      ORDER BY i.brand,i.channel)
    INTO items FROM private.autopilot_items i WHERE i.day=selected_day;
  RETURN jsonb_build_object('day',selected_day,'today',today,'paused',blocked,
    'history',coalesce(history,'[]'::jsonb),'items',coalesce(items,'[]'::jsonb),
    'notices',coalesce((SELECT notices FROM private.autopilot_days WHERE day=selected_day),'{}'::text[]));
EXCEPTION WHEN invalid_text_representation OR invalid_datetime_format OR datetime_field_overflow OR numeric_value_out_of_range THEN
  RAISE EXCEPTION 'Invalid review request' USING ERRCODE='22023';
END;
$review$;
REVOKE ALL ON FUNCTION public.autopilot_review(text,jsonb) FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.autopilot_review(text,jsonb) TO authenticated;

-- Install one local SQL job. Refuse to replace or reactivate another job
-- with the same name. In-memory PostgreSQL fixtures do not include pg_cron.
DO $timer$
DECLARE
  job_name CONSTANT text := 'trellis-autopilot-daily-review';
  timetable CONSTANT text := '0 11 * * *';
  statement CONSTANT text := 'SELECT private.autopilot_prepare()';
BEGIN
  IF to_regclass('cron.job') IS NOT NULL THEN
    PERFORM pg_advisory_xact_lock(hashtext(job_name));
    IF coalesce(current_setting('cron.timezone',true),'GMT') NOT IN ('GMT','UTC','Etc/UTC') THEN
      RAISE EXCEPTION 'Daily review requires a UTC timer';
    END IF;
    IF EXISTS (SELECT FROM cron.job j WHERE j.jobname=job_name) THEN
      IF (SELECT count(*) FROM cron.job j WHERE j.jobname=job_name)<>1
        OR NOT EXISTS (SELECT FROM cron.job j WHERE j.jobname=job_name AND j.schedule=timetable
          AND j.command=statement AND j.active AND j.username=current_user AND j.database=current_database())
      THEN RAISE EXCEPTION 'Conflicting daily review timer'; END IF;
    ELSE
      PERFORM cron.schedule(job_name,timetable,statement);
    END IF;
  ELSIF EXISTS (SELECT FROM pg_catalog.pg_extension WHERE extname='pg_cron') THEN
    RAISE EXCEPTION 'Daily review timer unavailable';
  END IF;
END;
$timer$;
