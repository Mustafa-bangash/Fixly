BEGIN;
CREATE TYPE public."ProviderModerationState" AS ENUM ('ACTIVE','RESTRICTED','SUSPENDED','DEACTIVATED');
ALTER TABLE public."User"
  ADD COLUMN "providerModerationState" public."ProviderModerationState" NOT NULL DEFAULT 'ACTIVE',
  ADD COLUMN "providerModerationRevision" integer NOT NULL DEFAULT 0,
  ADD COLUMN "providerRestrictedBeforeSuspension" boolean NOT NULL DEFAULT false,
  ADD COLUMN "providerStateBeforeDeactivation" public."ProviderModerationState",
  ADD COLUMN "providerPeerSanctionedAt" timestamptz(6),
  ADD COLUMN "providerLocationEpoch" integer NOT NULL DEFAULT 0,
  ADD CONSTRAINT provider_moderation_valid CHECK (
    "providerModerationRevision" >= 0 AND "providerLocationEpoch" BETWEEN 0 AND "providerModerationRevision"
    AND ("providerModerationState" = 'DEACTIVATED') = ("providerStateBeforeDeactivation" IS NOT NULL)
    AND "providerStateBeforeDeactivation" IS DISTINCT FROM 'DEACTIVATED'
    AND (NOT "providerRestrictedBeforeSuspension" OR "providerModerationState" = 'SUSPENDED'
         OR "providerStateBeforeDeactivation" IS NOT DISTINCT FROM 'SUSPENDED')
    AND (role = 'PROVIDER' OR ("providerModerationState" = 'ACTIVE' AND "providerModerationRevision" = 0
         AND "providerPeerSanctionedAt" IS NULL)));
ALTER TABLE public."BookingLiveLocation" ADD COLUMN "providerEpoch" integer NOT NULL DEFAULT 0;
CREATE TABLE public."ProviderModerationEvent" (
  "commandId" uuid PRIMARY KEY, "providerId" text NOT NULL, "actorId" text NOT NULL,
  action text NOT NULL, reason text NOT NULL, "overrideReason" text,
  "previousState" public."ProviderModerationState" NOT NULL, state public."ProviderModerationState" NOT NULL,
  revision integer NOT NULL, "createdAt" timestamptz(6) NOT NULL DEFAULT clock_timestamp()
);
CREATE UNIQUE INDEX "ProviderModerationEvent_providerId_revision_key" ON public."ProviderModerationEvent" ("providerId", revision);
CREATE TABLE public."ProviderModerationFollowUp" (
  "commandId" uuid NOT NULL REFERENCES public."ProviderModerationEvent" ("commandId") ON UPDATE CASCADE ON DELETE RESTRICT,
  "bookingId" text NOT NULL, "requestId" text NOT NULL, PRIMARY KEY ("commandId", "bookingId")
);
CREATE TABLE public."ProviderModerationDelivery" (
  "commandId" uuid NOT NULL REFERENCES public."ProviderModerationEvent" ("commandId") ON UPDATE CASCADE ON DELETE RESTRICT,
  "deliveryId" uuid NOT NULL DEFAULT gen_random_uuid(),
  "recipientId" text NOT NULL, audience text NOT NULL CHECK (audience IN ('provider','customer','staff')),
  attempts integer NOT NULL DEFAULT 0, "claimToken" text, "nextAttemptAt" timestamptz(6) NOT NULL DEFAULT clock_timestamp(),
  "deliveredAt" timestamptz(6), PRIMARY KEY ("commandId", "recipientId", audience)
);
CREATE UNIQUE INDEX "ProviderModerationDelivery_deliveryId_key" ON public."ProviderModerationDelivery" ("deliveryId");
CREATE INDEX "ProviderModerationDelivery_nextAttemptAt_idx" ON public."ProviderModerationDelivery" ("nextAttemptAt");
REVOKE ALL ON public."ProviderModerationEvent", public."ProviderModerationFollowUp", public."ProviderModerationDelivery" FROM PUBLIC;
CREATE TRIGGER provider_moderation_event_immutable BEFORE UPDATE OR DELETE OR TRUNCATE ON public."ProviderModerationEvent"
FOR EACH STATEMENT EXECUTE FUNCTION public.fixly_reject_interview_audit_mutation();
CREATE TRIGGER provider_moderation_follow_up_immutable BEFORE UPDATE OR DELETE OR TRUNCATE ON public."ProviderModerationFollowUp"
FOR EACH STATEMENT EXECUTE FUNCTION public.fixly_reject_interview_audit_mutation();

