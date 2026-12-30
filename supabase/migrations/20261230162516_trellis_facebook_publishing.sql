-- Publishing is a separate, explicit consent for one approved Facebook Page.
-- No existing login, token, job or scheduler is upgraded on installation.
ALTER TABLE private.meta_attempts
  ADD COLUMN IF NOT EXISTS purpose text NOT NULL DEFAULT 'read',
  ADD COLUMN IF NOT EXISTS read_revision bytea;
ALTER TABLE private.meta_attempts DROP CONSTRAINT IF EXISTS meta_attempt_purpose;
ALTER TABLE private.meta_attempts ADD CONSTRAINT meta_attempt_purpose CHECK (
  (purpose='read' AND read_revision IS NULL)
  OR (purpose='facebook_publish' AND read_revision IS NOT NULL AND octet_length(read_revision)=32)
);

CREATE TABLE IF NOT EXISTS private.meta_publish_grants (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  binding_id uuid NOT NULL REFERENCES private.trellis_meta_page_approvals(binding_id),
  attempt_id uuid NOT NULL UNIQUE REFERENCES private.meta_attempts(id),
  read_revision bytea NOT NULL CHECK (octet_length(read_revision)=32),
  page_token_encrypted bytea,
  verified_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  expires_at timestamptz NOT NULL CHECK (isfinite(expires_at)),
  revoked_at timestamptz,
  revoked_by uuid REFERENCES public.trellis_users(id),
  CHECK ((revoked_at IS NULL) = (page_token_encrypted IS NOT NULL)),
  CHECK ((revoked_at IS NULL) = (revoked_by IS NULL))
);
CREATE UNIQUE INDEX IF NOT EXISTS meta_publish_one_active ON private.meta_publish_grants(binding_id)
  WHERE revoked_at IS NULL;
ALTER TABLE private.meta_publish_grants ENABLE ROW LEVEL SECURITY;
-- Only the protected RPCs can handle the ciphertext. No generic credential
-- getter, browser role, scheduled post or webhook can select these grants.
REVOKE ALL ON private.meta_publish_grants FROM PUBLIC, anon, authenticated, service_role;

-- A refreshed read login, altered approval, or changed app configuration
-- invalidates pending write consent and active write grants. Pin encrypted
-- values and canonical timestamps, never plaintext or a session time zone.
CREATE OR REPLACE FUNCTION private.trellis_publish_read_revision(b private.meta_bindings)
RETURNS bytea LANGUAGE sql SET search_path = pg_catalog AS $$
  SELECT sha256(convert_to(jsonb_build_array(
    b.id,b.branch_id,b.branch_slug,b.page_id,b.page_name,a.app_id,a.secret_id,
    encode(a.secret_revision,'hex'),a.actor_id,a.session_id,extract(epoch FROM a.approved_at),
    extract(epoch FROM b.verified_at),extract(epoch FROM b.expires_at),
    encode(sha256(b.page_token_encrypted),'hex')
  )::text,'UTF8'))
  FROM private.trellis_meta_page_approvals a
  WHERE a.binding_id=b.id AND a.branch_id=b.branch_id AND a.page_id=b.page_id
    AND a.secret_id=b.app_secret_id AND a.secret_revision=b.source_revision AND a.actor_id=b.approved_by
    AND b.source_id IS NULL AND b.revoked_at IS NULL AND b.platform='facebook' AND b.instagram_id IS NULL
    AND b.verified_at<=clock_timestamp() AND isfinite(b.verified_at)
    AND b.expires_at>clock_timestamp() AND isfinite(b.expires_at) AND octet_length(b.page_token_encrypted)>0
$$;
REVOKE ALL ON FUNCTION private.trellis_publish_read_revision(private.meta_bindings)
  FROM PUBLIC, anon, authenticated, service_role;

-- Internal to the service-only RPCs. Call after actor/session authorization.
-- Use the same binding-first lock order as OAuth. Never decrypt here.
CREATE OR REPLACE FUNCTION private.trellis_publish_grant(p_branch uuid,p_binding uuid,p_page text)
RETURNS private.meta_publish_grants LANGUAGE plpgsql SET search_path = pg_catalog AS $$
DECLARE
  route record;
  b private.meta_bindings%ROWTYPE;
  g private.meta_publish_grants%ROWTYPE;
