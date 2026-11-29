BEGIN;

-- An empty table keeps emergency execution disabled until a separately approved activation.
CREATE TABLE public."ProviderEmergencyActivation" (
  enabled boolean PRIMARY KEY CHECK (enabled)
);
REVOKE ALL ON public."ProviderEmergencyActivation" FROM PUBLIC;

CREATE FUNCTION public.fixly_valid_moderation_reason(value text) RETURNS boolean
LANGUAGE sql IMMUTABLE SET search_path = pg_catalog, pg_temp AS $$
  SELECT COALESCE(length(value) BETWEEN 3 AND 1000 AND value COLLATE "C" !~
    U&'[\0001-\001F\007F-\009F\00AD\0600-\0605\061C\06DD\070F\0890-\0891\08E2\180E\200B-\200F\202A-\202E\2060-\2064\2066-\206F\FEFF\FFF9-\FFFB\+0110BD\+0110CD\+013430-\+01343F\+01BCA0-\+01BCA3\+01D173-\+01D17A\+0E0001\+0E0020-\+0E007F]'
    AND value = btrim(value, U&' \00A0\1680\2000\2001\2002\2003\2004\2005\2006\2007\2008\2009\200A\2028\2029\202F\205F\3000'), false);
$$;
REVOKE ALL ON FUNCTION public.fixly_valid_moderation_reason(text) FROM PUBLIC;

CREATE FUNCTION public.fixly_provider_commitments(provider_id text)
RETURNS TABLE ("bookingId" text, "requestId" text)
LANGUAGE plpgsql SET search_path = pg_catalog, pg_temp AS $$
BEGIN
  IF EXISTS (
    SELECT FROM public."Job" j
    LEFT JOIN public."Bid" b ON b.id = j."acceptedBidId"
    LEFT JOIN public."RepairRequest" r ON r.id = j."requestId"
    LEFT JOIN public."User" p ON p.id = j."providerId"
    LEFT JOIN public."User" c ON c.id = j."customerId"
    WHERE provider_id IN (j."providerId", b."providerId")
      AND (b."providerId" IS DISTINCT FROM j."providerId" OR b."requestId" IS DISTINCT FROM j."requestId"
        OR b.status IS DISTINCT FROM 'ACCEPTED' OR r."customerId" IS DISTINCT FROM j."customerId"
        OR p.role IS DISTINCT FROM 'PROVIDER' OR c.role IS DISTINCT FROM 'CUSTOMER'
        OR (j.status IN ('CONFIRMED','IN_PROGRESS','COMPLETED') AND j.status::text IS DISTINCT FROM r.status::text)
        OR (j.status = 'DISPUTED' AND r.status NOT IN ('CONFIRMED','IN_PROGRESS','COMPLETED')))
  ) OR EXISTS (
    SELECT FROM public."Bid" b WHERE b."providerId" = provider_id AND b.status = 'ACCEPTED'
      AND NOT EXISTS (SELECT FROM public."Job" j WHERE j."acceptedBidId" = b.id)
  ) THEN
    RAISE EXCEPTION 'Inconsistent booking commitment' USING ERRCODE = 'FA415';
  END IF;
  RETURN QUERY SELECT j.id, j."requestId" FROM public."Job" j
    WHERE j."providerId" = provider_id AND (j.status IN ('CONFIRMED','IN_PROGRESS')
      OR (j.status = 'DISPUTED' AND NOT EXISTS (SELECT FROM public."Dispute" d WHERE d."jobId" = j.id))
      OR EXISTS (SELECT FROM public."Dispute" d WHERE d."jobId" = j.id AND d.status <> 'RESOLVED'));
END;
$$;
REVOKE ALL ON FUNCTION public.fixly_provider_commitments(text) FROM PUBLIC;

ALTER TABLE public."ProviderInterview" ADD COLUMN "peerAppointmentAt" timestamptz(6);
ALTER TABLE public."ProviderSkillAssessment" ADD COLUMN "peerAppointmentAt" timestamptz(6);
CREATE OR REPLACE FUNCTION public.fixly_guard_moderated_interviewer() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  peer_state public."ProviderModerationState";
  sanctioned_at timestamptz;
  appointment_changed boolean;
BEGIN
  appointment_changed := CASE WHEN TG_OP = 'INSERT' THEN NEW.status = 'SCHEDULED' OR NEW."peerAppointmentAt" IS NOT NULL
    ELSE NEW."peerAppointmentAt" IS DISTINCT FROM OLD."peerAppointmentAt"
      OR (NEW.status = 'SCHEDULED' AND
        (NEW."scheduledAt", NEW."meetingUrl", NEW."providerInterviewerId", NEW."adminInterviewerId")
        IS DISTINCT FROM (OLD."scheduledAt", OLD."meetingUrl", OLD."providerInterviewerId", OLD."adminInterviewerId"))
      OR (NEW.status = 'SCHEDULED' AND OLD.status <> 'SCHEDULED')
    END;
  IF appointment_changed AND current_user <> pg_get_userbyid((
    SELECT proowner FROM pg_proc
    WHERE oid = CASE TG_TABLE_NAME
      WHEN 'ProviderInterview' THEN 'public.fixly_admin_provider_interview(text,text,text,jsonb)'::regprocedure
      ELSE 'public.fixly_admin_provider_skill_assessment(text,text,text,text,jsonb)'::regprocedure END
  )) THEN
    RAISE EXCEPTION 'Interview schedule is protected' USING ERRCODE = '42501';
  END IF;
  IF TG_OP = 'UPDATE' AND OLD.status = 'SCHEDULED' AND NEW.status IN ('PASS','FAIL')
    AND OLD."providerInterviewerId" IS DISTINCT FROM NEW."providerInterviewerId" THEN
    RAISE EXCEPTION 'Interviewer cannot change during result entry' USING ERRCODE = 'FI409';
  END IF;
  IF NEW."providerInterviewerId" IS NULL OR NOT (
    (NEW.status = 'SCHEDULED' AND (TG_OP = 'INSERT' OR appointment_changed))
    OR (TG_OP = 'UPDATE' AND OLD.status = 'SCHEDULED' AND NEW.status IN ('PASS','FAIL'))
  ) THEN RETURN NEW; END IF;

  SELECT "providerModerationState", "providerPeerSanctionedAt" INTO peer_state, sanctioned_at
  FROM public."User" WHERE id = NEW."providerInterviewerId" AND role = 'PROVIDER' FOR SHARE;
  IF peer_state IS DISTINCT FROM 'ACTIVE' OR (
    sanctioned_at IS NOT NULL AND
    (NEW."peerAppointmentAt" IS NULL OR sanctioned_at >= NEW."peerAppointmentAt")
  ) THEN
    RAISE EXCEPTION 'Interviewer unavailable' USING ERRCODE = 'FI409';
  END IF;
  RETURN NEW;
