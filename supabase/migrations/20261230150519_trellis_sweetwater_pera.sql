-- Each Page now has a dedicated Meta app. No bindings, grants, approvals,
-- Vault entries or credentials are written on installation.
--
-- This is a complete successor to the Morning Brief migration. SQL_SCHEMA
-- replays it directly after trellis_meta_app: the superseded two-app check
-- would reject saved Sweetwater and Pera receipts on a later restamp.
-- Keep the original app's historical approvals. The stored 'Trellis' family
-- label is never sufficient to authorize a login. The server checks the
-- exact Page, app, Vault ID, encrypted revision and approval receipt.
ALTER TABLE private.trellis_meta_page_approvals
  DROP CONSTRAINT IF EXISTS trellis_meta_page_approvals_app_id_check;
ALTER TABLE private.trellis_meta_page_approvals
  ADD CONSTRAINT trellis_meta_page_approvals_app_id_check CHECK (
    app_id='1914313466690825'
    OR (app_id='3724311734401210' AND page_id='1518246971375845')
    OR (app_id='1172297758736016' AND page_id='1451431684722407')
    OR (app_id='1489421586671603' AND page_id='1508039525731255')
  );

CREATE OR REPLACE FUNCTION private.trellis_meta_app_label(app text)
RETURNS text LANGUAGE sql IMMUTABLE SET search_path = pg_catalog AS $$
  SELECT CASE app
    WHEN '3724311734401210' THEN 'Trellis Morning Brief'
    WHEN '1172297758736016' THEN 'Trellis Sweetwater Technology'
    WHEN '1489421586671603' THEN 'Trellis Pera'
    WHEN '1914313466690825' THEN 'Trellis'
    WHEN '2339658906483600' THEN 'Rejoice'
  END
