ALTER TABLE "Rating"
  ADD COLUMN "tags" TEXT[] NOT NULL DEFAULT ARRAY[]::TEXT[],
  ADD COLUMN "photoFormats" TEXT[] NOT NULL DEFAULT ARRAY[]::TEXT[],
  ADD COLUMN "publishedAt" TIMESTAMP(3),
  ADD COLUMN "submissionKey" TEXT,
  ADD COLUMN "payloadHash" TEXT,
  ADD CONSTRAINT "Rating_published_content_check" CHECK (
    "publishedAt" IS NULL OR (
      stars BETWEEN 1 AND 5 AND char_length(coalesce("writtenReview", '')) <= 1000
      AND array_position("tags", NULL) IS NULL AND cardinality("tags") <= 8 AND "tags" <@ ARRAY[
        'QUALITY_WORK', 'ON_TIME', 'CLEAR_COMMUNICATION', 'PROFESSIONAL',
        'POOR_QUALITY', 'LATE_ARRIVAL', 'POOR_COMMUNICATION', 'UNPROFESSIONAL'
      ]::TEXT[]
      AND array_position("photoFormats", NULL) IS NULL AND cardinality("photoFormats") <= 5 AND "photoFormats" <@ ARRAY['jpg', 'png', 'webp']::TEXT[]
      AND "submissionKey" IS NOT NULL AND "payloadHash" IS NOT NULL AND "payloadHash" ~ '^[a-f0-9]{64}$'
    )
  );
CREATE INDEX "Rating_providerId_publishedAt_id_idx" ON "Rating"("providerId", "publishedAt", id);

CREATE TABLE "ReviewUpload" (
  id TEXT PRIMARY KEY,
  "jobId" TEXT NOT NULL REFERENCES "Job"(id) ON DELETE RESTRICT ON UPDATE CASCADE,
  "photoCount" INTEGER NOT NULL CHECK ("photoCount" BETWEEN 1 AND 5),
  active BOOLEAN NOT NULL DEFAULT true,
  "cleanupAt" TIMESTAMP(3) NOT NULL
);
CREATE INDEX "ReviewUpload_cleanupAt_idx" ON "ReviewUpload"("cleanupAt");
CREATE UNIQUE INDEX "ReviewUpload_active_job_idx" ON "ReviewUpload"("jobId") WHERE active;

CREATE FUNCTION enforce_published_review_booking() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF NEW."publishedAt" IS NOT NULL AND NOT EXISTS (
    SELECT 1 FROM "Job" j
    JOIN "RepairRequest" r ON r.id = j."requestId"
    JOIN "Bid" b ON b.id = j."acceptedBidId"
    WHERE j.id = NEW."jobId" AND j.status = 'COMPLETED' AND j."completedAt" IS NOT NULL
      AND r.status = 'COMPLETED' AND j."customerId" = NEW."customerId" AND r."customerId" = j."customerId"
      AND j."providerId" = NEW."providerId" AND b."providerId" = j."providerId"
      AND b."requestId" = j."requestId" AND b.status = 'ACCEPTED'
  ) THEN
    RAISE EXCEPTION 'Published review requires its completed booking and assigned participants' USING ERRCODE = '23514';
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER "Rating_published_booking_check" BEFORE INSERT OR UPDATE ON "Rating"
  FOR EACH ROW EXECUTE FUNCTION enforce_published_review_booking();