CREATE FUNCTION public.fixly_admin_provider_moderation(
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
  unsafe_reason_pattern constant text := U&'[[:cntrl:]\00AD\061C\200B-\200F\202A-\202E\2060-\206F\FEFF]';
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
       NOT COALESCE(length(reason_text) BETWEEN 3 AND 1000 AND reason_text !~ unsafe_reason_pattern
                    AND reason_text = btrim(reason_text), false) OR
       (override_reason IS NOT NULL AND (operation NOT IN ('suspend','deactivate')
         OR length(override_reason) NOT BETWEEN 3 AND 1000 OR override_reason ~ unsafe_reason_pattern
         OR override_reason <> btrim(override_reason))))) THEN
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
    RETURN jsonb_build_object('state', event.state, 'revision', event.revision, 'eventId', command_id);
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
  IF hard AND override_reason IS NULL AND EXISTS (
    SELECT FROM public."Job" WHERE "providerId" = provider_id::text AND status IN ('CONFIRMED','IN_PROGRESS')
  ) THEN
    RAISE EXCEPTION 'Provider has active bookings' USING ERRCODE = 'FA412';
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
      SELECT command_id,id,"requestId" FROM public."Job"
      WHERE "providerId" = provider_id::text AND status IN ('CONFIRMED','IN_PROGRESS');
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
  RETURN jsonb_build_object('state', next_state, 'revision', expected_revision + 1, 'eventId', command_id);
END;
$$;
REVOKE ALL ON FUNCTION public.fixly_admin_provider_moderation(text,text,uuid,text,integer,uuid,text,text,integer) FROM PUBLIC;

CREATE FUNCTION public.fixly_guard_provider_moderation_fields() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog, pg_temp AS $$
BEGIN
  IF EXISTS (
    SELECT FROM pg_catalog.pg_proc p JOIN pg_catalog.pg_roles r ON r.oid = p.proowner
    WHERE p.oid = 'public.fixly_admin_provider_moderation(text,text,uuid,text,integer,uuid,text,text,integer)'::regprocedure
      AND r.rolname = current_user
  ) THEN RETURN NEW; END IF;
  IF (TG_OP = 'INSERT' AND (
      NEW."providerModerationRevision" <> 0 OR NEW."providerModerationState" <> 'ACTIVE'
      OR NEW."providerPeerSanctionedAt" IS NOT NULL))
     OR (TG_OP = 'UPDATE' AND (
      NEW."providerModerationState", NEW."providerModerationRevision", NEW."providerRestrictedBeforeSuspension",
      NEW."providerStateBeforeDeactivation", NEW."providerPeerSanctionedAt", NEW."providerLocationEpoch")
      IS DISTINCT FROM (
      OLD."providerModerationState", OLD."providerModerationRevision", OLD."providerRestrictedBeforeSuspension",
      OLD."providerStateBeforeDeactivation", OLD."providerPeerSanctionedAt", OLD."providerLocationEpoch")) THEN
    RAISE EXCEPTION 'Moderation fields are protected' USING ERRCODE = '42501';
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER provider_moderation_fields BEFORE INSERT OR UPDATE OF "providerModerationState",
  "providerModerationRevision", "providerRestrictedBeforeSuspension", "providerStateBeforeDeactivation",
  "providerPeerSanctionedAt", "providerLocationEpoch" ON public."User"
FOR EACH ROW EXECUTE FUNCTION public.fixly_guard_provider_moderation_fields();
REVOKE ALL ON FUNCTION public.fixly_guard_provider_moderation_fields() FROM PUBLIC;

