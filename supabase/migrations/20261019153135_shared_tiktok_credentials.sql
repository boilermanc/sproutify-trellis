-- One token owner; other branches reference it without copying rotating secrets.
ALTER TABLE public.social_credentials ADD COLUMN IF NOT EXISTS shared_credential_id uuid
  REFERENCES public.social_credentials(id) ON DELETE RESTRICT;
CREATE INDEX IF NOT EXISTS idx_social_credentials_shared
  ON public.social_credentials(shared_credential_id) WHERE shared_credential_id IS NOT NULL;

CREATE OR REPLACE FUNCTION private.validate_shared_social_credential()
RETURNS trigger LANGUAGE plpgsql SET search_path = '' AS $$
DECLARE source public.social_credentials%ROWTYPE;
BEGIN
  IF NEW.shared_credential_id IS NOT NULL THEN
    SELECT * INTO source FROM public.social_credentials WHERE id = NEW.shared_credential_id FOR SHARE;
    IF source.id IS NULL OR source.id = NEW.id OR source.shared_credential_id IS NOT NULL
      OR source.platform <> 'tiktok' OR NEW.platform <> 'tiktok'
      OR source.branch_social_account_id IS NOT NULL OR NEW.branch_social_account_id IS NOT NULL
      OR source.branch_id = NEW.branch_id THEN
      RAISE EXCEPTION 'Shared TikTok connections must reference a direct credential on another branch';
    END IF;
    IF NOT EXISTS (SELECT 1 FROM public.branches WHERE id::text = NEW.branch_id)
      OR NOT EXISTS (SELECT 1 FROM public.branches WHERE id::text = source.branch_id) THEN
      RAISE EXCEPTION 'Shared connection branches must exist';
    END IF;
    IF NULLIF(NEW.app_id, '') IS NOT NULL OR NULLIF(NEW.app_secret_encrypted, '') IS NOT NULL
      OR NEW.access_token_encrypted IS NOT NULL OR NEW.refresh_token_encrypted IS NOT NULL
      OR NEW.token_expires_at IS NOT NULL THEN
      RAISE EXCEPTION 'Shared connections cannot store their own credentials or expiry';
    END IF;
  END IF;
  IF EXISTS (SELECT 1 FROM public.social_credentials WHERE shared_credential_id = NEW.id)
    AND (NEW.shared_credential_id IS NOT NULL OR NEW.platform <> 'tiktok'
      OR NEW.branch_social_account_id IS NOT NULL OR NEW.branch_id IS DISTINCT FROM OLD.branch_id) THEN
    RAISE EXCEPTION 'Cannot change the identity of a shared credential owner';
  END IF;
  RETURN NEW;
END;
$$;
REVOKE ALL ON FUNCTION private.validate_shared_social_credential() FROM PUBLIC, anon, authenticated;
DROP TRIGGER IF EXISTS validate_shared_social_credential ON public.social_credentials;
CREATE TRIGGER validate_shared_social_credential BEFORE INSERT OR UPDATE ON public.social_credentials
FOR EACH ROW EXECUTE FUNCTION private.validate_shared_social_credential();

CREATE OR REPLACE FUNCTION public.get_social_credential(p_branch_id text, p_platform text, p_encryption_key text DEFAULT get_encryption_key())
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'extensions'
AS $function$
DECLARE
  v_row social_credentials%ROWTYPE;
  v_decrypted_secret TEXT;
  v_decrypted_access TEXT;
  v_decrypted_refresh TEXT;
