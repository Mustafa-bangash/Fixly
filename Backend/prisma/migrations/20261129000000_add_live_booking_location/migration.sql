CREATE TABLE "BookingLiveLocation" (
  "jobId" TEXT NOT NULL REFERENCES "Job"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  "role" TEXT NOT NULL CHECK ("role" IN ('CUSTOMER', 'PROVIDER')),
  "lease" TEXT NOT NULL,
  "consentAt" TIMESTAMP(3) NOT NULL,
  "expiresAt" TIMESTAMP(3) NOT NULL,
  "tokenVersion" INTEGER NOT NULL,
  "position" JSONB,
  "receivedAt" TIMESTAMP(3),
  PRIMARY KEY ("jobId", "role"),
  CHECK (("position" IS NULL) = ("receivedAt" IS NULL))
);
CREATE INDEX "BookingLiveLocation_expiresAt_idx" ON "BookingLiveLocation"("expiresAt");
CREATE INDEX "BookingLiveLocation_receivedAt_idx" ON "BookingLiveLocation"("receivedAt");
