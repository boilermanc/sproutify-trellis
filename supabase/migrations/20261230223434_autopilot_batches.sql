-- Separate from the draft review RPC. Only a fresh, explicit batch confirmation
-- can enqueue a post. A named timer without an approved row does no network I/O.
ALTER TABLE private.autopilot_control ADD COLUMN IF NOT EXISTS stop_epoch bigint NOT NULL DEFAULT 0;

CREATE TABLE IF NOT EXISTS private.autopilot_deliveries (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  item_id uuid NOT NULL UNIQUE REFERENCES private.autopilot_items(id),
  day date NOT NULL,
  brand text NOT NULL,
  channel text NOT NULL CHECK (channel IN ('facebook','instagram')),
  actor_id uuid NOT NULL REFERENCES public.trellis_users(id),
  session_id uuid NOT NULL,
  approved_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  due_at timestamptz NOT NULL,
  expires_at timestamptz NOT NULL,
  epoch bigint NOT NULL,
  pin text NOT NULL CHECK (pin ~ '^[a-f0-9]{64}$'),
  account_id text NOT NULL CHECK (account_id ~ '^[1-9][0-9]{0,29}$'),
  account_name text NOT NULL,
  image_url text NOT NULL,
  caption_digest bytea NOT NULL,
  state text NOT NULL DEFAULT 'queued' CHECK (state IN ('queued','sending','cancelled','sent','uncertain')),
  nonce_hash bytea,
  nonce_until timestamptz,
  claimed_at timestamptz,
  stopped_at timestamptz,
  stopped_by uuid REFERENCES public.trellis_users(id),
  review_id uuid,
  post_id text,
  recorded_at timestamptz,
  UNIQUE(day,brand,channel),
  UNIQUE(day,channel,account_id),
  UNIQUE(channel,post_id),
  CHECK ((state='sent')=(post_id IS NOT NULL))
);
CREATE INDEX IF NOT EXISTS autopilot_due_idx ON private.autopilot_deliveries(due_at) WHERE state='queued';
ALTER TABLE private.autopilot_deliveries ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON private.autopilot_deliveries FROM PUBLIC,anon,authenticated,service_role;

-- Return only pins and public identity metadata. No decryption or permission
-- inheritance. Legacy Facebook must have a distinct encrypted Page credential.
CREATE OR REPLACE FUNCTION private.autopilot_destination(i private.autopilot_items)
RETURNS jsonb LANGUAGE plpgsql SET search_path=pg_catalog SET timezone='UTC' AS $dest$
DECLARE
  route record; c public.social_credentials%ROWTYPE; g private.meta_publish_grants%ROWTYPE;
  account text; target text; proof text;