END;
$$;

CREATE OR REPLACE FUNCTION public.fixly_admin_provider_moderation(
  session_digest text, staff_id text, provider_id uuid, operation text,
  expected_revision integer, command_id uuid, reason_text text, override_reason text, page_number integer
) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp SET TimeZone = 'UTC' AS $$
DECLARE
  permission text;
  permissions text[];
  staff_enabled boolean;
  eligible boolean;
  idle_expiry timestamptz;
  absolute_expiry timestamptz;
  account public."User"%ROWTYPE;
  event public."ProviderModerationEvent"%ROWTYPE;
  next_state public."ProviderModerationState";
  hard boolean;
  active_bookings boolean;
BEGIN
  permission := CASE operation
    WHEN 'state' THEN 'providers:moderation:read' WHEN 'history' THEN 'providers:moderation:read'
    WHEN 'restrict' THEN 'providers:restrict' WHEN 'unrestrict' THEN 'providers:restrict'
    WHEN 'suspend' THEN 'providers:suspend' WHEN 'unsuspend' THEN 'providers:suspend'
    WHEN 'deactivate' THEN 'providers:deactivate' WHEN 'reinstate' THEN 'providers:deactivate' END;
  IF permission IS NULL OR provider_id IS NULL OR
     (operation = 'history' AND NOT COALESCE(page_number BETWEEN 1 AND 1000, false)) OR
     (operation <> 'history' AND page_number IS NOT NULL) OR
     (operation IN ('state','history') AND (expected_revision IS NOT NULL OR command_id IS NOT NULL
                                            OR reason_text IS NOT NULL OR override_reason IS NOT NULL)) OR
     (operation NOT IN ('state','history') AND (
       NOT COALESCE(expected_revision BETWEEN 0 AND 2147483646, false) OR command_id IS NULL OR
       NOT public.fixly_valid_moderation_reason(reason_text) OR
       (override_reason IS NOT NULL AND (operation NOT IN ('suspend','deactivate')
         OR NOT public.fixly_valid_moderation_reason(override_reason))))) THEN
    RAISE EXCEPTION 'Invalid moderation command' USING ERRCODE = '22023';
  END IF;

  IF session_digest IS NULL OR session_digest !~ '^[0-9a-f]{64}$' OR NOT EXISTS (
    SELECT FROM public."AdminSession" s WHERE s.digest = session_digest AND s."staffId" = staff_id
  ) THEN
    RAISE EXCEPTION 'Admin session required' USING ERRCODE = 'FA401';
  END IF;
  SELECT s.enabled, s.permissions INTO staff_enabled, permissions
  FROM public."AdminStaff" s WHERE s."userId" = staff_id FOR SHARE;
  SELECT u.role = 'ADMIN' AND u."isVerified" INTO eligible
  FROM public."User" u WHERE u.id = staff_id FOR SHARE NOWAIT;
  SELECT s."idleExpiresAt", s."expiresAt" INTO idle_expiry, absolute_expiry
  FROM public."AdminSession" s WHERE s.digest = session_digest AND s."staffId" = staff_id FOR SHARE;
  IF staff_enabled IS DISTINCT FROM true OR eligible IS DISTINCT FROM true OR idle_expiry IS NULL
     OR idle_expiry <= clock_timestamp() OR absolute_expiry <= clock_timestamp() THEN
    RAISE EXCEPTION 'Admin session required' USING ERRCODE = 'FA401';
  END IF;
  IF NOT permissions @> ARRAY['admin:access', permission] OR
      (override_reason IS NOT NULL AND NOT permissions @> ARRAY['providers:moderation:override']) THEN
    RAISE EXCEPTION 'Moderation permission required' USING ERRCODE = 'FA403';
  END IF;

  IF operation IN ('state','history') THEN
    SELECT * INTO account FROM public."User" WHERE id = provider_id::text AND role = 'PROVIDER' FOR SHARE;
    IF NOT FOUND THEN RETURN NULL; END IF;
    IF idle_expiry <= clock_timestamp() OR absolute_expiry <= clock_timestamp() THEN
      RAISE EXCEPTION 'Admin session required' USING ERRCODE = 'FA401';
    END IF;
    IF operation = 'state' THEN
      RETURN jsonb_build_object('state', account."providerModerationState", 'revision', account."providerModerationRevision");
    END IF;
    RETURN jsonb_build_object('page',page_number,'pageSize',20,'total',account."providerModerationRevision",'items', (
      SELECT COALESCE(jsonb_agg(to_jsonb(e) || jsonb_build_object('affectedBookings', (
        SELECT COALESCE(jsonb_agg(jsonb_build_object('bookingId',f."bookingId",'requestId',f."requestId")
                                  ORDER BY f."bookingId"), '[]'::jsonb)
        FROM public."ProviderModerationFollowUp" f WHERE f."commandId" = e."commandId"
      )) ORDER BY e.revision DESC), '[]'::jsonb)
      FROM (SELECT * FROM public."ProviderModerationEvent" WHERE "providerId" = provider_id::text
            ORDER BY revision DESC LIMIT 20 OFFSET (page_number - 1) * 20) e
    ));
  END IF;

  -- Marketplace writers lock their resources first, then take a shared lock on User.
  -- This command reads bookings without locking or modifying their rows.
  IF current_setting('transaction_isolation') <> 'read committed' THEN
    RAISE EXCEPTION 'Invalid moderation isolation level' USING ERRCODE = '22023';
  END IF;
  PERFORM set_config('synchronous_commit', 'on', true);
  SELECT * INTO account FROM public."User" WHERE id = provider_id::text AND role = 'PROVIDER' FOR UPDATE;
  IF NOT FOUND THEN RETURN NULL; END IF;
  IF idle_expiry <= clock_timestamp() OR absolute_expiry <= clock_timestamp() THEN
    RAISE EXCEPTION 'Admin session required' USING ERRCODE = 'FA401';
  END IF;
  SELECT * INTO event FROM public."ProviderModerationEvent" WHERE "commandId" = command_id;
  IF FOUND THEN
    IF (event."actorId", event."providerId", event.action, event.reason, event."overrideReason", event.revision - 1)
       IS DISTINCT FROM (staff_id, provider_id::text, operation, reason_text, override_reason, expected_revision) THEN
      RAISE EXCEPTION 'Command identifier already used' USING ERRCODE = 'FA409';
    END IF;
    RETURN jsonb_build_object('state', event.state, 'revision', event.revision, 'eventId', command_id)
      || CASE WHEN override_reason IS NOT NULL THEN jsonb_build_object('caseId', command_id) ELSE '{}'::jsonb END;
  END IF;
  IF account."providerModerationRevision" <> expected_revision THEN
    RAISE EXCEPTION 'Moderation revision is stale' USING ERRCODE = 'FA410';
  END IF;
  next_state := (CASE operation
    WHEN 'restrict' THEN CASE WHEN account."providerModerationState" = 'ACTIVE' THEN 'RESTRICTED' END
    WHEN 'unrestrict' THEN CASE WHEN account."providerModerationState" = 'RESTRICTED' THEN 'ACTIVE' END
    WHEN 'suspend' THEN CASE WHEN account."providerModerationState" IN ('ACTIVE','RESTRICTED') THEN 'SUSPENDED' END
    WHEN 'unsuspend' THEN CASE WHEN account."providerModerationState" = 'SUSPENDED'
      THEN CASE WHEN account."providerRestrictedBeforeSuspension" THEN 'RESTRICTED' ELSE 'ACTIVE' END END
    WHEN 'deactivate' THEN CASE WHEN account."providerModerationState" <> 'DEACTIVATED' THEN 'DEACTIVATED' END
    WHEN 'reinstate' THEN account."providerStateBeforeDeactivation"::text END)::public."ProviderModerationState";
  IF next_state IS NULL THEN
    RAISE EXCEPTION 'Moderation transition is unavailable' USING ERRCODE = 'FA411';
  END IF;
  hard := operation IN ('suspend','deactivate');
  IF hard THEN
    SELECT EXISTS (SELECT FROM public.fixly_provider_commitments(provider_id::text)) INTO active_bookings;
    IF active_bookings AND override_reason IS NULL THEN
      RAISE EXCEPTION 'Provider has active bookings' USING ERRCODE = 'FA412';
    END IF;
    IF override_reason IS NOT NULL AND NOT active_bookings THEN
      RAISE EXCEPTION 'Emergency action requires active bookings' USING ERRCODE = 'FA413';
    END IF;
    IF override_reason IS NOT NULL AND NOT EXISTS (
      SELECT FROM public."ProviderEmergencyActivation" WHERE enabled FOR SHARE
    ) THEN
      RAISE EXCEPTION 'Emergency action is disabled' USING ERRCODE = 'FA414';
    END IF;
  END IF;

  INSERT INTO public."ProviderModerationEvent"
    ("commandId","providerId","actorId",action,reason,"overrideReason","previousState",state,revision)
  VALUES (command_id,provider_id::text,staff_id,operation,reason_text,override_reason,
          account."providerModerationState",next_state,expected_revision + 1)
  ON CONFLICT ("commandId") DO NOTHING;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Command identifier already used' USING ERRCODE = 'FA409';
  END IF;
  UPDATE public."User" SET
    "providerModerationState" = next_state, "providerModerationRevision" = expected_revision + 1,
    "providerStateBeforeDeactivation" = CASE WHEN operation = 'deactivate' THEN account."providerModerationState" END,
    "providerRestrictedBeforeSuspension" = CASE
      WHEN operation = 'suspend' THEN account."providerModerationState" = 'RESTRICTED'
      WHEN operation = 'unsuspend' THEN false ELSE account."providerRestrictedBeforeSuspension" END,
    "providerPeerSanctionedAt" = CASE WHEN operation IN ('restrict','suspend','deactivate')
      THEN clock_timestamp() ELSE account."providerPeerSanctionedAt" END,
    "providerLocationEpoch" = account."providerLocationEpoch" + hard::int,
    "tokenVersion" = account."tokenVersion" + hard::int
  WHERE id = provider_id::text;
  INSERT INTO public."ProviderModerationDelivery" ("commandId","recipientId",audience)
    VALUES (command_id,provider_id::text,'provider');
  IF hard AND override_reason IS NOT NULL THEN
    INSERT INTO public."ProviderModerationFollowUp" ("commandId","bookingId","requestId")
      SELECT command_id,"bookingId","requestId" FROM public.fixly_provider_commitments(provider_id::text);
    INSERT INTO public."ProviderModerationDelivery" ("commandId","recipientId",audience)
      SELECT DISTINCT command_id,j."customerId",'customer'
      FROM public."ProviderModerationFollowUp" f JOIN public."Job" j ON j.id = f."bookingId"
      WHERE f."commandId" = command_id;
    INSERT INTO public."ProviderModerationDelivery" ("commandId","recipientId",audience)
      SELECT command_id,s."userId",'staff' FROM public."AdminStaff" s JOIN public."User" u ON u.id = s."userId"
      WHERE s.enabled AND u.role = 'ADMIN' AND u."isVerified"
        AND (s."userId" = staff_id OR s.permissions @> ARRAY['admin:access','providers:moderation:read'])
        AND EXISTS (SELECT FROM public."ProviderModerationFollowUp" WHERE "commandId" = command_id);
  END IF;
  RETURN jsonb_build_object('state', next_state, 'revision', expected_revision + 1, 'eventId', command_id)
      || CASE WHEN override_reason IS NOT NULL THEN jsonb_build_object('caseId', command_id) ELSE '{}'::jsonb END;
