-- Conservative, deterministic attribution. No provider calls or customer data.
CREATE OR REPLACE FUNCTION public.x_project_tags_for_text(p_text TEXT)
RETURNS JSONB LANGUAGE sql STABLE SECURITY INVOKER SET search_path = public AS $$
  WITH input AS (
    SELECT ' ' || trim(regexp_replace(lower(coalesce(p_text, '')), '[^a-z0-9]+', ' ', 'g')) || ' ' AS body
  ), candidates AS (
    SELECT id, slug,
      trim(regexp_replace(lower(name), '[^a-z0-9]+', ' ', 'g')) AS label,
      trim(regexp_replace(lower(regexp_replace(coalesce(website_url, ''), '^(https?://)?(www\.)?', '', 'i')), '[^a-z0-9]+', ' ', 'g')) AS domain
    FROM public.branches WHERE is_active = true
  )
  SELECT coalesce(jsonb_agg(id::text ORDER BY id), '[]'::jsonb)
  FROM candidates, input
  WHERE
    -- Single common words (e.g. "rejoice") are not enough to identify a project.
    (label <> '' AND (position(' ' IN label) > 0 OR slug IN ('lanewise', 'rekkrd', 'spectiq'))
      AND position(' ' || label || ' ' IN body) > 0)
    OR (domain <> '' AND position(' ' || domain || ' ' IN body) > 0)
    OR (slug = 'rejoice' AND (body LIKE '% letsrejoice %' OR body LIKE '% rejoice app %'))
    OR (slug = 'sweetwater-technology' AND (
      body LIKE '% pera %'
      OR body LIKE '% sweetwater technology %'
      OR (body LIKE '% codex %' AND (
        body LIKE '% cyd %' OR body LIKE '% cheap yellow display %'
        OR body LIKE '% voice over studio %' OR body LIKE '% about pages %'
      ))
    ));
$$;
REVOKE ALL ON FUNCTION public.x_project_tags_for_text(TEXT) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.x_project_tags_for_text(TEXT) TO service_role;

CREATE OR REPLACE FUNCTION public.tag_new_x_post()
RETURNS TRIGGER LANGUAGE plpgsql SECURITY INVOKER SET search_path = public AS $$
BEGIN
  IF NEW.project_tags = '[]'::jsonb THEN
    UPDATE public.x_tracked_posts
      SET project_tags = public.x_project_tags_for_text(NEW.text)
      WHERE id = NEW.id AND project_tags = '[]'::jsonb;
  END IF;
  RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION public.tag_new_x_post() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.tag_new_x_post() TO service_role;

-- AFTER INSERT fires only for a genuinely new row, not ON CONFLICT updates.
-- This preserves all manual edits, including deliberately cleared tags.
DROP TRIGGER IF EXISTS x_tag_new_post ON public.x_tracked_posts;
CREATE TRIGGER x_tag_new_post AFTER INSERT ON public.x_tracked_posts
FOR EACH ROW EXECUTE FUNCTION public.tag_new_x_post();
