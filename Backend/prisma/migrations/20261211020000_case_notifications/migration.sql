BEGIN;
ALTER TYPE "NotificationType" ADD VALUE IF NOT EXISTS 'CASE_UPDATE';
CREATE TABLE "CaseNotificationDelivery" (
 "notificationId" TEXT PRIMARY KEY REFERENCES "Notification"(id) ON DELETE RESTRICT ON UPDATE CASCADE,
 "userId" TEXT NOT NULL REFERENCES "User"(id) ON DELETE RESTRICT ON UPDATE CASCADE,
 "eventKey" TEXT NOT NULL, source TEXT NOT NULL CHECK (source IN ('COMPLAINT','BOOKING_DISPUTE','WARRANTY_DISPUTE')),
 "caseId" TEXT NOT NULL, "eventKind" TEXT NOT NULL CHECK ("eventKind" IN ('COMPLAINT_SUBMITTED','COMPLAINT_WITHDRAWN','DISPUTE_OPENED','REVIEW_STARTED','INFORMATION_REQUESTED','RESPONSE_RECEIVED','ESCALATED','RESOLVED','DISMISSED')),
 "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
 "availableAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP, "dispatchedAt" TIMESTAMPTZ(3),
 attempts INTEGER NOT NULL DEFAULT 0 CHECK (attempts >= 0), revision INTEGER NOT NULL DEFAULT 0 CHECK (revision >= 0)
);
CREATE UNIQUE INDEX "CaseNotificationDelivery_userId_eventKey_key" ON "CaseNotificationDelivery"("userId","eventKey");
CREATE INDEX "CaseNotificationDelivery_dispatchedAt_availableAt_idx" ON "CaseNotificationDelivery"("dispatchedAt","availableAt");
CREATE INDEX "CaseNotificationDelivery_userId_createdAt_notificationId_idx" ON "CaseNotificationDelivery"("userId","createdAt","notificationId");
CREATE FUNCTION fixly_case_notice(recipient TEXT, case_source TEXT, case_id TEXT, event_kind TEXT, event_key TEXT) RETURNS void LANGUAGE plpgsql AS $$
DECLARE notice_id TEXT;
BEGIN
 IF case_source='COMPLAINT' AND NOT EXISTS (SELECT 1 FROM "Complaint" WHERE id=case_id AND "complainantId"=recipient) THEN RAISE EXCEPTION 'Private complaint recipient mismatch'; END IF;
 PERFORM pg_advisory_xact_lock(hashtextextended(recipient || ':' || event_key, 7441));
 IF EXISTS (SELECT 1 FROM "CaseNotificationDelivery" WHERE "userId" = recipient AND "eventKey" = event_key) THEN RETURN; END IF;
 notice_id := gen_random_uuid()::text;
 INSERT INTO "Notification" (id,"userId",type,payload,"isRead","createdAt") VALUES (notice_id,recipient,'CASE_UPDATE',NULL,false,CURRENT_TIMESTAMP AT TIME ZONE 'UTC');
 INSERT INTO "CaseNotificationDelivery" ("notificationId","userId","eventKey",source,"caseId","eventKind") VALUES (notice_id,recipient,event_key,case_source,case_id,event_kind);