BEGIN
  PERFORM 1 FROM public.branches b WHERE b.id=i.branch_id AND b.slug=i.brand AND b.is_active FOR SHARE;
  IF NOT FOUND THEN RETURN NULL; END IF;
  IF i.brand IN ('atlurbanfarms','rekkrd','rejoice') THEN
    SELECT * INTO STRICT route FROM (VALUES
      ('atlurbanfarms','ATL Urban Farms','4336246873255158','613693648665942','17841409884536455','@atlurbanfarms'),
      ('rekkrd','Rekkrd','1042307554921137','1058684254005354','17841437293597946','@rekkrdapp'),
      ('rejoice','Rejoice, the app','2339658906483600','887035347819963','17841478187689724','@letsrejoiceapp')
    ) AS r(slug,page_name,app_id,page_id,ig,handle) WHERE r.slug=i.brand;
    target := CASE WHEN i.channel='instagram' THEN route.ig ELSE route.page_id END;
    account := CASE WHEN i.channel='instagram' THEN route.handle ELSE route.page_name END;
    SELECT * INTO STRICT c FROM public.social_credentials s
      WHERE s.branch_id=i.branch_id::text AND s.platform=i.channel AND s.branch_social_account_id IS NULL FOR SHARE;
    IF c.status IS DISTINCT FROM 'active' OR c.is_valid IS NOT TRUE OR c.shared_credential_id IS NOT NULL
      OR c.app_id IS DISTINCT FROM route.app_id OR nullif(c.app_secret_encrypted,'') IS NULL
      OR c.platform_metadata->>'page_id' IS DISTINCT FROM route.page_id
      OR coalesce(nullif(c.platform_user_id,''),target)<>target
      OR (c.token_expires_at IS NOT NULL AND c.token_expires_at<=clock_timestamp())
      OR (c.expires_at IS NOT NULL AND c.expires_at<=clock_timestamp())
      OR jsonb_typeof(c.granted_scopes) IS DISTINCT FROM 'array'
      OR (i.channel='facebook' AND (nullif(c.legacy_page_token_encrypted,'') IS NULL
          OR NOT c.granted_scopes @> '["pages_manage_posts","pages_read_engagement","pages_show_list"]'::jsonb))
      OR (i.channel='instagram' AND (nullif(c.access_token_encrypted,'') IS NULL
          OR c.platform_metadata->>'instagram_business_account_id' IS DISTINCT FROM target
          OR coalesce(c.platform_metadata->>'ig_user_id',target)<>target
          OR NOT c.granted_scopes @> '["instagram_content_publish","instagram_basic","pages_read_engagement","pages_show_list"]'::jsonb))
      OR EXISTS (SELECT FROM public.social_credentials s WHERE s.id<>c.id AND s.platform IN ('instagram','facebook')
        AND (s.branch_id<>c.branch_id OR s.platform=i.channel)
        AND (s.platform_metadata->>'page_id'=route.page_id OR s.platform_user_id=target
             OR s.platform_metadata->>'instagram_business_account_id'=route.ig))
      OR EXISTS (SELECT FROM private.meta_bindings m WHERE m.revoked_at IS NULL
          AND (m.branch_id=i.branch_id OR m.page_id=route.page_id)
          -- An exact, Facebook-only Rejoice read binding is separate from
          -- Instagram. It neither authorizes nor replaces the IG credential.
          AND (i.brand='rejoice' AND i.channel='instagram' AND m.platform='facebook'
            AND m.instagram_id IS NULL AND m.branch_id=i.branch_id AND m.branch_slug=i.brand
            AND m.page_id=route.page_id AND m.app_label='Rejoice') IS NOT TRUE)
    THEN RETURN NULL; END IF;
    proof := encode(sha256(convert_to(jsonb_build_array(c.id,c.app_id,c.app_secret_encrypted,c.platform_user_id,c.token_expires_at,
      c.expires_at,c.granted_scopes,c.platform_metadata->>'page_id',
      CASE WHEN i.channel='facebook' THEN c.legacy_page_token_encrypted ELSE c.access_token_encrypted END
    )::text,'UTF8')),'hex');
    RETURN jsonb_build_object('account',account,'accountId',target,'pageId',route.page_id,'appId',route.app_id,
      'legacy',true,'credentialId',c.id,'proof',proof);
  END IF;
  IF i.channel<>'facebook' THEN RETURN NULL; END IF;
  SELECT * INTO STRICT route FROM private.trellis_meta_target(i.branch_id,false)
    WHERE decision='approved' AND slug=i.brand;
  SELECT pg.* INTO STRICT g FROM private.meta_publish_grants pg
    JOIN private.meta_bindings b ON b.id=pg.binding_id
    JOIN private.meta_attempts a ON a.id=pg.attempt_id AND a.binding_id=b.id
    WHERE b.id=route.binding_id AND b.page_id=route.page_id AND b.branch_id=i.branch_id
      AND pg.revoked_at IS NULL AND pg.expires_at>clock_timestamp() AND octet_length(pg.page_token_encrypted)>0
      AND a.status='connected' AND a.purpose='facebook_publish' AND a.read_revision=pg.read_revision
      AND pg.read_revision=private.trellis_publish_read_revision(b)
    FOR SHARE OF pg,b,a;
  RETURN jsonb_build_object('account',route.page_name,'accountId',route.page_id,'pageId',route.page_id,
    'appId',route.app_id,'bindingId',route.binding_id,'legacy',false,'credentialId',g.id,
    'proof',encode(sha256(g.page_token_encrypted),'hex'),'expires',g.expires_at);
EXCEPTION WHEN no_data_found OR too_many_rows THEN RETURN NULL;
END;
$dest$;
REVOKE ALL ON FUNCTION private.autopilot_destination(private.autopilot_items) FROM PUBLIC,anon,authenticated,service_role;

