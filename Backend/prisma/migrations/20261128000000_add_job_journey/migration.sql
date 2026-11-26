CREATE TYPE "JobJourneyStage" AS ENUM ('CONFIRMED', 'ON_THE_WAY');

ALTER TABLE "Job"
  ADD COLUMN "journeyStage" "JobJourneyStage",
  ADD COLUMN "journeyStartedAt" TIMESTAMP(3),
  ADD CONSTRAINT "Job_journey_stage_timestamp_check" CHECK (
    CASE WHEN "journeyStage" = 'ON_THE_WAY'
      THEN "journeyStartedAt" IS NOT NULL AND "journeyStartedAt" >= "confirmedAt"
      ELSE "journeyStartedAt" IS NULL
    END
  );
