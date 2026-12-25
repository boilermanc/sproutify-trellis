-- Legacy publishing grants only. New Meta consent and app references live
-- separately. No connection created by this migration can publish anything.
CREATE SCHEMA IF NOT EXISTS private;
ALTER TABLE public.social_credentials ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.social_credentials FROM PUBLIC, anon, authenticated;
ALTER TABLE public.social_credentials
  ADD COLUMN IF NOT EXISTS legacy_page_token_encrypted text;

-- Deployments have different historical overloads, including an eight-argument
-- upsert and a key-taking getter. Restrict all of them, then grant the three
-- browser-safe signatures explicitly below. The tenant endpoint uses service role.
DO $$
DECLARE fn regprocedure;
BEGIN
  IF to_regclass('public.tenant_secrets') IS NOT NULL THEN
    REVOKE ALL ON public.tenant_secrets FROM PUBLIC, anon, authenticated;
  END IF;
  FOR fn IN
    SELECT p.oid::regprocedure FROM pg_catalog.pg_proc p
    WHERE p.pronamespace = 'public'::regnamespace AND p.proname IN (
      'get_encryption_key', 'get_active_social_tokens', 'get_meta_insight_credentials',
      'get_social_credential', 'get_social_account_credential', 'upsert_social_credential',
      'upsert_social_account_credential', 'check_social_connections', 'disconnect_social_platform',
      'revoke_social_credential', 'save_social_app_credentials', 'list_social_connections'
    )
  LOOP
    EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC, anon, authenticated', fn);
    EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO service_role', fn);
  END LOOP;
END $$;

