BEGIN;
ALTER TABLE "Bid" ADD COLUMN "warrantyDays" INTEGER NOT NULL DEFAULT 0,
  ADD CONSTRAINT "Bid_warranty_days" CHECK ("warrantyDays" IN (0,7,15,30,60,90));
ALTER TABLE "Job" ADD COLUMN "warrantyDays" INTEGER NOT NULL DEFAULT 0,
  ADD COLUMN "warrantyActivatedAt" TIMESTAMPTZ(3),
  ADD COLUMN "warrantyExpiresAt" TIMESTAMPTZ(3),
  ADD CONSTRAINT "Job_warranty_days" CHECK ("warrantyDays" IN (0,7,15,30,60,90)),
  ADD CONSTRAINT "Job_warranty_activation" CHECK (
    ("warrantyActivatedAt" IS NULL AND "warrantyExpiresAt" IS NULL) OR
    ("warrantyDays" > 0 AND "warrantyActivatedAt" IS NOT NULL AND "warrantyExpiresAt" IS NOT NULL
     AND "warrantyExpiresAt" = "warrantyActivatedAt" + "warrantyDays" * INTERVAL '24 hours'));
CREATE FUNCTION fixly_guard_warranty_terms() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_TABLE_NAME = 'Bid' THEN
    IF OLD.status = 'ACCEPTED' AND NEW."warrantyDays" IS DISTINCT FROM OLD."warrantyDays" THEN
      RAISE EXCEPTION 'Accepted warranty terms are immutable';
    END IF;
  ELSE
    IF NEW."warrantyDays" IS DISTINCT FROM OLD."warrantyDays" OR
      (OLD."warrantyActivatedAt" IS NOT NULL AND
       (NEW."warrantyActivatedAt" IS DISTINCT FROM OLD."warrantyActivatedAt" OR
        NEW."warrantyExpiresAt" IS DISTINCT FROM OLD."warrantyExpiresAt")) THEN
      RAISE EXCEPTION 'Booking warranty terms and activation are immutable';
    END IF;
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER "Bid_guard_warranty" BEFORE UPDATE ON "Bid" FOR EACH ROW EXECUTE FUNCTION fixly_guard_warranty_terms();
CREATE TRIGGER "Job_guard_warranty" BEFORE UPDATE ON "Job" FOR EACH ROW EXECUTE FUNCTION fixly_guard_warranty_terms();
COMMIT;