CREATE OR REPLACE FUNCTION private.autopilot_pin(i private.autopilot_items, target jsonb, epoch bigint)
RETURNS text LANGUAGE sql STRICT SET search_path=pg_catalog SET timezone='UTC' AS $$
  SELECT encode(sha256(convert_to(jsonb_build_array(to_jsonb(i),target,epoch)::text,'UTF8')),'hex')
$$;
REVOKE ALL ON FUNCTION private.autopilot_pin(private.autopilot_items,jsonb,bigint) FROM PUBLIC,anon,authenticated,service_role;

-- Only an operator can enable this timer. An owner signing in, viewing a
-- draft, or calling the approval endpoint cannot turn on the first batch.
CREATE OR REPLACE FUNCTION private.autopilot_delivery_enabled()
RETURNS boolean LANGUAGE plpgsql STABLE SET search_path=pg_catalog AS $enabled$
BEGIN
  IF to_regclass('cron.job') IS NULL THEN RETURN false; END IF;
  RETURN (SELECT count(*)=1 AND bool_and((j.active AND j.schedule='* * * * *'
      AND j.command='SELECT private.autopilot_tick()' AND j.username=current_user
      AND j.database=current_database()) IS TRUE)
    FROM cron.job j WHERE j.jobname='trellis-autopilot-delivery');
END;
$enabled$;
REVOKE ALL ON FUNCTION private.autopilot_delivery_enabled() FROM PUBLIC,anon,authenticated,service_role;

-- Session-derived authority, atomic selection and short scheduling window.
-- Selecting a draft in daily review never calls this operation.
CREATE OR REPLACE FUNCTION public.autopilot_batch(p_action text,p_data jsonb)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog SET timezone='UTC' AS $batch$
DECLARE
  actor uuid; sid uuid; d date; today date:=(clock_timestamp() AT TIME ZONE 'America/New_York')::date;
  i private.autopilot_items%ROWTYPE; job private.autopilot_deliveries%ROWTYPE;
  target jsonb; entry jsonb; items jsonb:='[]'; results jsonb:='[]';
  reason text; pin text; state text; image text; selected integer:=0;
  paused_now boolean; epoch bigint; cutoff timestamptz; enabled boolean;
