-- Additive storage for guided answers; existing member/MFA policies and audit triggers apply.
ALTER TABLE public.sw_portal_engagements ADD COLUMN IF NOT EXISTS discovery_answers jsonb NOT NULL DEFAULT '{}'::jsonb;
ALTER TABLE public.sw_portal_engagements DROP CONSTRAINT IF EXISTS sw_portal_answers_shape;
ALTER TABLE public.sw_portal_engagements ADD CONSTRAINT sw_portal_answers_shape CHECK (
 jsonb_typeof(discovery_answers) = 'object'
 AND octet_length(discovery_answers::text) <= 100000
 AND NOT jsonb_path_exists(discovery_answers, '$.* ? (@.type() != "string")')
);
GRANT INSERT (id, discovery_answers), UPDATE (discovery_answers) ON public.sw_portal_engagements TO authenticated;
