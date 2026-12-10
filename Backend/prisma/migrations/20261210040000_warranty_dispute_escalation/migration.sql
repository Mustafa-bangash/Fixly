BEGIN;
-- Isolated warranty records. Normal Dispute and all historical marketplace rows remain unchanged.
CREATE TABLE "WarrantyDisputeEvidence" (
 id TEXT PRIMARY KEY,
 "claimId" TEXT NOT NULL REFERENCES "WarrantyClaim"(id) ON DELETE RESTRICT ON UPDATE CASCADE,
 state "RepairEvidenceState" NOT NULL DEFAULT 'UPLOADING', "submissionKey" TEXT NOT NULL,
 "payloadHash" TEXT NOT NULL CHECK ("payloadHash" ~ '^[a-f0-9]{64}$'),
 description TEXT NOT NULL CHECK (length(trim(description)) BETWEEN 1 AND 1000), formats TEXT[] NOT NULL,
 "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP, "finalizedAt" TIMESTAMPTZ(3), "cleanupAt" TIMESTAMPTZ(3),
 CHECK (cardinality(formats) BETWEEN 1 AND 5 AND array_position(formats,NULL) IS NULL AND formats <@ ARRAY['jpg','png','webp']::text[]),
 CHECK (CASE WHEN state = 'FINALIZED' THEN "finalizedAt" IS NOT NULL AND "finalizedAt" >= "createdAt" AND "cleanupAt" IS NULL ELSE "finalizedAt" IS NULL AND "cleanupAt" IS NOT NULL END)
);
CREATE INDEX "WarrantyDisputeEvidence_claimId_idx" ON "WarrantyDisputeEvidence"("claimId");
CREATE INDEX "WarrantyDisputeEvidence_cleanupAt_idx" ON "WarrantyDisputeEvidence"("cleanupAt");
CREATE UNIQUE INDEX "WarrantyDisputeEvidence_one_upload" ON "WarrantyDisputeEvidence"("claimId") WHERE state = 'UPLOADING';
CREATE TABLE "WarrantyDispute" (
 id TEXT PRIMARY KEY, "claimId" TEXT NOT NULL REFERENCES "WarrantyClaim"(id) ON DELETE RESTRICT ON UPDATE CASCADE,
 "raisedById" TEXT NOT NULL REFERENCES "User"(id) ON DELETE RESTRICT ON UPDATE CASCADE,
 "providerId" TEXT NOT NULL REFERENCES "User"(id) ON DELETE RESTRICT ON UPDATE CASCADE,
 reason TEXT NOT NULL CHECK (reason IN ('PROVIDER_REJECTION','NO_RESPONSE','MISSED_APPOINTMENT','IDENTITY_MISMATCH','UNSUCCESSFUL_REPAIR','COMPLETION_CONCERN','UNJUSTIFIED_CHARGES')),
 description TEXT NOT NULL CHECK (length(trim(description)) BETWEEN 1 AND 1000),
 status "DisputeStatus" NOT NULL DEFAULT 'OPEN', "submissionKey" TEXT NOT NULL,
 "payloadHash" TEXT NOT NULL CHECK ("payloadHash" ~ '^[a-f0-9]{64}$'), snapshot JSONB NOT NULL,
 "evidenceId" TEXT REFERENCES "WarrantyDisputeEvidence"(id) ON DELETE RESTRICT ON UPDATE CASCADE,
 "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP, "reviewStartedAt" TIMESTAMPTZ(3), "reviewedBy" TEXT,
 "resolvedAt" TIMESTAMPTZ(3), "resolutionSummary" TEXT,
 CHECK (jsonb_typeof(snapshot) = 'object' AND (snapshot->>'version') IS NOT DISTINCT FROM '1'),
 CHECK (status <> 'UNDER_REVIEW' OR ("reviewStartedAt" IS NOT NULL AND "reviewedBy" IS NOT NULL)),
 CHECK ((status = 'RESOLVED') = ("resolvedAt" IS NOT NULL)),
 CHECK ("resolvedAt" IS NULL OR ("resolvedAt" >= "createdAt" AND "resolutionSummary" IS NOT NULL AND length(trim("resolutionSummary")) > 0)),
 CHECK ("reviewStartedAt" IS NULL OR "reviewStartedAt" >= "createdAt")
);
CREATE UNIQUE INDEX "WarrantyDispute_evidenceId_key" ON "WarrantyDispute"("evidenceId");
CREATE UNIQUE INDEX "WarrantyDispute_claimId_submissionKey_key" ON "WarrantyDispute"("claimId","submissionKey");
CREATE UNIQUE INDEX "WarrantyDispute_one_active" ON "WarrantyDispute"("claimId") WHERE status IN ('OPEN','UNDER_REVIEW');
CREATE INDEX "WarrantyDispute_claimId_createdAt_id_idx" ON "WarrantyDispute"("claimId","createdAt",id);
CREATE INDEX "WarrantyDispute_status_createdAt_id_idx" ON "WarrantyDispute"(status,"createdAt",id);
CREATE INDEX "WarrantyDispute_providerId_createdAt_idx" ON "WarrantyDispute"("providerId","createdAt");
CREATE FUNCTION fixly_guard_warranty_dispute() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
 IF TG_OP = 'DELETE' THEN RAISE EXCEPTION 'Warranty dispute history is retained' USING ERRCODE = '23514'; END IF;
 IF (NEW.id,NEW."claimId",NEW."raisedById",NEW."providerId",NEW.reason,NEW.description,NEW."submissionKey",NEW."payloadHash",NEW.snapshot,NEW."evidenceId",NEW."createdAt") IS DISTINCT FROM
 (OLD.id,OLD."claimId",OLD."raisedById",OLD."providerId",OLD.reason,OLD.description,OLD."submissionKey",OLD."payloadHash",OLD.snapshot,OLD."evidenceId",OLD."createdAt") THEN RAISE EXCEPTION 'Dispute submission history is immutable' USING ERRCODE = '23514'; END IF;
 RETURN NEW;
END $$;
CREATE TRIGGER "WarrantyDispute_guard" BEFORE UPDATE OR DELETE ON "WarrantyDispute" FOR EACH ROW EXECUTE FUNCTION fixly_guard_warranty_dispute();
CREATE FUNCTION fixly_guard_warranty_dispute_evidence() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
 IF OLD.state = 'FINALIZED' THEN RAISE EXCEPTION 'Finalized dispute evidence is immutable' USING ERRCODE = '23514'; END IF;
 IF TG_OP = 'DELETE' THEN RETURN OLD; END IF;
 IF (NEW.id,NEW."claimId",NEW."submissionKey",NEW."payloadHash",NEW.description,NEW.formats,NEW."createdAt") IS DISTINCT FROM
 (OLD.id,OLD."claimId",OLD."submissionKey",OLD."payloadHash",OLD.description,OLD.formats,OLD."createdAt") THEN RAISE EXCEPTION 'Dispute evidence identity is immutable'; END IF;
 IF OLD.state = 'CLEANUP' AND NEW.state <> 'CLEANUP' THEN RAISE EXCEPTION 'Expired dispute evidence cannot be finalized'; END IF;
 RETURN NEW;
END $$;
CREATE TRIGGER "WarrantyDisputeEvidence_guard" BEFORE UPDATE OR DELETE ON "WarrantyDisputeEvidence" FOR EACH ROW EXECUTE FUNCTION fixly_guard_warranty_dispute_evidence();
COMMIT;
