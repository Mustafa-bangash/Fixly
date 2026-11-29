ALTER TYPE "JobJourneyStage" ADD VALUE 'SERVICE_OUTCOME';
ALTER TYPE "DisputeKind" ADD VALUE 'SERVICE_COMPLETION_CONCERN';
CREATE TYPE "ServiceOutcome" AS ENUM ('RESOLVED', 'PARTIALLY_RESOLVED', 'UNRESOLVED');

ALTER TABLE "Job"
  ADD COLUMN "serviceOutcome" "ServiceOutcome",
  ADD COLUMN "outcomeReportedAt" TIMESTAMP(3),
  DROP CONSTRAINT "Job_journey_stage_timestamp_check",
  ADD CONSTRAINT "Job_journey_stage_timestamp_check" CHECK (
    CASE WHEN "journeyStage" IS NULL OR "journeyStage" = 'CONFIRMED'
      THEN "journeyStartedAt" IS NULL
      ELSE "journeyStartedAt" IS NOT NULL AND "journeyStartedAt" >= "confirmedAt"
    END AND
    CASE WHEN "journeyStage"::text IN ('ARRIVED', 'IDENTITY_CONFIRMED', 'IDENTITY_MISMATCH', 'SERVICE_OUTCOME')
      THEN "arrivedAt" IS NOT NULL AND "arrivedAt" >= "journeyStartedAt"
      ELSE "arrivedAt" IS NULL
    END AND
    CASE WHEN "journeyStage"::text IN ('IDENTITY_CONFIRMED', 'IDENTITY_MISMATCH', 'SERVICE_OUTCOME')
      THEN "identityDecidedAt" IS NOT NULL AND "identityDecidedAt" >= "arrivedAt"
      ELSE "identityDecidedAt" IS NULL
    END AND
    ("journeyStage" IS NULL OR "startedAt" IS NULL OR
      ("journeyStage"::text IN ('IDENTITY_CONFIRMED', 'SERVICE_OUTCOME') AND "startedAt" >= "identityDecidedAt"))
  );

ALTER TABLE "Job" ADD CONSTRAINT "Job_service_outcome_check" CHECK (
  CASE WHEN "serviceOutcome" IS NULL THEN
    "outcomeReportedAt" IS NULL AND "journeyStage"::text IS DISTINCT FROM 'SERVICE_OUTCOME'
  ELSE
    "startedAt" IS NOT NULL AND "outcomeReportedAt" IS NOT NULL
    AND "outcomeReportedAt" >= "startedAt"
    AND ("journeyStage" IS NULL OR "journeyStage"::text = 'SERVICE_OUTCOME')
    AND ((status = 'IN_PROGRESS' AND "completedAt" IS NULL) OR
         (status = 'COMPLETED' AND "completedAt" IS NOT NULL AND "completedAt" >= "outcomeReportedAt"))
  END
);