-- Reject nested objects even under known keys. Never serialize an object
-- (which may contain credentials) to a string when projecting profile fields.
CREATE OR REPLACE FUNCTION private.legacy_meta_fields(metadata jsonb)
RETURNS jsonb LANGUAGE sql IMMUTABLE SET search_path = '' AS $$
  -- Keep legacy numeric IDs lossless in JavaScript by normalizing to text.
  SELECT coalesce(jsonb_object_agg(key, value #>> '{}'), '{}'::jsonb)
  FROM jsonb_each(CASE WHEN jsonb_typeof(metadata) = 'object' THEN metadata ELSE '{}'::jsonb END)
  WHERE key IN ('page_id','instagram_business_account_id','ig_user_id','page_name','username','connected_at')
    AND (jsonb_typeof(value) = 'string' OR (jsonb_typeof(value) = 'number'
      AND key IN ('page_id','instagram_business_account_id','ig_user_id')));
$$;
REVOKE ALL ON FUNCTION private.legacy_meta_fields(jsonb) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION private.legacy_meta_fields(jsonb) TO service_role;

-- Preserve the user token and the existing B4/S3 Page token separately. The
-- latter moves out of public metadata, including on already-revoked rows.
DO $$
BEGIN
  IF nullif(btrim(public.get_encryption_key()), '') IS NULL THEN
    RAISE EXCEPTION 'A configured credential encryption key is required';
  END IF;
END $$;
UPDATE public.social_credentials
SET legacy_page_token_encrypted = CASE
      WHEN platform = 'facebook' AND status = 'active'
        AND jsonb_typeof(platform_metadata->'page_access_token') = 'string'
        AND nullif(trim(platform_metadata->>'page_access_token'), '') IS NOT NULL
      THEN encode(extensions.pgp_sym_encrypt(platform_metadata->>'page_access_token',
                  public.get_encryption_key()), 'base64')
      ELSE legacy_page_token_encrypted END,
    platform_metadata = private.legacy_meta_fields(platform_metadata)
WHERE platform IN ('facebook','instagram')
  AND platform_metadata IS DISTINCT FROM private.legacy_meta_fields(platform_metadata);

ALTER TABLE public.social_credentials DROP CONSTRAINT IF EXISTS legacy_meta_metadata_safe;
ALTER TABLE public.social_credentials ADD CONSTRAINT legacy_meta_metadata_safe CHECK (
  platform NOT IN ('facebook','instagram') OR
  platform_metadata IS NOT DISTINCT FROM private.legacy_meta_fields(platform_metadata)
);

CREATE OR REPLACE FUNCTION private.require_social_access(branch text, writing boolean)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM public.trellis_users u JOIN public.branches b ON b.id::text = branch
    WHERE u.auth_user_id = auth.uid() AND u.status = 'active' AND b.is_active
      AND (u.role IN ('owner','admin') OR (NOT writing AND u.role = 'operator' AND EXISTS (
        SELECT 1 FROM public.trellis_user_branches a
        WHERE a.trellis_user_id = u.id AND a.branch_id = b.id
      )))
  ) THEN
    RAISE EXCEPTION 'Social connection access denied' USING ERRCODE = '42501';
  END IF;
END $$;
REVOKE ALL ON FUNCTION private.require_social_access(text,boolean) FROM PUBLIC, anon, authenticated;

-- The supplied IDs must agree. Never substitute a personal account, an
-- account from another branch or an inactive credential for a missing target.
CREATE OR REPLACE FUNCTION private.legacy_meta_target(c public.social_credentials)
RETURNS text LANGUAGE sql STABLE SET search_path = '' AS $$
  SELECT target FROM (SELECT CASE c.platform
    WHEN 'facebook' THEN c.platform_metadata->>'page_id'
    WHEN 'instagram' THEN coalesce(c.platform_metadata->>'instagram_business_account_id',
                                   c.platform_metadata->>'ig_user_id')
  END AS target) t
  WHERE c.branch_social_account_id IS NULL AND c.status = 'active' AND c.is_valid IS TRUE
    AND (c.token_expires_at IS NULL OR c.token_expires_at > now())
    AND target ~ '^[0-9]+$' AND (nullif(c.platform_user_id,'') IS NULL OR c.platform_user_id = target)
    AND (c.platform <> 'instagram' OR (c.platform_metadata->>'page_id' ~ '^[0-9]+$'
      AND coalesce(c.platform_metadata->>'ig_user_id', target) = target))
    AND (nullif(c.access_token_encrypted,'') IS NOT NULL
      OR (c.platform = 'facebook' AND nullif(c.legacy_page_token_encrypted,'') IS NOT NULL))
    AND EXISTS (SELECT 1 FROM public.branches b WHERE b.id::text = c.branch_id AND b.is_active);
$$;
REVOKE ALL ON FUNCTION private.legacy_meta_target(public.social_credentials) FROM PUBLIC, anon, authenticated;

-- Preserve the deployed non-Meta getter (including shared TikTok credentials)
-- behind a private function. A subsequent stamp must never wrap the wrapper.
DO $$
BEGIN
  IF to_regprocedure('private.get_social_credential(text,text,text)') IS NULL THEN
    IF to_regprocedure('public.get_social_credential(text,text,text)') IS NOT NULL THEN
      ALTER FUNCTION public.get_social_credential(text,text,text) SET SCHEMA private;
      -- Some versions inherited the caller's search path.
      ALTER FUNCTION private.get_social_credential(text,text,text)
        SET search_path = pg_catalog, public, extensions, pg_temp;
    ELSE
      -- On a fresh stamp the legacy deployment snapshot may not exist.
      CREATE FUNCTION private.get_social_credential(branch text, channel text, key_text text)
      RETURNS jsonb LANGUAGE sql SET search_path = '' AS $lookup$
        SELECT jsonb_build_object(
          'success', true, 'credential_id', c.id, 'branch_id', c.branch_id, 'platform', c.platform,
          'platform_user_id', c.platform_user_id, 'platform_username', c.platform_username,
          'token_expires_at', c.token_expires_at, 'status', c.status, 'app_id', c.app_id,
          'platform_metadata', c.platform_metadata, 'granted_scopes', c.granted_scopes,
          'app_secret', extensions.pgp_sym_decrypt(decode(nullif(c.app_secret_encrypted,''),'base64'),key_text),
          'access_token', extensions.pgp_sym_decrypt(decode(nullif(c.access_token_encrypted,''),'base64'),key_text),
          'refresh_token', extensions.pgp_sym_decrypt(decode(nullif(c.refresh_token_encrypted,''),'base64'),key_text)
        ) FROM public.social_credentials c
        WHERE c.branch_id = branch AND c.platform = channel AND c.branch_social_account_id IS NULL;
      $lookup$;
    END IF;
    REVOKE ALL ON FUNCTION private.get_social_credential(text,text,text) FROM PUBLIC, anon, authenticated, service_role;
  END IF;
END $$;

CREATE OR REPLACE FUNCTION public.get_social_credential(
  p_branch_id text, p_platform text, p_encryption_key text DEFAULT public.get_encryption_key()
) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE c public.social_credentials%ROWTYPE; target text; ciphertext text;
BEGIN
  IF p_platform IN ('x','linkedin','tiktok') THEN
    RETURN coalesce(private.get_social_credential(p_branch_id, p_platform, p_encryption_key),
                    jsonb_build_object('success', false, 'error', 'Connection unavailable'));
  END IF;
  SELECT * INTO c FROM public.social_credentials
  WHERE branch_id = p_branch_id AND platform = p_platform AND branch_social_account_id IS NULL;
  target := private.legacy_meta_target(c);
  IF target IS NULL THEN
    RETURN jsonb_build_object('success', false, 'error', 'No usable legacy Meta connection');
  END IF;
  ciphertext := CASE WHEN c.platform = 'facebook' THEN
    coalesce(nullif(c.legacy_page_token_encrypted,''), c.access_token_encrypted)
    ELSE c.access_token_encrypted END;
  RETURN jsonb_build_object(
    'success', true, 'credential_id', c.id, 'branch_id', c.branch_id, 'platform', c.platform,
    'platform_user_id', target, 'token_expires_at', c.token_expires_at, 'status', c.status,
    'platform_metadata', CASE WHEN c.platform = 'instagram' THEN
      c.platform_metadata || jsonb_build_object('instagram_business_account_id', target)
      ELSE c.platform_metadata END,
    'access_token', extensions.pgp_sym_decrypt(decode(ciphertext,'base64'),public.get_encryption_key())
  );
END $$;

CREATE OR REPLACE FUNCTION public.get_meta_insight_credentials(p_branch_id text)
RETURNS json LANGUAGE sql SECURITY DEFINER SET search_path = '' AS $$
  SELECT coalesce(json_object_agg(platform, grant_data), '{}'::json)
  FROM (SELECT platform, public.get_social_credential(p_branch_id,platform) AS grant_data
        FROM unnest(ARRAY['facebook','instagram']) platform) g
  WHERE grant_data->>'success' = 'true';
$$;
REVOKE ALL ON FUNCTION public.get_social_credential(text,text,text), public.get_meta_insight_credentials(text)
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.get_social_credential(text,text,text), public.get_meta_insight_credentials(text)
  TO service_role;

CREATE OR REPLACE FUNCTION public.list_social_connections(p_branch_id text)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
BEGIN
  PERFORM private.require_social_access(p_branch_id, false);
  RETURN (SELECT coalesce(jsonb_agg(jsonb_build_object(
    'id', sc.id, 'branch_social_account_id', sc.branch_social_account_id,
    'platform', sc.platform, 'platform_user_id', CASE WHEN sc.platform IN ('facebook','instagram')
      THEN private.legacy_meta_target(sc) ELSE effective.platform_user_id END,
    -- Older OAuth callbacks stored names only in metadata. Project a single
    -- display string, never the metadata object or a serialized nested value.
    'platform_username', (
      SELECT name FROM (SELECT coalesce(
        nullif(btrim(effective.platform_username), ''),
        CASE WHEN effective.platform IN ('instagram','x','linkedin','tiktok')
          AND jsonb_typeof(effective.platform_metadata->'username') = 'string'
          THEN nullif(btrim(effective.platform_metadata->>'username'), '') END,
        CASE WHEN effective.platform IN ('linkedin','tiktok')
          AND jsonb_typeof(effective.platform_metadata->'display_name') = 'string'
          THEN btrim(effective.platform_metadata->>'display_name') END
      ) AS name) candidate
      WHERE length(name) BETWEEN 1 AND 120
        AND name !~* 'https?:|bearer[[:space:]]|access_token|refresh_token|app_secret|[a-z0-9_-]{40,}|[[:cntrl:]{}]|\[|\]'
    ),
    'has_app_secret', coalesce(effective.app_secret_encrypted, '') <> '',
    'created_at', sc.created_at, 'token_expires_at', effective.token_expires_at,
    'status', CASE WHEN sc.status IS DISTINCT FROM 'active' THEN sc.status
      WHEN effective.token_expires_at <= now() THEN 'expired'
      WHEN sc.platform IN ('facebook','instagram') AND private.legacy_meta_target(sc) IS NULL THEN 'error'
      ELSE effective.status END
  ) ORDER BY sc.platform, sc.created_at), '[]'::jsonb)
  FROM public.social_credentials sc
  JOIN public.social_credentials effective ON effective.platform = sc.platform
    AND effective.id = coalesce(CASE WHEN sc.platform = 'tiktok' THEN
      (to_jsonb(sc)->>'shared_credential_id')::uuid END, sc.id)
  WHERE sc.branch_id = p_branch_id);
END $$;

CREATE OR REPLACE FUNCTION public.save_social_app_credentials(
  p_branch_id text, p_platform text, p_app_id text, p_app_secret text
) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE saved_id uuid;
BEGIN
  PERFORM private.require_social_access(p_branch_id, true);
  IF p_platform IS NULL OR p_platform NOT IN ('x','linkedin','tiktok') THEN
    RAISE EXCEPTION 'Use the account-specific connection flow' USING ERRCODE = '42501';
  END IF;
  IF nullif(trim(p_app_id),'') IS NULL OR nullif(trim(p_app_secret),'') IS NULL THEN
    RAISE EXCEPTION 'App credentials required' USING ERRCODE = '22023';
  END IF;
  INSERT INTO public.social_credentials AS sc (branch_id,platform,app_id,app_secret_encrypted,status,is_valid)
  VALUES (p_branch_id,p_platform,trim(p_app_id),
    encode(extensions.pgp_sym_encrypt(trim(p_app_secret),public.get_encryption_key()),'base64'),'pending',false)
  ON CONFLICT (branch_id,platform,branch_social_account_id) DO UPDATE
  SET app_id = excluded.app_id, app_secret_encrypted = excluded.app_secret_encrypted,
      status = 'pending', is_valid = false, updated_at = now(),
      access_token_encrypted = NULL, refresh_token_encrypted = NULL, token_expires_at = NULL,
      platform_user_id = NULL, platform_username = NULL, platform_metadata = '{}', granted_scopes = '[]'
  WHERE to_jsonb(sc)->>'shared_credential_id' IS NULL
  RETURNING id INTO saved_id;
  IF saved_id IS NULL THEN
    RAISE EXCEPTION 'Configure the shared owner connection' USING ERRCODE = '42501';
  END IF;
  RETURN jsonb_build_object('success',true,'credential_id',saved_id,'status','pending');
END $$;

CREATE OR REPLACE FUNCTION public.revoke_social_credential(p_branch_id text,p_platform text)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE revoked_id uuid;
BEGIN
  PERFORM private.require_social_access(p_branch_id, true);
  IF p_platform IS NULL OR p_platform NOT IN ('x','linkedin','tiktok') THEN
    RAISE EXCEPTION 'Use the account-specific connection flow' USING ERRCODE = '42501';
  END IF;
  UPDATE public.social_credentials SET status = 'revoked', is_valid = false, updated_at = now(),
    access_token_encrypted = NULL, refresh_token_encrypted = NULL, token_expires_at = NULL,
    platform_metadata = '{}', granted_scopes = '[]'
  WHERE branch_id = p_branch_id AND platform = p_platform AND branch_social_account_id IS NULL
  RETURNING id INTO revoked_id;
  RETURN jsonb_build_object('success',revoked_id IS NOT NULL,'credential_id',revoked_id);
END $$;

REVOKE ALL ON FUNCTION public.list_social_connections(text), public.revoke_social_credential(text,text),
  public.save_social_app_credentials(text,text,text,text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.list_social_connections(text), public.revoke_social_credential(text,text),
  public.save_social_app_credentials(text,text,text,text) TO authenticated, service_role;
