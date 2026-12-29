-- Private orchestration only. Calendar remains the source of guest details.
create table if not exists public.sweetwater_booking_management (
  id uuid primary key,
  token uuid not null default gen_random_uuid(),
  event_id text not null unique,
  slot_start timestamptz not null,
  claim_request_id uuid not null,
  status text not null default 'active' check (status in ('active','cancelled')),
  pending_operation uuid,
  created_at timestamptz not null default now()
);
create table if not exists public.sweetwater_booking_operations (
  id uuid primary key,
  booking_id uuid not null references public.sweetwater_booking_management(id),
  action text not null check (action in ('cancel','reschedule')),
  old_start timestamptz not null,
  old_claim_request_id uuid not null,
  target_start timestamptz,
  state text not null default 'pending' check (state in ('pending','complete','aborted')),
  created_at timestamptz not null default now(),
  check ((action='cancel' and target_start is null) or (action='reschedule' and target_start is not null))
);
create index if not exists sweetwater_booking_operations_booking_idx on public.sweetwater_booking_operations(booking_id);
alter table public.sweetwater_booking_management enable row level security;
alter table public.sweetwater_booking_operations enable row level security;
revoke all on public.sweetwater_booking_management, public.sweetwater_booking_operations from public, anon, authenticated, service_role;

create or replace function public.sweetwater_manage_booking(
  p_action text, p_booking_id uuid, p_token uuid default null,
  p_operation_id uuid default null, p_start timestamptz default null,
  p_target timestamptz default null, p_verified_status text default null
) returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  b public.sweetwater_booking_management%rowtype;
  o public.sweetwater_booking_operations%rowtype;
  event_key text;
begin
  if (select auth.jwt()->>'role') is distinct from 'service_role' then
    raise exception 'Service role required' using errcode='42501';
  end if;
  if p_action='register' then
    event_key := '5a' || replace(p_booking_id::text,'-','');
    if not exists(select 1 from public.sweetwater_booking_claims where request_id=p_booking_id and slot_start=p_start) then
      return jsonb_build_object('ok',false,'reason','missing_claim');
    end if;
    insert into public.sweetwater_booking_management(id,event_id,slot_start,claim_request_id)
      values(p_booking_id,event_key,p_start,p_booking_id) on conflict(id) do nothing;
    select * into b from public.sweetwater_booking_management where id=p_booking_id;
    return jsonb_build_object('ok',true,'bookingId',b.id,'token',b.token,'eventId',b.event_id);
  end if;
  select * into b from public.sweetwater_booking_management where id=p_booking_id and token=p_token for update;
  if not found then return jsonb_build_object('ok',false,'reason','invalid_link'); end if;
  if p_action='lookup' then
    return jsonb_build_object('ok',true,'bookingId',b.id,'eventId',b.event_id,'start',b.slot_start,'status',b.status,'pendingOperation',b.pending_operation);
  end if;
  if p_operation_id is null then return jsonb_build_object('ok',false,'reason','invalid_request'); end if;
  select * into o from public.sweetwater_booking_operations where id=p_operation_id;
  if found and (o.booking_id<>b.id or (p_action in ('cancel','reschedule') and (o.action<>p_action or o.target_start is distinct from p_target or o.old_start is distinct from p_start))) then
    return jsonb_build_object('ok',false,'reason','request_mismatch');
  end if;
  if p_action in ('cancel','reschedule') then
    if o.id is not null then
      return jsonb_build_object('ok',true,'eventId',b.event_id,'operation',to_jsonb(o),'status',b.status,'start',b.slot_start);
    end if;
    if b.status<>'active' or b.slot_start<=now() then return jsonb_build_object('ok',false,'reason','not_active'); end if;
    if b.pending_operation is not null then return jsonb_build_object('ok',false,'reason','change_in_progress'); end if;
    if p_start is distinct from b.slot_start then return jsonb_build_object('ok',false,'reason','stale_booking'); end if;
    if p_action='reschedule' then
      -- n8n also checks calendar conflicts; this enforces the approved schedule independently.
      if p_target is null or p_target=p_start or p_target<now()+interval '24 hours' or p_target>now()+interval '30 days'
        or extract(isodow from p_target at time zone 'America/New_York') not in (2,4)
        or (p_target at time zone 'America/New_York')::time not in ('10:00','10:30','11:00','11:30') then
        return jsonb_build_object('ok',false,'reason','invalid_time');
      end if;
      begin
        insert into public.sweetwater_booking_claims(slot_start,request_id) values(p_target,p_operation_id);
      exception when unique_violation then
        return jsonb_build_object('ok',false,'reason','slot_taken');
      end;
    elsif p_target is not null then return jsonb_build_object('ok',false,'reason','invalid_request');
    end if;
    insert into public.sweetwater_booking_operations(id,booking_id,action,old_start,old_claim_request_id,target_start)
      values(p_operation_id,b.id,p_action,b.slot_start,b.claim_request_id,p_target) returning * into o;
    update public.sweetwater_booking_management set pending_operation=p_operation_id where id=b.id;
    return jsonb_build_object('ok',true,'eventId',b.event_id,'operation',to_jsonb(o),'status',b.status,'start',b.slot_start);
  end if;
  if o.id is null or b.pending_operation is distinct from o.id or o.state<>'pending' then
    return jsonb_build_object('ok',false,'reason','no_pending_operation');
  end if;
  if p_action='finish' then
    if (o.action='cancel' and p_verified_status<>'cancelled') or
      (o.action='reschedule' and (p_verified_status<>'confirmed' or p_start is distinct from o.target_start)) or p_verified_status is null then
      return jsonb_build_object('ok',false,'reason','verification_required');
    end if;
    delete from public.sweetwater_booking_claims where request_id=o.old_claim_request_id and slot_start=o.old_start;
    update public.sweetwater_booking_management set
      status=case when o.action='cancel' then 'cancelled' else 'active' end,
      slot_start=coalesce(o.target_start,slot_start),
      claim_request_id=case when o.action='reschedule' then o.id else claim_request_id end,
      pending_operation=null where id=b.id returning * into b;
    update public.sweetwater_booking_operations set state='complete' where id=o.id;
    return jsonb_build_object('ok',true,'status',b.status,'start',b.slot_start,'operationId',o.id);
  elsif p_action='abort' then
    -- Only after n8n readback proves the original event is unchanged.
    if p_verified_status is distinct from 'confirmed' or p_start is distinct from o.old_start then
      return jsonb_build_object('ok',false,'reason','verification_required');
    end if;
    delete from public.sweetwater_booking_claims where request_id=o.id and slot_start=o.target_start;
    update public.sweetwater_booking_operations set state='aborted' where id=o.id;
    update public.sweetwater_booking_management set pending_operation=null where id=b.id;
    return jsonb_build_object('ok',true,'status','unchanged','start',b.slot_start,'operationId',o.id);
  end if;
  return jsonb_build_object('ok',false,'reason','invalid_action');
end;
$$;
revoke all on function public.sweetwater_manage_booking(text,uuid,uuid,uuid,timestamptz,timestamptz,text) from public, anon, authenticated;
grant execute on function public.sweetwater_manage_booking(text,uuid,uuid,uuid,timestamptz,timestamptz,text) to service_role;
comment on function public.sweetwater_manage_booking(text,uuid,uuid,uuid,timestamptz,timestamptz,text) is
  'Service-only booking management. Begin holds old/new slots; finish requires Google readback. Pending changes never expire automatically.';