CREATE FUNCTION public.fixly_lock_provider_marketplace(provider_id text, version integer, write_user boolean)
RETURNS public."ProviderModerationState"
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  provider_state public."ProviderModerationState";
BEGIN
  IF write_user THEN
    SELECT "providerModerationState" INTO provider_state FROM public."User"
      WHERE id = provider_id AND role = 'PROVIDER' AND (version IS NULL OR "tokenVersion" = version)
      FOR NO KEY UPDATE;
  ELSE
    SELECT "providerModerationState" INTO provider_state FROM public."User"
      WHERE id = provider_id AND role = 'PROVIDER' AND (version IS NULL OR "tokenVersion" = version)
      FOR SHARE;
  END IF;
  RETURN provider_state;
END;
$$;
REVOKE ALL ON FUNCTION public.fixly_lock_provider_marketplace(text,integer,boolean) FROM PUBLIC;

CREATE FUNCTION public.fixly_guard_moderated_job() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  provider_state public."ProviderModerationState";
BEGIN
  SELECT "providerModerationState" INTO provider_state FROM public."User" WHERE id = NEW."providerId" FOR SHARE;
  IF (TG_OP = 'INSERT' AND provider_state <> 'ACTIVE') OR provider_state IN ('SUSPENDED','DEACTIVATED') THEN
    RAISE EXCEPTION 'Provider unavailable' USING ERRCODE = '23514';
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER provider_moderation_job BEFORE INSERT OR UPDATE OF status, "journeyStage", "providerId" ON public."Job"
FOR EACH ROW EXECUTE FUNCTION public.fixly_guard_moderated_job();
REVOKE ALL ON FUNCTION public.fixly_guard_moderated_job() FROM PUBLIC;

CREATE OR REPLACE VIEW public.fixly_admin_interview_peers WITH (security_barrier = true) AS
SELECT DISTINCT candidate."providerId" AS "candidateId", p."userId" AS "id", u."fullName"
FROM public."ProviderSkill" candidate
JOIN public."ProviderSkill" peer ON peer."categoryId" = candidate."categoryId"
  AND peer."verificationStatus" = 'APPROVED' AND peer."providerId" <> candidate."providerId"
JOIN public."ProviderProfile" p ON p."userId" = peer."providerId" AND p."isVerified"
JOIN public."User" u ON u."id" = p."userId" AND u."role" = 'PROVIDER' AND u."providerModerationState" = 'ACTIVE'
WHERE candidate."removedAt" IS NULL AND peer."removedAt" IS NULL;

CREATE FUNCTION public.fixly_guard_moderated_interviewer() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  peer_state public."ProviderModerationState";
  sanctioned_at timestamptz;
BEGIN
  IF NEW."providerInterviewerId" IS NULL THEN RETURN NEW; END IF;
  IF NEW.status <> 'SCHEDULED' AND
     NOT (TG_OP = 'UPDATE' AND OLD.status = 'SCHEDULED' AND NEW.status IN ('PASS','FAIL')) THEN
    RETURN NEW;
  END IF;
  SELECT "providerModerationState", "providerPeerSanctionedAt" INTO peer_state, sanctioned_at
  FROM public."User" WHERE id = NEW."providerInterviewerId" AND role = 'PROVIDER' FOR SHARE;
  IF peer_state IS DISTINCT FROM 'ACTIVE' OR
     (TG_OP = 'UPDATE' AND OLD.status = 'SCHEDULED' AND NEW.status IN ('PASS','FAIL')
      AND sanctioned_at > OLD."updatedAt" AT TIME ZONE 'UTC') THEN
    RAISE EXCEPTION 'Interviewer unavailable' USING ERRCODE = 'FI409';
  END IF;
  IF NEW.status = 'SCHEDULED' THEN
    NEW."updatedAt" := date_trunc('milliseconds', clock_timestamp() AT TIME ZONE 'UTC');
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER provider_moderation_interviewer BEFORE INSERT OR UPDATE ON public."ProviderInterview"
FOR EACH ROW EXECUTE FUNCTION public.fixly_guard_moderated_interviewer();
CREATE TRIGGER provider_moderation_assessor BEFORE INSERT OR UPDATE ON public."ProviderSkillAssessment"
FOR EACH ROW EXECUTE FUNCTION public.fixly_guard_moderated_interviewer();
REVOKE ALL ON FUNCTION public.fixly_guard_moderated_interviewer() FROM PUBLIC;

