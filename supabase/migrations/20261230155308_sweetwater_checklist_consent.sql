-- Forward only. Existing PDF requests never enqueue messages. No cron or dispatch here.
CREATE TABLE IF NOT EXISTS public.sweetwater_checklist_followups (
  job_id uuid PRIMARY KEY DEFAULT uuid_generate_v4(),
  profile_id uuid NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  inquiry_id uuid NOT NULL REFERENCES public.sweetwater_inquiries(id) ON DELETE CASCADE,
  day smallint NOT NULL CHECK (day IN (2,5)),
  require_branch_consent boolean NOT NULL,
  due_at timestamptz,
  claim_id uuid,
  next_attempt_at timestamptz,
  attempts integer NOT NULL DEFAULT 0 CHECK (attempts BETWEEN 0 AND 8),
  sent_at timestamptz,
  message_id text,
  last_error text,
  UNIQUE (profile_id, day),
  CHECK ((sent_at IS NULL) = (message_id IS NULL))
);
CREATE INDEX IF NOT EXISTS sweetwater_checklist_due_idx
  ON public.sweetwater_checklist_followups(due_at, job_id)
  WHERE sent_at IS NULL AND due_at IS NOT NULL;
ALTER TABLE public.sweetwater_checklist_followups ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.sweetwater_checklist_followups FROM PUBLIC, anon, authenticated;
GRANT SELECT, INSERT, UPDATE ON public.sweetwater_checklist_followups TO service_role;
DROP POLICY IF EXISTS sweetwater_checklist_service ON public.sweetwater_checklist_followups;
CREATE POLICY sweetwater_checklist_service ON public.sweetwater_checklist_followups
  FOR ALL TO service_role USING (true) WITH CHECK (true);

-- A grant to receive just these two emails is recorded on its originating inquiry.
-- This guard is shared by enrollment and each attempt, including retries.
CREATE OR REPLACE FUNCTION public.sweetwater_checklist_allowed(
  p_profile_id uuid, p_email text, p_require_branch_consent boolean
)
RETURNS boolean LANGUAGE sql STABLE SECURITY INVOKER SET search_path = '' AS $$
  SELECT EXISTS (
    SELECT 1 FROM public.profiles p
    JOIN public.branches b ON b.slug='sweetwater-technology' AND b.is_active IS TRUE
    WHERE p.id=p_profile_id AND lower(btrim(p.email))=p_email
      AND p.status='active' AND p.marketing_pause IS FALSE
      AND jsonb_typeof(p.branch_consent)='object'
      AND p.branches @> '["sweetwater-technology"]'::jsonb
      AND NOT EXISTS (
        SELECT 1 FROM public.email_suppressions s
        WHERE s.email=p_email AND s.scope IN ('global','sweetwater-technology')
      )
      AND (
        (p.is_subscribed IS TRUE AND (
          (NOT p_require_branch_consent AND NOT (p.branch_consent ? b.slug)) OR
          p.branch_consent->b.slug @> '{"subscribed":true,"paused":false}'::jsonb
        ))
        OR (
          -- capture_sweetwater_inquiry seeds *new* PDF contacts with two false
          -- booleans and the transaction timestamp of their first inquiry.
          -- These aren't newsletter grants. Only recognize that precise default,
          -- never a structured opt-out, a cross-brand record or a suppression.
          NOT p_require_branch_consent
          AND p.is_subscribed IS FALSE AND p.branches='["sweetwater-technology"]'::jsonb
          AND p.branch_consent='{"sweetwater-technology":false}'::jsonb
          AND EXISTS (
            SELECT 1 FROM public.sweetwater_inquiries seed
            WHERE seed.profile_id=p.id AND seed.email=p_email AND seed.created_at=p.created_at
              AND seed.intent='website-contact' AND seed.source='website:/resources/2027-readiness-checklist'
              AND seed.is_test IS FALSE AND seed.consent @> '{"marketing":false}'::jsonb
              AND jsonb_typeof(seed.consent->'checklistUpdates')='boolean'
          )
        )
      )
  );
$$;

