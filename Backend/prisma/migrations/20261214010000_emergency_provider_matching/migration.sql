ALTER TABLE "ProviderProfile" ADD COLUMN "emergencyAvailable" BOOLEAN NOT NULL DEFAULT false;
CREATE INDEX "RepairRequest_emergency_discovery_idx"
  ON "RepairRequest" ("isEmergency" DESC, "createdAt" DESC, id DESC)
  WHERE status = 'OPEN';