BEGIN
  BEGIN
    sid:=(auth.jwt()->>'session_id')::uuid;
    SELECT u.id INTO STRICT actor FROM public.trellis_users u JOIN auth.sessions s ON s.user_id=u.auth_user_id
      WHERE u.auth_user_id=auth.uid() AND u.status='active' AND u.role IN ('owner','admin') AND s.id=sid
      AND coalesce((to_jsonb(s)->>'not_after')::timestamptz,'infinity')>clock_timestamp() FOR SHARE OF u,s;
  EXCEPTION WHEN OTHERS THEN RAISE EXCEPTION 'Administrator session required' USING ERRCODE='42501'; END;
  IF p_action IS NULL OR p_action NOT IN ('snapshot','approve','stop')
    OR jsonb_typeof(p_data) IS DISTINCT FROM 'object' OR jsonb_typeof(p_data->'day') IS DISTINCT FROM 'string'
    OR p_data->>'day' !~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$'
    OR (p_action<>'approve' AND p_data-'day'<>'{}'::jsonb)
  THEN RAISE EXCEPTION 'Invalid batch'; END IF;
  d:=(p_data->>'day')::date;
  enabled:=private.autopilot_delivery_enabled();
  SELECT paused,stop_epoch INTO STRICT paused_now,epoch FROM private.autopilot_control WHERE singleton FOR UPDATE;
  IF p_action='stop' THEN
    UPDATE private.autopilot_control SET stop_epoch=stop_epoch+1 WHERE singleton RETURNING stop_epoch INTO epoch;
    UPDATE private.autopilot_deliveries x SET stopped_at=clock_timestamp(),stopped_by=actor,
      state=CASE WHEN x.state='queued' THEN 'cancelled' ELSE x.state END
      WHERE x.state IN ('queued','sending') AND x.stopped_at IS NULL;
  ELSIF p_action='approve' THEN
    items:=p_data->'items';
    cutoff:=least(clock_timestamp()+interval '20 minutes',(today+1)::timestamp AT TIME ZONE 'America/New_York');
    IF NOT enabled OR d<>today OR paused_now OR cutoff<=clock_timestamp()+interval '5 minutes'
      OR p_data-ARRAY['day','items','confirmed']<>'{}'::jsonb OR p_data->'confirmed' IS DISTINCT FROM 'true'::jsonb
      OR jsonb_typeof(items) IS DISTINCT FROM 'array' OR jsonb_array_length(items) NOT BETWEEN 1 AND 10
    THEN RAISE EXCEPTION 'Approval unavailable'; END IF;
  END IF;

  FOR i IN
    SELECT x.* FROM private.autopilot_items x WHERE x.day=d AND x.id IN (
      SELECT DISTINCT ON (a.brand,a.channel) a.id FROM private.autopilot_items a
      LEFT JOIN private.autopilot_deliveries j ON j.item_id=a.id WHERE a.day=d
      ORDER BY a.brand,a.channel,j.id IS NOT NULL DESC,a.discovered DESC,a.id
    ) ORDER BY x.brand,x.channel FOR SHARE OF x
  LOOP
    SELECT * INTO job FROM private.autopilot_deliveries j WHERE j.item_id=i.id;
    target:=NULL; reason:=NULL; pin:=NULL;
    IF job.id IS NULL THEN
      target:=private.autopilot_destination(i);
      reason:=CASE
        WHEN d<>today THEN 'Only today’s drafts can be scheduled.'
        WHEN (today+1)::timestamp AT TIME ZONE 'America/New_York'<=clock_timestamp()+interval '5 minutes'
          THEN 'Too close to midnight Eastern. Wait for the next batch.'
        WHEN paused_now THEN 'Daily preparation is paused.'
        WHEN i.status='held' THEN 'This draft is on hold.'
        WHEN i.caption<>btrim(i.caption) OR length(i.caption) NOT BETWEEN 1 AND
          CASE WHEN i.channel='instagram' THEN 2200 ELSE 5000 END THEN 'Check the caption.'
        WHEN i.brand='247-morning-brief' AND (NOT i.discovered OR i.source->>'observedAt' IS NULL
          OR NOT EXISTS (
            SELECT FROM (VALUES ('Roswell','51,99'),('Alpharetta','53,101')) AS nws(city,grid)
            WHERE i.source->>'url'='https://api.weather.gov/gridpoints/FFC/'||nws.grid||
              '/forecast/hourly#'||to_char(today,'YYYY-MM-DD')
            AND position(('National Weather Service forecast for '||nws.city||', GA, '||
              to_char(today,'YYYY-MM-DD')||'.') IN (i.source->>'evidence'))>0
          )
          OR i.source->>'evidence' LIKE '%Editorial fallback%'
          OR ((i.source->>'observedAt')::timestamptz AT TIME ZONE 'America/New_York')::date<>today)
          THEN 'Morning Brief needs current dated evidence.'
        WHEN target IS NULL THEN 'Reconnect and verify publishing access for this account.'
        WHEN EXISTS (SELECT FROM private.autopilot_deliveries j WHERE j.channel=i.channel
          AND j.account_id=target->>'accountId' AND j.state IN ('sending','uncertain'))
          THEN 'Reconcile a prior delivery first.'
        WHEN NOT enabled THEN 'Publishing disabled. Preview only.'
        ELSE NULL END;
      IF reason IS NULL THEN pin:=private.autopilot_pin(i,target,epoch); END IF;
      state:=CASE WHEN pin IS NULL THEN 'blocked' ELSE 'ready' END;
    END IF;
    SELECT value INTO entry FROM jsonb_array_elements(items) WHERE value->>'id'=i.id::text;
    IF entry IS NOT NULL THEN
      image:=entry->>'imageUrl';
      IF job.id IS NOT NULL OR pin IS NULL OR entry->>'pin' IS DISTINCT FROM pin
        OR entry->'revision' IS DISTINCT FROM to_jsonb(i.revision)
        OR entry-ARRAY['id','revision','pin','imageUrl']<>'{}'::jsonb
        OR jsonb_typeof(entry->'imageUrl') IS DISTINCT FROM 'string'
        OR image !~ ('^https://horvjqqifgrzxesuxtfm[.]supabase[.]co/storage/v1/object/public/avatars/social/'||
            i.brand||'-[0-9]{13}-[a-f0-9]{64}[.]'||CASE WHEN i.channel='instagram' THEN 'jpg' ELSE 'png' END||'$')
        OR EXISTS (SELECT FROM public.scheduled_social_posts s WHERE s.branch_id=i.branch_id AND s.platform=i.channel
          AND s.caption=i.caption AND s.status IN ('published','publishing','scheduled','needs_review'))
      THEN RAISE EXCEPTION 'Stale or unavailable selection'; END IF;
      INSERT INTO private.autopilot_deliveries(item_id,day,brand,channel,actor_id,session_id,due_at,expires_at,
        epoch,pin,account_id,account_name,image_url,caption_digest)
      VALUES(i.id,d,i.brand,i.channel,actor,sid,clock_timestamp()+interval '3 minutes',cutoff,epoch,pin,
        target->>'accountId',target->>'account',image,sha256(convert_to(i.caption,'UTF8'))) RETURNING * INTO job;
      selected:=selected+1;
    END IF;
    IF job.id IS NOT NULL THEN
      pin:=NULL;
      state:=CASE WHEN job.state='queued' AND least(job.expires_at,job.nonce_until)<=clock_timestamp() THEN 'expired'
        WHEN job.state='sending' AND job.nonce_until<=clock_timestamp() THEN 'uncertain' ELSE job.state END;
      reason:=CASE WHEN state='uncertain' THEN 'Check the account before any further delivery.'
        WHEN job.stopped_at IS NOT NULL THEN 'Stopped. In-flight requests cannot be recalled.'
        WHEN state='expired' THEN 'Approval expired without a send.' ELSE NULL END;
    END IF;
    results:=results||jsonb_build_array(jsonb_build_object('id',i.id,'state',state,'reason',reason,
      'account',coalesce(job.account_name,target->>'account'),'accountId',coalesce(job.account_id,target->>'accountId'),
      'pin',pin,'scheduledFor',job.due_at,'postId',job.post_id));
  END LOOP;
  IF selected<>jsonb_array_length(items) THEN RAISE EXCEPTION 'Invalid selection'; END IF;
  RETURN jsonb_build_object('day',d,'rows',results,'enabled',enabled,'active',EXISTS(
    SELECT FROM private.autopilot_deliveries j WHERE j.state IN ('queued','sending') AND j.stopped_at IS NULL
      AND least(j.expires_at,j.nonce_until)>clock_timestamp()));
