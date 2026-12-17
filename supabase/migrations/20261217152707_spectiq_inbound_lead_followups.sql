create table public.spectiq_inbound_lead_followups (
  signup_id uuid primary key,
  stage text not null check (stage in ('new', 'contacted', 'demo_booked', 'closed')),
  updated_at timestamptz not null default now()
);

alter table public.spectiq_inbound_lead_followups enable row level security;
revoke all on public.spectiq_inbound_lead_followups from anon, authenticated;
grant select, insert, update on public.spectiq_inbound_lead_followups to authenticated;

create policy "SpectIQ founder manages inbound follow-up"
  on public.spectiq_inbound_lead_followups for all to authenticated
  using ((select private.is_spectiq_prospecting_founder()))
  with check ((select private.is_spectiq_prospecting_founder()));
