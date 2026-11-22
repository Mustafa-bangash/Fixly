BEGIN;

ALTER TABLE public."User"
  ADD COLUMN "customerRestricted" BOOLEAN NOT NULL DEFAULT false,
  ADD COLUMN "customerSuspended" BOOLEAN NOT NULL DEFAULT false;

CREATE TABLE public."CustomerModerationEvent" (
  "id" TEXT PRIMARY KEY,
  "staffId" TEXT NOT NULL,
  "customerId" TEXT NOT NULL,
  "action" TEXT NOT NULL,
  "before" JSONB NOT NULL,
  "after" JSONB NOT NULL,
  "reason" TEXT NOT NULL,
  "createdAt" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE INDEX "CustomerModerationEvent_customerId_createdAt_idx"
  ON public."CustomerModerationEvent"("customerId", "createdAt");

CREATE TABLE public."CustomerModerationDelivery" (
  "notificationId" TEXT PRIMARY KEY REFERENCES public."Notification"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  "attempts" INTEGER NOT NULL DEFAULT 0,
  "nextAttemptAt" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "claimToken" TEXT,
  "deliveredAt" TIMESTAMPTZ
);
CREATE INDEX "CustomerModerationDelivery_deliveredAt_nextAttemptAt_idx"
  ON public."CustomerModerationDelivery"("deliveredAt", "nextAttemptAt");

REVOKE ALL ON public."CustomerModerationEvent", public."CustomerModerationDelivery" FROM PUBLIC;

CREATE FUNCTION public.fixly_admin_moderate_customer(
  staff_id TEXT, customer_id TEXT, action_name TEXT, action_reason TEXT, event_id TEXT
) RETURNS JSONB
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp
AS $$
DECLARE
  permission_name TEXT;
  customer_state RECORD;
  before_state JSONB;
  after_state JSONB;
  next_restricted BOOLEAN;
  next_suspended BOOLEAN;
  explanation TEXT;
BEGIN
  IF action_name IS NULL OR action_name NOT IN ('restrict', 'unrestrict', 'suspend', 'unsuspend')
     OR action_reason IS NULL OR char_length(btrim(action_reason)) NOT BETWEEN 3 AND 1000
     OR action_reason ~ '[[:cntrl:]]' THEN
    RAISE EXCEPTION 'Invalid moderation action or reason' USING ERRCODE = '22023';
  END IF;

  permission_name := CASE WHEN action_name IN ('restrict', 'unrestrict')
    THEN 'customers:restrict' ELSE 'customers:suspend' END;
  PERFORM 1 FROM public."AdminStaff" AS staff
  WHERE staff."userId" = staff_id AND staff.enabled
    AND staff.permissions @> ARRAY['admin:access', permission_name]
  FOR SHARE;
  IF NOT FOUND OR NOT public.fixly_admin_eligible(staff_id) THEN
    RAISE EXCEPTION 'Moderation permission required' USING ERRCODE = 'P0001';
  END IF;

  SELECT "customerRestricted", "customerSuspended" INTO customer_state FROM public."User"
  WHERE id = customer_id AND role = 'CUSTOMER' FOR UPDATE;
  IF NOT FOUND THEN RETURN NULL; END IF;

  before_state := jsonb_build_object(
    'restricted', customer_state."customerRestricted", 'suspended', customer_state."customerSuspended");
  next_restricted := CASE action_name WHEN 'restrict' THEN true WHEN 'unrestrict' THEN false
    ELSE customer_state."customerRestricted" END;
  next_suspended := CASE action_name WHEN 'suspend' THEN true WHEN 'unsuspend' THEN false
    ELSE customer_state."customerSuspended" END;
  after_state := jsonb_build_object('restricted', next_restricted, 'suspended', next_suspended);

  IF before_state = after_state THEN
    RETURN jsonb_build_object('customerId', customer_id, 'changed', false, 'state', after_state);
  END IF;

  UPDATE public."User" SET "customerRestricted" = next_restricted, "customerSuspended" = next_suspended,
    "tokenVersion" = "tokenVersion" + CASE WHEN action_name = 'suspend' THEN 1 ELSE 0 END
  WHERE id = customer_id;

  INSERT INTO public."CustomerModerationEvent" (id, "staffId", "customerId", action, "before", "after", reason)
  VALUES (event_id, staff_id, customer_id, action_name, before_state, after_state, action_reason);

  explanation := CASE action_name
    WHEN 'restrict' THEN 'Your account was restricted. You cannot open new service requests or accept bids while this restriction applies.'
    WHEN 'unrestrict' THEN 'The restriction on opening new service requests and accepting bids was removed.'
    WHEN 'suspend' THEN 'Your account was suspended. You cannot sign in or use authenticated Fixly features during suspension.'
    WHEN 'unsuspend' THEN 'Your account suspension was lifted. The suspension no longer blocks sign-in.'
  END;
  IF next_suspended AND action_name IN ('restrict', 'unrestrict') THEN
    explanation := explanation || ' Your suspension remains in effect.';
  ELSIF next_restricted AND action_name = 'unsuspend' THEN
    explanation := explanation || ' The restriction on opening new service requests and accepting bids remains.';
  END IF;

  INSERT INTO public."Notification" (id, "userId", type, payload)
  VALUES (event_id, customer_id, 'STATUS_CHANGE',
    jsonb_build_object('action', action_name, 'message', explanation));
  INSERT INTO public."CustomerModerationDelivery" ("notificationId") VALUES (event_id);

  RETURN jsonb_build_object('customerId', customer_id, 'changed', true, 'state', after_state);
END;
$$;
REVOKE ALL ON FUNCTION public.fixly_admin_moderate_customer(TEXT, TEXT, TEXT, TEXT, TEXT) FROM PUBLIC;
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_catalog.pg_roles WHERE rolname = 'fixly_admin_auth_runtime') THEN
    GRANT EXECUTE ON FUNCTION public.fixly_admin_moderate_customer(TEXT, TEXT, TEXT, TEXT, TEXT)
      TO fixly_admin_auth_runtime;
  END IF;