$$;
REVOKE ALL ON FUNCTION private.trellis_meta_app_label(text) FROM PUBLIC, anon, authenticated, service_role;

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
  IF EXISTS (
    SELECT 1 FROM public.social_credentials c WHERE c.platform IN ('facebook','instagram')
      AND (c.branch_id=target::text OR c.platform_user_id=trellis_meta_target.page_id
        OR c.platform_metadata->>'page_id'=trellis_meta_target.page_id)
  ) OR EXISTS (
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

-- Reinstall the existing service-only RPCs with labels derived from the
-- server-selected app ID in status and options. Keep the consent, claim and
-- commit checks together, without a second callable OAuth implementation.
CREATE OR REPLACE FUNCTION public.trellis_meta_page_step(p_action text, p_data jsonb)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $$
DECLARE
  fields text[] := ARRAY['actorId','sessionId','branchId','platform'];
  actor uuid; sid uuid; target uuid; staff_role text;
  writing boolean := p_action='approve';
  route record; revision text; approved uuid;
BEGIN
  IF writing THEN fields := fields || ARRAY['appId','pageId','revision']; END IF;
  IF (auth.jwt()->>'role') IS DISTINCT FROM 'service_role'
    OR p_action IS NULL OR p_action NOT IN ('status','approve')
    OR jsonb_typeof(p_data) IS DISTINCT FROM 'object' OR NOT (p_data ?& fields)
    OR p_data-fields <> '{}'::jsonb OR p_data->>'platform' IS DISTINCT FROM 'facebook'
    OR EXISTS (SELECT 1 FROM jsonb_each(p_data) WHERE jsonb_typeof(value)<>'string')
  THEN RAISE EXCEPTION 'Invalid request'; END IF;
  actor := (p_data->>'actorId')::uuid;
  sid := (p_data->>'sessionId')::uuid;
  target := (p_data->>'branchId')::uuid;
  SELECT u.role INTO STRICT staff_role FROM public.trellis_users u JOIN auth.sessions s ON s.user_id=u.auth_user_id
    WHERE u.id=actor AND s.id=sid AND u.status='active' AND u.role IN ('owner','admin')
      AND coalesce((to_jsonb(s)->>'not_after')::timestamptz,'infinity')>clock_timestamp();
  IF writing THEN
    PERFORM 1 FROM public.trellis_users u JOIN auth.sessions s ON s.user_id=u.auth_user_id
      WHERE u.id=actor AND s.id=sid AND u.status='active' AND u.role=staff_role
        AND coalesce((to_jsonb(s)->>'not_after')::timestamptz,'infinity')>clock_timestamp()
      FOR SHARE OF u,s NOWAIT;
    IF NOT FOUND THEN RAISE EXCEPTION 'Invalid operator'; END IF;
    -- Serialize absence checks with credential setup, callback and login. Do
    -- not interrupt an in-flight write, even from a different rollout.
    LOCK TABLE public.social_credentials IN SHARE MODE NOWAIT;
    LOCK TABLE private.meta_bindings,private.meta_attempts IN SHARE ROW EXCLUSIVE MODE NOWAIT;
  END IF;
  SELECT * INTO STRICT route FROM private.trellis_meta_target(target,writing);
  revision := encode(sha256(convert_to(jsonb_build_array(actor,sid,staff_role,target,to_jsonb(route))::text,'UTF8')),'hex');
  IF NOT writing THEN
    RETURN jsonb_build_object('appId',route.app_id,'appLabel',private.trellis_meta_app_label(route.app_id),
      'pageId',route.page_id,
      'pageName',route.page_name,'state',route.decision,'canRotate',false,'revision',revision);
  END IF;
  IF route.decision<>'ready' OR p_data->>'appId' IS DISTINCT FROM route.app_id
    OR p_data->>'pageId' IS DISTINCT FROM route.page_id OR p_data->>'revision' IS DISTINCT FROM revision
    THEN RAISE EXCEPTION 'Confirmation mismatch'; END IF;
  IF route.binding_id IS NOT NULL THEN
    UPDATE private.meta_bindings SET revoked_at=clock_timestamp(),revoked_by=actor
      WHERE id=route.binding_id AND branch_id=target AND revoked_at IS NULL
        AND page_token_encrypted IS NULL AND verified_at IS NULL AND expires_at IS NULL;
    IF NOT FOUND THEN RAISE EXCEPTION 'Binding changed'; END IF;
  END IF;
  INSERT INTO private.meta_bindings(branch_id,branch_slug,platform,app_secret_id,source_revision,
    app_label,page_id,page_name,approved_by)
    VALUES (target,route.slug,'facebook',route.secret_id,route.secret_revision,'Trellis',route.page_id,route.page_name,actor)
    RETURNING id INTO approved;
  INSERT INTO private.trellis_meta_page_approvals(binding_id,replaced_id,actor_id,session_id,branch_id,page_id,
    app_id,secret_id,secret_revision)
    VALUES (approved,route.binding_id,actor,sid,target,route.page_id,route.app_id,route.secret_id,route.secret_revision);
  RETURN jsonb_build_object('success',true);
EXCEPTION WHEN OTHERS THEN
  RAISE EXCEPTION 'Trellis Page approval unavailable' USING ERRCODE='42501';
END;
$$;
REVOKE ALL ON FUNCTION public.trellis_meta_page_step(text,jsonb) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.trellis_meta_page_step(text,jsonb) TO service_role;

-- The previous adminApprove path calls meta_oauth_step('approve'). No generic
-- source selection or approval is permitted here. Rejoice retains its own
-- existing rotation and self-reconnect path, never a source for other brands.
CREATE OR REPLACE FUNCTION public.meta_oauth_step(p_action text,p_data jsonb)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, extensions AS $$
DECLARE
  actor uuid; sid uuid; target uuid; channel text;
  route record; branch_slug text; chosen_app text; selection uuid;
  b private.meta_bindings%ROWTYPE;
  a private.meta_attempts%ROWTYPE;
  src public.social_credentials%ROWTYPE;
  nonce text; attempt uuid; secret text; valid_until timestamptz;
  scopes CONSTANT jsonb := '["pages_show_list","pages_read_engagement"]'::jsonb;
BEGIN
  IF (auth.jwt()->>'role') IS DISTINCT FROM 'service_role' THEN
    RAISE EXCEPTION 'Service role required' USING ERRCODE='42501';
  END IF;
  IF p_action IS NULL OR p_action NOT IN ('options','begin','callback','claim','commit','cancel','fail','revoke')
    OR jsonb_typeof(p_data) IS DISTINCT FROM 'object' THEN RAISE EXCEPTION 'Invalid action'; END IF;

  IF p_action='callback' THEN
    -- Never accept the operator, branch or account from a provider redirect.
    -- Lock in the same order as a claim after resolving the opaque state.
    SELECT m.actor_id,m.session_id,m.id,x.branch_id,x.platform INTO STRICT actor,sid,attempt,target,channel
    FROM private.meta_attempts m JOIN private.meta_bindings x ON x.id=m.binding_id
    WHERE m.state_digest=sha256(convert_to(p_data->>'state','UTF8')) AND m.status='pending'
      AND m.expires_at>clock_timestamp() AND x.revoked_at IS NULL;
  ELSE
    actor := (p_data->>'actorId')::uuid;
    sid := (p_data->>'sessionId')::uuid;
    target := (p_data->>'branchId')::uuid;
    channel := p_data->>'platform';
    attempt := (p_data->>'attemptId')::uuid;
  END IF;

  PERFORM 1 FROM public.trellis_users u JOIN auth.sessions s ON s.user_id=u.auth_user_id
    WHERE u.id=actor AND s.id=sid AND u.status='active' AND u.role IN ('owner','admin')
      AND coalesce((to_jsonb(s)->>'not_after')::timestamptz,'infinity')>clock_timestamp()
    FOR SHARE OF u,s;
  IF NOT FOUND THEN RAISE EXCEPTION 'Owner or admin session required' USING ERRCODE='42501'; END IF;

  -- Explicit removal remains possible after a source is retired or disabled.
  IF p_action='revoke' THEN
    UPDATE private.meta_bindings SET revoked_by=actor,revoked_at=clock_timestamp(),
      page_token_encrypted=NULL,expires_at=NULL
      WHERE id=(p_data->>'bindingId')::uuid AND branch_id=target
        AND platform=channel AND revoked_at IS NULL RETURNING * INTO STRICT b;
    UPDATE private.meta_attempts SET status='cancelled',code_encrypted=NULL,updated_at=clock_timestamp()
      WHERE binding_id=b.id AND status IN ('pending','returned','checking');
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

  IF p_action='options' THEN
    RETURN jsonb_build_object('bindings',jsonb_build_array(jsonb_build_object(
      'id',selection,'appLabel',private.trellis_meta_app_label(chosen_app),
      'appId',chosen_app,'pageId',b.page_id,
      'pageName',b.page_name,'instagramId',NULL,'expiresAt',b.expires_at,
      'connected',b.page_token_encrypted IS NOT NULL AND b.verified_at IS NOT NULL
        AND b.expires_at>clock_timestamp() AND isfinite(b.expires_at))));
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
    IF EXISTS (SELECT 1 FROM private.meta_attempts m WHERE m.binding_id=b.id
      AND m.status='checking' AND m.expires_at>clock_timestamp()) THEN
      RAISE EXCEPTION 'Verification in progress';
    END IF;
    UPDATE private.meta_attempts SET
      status=CASE WHEN expires_at<=clock_timestamp() THEN 'expired' ELSE 'cancelled' END,
      code_encrypted=NULL,updated_at=clock_timestamp()
      WHERE binding_id=b.id AND status IN ('pending','returned','checking');
    nonce := 'meta.'||gen_random_uuid()::text;
    INSERT INTO private.meta_attempts(binding_id,actor_id,session_id,state_digest,status)
      VALUES (b.id,actor,sid,sha256(convert_to(nonce,'UTF8')),'pending') RETURNING id INTO attempt;
    RETURN jsonb_build_object('state',nonce,'attemptId',attempt,'appId',chosen_app,
      'pageId',b.page_id,'pageName',b.page_name);
  END IF;

  SELECT * INTO STRICT a FROM private.meta_attempts m WHERE m.id=attempt
    AND m.actor_id=actor AND m.session_id=sid AND m.binding_id=b.id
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
      'pageId',b.page_id,'pageName',b.page_name,'instagramId',NULL);
  END IF;
  IF p_action='commit' AND a.status='checking' THEN
    valid_until := (p_data->>'expiresAt')::timestamptz;
    IF b.page_id IS DISTINCT FROM p_data->>'pageId' OR b.page_name IS DISTINCT FROM p_data->>'pageName'
      OR p_data->>'instagramId' IS NOT NULL OR p_data->'scopes' IS DISTINCT FROM scopes
      OR jsonb_typeof(p_data->'pageToken') IS DISTINCT FROM 'string'
      OR nullif(btrim(p_data->>'pageToken'),'') IS NULL OR valid_until IS NULL
      OR NOT isfinite(valid_until) OR valid_until<=clock_timestamp() THEN RAISE EXCEPTION 'Unverified identity'; END IF;
    UPDATE private.meta_bindings SET page_token_encrypted=pgp_sym_encrypt(p_data->>'pageToken',public.get_encryption_key()),
      expires_at=valid_until,verified_at=clock_timestamp() WHERE id=b.id;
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
