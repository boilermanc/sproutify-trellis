-- The service supplies verified actor/session IDs. No browser-supplied app
-- configuration, credential, branch name or Page selector is authoritative.
CREATE SCHEMA IF NOT EXISTS private;
CREATE TABLE IF NOT EXISTS private.meta_admin_audit (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  action text NOT NULL CHECK (action IN ('adminRotate','adminApprove')),
  actor_id uuid NOT NULL REFERENCES public.trellis_users(id),
  session_id uuid NOT NULL,
  branch_id uuid NOT NULL REFERENCES public.branches(id),
  page_id text NOT NULL,
  source_id uuid NOT NULL,
  instagram_source_id uuid NOT NULL,
  facebook_revision bytea NOT NULL,
  instagram_revision bytea NOT NULL,
  stage_id uuid UNIQUE,
  binding_id uuid UNIQUE REFERENCES private.meta_bindings(id),
  created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  CHECK ((action = 'adminRotate' AND stage_id IS NOT NULL AND binding_id IS NULL)
      OR (action = 'adminApprove' AND stage_id IS NULL AND binding_id IS NOT NULL))
);
ALTER TABLE private.meta_admin_audit ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON private.meta_admin_audit FROM PUBLIC, anon, authenticated, service_role;
GRANT SELECT ON private.meta_admin_audit TO service_role;
DROP POLICY IF EXISTS "Service audit read" ON private.meta_admin_audit;
CREATE POLICY "Service audit read" ON private.meta_admin_audit FOR SELECT TO service_role USING (true);

CREATE OR REPLACE FUNCTION public.meta_admin_step(p_action text, p_data jsonb)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $$
DECLARE
  app CONSTANT text := '2339658906483600';
  slot CONSTANT text := 'trellis_rejoice_meta_next';
  actor uuid; sid uuid; target uuid; staff_role text;
  slug text; page_name text; page text; source_branch uuid;
  fb public.social_credentials%ROWTYPE; ig public.social_credentials%ROWTYPE;
  fb_rev bytea; ig_rev bytea;
  latest private.meta_admin_audit%ROWTYPE;
  existing private.meta_bindings%ROWTYPE;
  last_approval uuid; approved_id uuid; binding_count bigint;
  stage_count int := 0; stage uuid; staged_at timestamptz; modified_at timestamptz; stage_version text;
  decision text := 'blocked'; revision text; rotated boolean; dependent boolean;
  key_text text; replacement text; old_fb text; old_ig text;
  affected int; changed_at timestamptz;
  writing boolean := p_action IN ('adminRotate','adminApprove');
  fields text[] := ARRAY['actorId','sessionId','branchId','platform'];
