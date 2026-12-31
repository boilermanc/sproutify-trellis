-- Single-Page Trellis Rejoice. No credentials, approvals, bindings, grants
-- or timers change on installation. Only a later administrator confirmation
-- can supersede the failed, empty legacy read setup.
ALTER TABLE private.meta_bindings DROP CONSTRAINT IF EXISTS meta_app_source;
ALTER TABLE private.meta_bindings ADD CONSTRAINT meta_app_source CHECK (
  num_nonnulls(source_id,app_secret_id) = 1 AND
  (app_secret_id IS NULL OR (app_label='Trellis' AND platform='facebook' AND instagram_id IS NULL
    AND (branch_slug IN ('frontageiq','247-morning-brief','sweetwater-technology','pera')
      OR (branch_slug='rejoice' AND page_id='887035347819963' AND page_name='Rejoice, the app'))))
);

ALTER TABLE private.trellis_meta_page_approvals
  DROP CONSTRAINT IF EXISTS trellis_meta_page_approvals_app_id_check;
ALTER TABLE private.trellis_meta_page_approvals
  ADD CONSTRAINT trellis_meta_page_approvals_app_id_check CHECK (
    (app_id='1914313466690825' AND page_id<>'887035347819963')
    OR (app_id='3724311734401210' AND page_id='1518246971375845')
    OR (app_id='1172297758736016' AND page_id='1451431684722407')
    OR (app_id='981570941560809' AND page_id='887035347819963')
    OR (app_id='1489421586671603' AND page_id='1508039525731255')
  );

CREATE OR REPLACE FUNCTION private.trellis_meta_app_label(app text)
RETURNS text LANGUAGE sql IMMUTABLE SET search_path = pg_catalog AS $$
  SELECT CASE app
    WHEN '3724311734401210' THEN 'Trellis Morning Brief'
    WHEN '1172297758736016' THEN 'Trellis Sweetwater Technology'
    WHEN '1489421586671603' THEN 'Trellis Pera'
    WHEN '1914313466690825' THEN 'Trellis'
    WHEN '981570941560809' THEN 'Trellis Rejoice'
    WHEN '2339658906483600' THEN 'Rejoice'
  END
$$;
REVOKE ALL ON FUNCTION private.trellis_meta_app_label(text) FROM PUBLIC, anon, authenticated, service_role;

-- Before approval the only replaceable setup is Rejoice's previously failed
-- read login. After approval, the receipt must continue to point at that
-- exact predecessor. Its credentials and the legacy Instagram grant are never
-- used for dedicated Facebook authorization, even if the new grant expires.
CREATE OR REPLACE FUNCTION private.trellis_rejoice_transition(
  p_branch uuid, current_binding private.meta_bindings
) RETURNS boolean LANGUAGE plpgsql SET search_path=pg_catalog AS $$
DECLARE
  previous private.meta_bindings%ROWTYPE;
  rotation private.meta_admin_audit%ROWTYPE;
  fb public.social_credentials%ROWTYPE;
  ig public.social_credentials%ROWTYPE;