END;
$$;
REVOKE ALL ON FUNCTION public.fixly_admin_provider_moderation(text,text,uuid,text,integer,uuid,text,text,integer) FROM PUBLIC;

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

  IF operation = 'result' THEN
    SELECT "providerInterviewerId" INTO interviewer_peer
    FROM public."ProviderInterview" WHERE "providerId" = provider_id;
  END IF;
  -- Lock the peer's role and moderation before locking profiles.
  IF operation IN ('schedule', 'reschedule', 'result') AND interviewer_peer <> provider_id THEN
    SELECT "id" INTO eligible_peer_id FROM public."User"
    WHERE "id" = interviewer_peer AND "role" = 'PROVIDER' AND "providerModerationState" = 'ACTIVE' FOR SHARE;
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
    previous_snapshot := (to_jsonb(interview) - 'peerAppointmentAt') || jsonb_build_object(
      'scheduledAt', interview."scheduledAt" AT TIME ZONE 'UTC',
      'reviewedAt', interview."reviewedAt" AT TIME ZONE 'UTC',
      'createdAt', interview."createdAt" AT TIME ZONE 'UTC',
      'updatedAt', interview."updatedAt" AT TIME ZONE 'UTC',
      'reschedulingRequired', interview.status = 'SCHEDULED' AND EXISTS (
        SELECT FROM public."User" peer_account WHERE peer_account.id = interview."providerInterviewerId"
          AND (peer_account."providerModerationState" <> 'ACTIVE' OR
               peer_account."providerPeerSanctionedAt" IS NOT NULL
               AND (interview."peerAppointmentAt" IS NULL
                 OR peer_account."providerPeerSanctionedAt" >= interview."peerAppointmentAt"))
      ));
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
    IF COALESCE((previous_snapshot->>'reschedulingRequired')::boolean, false) THEN
      RETURN jsonb_build_object('error', 'INTERVIEWER_INELIGIBLE');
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
    IF eligible_peer_id IS NULL OR interview."providerInterviewerId" IS DISTINCT FROM eligible_peer_id THEN
      RETURN jsonb_build_object('error', 'INTERVIEWER_INELIGIBLE');
    END IF;
    PERFORM 1 FROM public."ProviderSkill" candidate
    JOIN public."ProviderSkill" peer ON peer."categoryId" = candidate."categoryId"
    WHERE candidate."providerId" = provider_id AND peer."providerId" = eligible_peer_id
      AND peer."verificationStatus" = 'APPROVED'
      AND candidate."removedAt" IS NULL AND peer."removedAt" IS NULL
    ORDER BY candidate."categoryId" LIMIT 1 FOR SHARE OF candidate, peer;
    IF NOT FOUND THEN RETURN jsonb_build_object('error', 'INTERVIEWER_INELIGIBLE'); END IF;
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
       "providerInterviewerId", "createdAt", "updatedAt", "peerAppointmentAt")
    VALUES (gen_random_uuid()::text, provider_id, appointment, meeting, 'SCHEDULED',
      interviewer_admin, interviewer_peer, event_time, event_time, clock_timestamp())
    ON CONFLICT ("providerId") DO UPDATE SET "scheduledAt" = appointment, "meetingUrl" = meeting,
      "status" = 'SCHEDULED', "peerAppointmentAt" = EXCLUDED."peerAppointmentAt", "adminInterviewerId" = interviewer_admin, "providerInterviewerId" = interviewer_peer,
      "attempt" = i."attempt" + CASE WHEN event = 'RETRIED' THEN 1 ELSE 0 END,
      "notes" = NULL, "reviewedBy" = NULL, "reviewedAt" = NULL, "updatedAt" = event_time,
      "revision" = i."revision" + 1
    WHERE expected_revision IS NULL OR i."revision" = expected_revision
    RETURNING * INTO interview;
  END IF;

  IF NOT FOUND THEN RETURN jsonb_build_object('error', 'INTERVIEW_STALE_REVISION'); END IF;
  current_snapshot := (to_jsonb(interview) - 'peerAppointmentAt') || jsonb_build_object(
    'scheduledAt', interview."scheduledAt" AT TIME ZONE 'UTC',
    'reviewedAt', interview."reviewedAt" AT TIME ZONE 'UTC',
    'createdAt', interview."createdAt" AT TIME ZONE 'UTC',
    'updatedAt', interview."updatedAt" AT TIME ZONE 'UTC',
      'reschedulingRequired', interview.status = 'SCHEDULED' AND EXISTS (
        SELECT FROM public."User" peer_account WHERE peer_account.id = interview."providerInterviewerId"
          AND (peer_account."providerModerationState" <> 'ACTIVE' OR
               peer_account."providerPeerSanctionedAt" IS NOT NULL
               AND (interview."peerAppointmentAt" IS NULL
                 OR peer_account."providerPeerSanctionedAt" >= interview."peerAppointmentAt"))
      ));
  INSERT INTO public."ProviderInterviewAudit"
    ("id", "providerId", "action", "reason", "adminStaffId", "adminEmail", "previous", "current", "createdAt")
  VALUES (gen_random_uuid()::text, provider_id, event, rationale, staff_id, staff_email,
    previous_snapshot, current_snapshot, event_time);
  RETURN jsonb_build_object('interview', current_snapshot);
