create table public.onestep_profiles (
 id uuid primary key references auth.users(id), email text not null,
 role text not null check(role in ('employee','freelancer','owner','manager')),
 company_size text not null check(company_size in ('solo','2-10','11-50','50+')),
 time_sink text not null check(time_sink in ('billing','email','scheduling','paperwork','other')),
 wants_contact text not null check(wants_contact in ('yes','later','no')),
 marketing_opt_in boolean not null default false, marketing_opt_in_at timestamptz,
 source text check(length(source)<=200),
 is_hot_lead boolean generated always as (role in ('owner','manager') and company_size in ('2-10','11-50') and wants_contact='yes') stored,
 created_at timestamptz not null default now()
);
create table public.onestep_workbooks (
 id uuid primary key default gen_random_uuid(),user_id uuid not null unique references public.onestep_profiles(id) on delete cascade,
 current_day smallint not null default 2 check(current_day between 2 and 6),revision integer not null default 0,
 monday jsonb not null,tuesday jsonb not null default '{"items":[]}',
 process_title text not null default '' check(length(process_title)<=140),
 steps jsonb not null default '[]',friday jsonb not null default '{}',
 updated_at timestamptz not null default now()
);
alter table public.onestep_profiles enable row level security;
alter table public.onestep_workbooks enable row level security;
revoke all on public.onestep_profiles,public.onestep_workbooks from public,anon,authenticated;
grant select on public.onestep_profiles,public.onestep_workbooks to authenticated;
create policy onestep_profile_owner on public.onestep_profiles for select to authenticated using(id=(select auth.uid()));
create policy onestep_workbook_owner on public.onestep_workbooks for select to authenticated using(user_id=(select auth.uid()));

create function public.onestep_complete_registration(p_profile jsonb,p_monday jsonb,p_source text)
returns public.onestep_workbooks language plpgsql security definer set search_path='' as $$
declare uid uuid:=auth.uid(); mail text; result public.onestep_workbooks; place jsonb; overlap jsonb;
begin
 if uid is null then raise exception 'Sign in first'; end if;
 select lower(email) into mail from auth.users where id=uid and email_confirmed_at is not null;
 if mail is null or lower(p_profile->>'email') is distinct from mail then raise exception 'Verified email does not match'; end if;
 perform pg_advisory_xact_lock(hashtextextended(uid::text,0));
 select * into result from public.onestep_workbooks where user_id=uid;
 if found then return result; end if;
 if jsonb_typeof(p_monday->'places') is distinct from 'array' or jsonb_typeof(p_monday->'overlaps') is distinct from 'array' then raise exception 'Invalid Monday'; end if;
 if jsonb_array_length(p_monday->'places') not between 3 and 40 then raise exception 'Monday needs 3–40 places'; end if;
 for place in select value from jsonb_array_elements(p_monday->'places') loop
  if coalesce(length(trim(place->>'name')),0) not between 1 and 140 or coalesce(place->>'id','')='' or coalesce(place->>'category','') not in ('inbox','files','login','notes','other') then raise exception 'Invalid place'; end if;
 end loop;
 if (select count(distinct value->>'id') from jsonb_array_elements(p_monday->'places'))<>jsonb_array_length(p_monday->'places') then raise exception 'Duplicate place'; end if;
 if jsonb_array_length(p_monday->'overlaps')>780 then raise exception 'Too many overlaps'; end if;
 for overlap in select value from jsonb_array_elements(p_monday->'overlaps') loop
  if coalesce(overlap->>'a','')=coalesce(overlap->>'b','') or coalesce(overlap->>'winner','') not in (overlap->>'a',overlap->>'b')
   or not exists(select 1 from jsonb_array_elements(p_monday->'places') where value->>'id'=overlap->>'a')
   or not exists(select 1 from jsonb_array_elements(p_monday->'places') where value->>'id'=overlap->>'b') then raise exception 'Invalid overlap'; end if;
 end loop;
 insert into public.onestep_profiles(id,email,role,company_size,time_sink,wants_contact,marketing_opt_in,marketing_opt_in_at,source)
 values(uid,mail,p_profile->>'role',p_profile->>'company_size',p_profile->>'time_sink',p_profile->>'wants_contact',coalesce((p_profile->>'marketing_opt_in')::boolean,false),case when (p_profile->>'marketing_opt_in')::boolean then now() end,p_source);
 insert into public.onestep_workbooks(user_id,monday) values(uid,p_monday) returning * into result;
 return result;
end $$;
revoke all on function public.onestep_complete_registration(jsonb,jsonb,text) from public,anon;
grant execute on function public.onestep_complete_registration(jsonb,jsonb,text) to authenticated;