BEGIN
  IF current_binding.id IS NULL OR current_binding.branch_id IS DISTINCT FROM p_branch
    OR current_binding.branch_slug IS DISTINCT FROM 'rejoice' OR current_binding.revoked_at IS NOT NULL
    OR current_binding.platform IS DISTINCT FROM 'facebook' OR current_binding.instagram_id IS NOT NULL
    OR current_binding.page_id IS DISTINCT FROM '887035347819963'
    OR current_binding.page_name IS DISTINCT FROM 'Rejoice, the app'
  THEN RETURN false; END IF;

  IF current_binding.app_secret_id IS NULL THEN
    previous := current_binding;
    IF previous.revoked_by IS NOT NULL OR EXISTS (
      SELECT 1 FROM private.trellis_meta_page_approvals t
      WHERE t.binding_id=previous.id OR t.replaced_id=previous.id
    ) THEN RETURN false; END IF;
  ELSE
    SELECT m.* INTO STRICT previous FROM private.trellis_meta_page_approvals t
      JOIN private.meta_bindings m ON m.id=t.replaced_id
      WHERE t.binding_id=current_binding.id AND t.branch_id=p_branch
        AND t.page_id=current_binding.page_id AND t.app_id='981570941560809'
        AND t.actor_id=current_binding.approved_by AND t.secret_id=current_binding.app_secret_id
        AND t.secret_revision=current_binding.source_revision
        AND m.revoked_at IS NOT NULL AND m.revoked_by=t.actor_id;
  END IF;

  -- The app rotation was audited against the pair of legacy source IDs.
  -- Its approval target was a different Page and conveys no rights here.
  SELECT * INTO STRICT rotation FROM private.meta_admin_audit WHERE action='adminRotate'
    ORDER BY created_at DESC,id DESC LIMIT 1;
  SELECT * INTO STRICT fb FROM public.social_credentials WHERE branch_id=p_branch::text AND platform='facebook';
  SELECT * INTO STRICT ig FROM public.social_credentials WHERE branch_id=p_branch::text AND platform='instagram';
  IF fb.id IS DISTINCT FROM rotation.source_id OR ig.id IS DISTINCT FROM rotation.instagram_source_id
    OR rotation.facebook_revision IS DISTINCT FROM private.meta_source_revision(fb)
    OR rotation.instagram_revision IS DISTINCT FROM private.meta_source_revision(ig)
    OR fb.app_id IS DISTINCT FROM '2339658906483600' OR ig.app_id IS DISTINCT FROM fb.app_id
    OR nullif(btrim(fb.app_secret_encrypted),'') IS NULL OR nullif(btrim(ig.app_secret_encrypted),'') IS NULL
    OR fb.branch_social_account_id IS NOT NULL OR ig.branch_social_account_id IS NOT NULL
    OR fb.shared_credential_id IS NOT NULL OR ig.shared_credential_id IS NOT NULL
    OR fb.platform_user_id IS DISTINCT FROM '887035347819963'
    OR fb.platform_metadata->>'page_id' IS DISTINCT FROM fb.platform_user_id
    OR ig.platform_metadata->>'page_id' IS DISTINCT FROM fb.platform_user_id
    OR ig.platform_metadata->>'instagram_business_account_id' IS DISTINCT FROM '17841478187689724'
    OR coalesce(ig.platform_metadata->>'ig_user_id','17841478187689724')<>'17841478187689724'
    OR coalesce(nullif(ig.platform_user_id,''),'17841478187689724')<>'17841478187689724'
    OR fb.legacy_page_token_encrypted IS NOT NULL
    OR EXISTS (SELECT FROM public.social_credentials c WHERE c.id NOT IN (fb.id,ig.id)
      AND (c.app_id IN (fb.app_id,'981570941560809') OR c.shared_credential_id::text IN (fb.id::text,ig.id::text)
        OR (c.platform IN ('facebook','instagram') AND (c.platform_user_id IN ('887035347819963','17841478187689724')
          OR c.platform_metadata->>'page_id'='887035347819963'
          OR c.platform_metadata->>'instagram_business_account_id'='17841478187689724'
          OR c.platform_metadata->>'ig_user_id'='17841478187689724'))))
    OR EXISTS (SELECT FROM private.meta_bindings m WHERE m.revoked_at IS NULL AND m.instagram_id='17841478187689724')
  THEN RETURN false; END IF;

  -- Require the old pair to be current at the transition. Subsequent sign-ins
  -- and dispatch depend on the dedicated Vault approval and its own expiry.
  IF current_binding.app_secret_id IS NULL AND (
    private.legacy_meta_target(fb) IS DISTINCT FROM '887035347819963'
    OR private.legacy_meta_target(ig) IS DISTINCT FROM '17841478187689724'
    OR least(fb.expires_at,ig.expires_at,fb.token_expires_at,ig.token_expires_at)<=clock_timestamp()
  ) THEN RETURN false; END IF;
  RETURN previous.branch_id=p_branch AND previous.branch_slug='rejoice' AND previous.platform='facebook'
    AND previous.page_id='887035347819963' AND previous.page_name='Rejoice, the app'
    AND previous.instagram_id IS NULL AND previous.app_label='Rejoice' AND previous.app_secret_id IS NULL
    AND previous.source_id=fb.id AND previous.source_revision=rotation.facebook_revision
    AND previous.verified_at IS NULL AND previous.expires_at IS NULL AND previous.page_token_encrypted IS NULL
    AND (SELECT count(*)>0 AND bool_and(a.purpose='read' AND a.status='failed' AND a.code_encrypted IS NULL
      AND a.actor_id=previous.approved_by) FROM private.meta_attempts a WHERE a.binding_id=previous.id);
EXCEPTION WHEN no_data_found OR too_many_rows THEN RETURN false;
END;
$$;
REVOKE ALL ON FUNCTION private.trellis_rejoice_transition(uuid,private.meta_bindings)
  FROM PUBLIC, anon, authenticated, service_role;