CREATE OR REPLACE FUNCTION public.sweetwater_checklist_enroll()
RETURNS trigger LANGUAGE plpgsql SECURITY INVOKER SET search_path = '' AS $$
BEGIN
  IF NEW.intent <> 'website-contact' OR NEW.source <> 'website:/resources/2027-readiness-checklist'
     OR NEW.is_test IS NOT FALSE OR NEW.contact_method <> 'email'
     OR NEW.email IS NULL OR NEW.profile_id IS NULL
     OR lower(btrim(NEW.request_payload #>> '{contact,email}')) IS DISTINCT FROM NEW.email
     OR NOT NEW.consent @> '{"version":"checklist-v2","marketing":false}'::jsonb
     OR jsonb_typeof(NEW.consent->'newsletter') IS DISTINCT FROM 'boolean'
     OR jsonb_typeof(NEW.consent->'checklistUpdates') IS DISTINCT FROM 'boolean'
     OR NEW.request_payload->'consent' IS DISTINCT FROM NEW.consent THEN
    RETURN NEW;
  END IF;

  IF TG_OP='UPDATE' THEN
    -- A successful lead notification also covers requests skipped by the PDF cap.
    -- Match the two oldest IDs in the alert worker's rolling 24-hour window.
    IF OLD.notification_status='sending' AND NEW.notification_status='sent'
       AND NEW.notified_at IS NOT NULL AND nullif(NEW.notification_message_id,'') IS NOT NULL
       AND NEW.id IN (
         SELECT i.id FROM public.sweetwater_inquiries i
         WHERE i.profile_id=NEW.profile_id AND i.intent=NEW.intent AND i.source=NEW.source
           AND i.is_test IS FALSE AND i.consent->>'checklistUpdates' IS NOT NULL
           AND i.created_at>NEW.created_at-interval '24 hours' AND i.created_at<=NEW.created_at
         ORDER BY i.created_at,i.id LIMIT 2
       ) THEN
      UPDATE public.sweetwater_checklist_followups SET
        due_at=NEW.notified_at + day * interval '24 hours'
      WHERE inquiry_id=NEW.id AND due_at IS NULL;
    END IF;
    RETURN NEW;
  END IF;

  IF NEW.notification_status <> 'pending' OR
     NOT (NEW.consent @> '{"newsletter":true}' OR NEW.consent @> '{"checklistUpdates":true}') THEN
    RETURN NEW;
  END IF;
  PERFORM 1 FROM public.profiles WHERE id=NEW.profile_id FOR UPDATE;
  IF NOT public.sweetwater_checklist_allowed(NEW.profile_id,NEW.email,false) THEN RETURN NEW; END IF;

  IF NEW.consent @> '{"newsletter":true}' THEN
    UPDATE public.profiles p SET is_subscribed=true,
      branch_consent=jsonb_set(p.branch_consent,'{sweetwater-technology}',
        '{"subscribed":true,"paused":false}'::jsonb)
    WHERE p.id=NEW.profile_id AND NOT (
      p.branch_consent @> '{"sweetwater-technology":{"subscribed":true,"paused":false}}'::jsonb
    );
  END IF;
  IF NEW.consent @> '{"checklistUpdates":true}' THEN
    -- An existing newsletter grant must still be present when the worker runs.
    -- Follow-up-only grants have never required broader newsletter membership.
    INSERT INTO public.sweetwater_checklist_followups AS f (profile_id,inquiry_id,day,require_branch_consent)
    SELECT p.id,NEW.id,stage.day,
      p.branch_consent @> '{"sweetwater-technology":{"subscribed":true,"paused":false}}'::jsonb
    FROM public.profiles p CROSS JOIN (VALUES (2),(5)) AS stage(day)
    WHERE p.id=NEW.profile_id
    -- A failed or rate-limited PDF never started a series. A later valid
    -- request can replace that candidate, never a scheduled or sent job.
    ON CONFLICT (profile_id,day) DO UPDATE SET inquiry_id=excluded.inquiry_id,
      require_branch_consent=excluded.require_branch_consent
    WHERE f.due_at IS NULL AND EXISTS (
      SELECT 1 FROM public.sweetwater_inquiries old_request
      WHERE old_request.id=f.inquiry_id AND old_request.notification_status IN ('sent','failed')
    );
  END IF;
  RETURN NEW;
END;
$$;
DROP TRIGGER IF EXISTS sweetwater_checklist_enrollment ON public.sweetwater_inquiries;
CREATE TRIGGER sweetwater_checklist_enrollment
  AFTER INSERT OR UPDATE OF notification_status ON public.sweetwater_inquiries
  FOR EACH ROW EXECUTE FUNCTION public.sweetwater_checklist_enroll();

CREATE OR REPLACE FUNCTION public.claim_sweetwater_checklist_followup()
RETURNS jsonb LANGUAGE plpgsql SECURITY INVOKER SET search_path = '' AS $$
DECLARE
  result jsonb;
BEGIN
  WITH due AS (
    SELECT f.job_id,i.email,split_part(btrim(i.name),' ',1) AS first_name
    FROM public.sweetwater_checklist_followups f
    JOIN public.sweetwater_inquiries i ON i.id=f.inquiry_id AND i.profile_id=f.profile_id
    WHERE f.sent_at IS NULL AND f.due_at<=now() AND f.due_at>now()-interval '22 hours'
      AND f.attempts<8 AND (f.next_attempt_at IS NULL OR f.next_attempt_at<=now())
      AND i.intent='website-contact' AND i.source='website:/resources/2027-readiness-checklist'
      AND i.is_test IS FALSE AND i.contact_method='email' AND i.notification_status='sent'
      AND i.notified_at IS NOT NULL AND nullif(i.notification_message_id,'') IS NOT NULL
      AND lower(btrim(i.request_payload #>> '{contact,email}'))=i.email
      AND jsonb_typeof(i.consent->'newsletter')='boolean'
      AND i.consent @> '{"version":"checklist-v2","marketing":false,"checklistUpdates":true}'::jsonb
      AND i.request_payload->'consent'=i.consent
      AND public.sweetwater_checklist_allowed(f.profile_id,i.email,f.require_branch_consent)
      AND (f.day=2 OR EXISTS (
        SELECT 1 FROM public.sweetwater_checklist_followups prerequisite
        WHERE prerequisite.inquiry_id=f.inquiry_id AND prerequisite.day=2
          AND prerequisite.sent_at IS NOT NULL
      ))
    ORDER BY f.due_at,f.job_id
    FOR UPDATE OF f SKIP LOCKED LIMIT 1
  )
  UPDATE public.sweetwater_checklist_followups f
    SET attempts=f.attempts+1,claim_id=gen_random_uuid(),next_attempt_at=now()+interval '2 minutes'
  FROM due WHERE f.job_id=due.job_id
  RETURNING jsonb_build_object('job_id',f.job_id,'claim_id',f.claim_id,'day',f.day,
    'email',due.email,'first_name',due.first_name,'opted_in',true,
    'consent_version','checklist-v2','due_at',f.due_at) INTO result;
  RETURN coalesce(result,'{}'::jsonb);
END;
$$;

CREATE OR REPLACE FUNCTION public.finish_sweetwater_checklist_followup(
  p_job_id uuid, p_claim_id uuid, p_message_id text, p_error text
) RETURNS jsonb LANGUAGE plpgsql SECURITY INVOKER SET search_path = '' AS $$
BEGIN
  IF (p_message_id IS NULL) = (nullif(btrim(p_error),'') IS NULL)
     OR (p_message_id IS NOT NULL AND p_message_id !~ '^[a-zA-Z0-9_-]{1,128}$') THEN
    RAISE EXCEPTION 'Provide either a valid provider receipt or an error';
  END IF;
  UPDATE public.sweetwater_checklist_followups f SET
    claim_id=NULL, message_id=p_message_id,
    sent_at=CASE WHEN p_message_id IS NOT NULL THEN now() END,
    next_attempt_at=CASE WHEN p_message_id IS NULL THEN now()+interval '5 minutes' END,
    last_error=CASE WHEN p_message_id IS NULL THEN left(p_error,250) END
  WHERE f.job_id=p_job_id AND f.claim_id=p_claim_id AND f.sent_at IS NULL
    AND f.next_attempt_at>now() AND f.due_at<=now()
    AND (f.day=2 OR EXISTS (
      SELECT 1 FROM public.sweetwater_checklist_followups prerequisite
      WHERE prerequisite.inquiry_id=f.inquiry_id AND prerequisite.day=2
        AND prerequisite.sent_at IS NOT NULL
    ));
  IF NOT FOUND THEN RAISE EXCEPTION 'Invalid or stale follow-up claim'; END IF;
  RETURN '{"ok":true}'::jsonb;
END;
$$;

REVOKE ALL ON FUNCTION public.sweetwater_checklist_allowed(uuid,text,boolean),
  public.sweetwater_checklist_enroll(), public.claim_sweetwater_checklist_followup(),
  public.finish_sweetwater_checklist_followup(uuid,uuid,text,text) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.sweetwater_checklist_allowed(uuid,text,boolean),
  public.sweetwater_checklist_enroll(), public.claim_sweetwater_checklist_followup(),
  public.finish_sweetwater_checklist_followup(uuid,uuid,text,text) TO service_role;