END;
$$;

CREATE OR REPLACE FUNCTION public.fixly_admin_provider_skill_assessment(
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

  -- Lock the peer's role and moderation before locking profiles.
  IF operation IN ('schedule', 'reschedule', 'result') AND interviewer_peer <> provider_id THEN
    SELECT "id" INTO eligible_peer_id FROM public."User"
    WHERE "id" = interviewer_peer AND "role" = 'PROVIDER' AND "providerModerationState" = 'ACTIVE' FOR SHARE;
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
                    JOIN public."User" u ON u.id = p."userId" AND u.role = 'PROVIDER' AND u."providerModerationState" = 'ACTIVE'
                    WHERE peer."categoryId" = skill."categoryId" AND peer."providerId" <> provider_id
                      AND peer."verificationStatus" = 'APPROVED' AND peer."removedAt" IS NULL));
  END IF;

  IF operation IN ('schedule', 'reschedule', 'result') THEN
    SELECT * INTO interview FROM public."ProviderSkillAssessment" WHERE "skillId" = skill_id FOR UPDATE;
  ELSE
    SELECT * INTO interview FROM public."ProviderSkillAssessment" WHERE "skillId" = skill_id;
  END IF;
  IF FOUND THEN
    previous_snapshot := (to_jsonb(interview) - 'peerAppointmentAt') || jsonb_build_object(
      'scheduledAt', interview."scheduledAt" AT TIME ZONE 'UTC',
      'reviewedAt', interview."reviewedAt" AT TIME ZONE 'UTC',
      'createdAt', interview."createdAt" AT TIME ZONE 'UTC',
      'updatedAt', interview."updatedAt" AT TIME ZONE 'UTC',
      'reschedulingRequired', interview.status = 'SCHEDULED' AND EXISTS (
        SELECT FROM public."User" peer_account WHERE peer_account.id = interview."providerInterviewerId"
          AND (peer_account."providerModerationState" <> 'ACTIVE' OR
               peer_account."providerPeerSanctionedAt" IS NOT NULL
               AND (interview."peerAppointmentAt" IS NULL
                 OR peer_account."providerPeerSanctionedAt" >= interview."peerAppointmentAt"))
      ));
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
    IF COALESCE((previous_snapshot->>'reschedulingRequired')::boolean, false) THEN
      RETURN jsonb_build_object('error', 'INTERVIEWER_INELIGIBLE');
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
       "providerInterviewerId", "createdAt", "updatedAt", "peerAppointmentAt")
    VALUES (gen_random_uuid()::text, skill_id, appointment, meeting, 'SCHEDULED',
      interviewer_admin, interviewer_peer, event_time, event_time, clock_timestamp())
    ON CONFLICT ("skillId") DO UPDATE SET "scheduledAt" = appointment, "meetingUrl" = meeting,
      "status" = 'SCHEDULED', "peerAppointmentAt" = EXCLUDED."peerAppointmentAt", "adminInterviewerId" = interviewer_admin, "providerInterviewerId" = interviewer_peer,
      "attempt" = i."attempt" + CASE WHEN event = 'RESCHEDULED' THEN 0 ELSE 1 END,
      "notes" = NULL, "reviewedBy" = NULL, "reviewedAt" = NULL, "updatedAt" = event_time,
      "revision" = i."revision" + 1
    WHERE expected_revision IS NULL OR i."revision" = expected_revision
    RETURNING * INTO interview;
  END IF;

  IF NOT FOUND THEN RETURN jsonb_build_object('error', 'INTERVIEW_STALE_REVISION'); END IF;
  current_snapshot := (to_jsonb(interview) - 'peerAppointmentAt') || jsonb_build_object(
    'scheduledAt', interview."scheduledAt" AT TIME ZONE 'UTC',
    'reviewedAt', interview."reviewedAt" AT TIME ZONE 'UTC',
    'createdAt', interview."createdAt" AT TIME ZONE 'UTC',
    'updatedAt', interview."updatedAt" AT TIME ZONE 'UTC',
      'reschedulingRequired', interview.status = 'SCHEDULED' AND EXISTS (
        SELECT FROM public."User" peer_account WHERE peer_account.id = interview."providerInterviewerId"
          AND (peer_account."providerModerationState" <> 'ACTIVE' OR
               peer_account."providerPeerSanctionedAt" IS NOT NULL
               AND (interview."peerAppointmentAt" IS NULL
                 OR peer_account."providerPeerSanctionedAt" >= interview."peerAppointmentAt"))
      ));
  INSERT INTO public."ProviderApprovalAudit"
    ("id", "providerId", "skillId", "action", "reason", "adminStaffId", "adminEmail", "previous", "current", "createdAt")
  VALUES (gen_random_uuid()::text, provider_id, skill_id, 'ASSESSMENT_' || event, rationale, staff_id, staff_email,
    previous_snapshot, current_snapshot, event_time);
  RETURN jsonb_build_object('assessment', CASE WHEN interview.status <> 'SCHEDULED'
    THEN current_snapshot || '{"meetingUrl":null}'::jsonb ELSE current_snapshot END);
