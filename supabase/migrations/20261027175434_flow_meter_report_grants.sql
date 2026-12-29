-- Remove Supabase default service-role write privileges from aggregate reports.
REVOKE ALL ON public.sw_flow_daily, public.sw_flow_monthly FROM service_role;
GRANT SELECT ON public.sw_flow_daily, public.sw_flow_monthly TO service_role;
