BEGIN;
SET LOCAL search_path = pg_catalog, pg_temp;

ALTER TABLE public."ProviderInterview"
  ADD COLUMN "revision" integer NOT NULL DEFAULT 1,
  ADD CONSTRAINT "ProviderInterview_revision_check" CHECK ("revision" > 0),
  ADD CONSTRAINT "ProviderInterview_adminInterviewerId_fkey"
    FOREIGN KEY ("adminInterviewerId") REFERENCES public."AdminStaff"("userId") ON DELETE RESTRICT ON UPDATE CASCADE,
  ADD CONSTRAINT "ProviderInterview_providerInterviewerId_fkey"
    FOREIGN KEY ("providerInterviewerId") REFERENCES public."ProviderProfile"("userId") ON DELETE RESTRICT ON UPDATE CASCADE;

CREATE INDEX "ProviderInterview_adminInterviewerId_idx" ON public."ProviderInterview" ("adminInterviewerId");
CREATE INDEX "ProviderInterview_providerInterviewerId_idx" ON public."ProviderInterview" ("providerInterviewerId");

CREATE OR REPLACE FUNCTION public.fixly_admin_provider_interview(
  provider_id text, staff_id text, operation text, input jsonb
) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp SET TimeZone = 'UTC' AS $$
DECLARE
  required_permission text;
  staff_email text;
  interview public."ProviderInterview"%ROWTYPE;
  previous_snapshot jsonb;
  current_snapshot jsonb;
  eligible boolean;
  event public."ProviderInterviewAuditAction";
  event_time timestamp(3);
  appointment timestamp(3);
  meeting text := input->>'meetingUrl';
  interviewer_admin text := input->>'adminInterviewerId';
  interviewer_peer text := input->>'providerInterviewerId';
  rationale text := input->>'reason';
  review_notes text := input->>'notes';
  outcome text := input->>'status';
  history jsonb;
  fields text[];
  page_number integer;
  expected_revision integer;
  eligible_peer_id text;
  lock_id text;
