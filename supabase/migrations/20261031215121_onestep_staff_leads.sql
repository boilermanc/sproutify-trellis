create function public.onestep_staff_leads()
returns table(user_id uuid,email text,role text,company_size text,time_sink text,wants_contact text,marketing_opt_in boolean,marketing_opt_in_at timestamptz,source text,brand text,lead_source text,current_day smallint,is_hot_lead boolean)
language plpgsql security definer set search_path='' as $$
begin
 if not public.is_trellis_admin() then raise exception 'Active Trellis administrator required' using errcode='42501'; end if;
 return query select p.id,p.email,p.role,p.company_size,p.time_sink,p.wants_contact,p.marketing_opt_in,p.marketing_opt_in_at,p.source,'sweetwater-technology'::text,'onestep'::text,w.current_day,p.is_hot_lead from public.onestep_profiles p join public.onestep_workbooks w on w.user_id=p.id;
end $$;
revoke all on function public.onestep_staff_leads() from public,anon;
grant execute on function public.onestep_staff_leads() to authenticated;
