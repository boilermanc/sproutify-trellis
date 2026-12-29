-- Internal orchestration only: no names, email addresses, or appointment topics.
-- An insert is the sole permission to create a Google event. Never upsert claims.
-- Claims deliberately do not expire: uncertain Google writes require reconciliation.
create table if not exists public.sweetwater_booking_claims (
  id uuid primary key default gen_random_uuid(),
  slot_start timestamptz not null unique,
  request_id uuid not null unique,
  created_at timestamptz not null default now(),
  constraint sweetwater_booking_claim_grid check (
    extract(second from slot_start) = 0
    and extract(minute from slot_start) in (0, 30)
  )
);
alter table public.sweetwater_booking_claims enable row level security;
revoke all on public.sweetwater_booking_claims from public, anon, authenticated;
grant select, insert on public.sweetwater_booking_claims to service_role;
revoke update, delete, truncate, references, trigger on public.sweetwater_booking_claims from service_role;
comment on table public.sweetwater_booking_claims is
  'Sweetwater booking serialization. Only a successful new INSERT may create a calendar event. Reconcile uncertain events before manually releasing a claim.';
