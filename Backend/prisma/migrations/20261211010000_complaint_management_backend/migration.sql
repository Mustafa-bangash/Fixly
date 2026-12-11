BEGIN;
-- CreateEnum
CREATE TYPE "ComplaintStatus" AS ENUM ('SUBMITTED', 'UNDER_REVIEW', 'ESCALATED', 'RESOLVED', 'CLOSED', 'WITHDRAWN');

-- CreateTable
CREATE TABLE "Complaint" (
    "reviewerStaffId" TEXT,
    "id" TEXT NOT NULL,
    "complainantId" TEXT NOT NULL,
    "reportedUserId" TEXT,
    "contextType" TEXT NOT NULL,
    "sourceId" TEXT,
    "requestId" TEXT,
    "providerId" TEXT,
    "interactionKey" TEXT,
    "category" TEXT NOT NULL,
    "description" TEXT NOT NULL,
    "snapshot" JSONB NOT NULL,
    "submissionKey" TEXT NOT NULL,
    "payloadHash" TEXT NOT NULL,
    "evidenceId" TEXT,
    "status" "ComplaintStatus" NOT NULL DEFAULT 'SUBMITTED',
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "withdrawnAt" TIMESTAMPTZ(3),
    "reviewStartedAt" TIMESTAMPTZ(3),
    "closedAt" TIMESTAMPTZ(3),

    CONSTRAINT "Complaint_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ComplaintEvidence" (
    "id" TEXT NOT NULL,
    "complainantId" TEXT NOT NULL,
    "category" TEXT NOT NULL,
    "reservationKey" TEXT NOT NULL,
    "submissionKey" TEXT NOT NULL,
    "payloadHash" TEXT NOT NULL,
    "description" TEXT NOT NULL,
    "formats" TEXT[] NOT NULL,
    "state" "RepairEvidenceState" NOT NULL DEFAULT 'UPLOADING',
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "finalizedAt" TIMESTAMPTZ(3),
    "cleanupAt" TIMESTAMPTZ(3),

    CONSTRAINT "ComplaintEvidence_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ComplaintEvent" (
    "id" TEXT NOT NULL,
    "complaintId" TEXT NOT NULL,
    "kind" TEXT NOT NULL,
    "actorStaffId" TEXT,
    "actorUserId" TEXT,
    "submissionKey" TEXT NOT NULL,
    "payloadHash" TEXT NOT NULL,
    "metadata" JSONB NOT NULL,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "ComplaintEvent_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "Complaint_evidenceId_key" ON "Complaint"("evidenceId");

-- CreateIndex
CREATE INDEX "Complaint_complainantId_createdAt_id_idx" ON "Complaint"("complainantId", "createdAt", "id");

-- CreateIndex
CREATE UNIQUE INDEX "Complaint_complainantId_submissionKey_key" ON "Complaint"("complainantId", "submissionKey");

-- CreateIndex
CREATE INDEX "ComplaintEvidence_cleanupAt_idx" ON "ComplaintEvidence"("cleanupAt");

-- CreateIndex
CREATE UNIQUE INDEX "ComplaintEvent_complaintId_kind_submissionKey_key" ON "ComplaintEvent"("complaintId", "kind", "submissionKey");

-- AddForeignKey
ALTER TABLE "Complaint" ADD CONSTRAINT "Complaint_reviewerStaffId_fkey" FOREIGN KEY ("reviewerStaffId") REFERENCES "AdminStaff"("userId") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Complaint" ADD CONSTRAINT "Complaint_complainantId_fkey" FOREIGN KEY ("complainantId") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Complaint" ADD CONSTRAINT "Complaint_reportedUserId_fkey" FOREIGN KEY ("reportedUserId") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Complaint" ADD CONSTRAINT "Complaint_evidenceId_fkey" FOREIGN KEY ("evidenceId") REFERENCES "ComplaintEvidence"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ComplaintEvidence" ADD CONSTRAINT "ComplaintEvidence_complainantId_fkey" FOREIGN KEY ("complainantId") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ComplaintEvent" ADD CONSTRAINT "ComplaintEvent_complaintId_fkey" FOREIGN KEY ("complaintId") REFERENCES "Complaint"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ComplaintEvent" ADD CONSTRAINT "ComplaintEvent_actorStaffId_fkey" FOREIGN KEY ("actorStaffId") REFERENCES "AdminStaff"("userId") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ComplaintEvent" ADD CONSTRAINT "ComplaintEvent_actorUserId_fkey" FOREIGN KEY ("actorUserId") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

CREATE UNIQUE INDEX "Complaint_one_active_interaction" ON "Complaint" ("complainantId", category, "interactionKey") WHERE "interactionKey" IS NOT NULL AND status IN ('SUBMITTED','UNDER_REVIEW','ESCALATED');
CREATE UNIQUE INDEX "ComplaintEvidence_one_upload" ON "ComplaintEvidence" ("complainantId", category, "reservationKey") WHERE state = 'UPLOADING';
ALTER TABLE "Complaint" ADD CONSTRAINT "Complaint_context_check" CHECK (
 ("contextType" = 'PLATFORM' AND "sourceId" IS NULL AND "requestId" IS NULL AND "providerId" IS NULL AND "reportedUserId" IS NULL AND "interactionKey" IS NULL)
 OR ("contextType" IN ('BOOKING','BID','CONVERSATION') AND "sourceId" IS NOT NULL AND "requestId" IS NOT NULL AND "providerId" IS NOT NULL AND "reportedUserId" IS NOT NULL AND "reportedUserId" <> "complainantId" AND "interactionKey" = 'REQUEST_PROVIDER:' || "requestId" || ':' || "providerId"));
ALTER TABLE "Complaint" ADD CONSTRAINT "Complaint_description_check" CHECK (length(btrim(description)) BETWEEN 1 AND 1000), ADD CONSTRAINT "Complaint_category_check" CHECK (category IN ('SERVICE_CONDUCT','HARASSMENT_ABUSE','SAFETY_CONCERN','FRAUD_IMPERSONATION','ADDITIONAL_CHARGES','OFF_PLATFORM_SOLICITATION','PLATFORM_TECHNICAL','PLATFORM_POLICY_SUPPORT','OTHER')),
 ADD CONSTRAINT "Complaint_lifecycle_check" CHECK ((status = 'WITHDRAWN') = ("withdrawnAt" IS NOT NULL) AND (status NOT IN ('UNDER_REVIEW','ESCALATED','RESOLVED','CLOSED') OR "reviewStartedAt" IS NOT NULL));
CREATE FUNCTION fixly_guard_complaint() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN
 IF TG_OP = 'DELETE' THEN RAISE EXCEPTION 'Complaint records must be retained'; END IF;
 IF (to_jsonb(NEW) - ARRAY['status','withdrawnAt','reviewStartedAt','closedAt','reviewerStaffId']) IS DISTINCT FROM (to_jsonb(OLD) - ARRAY['status','withdrawnAt','reviewStartedAt','closedAt','reviewerStaffId']) THEN RAISE EXCEPTION 'Complaint submission is immutable'; END IF;
 IF NEW.status <> OLD.status AND NOT (
  (OLD.status = 'SUBMITTED' AND NEW.status = 'WITHDRAWN' AND OLD."reviewStartedAt" IS NULL AND NEW."reviewStartedAt" IS NULL)
  OR (OLD.status = 'SUBMITTED' AND NEW.status = 'UNDER_REVIEW')
  OR (OLD.status = 'UNDER_REVIEW' AND NEW.status IN ('ESCALATED','RESOLVED','CLOSED'))
  OR (OLD.status = 'ESCALATED' AND NEW.status IN ('RESOLVED','CLOSED'))
 ) THEN RAISE EXCEPTION 'Invalid complaint transition'; END IF;
 IF OLD.status = NEW.status AND (NEW."withdrawnAt" IS DISTINCT FROM OLD."withdrawnAt" OR NEW."closedAt" IS DISTINCT FROM OLD."closedAt" OR NEW."reviewStartedAt" IS DISTINCT FROM OLD."reviewStartedAt" OR NEW."reviewerStaffId" IS DISTINCT FROM OLD."reviewerStaffId") THEN RAISE EXCEPTION 'Lifecycle metadata requires a transition'; END IF;
 IF OLD."reviewerStaffId" IS NOT NULL AND NEW."reviewerStaffId" IS DISTINCT FROM OLD."reviewerStaffId" THEN RAISE EXCEPTION 'Reviewer is immutable'; END IF;
 IF OLD."reviewStartedAt" IS NOT NULL AND NEW."reviewStartedAt" IS DISTINCT FROM OLD."reviewStartedAt" THEN RAISE EXCEPTION 'Review timestamp is immutable'; END IF;
 RETURN NEW;
END $$;
CREATE TRIGGER "Complaint_guard" BEFORE UPDATE OR DELETE ON "Complaint" FOR EACH ROW EXECUTE FUNCTION fixly_guard_complaint();
CREATE FUNCTION fixly_guard_complaint_event() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN RAISE EXCEPTION 'Complaint events are append-only'; END $$;
CREATE TRIGGER "ComplaintEvent_guard" BEFORE UPDATE OR DELETE ON "ComplaintEvent" FOR EACH ROW EXECUTE FUNCTION fixly_guard_complaint_event();
CREATE FUNCTION fixly_guard_complaint_evidence() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN
 IF OLD.state = 'FINALIZED' THEN RAISE EXCEPTION 'Finalized complaint evidence is immutable'; END IF;
 IF TG_OP = 'DELETE' THEN RETURN OLD; END IF;
 IF (to_jsonb(NEW) - ARRAY['state','finalizedAt','cleanupAt']) IS DISTINCT FROM (to_jsonb(OLD) - ARRAY['state','finalizedAt','cleanupAt']) OR (OLD.state = 'CLEANUP' AND NEW.state <> 'CLEANUP') THEN RAISE EXCEPTION 'Evidence identity is immutable'; END IF;
 RETURN NEW;
END $$;
CREATE TRIGGER "ComplaintEvidence_guard" BEFORE UPDATE OR DELETE ON "ComplaintEvidence" FOR EACH ROW EXECUTE FUNCTION fixly_guard_complaint_evidence();
ALTER TABLE "ComplaintEvent" ADD CONSTRAINT "ComplaintEvent_actor_check" CHECK (("actorUserId" IS NULL) <> ("actorStaffId" IS NULL)), ADD CONSTRAINT "ComplaintEvent_kind_check" CHECK (kind IN ('CREATED','WITHDRAWN','REVIEW_STARTED','ESCALATED','RESOLVED','CLOSED','MESSAGE_ADDED'));
ALTER TABLE "ComplaintEvidence" ADD CONSTRAINT "ComplaintEvidence_formats_check" CHECK (cardinality(formats) BETWEEN 1 AND 5 AND formats <@ ARRAY['jpg','png','webp']::text[] AND array_position(formats, NULL) IS NULL), ADD CONSTRAINT "ComplaintEvidence_state_check" CHECK ((state = 'FINALIZED' AND "finalizedAt" IS NOT NULL AND "cleanupAt" IS NULL) OR (state <> 'FINALIZED' AND "finalizedAt" IS NULL AND "cleanupAt" IS NOT NULL));
ALTER TABLE "Complaint" ADD CONSTRAINT "Complaint_review_check" CHECK ((status NOT IN ('SUBMITTED','WITHDRAWN') OR "reviewStartedAt" IS NULL) AND ((status IN ('RESOLVED','CLOSED')) = ("closedAt" IS NOT NULL)));
CREATE FUNCTION fixly_validate_complaint_insert() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN
 IF NEW.status <> 'SUBMITTED' THEN RAISE EXCEPTION 'New complaint must be submitted'; END IF;
 IF NEW."evidenceId" IS NOT NULL AND NOT EXISTS (SELECT 1 FROM "ComplaintEvidence" e WHERE e.id = NEW."evidenceId" AND e.state = 'FINALIZED' AND e."complainantId" = NEW."complainantId" AND e.category = NEW.category AND e."submissionKey" = NEW."submissionKey" AND e."payloadHash" = NEW."payloadHash" AND e.description = NEW.description) THEN RAISE EXCEPTION 'Invalid complaint evidence attachment'; END IF;
 RETURN NEW;
END $$;
CREATE TRIGGER "Complaint_insert_guard" BEFORE INSERT ON "Complaint" FOR EACH ROW EXECUTE FUNCTION fixly_validate_complaint_insert();

COMMIT;
