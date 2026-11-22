BEGIN;

LOCK TABLE "Bid" IN SHARE ROW EXCLUSIVE MODE;

DO $$
BEGIN
  IF EXISTS (
    SELECT 1 FROM "Bid" WHERE "status" = 'ACCEPTED'
    GROUP BY "requestId" HAVING count(*) > 1
  ) THEN
    RAISE EXCEPTION 'Duplicate accepted bids exist. Review the selected bid and booking for each affected request before applying this migration.';
  END IF;
END;
$$;

CREATE UNIQUE INDEX "Bid_one_accepted_per_request"
ON "Bid" ("requestId") WHERE "status" = 'ACCEPTED';

COMMIT;