-- Used by both approval and login. Only SECURITY DEFINER callers may invoke this.
-- Never use a user token, a tenant field or the first available app as a fallback.
CREATE OR REPLACE FUNCTION private.trellis_meta_target(target uuid, writing boolean)
RETURNS TABLE (slug text, page_name text, page_id text, app_id text, secret_id uuid,
  secret_revision bytea, binding_id uuid, decision text, history_count bigint)
LANGUAGE plpgsql SET search_path = pg_catalog AS $$
DECLARE
  original_app CONSTANT text := '1914313466690825';
  original_slot CONSTANT text := 'trellis_meta_app_secret';
  slot text;
  old_secret_id uuid; old_revision bytea;
  -- Pin only the encrypted configuration. Use the original fingerprint
  -- algorithm for all existing approvals, independent of session time zone.
  vault_query CONSTANT text := $vault$
      SELECT v.id,sha256(convert_to(jsonb_build_array($2::text,
        v.id,v.name,v.secret,extract(epoch FROM v.created_at),
        extract(epoch FROM v.updated_at))::text,'UTF8'))
      FROM vault.secrets v WHERE v.name=$1 AND nullif(v.secret,'') IS NOT NULL
    $vault$;
  prior private.meta_bindings%ROWTYPE;
BEGIN
  decision := 'blocked';
  IF writing THEN
    PERFORM 1 FROM public.branches b WHERE b.id=target FOR SHARE NOWAIT;
  END IF;
  SELECT br.slug,t.label,t.page,t.app,t.vault_name INTO STRICT slug,page_name,page_id,app_id,slot
  FROM public.branches br JOIN (VALUES
    ('frontageiq','Frontage IQ','1616428924879090',original_app,original_slot),
    ('247-morning-brief','24/7 Morning Brief','1518246971375845',
      '3724311734401210','trellis_morning_brief_meta_app_secret'),
    ('sweetwater-technology','Sweetwater Technology','1451431684722407',
      '1172297758736016','trellis_sweetwater_technology_meta_app_secret'),
    ('rejoice','Rejoice, the app','887035347819963',
      '981570941560809','trellis_rejoice_meta_app_secret'),
    ('pera','Pera','1508039525731255',
      '1489421586671603','trellis_pera_meta_app_secret')
  ) t(route,label,page,app,vault_name) ON t.route=br.slug
  WHERE br.id=target AND br.is_active IS TRUE
    AND (br.slug<>'pera' OR br.website_url ~* '^https://hellopera[.]com(/|$)');

  SELECT count(*) INTO history_count FROM private.meta_bindings b
    WHERE b.branch_id=target OR b.page_id=trellis_meta_target.page_id;
  SELECT b.* INTO prior FROM private.meta_bindings b
    WHERE b.branch_id=target AND b.platform='facebook' AND b.revoked_at IS NULL;
  binding_id := prior.id;
  IF slug='rejoice' THEN
    -- Never create a fresh route by omitting, revoking or renaming the old
    -- binding. Only its audited successor can be used after approval.
    IF history_count<>(CASE WHEN prior.app_secret_id IS NULL THEN 1 ELSE 2 END)
      OR private.trellis_rejoice_transition(target,prior) IS NOT TRUE
    THEN RETURN NEXT; RETURN; END IF;
  ELSIF EXISTS (
    SELECT 1 FROM public.social_credentials c WHERE c.platform IN ('facebook','instagram')
      AND (c.branch_id=target::text OR c.platform_user_id=trellis_meta_target.page_id
        OR c.platform_metadata->>'page_id'=trellis_meta_target.page_id)
  ) THEN RETURN NEXT; RETURN; END IF;
  IF EXISTS (
    SELECT 1 FROM private.meta_bindings b WHERE b.revoked_at IS NULL AND b.id IS DISTINCT FROM prior.id
      AND (b.branch_id=target OR b.page_id=trellis_meta_target.page_id)
  ) OR (prior.id IS NOT NULL AND (prior.branch_slug<>slug OR prior.page_name<>page_name
    OR prior.page_id<>page_id OR prior.instagram_id IS NOT NULL))
  THEN RETURN NEXT; RETURN; END IF;

  IF to_regclass('vault.secrets') IS NULL OR to_regclass('vault.decrypted_secrets') IS NULL THEN
    decision := 'missing_secret';
    RETURN NEXT; RETURN;
  END IF;
  -- Hosted Vault does not grant UPDATE for SELECT FOR SHARE. Keep the
  -- encrypted reference stable through this short RPC using the same lock
  -- boundary as the legacy controls, while allowing concurrent readers.
  -- Never wait for a Vault write or hold this lock across a provider call.
  IF writing THEN
    EXECUTE 'LOCK TABLE vault.secrets IN SHARE MODE NOWAIT';
  END IF;
  BEGIN
    EXECUTE vault_query INTO STRICT secret_id,secret_revision USING slot,app_id;
  EXCEPTION
    WHEN no_data_found THEN decision := 'missing_secret'; RETURN NEXT; RETURN;
    WHEN too_many_rows THEN RETURN NEXT; RETURN;
  END;
  -- Renaming a previously used slot cannot move it between apps.
  IF EXISTS (SELECT 1 FROM private.trellis_meta_page_approvals a
    WHERE a.secret_id=trellis_meta_target.secret_id AND a.app_id<>trellis_meta_target.app_id)
  THEN RETURN NEXT; RETURN; END IF;
  IF prior.id IS NULL THEN
    decision := 'ready';
  ELSIF prior.app_secret_id=secret_id AND prior.source_revision=secret_revision
    AND prior.app_label='Trellis' AND prior.source_id IS NULL AND EXISTS (
      SELECT 1 FROM private.trellis_meta_page_approvals a WHERE a.binding_id=prior.id
        AND a.branch_id=target AND a.page_id=prior.page_id AND a.actor_id=prior.approved_by
        AND a.app_id=trellis_meta_target.app_id AND a.secret_id=trellis_meta_target.secret_id
        AND a.secret_revision=trellis_meta_target.secret_revision
    ) THEN
    decision := 'approved';
  ELSIF prior.page_token_encrypted IS NOT NULL OR prior.verified_at IS NOT NULL OR prior.expires_at IS NOT NULL
    OR EXISTS (
      SELECT 1 FROM private.meta_attempts a WHERE a.binding_id=prior.id
        AND (a.code_encrypted IS NOT NULL OR a.status='connected'
          OR (a.status IN ('pending','returned','checking') AND a.expires_at>clock_timestamp()))
    ) THEN
    RETURN NEXT; RETURN;
  ELSIF slug='rejoice' THEN
    IF prior.app_secret_id IS NULL THEN decision := 'ready'; END IF;
  ELSIF app_id<>original_app AND prior.app_secret_id IS NOT NULL THEN
    -- The legacy app is consulted ONLY to prove an idle approval is safe to
    -- supersede. It can neither start nor finish this Page's login.
    BEGIN
      EXECUTE vault_query INTO STRICT old_secret_id,old_revision USING original_slot,original_app;
    EXCEPTION WHEN no_data_found OR too_many_rows THEN RETURN NEXT; RETURN;
    END;
    IF prior.source_id IS NULL AND prior.app_secret_id=old_secret_id AND prior.source_revision=old_revision
      AND old_secret_id<>secret_id AND prior.app_label='Trellis' AND EXISTS (
        SELECT 1 FROM private.trellis_meta_page_approvals a WHERE a.binding_id=prior.id
          AND a.branch_id=target AND a.page_id=prior.page_id AND a.actor_id=prior.approved_by
          AND a.app_id=original_app AND a.secret_id=old_secret_id AND a.secret_revision=old_revision
      ) THEN
      decision := 'ready';
    END IF;
  -- Preserve the existing transition for an audited, idle Rejoice source
  -- only on routes where it was already supported before this migration.
  ELSIF slug IN ('frontageiq','sweetwater-technology','pera')
    AND prior.app_label='Rejoice' AND prior.app_secret_id IS NULL
    AND NOT EXISTS (
      SELECT 1 FROM private.trellis_meta_page_approvals a WHERE a.binding_id=prior.id OR a.replaced_id=prior.id
    )
    AND EXISTS (
      SELECT 1 FROM public.social_credentials c JOIN public.branches br ON br.id::text=c.branch_id
      JOIN private.meta_admin_audit ledger ON ledger.source_id=c.id
      WHERE c.id=prior.source_id AND c.platform='facebook' AND c.branch_social_account_id IS NULL
        AND c.app_id='2339658906483600' AND br.slug='rejoice'
        AND ledger.action='adminApprove' AND ledger.binding_id=prior.id AND ledger.actor_id=prior.approved_by
        AND ledger.branch_id=target AND ledger.page_id=prior.page_id
        AND ledger.facebook_revision=prior.source_revision AND prior.source_revision=private.meta_source_revision(c)
    ) THEN
    decision := 'ready';
  END IF;
  RETURN NEXT;