END;
$$;

CREATE FUNCTION public.fixly_admin_provider_moderation(
  session_digest text, staff_id text, provider_id uuid, operation text,
  expected_revision integer, command_id uuid, reason_text text, emergency_override boolean,
  override_reason text, page_number integer
) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
BEGIN
  IF emergency_override IS NULL OR emergency_override <> (override_reason IS NOT NULL) THEN
    RAISE EXCEPTION 'Invalid emergency fields' USING ERRCODE = '22023';
  END IF;
  RETURN public.fixly_admin_provider_moderation(session_digest, staff_id, provider_id, operation,
    expected_revision, command_id, reason_text, override_reason, page_number);
END;
$$;
REVOKE ALL ON FUNCTION public.fixly_admin_provider_moderation(text,text,uuid,text,integer,uuid,text,boolean,text,integer) FROM PUBLIC;

CREATE FUNCTION public.fixly_admin_emergency_follow_ups(
  session_digest text, staff_id text, provider_id uuid, booking_id uuid, page_number integer
) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp SET TimeZone = 'UTC' AS $$
BEGIN
  IF NOT COALESCE(page_number BETWEEN 1 AND 1000, false) THEN
    RAISE EXCEPTION 'Invalid follow-up page' USING ERRCODE = '22023';
  END IF;
  PERFORM 1 FROM public."AdminSession" s
    JOIN public."AdminStaff" a ON a."userId" = s."staffId"
    JOIN public."User" u ON u.id = a."userId"
    WHERE s.digest = session_digest AND s."staffId" = staff_id
      AND s."idleExpiresAt" > clock_timestamp() AND s."expiresAt" > clock_timestamp()
      AND a.enabled AND u.role = 'ADMIN' AND u."isVerified" FOR SHARE OF s, a, u;
  IF NOT FOUND OR NOT EXISTS (
    SELECT FROM public."AdminSession" WHERE digest = session_digest AND "staffId" = staff_id
      AND "idleExpiresAt" > clock_timestamp() AND "expiresAt" > clock_timestamp()
  ) THEN RAISE EXCEPTION 'Admin session required' USING ERRCODE = 'FA401'; END IF;
  IF NOT EXISTS (SELECT FROM public."AdminStaff" WHERE "userId" = staff_id
    AND permissions @> ARRAY['admin:access','providers:moderation:read']) THEN
    RAISE EXCEPTION 'Moderation read access required' USING ERRCODE = 'FA403';
  END IF;
  RETURN (
    WITH cases AS MATERIALIZED (
      SELECT e."commandId" AS "caseId", e."providerId", e.action, e."previousState", e.state, e.revision, e."createdAt"
      FROM public."ProviderModerationEvent" e
      WHERE (provider_id IS NULL OR e."providerId" = provider_id::text)
        AND EXISTS (SELECT FROM public."ProviderModerationFollowUp" f
          WHERE f."commandId" = e."commandId" AND (booking_id IS NULL OR f."bookingId" = booking_id::text))
    ), page AS (
      SELECT * FROM cases ORDER BY "createdAt" DESC, "caseId" DESC LIMIT 20 OFFSET (page_number - 1) * 20
    )
    SELECT jsonb_build_object('page', page_number, 'pageSize', 20, 'total', (SELECT count(*) FROM cases),
      'items', COALESCE(jsonb_agg(to_jsonb(p) || jsonb_build_object(
        'affectedBookings', (SELECT jsonb_agg(jsonb_build_object('bookingId', f."bookingId", 'requestId', f."requestId")
          ORDER BY f."bookingId") FROM public."ProviderModerationFollowUp" f WHERE f."commandId" = p."caseId"),
        'deliveries', (SELECT COALESCE(jsonb_agg(jsonb_build_object(
          'deliveryId', d."deliveryId", 'audience', d.audience, 'attempts', d.attempts,
          'status', CASE WHEN d."deliveredAt" IS NOT NULL THEN 'delivered'
            WHEN d."suppressedAt" IS NOT NULL THEN 'suppressed'
            WHEN d."claimToken" IS NOT NULL AND d."nextAttemptAt" > clock_timestamp() THEN 'sending'
            WHEN d.attempts > 0 THEN 'retrying' ELSE 'pending' END,
          'deliveredAt', d."deliveredAt") ORDER BY d.audience, d."deliveryId"), '[]'::jsonb)
          FROM public."ProviderModerationDelivery" d WHERE d."commandId" = p."caseId")
      ) ORDER BY p."createdAt" DESC, p."caseId" DESC), '[]'::jsonb))
    FROM page p
  );
