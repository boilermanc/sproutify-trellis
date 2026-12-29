-- Prepared only. Apply after explicit approval and isolation tests.
-- Portal membership is independent of Trellis roles; no client-facing access.
CREATE TABLE IF NOT EXISTS public.sw_portal_members (
  user_id uuid PRIMARY KEY REFERENCES auth.users(id),
  display_name text NOT NULL,
  active boolean NOT NULL DEFAULT true,
  created_at timestamptz NOT NULL DEFAULT now()
);
ALTER TABLE public.sw_portal_members ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.sw_portal_members FROM anon, authenticated;
GRANT SELECT ON public.sw_portal_members TO authenticated;
GRANT ALL ON public.sw_portal_members TO service_role;
DROP POLICY IF EXISTS sw_portal_self ON public.sw_portal_members;
CREATE POLICY sw_portal_self ON public.sw_portal_members FOR SELECT TO authenticated
USING (user_id = (SELECT auth.uid()) AND active);

CREATE TABLE IF NOT EXISTS public.sw_portal_engagements (
  id uuid PRIMARY KEY DEFAULT uuid_generate_v4(),
  client text NOT NULL CHECK (length(btrim(client)) BETWEEN 1 AND 500),
  workflow text NOT NULL CHECK (length(btrim(workflow)) BETWEEN 1 AND 500),
  track text NOT NULL DEFAULT 'Lite' CHECK (track IN ('Lite', 'Full')),
  stage text NOT NULL DEFAULT 'Fit' CHECK (stage IN ('Fit','Assessment','Findings','Implementation','Acceptance','Handoff','Support','Closed')),
  owner text NOT NULL DEFAULT '' CHECK (length(owner) <= 500),
  next_step text NOT NULL DEFAULT '' CHECK (length(next_step) <= 500),
  due_date text NOT NULL DEFAULT '' CHECK (CASE WHEN due_date = '' THEN true ELSE due_date ~ '^\d{4}-\d{2}-\d{2}$' AND due_date::date IS NOT NULL END),
  retention_date text NOT NULL DEFAULT '' CHECK (CASE WHEN retention_date = '' THEN true ELSE retention_date ~ '^\d{4}-\d{2}-\d{2}$' AND retention_date::date IS NOT NULL END),
  scope text NOT NULL DEFAULT '' CHECK (length(scope) <= 20000),
  findings text NOT NULL DEFAULT '' CHECK (length(findings) <= 20000),
  evidence_notes text NOT NULL DEFAULT '' CHECK (length(evidence_notes) <= 20000),
  approval_reference text NOT NULL DEFAULT '' CHECK (length(approval_reference) <= 20000),
  estimated_hours numeric(12,2) NOT NULL DEFAULT 0 CHECK (estimated_hours >= 0 AND estimated_hours <> 'NaN'::numeric),
  actual_hours numeric(12,2) NOT NULL DEFAULT 0 CHECK (actual_hours >= 0 AND actual_hours <> 'NaN'::numeric),
  hourly_cost numeric(12,2) NOT NULL DEFAULT 0 CHECK (hourly_cost >= 0 AND hourly_cost <> 'NaN'::numeric),
  direct_cost numeric(12,2) NOT NULL DEFAULT 0 CHECK (direct_cost >= 0 AND direct_cost <> 'NaN'::numeric),
  risk_allowance numeric(12,2) NOT NULL DEFAULT 0 CHECK (risk_allowance >= 0 AND risk_allowance <> 'NaN'::numeric),
  fee numeric(12,2) NOT NULL DEFAULT 0 CHECK (fee >= 0 AND fee <> 'NaN'::numeric),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS sw_portal_engagements_updated_idx ON public.sw_portal_engagements(updated_at DESC);
ALTER TABLE public.sw_portal_engagements ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.sw_portal_engagements FROM anon, authenticated;
GRANT SELECT ON public.sw_portal_engagements TO authenticated;
GRANT INSERT (client,workflow,track,stage,owner,next_step,due_date,retention_date,scope,findings,evidence_notes,approval_reference,estimated_hours,actual_hours,hourly_cost,direct_cost,risk_allowance,fee) ON public.sw_portal_engagements TO authenticated;
GRANT UPDATE (client,workflow,track,stage,owner,next_step,due_date,retention_date,scope,findings,evidence_notes,approval_reference,estimated_hours,actual_hours,hourly_cost,direct_cost,risk_allowance,fee) ON public.sw_portal_engagements TO authenticated;
GRANT ALL ON public.sw_portal_engagements TO service_role;
DROP POLICY IF EXISTS sw_portal_read ON public.sw_portal_engagements;
CREATE POLICY sw_portal_read ON public.sw_portal_engagements FOR SELECT TO authenticated USING ((SELECT auth.jwt()->>'aal') = 'aal2' AND EXISTS (SELECT 1 FROM public.sw_portal_members WHERE user_id = (SELECT auth.uid()) AND active));
DROP POLICY IF EXISTS sw_portal_insert ON public.sw_portal_engagements;
CREATE POLICY sw_portal_insert ON public.sw_portal_engagements FOR INSERT TO authenticated WITH CHECK ((SELECT auth.jwt()->>'aal') = 'aal2' AND EXISTS (SELECT 1 FROM public.sw_portal_members WHERE user_id = (SELECT auth.uid()) AND active));
DROP POLICY IF EXISTS sw_portal_update ON public.sw_portal_engagements;
CREATE POLICY sw_portal_update ON public.sw_portal_engagements FOR UPDATE TO authenticated USING ((SELECT auth.jwt()->>'aal') = 'aal2' AND EXISTS (SELECT 1 FROM public.sw_portal_members WHERE user_id = (SELECT auth.uid()) AND active)) WITH CHECK ((SELECT auth.jwt()->>'aal') = 'aal2' AND EXISTS (SELECT 1 FROM public.sw_portal_members WHERE user_id = (SELECT auth.uid()) AND active));

CREATE TABLE IF NOT EXISTS public.sw_portal_audit (
  id uuid PRIMARY KEY DEFAULT uuid_generate_v4(),
  engagement_id uuid NOT NULL REFERENCES public.sw_portal_engagements(id),
  actor_id uuid REFERENCES auth.users(id),
  action text NOT NULL CHECK (action IN ('INSERT','UPDATE')),
  occurred_at timestamptz NOT NULL DEFAULT now()
);
ALTER TABLE public.sw_portal_audit ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.sw_portal_audit FROM anon, authenticated;
GRANT SELECT ON public.sw_portal_audit TO authenticated;
GRANT ALL ON public.sw_portal_audit TO service_role;
DROP POLICY IF EXISTS sw_portal_audit_read ON public.sw_portal_audit;
CREATE POLICY sw_portal_audit_read ON public.sw_portal_audit FOR SELECT TO authenticated USING ((SELECT auth.jwt()->>'aal') = 'aal2' AND EXISTS (SELECT 1 FROM public.sw_portal_members WHERE user_id = (SELECT auth.uid()) AND active));

CREATE SCHEMA IF NOT EXISTS sw_portal_private;
REVOKE ALL ON SCHEMA sw_portal_private FROM PUBLIC, anon, authenticated;
CREATE OR REPLACE FUNCTION sw_portal_private.stamp_engagement() RETURNS trigger
LANGUAGE plpgsql SECURITY INVOKER SET search_path = '' AS $$
BEGIN
  NEW.updated_at := clock_timestamp();
  RETURN NEW;
END;
$$;
REVOKE ALL ON FUNCTION sw_portal_private.stamp_engagement() FROM PUBLIC, anon, authenticated;
CREATE OR REPLACE FUNCTION sw_portal_private.record_change() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
BEGIN
  -- This trigger is not a public RPC. Deny unauthenticated writes except service work.
  IF auth.uid() IS NULL AND coalesce(auth.jwt()->>'role','') <> 'service_role' THEN
    RAISE EXCEPTION 'Authenticated actor required';
  END IF;
  IF auth.uid() IS NOT NULL AND NOT EXISTS (SELECT 1 FROM public.sw_portal_members WHERE user_id = auth.uid() AND active) THEN
    RAISE EXCEPTION 'Portal membership required';
  END IF;
  INSERT INTO public.sw_portal_audit(engagement_id,actor_id,action) VALUES (NEW.id,auth.uid(),TG_OP);
  RETURN NEW;
END;
$$;
REVOKE ALL ON FUNCTION sw_portal_private.record_change() FROM PUBLIC, anon, authenticated;
DROP TRIGGER IF EXISTS sw_portal_stamp ON public.sw_portal_engagements;
CREATE TRIGGER sw_portal_stamp BEFORE UPDATE ON public.sw_portal_engagements FOR EACH ROW EXECUTE FUNCTION sw_portal_private.stamp_engagement();
DROP TRIGGER IF EXISTS sw_portal_record_change ON public.sw_portal_engagements;
CREATE TRIGGER sw_portal_record_change AFTER INSERT OR UPDATE ON public.sw_portal_engagements FOR EACH ROW EXECUTE FUNCTION sw_portal_private.record_change();