END;
$$;
REVOKE ALL ON FUNCTION private.trellis_meta_target(uuid,boolean) FROM PUBLIC, anon, authenticated, service_role;

-- Every new login, including Rejoice, now uses an exact Vault-backed approval.
-- The consent/session checks, read revision pin and separate write grant remain.
CREATE OR REPLACE FUNCTION public.meta_oauth_step(p_action text,p_data jsonb)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, extensions AS $$
DECLARE
  actor uuid; sid uuid; target uuid; channel text;
  route record; branch_slug text; chosen_app text; selection uuid;
  b private.meta_bindings%ROWTYPE;
  a private.meta_attempts%ROWTYPE;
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
        ('frontageiq','247-morning-brief','sweetwater-technology','pera','rejoice') THEN
      RETURN jsonb_build_object('bindings','[]'::jsonb);
    END IF;
    RAISE EXCEPTION 'Unsupported channel';
  END IF;
  IF p_action='begin' AND NOT pg_try_advisory_xact_lock(hashtext('meta-bindings')) THEN
    RAISE EXCEPTION 'Approval busy';
  END IF;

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
    EXECUTE 'SELECT decrypted_secret FROM vault.decrypted_secrets WHERE id=$1'
      INTO STRICT secret USING b.app_secret_id;
    IF secret IS NULL OR secret !~ '^[0-9a-fA-F]{32}$' THEN RAISE EXCEPTION 'Invalid app configuration'; END IF;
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

