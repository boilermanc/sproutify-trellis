-- Synthetic pre-migration Hub schema. Run only in the disposable test database.
CREATE ROLE anon;
CREATE ROLE authenticated;
CREATE ROLE service_role BYPASSRLS;
CREATE SCHEMA private;
CREATE SCHEMA auth;
GRANT USAGE ON SCHEMA auth TO anon, authenticated, service_role;
CREATE FUNCTION auth.jwt() RETURNS jsonb LANGUAGE sql STABLE AS
  $$ SELECT nullif(current_setting('request.jwt.claims', true), '')::jsonb $$;
CREATE FUNCTION auth.uid() RETURNS uuid LANGUAGE sql STABLE AS
  $$ SELECT (auth.jwt()->>'sub')::uuid $$;
CREATE FUNCTION auth.role() RETURNS text LANGUAGE sql STABLE AS
  $$ SELECT auth.jwt()->>'role' $$;

CREATE TABLE public.trellis_users (
  id uuid PRIMARY KEY, auth_user_id uuid UNIQUE, role text, status text
);
CREATE TABLE public.trellis_user_branches (
  trellis_user_id uuid, branch_id uuid, branch_role text,
  PRIMARY KEY (trellis_user_id, branch_id)
);
CREATE TABLE public.branches (id uuid PRIMARY KEY, slug text UNIQUE, is_active boolean);
CREATE TABLE public.leads (id uuid PRIMARY KEY, branch_id uuid NOT NULL, profile_id uuid);
CREATE TABLE public.sw_portal_members (user_id uuid PRIMARY KEY, active boolean, mfa_required boolean);
CREATE FUNCTION public.sw_signalscout_can_access() RETURNS boolean
LANGUAGE sql STABLE SECURITY INVOKER AS $$
  SELECT EXISTS (
    SELECT 1 FROM public.sw_portal_members
    WHERE user_id = (SELECT auth.uid()) AND active
      AND (NOT mfa_required OR (SELECT auth.jwt()->>'aal') = 'aal2')
  )
$$;

CREATE TABLE public.lead_research (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(), lead_id uuid, profile_id uuid, branch_id uuid,
  manus_task_id text, manus_task_url text, status text, model text, prompt text,
  result_md text, attachments jsonb DEFAULT '[]', raw jsonb, error text,
  credit_usage integer, created_at timestamptz DEFAULT now(), completed_at timestamptz
);
ALTER TABLE public.lead_research ENABLE ROW LEVEL SECURITY;
CREATE POLICY lead_research_read ON public.lead_research FOR SELECT TO anon, authenticated USING (true);
GRANT ALL ON public.lead_research TO anon, authenticated, service_role;
GRANT SELECT (prompt, result_md) ON public.lead_research TO anon;
GRANT UPDATE (raw) ON public.lead_research TO authenticated;
GRANT ALL ON public.leads, public.branches, public.trellis_users,
  public.trellis_user_branches, public.sw_portal_members TO service_role;
GRANT SELECT ON public.leads, public.branches, public.trellis_users,
  public.trellis_user_branches, public.sw_portal_members TO authenticated;
ALTER TABLE public.trellis_users ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.trellis_user_branches ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.sw_portal_members ENABLE ROW LEVEL SECURITY;
CREATE POLICY own_staff ON public.trellis_users FOR SELECT TO authenticated
  USING (auth_user_id = (SELECT auth.uid()));
CREATE POLICY own_assignments ON public.trellis_user_branches FOR SELECT TO authenticated
  USING (trellis_user_id IN (SELECT id FROM public.trellis_users WHERE auth_user_id = (SELECT auth.uid())));
CREATE POLICY own_portal ON public.sw_portal_members FOR SELECT TO authenticated
  USING (user_id = (SELECT auth.uid()));
