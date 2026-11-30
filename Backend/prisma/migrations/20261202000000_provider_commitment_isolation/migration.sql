BEGIN;

-- The moderation scan must see writers that commit while it waits on the provider.
CREATE OR REPLACE FUNCTION public.fixly_admin_provider_moderation(
  session_digest text, staff_id text, provider_id uuid, operation text,
  expected_revision integer, command_id uuid, reason_text text, emergency_override boolean,
  override_reason text, page_number integer
) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
BEGIN
  IF current_setting('transaction_isolation') <> 'read committed' THEN
    RAISE EXCEPTION 'Booking commitment operations require Read Committed' USING ERRCODE = '0A000';
  END IF;
  IF emergency_override IS NULL OR emergency_override <> (override_reason IS NOT NULL) THEN
    RAISE EXCEPTION 'Invalid emergency fields' USING ERRCODE = '22023';
  END IF;
  RETURN public.fixly_admin_provider_moderation(session_digest, staff_id, provider_id, operation,
    expected_revision, command_id, reason_text, override_reason, page_number);
END;
$$;

CREATE OR REPLACE FUNCTION public.fixly_guard_commitment_write() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  old_provider text;
  new_provider text;
  old_customer text;
  new_customer text;
  acquiring boolean := false;
  new_state public."ProviderModerationState";
BEGIN
  IF current_setting('transaction_isolation') <> 'read committed' THEN
    RAISE EXCEPTION 'Booking commitment operations require Read Committed' USING ERRCODE = '0A000';
  END IF;
  IF TG_TABLE_NAME = 'Job' THEN
    IF TG_OP <> 'INSERT' THEN old_provider := OLD."providerId"; old_customer := OLD."customerId"; END IF;
    IF TG_OP <> 'DELETE' THEN new_provider := NEW."providerId"; new_customer := NEW."customerId"; END IF;
    acquiring := TG_OP = 'INSERT' OR (TG_OP = 'UPDATE' AND (
      (OLD."providerId", OLD."customerId", OLD."requestId", OLD."acceptedBidId") IS DISTINCT FROM
      (NEW."providerId", NEW."customerId", NEW."requestId", NEW."acceptedBidId")
      OR (OLD.status = 'COMPLETED' AND NEW.status <> 'COMPLETED')
      OR (OLD.status = 'DISPUTED' AND NEW.status IN ('CONFIRMED','IN_PROGRESS')
        AND EXISTS (SELECT FROM public."Dispute" WHERE "jobId" = OLD.id)
        AND NOT EXISTS (SELECT FROM public."Dispute" WHERE "jobId" = OLD.id AND status <> 'RESOLVED'))
    ));
  ELSIF TG_TABLE_NAME = 'Bid' THEN
    IF TG_OP <> 'INSERT' THEN
      old_provider := OLD."providerId";
      SELECT "customerId" INTO old_customer FROM public."RepairRequest" WHERE id = OLD."requestId";
    END IF;
    IF TG_OP <> 'DELETE' THEN
      new_provider := NEW."providerId";
      SELECT "customerId" INTO new_customer FROM public."RepairRequest" WHERE id = NEW."requestId";
    END IF;
    acquiring := TG_OP <> 'DELETE' AND NEW.status IN ('PENDING','ACCEPTED') AND (
      TG_OP = 'INSERT' OR (OLD."providerId", OLD."requestId", OLD.status) IS DISTINCT FROM
      (NEW."providerId", NEW."requestId", NEW.status) OR (NEW.status = 'PENDING' AND
        (OLD.price, OLD."etaMinutes", OLD.note) IS DISTINCT FROM (NEW.price, NEW."etaMinutes", NEW.note)));
  ELSIF TG_TABLE_NAME = 'RepairRequest' THEN
    old_customer := OLD."customerId";
    new_customer := NEW."customerId";
    SELECT "providerId" INTO new_provider FROM public."Job" WHERE "requestId" = OLD.id;
    acquiring := new_provider IS NOT NULL AND old_customer IS DISTINCT FROM new_customer;
  END IF;
  PERFORM id FROM public."User" WHERE id IN (old_provider, new_provider, old_customer, new_customer)
    ORDER BY id COLLATE "C" FOR SHARE;
  IF acquiring THEN
    SELECT "providerModerationState" INTO new_state FROM public."User" WHERE id = new_provider AND role = 'PROVIDER';
    IF new_state IS DISTINCT FROM 'ACTIVE' THEN
      RAISE EXCEPTION 'Provider unavailable' USING ERRCODE = '23514';
    END IF;
  ELSIF TG_TABLE_NAME = 'Job' AND TG_OP = 'UPDATE' THEN
    SELECT "providerModerationState" INTO new_state FROM public."User" WHERE id = new_provider;
    IF new_state IN ('SUSPENDED','DEACTIVATED') THEN
      RAISE EXCEPTION 'Provider unavailable' USING ERRCODE = '23514';
    END IF;
  END IF;
  IF TG_OP = 'DELETE' THEN RETURN OLD; END IF;
  RETURN NEW;
END;
$$;