DO $$
BEGIN
  IF EXISTS (
    SELECT FROM pg_catalog.pg_class c
    CROSS JOIN LATERAL pg_catalog.aclexplode(c.relacl) acl
    WHERE c.oid IN ('public."ProviderModerationEvent"'::regclass, 'public."ProviderModerationFollowUp"'::regclass,
      'public."ProviderModerationDelivery"'::regclass) AND acl.grantee <> c.relowner
  ) OR EXISTS (
    SELECT FROM pg_catalog.pg_proc p
    CROSS JOIN LATERAL pg_catalog.aclexplode(p.proacl) acl
    WHERE p.oid IN (
      'public.fixly_admin_provider_moderation(text,text,uuid,text,integer,uuid,text,text,integer)'::regprocedure,
      'public.fixly_lock_provider_marketplace(text,integer,boolean)'::regprocedure,
      'public.fixly_guard_provider_moderation_fields()'::regprocedure,
      'public.fixly_guard_moderated_job()'::regprocedure,
      'public.fixly_guard_moderated_interviewer()'::regprocedure
    ) AND acl.grantee <> p.proowner
  ) THEN
    RAISE EXCEPTION 'Review provider moderation default privileges';
  END IF;
END;
$$;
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
    previous_snapshot := to_jsonb(interview) || jsonb_build_object(
      'scheduledAt', interview."scheduledAt" AT TIME ZONE 'UTC',
      'reviewedAt', interview."reviewedAt" AT TIME ZONE 'UTC',
      'createdAt', interview."createdAt" AT TIME ZONE 'UTC',
      'updatedAt', interview."updatedAt" AT TIME ZONE 'UTC',
      'reschedulingRequired', interview.status = 'SCHEDULED' AND EXISTS (
        SELECT FROM public."User" peer_account WHERE peer_account.id = interview."providerInterviewerId"
          AND (peer_account."providerModerationState" <> 'ACTIVE' OR
               peer_account."providerPeerSanctionedAt" > interview."updatedAt" AT TIME ZONE 'UTC')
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
    'updatedAt', interview."updatedAt" AT TIME ZONE 'UTC',
      'reschedulingRequired', interview.status = 'SCHEDULED' AND EXISTS (
        SELECT FROM public."User" peer_account WHERE peer_account.id = interview."providerInterviewerId"
          AND (peer_account."providerModerationState" <> 'ACTIVE' OR
               peer_account."providerPeerSanctionedAt" > interview."updatedAt" AT TIME ZONE 'UTC')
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
    previous_snapshot := to_jsonb(interview) || jsonb_build_object(
      'scheduledAt', interview."scheduledAt" AT TIME ZONE 'UTC',
      'reviewedAt', interview."reviewedAt" AT TIME ZONE 'UTC',
      'createdAt', interview."createdAt" AT TIME ZONE 'UTC',
      'updatedAt', interview."updatedAt" AT TIME ZONE 'UTC',
      'reschedulingRequired', interview.status = 'SCHEDULED' AND EXISTS (
        SELECT FROM public."User" peer_account WHERE peer_account.id = interview."providerInterviewerId"
          AND (peer_account."providerModerationState" <> 'ACTIVE' OR
               peer_account."providerPeerSanctionedAt" > interview."updatedAt" AT TIME ZONE 'UTC')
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
    'updatedAt', interview."updatedAt" AT TIME ZONE 'UTC',
      'reschedulingRequired', interview.status = 'SCHEDULED' AND EXISTS (
        SELECT FROM public."User" peer_account WHERE peer_account.id = interview."providerInterviewerId"
          AND (peer_account."providerModerationState" <> 'ACTIVE' OR
               peer_account."providerPeerSanctionedAt" > interview."updatedAt" AT TIME ZONE 'UTC')
      ));
  INSERT INTO public."ProviderApprovalAudit"
    ("id", "providerId", "skillId", "action", "reason", "adminStaffId", "adminEmail", "previous", "current", "createdAt")
  VALUES (gen_random_uuid()::text, provider_id, skill_id, 'ASSESSMENT_' || event, rationale, staff_id, staff_email,
    previous_snapshot, current_snapshot, event_time);
  RETURN jsonb_build_object('assessment', CASE WHEN interview.status <> 'SCHEDULED'
    THEN current_snapshot || '{"meetingUrl":null}'::jsonb ELSE current_snapshot END);
END;
$$;
COMMIT;


