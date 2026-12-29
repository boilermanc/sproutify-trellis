-- Keep historical records in the public quota. Only verified owner tests use the new path.
alter table public.sw_ai_visibility_audits
  add column is_owner_test boolean not null default false,
  add constraint sw_ai_visibility_audits_owner_email_check
    check (not is_owner_test or email is null or email = 'clint@sweetwater.technology');

create unique index sw_ai_visibility_audits_public_email_idx
  on public.sw_ai_visibility_audits (email) where not is_owner_test;
alter table public.sw_ai_visibility_audits
  drop constraint sw_ai_visibility_audits_email_key;

create function public.sw_claim_ai_visibility_audit(
  p_id uuid, p_email text, p_domain text, p_business text, p_category text, p_owner_test boolean
) returns text
language plpgsql
security invoker
set search_path = ''
as $$
declare
  utc_start timestamptz := date_trunc('day', now(), 'UTC');
begin
  if p_owner_test is null or
     (p_owner_test and p_email is distinct from 'clint@sweetwater.technology') then
    return 'forbidden';
  end if;

  perform pg_advisory_xact_lock(61492, 1);

  if exists (select 1 from public.sw_ai_visibility_audits where id = p_id) then
    return 'duplicate';
  end if;

  if not p_owner_test then
    update public.sw_ai_visibility_audits
    set status = 'failed', email = null
    where email = p_email and not is_owner_test
      and status = 'running' and created_at < now() - interval '5 minutes';

    if exists (select 1 from public.sw_ai_visibility_audits where email = p_email and not is_owner_test) then
      return 'duplicate';
    end if;

    if (select count(*) from public.sw_ai_visibility_audits where created_at >= utc_start and not is_owner_test) >= 25 then
      return 'capacity';
    end if;
  end if;

  insert into public.sw_ai_visibility_audits (id, email, domain, business, category, is_owner_test)
  values (p_id, p_email, p_domain, p_business, p_category, p_owner_test);
  return 'claimed';
end;
$$;

revoke all on function public.sw_claim_ai_visibility_audit(uuid, text, text, text, text, boolean)
  from public, anon, authenticated;
grant execute on function public.sw_claim_ai_visibility_audit(uuid, text, text, text, text, boolean)
  to service_role;

-- Keep the existing public endpoint compatible throughout the rollout.
create or replace function public.sw_claim_ai_visibility_audit(
  p_id uuid, p_email text, p_domain text, p_business text, p_category text
) returns text
language sql
security invoker
set search_path = ''
as $$
  select public.sw_claim_ai_visibility_audit(p_id, p_email, p_domain, p_business, p_category, false);
$$;