BEGIN
  SELECT * INTO v_row
  FROM social_credentials
  WHERE branch_id = p_branch_id AND platform = p_platform
    AND branch_social_account_id IS NULL;

  IF v_row.shared_credential_id IS NOT NULL THEN
    IF v_row.status <> 'active' THEN
      RETURN jsonb_build_object('success', false, 'error', 'Shared connection is disconnected');
    END IF;
    SELECT * INTO v_row FROM public.social_credentials
      WHERE id = v_row.shared_credential_id AND shared_credential_id IS NULL
        AND platform = p_platform AND status = 'active';
  END IF;

  IF v_row.id IS NULL THEN
    RETURN jsonb_build_object(
      'success', false,
      'error', 'No credential found for ' || p_platform || ' on branch ' || p_branch_id
    );
  END IF;

  BEGIN
    IF v_row.app_secret_encrypted IS NOT NULL AND v_row.app_secret_encrypted != '' THEN
      BEGIN
        v_decrypted_secret := pgp_sym_decrypt(decode(v_row.app_secret_encrypted, 'base64'), p_encryption_key);
      EXCEPTION WHEN OTHERS THEN
        v_decrypted_secret := pgp_sym_decrypt(v_row.app_secret_encrypted::bytea, p_encryption_key);
      END;
    END IF;
  EXCEPTION WHEN OTHERS THEN
    v_decrypted_secret := NULL;
  END;

  BEGIN
    IF v_row.access_token_encrypted IS NOT NULL THEN
      BEGIN
        v_decrypted_access := pgp_sym_decrypt(decode(v_row.access_token_encrypted, 'base64'), p_encryption_key);
      EXCEPTION WHEN OTHERS THEN
        v_decrypted_access := pgp_sym_decrypt(v_row.access_token_encrypted::bytea, p_encryption_key);
      END;
    END IF;
  EXCEPTION WHEN OTHERS THEN
    v_decrypted_access := NULL;
  END;

  BEGIN
    IF v_row.refresh_token_encrypted IS NOT NULL THEN
      BEGIN
        v_decrypted_refresh := pgp_sym_decrypt(decode(v_row.refresh_token_encrypted, 'base64'), p_encryption_key);
      EXCEPTION WHEN OTHERS THEN
        v_decrypted_refresh := pgp_sym_decrypt(v_row.refresh_token_encrypted::bytea, p_encryption_key);
      END;
    END IF;
  EXCEPTION WHEN OTHERS THEN
    v_decrypted_refresh := NULL;
  END;

  UPDATE social_credentials SET last_used_at = now()
  WHERE id = v_row.id;

  RETURN jsonb_build_object(
    'success', true,
    'credential_id', v_row.id,
    'branch_id', v_row.branch_id,
    'platform', v_row.platform,
    'app_id', v_row.app_id,
    'app_secret', v_decrypted_secret,
    'access_token', v_decrypted_access,
    'refresh_token', v_decrypted_refresh,
    'token_expires_at', v_row.token_expires_at,
    'platform_metadata', v_row.platform_metadata,
    'granted_scopes', v_row.granted_scopes,
    'status', v_row.status
  );
END;
$function$
;