-- Serialize changes to each job's dispute set before testing the last-row case.
-- Provider locks also order predicate changes against moderation.
CREATE FUNCTION public.fixly_guard_commitment_dispute() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  original_job text;
  destination_job text;
  booking record;
BEGIN
  IF current_setting('transaction_isolation') <> 'read committed' THEN
    RAISE EXCEPTION 'Booking commitment operations require Read Committed' USING ERRCODE = '0A000';
  END IF;
  IF TG_OP <> 'INSERT' THEN original_job := OLD."jobId"; END IF;
  IF TG_OP <> 'DELETE' THEN destination_job := NEW."jobId"; END IF;

  PERFORM id FROM public."Job" WHERE id IN (original_job, destination_job)
    ORDER BY id COLLATE "C" FOR NO KEY UPDATE;
  PERFORM id FROM public."User" WHERE id IN (
    SELECT "providerId" FROM public."Job" WHERE id IN (original_job, destination_job)
    UNION
    SELECT "customerId" FROM public."Job" WHERE id IN (original_job, destination_job)
  ) ORDER BY id COLLATE "C" FOR SHARE;

  FOR booking IN
    SELECT j.id, j.status, u."providerModerationState" AS state
    FROM public."Job" j JOIN public."User" u ON u.id = j."providerId"
    WHERE j.id IN (original_job, destination_job)
  LOOP
    IF booking.state = 'ACTIVE' THEN CONTINUE; END IF;
    IF booking.id = destination_job AND NEW.status <> 'RESOLVED'
       AND (TG_OP = 'INSERT' OR OLD.status = 'RESOLVED' OR original_job <> destination_job) THEN
      RAISE EXCEPTION 'Provider unavailable' USING ERRCODE = '23514';
    END IF;
    IF booking.id = original_job AND booking.status = 'DISPUTED' AND OLD.status = 'RESOLVED'
       AND original_job IS DISTINCT FROM destination_job
       AND NOT EXISTS (SELECT FROM public."Dispute" d WHERE d."jobId" = original_job AND d.id <> OLD.id) THEN
      RAISE EXCEPTION 'Provider unavailable' USING ERRCODE = '23514';
    END IF;
  END LOOP;

  IF TG_OP = 'DELETE' THEN RETURN OLD; END IF;
  RETURN NEW;
END;
$$;
REVOKE ALL ON FUNCTION public.fixly_guard_commitment_dispute() FROM PUBLIC;

DROP TRIGGER provider_moderation_dispute ON public."Dispute";
CREATE TRIGGER provider_moderation_dispute BEFORE INSERT OR UPDATE OR DELETE ON public."Dispute"
  FOR EACH ROW EXECUTE FUNCTION public.fixly_guard_commitment_dispute();

CREATE OR REPLACE FUNCTION public.fixly_check_commitment_links() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  old_id text;
  new_id text;
  old_bid_id text;
BEGIN
  IF TG_TABLE_NAME = 'Job' AND TG_OP <> 'INSERT' THEN old_bid_id := OLD."acceptedBidId"; END IF;
  IF TG_TABLE_NAME = 'Dispute' THEN
    IF TG_OP <> 'INSERT' THEN old_id := OLD."jobId"; END IF;
    IF TG_OP <> 'DELETE' THEN new_id := NEW."jobId"; END IF;
  ELSE
    IF TG_OP <> 'INSERT' THEN old_id := OLD.id; END IF;
    IF TG_OP <> 'DELETE' THEN new_id := NEW.id; END IF;
  END IF;
  IF EXISTS (
    SELECT FROM public."Job" j
    LEFT JOIN public."Bid" b ON b.id = j."acceptedBidId"
    LEFT JOIN public."RepairRequest" r ON r.id = j."requestId"
    LEFT JOIN public."User" p ON p.id = j."providerId"
    LEFT JOIN public."User" c ON c.id = j."customerId"
    WHERE (CASE TG_TABLE_NAME WHEN 'Job' THEN j.id WHEN 'Dispute' THEN j.id WHEN 'Bid' THEN j."acceptedBidId" ELSE j."requestId" END)
      IN (old_id, new_id)
      AND (b."providerId" IS DISTINCT FROM j."providerId" OR b."requestId" IS DISTINCT FROM j."requestId"
        OR b.status IS DISTINCT FROM 'ACCEPTED' OR r."customerId" IS DISTINCT FROM j."customerId"
        OR p.role IS DISTINCT FROM 'PROVIDER' OR c.role IS DISTINCT FROM 'CUSTOMER')
  ) OR EXISTS (
    SELECT FROM public."Bid" b WHERE b.status = 'ACCEPTED'
      AND (b.id = old_bid_id OR (TG_TABLE_NAME = 'Bid' AND b.id IN (old_id, new_id)))
      AND NOT EXISTS (SELECT FROM public."Job" j WHERE j."acceptedBidId" = b.id)
  ) THEN
    RAISE EXCEPTION 'Inconsistent booking commitment' USING ERRCODE = '23514';
  END IF;
  RETURN NULL;
END;
$$;

CREATE CONSTRAINT TRIGGER provider_commitment_dispute_links AFTER INSERT OR UPDATE OR DELETE ON public."Dispute"
  DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION public.fixly_check_commitment_links();

COMMIT;