END;
$$;
REVOKE ALL ON FUNCTION public.fixly_admin_emergency_follow_ups(text,text,uuid,uuid,integer) FROM PUBLIC;

ALTER TABLE public."ProviderModerationDelivery" ADD COLUMN "suppressedAt" timestamptz(6);
CREATE FUNCTION public.fixly_claim_provider_notice(token uuid) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  delivery public."ProviderModerationDelivery"%ROWTYPE;
  notice jsonb;
BEGIN
  SELECT * INTO delivery FROM public."ProviderModerationDelivery" d
  WHERE d."deliveredAt" IS NULL AND d."suppressedAt" IS NULL AND d."nextAttemptAt" <= clock_timestamp()
  ORDER BY d."nextAttemptAt", d."deliveryId" LIMIT 1 FOR UPDATE SKIP LOCKED;
  IF NOT FOUND THEN RETURN NULL; END IF;
  -- Staff notices require current discovery access. Action-only operators already have a case reference.
  SELECT jsonb_build_object('deliveryId', delivery."deliveryId", 'commandId', delivery."commandId",
    'audience', delivery.audience, 'email', u.email, 'attempts', delivery.attempts + 1,
    'providerId', CASE WHEN delivery.audience = 'staff' THEN e."providerId" END,
    'state', CASE WHEN delivery.audience = 'provider' THEN e.state END)
    INTO notice FROM public."User" u JOIN public."ProviderModerationEvent" e ON e."commandId" = delivery."commandId"
    WHERE u.id = delivery."recipientId" AND (delivery.audience <> 'staff' OR (
      u.role = 'ADMIN' AND u."isVerified" AND EXISTS (
        SELECT FROM public."AdminStaff" a WHERE a."userId" = u.id AND a.enabled
          AND a.permissions @> ARRAY['admin:access','providers:moderation:read']
      )
    ));
  UPDATE public."ProviderModerationDelivery"
  SET attempts = attempts + 1,
      "claimToken" = CASE WHEN notice IS NOT NULL THEN token::text END,
      "suppressedAt" = CASE WHEN notice IS NULL THEN clock_timestamp() END,
      "nextAttemptAt" = clock_timestamp() + interval '2 minutes'
  WHERE "deliveryId" = delivery."deliveryId";
  RETURN COALESCE(notice, '{"suppressed":true}'::jsonb);
