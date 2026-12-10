BEGIN;
-- Additive: historical warranties and claims are deliberately not rewritten.
ALTER TYPE "MediaStage" ADD VALUE IF NOT EXISTS 'CLAIM';
-- Legacy Prisma timestamps represent UTC; make timezone semantics explicit.
ALTER TABLE "Warranty" ALTER COLUMN "issuedAt" TYPE TIMESTAMPTZ(3) USING "issuedAt" AT TIME ZONE 'UTC',
 ALTER COLUMN "expiresAt" TYPE TIMESTAMPTZ(3) USING "expiresAt" AT TIME ZONE 'UTC';
ALTER TABLE "WarrantyClaim" ALTER COLUMN "createdAt" TYPE TIMESTAMPTZ(3) USING "createdAt" AT TIME ZONE 'UTC',
 ALTER COLUMN "resolvedAt" TYPE TIMESTAMPTZ(3) USING "resolvedAt" AT TIME ZONE 'UTC';
ALTER TABLE "WarrantyClaim"
 ADD COLUMN "workflowStatus" TEXT,
 ADD COLUMN "submissionKey" TEXT,
 ADD COLUMN "payloadHash" TEXT,
 ADD COLUMN "responseDueAt" TIMESTAMPTZ(3),
 ADD COLUMN "respondedAt" TIMESTAMPTZ(3),
 ADD COLUMN "rejectionReason" TEXT,
 ADD COLUMN "closedAt" TIMESTAMPTZ(3),
 ADD COLUMN "withdrawnAt" TIMESTAMPTZ(3),
 ADD COLUMN "evidenceId" TEXT REFERENCES "RepairEvidence"(id) ON DELETE RESTRICT;
CREATE UNIQUE INDEX "WarrantyClaim_evidenceId_key" ON "WarrantyClaim"("evidenceId");
CREATE UNIQUE INDEX "WarrantyClaim_warrantyId_submissionKey_key" ON "WarrantyClaim"("warrantyId", "submissionKey");
CREATE INDEX "WarrantyClaim_warrantyId_createdAt_idx" ON "WarrantyClaim"("warrantyId", "createdAt");
CREATE UNIQUE INDEX "WarrantyClaim_one_active" ON "WarrantyClaim"("warrantyId")
 WHERE "workflowStatus" IN ('SUBMITTED', 'ACCEPTED', 'REJECTED', 'ESCALATED', 'REPAIR_STARTED');
ALTER TABLE "WarrantyClaim" ADD CONSTRAINT "WarrantyClaim_workflow_check" CHECK (
 "workflowStatus" IS NULL OR (
 "workflowStatus" IN ('SUBMITTED','ACCEPTED','REJECTED','CLOSED','WITHDRAWN','ESCALATED','REPAIR_STARTED')
 AND "submissionKey" IS NOT NULL AND "payloadHash" IS NOT NULL
 AND "responseDueAt" IS NOT NULL
 AND "responseDueAt" = "createdAt" + INTERVAL '24 hours'
 AND ("workflowStatus" <> 'REJECTED' OR ("rejectionReason" IS NOT NULL AND length(trim("rejectionReason")) > 0 AND "respondedAt" IS NOT NULL))
 AND ("workflowStatus" <> 'ACCEPTED' OR "respondedAt" IS NOT NULL)
 AND ("workflowStatus" <> 'CLOSED' OR "closedAt" IS NOT NULL)
 AND ("workflowStatus" <> 'WITHDRAWN' OR "withdrawnAt" IS NOT NULL)
 ));

COMMIT;
