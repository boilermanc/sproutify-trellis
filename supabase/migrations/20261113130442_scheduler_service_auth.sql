-- Configure trellis_scheduler_service_role_key in Vault with the hosted workers'
-- existing hub service-role JWT; bind it to TRELLIS_SCHEDULER_SERVICE_ROLE_KEY
-- in the two guarded workers before enabling these ticks. Never embed it.
-- No jobs are invoked or rescheduled by this migration. Version matches the hub.
create schema if not exists private;

create or replace function private.post_scheduler_worker(p_worker text)
returns bigint
language plpgsql
security invoker
set search_path = ''
as $$
declare
  worker_key text;
begin
  if p_worker is null or p_worker not in ('campaign-sender', 'lead-sequence-worker', 'manus-poller') then
    raise exception 'Unsupported scheduler worker';
  end if;

  select decrypted_secret into worker_key
    from vault.decrypted_secrets
    where name = 'trellis_scheduler_service_role_key';
  if worker_key is null or btrim(worker_key) = '' then
    raise exception 'Scheduler service credential is not configured in Vault';
  end if;

  return net.http_post(
    url := 'https://horvjqqifgrzxesuxtfm.supabase.co/functions/v1/' || p_worker,
    headers := jsonb_build_object(
      'Content-Type', 'application/json',
      'apikey', worker_key,
      'Authorization', 'Bearer ' || worker_key
    ),
    body := '{}'::jsonb,
    timeout_milliseconds := 10000
  );
end;
$$;
revoke all on function private.post_scheduler_worker(text) from public, anon, authenticated, service_role;

create or replace function public.run_campaign_sender_tick()
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  update public.campaigns
     set send_status = 'queued', updated_at = now()
   where send_status = 'sending'
     and last_attempt_at < now() - interval '15 minutes';

  perform private.post_scheduler_worker('campaign-sender');
end;
$$;

create or replace function public.run_lead_sequence_worker_tick()
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  update public.lead_email_messages message
    set status = 'failed', last_error = 'Worker claim timed out', updated_at = now()
    where message.status = 'processing'
      and message.updated_at < now() - interval '15 minutes';

  update public.lead_email_sequence_enrollments enrollment
    set status = 'active', next_run_at = now(), updated_at = now()
    where enrollment.status = 'active'
      and exists (
        select 1 from public.lead_email_messages message
        where message.enrollment_id = enrollment.id
          and message.status = 'failed'
          and message.attempt_count < 3
      );

  perform private.post_scheduler_worker('lead-sequence-worker');
end;
$$;

create or replace function public.run_manus_poller_tick()
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  if exists (select 1 from public.lead_research where status in ('queued', 'running')) then
    perform private.post_scheduler_worker('manus-poller');
  end if;
end;
$$;

revoke all on function public.run_campaign_sender_tick() from public, anon, authenticated;
revoke all on function public.run_lead_sequence_worker_tick() from public, anon, authenticated;
revoke all on function public.run_manus_poller_tick() from public, anon, authenticated;
grant execute on function public.run_campaign_sender_tick() to service_role;
grant execute on function public.run_lead_sequence_worker_tick() to service_role;
grant execute on function public.run_manus_poller_tick() to service_role;