BEGIN
  IF (auth.jwt()->>'role') IS DISTINCT FROM 'service_role' THEN
    RAISE EXCEPTION 'Service role required' USING ERRCODE='42501';
  END IF;
  SELECT * INTO STRICT route FROM private.trellis_meta_target(p_branch,true)
    WHERE decision='approved' AND binding_id=p_binding AND page_id=p_page;
  SELECT m.* INTO STRICT b FROM private.meta_bindings m
    JOIN private.trellis_meta_page_approvals t ON t.binding_id=m.id
    WHERE m.id=p_binding AND m.revoked_at IS NULL
    AND m.branch_id=p_branch AND m.branch_slug=route.slug AND m.page_id=p_page AND m.page_name=route.page_name
    AND m.app_secret_id=route.secret_id AND m.source_revision=route.secret_revision AND t.app_id=route.app_id
    FOR UPDATE OF m FOR SHARE OF t;
  SELECT pg.* INTO STRICT g FROM private.meta_publish_grants pg
    JOIN private.meta_attempts a ON a.id=pg.attempt_id AND a.binding_id=pg.binding_id
    WHERE pg.binding_id=b.id AND pg.revoked_at IS NULL AND pg.expires_at>clock_timestamp()
      AND octet_length(pg.page_token_encrypted)>0 AND a.status='connected' AND a.purpose='facebook_publish'
      AND a.read_revision=pg.read_revision AND pg.read_revision=private.trellis_publish_read_revision(b)
    FOR UPDATE OF pg;
  RETURN g;
END;
$$;
REVOKE ALL ON FUNCTION private.trellis_publish_grant(uuid,uuid,text) FROM PUBLIC, anon, authenticated, service_role;

CREATE OR REPLACE FUNCTION public.meta_oauth_step(p_action text,p_data jsonb)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, extensions AS $$
DECLARE
  actor uuid; sid uuid; target uuid; channel text;
  route record; branch_slug text; chosen_app text; selection uuid;
  b private.meta_bindings%ROWTYPE;
  a private.meta_attempts%ROWTYPE;
  src public.social_credentials%ROWTYPE;
  nonce text; attempt uuid; secret text; valid_until timestamptz;
  publishing boolean;
  consent_kind text;
  read_pin bytea;
  active_grant private.meta_publish_grants%ROWTYPE;
  scopes jsonb := '["pages_show_list","pages_read_engagement"]'::jsonb;
