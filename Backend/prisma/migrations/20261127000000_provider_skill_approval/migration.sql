BEGIN;
SET LOCAL search_path = pg_catalog, pg_temp;

-- AlterTable
ALTER TABLE public."ProviderProfile" ADD COLUMN     "professionallyApprovedAt" TIMESTAMP(3),
ADD COLUMN     "professionallyApprovedBy" TEXT;

-- AlterTable
ALTER TABLE public."ProviderSkill" ADD COLUMN     "assessmentRequired" BOOLEAN NOT NULL DEFAULT false,
ADD COLUMN     "rejectionReason" TEXT,
ADD COLUMN     "removedAt" TIMESTAMP(3),
ADD COLUMN     "reviewRevision" INTEGER NOT NULL DEFAULT 1;

CREATE TYPE public."ProviderSkillAssessmentStatus" AS ENUM ('PENDING', 'SCHEDULED', 'PASS', 'FAIL', 'CANCELLED');

-- CreateTable
CREATE TABLE public."ProviderSkillAssessment" (
    "id" TEXT NOT NULL,
    "skillId" TEXT NOT NULL,
    "scheduledAt" TIMESTAMP(3),
    "meetingUrl" TEXT,
    "status" public."ProviderSkillAssessmentStatus" NOT NULL DEFAULT 'PENDING',
    "adminInterviewerId" TEXT,
    "providerInterviewerId" TEXT,
    "revision" INTEGER NOT NULL DEFAULT 1,
    "attempt" INTEGER NOT NULL DEFAULT 1,
    "notes" TEXT,
    "reviewedBy" TEXT,
    "reviewedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "ProviderSkillAssessment_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE public."ProviderApprovalAudit" (
    "id" TEXT NOT NULL,
    "providerId" TEXT NOT NULL,
    "skillId" TEXT,
    "action" TEXT NOT NULL,
    "reason" TEXT,
    "adminStaffId" TEXT NOT NULL,
    "adminEmail" TEXT NOT NULL,
    "previous" JSONB,
    "current" JSONB NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "ProviderApprovalAudit_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "ProviderSkillAssessment_skillId_key" ON public."ProviderSkillAssessment"("skillId");

-- CreateIndex
CREATE INDEX "ProviderSkillAssessment_adminInterviewerId_idx" ON public."ProviderSkillAssessment"("adminInterviewerId");

-- CreateIndex
CREATE INDEX "ProviderSkillAssessment_providerInterviewerId_idx" ON public."ProviderSkillAssessment"("providerInterviewerId");

-- CreateIndex
CREATE INDEX "ProviderApprovalAudit_providerId_createdAt_id_idx" ON public."ProviderApprovalAudit"("providerId", "createdAt", "id");

-- CreateIndex
CREATE INDEX "ProviderApprovalAudit_skillId_idx" ON public."ProviderApprovalAudit"("skillId");

-- AddForeignKey
ALTER TABLE public."ProviderSkillAssessment" ADD CONSTRAINT "ProviderSkillAssessment_skillId_fkey" FOREIGN KEY ("skillId") REFERENCES public."ProviderSkill"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE public."ProviderSkillAssessment" ADD CONSTRAINT "ProviderSkillAssessment_adminInterviewerId_fkey" FOREIGN KEY ("adminInterviewerId") REFERENCES public."AdminStaff"("userId") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE public."ProviderSkillAssessment" ADD CONSTRAINT "ProviderSkillAssessment_providerInterviewerId_fkey" FOREIGN KEY ("providerInterviewerId") REFERENCES public."ProviderProfile"("userId") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE public."ProviderApprovalAudit" ADD CONSTRAINT "ProviderApprovalAudit_providerId_fkey" FOREIGN KEY ("providerId") REFERENCES public."ProviderProfile"("userId") ON DELETE RESTRICT ON UPDATE NO ACTION;

-- AddForeignKey
ALTER TABLE public."ProviderApprovalAudit" ADD CONSTRAINT "ProviderApprovalAudit_skillId_fkey" FOREIGN KEY ("skillId") REFERENCES public."ProviderSkill"("id") ON DELETE RESTRICT ON UPDATE NO ACTION;


ALTER TABLE public."ProviderSkill" ADD CHECK ("reviewRevision" > 0);
ALTER TABLE public."ProviderSkillAssessment" ADD CHECK ("revision" > 0 AND "attempt" > 0);

-- Skill mutations already hold the candidate profile lock. Transition the
-- assessment atomically without granting the profile writer assessment writes.
CREATE FUNCTION public.fixly_sync_skill_assessment() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
BEGIN
  IF (OLD."removedAt" IS NULL AND NEW."removedAt" IS NOT NULL)
     OR (OLD."verificationStatus" <> 'REJECTED' AND NEW."verificationStatus" = 'REJECTED') THEN
    UPDATE public."ProviderSkillAssessment"
    SET status = 'CANCELLED', "revision" = "revision" + 1,
        "updatedAt" = clock_timestamp() AT TIME ZONE 'UTC'
    WHERE "skillId" = NEW.id AND status = 'SCHEDULED';
  ELSIF OLD."removedAt" IS NOT NULL AND NEW."removedAt" IS NULL
    AND NEW."verificationStatus" = 'PENDING' AND NEW."assessmentRequired" THEN
    UPDATE public."ProviderSkillAssessment"
    SET status = 'PENDING', "revision" = "revision" + 1,
        "updatedAt" = clock_timestamp() AT TIME ZONE 'UTC'
    WHERE "skillId" = NEW.id AND status IN ('PASS', 'FAIL');
  END IF;
  RETURN NEW;
END;
$$;
REVOKE ALL ON FUNCTION public.fixly_sync_skill_assessment() FROM PUBLIC;

CREATE TRIGGER provider_skill_assessment_sync
AFTER UPDATE OF "removedAt", "verificationStatus" ON public."ProviderSkill"
FOR EACH ROW EXECUTE FUNCTION public.fixly_sync_skill_assessment();

CREATE TRIGGER provider_approval_audit_immutable
BEFORE UPDATE OR DELETE OR TRUNCATE ON public."ProviderApprovalAudit"
FOR EACH STATEMENT EXECUTE FUNCTION public.fixly_reject_interview_audit_mutation();

CREATE OR REPLACE VIEW public.fixly_admin_interview_peers WITH (security_barrier = true) AS
SELECT DISTINCT candidate."providerId" AS "candidateId", p."userId" AS "id", u."fullName"
FROM public."ProviderSkill" candidate
JOIN public."ProviderSkill" peer ON peer."categoryId" = candidate."categoryId"
  AND peer."verificationStatus" = 'APPROVED' AND peer."providerId" <> candidate."providerId"
JOIN public."ProviderProfile" p ON p."userId" = peer."providerId" AND p."isVerified"
JOIN public."User" u ON u."id" = p."userId" AND u."role" = 'PROVIDER'
WHERE candidate."removedAt" IS NULL AND peer."removedAt" IS NULL;

-- Original interviews and skill assessments use the same document gate.
CREATE FUNCTION public.fixly_interview_documents_ready(provider_id text) RETURNS boolean
LANGUAGE sql STABLE SET search_path = pg_catalog, pg_temp AS $$
  SELECT (SELECT count(*) = 3 FROM public."ProviderDocument"
    WHERE "providerId" = provider_id AND status = 'APPROVED'
      AND "documentType" IN ('CNIC_FRONT', 'CNIC_BACK', 'POLICE_VERIFICATION_CERTIFICATE'))
    AND NOT EXISTS (
      SELECT FROM public."ProviderVerificationState" WHERE "providerId" = provider_id AND "documentUploadsBlocked"
    );
$$;
REVOKE ALL ON FUNCTION public.fixly_interview_documents_ready(text) FROM PUBLIC;

-- Match the HTTP UTC timestamp grammar and reject PostgreSQL's normalization
-- of 24:00:00 and leap seconds. ISO year 0000 is PostgreSQL year 1 BC.
CREATE FUNCTION public.fixly_provider_appointment_time(value text) RETURNS timestamp
LANGUAGE plpgsql IMMUTABLE STRICT SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  year_number integer;
BEGIN
  IF value !~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}T([01][0-9]|2[0-3]):[0-5][0-9]:[0-5][0-9](\.[0-9]{3})?Z$' THEN
    RETURN NULL;
  END IF;
  year_number := left(value, 4)::integer;
  RETURN make_date(CASE WHEN year_number = 0 THEN -1 ELSE year_number END,
    substr(value, 6, 2)::integer, substr(value, 9, 2)::integer)
    + substr(value, 12, length(value) - 12)::time;
EXCEPTION WHEN invalid_datetime_format OR datetime_field_overflow THEN
  RETURN NULL;
END
$$;
REVOKE ALL ON FUNCTION public.fixly_provider_appointment_time(text) FROM PUBLIC;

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
    eligible := public.fixly_interview_documents_ready(provider_id);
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

    appointment := public.fixly_provider_appointment_time(input->>'scheduledAt');
    IF appointment IS NULL OR length(meeting) > 2048 OR COALESCE(meeting, '') !~
      '^https://(meet\.google\.com/[a-z]{3}-[a-z]{4}-[a-z]{3}|([a-z0-9-]+\.)?zoom\.us/(j/[0-9]{9,11}|my/[A-Za-z0-9._-]+))([?][A-Za-z0-9._~!$&''()*+,;=:@%/?-]+)?$' THEN
      RETURN jsonb_build_object('error', 'INVALID_INPUT');
    END IF;

    IF eligible_peer_id IS NULL THEN RETURN jsonb_build_object('error', 'INTERVIEWER_INELIGIBLE'); END IF;

    -- Lock one matching pair of skill rows. After a concurrent skill change,
    -- PostgreSQL rechecks the match before returning a locked row.
    PERFORM 1 FROM public."ProviderSkill" candidate
    JOIN public."ProviderSkill" peer ON peer."categoryId" = candidate."categoryId"
    WHERE candidate."providerId" = provider_id AND peer."providerId" = eligible_peer_id
      AND peer."verificationStatus" = 'APPROVED'
      AND candidate."removedAt" IS NULL AND peer."removedAt" IS NULL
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

CREATE FUNCTION public.fixly_admin_provider_approval(
  provider_id text, skill_id text, staff_id text, operation text, input jsonb
) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp SET TimeZone = 'UTC' AS $$
DECLARE
  permission text := CASE operation
    WHEN 'approve' THEN 'providers:skills:review'
    WHEN 'reject' THEN 'providers:skills:review'
    WHEN 'reopen' THEN 'providers:skills:reopen'
    WHEN 'eligibility' THEN 'providers:approval:read'
    WHEN 'final' THEN 'providers:approval:approve'
    WHEN 'history' THEN 'providers:approval:audit:read'
  END;
  staff_email text;
  profile public."ProviderProfile"%ROWTYPE;
  skill public."ProviderSkill"%ROWTYPE;
  email_verified boolean;
  documents_approved boolean;
  uploads_unblocked boolean;
  interview_passed boolean;
  all_reviewed boolean;
  has_approved_skill boolean;
  eligible boolean;
  event text;
  event_time timestamp(3);
  previous_snapshot jsonb;
  current_snapshot jsonb;
  history jsonb;
  page_number integer;
  reason text := input->>'reason';
  expected_revision text := input->>'revision';
BEGIN
  SELECT s."email" INTO staff_email
  FROM public."AdminStaff" s JOIN public."User" u ON u."id" = s."userId"
  WHERE s."userId" = staff_id AND s."enabled" AND u."role" = 'ADMIN' AND u."isVerified"
    AND permission IS NOT NULL AND s."permissions" @> ARRAY['admin:access', permission]
  FOR SHARE OF s, u;
  IF NOT FOUND THEN RETURN jsonb_build_object('error', 'FORBIDDEN'); END IF;

  IF jsonb_typeof(input) IS DISTINCT FROM 'object' THEN
    RETURN jsonb_build_object('error', 'INVALID_INPUT');
  END IF;

  -- Lock account before profile on writes. All dependent provider writes take
  -- the profile lock before touching documents, skills or interviews.
  IF operation IN ('approve', 'reject', 'reopen', 'final') THEN
    SELECT "isVerified" INTO email_verified FROM public."User"
    WHERE id = provider_id AND role = 'PROVIDER' FOR SHARE;
    IF FOUND THEN
      SELECT * INTO profile FROM public."ProviderProfile"
      WHERE "userId" = provider_id FOR NO KEY UPDATE;
    END IF;
  ELSE
    SELECT p.* INTO profile FROM public."ProviderProfile" p
    JOIN public."User" u ON u.id = p."userId" AND u.role = 'PROVIDER'
    WHERE p."userId" = provider_id;
  END IF;
  IF profile."userId" IS NULL THEN RETURN jsonb_build_object('error', 'PROVIDER_NOT_FOUND'); END IF;

  IF operation = 'history' THEN
    IF COALESCE(input->>'page', '') !~ '^[1-9][0-9]{0,3}$' OR input - 'page' <> '{}'::jsonb THEN
      RETURN jsonb_build_object('error', 'INVALID_INPUT');
    END IF;
    page_number := (input->>'page')::integer;
    IF page_number > 1000 THEN RETURN jsonb_build_object('error', 'INVALID_INPUT'); END IF;
    SELECT COALESCE(jsonb_agg(to_jsonb(h) - 'providerId' ORDER BY h."createdAt" DESC, h.id DESC), '[]')
    INTO history FROM (
      SELECT a.id, a."skillId", a.action, a.reason, a."adminStaffId", a."adminEmail", a.previous, a.current,
             a."createdAt" AT TIME ZONE 'UTC' AS "createdAt"
      FROM public."ProviderApprovalAudit" a WHERE a."providerId" = provider_id
      ORDER BY a."createdAt" DESC, a.id DESC LIMIT 21 OFFSET (page_number - 1) * 20
    ) h;
    RETURN jsonb_build_object('history', history);
  END IF;

  IF operation IN ('eligibility', 'final', 'approve') THEN
    IF operation IN ('eligibility', 'final') AND input <> '{}'::jsonb THEN
      RETURN jsonb_build_object('error', 'INVALID_INPUT');
    END IF;
    -- Read the full eligibility result from one snapshot. Writes additionally
    -- hold the candidate account/profile locks through the audit insert.
    SELECT u."isVerified", p."isVerified",
      (SELECT count(*) = 3 FROM public."ProviderDocument" d
       WHERE d."providerId" = provider_id AND d.status = 'APPROVED'
         AND d."documentType" IN ('CNIC_FRONT', 'CNIC_BACK', 'POLICE_VERIFICATION_CERTIFICATE')),
      NOT EXISTS (SELECT FROM public."ProviderVerificationState" v
                  WHERE v."providerId" = provider_id AND v."documentUploadsBlocked"),
      EXISTS (SELECT FROM public."ProviderInterview" i WHERE i."providerId" = provider_id AND i.status = 'PASS'),
      NOT EXISTS (SELECT FROM public."ProviderSkill" s
                  WHERE s."providerId" = provider_id AND s."removedAt" IS NULL AND s."verificationStatus" = 'PENDING'),
      EXISTS (SELECT FROM public."ProviderSkill" s
              WHERE s."providerId" = provider_id AND s."removedAt" IS NULL AND s."verificationStatus" = 'APPROVED')
    INTO email_verified, profile."isVerified", documents_approved, uploads_unblocked, interview_passed,
         all_reviewed, has_approved_skill
    FROM public."User" u JOIN public."ProviderProfile" p ON p."userId" = u.id WHERE u.id = provider_id;
    eligible := NOT profile."isVerified" AND email_verified AND documents_approved AND uploads_unblocked
      AND interview_passed AND all_reviewed AND has_approved_skill;
  END IF;

  event_time := clock_timestamp() AT TIME ZONE 'UTC';
  IF operation = 'eligibility' THEN
    RETURN jsonb_build_object('eligible', eligible, 'isVerified', profile."isVerified",
      'emailVerified', email_verified, 'documentsApproved', documents_approved,
      'uploadsUnblocked', uploads_unblocked, 'interviewPassed', interview_passed,
      'allSelectedSkillsReviewed', all_reviewed, 'hasApprovedSelectedSkill', has_approved_skill);
  ELSIF operation = 'final' THEN
    IF profile."isVerified" THEN RETURN jsonb_build_object('error', 'PROVIDER_ALREADY_APPROVED'); END IF;
    IF NOT eligible THEN RETURN jsonb_build_object('error', 'PROVIDER_APPROVAL_INELIGIBLE'); END IF;
    UPDATE public."ProviderProfile" SET "isVerified" = true,
      "professionallyApprovedBy" = staff_id, "professionallyApprovedAt" = event_time
    WHERE "userId" = provider_id;
    event := 'PROVIDER_APPROVED';
    skill_id := NULL;
    previous_snapshot := jsonb_build_object('isVerified', false);
    current_snapshot := jsonb_build_object('isVerified', true, 'approvedBy', staff_id,
      'approvedAt', event_time AT TIME ZONE 'UTC');
  ELSE
    IF jsonb_typeof(input->'revision') IS DISTINCT FROM 'number'
      OR COALESCE(expected_revision, '') !~ '^[1-9][0-9]{0,9}$'
      OR input - ARRAY['revision', 'reason'] <> '{}'::jsonb
      OR (operation = 'approve' AND input ? 'reason')
      OR (operation <> 'approve' AND (jsonb_typeof(input->'reason') IS DISTINCT FROM 'string'
          OR reason !~ '[^[:space:]]' OR length(reason) > 1000)) THEN
      RETURN jsonb_build_object('error', 'INVALID_INPUT');
    END IF;
    IF expected_revision::bigint > 2147483647 THEN RETURN jsonb_build_object('error', 'INVALID_INPUT'); END IF;

    SELECT * INTO skill FROM public."ProviderSkill"
    WHERE id = skill_id AND "providerId" = provider_id AND "removedAt" IS NULL FOR NO KEY UPDATE;
    IF NOT FOUND THEN RETURN jsonb_build_object('error', 'SKILL_NOT_FOUND'); END IF;
    IF skill."reviewRevision" <> expected_revision::integer THEN
      RETURN jsonb_build_object('error', 'SKILL_STALE_REVISION');
    END IF;
    IF operation = 'reopen' AND skill."verificationStatus" <> 'REJECTED' THEN
      RETURN jsonb_build_object('error', 'SKILL_NOT_REJECTED');
    ELSIF operation <> 'reopen' AND skill."verificationStatus" <> 'PENDING' THEN
      RETURN jsonb_build_object('error', 'SKILL_NOT_PENDING');
    END IF;
    IF operation = 'approve' THEN
      IF NOT (documents_approved AND uploads_unblocked AND interview_passed) THEN
        RETURN jsonb_build_object('error', 'SKILL_APPROVAL_INELIGIBLE');
      END IF;
      IF skill."assessmentRequired" AND NOT EXISTS (
        SELECT FROM public."ProviderSkillAssessment" WHERE "skillId" = skill_id AND status = 'PASS'
      ) THEN RETURN jsonb_build_object('error', 'SKILL_ASSESSMENT_REQUIRED'); END IF;
    END IF;

    previous_snapshot := to_jsonb(skill) - ARRAY['verificationDocUrl', 'providerId', 'removedAt']
      || jsonb_build_object('reviewedAt', skill."reviewedAt" AT TIME ZONE 'UTC');
    IF operation = 'reopen' THEN
      -- Preserve earlier decisions in audit, but no earlier result may authorize the new review.
      UPDATE public."ProviderSkillAssessment" SET status = 'PENDING', "revision" = "revision" + 1,
        "updatedAt" = event_time
      WHERE "skillId" = skill_id AND status IN ('PASS', 'FAIL');
    END IF;
    UPDATE public."ProviderSkill" SET
      "verificationStatus" = (CASE operation WHEN 'approve' THEN 'APPROVED'
        WHEN 'reject' THEN 'REJECTED' ELSE 'PENDING' END)::public."VerificationStatus",
      "reviewedBy" = CASE WHEN operation <> 'reopen' THEN staff_id END,
      "reviewedAt" = CASE WHEN operation <> 'reopen' THEN event_time END,
      "rejectionReason" = CASE WHEN operation = 'reject' THEN reason END,
      "reviewRevision" = "reviewRevision" + 1,
      "assessmentRequired" = "assessmentRequired" OR (operation = 'reopen' AND profile."isVerified")
    WHERE id = skill_id RETURNING * INTO skill;
    event := CASE operation WHEN 'approve' THEN 'SKILL_APPROVED'
      WHEN 'reject' THEN 'SKILL_REJECTED' ELSE 'SKILL_REOPENED' END;
    current_snapshot := to_jsonb(skill) - ARRAY['verificationDocUrl', 'providerId', 'removedAt']
      || jsonb_build_object('reviewedAt', skill."reviewedAt" AT TIME ZONE 'UTC');
  END IF;

  INSERT INTO public."ProviderApprovalAudit"
    (id, "providerId", "skillId", action, reason, "adminStaffId", "adminEmail", previous, current, "createdAt")
  VALUES (gen_random_uuid()::text, provider_id, skill_id, event, reason, staff_id, staff_email,
          previous_snapshot, current_snapshot, event_time);
  IF operation = 'final' THEN RETURN current_snapshot; END IF;
  RETURN jsonb_build_object('skill', current_snapshot);
END;
$$;

REVOKE ALL ON FUNCTION public.fixly_admin_provider_approval(text, text, text, text, jsonb) FROM PUBLIC;

CREATE FUNCTION public.fixly_admin_provider_skill_assessment(
  provider_id text, skill_id text, staff_id text, operation text, input jsonb
) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp SET TimeZone = 'UTC' AS $$
DECLARE
  required_permission text;
  staff_email text;
  interview public."ProviderSkillAssessment"%ROWTYPE;
  skill public."ProviderSkill"%ROWTYPE;
  previous_snapshot jsonb;
  current_snapshot jsonb;
  eligible boolean;
  event text;
  event_time timestamp(3);
  appointment timestamp(3);
  meeting text := input->>'meetingUrl';
  interviewer_admin text := input->>'adminInterviewerId';
  interviewer_peer text := input->>'providerInterviewerId';
  rationale text := input->>'reason';
  review_notes text := input->>'notes';
  outcome text := input->>'status';
  fields text[];
  expected_revision integer;
  eligible_peer_id text;
  lock_id text;
BEGIN
  required_permission := CASE operation
    WHEN 'details' THEN 'providers:skill-assessments:read'
    WHEN 'lookup' THEN 'providers:skill-assessments:schedule'
    WHEN 'schedule' THEN 'providers:skill-assessments:schedule'
    WHEN 'reschedule' THEN 'providers:skill-assessments:schedule'
    WHEN 'result' THEN 'providers:skill-assessments:review'
  END;

  SELECT s."email" INTO staff_email
  FROM public."AdminStaff" s JOIN public."User" u ON u."id" = s."userId"
  WHERE s."userId" = staff_id AND s."enabled" AND u."role" = 'ADMIN' AND u."isVerified"
    AND required_permission IS NOT NULL AND s."permissions" @> ARRAY['admin:access', required_permission]
  FOR SHARE OF s, u;
  IF NOT FOUND THEN RETURN jsonb_build_object('error', 'FORBIDDEN'); END IF;

  -- Read the assignment before locking profiles, then verify it again on
  -- the locked revision before writing a result.
  IF operation = 'result' THEN
    SELECT "providerInterviewerId" INTO interviewer_peer
    FROM public."ProviderSkillAssessment" WHERE "skillId" = skill_id;
  END IF;

  -- Lock the peer's role before locking profiles, matching provider profile edits.
  IF operation IN ('schedule', 'reschedule', 'result') AND interviewer_peer <> provider_id THEN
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

  SELECT * INTO skill FROM public."ProviderSkill"
  WHERE id = skill_id AND "providerId" = provider_id
    AND ("removedAt" IS NULL OR operation = 'details');
  IF NOT FOUND THEN RETURN jsonb_build_object('error', 'SKILL_NOT_FOUND'); END IF;
  IF operation <> 'details' AND (NOT skill."assessmentRequired" OR skill."verificationStatus" <> 'PENDING') THEN
    RETURN jsonb_build_object('error', 'SKILL_ASSESSMENT_INELIGIBLE');
  END IF;

  IF operation IN ('details', 'lookup') AND input IS DISTINCT FROM '{}'::jsonb THEN
    RETURN jsonb_build_object('error', 'INVALID_INPUT');
  END IF;
  IF operation = 'lookup' THEN
    RETURN jsonb_build_object(
      'admins', (SELECT COALESCE(jsonb_agg(jsonb_build_object('id', u.id, 'fullName', u."fullName")
                                         ORDER BY u."fullName", u.id), '[]')
                 FROM public."AdminStaff" s JOIN public."User" u ON u.id = s."userId"
                 WHERE s.enabled AND u.role = 'ADMIN' AND u."isVerified"
                   AND s.permissions @> ARRAY['admin:access', 'providers:skill-assessments:review']),
      'providers', (SELECT COALESCE(jsonb_agg(jsonb_build_object('id', u.id, 'fullName', u."fullName")
                                            ORDER BY u."fullName", u.id), '[]')
                    FROM public."ProviderSkill" peer
                    JOIN public."ProviderProfile" p ON p."userId" = peer."providerId" AND p."isVerified"
                    JOIN public."User" u ON u.id = p."userId" AND u.role = 'PROVIDER'
                    WHERE peer."categoryId" = skill."categoryId" AND peer."providerId" <> provider_id
                      AND peer."verificationStatus" = 'APPROVED' AND peer."removedAt" IS NULL));
  END IF;

  IF operation IN ('schedule', 'reschedule', 'result') THEN
    SELECT * INTO interview FROM public."ProviderSkillAssessment" WHERE "skillId" = skill_id FOR UPDATE;
  ELSE
    SELECT * INTO interview FROM public."ProviderSkillAssessment" WHERE "skillId" = skill_id;
  END IF;
  IF FOUND THEN
    previous_snapshot := to_jsonb(interview) || jsonb_build_object(
      'scheduledAt', interview."scheduledAt" AT TIME ZONE 'UTC',
      'reviewedAt', interview."reviewedAt" AT TIME ZONE 'UTC',
      'createdAt', interview."createdAt" AT TIME ZONE 'UTC',
      'updatedAt', interview."updatedAt" AT TIME ZONE 'UTC');
  END IF;

  IF operation IN ('details', 'schedule', 'reschedule') THEN
    eligible := public.fixly_interview_documents_ready(provider_id);
  END IF;

  IF operation = 'details' THEN
    RETURN jsonb_build_object('eligible', eligible AND skill."assessmentRequired"
      AND skill."removedAt" IS NULL AND skill."verificationStatus" = 'PENDING',
      'skillRevision', skill."reviewRevision", 'assessment',
      CASE WHEN interview.status <> 'SCHEDULED'
        THEN previous_snapshot || '{"meetingUrl":null}'::jsonb ELSE previous_snapshot END);
  END IF;

  fields := CASE WHEN operation = 'result' THEN ARRAY['status', 'notes']
    ELSE ARRAY['scheduledAt', 'meetingUrl', 'adminInterviewerId', 'providerInterviewerId']
  END;
  IF operation = 'reschedule' THEN fields := fields || ARRAY['reason']; END IF;
  IF jsonb_typeof(input) IS DISTINCT FROM 'object' THEN
    RETURN jsonb_build_object('error', 'INVALID_INPUT');
  END IF;
  IF input - (fields || CASE WHEN operation IN ('reschedule', 'result')
      THEN ARRAY['revision'] ELSE ARRAY['skillRevision', 'revision'] END) <> '{}'::jsonb OR EXISTS (
    SELECT FROM unnest(fields) AS field(name) WHERE jsonb_typeof(input->field.name) IS DISTINCT FROM 'string'
  ) THEN
    RETURN jsonb_build_object('error', 'INVALID_INPUT');
  END IF;

  IF operation = 'schedule' THEN
    IF jsonb_typeof(input->'skillRevision') IS DISTINCT FROM 'number'
      OR COALESCE(input->>'skillRevision', '') !~ '^[1-9][0-9]{0,9}$' THEN
      RETURN jsonb_build_object('error', 'INVALID_INPUT');
    END IF;
    IF (input->>'skillRevision')::bigint <> skill."reviewRevision" THEN
      RETURN jsonb_build_object('error', 'SKILL_STALE_REVISION');
    END IF;
  END IF;

  IF operation IN ('reschedule', 'result')
     OR (operation = 'schedule' AND (interview.id IS NOT NULL OR input ? 'revision')) THEN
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
    IF eligible_peer_id IS NULL OR interview."providerInterviewerId" IS DISTINCT FROM eligible_peer_id THEN
      RETURN jsonb_build_object('error', 'INTERVIEWER_INELIGIBLE');
    END IF;
    PERFORM 1 FROM public."ProviderSkill" peer
    WHERE peer."categoryId" = skill."categoryId" AND peer."providerId" = eligible_peer_id
      AND peer."verificationStatus" = 'APPROVED' AND peer."removedAt" IS NULL
    FOR SHARE OF peer;
    IF NOT FOUND THEN RETURN jsonb_build_object('error', 'INTERVIEWER_INELIGIBLE'); END IF;
    -- The permission guard already holds SHARE locks on the assigned Admin's
    -- staff and account rows because the caller must be that Admin.
    IF interview."scheduledAt" IS NULL OR interview."scheduledAt" > (clock_timestamp() AT TIME ZONE 'UTC') THEN
      RETURN jsonb_build_object('error', 'INTERVIEW_NOT_STARTED');
    END IF;
    IF outcome IS NULL OR outcome NOT IN ('PASS', 'FAIL')
      OR COALESCE(review_notes, '') !~ '[^[:space:]]' OR length(review_notes) > 4000 THEN
      RETURN jsonb_build_object('error', 'INVALID_INPUT');
    END IF;
    event := 'RESULT_RECORDED';
    event_time := clock_timestamp() AT TIME ZONE 'UTC';
    UPDATE public."ProviderSkillAssessment" SET "status" = outcome::public."ProviderSkillAssessmentStatus",
      "notes" = review_notes, "reviewedBy" = staff_id, "reviewedAt" = event_time, "updatedAt" = event_time,
      "revision" = "revision" + 1
    WHERE "skillId" = skill_id AND "revision" = expected_revision RETURNING * INTO interview;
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
      event := CASE WHEN interview.id IS NOT NULL THEN 'RETRIED' ELSE 'SCHEDULED' END;
      rationale := NULL;
    END IF;

    IF NOT eligible THEN RETURN jsonb_build_object('error', 'INTERVIEW_INELIGIBLE'); END IF;

    appointment := public.fixly_provider_appointment_time(input->>'scheduledAt');
    IF appointment IS NULL OR length(meeting) > 2048 OR COALESCE(meeting, '') !~
      '^https://(meet\.google\.com/[a-z]{3}-[a-z]{4}-[a-z]{3}|([a-z0-9-]+\.)?zoom\.us/(j/[0-9]{9,11}|my/[A-Za-z0-9._-]+))([?][A-Za-z0-9._~!$&''()*+,;=:@%/?-]+)?$' THEN
      RETURN jsonb_build_object('error', 'INVALID_INPUT');
    END IF;

    IF eligible_peer_id IS NULL THEN RETURN jsonb_build_object('error', 'INTERVIEWER_INELIGIBLE'); END IF;

    PERFORM 1 FROM public."ProviderSkill" peer
    WHERE peer."categoryId" = skill."categoryId" AND peer."providerId" = eligible_peer_id
      AND peer."verificationStatus" = 'APPROVED' AND peer."removedAt" IS NULL
    FOR SHARE OF peer;
    IF NOT FOUND THEN RETURN jsonb_build_object('error', 'INTERVIEWER_INELIGIBLE'); END IF;
    -- Keep the selected staff member eligible until the write commits.
    PERFORM 1 FROM public."AdminStaff" s JOIN public."User" u ON u."id" = s."userId"
    WHERE s."userId" = interviewer_admin AND s."enabled" AND u."role" = 'ADMIN' AND u."isVerified"
      AND s."permissions" @> ARRAY['admin:access', 'providers:skill-assessments:review'] FOR SHARE OF s, u;
    IF NOT FOUND THEN RETURN jsonb_build_object('error', 'INTERVIEWER_INELIGIBLE'); END IF;

    event_time := clock_timestamp() AT TIME ZONE 'UTC';
    IF appointment <= event_time THEN RETURN jsonb_build_object('error', 'INTERVIEW_DATE_NOT_FUTURE'); END IF;

    INSERT INTO public."ProviderSkillAssessment" AS i
      ("id", "skillId", "scheduledAt", "meetingUrl", "status", "adminInterviewerId",
       "providerInterviewerId", "createdAt", "updatedAt")
    VALUES (gen_random_uuid()::text, skill_id, appointment, meeting, 'SCHEDULED',
      interviewer_admin, interviewer_peer, event_time, event_time)
    ON CONFLICT ("skillId") DO UPDATE SET "scheduledAt" = appointment, "meetingUrl" = meeting,
      "status" = 'SCHEDULED', "adminInterviewerId" = interviewer_admin, "providerInterviewerId" = interviewer_peer,
      "attempt" = i."attempt" + CASE WHEN event = 'RESCHEDULED' THEN 0 ELSE 1 END,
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
  INSERT INTO public."ProviderApprovalAudit"
    ("id", "providerId", "skillId", "action", "reason", "adminStaffId", "adminEmail", "previous", "current", "createdAt")
  VALUES (gen_random_uuid()::text, provider_id, skill_id, 'ASSESSMENT_' || event, rationale, staff_id, staff_email,
    previous_snapshot, current_snapshot, event_time);
  RETURN jsonb_build_object('assessment', CASE WHEN interview.status <> 'SCHEDULED'
    THEN current_snapshot || '{"meetingUrl":null}'::jsonb ELSE current_snapshot END);
END;
$$;

REVOKE ALL ON FUNCTION public.fixly_admin_provider_skill_assessment(text, text, text, text, jsonb) FROM PUBLIC;

-- Reject explicit default ACLs that would expose the new privileged functions.
DO $$
BEGIN
  IF EXISTS (
    SELECT FROM pg_catalog.pg_proc p
    CROSS JOIN LATERAL pg_catalog.aclexplode(COALESCE(p.proacl, pg_catalog.acldefault('f', p.proowner))) a
    WHERE p.oid IN (
      'public.fixly_sync_skill_assessment()'::regprocedure,
      'public.fixly_admin_provider_approval(text,text,text,text,jsonb)'::regprocedure,
      'public.fixly_admin_provider_skill_assessment(text,text,text,text,jsonb)'::regprocedure
    ) AND (a.grantee <> p.proowner OR a.grantor <> p.proowner)
  ) THEN
    RAISE EXCEPTION 'Unexpected default grants on Feature 4 functions';
  END IF;
END;
$$;

COMMIT;