-- Only the authenticated administrator probe's server may read this identity.
-- An expired or revoked renewal must never fall back to another credential.
CREATE OR REPLACE FUNCTION public.get_rejoice_identity(p_branch_id uuid)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, extensions AS $$
DECLARE
  route record;
  src public.social_credentials%ROWTYPE;
  binding private.meta_bindings%ROWTYPE;
BEGIN
  IF (auth.jwt()->>'role') IS DISTINCT FROM 'service_role' THEN
    RAISE EXCEPTION 'Service role required' USING ERRCODE='42501';
  END IF;
  IF EXISTS (SELECT 1 FROM private.trellis_meta_page_approvals t
    WHERE t.branch_id=p_branch_id AND t.page_id='887035347819963') THEN
    SELECT * INTO STRICT route FROM private.trellis_meta_target(p_branch_id,true);
    IF route.slug<>'rejoice' OR route.app_id<>'981570941560809' OR route.decision<>'approved' THEN
      RETURN jsonb_build_object('state','revoked');
    END IF;
    SELECT * INTO STRICT binding FROM private.meta_bindings m
      WHERE m.id=route.binding_id AND m.branch_id=p_branch_id AND m.revoked_at IS NULL
        AND m.app_secret_id=route.secret_id AND m.source_revision=route.secret_revision
        AND m.page_id='887035347819963' AND m.platform='facebook' AND m.instagram_id IS NULL FOR SHARE;
    IF binding.page_token_encrypted IS NULL THEN RETURN jsonb_build_object('state','unverified'); END IF;
  ELSE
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
  END IF;
  IF binding.verified_at IS NULL OR binding.expires_at IS NULL OR NOT isfinite(binding.expires_at)
    OR binding.expires_at<=clock_timestamp() THEN RETURN jsonb_build_object('state','expired'); END IF;
  RETURN jsonb_build_object('state','active','page_id',binding.page_id,
    'access_token',pgp_sym_decrypt(binding.page_token_encrypted,public.get_encryption_key()));
END;
$$;
REVOKE ALL ON FUNCTION public.get_rejoice_identity(uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.get_rejoice_identity(uuid) TO service_role;

-- Rejoice Facebook follows the dedicated publishing ledger. The exact
-- legacy Instagram grant remains independent, never inherited from Facebook.
CREATE OR REPLACE FUNCTION private.autopilot_destination(i private.autopilot_items)
RETURNS jsonb LANGUAGE plpgsql SET search_path=pg_catalog SET timezone='UTC' AS $dest$
DECLARE
  route record; c public.social_credentials%ROWTYPE; g private.meta_publish_grants%ROWTYPE;
  account text; target text; proof text;
BEGIN
  PERFORM 1 FROM public.branches b WHERE b.id=i.branch_id AND b.slug=i.brand AND b.is_active FOR SHARE;
  IF NOT FOUND THEN RETURN NULL; END IF;
  IF i.brand IN ('atlurbanfarms','rekkrd') OR (i.brand='rejoice' AND i.channel='instagram') THEN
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
            AND m.page_id=route.page_id AND (m.app_label='Rejoice' OR
              (m.app_label='Trellis' AND EXISTS (
                SELECT 1 FROM private.trellis_meta_target(i.branch_id,false) t
                WHERE t.decision='approved' AND t.binding_id=m.id AND t.app_id='981570941560809'
              )))) IS NOT TRUE)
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