END $$;
CREATE FUNCTION fixly_case_notice_event() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE customer_id TEXT; provider_id TEXT;
BEGIN
 IF TG_TABLE_NAME = 'ComplaintEvent' THEN
  IF NEW.kind NOT IN ('CREATED','WITHDRAWN') THEN RETURN NEW; END IF;
  SELECT "complainantId" INTO customer_id FROM "Complaint" WHERE id = NEW."complaintId";
  PERFORM fixly_case_notice(customer_id,'COMPLAINT',NEW."complaintId",CASE WHEN NEW.kind='CREATED' THEN 'COMPLAINT_SUBMITTED' ELSE 'COMPLAINT_WITHDRAWN' END,'complaint-event:' || NEW.id);
 ELSIF TG_TABLE_NAME = 'Dispute' THEN
  IF NEW.kind IS NULL OR NEW.kind::text NOT IN ('PROVIDER_IDENTITY_MISMATCH','SERVICE_COMPLETION_CONCERN','CUSTOMER_PAYMENT_CONCERN','PROVIDER_PAYMENT_CONCERN') THEN RETURN NEW; END IF;
  SELECT j."customerId",j."providerId" INTO customer_id,provider_id FROM "Job" j JOIN "RepairRequest" r ON r.id=j."requestId" JOIN "Bid" b ON b.id=j."acceptedBidId"
  WHERE j.id=NEW."jobId" AND r."customerId"=j."customerId" AND b."requestId"=j."requestId" AND b."providerId"=j."providerId" AND b.status='ACCEPTED';
  IF customer_id IS NOT NULL THEN
   PERFORM fixly_case_notice(customer_id,'BOOKING_DISPUTE',NEW.id,'DISPUTE_OPENED','booking-dispute:' || NEW.id);
   PERFORM fixly_case_notice(provider_id,'BOOKING_DISPUTE',NEW.id,'DISPUTE_OPENED','booking-dispute:' || NEW.id);
  END IF;
 ELSE
  SELECT j."customerId",j."providerId" INTO customer_id,provider_id FROM "WarrantyClaim" c JOIN "Warranty" w ON w.id=c."warrantyId" JOIN "Job" j ON j.id=w."jobId" JOIN "RepairRequest" r ON r.id=j."requestId" JOIN "Bid" b ON b.id=j."acceptedBidId"
  WHERE c.id=NEW."claimId" AND c."customerId"=j."customerId" AND r."customerId"=j."customerId" AND b."requestId"=j."requestId" AND b."providerId"=j."providerId" AND b.status='ACCEPTED';
  IF customer_id IS NOT NULL THEN
   PERFORM fixly_case_notice(customer_id,'WARRANTY_DISPUTE',NEW.id,'DISPUTE_OPENED','warranty-dispute:' || NEW.id);
   PERFORM fixly_case_notice(provider_id,'WARRANTY_DISPUTE',NEW.id,'DISPUTE_OPENED','warranty-dispute:' || NEW.id);
  END IF;
 END IF;
 RETURN NEW;
END $$;
CREATE TRIGGER "ComplaintEvent_case_notice" AFTER INSERT ON "ComplaintEvent" FOR EACH ROW EXECUTE FUNCTION fixly_case_notice_event();
CREATE TRIGGER "Dispute_case_notice" AFTER INSERT ON "Dispute" FOR EACH ROW EXECUTE FUNCTION fixly_case_notice_event();
CREATE TRIGGER "WarrantyDispute_case_notice" AFTER INSERT ON "WarrantyDispute" FOR EACH ROW EXECUTE FUNCTION fixly_case_notice_event();
CREATE FUNCTION fixly_guard_case_notice() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN
 IF TG_OP='INSERT' THEN
  IF NEW.source='COMPLAINT' AND NOT EXISTS (SELECT 1 FROM "Complaint" WHERE id=NEW."caseId" AND "complainantId"=NEW."userId") THEN RAISE EXCEPTION 'Private complaint recipient mismatch'; END IF;
  IF NOT EXISTS (SELECT 1 FROM "Notification" n WHERE n.id=NEW."notificationId" AND n."userId"=NEW."userId" AND n.type::text='CASE_UPDATE' AND n.payload IS NULL) THEN RAISE EXCEPTION 'Invalid case notification recipient'; END IF;
 ELSE
  IF (to_jsonb(NEW)-ARRAY['availableAt','dispatchedAt','attempts','revision']) IS DISTINCT FROM (to_jsonb(OLD)-ARRAY['availableAt','dispatchedAt','attempts','revision']) THEN RAISE EXCEPTION 'Case notification identity is immutable'; END IF;
 END IF;
 RETURN NEW;
END $$;
CREATE TRIGGER "CaseNotificationDelivery_guard" BEFORE INSERT OR UPDATE ON "CaseNotificationDelivery" FOR EACH ROW EXECUTE FUNCTION fixly_guard_case_notice();
CREATE FUNCTION fixly_guard_case_notification_record() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN
 IF OLD.type::text='CASE_UPDATE' THEN
  IF TG_OP='DELETE' THEN RAISE EXCEPTION 'Case notifications are retained'; END IF;
  IF (to_jsonb(NEW)-'isRead') IS DISTINCT FROM (to_jsonb(OLD)-'isRead') THEN RAISE EXCEPTION 'Case notification content is immutable'; END IF;
 END IF;
 IF TG_OP='DELETE' THEN RETURN OLD; END IF;
 RETURN NEW;
END $$;
CREATE TRIGGER "Notification_case_guard" BEFORE UPDATE OR DELETE ON "Notification" FOR EACH ROW EXECUTE FUNCTION fixly_guard_case_notification_record();
COMMIT;
