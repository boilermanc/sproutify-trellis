-- The applied version also checked two production identities and disabled MFA for them.
-- Deliberately omit that one-off adjustment. Every member defaults to requiring MFA.
ALTER TABLE public.sw_portal_members ADD COLUMN IF NOT EXISTS mfa_required boolean NOT NULL DEFAULT true;
CREATE OR REPLACE FUNCTION public.sw_signalscout_can_access() RETURNS boolean
LANGUAGE sql STABLE SECURITY INVOKER SET search_path='' AS $$
 SELECT EXISTS (SELECT 1 FROM public.sw_portal_members
 WHERE user_id=(SELECT auth.uid()) AND active
 AND (NOT mfa_required OR (SELECT auth.jwt()->>'aal')='aal2'));
$$;
REVOKE ALL ON FUNCTION public.sw_signalscout_can_access() FROM PUBLIC,anon;
GRANT EXECUTE ON FUNCTION public.sw_signalscout_can_access() TO authenticated;
ALTER POLICY sw_portal_read ON public.sw_portal_engagements USING ((SELECT public.sw_signalscout_can_access()));
ALTER POLICY sw_portal_insert ON public.sw_portal_engagements WITH CHECK ((SELECT public.sw_signalscout_can_access()));
ALTER POLICY sw_portal_update ON public.sw_portal_engagements USING ((SELECT public.sw_signalscout_can_access())) WITH CHECK ((SELECT public.sw_signalscout_can_access()));
ALTER POLICY sw_portal_audit_read ON public.sw_portal_audit USING ((SELECT public.sw_signalscout_can_access()));
CREATE OR REPLACE FUNCTION sw_portal_private.record_scout_change() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE changed text[];
BEGIN
 IF NOT public.sw_signalscout_can_access() THEN RAISE EXCEPTION 'Active portal membership required'; END IF;
 IF TG_OP='UPDATE' THEN
 SELECT coalesce(array_agg(key ORDER BY key),'{}') INTO changed FROM jsonb_each(to_jsonb(NEW)) WHERE key NOT IN ('revision','updated_at') AND value IS DISTINCT FROM to_jsonb(OLD)->key;
 ELSE changed:=ARRAY['prospect']; END IF;
 INSERT INTO public.sw_signalscout_activity(prospect_id,actor_id,action,changed_fields,previous_assessment)
 VALUES(NEW.id,auth.uid(),TG_OP,changed,CASE WHEN TG_OP='UPDATE' AND OLD.assessment IS DISTINCT FROM NEW.assessment THEN OLD.assessment ELSE NULL END);
 RETURN NEW;
END; $$;
REVOKE ALL ON FUNCTION sw_portal_private.record_scout_change() FROM PUBLIC,anon,authenticated;