END;
$batch$;
REVOKE ALL ON FUNCTION public.autopilot_batch(text,jsonb) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.autopilot_batch(text,jsonb) TO authenticated;

-- Service requests carry a fresh job-specific capability, never a user-selected
-- actor, endpoint, token or message. Account and draft are resolved from the claim.
CREATE OR REPLACE FUNCTION public.autopilot_delivery(p_action text,p_data jsonb)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,extensions SET timezone='UTC' AS $service$
DECLARE
  j private.autopilot_deliveries%ROWTYPE; i private.autopilot_items%ROWTYPE;
  target jsonb; payload jsonb; review jsonb; claimed jsonb; handoff jsonb;
  epoch bigint; paused_now boolean; receipt text; credential text; app_credential text; event_time timestamptz;
  history uuid;
BEGIN
  IF auth.jwt()->>'role' IS DISTINCT FROM 'service_role'
    OR p_action IS NULL OR p_action NOT IN ('inspect','claim','permitted','record','photo')
    OR jsonb_typeof(p_data) IS DISTINCT FROM 'object' OR jsonb_typeof(p_data->'id') IS DISTINCT FROM 'string'
  THEN RAISE EXCEPTION 'Forbidden'; END IF;
  SELECT paused,stop_epoch INTO STRICT paused_now,epoch FROM private.autopilot_control WHERE singleton FOR SHARE;
  SELECT * INTO STRICT j FROM private.autopilot_deliveries WHERE id=(p_data->>'id')::uuid FOR UPDATE;
  event_time:=clock_timestamp();
  IF p_action='photo' THEN
    IF p_data-ARRAY['id','digest']<>'{}'::jsonb OR j.channel<>'instagram' OR j.state<>'sending'
      OR jsonb_typeof(p_data->'digest') IS DISTINCT FROM 'string' OR p_data->>'digest' !~ '^[0-9a-f]{64}$'
      OR right(j.image_url,68) IS DISTINCT FROM ((p_data->>'digest')||'.jpg')
    THEN RAISE EXCEPTION 'Invalid media'; END IF;
  ELSE
    IF p_data-(CASE WHEN p_action='record' THEN ARRAY['id','nonce','postId'] ELSE ARRAY['id','nonce'] END)<>'{}'::jsonb
      OR jsonb_typeof(p_data->'nonce') IS DISTINCT FROM 'string' OR p_data->>'nonce' !~ '^[0-9a-f]{64}$'
      OR j.nonce_hash IS DISTINCT FROM sha256(convert_to(p_data->>'nonce','UTF8'))
    THEN RAISE EXCEPTION 'Invalid claim'; END IF;
  END IF;
  SELECT * INTO STRICT i FROM private.autopilot_items WHERE id=j.item_id AND day=j.day AND brand=j.brand
    AND channel=j.channel FOR SHARE;

  -- Recording a response must still work after a stop or revoked authorization.
  -- Never decrypt or replay a send to recover a lost receipt.
  IF p_action='record' THEN
    IF sha256(convert_to(i.caption,'UTF8')) IS DISTINCT FROM j.caption_digest THEN
      RAISE EXCEPTION 'Caption changed during delivery';
    END IF;
    receipt:=p_data->>'postId';
    IF NOT p_data?'postId' OR jsonb_typeof(p_data->'postId') NOT IN ('null','string')
      OR (receipt IS NOT NULL AND receipt !~ (CASE WHEN j.channel='facebook'
        THEN '^'||j.account_id||'_[1-9][0-9]{0,29}$' ELSE '^[1-9][0-9]{0,29}$' END))
    THEN RAISE EXCEPTION 'Invalid receipt'; END IF;
    IF j.state IN ('sent','uncertain') AND j.post_id IS NOT DISTINCT FROM receipt THEN
      RETURN jsonb_build_object('success',true);
    END IF;
    IF j.state<>'sending' OR j.claimed_at IS NULL OR j.claimed_at<event_time-interval '10 minutes'
    THEN RAISE EXCEPTION 'Not sending'; END IF;
    IF receipt IS NOT NULL THEN
      INSERT INTO public.scheduled_social_posts(branch_id,branch_slug,platform,caption,media_type,media_urls,
        scheduled_for,status,attempts,post_id,published_at,source,created_by)
      VALUES(i.branch_id,j.brand,j.channel,i.caption,'image',jsonb_build_array(j.image_url),j.due_at,
        'published',1,receipt,event_time,'autopilot',j.actor_id) RETURNING id INTO STRICT history;
    END IF;
    IF j.review_id IS NOT NULL THEN
      -- A provider response can arrive after logout. Only finish the exact
      -- manual-ledger claim linked inside the original service transaction.
      UPDATE private.meta_facebook_dispatches r
        SET status=CASE WHEN receipt IS NULL THEN 'uncertain' ELSE 'sent' END,
          post_id=receipt,history_id=history,recorded_at=event_time
        WHERE r.id=j.review_id AND r.actor_id=j.actor_id AND r.session_id=j.session_id
          AND r.branch_id=i.branch_id AND r.branch_slug=j.brand AND r.page_id=j.account_id AND r.status='sending'
          AND r.fingerprint=sha256(convert_to(jsonb_build_array(j.account_id,i.caption,
            substring(j.image_url from '-([a-f0-9]{64})[.]png$'))::text,'UTF8'));
      IF NOT FOUND THEN RAISE EXCEPTION 'Claim changed'; END IF;
    END IF;
    UPDATE private.autopilot_deliveries SET state=CASE WHEN receipt IS NULL THEN 'uncertain' ELSE 'sent' END,
      post_id=receipt,recorded_at=event_time WHERE id=j.id;
    RETURN jsonb_build_object('success',true);
  END IF;

  IF NOT private.autopilot_delivery_enabled() OR paused_now OR j.epoch<>epoch OR j.stopped_at IS NOT NULL OR j.due_at>event_time
    OR j.expires_at<=event_time OR j.nonce_until IS NULL OR j.nonce_until<=event_time
    OR j.day<>(event_time AT TIME ZONE 'America/New_York')::date OR i.status='held'
    OR j.state<>(CASE WHEN p_action IN ('photo','permitted') THEN 'sending' ELSE 'queued' END)
  THEN RAISE EXCEPTION 'Approval inactive'; END IF;
  PERFORM 1 FROM public.trellis_users u JOIN auth.sessions s ON s.user_id=u.auth_user_id
    WHERE u.id=j.actor_id AND u.status='active' AND u.role IN ('owner','admin') AND s.id=j.session_id
      AND coalesce((to_jsonb(s)->>'not_after')::timestamptz,'infinity')>event_time FOR SHARE OF u,s;
  IF NOT FOUND THEN RAISE EXCEPTION 'Session inactive'; END IF;
  target:=private.autopilot_destination(i);
  IF private.autopilot_pin(i,target,epoch) IS DISTINCT FROM j.pin OR target->>'accountId' IS DISTINCT FROM j.account_id
    OR EXISTS (SELECT FROM public.scheduled_social_posts s WHERE s.branch_id=i.branch_id AND s.platform=i.channel
       AND s.caption=i.caption AND s.status IN ('published','publishing','scheduled','needs_review'))
  THEN RAISE EXCEPTION 'Draft or grant changed'; END IF;
  IF p_action='permitted' THEN RETURN jsonb_build_object('success',true); END IF;
  IF p_action='photo' THEN RETURN jsonb_build_object('imageUrl',j.image_url); END IF;
  payload:=jsonb_build_object('brand',i.brand,'channel',i.channel,'appId',target->>'appId',
    'pageId',target->>'pageId','accountId',j.account_id,'imageUrl',j.image_url,'caption',i.caption,
    'legacy',target->'legacy');
  IF p_action='inspect' THEN RETURN payload; END IF;

  IF target->'legacy'='false'::jsonb THEN
    -- Reuse the same dedupe ledger, grant locks and provider receipt checks as
    -- Post Scheduler. No changes to the authenticated manual posting endpoint.
    handoff:=jsonb_build_object('actorId',j.actor_id,'sessionId',j.session_id,'branchId',i.branch_id,
      'bindingId',target->>'bindingId','platform',i.channel,'pageId',j.account_id,
      'caption',i.caption,'imageUrl',j.image_url);
    review:=public.trellis_facebook_dispatch('prepare',handoff);
    j.review_id:=(review->>'reviewId')::uuid;
    claimed:=public.trellis_facebook_dispatch('claim',handoff||jsonb_build_object('reviewId',j.review_id));
    IF claimed->>'pageId' IS DISTINCT FROM j.account_id OR claimed->>'appId' IS DISTINCT FROM target->>'appId'
      OR claimed->>'pageName' IS DISTINCT FROM j.account_name THEN RAISE EXCEPTION 'Invalid dispatch'; END IF;
    credential:=claimed->>'pageToken';
  ELSE
    SELECT extensions.pgp_sym_decrypt(decode(CASE WHEN i.channel='facebook' THEN c.legacy_page_token_encrypted
      ELSE c.access_token_encrypted END,'base64'),public.get_encryption_key()),
      extensions.pgp_sym_decrypt(decode(c.app_secret_encrypted,'base64'),public.get_encryption_key())
      INTO STRICT credential,app_credential
    FROM public.social_credentials c WHERE c.id=(target->>'credentialId')::uuid AND c.branch_id=i.branch_id::text
      AND c.platform=i.channel;
    IF nullif(btrim(app_credential),'') IS NULL THEN RAISE EXCEPTION 'App unavailable'; END IF;
    payload:=payload||jsonb_build_object('appToken',(target->>'appId')||'|'||app_credential);
  END IF;
  IF nullif(btrim(credential),'') IS NULL THEN RAISE EXCEPTION 'No Page credential'; END IF;
  UPDATE private.autopilot_deliveries SET state='sending',claimed_at=clock_timestamp(),
    review_id=j.review_id WHERE id=j.id;
  RETURN payload||jsonb_build_object('pageToken',credential);