BEGIN
  required_permission := CASE operation
    WHEN 'details' THEN 'providers:interviews:read'
    WHEN 'lookup' THEN 'providers:interviews:schedule'
    WHEN 'schedule' THEN 'providers:interviews:schedule'
    WHEN 'reschedule' THEN 'providers:interviews:schedule'
    WHEN 'result' THEN 'providers:interviews:review'
    WHEN 'history' THEN 'providers:interviews:audit:read'
  END;

  SELECT s."email" INTO staff_email
  FROM public."AdminStaff" s JOIN public."User" u ON u."id" = s."userId"
  WHERE s."userId" = staff_id AND s."enabled" AND u."role" = 'ADMIN' AND u."isVerified"
    AND required_permission IS NOT NULL AND s."permissions" @> ARRAY['admin:access', required_permission]
  FOR SHARE OF s, u;
  IF NOT FOUND THEN RETURN jsonb_build_object('error', 'FORBIDDEN'); END IF;

  -- Lock the peer's role before locking profiles, matching provider profile edits.
  IF operation IN ('schedule', 'reschedule') AND interviewer_peer <> provider_id THEN
    SELECT "id" INTO eligible_peer_id FROM public."User"
    WHERE "id" = interviewer_peer AND "role" = 'PROVIDER' FOR SHARE;
  END IF;

  -- Order candidate and peer profile locks by ID, including when their roles are reversed.
  -- Candidate writes share the Feature 2 lock. Peer verification changes conflict with SHARE.
  IF operation IN ('schedule', 'reschedule', 'result') THEN
    FOR lock_id IN
      SELECT DISTINCT id FROM unnest(ARRAY[provider_id,
        eligible_peer_id]) AS ids(id)
      WHERE id IS NOT NULL ORDER BY id
    LOOP
      IF lock_id = provider_id THEN
        PERFORM 1 FROM public."ProviderProfile" WHERE "userId" = lock_id FOR NO KEY UPDATE;
      ELSE
        SELECT "userId" INTO eligible_peer_id FROM public."ProviderProfile"
        WHERE "userId" = lock_id AND "isVerified" FOR SHARE;
      END IF;
    END LOOP;
  END IF;
  IF NOT EXISTS (
    SELECT FROM public."ProviderProfile" p JOIN public."User" u ON u."id" = p."userId"
    WHERE p."userId" = provider_id AND u."role" = 'PROVIDER'
  ) THEN RETURN jsonb_build_object('error', 'PROVIDER_NOT_FOUND'); END IF;

  IF operation = 'lookup' THEN
    RETURN jsonb_build_object(
      'admins', (SELECT COALESCE(jsonb_agg(to_jsonb(s) ORDER BY s."fullName", s."id"), '[]') FROM public.fixly_admin_interview_staff s),
      'providers', (SELECT COALESCE(jsonb_agg(to_jsonb(p) - 'candidateId' ORDER BY p."fullName", p."id"), '[]')
                    FROM public.fixly_admin_interview_peers p WHERE p."candidateId" = provider_id));
  END IF;

  IF operation = 'history' THEN
    IF COALESCE(input->>'page', '') !~ '^[1-9][0-9]{0,3}$' THEN
      RETURN jsonb_build_object('error', 'INVALID_INPUT');
    END IF;
    page_number := (input->>'page')::integer;
    IF page_number > 1000 THEN RETURN jsonb_build_object('error', 'INVALID_INPUT'); END IF;
    SELECT COALESCE(jsonb_agg(to_jsonb(h) - 'providerId' ORDER BY h."createdAt" DESC, h."id" DESC), '[]')
    INTO history FROM (
      SELECT * FROM public.fixly_admin_interview_history WHERE "providerId" = provider_id
      ORDER BY "createdAt" DESC, "id" DESC LIMIT 21 OFFSET (page_number - 1) * 20
    ) h;
    RETURN jsonb_build_object('history', history);
  END IF;

  IF operation IN ('schedule', 'reschedule', 'result') THEN
    SELECT * INTO interview FROM public."ProviderInterview" WHERE "providerId" = provider_id FOR UPDATE;
  ELSE
    SELECT * INTO interview FROM public."ProviderInterview" WHERE "providerId" = provider_id;
  END IF;
  IF FOUND THEN
    previous_snapshot := to_jsonb(interview) || jsonb_build_object(
      'scheduledAt', interview."scheduledAt" AT TIME ZONE 'UTC',
      'reviewedAt', interview."reviewedAt" AT TIME ZONE 'UTC',
      'createdAt', interview."createdAt" AT TIME ZONE 'UTC',
      'updatedAt', interview."updatedAt" AT TIME ZONE 'UTC');
  END IF;

  IF operation IN ('details', 'schedule', 'reschedule') THEN
    SELECT count(*) = 3 INTO eligible FROM public."ProviderDocument"
    WHERE "providerId" = provider_id AND "status" = 'APPROVED'
      AND "documentType" IN ('CNIC_FRONT', 'CNIC_BACK', 'POLICE_VERIFICATION_CERTIFICATE');
    eligible := eligible AND NOT EXISTS (
      SELECT FROM public."ProviderVerificationState" WHERE "providerId" = provider_id AND "documentUploadsBlocked"
    );
  END IF;

  IF operation = 'details' THEN
    RETURN jsonb_build_object('eligible', eligible, 'interview', previous_snapshot);
  END IF;

  fields := CASE WHEN operation = 'result' THEN ARRAY['status', 'notes']
    ELSE ARRAY['scheduledAt', 'meetingUrl', 'adminInterviewerId', 'providerInterviewerId']
  END;
  IF operation = 'reschedule' THEN fields := fields || ARRAY['reason']; END IF;
  IF jsonb_typeof(input) IS DISTINCT FROM 'object' THEN
    RETURN jsonb_build_object('error', 'INVALID_INPUT');
  END IF;
  IF input - (fields || CASE WHEN operation IN ('reschedule', 'result')
      THEN ARRAY['revision'] ELSE ARRAY[]::text[] END) <> '{}'::jsonb OR EXISTS (
    SELECT FROM unnest(fields) AS field(name) WHERE jsonb_typeof(input->field.name) IS DISTINCT FROM 'string'
  ) THEN
    RETURN jsonb_build_object('error', 'INVALID_INPUT');
  END IF;

  IF operation IN ('reschedule', 'result') THEN
    IF jsonb_typeof(input->'revision') IS DISTINCT FROM 'number'
        OR (input->>'revision') !~ '^[1-9][0-9]{0,9}$' THEN
      RETURN jsonb_build_object('error', 'INVALID_INPUT');
    END IF;
    IF (input->>'revision')::bigint > 2147483647 THEN
      RETURN jsonb_build_object('error', 'INVALID_INPUT');
    END IF;
    expected_revision := (input->>'revision')::integer;
    IF interview."revision" IS DISTINCT FROM expected_revision THEN
      RETURN jsonb_build_object('error', 'INTERVIEW_STALE_REVISION');
    END IF;
  END IF;

  IF operation = 'result' THEN
    IF interview."status" IS DISTINCT FROM 'SCHEDULED' THEN
      RETURN jsonb_build_object('error', 'INTERVIEW_NOT_SCHEDULED');
    END IF;
    IF interview."adminInterviewerId" IS DISTINCT FROM staff_id THEN
      RETURN jsonb_build_object('error', 'FORBIDDEN');
    END IF;
    IF interview."scheduledAt" IS NULL OR interview."scheduledAt" > (clock_timestamp() AT TIME ZONE 'UTC') THEN
      RETURN jsonb_build_object('error', 'INTERVIEW_NOT_STARTED');
    END IF;
    IF outcome IS NULL OR outcome NOT IN ('PASS', 'FAIL')
      OR COALESCE(review_notes, '') !~ '[^[:space:]]' OR length(review_notes) > 4000 THEN
      RETURN jsonb_build_object('error', 'INVALID_INPUT');
    END IF;
    event := 'RESULT_RECORDED';
    event_time := clock_timestamp() AT TIME ZONE 'UTC';
    UPDATE public."ProviderInterview" SET "status" = outcome::public."ProviderInterviewStatus",
      "notes" = review_notes, "reviewedBy" = staff_id, "reviewedAt" = event_time, "updatedAt" = event_time,
      "revision" = "revision" + 1
    WHERE "providerId" = provider_id AND "revision" = expected_revision RETURNING * INTO interview;
  ELSE
    IF operation = 'reschedule' THEN
      IF interview."status" IS DISTINCT FROM 'SCHEDULED' THEN
        RETURN jsonb_build_object('error', 'INTERVIEW_NOT_SCHEDULED');
      END IF;
      IF COALESCE(rationale, '') !~ '[^[:space:]]' OR length(rationale) > 1000 THEN
        RETURN jsonb_build_object('error', 'INVALID_INPUT');
      END IF;
      event := 'RESCHEDULED';
    ELSE
      IF interview."status" IN ('SCHEDULED', 'PASS') THEN
        RETURN jsonb_build_object('error', 'INTERVIEW_ALREADY_SCHEDULED_OR_PASSED');
      END IF;
      event := CASE WHEN interview."status" = 'FAIL' THEN 'RETRIED' ELSE 'SCHEDULED' END;
      rationale := NULL;
    END IF;

    IF NOT eligible THEN RETURN jsonb_build_object('error', 'INTERVIEW_INELIGIBLE'); END IF;

    IF COALESCE(input->>'scheduledAt', '') !~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}T[0-9]{2}:[0-9]{2}:[0-9]{2}(\.[0-9]{3})?Z$'
      OR length(meeting) > 2048 OR COALESCE(meeting, '') !~
      '^https://(meet\.google\.com/[a-z]{3}-[a-z]{4}-[a-z]{3}|([a-z0-9-]+\.)?zoom\.us/(j/[0-9]{9,11}|my/[A-Za-z0-9._-]+))([?][A-Za-z0-9._~!$&''()*+,;=:@%/?-]+)?$' THEN
      RETURN jsonb_build_object('error', 'INVALID_INPUT');
    END IF;
    BEGIN
      appointment := (input->>'scheduledAt')::timestamptz AT TIME ZONE 'UTC';
    EXCEPTION WHEN invalid_datetime_format OR datetime_field_overflow THEN
      RETURN jsonb_build_object('error', 'INVALID_INPUT');
    END;

    IF eligible_peer_id IS NULL THEN RETURN jsonb_build_object('error', 'INTERVIEWER_INELIGIBLE'); END IF;

    -- Lock one matching pair of skill rows. After a concurrent skill change,
    -- PostgreSQL rechecks the match before returning a locked row.
    PERFORM 1 FROM public."ProviderSkill" candidate
    JOIN public."ProviderSkill" peer ON peer."categoryId" = candidate."categoryId"
    WHERE candidate."providerId" = provider_id AND peer."providerId" = eligible_peer_id
      AND peer."verificationStatus" = 'APPROVED'
    ORDER BY candidate."categoryId"
    LIMIT 1 FOR SHARE OF candidate, peer;
    IF NOT FOUND THEN RETURN jsonb_build_object('error', 'INTERVIEWER_INELIGIBLE'); END IF;
    -- Keep the selected staff member eligible until the write commits.
    PERFORM 1 FROM public."AdminStaff" s JOIN public."User" u ON u."id" = s."userId"
    WHERE s."userId" = interviewer_admin AND s."enabled" AND u."role" = 'ADMIN' AND u."isVerified"
      AND s."permissions" @> ARRAY['admin:access', 'providers:interviews:review'] FOR SHARE OF s, u;
    IF NOT FOUND THEN RETURN jsonb_build_object('error', 'INTERVIEWER_INELIGIBLE'); END IF;

    event_time := clock_timestamp() AT TIME ZONE 'UTC';
    IF appointment <= event_time THEN RETURN jsonb_build_object('error', 'INTERVIEW_DATE_NOT_FUTURE'); END IF;

    INSERT INTO public."ProviderInterview" AS i
      ("id", "providerId", "scheduledAt", "meetingUrl", "status", "adminInterviewerId",
       "providerInterviewerId", "createdAt", "updatedAt")
    VALUES (gen_random_uuid()::text, provider_id, appointment, meeting, 'SCHEDULED',
      interviewer_admin, interviewer_peer, event_time, event_time)
    ON CONFLICT ("providerId") DO UPDATE SET "scheduledAt" = appointment, "meetingUrl" = meeting,
      "status" = 'SCHEDULED', "adminInterviewerId" = interviewer_admin, "providerInterviewerId" = interviewer_peer,
      "attempt" = i."attempt" + CASE WHEN event = 'RETRIED' THEN 1 ELSE 0 END,
      "notes" = NULL, "reviewedBy" = NULL, "reviewedAt" = NULL, "updatedAt" = event_time,
      "revision" = i."revision" + 1
    WHERE expected_revision IS NULL OR i."revision" = expected_revision
    RETURNING * INTO interview;
  END IF;

  IF NOT FOUND THEN RETURN jsonb_build_object('error', 'INTERVIEW_STALE_REVISION'); END IF;
  current_snapshot := to_jsonb(interview) || jsonb_build_object(
    'scheduledAt', interview."scheduledAt" AT TIME ZONE 'UTC',
    'reviewedAt', interview."reviewedAt" AT TIME ZONE 'UTC',
    'createdAt', interview."createdAt" AT TIME ZONE 'UTC',
    'updatedAt', interview."updatedAt" AT TIME ZONE 'UTC');
  INSERT INTO public."ProviderInterviewAudit"
    ("id", "providerId", "action", "reason", "adminStaffId", "adminEmail", "previous", "current", "createdAt")
  VALUES (gen_random_uuid()::text, provider_id, event, rationale, staff_id, staff_email,
    previous_snapshot, current_snapshot, event_time);
  RETURN jsonb_build_object('interview', current_snapshot);
END;
$$;

COMMIT;