BEGIN
  IF (auth.jwt()->>'role') IS DISTINCT FROM 'service_role' THEN
    RAISE EXCEPTION 'Service role required' USING ERRCODE='42501';
  END IF;
  IF p_action IS NULL OR p_action NOT IN ('options','begin','callback','claim','commit','cancel','fail','revoke','disable')
    OR jsonb_typeof(p_data) IS DISTINCT FROM 'object' THEN RAISE EXCEPTION 'Invalid action'; END IF;

  -- The server opts into write consent explicitly. An existing or malformed
  -- request cannot gain it. The provider redirect carries only opaque state.
  IF p_data ? 'publishing' AND (p_action IN ('callback','revoke') OR p_data->'publishing'<>'true'::jsonb)
    THEN RAISE EXCEPTION 'Invalid purpose'; END IF;
  IF p_action='callback' THEN
    -- Never accept the operator, branch or account from a provider redirect.
    -- Lock in the same order as a claim after resolving the opaque state.
    SELECT m.actor_id,m.session_id,m.id,x.branch_id,x.platform,m.purpose
      INTO STRICT actor,sid,attempt,target,channel,consent_kind
    FROM private.meta_attempts m JOIN private.meta_bindings x ON x.id=m.binding_id
    WHERE m.state_digest=sha256(convert_to(p_data->>'state','UTF8')) AND m.status='pending'
      AND m.expires_at>clock_timestamp() AND x.revoked_at IS NULL;
  ELSE
    consent_kind := CASE WHEN p_data ? 'publishing' THEN 'facebook_publish' ELSE 'read' END;
    actor := (p_data->>'actorId')::uuid;
    sid := (p_data->>'sessionId')::uuid;
    target := (p_data->>'branchId')::uuid;
    channel := p_data->>'platform';
    attempt := (p_data->>'attemptId')::uuid;
  END IF;

  publishing := consent_kind='facebook_publish';
  IF publishing THEN
    IF channel IS DISTINCT FROM 'facebook'
      OR (p_action IN ('begin','disable') AND p_data->'confirmed' IS DISTINCT FROM 'true'::jsonb)
      THEN RAISE EXCEPTION 'Publishing confirmation required'; END IF;
    scopes := scopes || '["pages_manage_posts"]'::jsonb;
  END IF;

  PERFORM 1 FROM public.trellis_users u JOIN auth.sessions s ON s.user_id=u.auth_user_id
    WHERE u.id=actor AND s.id=sid AND u.status='active' AND u.role IN ('owner','admin')
      AND coalesce((to_jsonb(s)->>'not_after')::timestamptz,'infinity')>clock_timestamp()
    FOR SHARE OF u,s;
  IF NOT FOUND THEN RAISE EXCEPTION 'Owner or admin session required' USING ERRCODE='42501'; END IF;

  -- Revocation must work even if the Vault entry or read grant is now
  -- unavailable. Disabling publishing leaves the read identity untouched.
  IF p_action IN ('revoke','disable') THEN
    IF p_action='disable' THEN
      IF NOT publishing THEN RAISE EXCEPTION 'Invalid purpose'; END IF;
      SELECT m.* INTO STRICT b FROM private.meta_bindings m
        JOIN private.trellis_meta_page_approvals t ON t.binding_id=m.id
        WHERE m.id=(p_data->>'bindingId')::uuid AND m.branch_id=target AND m.platform=channel
          AND m.page_id=p_data->>'pageId' AND m.revoked_at IS NULL
          AND t.branch_id=target AND t.page_id=m.page_id AND t.secret_id=m.app_secret_id FOR UPDATE OF m;
    ELSE
      UPDATE private.meta_bindings SET revoked_by=actor,revoked_at=clock_timestamp(),
        page_token_encrypted=NULL,expires_at=NULL
        WHERE id=(p_data->>'bindingId')::uuid AND branch_id=target
          AND platform=channel AND revoked_at IS NULL RETURNING * INTO STRICT b;
    END IF;
    UPDATE private.meta_publish_grants SET revoked_at=clock_timestamp(),revoked_by=actor,page_token_encrypted=NULL
      WHERE binding_id=b.id AND revoked_at IS NULL;
    UPDATE private.meta_attempts SET status='cancelled',code_encrypted=NULL,updated_at=clock_timestamp()
      WHERE binding_id=b.id AND status IN ('pending','returned','checking')
        AND (p_action='revoke' OR purpose='facebook_publish');
    RETURN jsonb_build_object('success',true);
  END IF;

  SELECT br.slug INTO STRICT branch_slug FROM public.branches br
    WHERE br.id=target AND br.is_active IS TRUE FOR SHARE;
  IF channel IS DISTINCT FROM 'facebook' THEN
    IF p_action='options' AND channel='instagram' AND branch_slug IN
        ('frontageiq','247-morning-brief','sweetwater-technology','pera') THEN
      RETURN jsonb_build_object('bindings','[]'::jsonb);
    END IF;
    RAISE EXCEPTION 'Unsupported channel';
  END IF;
  IF p_action='begin' AND NOT pg_try_advisory_xact_lock(hashtext('meta-bindings')) THEN
    RAISE EXCEPTION 'Approval busy';
  END IF;

  IF branch_slug='rejoice' THEN
    IF publishing THEN RAISE EXCEPTION 'Unsupported target'; END IF;
    src := private.rejoice_facebook_source(target);
    chosen_app := src.app_id;
    selection := src.id;
    SELECT * INTO b FROM private.meta_bindings m WHERE m.branch_id=target AND m.platform='facebook'
      AND m.branch_slug='rejoice' AND m.page_id='887035347819963' AND m.page_name='Rejoice, the app'
      AND m.source_id=src.id AND m.source_revision=private.meta_source_revision(src)
      AND m.app_secret_id IS NULL AND m.app_label='Rejoice' AND m.instagram_id IS NULL AND m.revoked_at IS NULL
      FOR UPDATE;
    IF b.id IS NULL THEN
      b.page_id := '887035347819963';
      b.page_name := 'Rejoice, the app';
      b.app_label := 'Rejoice';
    END IF;
  ELSE
    SELECT * INTO STRICT route FROM private.trellis_meta_target(target,p_action<>'options');
    IF route.decision IS DISTINCT FROM 'approved' THEN
      IF p_action='options' THEN RETURN jsonb_build_object('bindings','[]'::jsonb); END IF;
      RAISE EXCEPTION 'No current Trellis approval';
    END IF;
    chosen_app := route.app_id;
    selection := route.binding_id;
    SELECT * INTO STRICT b FROM private.meta_bindings m WHERE m.id=selection AND m.revoked_at IS NULL
      AND m.branch_id=target AND m.branch_slug=route.slug AND m.platform='facebook'
      AND m.page_id=route.page_id AND m.page_name=route.page_name AND m.instagram_id IS NULL
      AND m.source_id IS NULL AND m.app_secret_id=route.secret_id AND m.source_revision=route.secret_revision
      AND m.app_label='Trellis' FOR UPDATE;
  END IF;

  IF publishing THEN
    read_pin := private.trellis_publish_read_revision(b);
    IF read_pin IS NULL THEN
      IF p_action='options' THEN RETURN jsonb_build_object('bindings','[]'::jsonb); END IF;
      RAISE EXCEPTION 'Current read identity required';
    END IF;
  END IF;

  IF p_action='options' THEN
    IF publishing THEN
      BEGIN
        active_grant := private.trellis_publish_grant(target,b.id,b.page_id);
        valid_until := active_grant.expires_at;
      EXCEPTION WHEN no_data_found THEN valid_until := NULL;
      END;
    ELSE
      valid_until := b.expires_at;
    END IF;
    RETURN jsonb_build_object('bindings',jsonb_build_array(jsonb_build_object(
      'id',selection,'appLabel',private.trellis_meta_app_label(chosen_app),
      'appId',chosen_app,'pageId',b.page_id,
      'pageName',b.page_name,'instagramId',NULL,'expiresAt',valid_until,
      'connected',CASE WHEN publishing THEN valid_until IS NOT NULL ELSE
        b.page_token_encrypted IS NOT NULL AND b.verified_at IS NOT NULL
        AND b.expires_at>clock_timestamp() AND isfinite(b.expires_at) END)));
  END IF;

  IF p_action='begin' THEN
    IF selection IS DISTINCT FROM (p_data->>'bindingId')::uuid
      OR b.page_id IS DISTINCT FROM p_data->>'pageId' OR p_data->>'instagramId' IS NOT NULL
      THEN RAISE EXCEPTION 'Account mismatch'; END IF;
    IF b.id IS NULL AND branch_slug='rejoice' THEN
      INSERT INTO private.meta_bindings(branch_id,branch_slug,platform,source_id,source_revision,
        app_label,page_id,page_name,approved_by)
        VALUES (target,'rejoice','facebook',src.id,private.meta_source_revision(src),
          b.app_label,b.page_id,b.page_name,actor) RETURNING * INTO b;
    END IF;
    IF EXISTS (SELECT 1 FROM private.meta_attempts m WHERE m.binding_id=b.id AND m.purpose=consent_kind
      AND m.status='checking' AND m.expires_at>clock_timestamp()) THEN
      RAISE EXCEPTION 'Verification in progress';
    END IF;
    UPDATE private.meta_attempts SET
      status=CASE WHEN expires_at<=clock_timestamp() THEN 'expired' ELSE 'cancelled' END,
      code_encrypted=NULL,updated_at=clock_timestamp()
      WHERE binding_id=b.id AND purpose=consent_kind AND status IN ('pending','returned','checking');
    nonce := 'meta.'||gen_random_uuid()::text;
    INSERT INTO private.meta_attempts(binding_id,actor_id,session_id,state_digest,status,purpose,read_revision)
      VALUES (b.id,actor,sid,sha256(convert_to(nonce,'UTF8')),'pending',consent_kind,read_pin) RETURNING id INTO attempt;
    RETURN jsonb_build_object('state',nonce,'attemptId',attempt,'appId',chosen_app,
      'pageId',b.page_id,'pageName',b.page_name);
  END IF;

  SELECT * INTO STRICT a FROM private.meta_attempts m WHERE m.id=attempt
    AND m.actor_id=actor AND m.session_id=sid AND m.binding_id=b.id
    AND m.purpose=consent_kind AND m.read_revision IS NOT DISTINCT FROM read_pin
    AND m.expires_at>clock_timestamp() FOR UPDATE;
  IF p_action IN ('cancel','fail') AND a.status IN ('pending','returned','checking') THEN
    UPDATE private.meta_attempts SET status=CASE WHEN p_action='fail' THEN 'failed' ELSE 'cancelled' END,
      code_encrypted=NULL,updated_at=clock_timestamp() WHERE id=a.id;
    RETURN jsonb_build_object('success',true);
  END IF;
  IF p_action='claim' AND a.status='pending' THEN RETURN jsonb_build_object('pending',true); END IF;
  IF p_action IN ('callback','claim','commit') AND nullif(btrim(public.get_encryption_key()),'') IS NULL THEN
    RAISE EXCEPTION 'Credential encryption unavailable';
  END IF;
  IF p_action='callback' AND a.status='pending'
    AND a.state_digest=sha256(convert_to(p_data->>'state','UTF8'))
    AND (p_data->>'code' IS NULL OR length(p_data->>'code') BETWEEN 1 AND 4096) THEN
    UPDATE private.meta_attempts SET
      status=CASE WHEN p_data->>'code' IS NULL THEN 'cancelled' ELSE 'returned' END,
      code_encrypted=pgp_sym_encrypt(p_data->>'code',public.get_encryption_key()),
      updated_at=clock_timestamp() WHERE id=a.id;
    RETURN jsonb_build_object('success',true);
  END IF;
  IF p_action='claim' AND a.status='returned' AND a.code_encrypted IS NOT NULL THEN
    UPDATE private.meta_attempts SET status='checking',code_encrypted=NULL,updated_at=clock_timestamp() WHERE id=a.id;
    -- The locked Vault revision and the original single-use attempt must
    -- match before the app secret is read. Only the server sees this result.
    IF branch_slug='rejoice' THEN
      secret := pgp_sym_decrypt(decode(src.app_secret_encrypted,'base64'),public.get_encryption_key());
    ELSE
      EXECUTE 'SELECT decrypted_secret FROM vault.decrypted_secrets WHERE id=$1'
        INTO STRICT secret USING b.app_secret_id;
      IF secret IS NULL OR secret !~ '^[0-9a-fA-F]{32}$' THEN RAISE EXCEPTION 'Invalid app configuration'; END IF;
    END IF;
    RETURN jsonb_build_object('appId',chosen_app,'appSecret',secret,
      'code',pgp_sym_decrypt(a.code_encrypted,public.get_encryption_key()),
      'pageId',b.page_id,'pageName',b.page_name,'instagramId',NULL)
      || CASE WHEN publishing THEN '{"publishing":true}'::jsonb ELSE '{}'::jsonb END;
  END IF;
  IF p_action='commit' AND a.status='checking' THEN
    valid_until := (p_data->>'expiresAt')::timestamptz;
    IF b.page_id IS DISTINCT FROM p_data->>'pageId' OR b.page_name IS DISTINCT FROM p_data->>'pageName'
      OR p_data->>'instagramId' IS NOT NULL OR p_data->'scopes' IS DISTINCT FROM scopes
      OR jsonb_typeof(p_data->'pageToken') IS DISTINCT FROM 'string'
      OR nullif(btrim(p_data->>'pageToken'),'') IS NULL OR valid_until IS NULL
      OR NOT isfinite(valid_until) OR valid_until<=clock_timestamp() THEN RAISE EXCEPTION 'Unverified identity'; END IF;
    -- Only a successful verification retires the previous grant. A read
    -- refresh invalidates outstanding write consent, never promotes it.
    UPDATE private.meta_publish_grants SET revoked_at=clock_timestamp(),revoked_by=actor,page_token_encrypted=NULL
      WHERE binding_id=b.id AND revoked_at IS NULL;
    IF publishing THEN
      IF read_pin IS DISTINCT FROM private.trellis_publish_read_revision(b)
        THEN RAISE EXCEPTION 'Read identity changed'; END IF;
      INSERT INTO private.meta_publish_grants(binding_id,attempt_id,read_revision,page_token_encrypted,expires_at)
        VALUES(b.id,a.id,read_pin,pgp_sym_encrypt(p_data->>'pageToken',public.get_encryption_key()),
          least(valid_until,b.expires_at));
    ELSE
      UPDATE private.meta_attempts SET status='cancelled',code_encrypted=NULL,updated_at=clock_timestamp()
        WHERE binding_id=b.id AND purpose='facebook_publish' AND status IN ('pending','returned','checking');
      UPDATE private.meta_bindings SET page_token_encrypted=pgp_sym_encrypt(p_data->>'pageToken',public.get_encryption_key()),
        expires_at=valid_until,verified_at=clock_timestamp() WHERE id=b.id;
    END IF;
    UPDATE private.meta_attempts SET status='connected',updated_at=clock_timestamp() WHERE id=a.id;
    RETURN jsonb_build_object('success',true);
  END IF;
  RAISE EXCEPTION 'Invalid transition';