CREATE OR REPLACE FUNCTION public.list_social_connections(p_branch_id text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
BEGIN
  IF NOT private.can_manage_social_credentials() THEN
    RAISE EXCEPTION 'Not authorized to list social credentials' USING ERRCODE = '42501';
  END IF;

  RETURN COALESCE(
    (
      SELECT jsonb_agg(
        jsonb_build_object(
          'id', sc.id,
          'branch_social_account_id', sc.branch_social_account_id,
          'platform', sc.platform,
          'platform_user_id', effective.platform_user_id,
          'platform_username', effective.platform_username,
          'app_id', effective.app_id,
          'status', CASE WHEN sc.status = 'active' THEN effective.status ELSE sc.status END,
          'shared_credential_id', sc.shared_credential_id,
          'credential_owner_branch_id', effective.branch_id,
          'has_app_secret', (effective.app_secret_encrypted IS NOT NULL AND effective.app_secret_encrypted <> ''),
          'platform_metadata', effective.platform_metadata,
          'granted_scopes', effective.granted_scopes,
          'last_used_at', effective.last_used_at,
          'last_refreshed_at', effective.last_refreshed_at,
          'token_expires_at', effective.token_expires_at,
          'created_at', sc.created_at,
          'updated_at', sc.updated_at
        ) ORDER BY sc.platform, sc.created_at
      )
      FROM public.social_credentials sc
      JOIN public.social_credentials effective ON effective.id = COALESCE(sc.shared_credential_id, sc.id)
      WHERE sc.branch_id = p_branch_id
    ),
    '[]'::jsonb
  );
END;
$function$
;

CREATE OR REPLACE FUNCTION public.upsert_social_credential(p_branch_id text, p_platform text, p_access_token text, p_app_id text DEFAULT NULL::text, p_app_secret text DEFAULT NULL::text, p_refresh_token text DEFAULT NULL::text, p_token_expires_at timestamp with time zone DEFAULT NULL::timestamp with time zone, p_platform_user_id text DEFAULT NULL::text, p_platform_username text DEFAULT NULL::text, p_platform_metadata jsonb DEFAULT NULL::jsonb, p_granted_scopes jsonb DEFAULT NULL::jsonb, p_status text DEFAULT 'active'::text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'extensions'
AS $function$
DECLARE
  v_result public.social_credentials%ROWTYPE;
  v_key text := public.get_encryption_key();
  v_enc_secret text;
  v_enc_access text;
  v_enc_refresh text;
BEGIN
  IF NOT private.can_manage_social_credentials() THEN
    RAISE EXCEPTION 'Not authorized to manage social credentials' USING ERRCODE = '42501';
  END IF;
  IF EXISTS (SELECT 1 FROM public.social_credentials
    WHERE branch_id = p_branch_id AND platform = p_platform
      AND branch_social_account_id IS NULL AND shared_credential_id IS NOT NULL) THEN
    RETURN jsonb_build_object('success', false, 'error',
      'This connection is shared. Manage app credentials and reconnect from the owning branch.');
  END IF;
  IF p_platform NOT IN ('instagram','facebook','x','linkedin','tiktok','youtube') THEN
    RETURN jsonb_build_object('success', false, 'error', 'Invalid platform: ' || p_platform);
  END IF;

  IF p_app_secret IS NOT NULL THEN
    v_enc_secret := encode(pgp_sym_encrypt(p_app_secret, v_key), 'base64');
  END IF;
  IF p_access_token IS NOT NULL THEN
    v_enc_access := encode(pgp_sym_encrypt(p_access_token, v_key), 'base64');
  END IF;
  IF p_refresh_token IS NOT NULL THEN
    v_enc_refresh := encode(pgp_sym_encrypt(p_refresh_token, v_key), 'base64');
  END IF;

  INSERT INTO public.social_credentials (
    branch_id, platform, branch_social_account_id, app_id, app_secret_encrypted,
    access_token_encrypted, refresh_token_encrypted, token_expires_at,
    platform_user_id, platform_username, platform_metadata, granted_scopes,
    status, is_valid, updated_at
  ) VALUES (
    p_branch_id, p_platform, NULL, COALESCE(p_app_id, ''), COALESCE(v_enc_secret, ''),
    v_enc_access, v_enc_refresh, p_token_expires_at,
    p_platform_user_id, p_platform_username,
    COALESCE(p_platform_metadata, '{}'::jsonb), COALESCE(p_granted_scopes, '[]'::jsonb),
    COALESCE(p_status, 'active'), true, now()
  )
  ON CONFLICT (branch_id, platform, branch_social_account_id) DO UPDATE SET
    app_id = COALESCE(NULLIF(p_app_id, ''), public.social_credentials.app_id),
    app_secret_encrypted = CASE WHEN v_enc_secret IS NOT NULL THEN v_enc_secret ELSE public.social_credentials.app_secret_encrypted END,
    access_token_encrypted = CASE WHEN v_enc_access IS NOT NULL THEN v_enc_access ELSE public.social_credentials.access_token_encrypted END,
    refresh_token_encrypted = CASE WHEN v_enc_refresh IS NOT NULL THEN v_enc_refresh ELSE public.social_credentials.refresh_token_encrypted END,
    token_expires_at = COALESCE(p_token_expires_at, public.social_credentials.token_expires_at),
    platform_user_id = COALESCE(p_platform_user_id, public.social_credentials.platform_user_id),
    platform_username = COALESCE(p_platform_username, public.social_credentials.platform_username),
    platform_metadata = CASE WHEN p_platform_metadata IS NOT NULL THEN public.social_credentials.platform_metadata || p_platform_metadata ELSE public.social_credentials.platform_metadata END,
    granted_scopes = COALESCE(p_granted_scopes, public.social_credentials.granted_scopes),
    status = COALESCE(p_status, public.social_credentials.status),
    is_valid = true,
    last_refreshed_at = CASE WHEN p_access_token IS NOT NULL THEN now() ELSE public.social_credentials.last_refreshed_at END,
    updated_at = now()
  RETURNING * INTO v_result;

  RETURN jsonb_build_object(
    'success', true,
    'credential_id', v_result.id,
    'branch_id', v_result.branch_id,
    'platform', v_result.platform,
    'status', v_result.status
  );
END;
$function$
;
