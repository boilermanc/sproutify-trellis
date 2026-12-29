create table public.sw_ai_visibility_audits (
  id uuid primary key,
  email text unique check (email = lower(btrim(email)) and length(email) <= 254),
  domain text not null check (length(domain) between 4 and 253),
  business text not null check (length(business) between 2 and 100),
  category text not null check (length(category) between 3 and 100),
  status text not null default 'running' check (status in ('running', 'completed', 'failed')),
  report jsonb,
  created_at timestamptz not null default now(),
  check ((status = 'completed') = (report is not null)),
  check ((status = 'failed') = (email is null))
);

create index sw_ai_visibility_audits_created_at_idx on public.sw_ai_visibility_audits (created_at);
alter table public.sw_ai_visibility_audits enable row level security;
revoke all on public.sw_ai_visibility_audits from public, anon, authenticated, service_role;
grant select, insert, update on public.sw_ai_visibility_audits to service_role;

create function public.sw_claim_ai_visibility_audit(
  p_id uuid, p_email text, p_domain text, p_business text, p_category text
) returns text
language plpgsql
security invoker
set search_path = ''
as $$
declare
  utc_start timestamptz := date_trunc('day', now(), 'UTC');
begin
  -- Serialize reservations so parallel submissions also respect the daily cap.
  perform pg_advisory_xact_lock(61492, 1);

  -- The lease exceeds the Edge Function's provider deadline.
  update public.sw_ai_visibility_audits
  set status = 'failed', email = null
  where email = p_email and status = 'running' and created_at < now() - interval '5 minutes';

  if exists (select 1 from public.sw_ai_visibility_audits where email = p_email or id = p_id) then
    return 'duplicate';
  end if;

  if (select count(*) from public.sw_ai_visibility_audits where created_at >= utc_start) >= 25 then
    return 'capacity';
  end if;

  insert into public.sw_ai_visibility_audits (id, email, domain, business, category)
  values (p_id, p_email, p_domain, p_business, p_category);
  return 'claimed';
end;
$$;

revoke all on function public.sw_claim_ai_visibility_audit(uuid, text, text, text, text)
  from public, anon, authenticated;
grant execute on function public.sw_claim_ai_visibility_audit(uuid, text, text, text, text)
  to service_role;