EXCEPTION WHEN insufficient_privilege THEN
  RAISE EXCEPTION 'Authorization required' USING ERRCODE='42501';
WHEN OTHERS THEN
  RAISE EXCEPTION 'Meta authorization unavailable';
END;
$$;
REVOKE ALL ON FUNCTION public.meta_oauth_step(text,jsonb) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.meta_oauth_step(text,jsonb) TO service_role;

-- A manual review is a short-lived approval of one immutable request. The
-- receipt retains digests, not another copy of the draft or any credential.
CREATE TABLE IF NOT EXISTS private.meta_facebook_dispatches (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  actor_id uuid NOT NULL REFERENCES public.trellis_users(id),
  session_id uuid NOT NULL,
  branch_id uuid NOT NULL REFERENCES public.branches(id),
  branch_slug text NOT NULL,
  binding_id uuid NOT NULL REFERENCES private.meta_bindings(id),
  grant_id uuid NOT NULL REFERENCES private.meta_publish_grants(id),
  grant_revision bytea NOT NULL,
  page_id text NOT NULL,
  app_id text NOT NULL,
  fingerprint bytea NOT NULL,
  review_digest bytea NOT NULL,
  status text NOT NULL DEFAULT 'prepared' CHECK (status IN ('prepared','sending','sent','uncertain')),
  created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  expires_at timestamptz NOT NULL,
  claimed_at timestamptz,
  recorded_at timestamptz,
  post_id text UNIQUE,
  history_id uuid UNIQUE,
  CHECK (expires_at>created_at AND expires_at<=created_at+interval '10 minutes'),
  CHECK ((status='prepared') = (claimed_at IS NULL)),
  CHECK ((status IN ('sent','uncertain')) = (recorded_at IS NOT NULL)),
  CHECK ((status='sent') = (post_id IS NOT NULL) AND (status='sent') = (history_id IS NOT NULL)),
  CHECK (post_id IS NULL OR post_id ~ ('^'||page_id||'_[1-9][0-9]{0,29}$'))
);
-- The unique index arbitrates even when two different sessions reviewed
-- the same content. An interrupted or ambiguous send never becomes retryable
-- through expiry, changing the actor, or replacing the grant.
CREATE UNIQUE INDEX IF NOT EXISTS meta_facebook_dispatched_once
  ON private.meta_facebook_dispatches(fingerprint) WHERE status<>'prepared';
