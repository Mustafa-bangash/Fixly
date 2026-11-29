CREATE TYPE "RepairEvidenceState" AS ENUM ('UPLOADING', 'CLEANUP', 'FINALIZED');

CREATE TABLE "RepairEvidence" (
  "id" TEXT PRIMARY KEY,
  "jobId" TEXT NOT NULL REFERENCES "Job"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  "stage" "MediaStage" NOT NULL,
  "state" "RepairEvidenceState" NOT NULL DEFAULT 'UPLOADING',
  "submissionKey" TEXT NOT NULL,
  "payloadHash" TEXT NOT NULL,
  "description" TEXT NOT NULL,
  "formats" TEXT[] NOT NULL,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "finalizedAt" TIMESTAMP(3),
  "cleanupAt" TIMESTAMP(3),
  CONSTRAINT "RepairEvidence_payload_check" CHECK (
    char_length(btrim(description)) BETWEEN 1 AND 1000
    AND cardinality(formats) BETWEEN 1 AND 5
    AND array_position(formats, NULL) IS NULL
    AND formats <@ ARRAY['jpg', 'png', 'webp']::text[]
    AND "payloadHash" ~ '^[a-f0-9]{64}$'
  ),
  CONSTRAINT "RepairEvidence_state_check" CHECK (
    CASE WHEN state = 'FINALIZED' THEN "finalizedAt" IS NOT NULL AND "finalizedAt" >= "createdAt" AND "cleanupAt" IS NULL
    ELSE "finalizedAt" IS NULL AND "cleanupAt" IS NOT NULL END
  )
);

CREATE INDEX "RepairEvidence_jobId_stage_idx" ON "RepairEvidence"("jobId", stage);
CREATE INDEX "RepairEvidence_cleanupAt_idx" ON "RepairEvidence"("cleanupAt");
CREATE UNIQUE INDEX "RepairEvidence_active_stage_key" ON "RepairEvidence"("jobId", stage)
  WHERE state IN ('UPLOADING', 'FINALIZED');
