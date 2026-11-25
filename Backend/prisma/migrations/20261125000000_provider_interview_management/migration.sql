BEGIN;
SET LOCAL search_path = pg_catalog, pg_temp;

ALTER TABLE public."ProviderInterview"
  ADD COLUMN "adminInterviewerId" text,
  ADD COLUMN "providerInterviewerId" text,
  ADD COLUMN "attempt" integer NOT NULL DEFAULT 1,
  ADD CONSTRAINT "ProviderInterview_attempt_check" CHECK ("attempt" > 0),
  ADD CONSTRAINT "ProviderInterview_no_self_check" CHECK ("providerInterviewerId" <> "providerId");

CREATE TYPE public."ProviderInterviewAuditAction" AS ENUM ('SCHEDULED', 'RETRIED', 'RESCHEDULED', 'RESULT_RECORDED');

CREATE TABLE public."ProviderInterviewAudit" (
  "id" text PRIMARY KEY,
  "providerId" text NOT NULL REFERENCES public."ProviderProfile"("userId") ON DELETE RESTRICT,
  "action" public."ProviderInterviewAuditAction" NOT NULL,
  "reason" text,
  "adminStaffId" text NOT NULL,
  "adminEmail" text NOT NULL,
  "previous" jsonb,
  "current" jsonb NOT NULL,
  "createdAt" timestamp(3) NOT NULL
);

CREATE INDEX "ProviderInterviewAudit_providerId_createdAt_id_idx"
  ON public."ProviderInterviewAudit" ("providerId", "createdAt", "id");

CREATE FUNCTION public.fixly_reject_interview_audit_mutation() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog, pg_temp AS $$
BEGIN
  RAISE EXCEPTION 'Interview audit history is append-only' USING ERRCODE = '42501';
END;
$$;

CREATE TRIGGER provider_interview_audit_immutable
BEFORE UPDATE OR DELETE OR TRUNCATE ON public."ProviderInterviewAudit"
FOR EACH STATEMENT EXECUTE FUNCTION public.fixly_reject_interview_audit_mutation();

CREATE VIEW public.fixly_admin_interview_staff WITH (security_barrier = true) AS
SELECT s."userId" AS "id", u."fullName"
FROM public."AdminStaff" s JOIN public."User" u ON u."id" = s."userId"
WHERE s."enabled" AND u."role" = 'ADMIN' AND u."isVerified"
  AND s."permissions" @> ARRAY['admin:access', 'providers:interviews:review'];

CREATE VIEW public.fixly_admin_interview_peers WITH (security_barrier = true) AS
SELECT DISTINCT candidate."providerId" AS "candidateId", p."userId" AS "id", u."fullName"
FROM public."ProviderSkill" candidate
JOIN public."ProviderSkill" peer ON peer."categoryId" = candidate."categoryId"
  AND peer."verificationStatus" = 'APPROVED' AND peer."providerId" <> candidate."providerId"
JOIN public."ProviderProfile" p ON p."userId" = peer."providerId" AND p."isVerified"
JOIN public."User" u ON u."id" = p."userId" AND u."role" = 'PROVIDER';

CREATE VIEW public.fixly_admin_interview_history WITH (security_barrier = true) AS
SELECT "id", "providerId", "action", "reason", "adminStaffId", "adminEmail", "previous", "current",
       "createdAt" AT TIME ZONE 'UTC' AS "createdAt"
FROM public."ProviderInterviewAudit";

CREATE FUNCTION public.fixly_admin_provider_interview(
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

  -- Share the same write lock as document review, unblock and upload persistence.
  IF operation IN ('schedule', 'reschedule', 'result') THEN
    PERFORM 1 FROM public."ProviderProfile" p JOIN public."User" u ON u."id" = p."userId"
    WHERE p."userId" = provider_id AND u."role" = 'PROVIDER' FOR NO KEY UPDATE OF p;
  ELSE
    PERFORM 1 FROM public."ProviderProfile" p JOIN public."User" u ON u."id" = p."userId"
    WHERE p."userId" = provider_id AND u."role" = 'PROVIDER';
  END IF;
  IF NOT FOUND THEN RETURN jsonb_build_object('error', 'PROVIDER_NOT_FOUND'); END IF;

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

  SELECT * INTO interview FROM public."ProviderInterview" WHERE "providerId" = provider_id;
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
  IF input - fields <> '{}'::jsonb OR EXISTS (
    SELECT FROM unnest(fields) AS field(name) WHERE jsonb_typeof(input->field.name) IS DISTINCT FROM 'string'
  ) THEN
    RETURN jsonb_build_object('error', 'INVALID_INPUT');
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
      "notes" = review_notes, "reviewedBy" = staff_id, "reviewedAt" = event_time, "updatedAt" = event_time
    WHERE "providerId" = provider_id RETURNING * INTO interview;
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

    IF NOT EXISTS (SELECT FROM public.fixly_admin_interview_peers
      WHERE "candidateId" = provider_id AND "id" = interviewer_peer) THEN
      RETURN jsonb_build_object('error', 'INTERVIEWER_INELIGIBLE');
    END IF;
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
      "notes" = NULL, "reviewedBy" = NULL, "reviewedAt" = NULL, "updatedAt" = event_time
    RETURNING * INTO interview;
  END IF;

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

REVOKE ALL ON public."ProviderInterviewAudit", public.fixly_admin_interview_staff,
  public.fixly_admin_interview_peers, public.fixly_admin_interview_history FROM PUBLIC;
REVOKE ALL ON FUNCTION public.fixly_admin_provider_interview(text, text, text, jsonb),
  public.fixly_reject_interview_audit_mutation() FROM PUBLIC;

COMMIT;
