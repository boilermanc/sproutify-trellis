alter table public.onestep_workbooks add column share_slug text unique, add column share_public boolean not null default false;
create function public.onestep_set_sharing(p_enabled boolean) returns public.onestep_workbooks language plpgsql security definer set search_path='' as $$
declare w public.onestep_workbooks;
begin
 if auth.uid() is null or p_enabled is null then raise exception 'Sign in first'; end if;
 select * into w from public.onestep_workbooks where user_id=auth.uid() for update;
 if not found or (p_enabled and w.current_day<>6) then raise exception 'Finish your workbook first'; end if;
 update public.onestep_workbooks set share_public=p_enabled,share_slug=case when p_enabled then coalesce(share_slug,replace(gen_random_uuid()::text,'-','')) else null end where id=w.id returning * into w;
 return w;
end $$;
create function public.onestep_get_public_result(p_slug text) returns jsonb language sql stable security definer set search_path='' as $$
 select jsonb_build_object('process_title',w.process_title,'total',jsonb_array_length(w.steps),'minutesTotal',coalesce((select sum((s->>'minutes')::numeric) from jsonb_array_elements(w.steps)s),0),'minutesSaved',coalesce((select sum((s->>'minutes')::numeric) from jsonb_array_elements(w.steps)s where s->>'decision' in ('delete','code','ai')),0),'byDecision',jsonb_build_object('delete',(select count(*) from jsonb_array_elements(w.steps)s where s->>'decision'='delete'),'code',(select count(*) from jsonb_array_elements(w.steps)s where s->>'decision'='code'),'ai',(select count(*) from jsonb_array_elements(w.steps)s where s->>'decision'='ai'),'keep',(select count(*) from jsonb_array_elements(w.steps)s where s->>'decision'='keep'))) from public.onestep_workbooks w where w.share_slug=p_slug and w.share_public and w.current_day=6;
$$;
create function public.onestep_delete_data(p_confirmation text) returns void language plpgsql security definer set search_path='' as $$
begin
 if auth.uid() is null or p_confirmation is distinct from 'DELETE' then raise exception 'Sign in and type DELETE to confirm'; end if;
 perform pg_advisory_xact_lock(hashtextextended(auth.uid()::text,0));
 -- Workbook cascades; staff lead association is a live join and disappears too.
 -- Never delete auth.users, Trellis profiles, staff, or unrelated consent.
 delete from public.onestep_profiles where id=auth.uid();
end $$;
create function public.onestep_set_marketing(p_enabled boolean) returns void language plpgsql security definer set search_path='' as $$
begin
 if auth.uid() is null or p_enabled is null then raise exception 'Sign in first'; end if;
 update public.onestep_profiles set marketing_opt_in=p_enabled,marketing_opt_in_at=case when p_enabled then coalesce(marketing_opt_in_at,now()) else null end where id=auth.uid();
 if not found then raise exception 'OneStep profile not found'; end if;
end $$;
revoke all on function public.onestep_set_sharing(boolean),public.onestep_delete_data(text),public.onestep_set_marketing(boolean),public.onestep_get_public_result(text) from public,anon,authenticated;
grant execute on function public.onestep_set_sharing(boolean),public.onestep_delete_data(text),public.onestep_set_marketing(boolean) to authenticated;
grant execute on function public.onestep_get_public_result(text) to anon,authenticated;