create function public.onestep_save_day(p_day integer,p_revision integer,p_payload jsonb,p_complete boolean)
returns public.onestep_workbooks language plpgsql security definer set search_path='' as $$
declare result public.onestep_workbooks; items jsonb; item jsonb; steps_value jsonb; f jsonb; n integer;
begin
 if auth.uid() is null then raise exception 'Sign in first'; end if;
 select * into result from public.onestep_workbooks where user_id=auth.uid() for update;
 if not found then raise exception 'Complete registration first'; end if;
 if p_day is null or p_day not between 2 and 5 or p_day>result.current_day then raise exception 'Finish the previous day first'; end if;
 if p_revision is distinct from result.revision then raise exception 'Another device saved changes. Reload before editing.'; end if;
 if p_complete is null then raise exception 'Completion flag required'; end if;
 if p_day=2 then
  items:=p_payload->'tuesday'->'items';
  if jsonb_typeof(items) is distinct from 'array' then raise exception 'Invalid activities'; end if;
  if jsonb_array_length(items)>20 or (p_complete and jsonb_array_length(items)<10) then raise exception 'Finish with 10–20 activities'; end if;
  for item in select value from jsonb_array_elements(items) loop
   if jsonb_typeof(item->'text') is distinct from 'string' or length(item->>'text')>140 or (p_complete and length(trim(item->>'text'))=0) or jsonb_typeof(item->'repeated') is distinct from 'boolean' then raise exception 'Invalid activity'; end if;
  end loop;
  result.tuesday:=jsonb_build_object('items',items);
 elsif p_day in (3,4) then
  steps_value:=p_payload->'steps';
  if jsonb_typeof(steps_value) is distinct from 'array' then raise exception 'Invalid steps'; end if;
  if jsonb_array_length(steps_value)>40 or (p_complete and jsonb_array_length(steps_value)<5) then raise exception 'Finish with 5–40 steps'; end if;
  if p_day=4 and (steps_value - 0) is null then raise exception 'Invalid triage'; end if;
  if p_day=4 and jsonb_array_length(steps_value)<>jsonb_array_length(result.steps) then raise exception 'Map steps on Wednesday'; end if;
  n:=0;
  for item in select value from jsonb_array_elements(steps_value) loop
   if jsonb_typeof(item->'label') is distinct from 'string' or length(item->>'label')>140 or (p_complete and length(trim(item->>'label'))=0)
    or coalesce(item->>'kind','') not in ('click','tab','wait','type','other') or jsonb_typeof(item->'minutes') is distinct from 'number' then raise exception 'Invalid step'; end if;
   if (item->>'minutes')::numeric not between 0 and 480 then raise exception 'Invalid minutes'; end if;
   if p_day=3 then
    if coalesce((item->>'cant_delete')::boolean,false) or coalesce((item->>'cant_code')::boolean,false) or item->>'decision' is not null then raise exception 'Triage begins on Thursday'; end if;
   else
    if (item - array['cant_delete','cant_code','decision']) is distinct from ((result.steps->n) - array['cant_delete','cant_code','decision']) then raise exception 'Map changes belong on Wednesday'; end if;
    if jsonb_typeof(item->'cant_delete') is distinct from 'boolean' or jsonb_typeof(item->'cant_code') is distinct from 'boolean' then raise exception 'Invalid triage flags'; end if;
    if (item->>'cant_code')::boolean and not (item->>'cant_delete')::boolean then raise exception 'Delete decision comes first'; end if;
    if item->>'decision' is not null and item->>'decision' not in ('delete','code','ai','keep') then raise exception 'Invalid decision'; end if;
    if item->>'decision'='code' and (not (item->>'cant_delete')::boolean or (item->>'cant_code')::boolean) then raise exception 'Invalid code decision'; end if;
    if item->>'decision' in ('ai','keep') and not ((item->>'cant_delete')::boolean and (item->>'cant_code')::boolean) then raise exception 'Delete and code come first'; end if;
    if item->>'decision'='delete' and ((item->>'cant_delete')::boolean or (item->>'cant_code')::boolean) then raise exception 'Invalid delete decision'; end if;
    if p_complete and item->>'decision' is null then raise exception 'Sort every step'; end if;
   end if;
   n:=n+1;
  end loop;
  if p_day=3 then
   if jsonb_typeof(p_payload->'process_title') is distinct from 'string' or length(p_payload->>'process_title')>140 or (p_complete and length(trim(p_payload->>'process_title'))=0) then raise exception 'Choose a process title'; end if;
   result.process_title:=p_payload->>'process_title';
  end if;
  result.steps:=steps_value;
 else
  f:=p_payload->'friday';
  if jsonb_typeof(f->'rows') is distinct from 'array' or jsonb_array_length(f->'rows')>40 then raise exception 'Invalid business steps'; end if;
  for item in select value from jsonb_array_elements(f->'rows') loop
   if jsonb_typeof(item->'label') is distinct from 'string' or length(item->>'label')>140 or (p_complete and length(trim(item->>'label'))=0) or jsonb_typeof(item->'workMin') is distinct from 'number' or jsonb_typeof(item->'waitMin') is distinct from 'number' then raise exception 'Invalid business step'; end if;
   if (item->>'workMin')::numeric not between 0 and 480 or (item->>'waitMin')::numeric not between 0 and 480 then raise exception 'Invalid business minutes'; end if;
  end loop;
  if p_complete and (coalesce(f->>'businessType','') not in ('Dental or medical office','Law or accounting firm','Contractor or trade','Retail shop','Restaurant','Other') or jsonb_array_length(f->'rows')<1 or coalesce((f->>'pickedRow')::integer,-1) not between 0 and jsonb_array_length(f->'rows')-1 or coalesce(length(trim(f->>'smallestFix')),0) not between 1 and 500) then raise exception 'Choose a business, step and smallest fix'; end if;
  result.friday:=f;
 end if;
 result.current_day:=case when p_complete then p_day+1 else p_day end;
 update public.onestep_workbooks set current_day=result.current_day,revision=revision+1,tuesday=result.tuesday,process_title=result.process_title,steps=result.steps,friday=result.friday,updated_at=now() where id=result.id returning * into result;
 return result;
end $$;
revoke all on function public.onestep_save_day(integer,integer,jsonb,boolean) from public,anon;
grant execute on function public.onestep_save_day(integer,integer,jsonb,boolean) to authenticated;
