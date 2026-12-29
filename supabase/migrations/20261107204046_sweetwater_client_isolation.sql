-- Client identities remain in Trellis, without inheriting its internal authenticated role.
DO $$ BEGIN
 IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname='sw_portal_client') THEN
 CREATE ROLE sw_portal_client NOLOGIN NOINHERIT;
 END IF;
END $$;
GRANT sw_portal_client TO authenticator;
GRANT USAGE ON SCHEMA public, auth TO sw_portal_client;
GRANT EXECUTE ON FUNCTION auth.uid() TO sw_portal_client;
CREATE TABLE public.sw_client_projects (
 id uuid PRIMARY KEY REFERENCES public.sw_portal_engagements(id) ON DELETE CASCADE,
 title text NOT NULL CHECK (length(title) BETWEEN 1 AND 500),
 stage text NOT NULL CHECK (length(stage) BETWEEN 1 AND 100),
 summary text NOT NULL DEFAULT '' CHECK(length(summary)<=20000),
 next_step text NOT NULL DEFAULT '' CHECK(length(next_step)<=2000),
 due_date date,
 published boolean NOT NULL DEFAULT false,
 updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE public.sw_client_accounts (
 user_id uuid PRIMARY KEY REFERENCES auth.users(id) ON DELETE CASCADE,
 email text UNIQUE NOT NULL,
 created_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE public.sw_client_project_access (
 project_id uuid NOT NULL REFERENCES public.sw_client_projects(id) ON DELETE CASCADE,
 user_id uuid NOT NULL REFERENCES public.sw_client_accounts(user_id) ON DELETE CASCADE,
 created_at timestamptz NOT NULL DEFAULT now(),
 PRIMARY KEY(project_id,user_id)
);
CREATE INDEX sw_client_project_access_user ON public.sw_client_project_access(user_id,project_id);
ALTER TABLE public.sw_client_projects ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.sw_client_accounts ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.sw_client_project_access ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.sw_client_projects,public.sw_client_accounts,public.sw_client_project_access FROM PUBLIC,anon,authenticated,sw_portal_client;
GRANT SELECT,INSERT,UPDATE,DELETE ON public.sw_client_projects,public.sw_client_project_access TO authenticated;
GRANT SELECT ON public.sw_client_accounts TO authenticated;
GRANT SELECT ON public.sw_client_projects,public.sw_client_project_access TO sw_portal_client;
GRANT ALL ON public.sw_client_projects,public.sw_client_accounts,public.sw_client_project_access TO service_role;
CREATE POLICY staff_projects ON public.sw_client_projects TO authenticated USING (public.sw_signalscout_can_access()) WITH CHECK(public.sw_signalscout_can_access());
CREATE POLICY staff_accounts ON public.sw_client_accounts FOR SELECT TO authenticated USING(public.sw_signalscout_can_access());
CREATE POLICY staff_assignments ON public.sw_client_project_access TO authenticated USING(public.sw_signalscout_can_access()) WITH CHECK(public.sw_signalscout_can_access());
CREATE POLICY client_assignments ON public.sw_client_project_access FOR SELECT TO sw_portal_client USING(user_id=(SELECT auth.uid()));
CREATE POLICY client_projects ON public.sw_client_projects FOR SELECT TO sw_portal_client USING(published AND EXISTS(SELECT 1 FROM public.sw_client_project_access a WHERE a.project_id=id AND a.user_id=(SELECT auth.uid())));
-- Do not grant this role authenticated membership, staff tables, storage, realtime, or admin RPCs.
COMMENT ON TABLE public.sw_client_projects IS 'Explicitly curated client-visible snapshots. Never copy internal discovery, costs, evidence, or scout data here.';
NOTIFY pgrst,'reload schema';
-- Client provisioning must not enroll a client in Trellis or marketing.
DO $migration$
DECLARE definition text;
BEGIN
 SELECT pg_get_functiondef('public.handle_new_user()'::regprocedure) INTO definition;
 IF position('sweetwater_client_isolation' in definition)=0 THEN
  definition := replace(definition, E'BEGIN\n', E'BEGIN\n  -- sweetwater_client_isolation: clients have no internal or marketing membership.\n  IF NEW.role = ''sw_portal_client'' THEN RETURN NEW; END IF;\n');
  EXECUTE definition;
 END IF;
END;
$migration$;
