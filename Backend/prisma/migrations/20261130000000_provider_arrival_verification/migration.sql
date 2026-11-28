ALTER TYPE "JobJourneyStage" ADD VALUE 'ARRIVED';
ALTER TYPE "JobJourneyStage" ADD VALUE 'IDENTITY_CONFIRMED';
ALTER TYPE "JobJourneyStage" ADD VALUE 'IDENTITY_MISMATCH';

ALTER TABLE "Job"
  ADD COLUMN "arrivedAt" TIMESTAMP(3),
  ADD COLUMN "identityDecidedAt" TIMESTAMP(3),
  DROP CONSTRAINT "Job_journey_stage_timestamp_check",
  ADD CONSTRAINT "Job_journey_stage_timestamp_check" CHECK (
    CASE WHEN "journeyStage" IS NULL OR "journeyStage" = 'CONFIRMED'
      THEN "journeyStartedAt" IS NULL
      ELSE "journeyStartedAt" IS NOT NULL AND "journeyStartedAt" >= "confirmedAt"
    END AND
    CASE WHEN "journeyStage"::text IN ('ARRIVED', 'IDENTITY_CONFIRMED', 'IDENTITY_MISMATCH')
      THEN "arrivedAt" IS NOT NULL AND "arrivedAt" >= "journeyStartedAt"
      ELSE "arrivedAt" IS NULL
    END AND
    CASE WHEN "journeyStage"::text IN ('IDENTITY_CONFIRMED', 'IDENTITY_MISMATCH')
      THEN "identityDecidedAt" IS NOT NULL AND "identityDecidedAt" >= "arrivedAt"
      ELSE "identityDecidedAt" IS NULL
    END AND
    ("journeyStage" IS NULL OR "startedAt" IS NULL OR
      ("journeyStage"::text = 'IDENTITY_CONFIRMED' AND "startedAt" >= "identityDecidedAt"))
  );

CREATE TYPE "DisputeKind" AS ENUM ('PROVIDER_IDENTITY_MISMATCH');
ALTER TABLE "Dispute"
  ADD COLUMN "kind" "DisputeKind",
  ADD COLUMN "description" TEXT,
  ADD CONSTRAINT "Dispute_identity_mismatch_details_check" CHECK (
    "kind" IS NULL OR (char_length(btrim(reason)) BETWEEN 1 AND 120 AND
      ("description" IS NULL OR char_length("description") BETWEEN 1 AND 1000))
  );
CREATE UNIQUE INDEX "Dispute_jobId_kind_key" ON "Dispute"("jobId", "kind");
