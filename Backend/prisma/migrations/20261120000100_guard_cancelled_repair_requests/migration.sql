-- Bid and Job writes share the request lock used by cancellation and chat.
-- Existing rows are preserved. An update cannot move a cancelled request's
-- historical bid or booking to a different request.
CREATE FUNCTION guard_cancelled_request_write() RETURNS trigger
LANGUAGE plpgsql AS $$
DECLARE
  previous_request_id text;
  request_status "RequestStatus";
BEGIN
  IF TG_OP = 'UPDATE' THEN
    previous_request_id := OLD."requestId";
  END IF;

  FOR request_status IN
    SELECT status FROM "RepairRequest"
    WHERE id IN (NEW."requestId", previous_request_id)
    ORDER BY id FOR UPDATE
  LOOP
    IF request_status = 'CANCELLED' THEN
      RAISE EXCEPTION 'Repair request is cancelled' USING ERRCODE = '23514';
    END IF;
  END LOOP;
  RETURN NEW;
END;
$$;

CREATE TRIGGER bid_reject_cancelled_request
BEFORE INSERT OR UPDATE ON "Bid"
FOR EACH ROW EXECUTE FUNCTION guard_cancelled_request_write();

CREATE TRIGGER job_reject_cancelled_request
BEFORE INSERT OR UPDATE OF "requestId", "acceptedBidId" ON "Job"
FOR EACH ROW EXECUTE FUNCTION guard_cancelled_request_write();

CREATE FUNCTION guard_cancelled_request_status() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF OLD.status = 'CANCELLED' AND NEW.status <> 'CANCELLED' THEN
    RAISE EXCEPTION 'Repair request is cancelled' USING ERRCODE = '23514';
  END IF;
  RETURN NEW;
END;
$$;

CREATE TRIGGER repair_request_keep_cancelled
BEFORE UPDATE OF status ON "RepairRequest"
FOR EACH ROW EXECUTE FUNCTION guard_cancelled_request_status();
