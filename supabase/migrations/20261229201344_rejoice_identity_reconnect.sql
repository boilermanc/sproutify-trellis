-- Rejoice can renew its own read-only Facebook identity after app rotation.
-- No credential, approval, external permission or live login is created by this migration.
-- The historical publishing rows remain read-only and the four Page approvals stay independent.
CREATE OR REPLACE FUNCTION private.rejoice_facebook_source(target uuid)
RETURNS public.social_credentials LANGUAGE plpgsql SET search_path = pg_catalog AS $$
DECLARE
  fb public.social_credentials%ROWTYPE;
  ig public.social_credentials%ROWTYPE;
  receipt private.meta_admin_audit%ROWTYPE;
BEGIN
  PERFORM 1 FROM public.branches WHERE id=target AND slug='rejoice' AND is_active IS TRUE FOR SHARE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Unavailable source'; END IF;
  SELECT * INTO STRICT fb FROM public.social_credentials WHERE branch_id=target::text AND platform='facebook' FOR SHARE;
  SELECT * INTO STRICT ig FROM public.social_credentials WHERE branch_id=target::text AND platform='instagram' FOR SHARE;
  SELECT * INTO STRICT receipt FROM private.meta_admin_audit WHERE action='adminRotate' ORDER BY created_at DESC,id DESC LIMIT 1;
  IF fb.id IS DISTINCT FROM receipt.source_id OR ig.id IS DISTINCT FROM receipt.instagram_source_id
    OR receipt.facebook_revision IS DISTINCT FROM private.meta_source_revision(fb)
    OR receipt.instagram_revision IS DISTINCT FROM private.meta_source_revision(ig)
    OR fb.app_id IS DISTINCT FROM '2339658906483600' OR ig.app_id IS DISTINCT FROM fb.app_id
    OR nullif(btrim(fb.app_secret_encrypted),'') IS NULL OR nullif(btrim(ig.app_secret_encrypted),'') IS NULL
    OR private.legacy_meta_target(fb) IS DISTINCT FROM '887035347819963'
    OR fb.platform_user_id IS DISTINCT FROM '887035347819963'
    OR private.legacy_meta_target(ig) IS DISTINCT FROM '17841478187689724'
    OR ig.platform_metadata->>'page_id' IS DISTINCT FROM fb.platform_user_id
    OR fb.legacy_page_token_encrypted IS NOT NULL
    OR to_jsonb(fb)->>'shared_credential_id' IS NOT NULL OR to_jsonb(ig)->>'shared_credential_id' IS NOT NULL
    OR EXISTS (SELECT 1 FROM public.social_credentials c WHERE c.id NOT IN (fb.id,ig.id)
      AND (c.app_id=fb.app_id OR to_jsonb(c)->>'shared_credential_id' IN (fb.id::text,ig.id::text)
        OR (c.platform IN ('facebook','instagram') AND (c.platform_user_id IN ('887035347819963','17841478187689724')
          OR c.platform_metadata->>'page_id'='887035347819963'
          OR c.platform_metadata->>'instagram_business_account_id'='17841478187689724'
          OR c.platform_metadata->>'ig_user_id'='17841478187689724'))))
    OR EXISTS (SELECT 1 FROM private.meta_bindings m WHERE m.revoked_at IS NULL
      AND (m.branch_id=target OR m.page_id='887035347819963' OR m.instagram_id='17841478187689724')
      AND (m.branch_id<>target OR m.branch_slug<>'rejoice' OR m.platform<>'facebook'
        OR m.page_id<>'887035347819963' OR m.page_name<>'Rejoice, the app' OR m.instagram_id IS NOT NULL
        OR m.app_label<>'Rejoice' OR m.source_id<>fb.id OR m.source_revision<>receipt.facebook_revision))
  THEN RAISE EXCEPTION 'Rejoice identity unavailable'; END IF;
  RETURN fb;
END;
$$;
REVOKE ALL ON FUNCTION private.rejoice_facebook_source(uuid) FROM PUBLIC, anon, authenticated, service_role;

-- Only the authenticated administrator probe's server may read this identity.
-- An expired or revoked renewal must never fall back to another credential.
CREATE OR REPLACE FUNCTION public.get_rejoice_identity(p_branch_id uuid)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, extensions AS $$
DECLARE
  src public.social_credentials%ROWTYPE;
  binding private.meta_bindings%ROWTYPE;