BEGIN
  IF writing THEN fields := fields || ARRAY['appId','pageId','revision']; END IF;
  IF (auth.jwt()->>'role') IS DISTINCT FROM 'service_role'
    OR p_action IS NULL OR p_action NOT IN ('adminStatus','adminRotate','adminApprove')
    OR jsonb_typeof(p_data) IS DISTINCT FROM 'object' OR NOT (p_data ?& fields)
    OR p_data - fields <> '{}'::jsonb
    OR EXISTS (SELECT 1 FROM jsonb_each(p_data) WHERE jsonb_typeof(value) <> 'string')
    OR p_data->>'platform' IS DISTINCT FROM 'facebook' THEN
    RAISE EXCEPTION 'Invalid request';
  END IF;
  actor := (p_data->>'actorId')::uuid;
  sid := (p_data->>'sessionId')::uuid;
  target := (p_data->>'branchId')::uuid;
  SELECT u.role INTO STRICT staff_role FROM public.trellis_users u
    JOIN auth.sessions s ON s.user_id = u.auth_user_id
    WHERE u.id = actor AND s.id = sid AND u.status = 'active' AND u.role IN ('owner','admin')
      AND coalesce((to_jsonb(s)->>'not_after')::timestamptz, 'infinity') > clock_timestamp();
  IF p_action = 'adminRotate' AND staff_role <> 'owner' THEN RAISE EXCEPTION 'Owner required'; END IF;

  -- Status works in a read-only transaction. Writes reacquire and validate all
  -- facts under locks. Reject concurrent writes rather than wait on a login.
  IF writing THEN
    PERFORM 1 FROM public.trellis_users u JOIN auth.sessions s ON s.user_id = u.auth_user_id
      WHERE u.id = actor AND s.id = sid AND u.status = 'active' AND u.role = staff_role
        AND coalesce((to_jsonb(s)->>'not_after')::timestamptz, 'infinity') > clock_timestamp()
      FOR SHARE OF u,s NOWAIT;
    IF NOT FOUND THEN RAISE EXCEPTION 'Invalid session'; END IF;
    -- Coordinate with the original service-only approval path before taking
    -- write locks. A caller holding a source read lock must not wait on us.
    IF NOT pg_try_advisory_xact_lock(hashtext('meta-bindings')) THEN
      RAISE EXCEPTION 'Approval already in progress';
    END IF;
    -- Protect absence checks too (a new dependency has no row to lock).
    LOCK TABLE public.social_credentials, private.meta_bindings, private.meta_attempts
      IN SHARE ROW EXCLUSIVE MODE NOWAIT;
    PERFORM 1 FROM public.branches br WHERE br.id = target OR br.slug = 'rejoice' FOR SHARE NOWAIT;
  END IF;
  SELECT br.slug, t.label, t.page_id INTO STRICT slug, page_name, page
    FROM public.branches br JOIN (VALUES
      ('frontageiq', 'Frontage IQ', '1616428924879090'),
      ('247-morning-brief', '24/7 Morning Brief', '1518246971375845'),
      ('sweetwater-technology', 'Sweetwater Technology', '1451431684722407'),
      ('pera', 'Pera', '1508039525731255')
    ) AS t(slug,label,page_id) ON t.slug = br.slug
    WHERE br.id = target AND br.is_active IS TRUE
      AND (br.slug <> 'pera' OR br.website_url ~* '^https://hellopera[.]com(/|$)');
  IF writing AND (p_data->>'appId' IS DISTINCT FROM app OR p_data->>'pageId' IS DISTINCT FROM page)
    THEN RAISE EXCEPTION 'Confirmation mismatch'; END IF;

  SELECT br.id INTO source_branch FROM public.branches br WHERE br.slug = 'rejoice' AND br.is_active IS TRUE;
  SELECT c.* INTO fb FROM public.social_credentials c
    WHERE c.branch_id = source_branch::text AND c.platform = 'facebook' AND c.branch_social_account_id IS NULL;
  SELECT c.* INTO ig FROM public.social_credentials c
    WHERE c.branch_id = source_branch::text AND c.platform = 'instagram' AND c.branch_social_account_id IS NULL;
  IF p_action = 'adminRotate' THEN
    PERFORM 1 FROM public.social_credentials c WHERE c.id IN (fb.id,ig.id) FOR UPDATE NOWAIT;
  END IF;
  fb_rev := private.meta_source_revision(fb);
  ig_rev := private.meta_source_revision(ig);
  SELECT * INTO latest FROM private.meta_admin_audit WHERE action = 'adminRotate'
    ORDER BY created_at DESC, id DESC LIMIT 1;
  rotated := latest.id IS NOT NULL AND latest.source_id = fb.id AND latest.instagram_source_id = ig.id
    AND latest.facebook_revision = fb_rev AND latest.instagram_revision = ig_rev;

  -- A stale, revoked or replaced approval must not make an old confirmation
  -- usable again. A matching active binding alone is not a rotation receipt.
  SELECT id INTO last_approval FROM private.meta_admin_audit
    WHERE action = 'adminApprove' AND branch_id = target ORDER BY created_at DESC, id DESC LIMIT 1;
  SELECT count(*) INTO binding_count FROM private.meta_bindings b WHERE b.branch_id = target OR b.page_id = page;
  SELECT b.* INTO existing FROM private.meta_bindings b
    WHERE b.branch_id = target AND b.platform = 'facebook' AND b.revoked_at IS NULL;
  dependent := EXISTS (
    SELECT 1 FROM private.meta_bindings b WHERE b.source_id IN (fb.id,ig.id)
      AND (b.revoked_at IS NULL OR EXISTS (
        SELECT 1 FROM private.meta_attempts a WHERE a.binding_id = b.id
          AND a.status IN ('pending','returned','checking') AND a.expires_at > clock_timestamp()))
  );

  -- Vault is optional until a rotation is staged. Never query its decrypted
  -- view for status. xmin also detects in-place replacement with reused dates.
  IF to_regclass('vault.secrets') IS NOT NULL THEN
    IF p_action = 'adminRotate' THEN
      EXECUTE 'LOCK TABLE vault.secrets IN SHARE ROW EXCLUSIVE MODE NOWAIT';
    END IF;
    EXECUTE 'SELECT count(*), (array_agg(id))[1], max(created_at), max(updated_at), (array_agg(xmin::text))[1]
             FROM vault.secrets WHERE name = $1'
      INTO stage_count, stage, staged_at, modified_at, stage_version USING slot;
  END IF;

  IF fb.app_id = app AND ig.app_id = app
    AND nullif(btrim(fb.app_secret_encrypted),'') IS NOT NULL AND nullif(btrim(ig.app_secret_encrypted),'') IS NOT NULL
    AND private.legacy_meta_target(fb) ~ '^[1-9][0-9]{0,29}$'
    AND private.legacy_meta_target(ig) ~ '^[1-9][0-9]{0,29}$'
    AND private.legacy_meta_target(fb) = ig.platform_metadata->>'page_id'
    AND private.legacy_meta_target(fb) <> private.legacy_meta_target(ig)
    AND to_jsonb(fb)->>'shared_credential_id' IS NULL AND to_jsonb(ig)->>'shared_credential_id' IS NULL
    AND NOT EXISTS (
      SELECT 1 FROM public.social_credentials c WHERE c.id NOT IN (fb.id,ig.id) AND (
        c.app_id = app OR to_jsonb(c)->>'shared_credential_id' IN (fb.id::text,ig.id::text)
        OR (c.branch_id = source_branch::text AND c.platform IN ('facebook','instagram')))
    )
    AND NOT EXISTS (
      SELECT 1 FROM public.social_credentials c WHERE c.platform IN ('facebook','instagram')
        AND (c.branch_id = target::text OR c.platform_user_id = page OR c.platform_metadata->>'page_id' = page)
    )
    AND NOT EXISTS (
      SELECT 1 FROM private.meta_bindings b WHERE b.revoked_at IS NULL
        AND (b.branch_id = target OR b.page_id = page) AND b.id IS DISTINCT FROM existing.id
    )
  THEN
    IF stage_count = 1 AND stage IS NOT NULL AND NOT dependent AND existing.id IS NULL
      AND to_regclass('vault.decrypted_secrets') IS NOT NULL
      AND staged_at > clock_timestamp() - interval '30 minutes'
      AND modified_at BETWEEN staged_at AND clock_timestamp()
      AND (latest.id IS NULL OR staged_at > latest.created_at)
      AND NOT EXISTS (SELECT 1 FROM private.meta_admin_audit WHERE stage_id = stage) THEN
      decision := 'staged';
    ELSIF stage_count = 0 AND rotated AND existing.id IS NULL THEN
      decision := 'ready';
    ELSIF stage_count = 0 AND rotated AND existing.source_id = fb.id AND existing.source_revision = fb_rev
      AND existing.branch_slug = slug AND existing.page_id = page AND existing.page_name = page_name
      AND existing.app_label = 'Rejoice' AND existing.instagram_id IS NULL
      AND EXISTS (SELECT 1 FROM private.meta_admin_audit WHERE id = last_approval AND binding_id = existing.id
        AND facebook_revision = fb_rev AND instagram_revision = ig_rev) THEN
      decision := 'approved';
    ELSIF stage_count = 0 AND NOT rotated AND NOT dependent AND existing.id IS NULL THEN
      decision := 'needs_rotation';
    END IF;
  END IF;
  revision := encode(sha256(convert_to(jsonb_build_array(
    actor,sid,staff_role,target,slug,page,page_name,app,decision,fb_rev,ig_rev,fb.updated_at,ig.updated_at,
    latest.id,last_approval,binding_count,existing.id,stage_count,stage,staged_at,modified_at,stage_version
  )::text,'UTF8')),'hex');
  IF NOT writing THEN
    RETURN jsonb_build_object('pageName',page_name,'pageId',page,'appLabel','Rejoice','appId',app,
      'canRotate',staff_role = 'owner','state',decision,'revision',revision);
  END IF;
  IF p_data->>'revision' IS DISTINCT FROM revision THEN RAISE EXCEPTION 'Stale confirmation'; END IF;

  IF p_action = 'adminRotate' AND decision = 'staged' THEN
    -- Only the exact locked, fresh Vault entry can supply new material. No
    -- client or audit field carries the old or the new app secret.
    EXECUTE 'SELECT decrypted_secret FROM vault.decrypted_secrets WHERE id = $1'
      INTO STRICT replacement USING stage;
    key_text := public.get_encryption_key();
    IF replacement IS NULL OR replacement !~ '^[0-9A-Fa-f]{32}$' OR nullif(btrim(key_text),'') IS NULL
      THEN RAISE EXCEPTION 'Invalid replacement'; END IF;
    old_fb := extensions.pgp_sym_decrypt(decode(fb.app_secret_encrypted,'base64'),key_text);
    old_ig := extensions.pgp_sym_decrypt(decode(ig.app_secret_encrypted,'base64'),key_text);
    IF nullif(btrim(old_fb),'') IS NULL OR nullif(btrim(old_ig),'') IS NULL
      OR lower(replacement) IN (lower(old_fb),lower(old_ig)) THEN RAISE EXCEPTION 'Invalid replacement'; END IF;

    -- Match the transaction timestamp used by the legacy updated_at trigger.
    changed_at := now();
    UPDATE public.social_credentials c SET
      app_secret_encrypted = encode(extensions.pgp_sym_encrypt(replacement,key_text),'base64'),
      updated_at = changed_at WHERE c.id IN (fb.id,ig.id);
    GET DIAGNOSTICS affected = ROW_COUNT;
    IF affected <> 2 OR (SELECT count(*) FROM public.social_credentials c WHERE c.id IN (fb.id,ig.id)
      AND c.updated_at = changed_at
      AND extensions.pgp_sym_decrypt(decode(c.app_secret_encrypted,'base64'),key_text) = replacement
      AND (to_jsonb(c) - 'app_secret_encrypted' - 'updated_at') =
          ((CASE WHEN c.id = fb.id THEN to_jsonb(fb) ELSE to_jsonb(ig) END) - 'app_secret_encrypted' - 'updated_at')
    ) <> 2 THEN RAISE EXCEPTION 'Rotation verification failed'; END IF;
    SELECT private.meta_source_revision(c) INTO STRICT fb_rev FROM public.social_credentials c WHERE c.id = fb.id;
    SELECT private.meta_source_revision(c) INTO STRICT ig_rev FROM public.social_credentials c WHERE c.id = ig.id;
    EXECUTE 'DELETE FROM vault.secrets WHERE id = $1 AND name = $2 AND xmin::text = $3'
      USING stage, slot, stage_version;
    GET DIAGNOSTICS affected = ROW_COUNT;
    IF affected <> 1 THEN RAISE EXCEPTION 'Staging entry changed'; END IF;
  ELSIF p_action = 'adminApprove' AND decision = 'ready' THEN
    SELECT (public.meta_oauth_step('approve', jsonb_build_object(
      'actorId',actor,'sessionId',sid,'branchId',target,'platform','facebook','sourceId',fb.id,
      'expectedAppId',app,'appLabel','Rejoice','pageName',page_name,'pageId',page,'instagramId',NULL
    ))->>'bindingId')::uuid INTO approved_id;
    IF approved_id IS NULL THEN RAISE EXCEPTION 'Approval failed'; END IF;
  ELSE
    RAISE EXCEPTION 'Decision unavailable';
  END IF;
  INSERT INTO private.meta_admin_audit(action,actor_id,session_id,branch_id,page_id,source_id,instagram_source_id,
    facebook_revision,instagram_revision,stage_id,binding_id)
  VALUES (p_action,actor,sid,target,page,fb.id,ig.id,fb_rev,ig_rev,stage,approved_id);
  RETURN jsonb_build_object('success',true);
EXCEPTION WHEN OTHERS THEN
  -- Never forward Vault/pgcrypto diagnostics or SQL row details.
  RAISE EXCEPTION 'Meta administration rejected' USING ERRCODE = '42501';
END;
$$;
REVOKE ALL ON FUNCTION public.meta_admin_step(text,jsonb) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.meta_admin_step(text,jsonb) TO service_role;
