-- No app, Page or grant is enabled by this migration. These read-only
-- connections are deliberately invisible to legacy publishing workers.
CREATE SCHEMA IF NOT EXISTS private;

CREATE TABLE IF NOT EXISTS private.meta_bindings (
  id uuid PRIMARY KEY DEFAULT uuid_generate_v4(),
  branch_id uuid NOT NULL REFERENCES public.branches(id),
  branch_slug text NOT NULL,
  platform text NOT NULL CHECK (platform IN ('facebook','instagram')),
  source_id uuid NOT NULL REFERENCES public.social_credentials(id),
  source_revision bytea NOT NULL,
  app_label text NOT NULL CHECK (length(app_label) BETWEEN 1 AND 120),
  page_id text NOT NULL CHECK (page_id ~ '^[1-9][0-9]{0,29}$'),
  page_name text NOT NULL CHECK (length(page_name) BETWEEN 1 AND 120),
  instagram_id text,
  CHECK ((platform = 'facebook' AND instagram_id IS NULL) OR
    (platform = 'instagram' AND instagram_id IS NOT NULL AND instagram_id ~ '^[1-9][0-9]{0,29}$')),
  approved_by uuid NOT NULL REFERENCES public.trellis_users(id),
  approved_at timestamptz NOT NULL DEFAULT now(),
  revoked_by uuid REFERENCES public.trellis_users(id),
  revoked_at timestamptz,
  page_token_encrypted bytea,
  expires_at timestamptz,
  verified_at timestamptz,
  CHECK ((page_token_encrypted IS NULL) = (expires_at IS NULL))
);

CREATE UNIQUE INDEX IF NOT EXISTS meta_branch_route ON private.meta_bindings(branch_id, platform) WHERE revoked_at IS NULL;
CREATE UNIQUE INDEX IF NOT EXISTS meta_page_route ON private.meta_bindings(page_id, platform) WHERE revoked_at IS NULL;
CREATE UNIQUE INDEX IF NOT EXISTS meta_ig_route ON private.meta_bindings(instagram_id) WHERE revoked_at IS NULL AND instagram_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS meta_source ON private.meta_bindings(source_id);

-- Each row is also a credential-free audit record once the short-lived,
-- encrypted callback code has been consumed or discarded.
CREATE TABLE IF NOT EXISTS private.meta_attempts (
  id uuid PRIMARY KEY DEFAULT uuid_generate_v4(),
  binding_id uuid NOT NULL REFERENCES private.meta_bindings(id),
  actor_id uuid NOT NULL REFERENCES public.trellis_users(id),
  session_id uuid NOT NULL,
  state_digest bytea NOT NULL UNIQUE,
  status text NOT NULL CHECK (status IN ('pending','returned','checking','connected','failed','cancelled','expired')),
  code_encrypted bytea,
  created_at timestamptz NOT NULL DEFAULT now(),
  expires_at timestamptz NOT NULL DEFAULT now() + interval '5 minutes',
  updated_at timestamptz NOT NULL DEFAULT now(),
  CHECK ((status = 'returned') = (code_encrypted IS NOT NULL))
);
CREATE INDEX IF NOT EXISTS meta_attempt_binding ON private.meta_attempts(binding_id);
CREATE INDEX IF NOT EXISTS meta_attempt_expiry ON private.meta_attempts(expires_at)
  WHERE status IN ('pending','returned','checking');

ALTER TABLE private.meta_bindings ENABLE ROW LEVEL SECURITY;
ALTER TABLE private.meta_attempts ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON private.meta_bindings, private.meta_attempts FROM PUBLIC, anon, authenticated;
DROP POLICY IF EXISTS "Service only" ON private.meta_bindings;
CREATE POLICY "Service only" ON private.meta_bindings FOR ALL TO service_role USING (true) WITH CHECK (true);
DROP POLICY IF EXISTS "Service only" ON private.meta_attempts;
CREATE POLICY "Service only" ON private.meta_attempts FOR ALL TO service_role USING (true) WITH CHECK (true);

-- Hash the source identity and encrypted app configuration, never the user
-- login. A rotated or reassigned source cannot complete a previous approval.
CREATE OR REPLACE FUNCTION private.meta_source_revision(c public.social_credentials)
RETURNS bytea LANGUAGE sql IMMUTABLE SET search_path = '' AS $$
  SELECT sha256(convert_to(concat_ws('|',c.id,c.branch_id,c.platform,c.app_id,c.app_secret_encrypted),'UTF8'))
$$;
REVOKE ALL ON FUNCTION private.meta_source_revision(public.social_credentials) FROM PUBLIC, anon, authenticated;