BEGIN
  IF (auth.jwt()->>'role') IS DISTINCT FROM 'service_role' THEN
    RAISE EXCEPTION 'Service role required' USING ERRCODE='42501';
  END IF;
  src := private.rejoice_facebook_source(p_branch_id);
  SELECT * INTO binding FROM private.meta_bindings m WHERE m.branch_id=p_branch_id AND m.platform='facebook'
    AND m.revoked_at IS NULL AND m.source_id=src.id AND m.source_revision=private.meta_source_revision(src)
    AND m.page_id='887035347819963' AND m.branch_slug='rejoice' AND m.page_name='Rejoice, the app'
    AND m.app_label='Rejoice' AND m.instagram_id IS NULL FOR SHARE;
  IF NOT FOUND OR binding.page_token_encrypted IS NULL THEN
    IF EXISTS(SELECT 1 FROM private.meta_bindings m WHERE m.branch_id=p_branch_id AND m.platform='facebook'
      AND m.revoked_at IS NOT NULL) THEN RETURN jsonb_build_object('state','revoked'); END IF;
    RETURN jsonb_build_object('state','absent');
  END IF;
  IF binding.verified_at IS NULL OR binding.expires_at IS NULL OR NOT isfinite(binding.expires_at)
    OR binding.expires_at<=clock_timestamp() THEN RETURN jsonb_build_object('state','expired'); END IF;
  RETURN jsonb_build_object('state','active','page_id',binding.page_id,
    'access_token',pgp_sym_decrypt(binding.page_token_encrypted,public.get_encryption_key()));
END;
$$;
REVOKE ALL ON FUNCTION public.get_rejoice_identity(uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.get_rejoice_identity(uuid) TO service_role;

-- Preserve the single-use consent state machine, session checks and provider callback.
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
  expected_name := CASE slug WHEN 'rejoice' THEN 'Rejoice, the app' WHEN 'frontageiq' THEN 'Frontage IQ'
    WHEN '247-morning-brief' THEN '24/7 Morning Brief'
    WHEN 'sweetwater-technology' THEN 'Sweetwater Technology' WHEN 'pera' THEN 'Pera' END;
  IF expected_name IS NULL OR channel IS NULL OR channel NOT IN ('facebook','instagram') THEN
    RAISE EXCEPTION 'Unapproved target';
  END IF;
  IF slug='rejoice' AND (channel<>'facebook' OR p_action IS NULL OR
      p_action NOT IN ('options','begin','claim','cancel','fail','commit')) THEN
    RAISE EXCEPTION 'Unsupported reconnect';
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

  -- The only self-binding is the exact rotated Rejoice Facebook source.
  -- Options is read-only. Use the already visible legacy connection ID as the
  -- stable selection, never as the ID of an OAuth attempt or its private binding.
  IF slug='rejoice' THEN
    IF p_action='begin' THEN
      IF NOT pg_try_advisory_xact_lock(hashtext('meta-bindings')) THEN RAISE EXCEPTION 'Approval busy'; END IF;
    END IF;
    src := private.rejoice_facebook_source(target);
    SELECT * INTO b FROM private.meta_bindings m WHERE m.branch_id=target AND m.platform='facebook'
      AND m.branch_slug=slug AND m.page_id='887035347819963' AND m.page_name=expected_name AND m.instagram_id IS NULL
      AND m.source_id=src.id AND m.source_revision=private.meta_source_revision(src)
      AND m.app_label='Rejoice' AND m.revoked_at IS NULL FOR UPDATE;
    IF p_action='options' THEN
      RETURN jsonb_build_object('bindings',jsonb_build_array(jsonb_build_object(
        'id',src.id,'appLabel','Rejoice','pageId',src.platform_user_id,'pageName',expected_name,'instagramId',NULL,
        'connected',b.page_token_encrypted IS NOT NULL AND b.verified_at IS NOT NULL AND b.expires_at > clock_timestamp()
          AND isfinite(b.expires_at),'expiresAt',b.expires_at)));
    END IF;
    IF p_action='begin' THEN
      IF (p_data->>'bindingId')::uuid IS DISTINCT FROM src.id OR p_data->>'pageId' IS DISTINCT FROM src.platform_user_id
        OR p_data->>'instagramId' IS NOT NULL THEN RAISE EXCEPTION 'Account mismatch'; END IF;
      IF b.id IS NULL THEN
        INSERT INTO private.meta_bindings(branch_id,branch_slug,platform,source_id,source_revision,
          app_label,page_id,page_name,approved_by)
        VALUES (target,slug,channel,src.id,private.meta_source_revision(src),'Rejoice',src.platform_user_id,
          expected_name,actor) RETURNING * INTO b;
      END IF;
    END IF;
    IF b.id IS NULL THEN RAISE EXCEPTION 'Missing Rejoice binding'; END IF;
  ELSE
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
  END IF;
  IF p_action = 'begin' THEN
    IF (slug <> 'rejoice' AND b.id IS DISTINCT FROM (p_data->>'bindingId')::uuid) OR b.page_id IS DISTINCT FROM p_data->>'pageId'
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