END;
$$;

CREATE FUNCTION public.fixly_finish_provider_notice(delivery_id uuid, token uuid, sent boolean) RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
BEGIN
  UPDATE public."ProviderModerationDelivery"
  SET "claimToken" = NULL, "deliveredAt" = CASE WHEN sent THEN clock_timestamp() END,
      "nextAttemptAt" = CASE WHEN sent THEN "nextAttemptAt"
        ELSE clock_timestamp() + make_interval(mins => least(60, 1 << least(attempts - 1, 6))) END
  WHERE "deliveryId" = delivery_id AND "claimToken" = token::text
    AND "deliveredAt" IS NULL AND "suppressedAt" IS NULL AND "nextAttemptAt" > clock_timestamp();
  RETURN FOUND;
END;
$$;
REVOKE ALL ON FUNCTION public.fixly_claim_provider_notice(uuid), public.fixly_finish_provider_notice(uuid,uuid,boolean) FROM PUBLIC;

CREATE FUNCTION public.fixly_guard_commitment_write() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  old_provider text;
  new_provider text;
  old_customer text;
  new_customer text;
  acquiring boolean := false;
  new_state public."ProviderModerationState";
BEGIN
  IF TG_TABLE_NAME = 'Job' THEN
    IF TG_OP <> 'INSERT' THEN old_provider := OLD."providerId"; old_customer := OLD."customerId"; END IF;
    IF TG_OP <> 'DELETE' THEN new_provider := NEW."providerId"; new_customer := NEW."customerId"; END IF;
    acquiring := TG_OP = 'INSERT' OR (TG_OP = 'UPDATE' AND (
      (OLD."providerId", OLD."customerId", OLD."requestId", OLD."acceptedBidId") IS DISTINCT FROM
      (NEW."providerId", NEW."customerId", NEW."requestId", NEW."acceptedBidId")
      OR (OLD.status = 'COMPLETED' AND NEW.status <> 'COMPLETED')
      OR (OLD.status = 'DISPUTED' AND NEW.status IN ('CONFIRMED','IN_PROGRESS')
        AND EXISTS (SELECT FROM public."Dispute" WHERE "jobId" = OLD.id)
        AND NOT EXISTS (SELECT FROM public."Dispute" WHERE "jobId" = OLD.id AND status <> 'RESOLVED'))
    ));
  ELSIF TG_TABLE_NAME = 'Bid' THEN
    IF TG_OP <> 'INSERT' THEN
      old_provider := OLD."providerId";
      SELECT "customerId" INTO old_customer FROM public."RepairRequest" WHERE id = OLD."requestId";
    END IF;
    IF TG_OP <> 'DELETE' THEN
      new_provider := NEW."providerId";
      SELECT "customerId" INTO new_customer FROM public."RepairRequest" WHERE id = NEW."requestId";
    END IF;
    acquiring := TG_OP <> 'DELETE' AND NEW.status IN ('PENDING','ACCEPTED') AND (
      TG_OP = 'INSERT' OR (OLD."providerId", OLD."requestId", OLD.status) IS DISTINCT FROM
      (NEW."providerId", NEW."requestId", NEW.status) OR (NEW.status = 'PENDING' AND
        (OLD.price, OLD."etaMinutes", OLD.note) IS DISTINCT FROM (NEW.price, NEW."etaMinutes", NEW.note)));
  ELSIF TG_TABLE_NAME = 'RepairRequest' THEN
    old_customer := OLD."customerId";
    new_customer := NEW."customerId";
    SELECT "providerId" INTO new_provider FROM public."Job" WHERE "requestId" = OLD.id;
    acquiring := new_provider IS NOT NULL AND old_customer IS DISTINCT FROM new_customer;
  ELSE
    IF TG_OP <> 'INSERT' THEN
      SELECT "providerId", "customerId" INTO old_provider, old_customer FROM public."Job" WHERE id = OLD."jobId";
    END IF;
    IF TG_OP <> 'DELETE' THEN
      SELECT "providerId", "customerId" INTO new_provider, new_customer FROM public."Job" WHERE id = NEW."jobId";
    END IF;
    acquiring := new_provider IS NOT NULL AND NEW.status <> 'RESOLVED' AND
      (TG_OP = 'INSERT' OR OLD.status = 'RESOLVED' OR OLD."jobId" IS DISTINCT FROM NEW."jobId");
  END IF;
  PERFORM id FROM public."User" WHERE id IN (old_provider, new_provider, old_customer, new_customer)
    ORDER BY id COLLATE "C" FOR SHARE;
  IF acquiring THEN
    SELECT "providerModerationState" INTO new_state FROM public."User" WHERE id = new_provider AND role = 'PROVIDER';
    IF new_state IS DISTINCT FROM 'ACTIVE' THEN
      RAISE EXCEPTION 'Provider unavailable' USING ERRCODE = '23514';
    END IF;
  ELSIF TG_TABLE_NAME = 'Job' AND TG_OP = 'UPDATE' THEN
    SELECT "providerModerationState" INTO new_state FROM public."User" WHERE id = new_provider;
    IF new_state IN ('SUSPENDED','DEACTIVATED') THEN
      RAISE EXCEPTION 'Provider unavailable' USING ERRCODE = '23514';
    END IF;
  END IF;
  IF TG_OP = 'DELETE' THEN RETURN OLD; END IF;
  RETURN NEW;