ALTER TABLE private.meta_facebook_dispatches ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON private.meta_facebook_dispatches FROM PUBLIC, anon, authenticated, service_role;
GRANT SELECT ON private.meta_facebook_dispatches TO service_role;
DROP POLICY IF EXISTS "Service audit read" ON private.meta_facebook_dispatches;
CREATE POLICY "Service audit read" ON private.meta_facebook_dispatches
  FOR SELECT TO service_role USING (true);

CREATE OR REPLACE FUNCTION public.trellis_facebook_dispatch(p_action text,p_data jsonb)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, extensions AS $$
DECLARE
  fields text[] := ARRAY['actorId','sessionId','branchId','bindingId','platform','pageId','caption','imageUrl'];
  actor uuid; sid uuid; target uuid; binding uuid; page text; body text; image text;
  route record; credential private.meta_publish_grants%ROWTYPE;
  receipt private.meta_facebook_dispatches%ROWTYPE;
  session_end timestamptz; event_time timestamptz;
  content_hash bytea; approval_hash bytea; revision bytea; photo_digest text;
  provider_post text; history uuid; page_token text;
BEGIN
  IF p_action IN ('claim','record') THEN fields := array_append(fields,'reviewId'); END IF;
  IF p_action='record' THEN fields := array_append(fields,'postId'); END IF;
  IF (auth.jwt()->>'role') IS DISTINCT FROM 'service_role'
    OR p_action IS NULL OR p_action NOT IN ('prepare','claim','record')
    OR jsonb_typeof(p_data) IS DISTINCT FROM 'object' OR NOT (p_data ?& fields)
    OR p_data-fields <> '{}'::jsonb OR p_data->>'platform' IS DISTINCT FROM 'facebook'
    OR EXISTS (SELECT 1 FROM jsonb_each(p_data) WHERE jsonb_typeof(value)<>'string'
      AND NOT (key IN ('imageUrl','postId') AND jsonb_typeof(value)='null'))
  THEN RAISE EXCEPTION 'Invalid request'; END IF;
  actor := (p_data->>'actorId')::uuid;
  sid := (p_data->>'sessionId')::uuid;
  target := (p_data->>'branchId')::uuid;
  binding := (p_data->>'bindingId')::uuid;
  page := p_data->>'pageId';
  body := p_data->>'caption';
  image := p_data->>'imageUrl';
  -- JSONB rejects NUL. Match the Edge controls and its UTF-16 length limit
  -- (supplementary characters count twice), preserving internal line feeds.
  IF page !~ '^[1-9][0-9]{0,29}$' OR length(body) NOT BETWEEN 1 AND 5000
    OR length(regexp_replace(body COLLATE "C",U&'[\+010000-\+10FFFF]','xx','g'))>5000
    OR body COLLATE "C" ~ U&'[\0001-\0009\000B-\001F\007F]'
    OR body<>btrim(body,U&' \0009\000A\000B\000C\000D\00A0\1680\2000\2001\2002\2003\2004\2005\2006\2007\2008\2009\200A\2028\2029\202F\205F\3000\FEFF')
  THEN RAISE EXCEPTION 'Invalid post'; END IF;
  SELECT coalesce((to_jsonb(s)->>'not_after')::timestamptz,'infinity')
    INTO STRICT session_end FROM public.trellis_users u JOIN auth.sessions s ON s.user_id=u.auth_user_id
    WHERE u.id=actor AND s.id=sid AND u.status='active' AND u.role IN ('owner','admin')
      AND coalesce((to_jsonb(s)->>'not_after')::timestamptz,'infinity')>clock_timestamp()
    FOR SHARE OF u,s;

  -- Reuploading the same bytes changes the Storage path. Deduplicate by
  -- verified bytes, but bind each individual approval to its exact URL.
  photo_digest := substring(image from '-([a-f0-9]{64})[.][a-zA-Z]+$');
  IF image IS NOT NULL AND photo_digest IS NULL THEN RAISE EXCEPTION 'Invalid image'; END IF;
  content_hash := sha256(convert_to(jsonb_build_array(page,body,photo_digest)::text,'UTF8'));
  IF p_action<>'record' THEN
    -- The helper locks the current approval, its exact read identity and
    -- publishing grant. It never releases the encrypted grant to a client.
    credential := private.trellis_publish_grant(target,binding,page);
    SELECT * INTO STRICT route FROM private.trellis_meta_target(target,true);
    IF route.decision IS DISTINCT FROM 'approved' OR route.page_id IS DISTINCT FROM page
      OR route.binding_id IS DISTINCT FROM binding OR credential.id IS NULL
      OR credential.binding_id IS DISTINCT FROM binding OR credential.revoked_at IS NOT NULL
      OR credential.page_token_encrypted IS NULL OR credential.read_revision IS NULL
      OR credential.expires_at IS NULL OR NOT isfinite(credential.expires_at)
      OR credential.expires_at<=clock_timestamp()
    THEN RAISE EXCEPTION 'Unavailable grant'; END IF;
    IF image IS NOT NULL AND image !~ (
      '^https://horvjqqifgrzxesuxtfm[.]supabase[.]co/storage/v1/object/public/avatars/social/'||
      route.slug||'-[0-9]{13}-[0-9a-f]{64}[.]([Pp][Nn][Gg]|[Jj][Pp][Ee]?[Gg]|[Ww][Ee][Bb][Pp])$'
    ) THEN RAISE EXCEPTION 'Invalid image'; END IF;
    revision := sha256(convert_to(jsonb_build_array(credential.id,encode(credential.read_revision,'hex'),
      encode(sha256(credential.page_token_encrypted),'hex'),extract(epoch FROM credential.expires_at))::text,'UTF8'));
  END IF;

  IF p_action='prepare' THEN
    IF EXISTS (SELECT 1 FROM private.meta_facebook_dispatches d
      WHERE d.fingerprint=content_hash AND d.status<>'prepared')
    THEN RAISE EXCEPTION 'Already dispatched'; END IF;
    receipt.id := gen_random_uuid();
    receipt.branch_slug := route.slug;
    receipt.app_id := route.app_id;
    receipt.grant_id := credential.id;
    receipt.grant_revision := revision;
    receipt.created_at := clock_timestamp();
    receipt.expires_at := least(receipt.created_at+interval '10 minutes',session_end,credential.expires_at);
  ELSE
    SELECT * INTO STRICT receipt FROM private.meta_facebook_dispatches d
      WHERE d.id=(p_data->>'reviewId')::uuid AND d.actor_id=actor AND d.session_id=sid
        AND d.branch_id=target AND d.binding_id=binding AND d.page_id=page AND d.fingerprint=content_hash
      FOR UPDATE;
  END IF;
  approval_hash := sha256(convert_to(jsonb_build_array(receipt.id,actor,sid,target,receipt.branch_slug,
    binding,receipt.grant_id,encode(receipt.grant_revision,'hex'),page,receipt.app_id,
    extract(epoch FROM receipt.expires_at),encode(content_hash,'hex'),image)::text,'UTF8'));
  IF p_action='prepare' THEN
    INSERT INTO private.meta_facebook_dispatches(id,actor_id,session_id,branch_id,branch_slug,binding_id,
      grant_id,grant_revision,page_id,app_id,fingerprint,review_digest,created_at,expires_at)
      VALUES (receipt.id,actor,sid,target,receipt.branch_slug,binding,receipt.grant_id,revision,page,
        receipt.app_id,content_hash,approval_hash,receipt.created_at,receipt.expires_at);
    RETURN jsonb_build_object('reviewId',receipt.id,'expiresAt',receipt.expires_at,
      'caption',body,'imageUrl',image,'pageId',page,'pageName',route.page_name,'appId',receipt.app_id);
  END IF;
  IF receipt.review_digest IS DISTINCT FROM approval_hash THEN RAISE EXCEPTION 'Review changed'; END IF;

  event_time := clock_timestamp();
  IF p_action='claim' THEN
    IF receipt.status<>'prepared' OR receipt.expires_at<=event_time OR session_end<=event_time
      OR receipt.branch_slug IS DISTINCT FROM route.slug OR receipt.app_id IS DISTINCT FROM route.app_id
      OR receipt.grant_id IS DISTINCT FROM credential.id OR receipt.grant_revision IS DISTINCT FROM revision
    THEN RAISE EXCEPTION 'Review unavailable'; END IF;
    -- Acquire the permanent duplicate guard before decrypting the token.
    UPDATE private.meta_facebook_dispatches SET status='sending',claimed_at=event_time WHERE id=receipt.id;
    page_token := pgp_sym_decrypt(credential.page_token_encrypted,public.get_encryption_key());
    IF nullif(btrim(page_token),'') IS NULL THEN RAISE EXCEPTION 'Invalid credential'; END IF;
    RETURN jsonb_build_object('pageToken',page_token,'pageId',page,'pageName',route.page_name,'appId',receipt.app_id);
  END IF;

  -- The result may arrive after review expiry or grant revocation. This
  -- operation records only the already-claimed send and never reads a token.
  provider_post := p_data->>'postId';
  IF provider_post IS NOT NULL AND provider_post !~ ('^'||page||'_[1-9][0-9]{0,29}$')
    THEN RAISE EXCEPTION 'Invalid post ID'; END IF;
  IF receipt.status IN ('sent','uncertain') AND receipt.post_id IS NOT DISTINCT FROM provider_post THEN
    RETURN jsonb_build_object('success',true);
  END IF;
  IF receipt.status<>'sending' THEN RAISE EXCEPTION 'No matching claim'; END IF;
  IF provider_post IS NOT NULL THEN
    -- Match the scheduler's existing image/empty-array convention for
    -- text-only Facebook history. No row is ever queued for delivery.
    INSERT INTO public.scheduled_social_posts(branch_id,branch_slug,platform,caption,media_type,media_urls,
      scheduled_for,status,attempts,post_id,published_at,source,created_by)
      VALUES (target,receipt.branch_slug,'facebook',body,'image',
        CASE WHEN image IS NULL THEN '[]'::jsonb ELSE jsonb_build_array(image) END,
        event_time,'published',1,provider_post,event_time,'facebook_manual',actor)
      RETURNING id INTO STRICT history;
  END IF;
  UPDATE private.meta_facebook_dispatches
    SET status=CASE WHEN provider_post IS NULL THEN 'uncertain' ELSE 'sent' END,
      post_id=provider_post,history_id=history,recorded_at=event_time WHERE id=receipt.id;
  RETURN jsonb_build_object('success',true);
EXCEPTION WHEN OTHERS THEN
  RAISE EXCEPTION 'Facebook dispatch unavailable' USING ERRCODE='42501';
END;
$$;
REVOKE ALL ON FUNCTION public.trellis_facebook_dispatch(text,jsonb) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.trellis_facebook_dispatch(text,jsonb) TO service_role;
