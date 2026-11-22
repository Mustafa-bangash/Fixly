BEGIN;

-- Freeze writes while checking legacy data and installing the partial index.
LOCK TABLE "Bid" IN SHARE ROW EXCLUSIVE MODE;

DO $$
BEGIN
  IF EXISTS (
    SELECT 1 FROM "Bid" WHERE "status" = 'PENDING'
    GROUP BY "requestId", "providerId" HAVING count(*) > 1
  ) THEN
    RAISE EXCEPTION 'Duplicate pending bids exist. Review active bids per request and provider before applying this migration.';
  END IF;
END;
$$;

CREATE UNIQUE INDEX "Bid_one_pending_per_request_provider"
ON "Bid" ("requestId", "providerId") WHERE "status" = 'PENDING';

ALTER TABLE "Bid" ALTER COLUMN "etaMinutes" DROP NOT NULL;

COMMIT;
