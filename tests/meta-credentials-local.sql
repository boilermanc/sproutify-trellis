-- Synthetic dependencies for the existing social-account migrations.
-- Only loaded into the in-memory database in meta-credentials-local.test.mjs.
CREATE ROLE anon;
CREATE ROLE authenticated;
CREATE ROLE service_role BYPASSRLS;
CREATE SCHEMA auth;
CREATE SCHEMA private;
CREATE SCHEMA extensions;
CREATE EXTENSION pgcrypto WITH SCHEMA extensions;
CREATE EXTENSION "uuid-ossp" WITH SCHEMA extensions;
SET search_path = public, extensions;
GRANT USAGE ON SCHEMA auth, extensions TO anon, authenticated, service_role;

CREATE FUNCTION auth.jwt() RETURNS jsonb LANGUAGE sql STABLE AS
  $$ SELECT current_setting('request.jwt.claims', true)::jsonb $$;
CREATE FUNCTION auth.uid() RETURNS uuid LANGUAGE sql STABLE AS
  $$ SELECT (auth.jwt()->>'sub')::uuid $$;
CREATE FUNCTION auth.role() RETURNS text LANGUAGE sql STABLE AS
  $$ SELECT auth.jwt()->>'role' $$;
CREATE TABLE auth.sessions (id uuid PRIMARY KEY, user_id uuid NOT NULL, not_after timestamptz);
CREATE TABLE public.branches (
  id uuid PRIMARY KEY, slug text UNIQUE, website_url text, is_active boolean DEFAULT true
);
CREATE TABLE public.trellis_users (
  id uuid PRIMARY KEY, auth_user_id uuid UNIQUE, role text, status text DEFAULT 'active'
);
CREATE TABLE public.trellis_user_branches (
  trellis_user_id uuid REFERENCES public.trellis_users, branch_id uuid REFERENCES public.branches,
  branch_role text DEFAULT 'member', PRIMARY KEY (trellis_user_id, branch_id)
);
CREATE TABLE public.tenant_secrets (id uuid PRIMARY KEY);
GRANT ALL ON public.tenant_secrets TO anon, authenticated, service_role;
CREATE FUNCTION private.is_active_trellis_user() RETURNS boolean LANGUAGE sql AS $$ SELECT false $$;
CREATE FUNCTION private.can_manage_marketing() RETURNS boolean LANGUAGE sql AS $$ SELECT false $$;

-- Ephemeral random key, accessible only to the synthetic SECURITY DEFINER path.
CREATE TABLE private.fixture_keys AS SELECT gen_random_uuid()::text AS value;
CREATE FUNCTION public.get_encryption_key() RETURNS text LANGUAGE sql STABLE SECURITY DEFINER
  AS $$ SELECT value FROM private.fixture_keys $$;

-- Pre-August RPC signatures from sql/social_credentials_deployed.sql. Use
-- empty stubs for the legacy readers rather than executing the snapshot.
CREATE FUNCTION public.get_social_credential(p_branch_id text, p_platform text, p_encryption_key text DEFAULT public.get_encryption_key())
  RETURNS jsonb LANGUAGE sql AS $$ SELECT '{}'::jsonb $$;
CREATE FUNCTION public.get_active_social_tokens(p_platform text)
  RETURNS TABLE(branch_id text, access_token text, platform_user_id text)
  LANGUAGE sql AS $$ SELECT null::text, null::text, null::text WHERE false $$;
CREATE FUNCTION public.get_meta_insight_credentials(p_branch_id text)
  RETURNS json LANGUAGE sql AS $$ SELECT '{}'::json $$;
CREATE FUNCTION public.revoke_social_credential(p_branch_id text, p_platform text)
  RETURNS jsonb LANGUAGE sql AS $$ SELECT '{}'::jsonb $$;
CREATE FUNCTION public.disconnect_social_platform(p_branch_id text, p_platform text)
  RETURNS boolean LANGUAGE sql AS $$ SELECT false $$;
CREATE FUNCTION public.upsert_social_credential(text,text,text,text,text,text,text[],timestamptz)
  RETURNS void LANGUAGE plpgsql AS $$ BEGIN RETURN; END $$;
