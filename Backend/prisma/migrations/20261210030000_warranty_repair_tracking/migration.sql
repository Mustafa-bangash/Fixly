BEGIN;
CREATE TABLE "WarrantyRepairJourney" (
 id TEXT PRIMARY KEY, "claimId" TEXT NOT NULL UNIQUE REFERENCES "WarrantyClaim"(id) ON DELETE RESTRICT ON UPDATE CASCADE,
 "appointmentId" TEXT NOT NULL UNIQUE REFERENCES "WarrantyRevisitProposal"(id) ON DELETE RESTRICT ON UPDATE CASCADE,
 stage TEXT NOT NULL DEFAULT 'ON_THE_WAY', "journeyStartedAt" TIMESTAMPTZ(3) NOT NULL,
 "arrivedAt" TIMESTAMPTZ(3), "identityDecidedAt" TIMESTAMPTZ(3), "identityMismatchReason" TEXT, "identityMismatchDescription" TEXT,
 "startedAt" TIMESTAMPTZ(3), "serviceOutcome" "ServiceOutcome", "outcomeReportedAt" TIMESTAMPTZ(3),
 "completedAt" TIMESTAMPTZ(3), "withdrawnAt" TIMESTAMPTZ(3), "concernReason" TEXT, "concernDescription" TEXT, "concernAt" TIMESTAMPTZ(3),
 CONSTRAINT "WarrantyRepairJourney_state_check" CHECK (
  stage IN ('ON_THE_WAY','ARRIVED','IDENTITY_CONFIRMED','IDENTITY_MISMATCH','REPAIR_STARTED','SERVICE_OUTCOME','COMPLETED','WITHDRAWN')
  AND ("arrivedAt" IS NULL OR "arrivedAt" >= "journeyStartedAt")
  AND ("identityDecidedAt" IS NULL OR ("arrivedAt" IS NOT NULL AND "identityDecidedAt" >= "arrivedAt"))
  AND ("startedAt" IS NULL OR ("identityDecidedAt" IS NOT NULL AND "startedAt" >= "identityDecidedAt" AND "identityMismatchReason" IS NULL))
  AND ("serviceOutcome" IS NULL) = ("outcomeReportedAt" IS NULL)
  AND ("outcomeReportedAt" IS NULL OR ("startedAt" IS NOT NULL AND "outcomeReportedAt" >= "startedAt"))
  AND ("completedAt" IS NULL OR ("serviceOutcome" = 'RESOLVED' AND "outcomeReportedAt" IS NOT NULL AND "completedAt" >= "outcomeReportedAt" AND "concernAt" IS NULL))
  AND ("withdrawnAt" IS NULL OR ("startedAt" IS NULL AND "withdrawnAt" >= "journeyStartedAt"))
  AND ("concernAt" IS NULL OR ("outcomeReportedAt" IS NOT NULL AND "concernAt" >= "outcomeReportedAt" AND "concernReason" IS NOT NULL AND length(trim("concernReason")) > 0))
  AND (stage <> 'ON_THE_WAY' OR ("arrivedAt" IS NULL AND "startedAt" IS NULL))
  AND (stage <> 'ARRIVED' OR ("arrivedAt" IS NOT NULL AND "identityDecidedAt" IS NULL))
  AND (stage <> 'IDENTITY_CONFIRMED' OR ("identityDecidedAt" IS NOT NULL AND "identityMismatchReason" IS NULL AND "startedAt" IS NULL))
  AND (stage <> 'IDENTITY_MISMATCH' OR ("identityDecidedAt" IS NOT NULL AND "identityMismatchReason" IS NOT NULL AND length(trim("identityMismatchReason")) > 0 AND "startedAt" IS NULL))
  AND (stage <> 'REPAIR_STARTED' OR ("startedAt" IS NOT NULL AND "serviceOutcome" IS NULL))
  AND (stage <> 'SERVICE_OUTCOME' OR "serviceOutcome" IS NOT NULL)
  AND (stage <> 'COMPLETED' OR "completedAt" IS NOT NULL)
  AND (stage <> 'WITHDRAWN' OR "withdrawnAt" IS NOT NULL)
 )
);
CREATE TABLE "WarrantyRepairLocation" (
 "journeyId" TEXT NOT NULL REFERENCES "WarrantyRepairJourney"(id) ON DELETE CASCADE ON UPDATE CASCADE,
 role TEXT NOT NULL CHECK (role IN ('CUSTOMER','PROVIDER')), lease TEXT NOT NULL,
 "consentAt" TIMESTAMPTZ(3) NOT NULL, "expiresAt" TIMESTAMPTZ(3) NOT NULL,
 "tokenVersion" INTEGER NOT NULL, "providerEpoch" INTEGER NOT NULL DEFAULT 0, position JSONB, "receivedAt" TIMESTAMPTZ(3),
 PRIMARY KEY ("journeyId", role)
);
CREATE INDEX "WarrantyRepairLocation_expiresAt_idx" ON "WarrantyRepairLocation"("expiresAt");
CREATE INDEX "WarrantyRepairLocation_receivedAt_idx" ON "WarrantyRepairLocation"("receivedAt");
CREATE TABLE "WarrantyRepairEvidence" (
 id TEXT PRIMARY KEY, "journeyId" TEXT NOT NULL REFERENCES "WarrantyRepairJourney"(id) ON DELETE RESTRICT ON UPDATE CASCADE,
 stage TEXT NOT NULL CHECK (stage IN ('BEFORE','AFTER')), state "RepairEvidenceState" NOT NULL DEFAULT 'UPLOADING',
 "submissionKey" TEXT NOT NULL, "payloadHash" TEXT NOT NULL CHECK ("payloadHash" ~ '^[a-f0-9]{64}$'),
 description TEXT NOT NULL CHECK (length(trim(description)) BETWEEN 1 AND 1000), formats TEXT[] NOT NULL,
 outcome "ServiceOutcome", "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP, "finalizedAt" TIMESTAMPTZ(3), "cleanupAt" TIMESTAMPTZ(3),
 CHECK (cardinality(formats) BETWEEN 1 AND 5 AND array_position(formats,NULL) IS NULL AND formats <@ ARRAY['jpg','png','webp']::text[]),
 CHECK ((stage = 'AFTER') = (outcome IS NOT NULL)),
 CHECK (CASE WHEN state = 'FINALIZED' THEN "finalizedAt" IS NOT NULL AND "finalizedAt" >= "createdAt" AND "cleanupAt" IS NULL ELSE "finalizedAt" IS NULL AND "cleanupAt" IS NOT NULL END)
);
CREATE INDEX "WarrantyRepairEvidence_journeyId_stage_idx" ON "WarrantyRepairEvidence"("journeyId",stage);
CREATE INDEX "WarrantyRepairEvidence_cleanupAt_idx" ON "WarrantyRepairEvidence"("cleanupAt");
CREATE UNIQUE INDEX "WarrantyRepairEvidence_one_active_stage" ON "WarrantyRepairEvidence"("journeyId",stage) WHERE state IN ('UPLOADING','FINALIZED');
CREATE TABLE "WarrantyRepairAction" (
 id TEXT PRIMARY KEY, "journeyId" TEXT NOT NULL REFERENCES "WarrantyRepairJourney"(id) ON DELETE RESTRICT ON UPDATE CASCADE,
 "actorId" TEXT NOT NULL REFERENCES "User"(id) ON DELETE RESTRICT ON UPDATE CASCADE, "submissionKey" TEXT NOT NULL, "payloadHash" TEXT NOT NULL,
 action TEXT NOT NULL CHECK (action IN ('start-journey','arrival','identity','confirm-completion','concern','propose-parts','accept-parts','reject-parts')), "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE UNIQUE INDEX "WarrantyRepairAction_journeyId_actorId_submissionKey_key" ON "WarrantyRepairAction"("journeyId","actorId","submissionKey");
CREATE TABLE "WarrantyPartsAgreement" (
 id TEXT PRIMARY KEY, "journeyId" TEXT NOT NULL REFERENCES "WarrantyRepairJourney"(id) ON DELETE RESTRICT ON UPDATE CASCADE,
 description TEXT NOT NULL CHECK (length(trim(description)) BETWEEN 1 AND 1000), amount DECIMAL(12,2) NOT NULL CHECK (amount > 0),
 status TEXT NOT NULL DEFAULT 'PENDING' CHECK (status IN ('PENDING','ACCEPTED','REJECTED','CANCELLED')),
 "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP, "respondedAt" TIMESTAMPTZ(3),
 CHECK ((status = 'PENDING') = ("respondedAt" IS NULL)), CHECK ("respondedAt" IS NULL OR "respondedAt" >= "createdAt")
);
CREATE UNIQUE INDEX "WarrantyPartsAgreement_one_pending" ON "WarrantyPartsAgreement"("journeyId") WHERE status = 'PENDING';
-- Preserve recorded reports and prevent accidental journey rewinds.
CREATE FUNCTION fixly_guard_warranty_repair() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
 IF TG_OP = 'DELETE' OR TG_TABLE_NAME = 'WarrantyRepairAction' THEN RAISE EXCEPTION 'Warranty repair history is retained' USING ERRCODE = '23514'; END IF;
 IF (NEW.id,NEW."claimId",NEW."appointmentId",NEW."journeyStartedAt") IS DISTINCT FROM (OLD.id,OLD."claimId",OLD."appointmentId",OLD."journeyStartedAt") THEN RAISE EXCEPTION 'Immutable warranty journey identity'; END IF;
 IF OLD.stage <> NEW.stage AND NOT (
  (OLD.stage = 'ON_THE_WAY' AND NEW.stage IN ('ARRIVED','WITHDRAWN')) OR
  (OLD.stage = 'ARRIVED' AND NEW.stage IN ('IDENTITY_CONFIRMED','IDENTITY_MISMATCH','WITHDRAWN')) OR
  (OLD.stage = 'IDENTITY_CONFIRMED' AND NEW.stage IN ('REPAIR_STARTED','WITHDRAWN')) OR
  (OLD.stage = 'IDENTITY_MISMATCH' AND NEW.stage = 'WITHDRAWN') OR
  (OLD.stage = 'REPAIR_STARTED' AND NEW.stage = 'SERVICE_OUTCOME') OR
  (OLD.stage = 'SERVICE_OUTCOME' AND NEW.stage = 'COMPLETED')
 ) THEN RAISE EXCEPTION 'Invalid warranty journey transition'; END IF;
 IF (OLD."arrivedAt" IS NOT NULL AND NEW."arrivedAt" IS DISTINCT FROM OLD."arrivedAt") OR
 (OLD."identityDecidedAt" IS NOT NULL AND (NEW."identityDecidedAt",NEW."identityMismatchReason",NEW."identityMismatchDescription") IS DISTINCT FROM (OLD."identityDecidedAt",OLD."identityMismatchReason",OLD."identityMismatchDescription")) OR
 (OLD."startedAt" IS NOT NULL AND NEW."startedAt" IS DISTINCT FROM OLD."startedAt") OR
 (OLD."outcomeReportedAt" IS NOT NULL AND (NEW."outcomeReportedAt",NEW."serviceOutcome") IS DISTINCT FROM (OLD."outcomeReportedAt",OLD."serviceOutcome")) OR
 (OLD."completedAt" IS NOT NULL AND NEW."completedAt" IS DISTINCT FROM OLD."completedAt") OR
 (OLD."withdrawnAt" IS NOT NULL AND NEW."withdrawnAt" IS DISTINCT FROM OLD."withdrawnAt") OR
 (OLD."concernAt" IS NOT NULL AND (NEW."concernAt",NEW."concernReason",NEW."concernDescription") IS DISTINCT FROM (OLD."concernAt",OLD."concernReason",OLD."concernDescription")) THEN RAISE EXCEPTION 'Warranty reports are immutable'; END IF;
 RETURN NEW;
END $$;
CREATE TRIGGER "WarrantyRepairJourney_guard" BEFORE UPDATE OR DELETE ON "WarrantyRepairJourney" FOR EACH ROW EXECUTE FUNCTION fixly_guard_warranty_repair();
CREATE TRIGGER "WarrantyRepairAction_guard" BEFORE UPDATE OR DELETE ON "WarrantyRepairAction" FOR EACH ROW EXECUTE FUNCTION fixly_guard_warranty_repair();
CREATE FUNCTION fixly_guard_warranty_parts() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
 IF TG_OP = 'DELETE' OR OLD.status <> 'PENDING' OR NEW.status NOT IN ('ACCEPTED','REJECTED','CANCELLED') OR
 (NEW.id,NEW."journeyId",NEW.description,NEW.amount,NEW."createdAt") IS DISTINCT FROM (OLD.id,OLD."journeyId",OLD.description,OLD.amount,OLD."createdAt") THEN
 RAISE EXCEPTION 'Parts agreement history is immutable' USING ERRCODE = '23514'; END IF;
 RETURN NEW;
END $$;
CREATE TRIGGER "WarrantyPartsAgreement_guard" BEFORE UPDATE OR DELETE ON "WarrantyPartsAgreement" FOR EACH ROW EXECUTE FUNCTION fixly_guard_warranty_parts();
CREATE FUNCTION fixly_guard_warranty_evidence() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
 IF OLD.state = 'FINALIZED' THEN RAISE EXCEPTION 'Finalized warranty evidence is immutable' USING ERRCODE = '23514'; END IF;
 IF TG_OP = 'DELETE' THEN RETURN OLD; END IF;
 IF (NEW.id,NEW."journeyId",NEW.stage,NEW."submissionKey",NEW."payloadHash",NEW.description,NEW.formats,NEW.outcome,NEW."createdAt") IS DISTINCT FROM
 (OLD.id,OLD."journeyId",OLD.stage,OLD."submissionKey",OLD."payloadHash",OLD.description,OLD.formats,OLD.outcome,OLD."createdAt") THEN RAISE EXCEPTION 'Evidence identity is immutable'; END IF;
 IF OLD.state = 'CLEANUP' AND NEW.state <> 'CLEANUP' THEN RAISE EXCEPTION 'Expired evidence cannot be finalized'; END IF;
 RETURN NEW;
END $$;
CREATE TRIGGER "WarrantyRepairEvidence_guard" BEFORE UPDATE OR DELETE ON "WarrantyRepairEvidence" FOR EACH ROW EXECUTE FUNCTION fixly_guard_warranty_evidence();
COMMIT;