-- Only the Edge service can submit verified operator/session IDs. Neither
-- approval nor revocation is a browser action. A new source version requires
-- explicit revocation, reapproval and an independent login.
CREATE OR REPLACE FUNCTION public.meta_oauth_step(p_action text, p_data jsonb)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, extensions AS $$
DECLARE
  actor uuid := (p_data->>'actorId')::uuid;
  sid uuid := (p_data->>'sessionId')::uuid;
  target uuid := (p_data->>'branchId')::uuid;
  channel text := p_data->>'platform';
  slug text;
  expected_name text;
  b private.meta_bindings%ROWTYPE;
  a private.meta_attempts%ROWTYPE;
  src public.social_credentials%ROWTYPE;
  nonce text;
  scopes jsonb := '["pages_show_list","pages_read_engagement"]'::jsonb;
  valid_until timestamptz;
BEGIN
  IF (auth.jwt()->>'role') IS DISTINCT FROM 'service_role' THEN
    RAISE EXCEPTION 'Service role required' USING ERRCODE = '42501';
  END IF;
  IF p_action IN ('callback','claim','commit') AND nullif(btrim(public.get_encryption_key()), '') IS NULL THEN
    RAISE EXCEPTION 'Credential encryption unavailable';
  END IF;
  IF p_action = 'callback' THEN
    -- A provider redirect can deposit one code only. It cannot select the
    -- actor, branch, app, account or the session which can redeem that code.
    UPDATE private.meta_attempts SET
      status = CASE WHEN p_data->>'code' IS NULL THEN 'cancelled' ELSE 'returned' END,
      code_encrypted = pgp_sym_encrypt(p_data->>'code', public.get_encryption_key()), updated_at = now()
    WHERE state_digest = sha256(convert_to(p_data->>'state','UTF8'))
      AND status = 'pending' AND expires_at > clock_timestamp()
      AND (p_data->>'code' IS NULL OR length(p_data->>'code') BETWEEN 1 AND 4096);
    IF NOT FOUND THEN RAISE EXCEPTION 'Invalid or expired consent'; END IF;
    RETURN jsonb_build_object('success',true);
  END IF;

  PERFORM 1 FROM public.trellis_users u JOIN auth.sessions s ON s.user_id = u.auth_user_id
    WHERE u.id = actor AND s.id = sid AND u.status = 'active' AND u.role IN ('owner','admin')
      AND coalesce((to_jsonb(s)->>'not_after')::timestamptz, 'infinity') > clock_timestamp()
    FOR SHARE OF u, s;
  IF NOT FOUND THEN RAISE EXCEPTION 'Owner or admin session required' USING ERRCODE = '42501'; END IF;
  -- Remain able to erase a grant after the branch or its source is disabled.
  IF p_action = 'revoke' THEN
    UPDATE private.meta_bindings SET revoked_by = actor, revoked_at = now(), page_token_encrypted = NULL,
      expires_at = NULL WHERE id = (p_data->>'bindingId')::uuid AND branch_id = target
      AND platform = channel AND revoked_at IS NULL RETURNING * INTO b;
    IF NOT FOUND THEN RAISE EXCEPTION 'Missing binding'; END IF;
    UPDATE private.meta_attempts SET status = 'cancelled', code_encrypted = NULL, updated_at = now()
      WHERE binding_id = b.id AND status IN ('pending','returned','checking');
    RETURN jsonb_build_object('success',true);
  END IF;
  SELECT br.slug INTO slug FROM public.branches br WHERE br.id = target AND br.is_active IS TRUE
    AND (br.slug <> 'pera' OR br.website_url ~* '^https://(www[.])?hellopera[.]com(/|$)') FOR SHARE;
  expected_name := CASE slug WHEN 'frontageiq' THEN 'Frontage IQ'
    WHEN '247-morning-brief' THEN '24/7 Morning Brief'
    WHEN 'sweetwater-technology' THEN 'Sweetwater Technology' WHEN 'pera' THEN 'Pera' END;
  IF expected_name IS NULL OR channel IS NULL OR channel NOT IN ('facebook','instagram') THEN
    RAISE EXCEPTION 'Unapproved target';
  END IF;
  IF channel = 'instagram' THEN scopes := scopes || '["instagram_basic"]'::jsonb; END IF;

  IF p_action = 'sources' THEN
    -- For comparison only. Groups are meaningful within this result set and
    -- never authorize reuse. No app IDs, encrypted values or tokens returned.
    RETURN jsonb_build_object('sources', (
      SELECT coalesce(jsonb_agg(to_jsonb(candidate) ORDER BY candidate."branchSlug", candidate.platform), '[]'::jsonb)
      FROM (
        SELECT c.id AS "sourceId", sb.slug AS "branchSlug", c.platform,
          dense_rank() OVER (ORDER BY c.app_id) AS "appGroup"
        FROM public.social_credentials c JOIN public.branches sb ON sb.id::text = c.branch_id
        WHERE sb.is_active IS TRUE AND c.branch_social_account_id IS NULL
          AND c.platform IN ('facebook','instagram') AND c.status = 'active' AND c.is_valid IS TRUE
          AND c.app_id ~ '^[1-9][0-9]{0,29}$' AND c.app_secret_encrypted <> ''
      ) candidate));
  END IF;
  IF p_action = 'approve' THEN
    -- Protected provisioning step. Never infer the source app from a name,
    -- a default credential or the first connected branch.
    SELECT c.* INTO src FROM public.social_credentials c JOIN public.branches sb ON sb.id::text = c.branch_id
      WHERE c.id = (p_data->>'sourceId')::uuid AND sb.is_active IS TRUE
      AND c.branch_social_account_id IS NULL AND c.platform IN ('facebook','instagram')
      AND c.status = 'active' AND c.is_valid IS TRUE AND c.app_id = p_data->>'expectedAppId'
      AND c.app_id ~ '^[1-9][0-9]{0,29}$' AND c.app_secret_encrypted <> '' FOR SHARE OF c, sb;
    IF NOT FOUND OR p_data->>'pageName' IS DISTINCT FROM expected_name THEN
      RAISE EXCEPTION 'App or Page approval mismatch';
    END IF;
    -- Serialize the two platforms for a Page and both channels for a branch.
    PERFORM pg_advisory_xact_lock(hashtext('meta-bindings'));
    IF EXISTS (
      SELECT 1 FROM private.meta_bindings prior WHERE prior.revoked_at IS NULL AND (
        (prior.page_id = p_data->>'pageId' AND prior.branch_id <> target) OR
        (prior.branch_id = target AND prior.page_id IS DISTINCT FROM p_data->>'pageId'))
    ) OR EXISTS (
      SELECT 1 FROM public.social_credentials c WHERE c.platform IN ('facebook','instagram')
      AND (c.branch_id = target::text OR c.platform_metadata->>'page_id' = p_data->>'pageId'
        OR c.platform_metadata->>'instagram_business_account_id' = p_data->>'instagramId'
        OR c.platform_metadata->>'ig_user_id' = p_data->>'instagramId'
        OR c.platform_user_id IN (p_data->>'pageId',p_data->>'instagramId'))
    ) THEN RAISE EXCEPTION 'Resolve existing identity before approval'; END IF;
    INSERT INTO private.meta_bindings(branch_id,branch_slug,platform,source_id,source_revision,
      app_label,page_id,page_name,instagram_id,approved_by)
    VALUES (target,slug,channel,src.id,private.meta_source_revision(src),btrim(p_data->>'appLabel'),
      p_data->>'pageId',expected_name,p_data->>'instagramId',actor) RETURNING * INTO b;
    RETURN jsonb_build_object('bindingId',b.id);
  END IF;

  -- As with revoke, lock the binding before touching any of its attempts.
  -- A callback only updates one attempt and never waits for a binding lock.
  SELECT * INTO b FROM private.meta_bindings m WHERE m.branch_id = target AND m.platform = channel
    AND m.branch_slug = slug AND m.page_name = expected_name AND m.revoked_at IS NULL FOR UPDATE;
  IF NOT FOUND AND p_action = 'options' AND channel = 'instagram' THEN
    -- Display a missing-linkage hint only. An Instagram begin/claim never
    -- resolves to this Page's Facebook approval or any Facebook grant.
    SELECT * INTO b FROM private.meta_bindings m WHERE m.branch_id = target AND m.platform = 'facebook'
      AND m.branch_slug = slug AND m.page_name = expected_name AND m.revoked_at IS NULL;
    b.page_token_encrypted := NULL;
    b.expires_at := NULL;
  END IF;
  SELECT c.* INTO src FROM public.social_credentials c JOIN public.branches sb ON sb.id::text = c.branch_id
    WHERE c.id = b.source_id AND sb.is_active IS TRUE AND c.is_valid IS TRUE AND c.status = 'active'
    AND c.branch_social_account_id IS NULL AND private.meta_source_revision(c) = b.source_revision FOR SHARE OF c,sb;
  IF NOT FOUND THEN
    IF p_action = 'options' THEN RETURN jsonb_build_object('bindings','[]'::jsonb); END IF;
    RAISE EXCEPTION 'Missing or changed app binding';
  END IF;
  IF p_action = 'options' THEN
    RETURN jsonb_build_object('bindings',jsonb_build_array(jsonb_build_object(
      'id',b.id,'appLabel',b.app_label,'pageId',b.page_id,'pageName',b.page_name,'instagramId',b.instagram_id,
      'connected',b.page_token_encrypted IS NOT NULL AND b.expires_at > now(),'expiresAt',b.expires_at)));
  END IF;
  IF p_action = 'begin' THEN
    IF b.id IS DISTINCT FROM (p_data->>'bindingId')::uuid OR b.page_id IS DISTINCT FROM p_data->>'pageId'
       OR b.instagram_id IS DISTINCT FROM p_data->>'instagramId' THEN
      RAISE EXCEPTION 'Account mismatch';
    END IF;
    -- Retire prior attempts for this binding only. Unrelated grants and
    -- attempts must neither be locked nor changed by another brand's login.
    UPDATE private.meta_attempts SET
      status = CASE WHEN expires_at <= clock_timestamp() THEN 'expired' ELSE 'cancelled' END,
      code_encrypted = NULL, updated_at = now()
      WHERE binding_id = b.id AND status IN ('pending','returned','checking');
    nonce := 'meta.' || gen_random_uuid()::text;
    INSERT INTO private.meta_attempts(binding_id,actor_id,session_id,state_digest,status)
      VALUES (b.id,actor,sid,sha256(convert_to(nonce,'UTF8')),'pending') RETURNING * INTO a;
    RETURN jsonb_build_object('state',nonce,'attemptId',a.id,'appId',src.app_id);
  END IF;

  SELECT * INTO a FROM private.meta_attempts m WHERE m.id = (p_data->>'attemptId')::uuid
    AND m.actor_id = actor AND m.session_id = sid AND m.binding_id = b.id
    AND m.expires_at > clock_timestamp() FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Invalid attempt'; END IF;
  IF p_action IN ('cancel','fail') AND a.status IN ('pending','returned','checking') THEN
    UPDATE private.meta_attempts SET status = CASE WHEN p_action = 'fail' THEN 'failed' ELSE 'cancelled' END,
      code_encrypted = NULL, updated_at = now() WHERE id = a.id;
    RETURN jsonb_build_object('success',true);
  END IF;
  IF p_action = 'claim' AND a.status = 'pending' THEN RETURN jsonb_build_object('pending',true); END IF;
  IF p_action = 'claim' AND a.status = 'returned' AND a.code_encrypted IS NOT NULL THEN
    UPDATE private.meta_attempts SET status = 'checking', code_encrypted = NULL, updated_at = now() WHERE id = a.id;
    -- Only this internal response is sensitive. Never return it from Edge.
    RETURN jsonb_build_object('appId',src.app_id,
      'appSecret',pgp_sym_decrypt(decode(src.app_secret_encrypted,'base64'),public.get_encryption_key()),
      'code',pgp_sym_decrypt(a.code_encrypted,public.get_encryption_key()),
      'pageId',b.page_id,'pageName',b.page_name,'instagramId',b.instagram_id);
  END IF;
  IF p_action = 'commit' AND a.status = 'checking' THEN
    valid_until := (p_data->>'expiresAt')::timestamptz;
    IF b.page_id IS DISTINCT FROM p_data->>'pageId' OR b.page_name IS DISTINCT FROM p_data->>'pageName'
      OR b.instagram_id IS DISTINCT FROM p_data->>'instagramId' OR p_data->'scopes' IS DISTINCT FROM scopes
      OR NULLIF(btrim(p_data->>'pageToken'),'') IS NULL OR valid_until IS NULL
      OR NOT isfinite(valid_until) OR valid_until <= clock_timestamp() THEN
      RAISE EXCEPTION 'Unverified Meta identity';
    END IF;
    UPDATE private.meta_bindings SET page_token_encrypted = pgp_sym_encrypt(p_data->>'pageToken', public.get_encryption_key()),
      expires_at = valid_until, verified_at = now() WHERE id = b.id;
    UPDATE private.meta_attempts SET status = 'connected', updated_at = now() WHERE id = a.id;
    RETURN jsonb_build_object('success',true);
  END IF;
  RAISE EXCEPTION 'Invalid Meta transition';
END;
$$;
REVOKE ALL ON FUNCTION public.meta_oauth_step(text,jsonb) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.meta_oauth_step(text,jsonb) TO service_role;