EXCEPTION WHEN OTHERS THEN
  RAISE EXCEPTION 'Delivery unavailable' USING ERRCODE='42501';
END;
$service$;
REVOKE ALL ON FUNCTION public.autopilot_delivery(text,jsonb) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.autopilot_delivery(text,jsonb) TO service_role;

-- No job or request is created by reading a plan, marking reviewed or simply
-- running this timer. Only a confirmed, due job can receive a short-lived nonce.
CREATE OR REPLACE FUNCTION private.autopilot_tick()
RETURNS void LANGUAGE plpgsql SET search_path=pg_catalog AS $tick$
DECLARE
  j private.autopilot_deliveries%ROWTYPE;
  nonce text; req bigint; current_epoch bigint;
BEGIN
  IF NOT EXISTS (SELECT FROM private.autopilot_deliveries WHERE state='queued'
    AND due_at<=clock_timestamp() AND expires_at>clock_timestamp() AND nonce_hash IS NULL) THEN RETURN; END IF;
  IF NOT private.autopilot_delivery_enabled() THEN RETURN; END IF;
  SELECT stop_epoch INTO current_epoch FROM private.autopilot_control WHERE singleton AND NOT paused FOR SHARE;
  IF NOT FOUND THEN RETURN; END IF;
  FOR j IN SELECT * FROM private.autopilot_deliveries x WHERE x.state='queued' AND x.epoch=current_epoch
      AND x.due_at<=clock_timestamp() AND x.expires_at>clock_timestamp() AND x.nonce_hash IS NULL
      AND x.stopped_at IS NULL ORDER BY x.due_at LIMIT 10 FOR UPDATE SKIP LOCKED
  LOOP
    IF to_regprocedure('extensions.gen_random_bytes(integer)') IS NOT NULL THEN
      nonce:=encode(extensions.gen_random_bytes(32),'hex');
    ELSE
      nonce:=replace(gen_random_uuid()::text||gen_random_uuid()::text,'-','');
    END IF;
    BEGIN
      SELECT net.http_post(
        url:='https://horvjqqifgrzxesuxtfm.supabase.co/functions/v1/autopilot-delivery',
        headers:=jsonb_build_object('Content-Type','application/json','x-trellis-delivery',nonce),
        body:=jsonb_build_object('id',j.id),timeout_milliseconds:=150000) INTO STRICT req;
      IF req IS NULL THEN RAISE EXCEPTION 'Request unavailable'; END IF;
      UPDATE private.autopilot_deliveries SET nonce_hash=sha256(convert_to(nonce,'UTF8')),
        nonce_until=least(expires_at,clock_timestamp()+interval '3 minutes') WHERE id=j.id;
    EXCEPTION WHEN OTHERS THEN
      UPDATE private.autopilot_deliveries SET state='cancelled' WHERE id=j.id;
    END;
  END LOOP;