END;
$$;

-- Lock the customer row in the same transaction as the marketplace write.
CREATE FUNCTION public.fixly_check_customer_request_write(customer_id TEXT) RETURNS VOID
LANGUAGE plpgsql SET search_path = pg_catalog, pg_temp
AS $$
DECLARE blocked BOOLEAN;
BEGIN
  SELECT "customerRestricted" OR "customerSuspended" INTO blocked
    FROM public."User" WHERE id = customer_id AND role = 'CUSTOMER' FOR UPDATE;
  IF blocked THEN
    RAISE EXCEPTION 'FIXLY_CUSTOMER_REQUEST_BLOCKED' USING ERRCODE = '23514';
  END IF;
END;
$$;

CREATE FUNCTION public.fixly_guard_customer_request_write() RETURNS TRIGGER
LANGUAGE plpgsql SET search_path = pg_catalog, pg_temp
AS $$
BEGIN
  IF TG_OP = 'INSERT' THEN
    PERFORM public.fixly_check_customer_request_write(NEW."customerId");
  ELSIF OLD."status" = 'DRAFT' AND (NEW."status" = 'OPEN' OR
      (OLD."submittedAt" IS NULL AND NEW."submittedAt" IS NOT NULL)) THEN
    PERFORM public.fixly_check_customer_request_write(NEW."customerId");
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER repair_request_check_customer_access
BEFORE INSERT OR UPDATE OF status, "submittedAt" ON public."RepairRequest"
FOR EACH ROW EXECUTE FUNCTION public.fixly_guard_customer_request_write();

CREATE FUNCTION public.fixly_guard_customer_booking_write() RETURNS TRIGGER
LANGUAGE plpgsql SET search_path = pg_catalog, pg_temp
AS $$
DECLARE
  request_customer TEXT;
BEGIN
  IF TG_TABLE_NAME = 'Bid' THEN
    IF NEW.status <> 'ACCEPTED' THEN RETURN NEW; END IF;
    IF TG_OP = 'UPDATE' AND OLD.status = 'ACCEPTED' AND OLD."requestId" = NEW."requestId" THEN
      RETURN NEW;
    END IF;
  ELSIF TG_OP = 'UPDATE' AND OLD."acceptedBidId" = NEW."acceptedBidId"
      AND OLD."requestId" = NEW."requestId" AND OLD."customerId" = NEW."customerId" THEN
    RETURN NEW;
  END IF;
  SELECT "customerId" INTO request_customer FROM public."RepairRequest"
  WHERE id = NEW."requestId" FOR UPDATE;
  PERFORM public.fixly_check_customer_request_write(request_customer);
  IF TG_TABLE_NAME = 'Job' THEN
    IF NEW."customerId" IS DISTINCT FROM request_customer THEN
      PERFORM public.fixly_check_customer_request_write(NEW."customerId");
    END IF;
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER bid_check_customer_access
BEFORE INSERT OR UPDATE OF status, "requestId" ON public."Bid"
FOR EACH ROW EXECUTE FUNCTION public.fixly_guard_customer_booking_write();
CREATE TRIGGER job_check_customer_access
BEFORE INSERT OR UPDATE OF "requestId", "acceptedBidId", "customerId" ON public."Job"
FOR EACH ROW EXECUTE FUNCTION public.fixly_guard_customer_booking_write();

-- Prevent a customer send already in flight when a suspension commits.
CREATE FUNCTION public.fixly_guard_customer_message() RETURNS TRIGGER
LANGUAGE plpgsql SET search_path = pg_catalog, pg_temp
AS $$
DECLARE suspended BOOLEAN;
BEGIN
  SELECT "customerSuspended" INTO suspended
    FROM public."User" WHERE id = NEW."senderId" AND role = 'CUSTOMER' FOR UPDATE;
  IF suspended THEN
    RAISE EXCEPTION 'FIXLY_CUSTOMER_SESSION_BLOCKED' USING ERRCODE = '23514';
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER message_check_customer_access
BEFORE INSERT ON public."Message"
FOR EACH ROW EXECUTE FUNCTION public.fixly_guard_customer_message();

COMMIT;