END;
$$;
REVOKE ALL ON FUNCTION public.fixly_guard_commitment_write() FROM PUBLIC;

DROP TRIGGER provider_moderation_job ON public."Job";
CREATE TRIGGER provider_moderation_job BEFORE INSERT OR DELETE OR UPDATE OF
  id, "requestId", "acceptedBidId", "providerId", "customerId", status, "journeyStage" ON public."Job"
  FOR EACH ROW EXECUTE FUNCTION public.fixly_guard_commitment_write();
CREATE TRIGGER provider_moderation_bid BEFORE INSERT OR DELETE OR UPDATE OF id, "requestId", "providerId", status, price, "etaMinutes", note ON public."Bid"
  FOR EACH ROW EXECUTE FUNCTION public.fixly_guard_commitment_write();
CREATE TRIGGER provider_moderation_request BEFORE UPDATE OF "customerId", status ON public."RepairRequest"
  FOR EACH ROW EXECUTE FUNCTION public.fixly_guard_commitment_write();
CREATE TRIGGER provider_moderation_dispute BEFORE INSERT OR DELETE OR UPDATE OF "jobId", status ON public."Dispute"
  FOR EACH ROW EXECUTE FUNCTION public.fixly_guard_commitment_write();

CREATE FUNCTION public.fixly_check_commitment_links() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  old_id text;
  new_id text;
  old_bid_id text;
BEGIN
  IF TG_TABLE_NAME = 'Job' AND TG_OP <> 'INSERT' THEN old_bid_id := OLD."acceptedBidId"; END IF;
  IF TG_OP <> 'INSERT' THEN old_id := OLD.id; END IF;
  IF TG_OP <> 'DELETE' THEN new_id := NEW.id; END IF;
  IF EXISTS (
    SELECT FROM public."Job" j
    LEFT JOIN public."Bid" b ON b.id = j."acceptedBidId"
    LEFT JOIN public."RepairRequest" r ON r.id = j."requestId"
    LEFT JOIN public."User" p ON p.id = j."providerId"
    LEFT JOIN public."User" c ON c.id = j."customerId"
    WHERE (CASE TG_TABLE_NAME WHEN 'Job' THEN j.id WHEN 'Bid' THEN j."acceptedBidId" ELSE j."requestId" END)
      IN (old_id, new_id)
      AND (b."providerId" IS DISTINCT FROM j."providerId" OR b."requestId" IS DISTINCT FROM j."requestId"
        OR b.status IS DISTINCT FROM 'ACCEPTED' OR r."customerId" IS DISTINCT FROM j."customerId"
        OR p.role IS DISTINCT FROM 'PROVIDER' OR c.role IS DISTINCT FROM 'CUSTOMER')
  ) OR EXISTS (
    SELECT FROM public."Bid" b WHERE b.status = 'ACCEPTED'
      AND (b.id = old_bid_id OR (TG_TABLE_NAME = 'Bid' AND b.id IN (old_id, new_id)))
      AND NOT EXISTS (SELECT FROM public."Job" j WHERE j."acceptedBidId" = b.id)
  ) THEN
    RAISE EXCEPTION 'Inconsistent booking commitment' USING ERRCODE = '23514';
  END IF;
  RETURN NULL;
END;
$$;
REVOKE ALL ON FUNCTION public.fixly_check_commitment_links() FROM PUBLIC;
CREATE CONSTRAINT TRIGGER provider_commitment_job_links AFTER INSERT OR UPDATE OR DELETE ON public."Job"
  DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION public.fixly_check_commitment_links();
CREATE CONSTRAINT TRIGGER provider_commitment_bid_links AFTER INSERT OR UPDATE ON public."Bid"
  DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION public.fixly_check_commitment_links();
CREATE CONSTRAINT TRIGGER provider_commitment_request_links AFTER UPDATE ON public."RepairRequest"
  DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION public.fixly_check_commitment_links();

CREATE FUNCTION public.fixly_guard_commitment_identity() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
BEGIN
  IF NEW.role IS DISTINCT FROM OLD.role AND EXISTS (
    SELECT FROM public."Job" WHERE OLD.id IN ("providerId", "customerId")
  ) THEN
    RAISE EXCEPTION 'Booking participant role is protected' USING ERRCODE = '23514';
  END IF;
  IF OLD.role = 'PROVIDER' AND NEW."tokenVersion" < OLD."tokenVersion" THEN
    RAISE EXCEPTION 'Provider token version cannot decrease' USING ERRCODE = '23514';
  END IF;
  RETURN NEW;
END;
$$;
REVOKE ALL ON FUNCTION public.fixly_guard_commitment_identity() FROM PUBLIC;
CREATE TRIGGER provider_commitment_identity BEFORE UPDATE OF role, "tokenVersion" ON public."User"
  FOR EACH ROW EXECUTE FUNCTION public.fixly_guard_commitment_identity();

COMMIT;
