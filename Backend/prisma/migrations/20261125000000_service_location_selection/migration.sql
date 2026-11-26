BEGIN;

CREATE TYPE "ServiceLocationSource" AS ENUM ('MANUAL', 'MAP_PIN', 'GPS');
ALTER TABLE "RepairRequest"
  ADD COLUMN "landmark" TEXT,
  ADD COLUMN "locationSource" "ServiceLocationSource",
  ADD CONSTRAINT "RepairRequest_confirmed_location_check" CHECK (
    "locationSource" IS NULL OR
    ("locationSource" = 'MANUAL' AND latitude IS NULL AND longitude IS NULL) OR
    ("locationSource" IN ('MAP_PIN', 'GPS') AND latitude IS NOT NULL AND longitude IS NOT NULL
      AND latitude BETWEEN -90 AND 90 AND longitude BETWEEN -180 AND 180)
  );

COMMIT;
