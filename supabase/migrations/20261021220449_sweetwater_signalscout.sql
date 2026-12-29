-- SignalScout shares the existing two-person Sweetwater portal membership.
-- Additive migration; no existing portal or Trellis policies are changed.
CREATE TABLE IF NOT EXISTS public.sw_signalscout_prospects (
 id uuid PRIMARY KEY DEFAULT uuid_generate_v4(),
 place_id text UNIQUE CHECK (place_id IS NULL OR length(place_id) BETWEEN 1 AND 255),
 name text NOT NULL CHECK (length(btrim(name)) BETWEEN 1 AND 320),
 address text NOT NULL DEFAULT '' CHECK (length(address) <= 1000),
 website text NOT NULL DEFAULT '' CHECK (length(website) <= 2048 AND (website = '' OR website ~ '^https?://[^/@[:space:]]+([/?#]|$)')),
 phone text NOT NULL DEFAULT '' CHECK (length(phone) <= 96),
 category text NOT NULL DEFAULT '' CHECK (length(category) <= 255),
 location text NOT NULL DEFAULT '' CHECK (length(location) <= 320),
 status text NOT NULL DEFAULT 'new' CHECK (status IN ('new','review','priority','contacted','archived')),
 owner text NOT NULL DEFAULT 'Unassigned' CHECK (length(owner) <= 160),
 notes text NOT NULL DEFAULT '' CHECK (length(notes) <= 6000),
 next_action text NOT NULL DEFAULT '' CHECK (length(next_action) <= 600),
 tags text[] NOT NULL DEFAULT '{}' CHECK (cardinality(tags) <= 12 AND length(array_to_string(tags,',')) <= 395),
 score integer NOT NULL DEFAULT 0 CHECK (score BETWEEN 0 AND 100),
 score_adjustment integer NOT NULL DEFAULT 0 CHECK (score_adjustment BETWEEN -30 AND 30),
 revenue_band text NOT NULL DEFAULT 'unverified' CHECK (revenue_band IN ('unverified','under5','fiveTo10','tenTo20','twentyTo50','above50')),
 evidence jsonb NOT NULL DEFAULT '[]' CHECK (jsonb_typeof(evidence)='array' AND octet_length(evidence::text)<=40000),
 assessment jsonb NOT NULL DEFAULT '{}' CHECK (jsonb_typeof(assessment)='object' AND octet_length(assessment::text)<=40000),
 attributions jsonb NOT NULL DEFAULT '[]' CHECK (jsonb_typeof(attributions)='array' AND octet_length(attributions::text)<=16000),
 revision integer NOT NULL DEFAULT 1,
 created_at timestamptz NOT NULL DEFAULT now(),
 updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS sw_signalscout_updated_idx ON public.sw_signalscout_prospects(updated_at DESC);
ALTER TABLE public.sw_signalscout_prospects ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.sw_signalscout_prospects FROM anon, authenticated;
GRANT SELECT ON public.sw_signalscout_prospects TO authenticated;
GRANT INSERT (id,place_id,name,address,website,phone,category,location,status,owner,notes,next_action,tags,score,score_adjustment,revenue_band,evidence,assessment,attributions) ON public.sw_signalscout_prospects TO authenticated;
GRANT UPDATE (place_id,name,address,website,phone,category,location,status,owner,notes,next_action,tags,score,score_adjustment,revenue_band,evidence,assessment,attributions) ON public.sw_signalscout_prospects TO authenticated;
GRANT ALL ON public.sw_signalscout_prospects TO service_role;

CREATE OR REPLACE FUNCTION public.sw_signalscout_can_access() RETURNS boolean
LANGUAGE sql STABLE SECURITY INVOKER SET search_path='' AS $$
 SELECT (SELECT auth.jwt()->>'aal')='aal2' AND EXISTS (
 SELECT 1 FROM public.sw_portal_members WHERE user_id=(SELECT auth.uid()) AND active);
$$;
REVOKE ALL ON FUNCTION public.sw_signalscout_can_access() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.sw_signalscout_can_access() TO authenticated;
DROP POLICY IF EXISTS sw_scout_read ON public.sw_signalscout_prospects;
CREATE POLICY sw_scout_read ON public.sw_signalscout_prospects FOR SELECT TO authenticated USING ((SELECT public.sw_signalscout_can_access()));
DROP POLICY IF EXISTS sw_scout_insert ON public.sw_signalscout_prospects;
CREATE POLICY sw_scout_insert ON public.sw_signalscout_prospects FOR INSERT TO authenticated WITH CHECK ((SELECT public.sw_signalscout_can_access()));
DROP POLICY IF EXISTS sw_scout_update ON public.sw_signalscout_prospects;
CREATE POLICY sw_scout_update ON public.sw_signalscout_prospects FOR UPDATE TO authenticated USING ((SELECT public.sw_signalscout_can_access())) WITH CHECK ((SELECT public.sw_signalscout_can_access()));

CREATE TABLE IF NOT EXISTS public.sw_signalscout_activity (
 id uuid PRIMARY KEY DEFAULT uuid_generate_v4(),
 prospect_id uuid NOT NULL REFERENCES public.sw_signalscout_prospects(id),
 actor_id uuid REFERENCES auth.users(id),
 action text NOT NULL CHECK (action IN ('INSERT','UPDATE')),
 changed_fields text[] NOT NULL DEFAULT '{}',
 previous_assessment jsonb,
 occurred_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS sw_signalscout_activity_prospect_idx ON public.sw_signalscout_activity(prospect_id,occurred_at DESC);
CREATE INDEX IF NOT EXISTS sw_signalscout_activity_actor_idx ON public.sw_signalscout_activity(actor_id);
ALTER TABLE public.sw_signalscout_activity ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.sw_signalscout_activity FROM anon, authenticated;
GRANT SELECT ON public.sw_signalscout_activity TO authenticated;
GRANT ALL ON public.sw_signalscout_activity TO service_role;
DROP POLICY IF EXISTS sw_scout_activity_read ON public.sw_signalscout_activity;
CREATE POLICY sw_scout_activity_read ON public.sw_signalscout_activity FOR SELECT TO authenticated USING ((SELECT public.sw_signalscout_can_access()));

CREATE OR REPLACE FUNCTION sw_portal_private.stamp_scout() RETURNS trigger
LANGUAGE plpgsql SECURITY INVOKER SET search_path='' AS $$
BEGIN
 IF EXISTS (SELECT 1 FROM unnest(NEW.tags) AS tag WHERE tag IS NULL OR length(btrim(tag)) NOT BETWEEN 1 AND 32) THEN RAISE EXCEPTION 'Invalid tags' USING ERRCODE='23514'; END IF;
 IF TG_OP='UPDATE' THEN NEW.revision:=OLD.revision+1; END IF;
 NEW.updated_at:=clock_timestamp();
 RETURN NEW;
END; $$;
REVOKE ALL ON FUNCTION sw_portal_private.stamp_scout() FROM PUBLIC,anon,authenticated;
CREATE OR REPLACE FUNCTION sw_portal_private.record_scout_change() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE changed text[];
BEGIN
 IF auth.uid() IS NULL OR (auth.jwt()->>'aal') IS DISTINCT FROM 'aal2' OR NOT EXISTS (SELECT 1 FROM public.sw_portal_members WHERE user_id=auth.uid() AND active) THEN RAISE EXCEPTION 'Portal membership and MFA required'; END IF;
 IF TG_OP='UPDATE' THEN
   SELECT coalesce(array_agg(key ORDER BY key),'{}') INTO changed FROM jsonb_each(to_jsonb(NEW)) WHERE key NOT IN ('revision','updated_at') AND value IS DISTINCT FROM to_jsonb(OLD)->key;
 ELSE changed:=ARRAY['prospect']; END IF;
 INSERT INTO public.sw_signalscout_activity(prospect_id,actor_id,action,changed_fields,previous_assessment)
 VALUES(NEW.id,auth.uid(),TG_OP,changed,CASE WHEN TG_OP='UPDATE' AND OLD.assessment IS DISTINCT FROM NEW.assessment THEN OLD.assessment ELSE NULL END);
 RETURN NEW;
END; $$;
REVOKE ALL ON FUNCTION sw_portal_private.record_scout_change() FROM PUBLIC,anon,authenticated;
DROP TRIGGER IF EXISTS sw_scout_stamp ON public.sw_signalscout_prospects;
CREATE TRIGGER sw_scout_stamp BEFORE INSERT OR UPDATE ON public.sw_signalscout_prospects FOR EACH ROW EXECUTE FUNCTION sw_portal_private.stamp_scout();
DROP TRIGGER IF EXISTS sw_scout_audit ON public.sw_signalscout_prospects;
CREATE TRIGGER sw_scout_audit AFTER INSERT OR UPDATE ON public.sw_signalscout_prospects FOR EACH ROW EXECUTE FUNCTION sw_portal_private.record_scout_change();

-- Append-only quota reservations. No caller may choose the user or timestamp,
-- edit/delete reservations, or bypass the atomic rate check used by the Edge API.
CREATE TABLE IF NOT EXISTS public.sw_signalscout_search_requests (
 id uuid PRIMARY KEY DEFAULT uuid_generate_v4(),
 user_id uuid NOT NULL DEFAULT auth.uid() REFERENCES auth.users(id),
 created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS sw_scout_requests_user_time_idx ON public.sw_signalscout_search_requests(user_id,created_at DESC);
ALTER TABLE public.sw_signalscout_search_requests ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.sw_signalscout_search_requests FROM anon,authenticated;
GRANT SELECT ON public.sw_signalscout_search_requests TO authenticated;
GRANT INSERT (id) ON public.sw_signalscout_search_requests TO authenticated;
GRANT ALL ON public.sw_signalscout_search_requests TO service_role;
DROP POLICY IF EXISTS sw_scout_requests_read ON public.sw_signalscout_search_requests;
CREATE POLICY sw_scout_requests_read ON public.sw_signalscout_search_requests FOR SELECT TO authenticated USING (user_id=(SELECT auth.uid()) AND (SELECT public.sw_signalscout_can_access()));
DROP POLICY IF EXISTS sw_scout_requests_insert ON public.sw_signalscout_search_requests;
CREATE POLICY sw_scout_requests_insert ON public.sw_signalscout_search_requests FOR INSERT TO authenticated WITH CHECK (user_id=(SELECT auth.uid()) AND (SELECT public.sw_signalscout_can_access()));
CREATE OR REPLACE FUNCTION public.sw_signalscout_reserve_search() RETURNS void
LANGUAGE plpgsql SECURITY INVOKER SET search_path='' AS $$
BEGIN
 IF NOT coalesce(public.sw_signalscout_can_access(),false) THEN RAISE EXCEPTION 'Portal membership and MFA required' USING ERRCODE='42501'; END IF;
 PERFORM pg_advisory_xact_lock(hashtextextended(auth.uid()::text,0));
 IF EXISTS (SELECT 1 FROM public.sw_signalscout_search_requests WHERE user_id=auth.uid() AND created_at>now()-interval '10 seconds')
 OR (SELECT count(*) FROM public.sw_signalscout_search_requests WHERE user_id=auth.uid() AND created_at>now()-interval '1 hour')>=20 THEN RAISE EXCEPTION 'Search limit reached. Wait before trying again.' USING ERRCODE='P0001'; END IF;
 INSERT INTO public.sw_signalscout_search_requests(id) VALUES(gen_random_uuid());
END; $$;
REVOKE ALL ON FUNCTION public.sw_signalscout_reserve_search() FROM PUBLIC,anon;
GRANT EXECUTE ON FUNCTION public.sw_signalscout_reserve_search() TO authenticated;