END;
$tick$;
REVOKE ALL ON FUNCTION private.autopilot_tick() FROM PUBLIC,anon,authenticated,service_role;

DO $timer$
DECLARE
  job_name constant text:='trellis-autopilot-delivery';
  timetable constant text:='* * * * *';
  statement constant text:='SELECT private.autopilot_tick()';
  new_job bigint;
BEGIN
  IF to_regclass('cron.job') IS NOT NULL THEN
    PERFORM pg_advisory_xact_lock(hashtext(job_name));
    IF EXISTS (SELECT FROM cron.job j WHERE j.jobname=job_name) THEN
      IF (SELECT count(*) FROM cron.job j WHERE j.jobname=job_name)<>1 OR NOT EXISTS (
        SELECT FROM cron.job j WHERE j.jobname=job_name AND j.schedule=timetable
        AND j.command=statement AND j.username=current_user AND j.database=current_database())
      THEN RAISE EXCEPTION 'Conflicting Autopilot delivery timer'; END IF;
    ELSE
      new_job:=cron.schedule(job_name,timetable,statement);
      PERFORM cron.alter_job(new_job,active:=false);
      IF NOT EXISTS (SELECT FROM cron.job j WHERE j.jobid=new_job AND j.active IS FALSE)
      THEN RAISE EXCEPTION 'Could not disable delivery'; END IF;
    END IF;
  ELSIF EXISTS (SELECT FROM pg_catalog.pg_extension WHERE extname='pg_cron') THEN
    RAISE EXCEPTION 'Scheduler unavailable';
  END IF;
END;
$timer$;
