BEGIN;
-- The source write and its inbox row commit together. Only routing IDs and
-- event codes are stored. The dispatcher never sends this payload to sockets.
CREATE UNIQUE INDEX "Notification_lifecycle_event" ON "Notification" ("userId",(payload->>'eventKey'))
 WHERE payload->>'channel'='lifecycle';
CREATE INDEX "Notification_lifecycle_pending" ON "Notification" ("createdAt",id)
 WHERE payload->>'channel'='lifecycle' AND payload->>'pending'='true';
CREATE INDEX "Notification_lifecycle_list" ON "Notification" ("userId","createdAt",id)
 WHERE payload->>'channel'='lifecycle';

CREATE FUNCTION fixly_lifecycle_notice(recipient text, kind text, event_key text,
 request_id text, booking_id text, claim_id text) RETURNS void LANGUAGE plpgsql AS $$
BEGIN
 IF recipient IS NULL OR kind IS NULL THEN RETURN; END IF;
 INSERT INTO "Notification" (id,"userId",type,payload,"createdAt")
 VALUES(gen_random_uuid()::text,recipient,
   CASE WHEN kind='OFFER' THEN 'NEW_BID' ELSE 'STATUS_CHANGE' END::"NotificationType",
   jsonb_strip_nulls(jsonb_build_object('channel','lifecycle','pending',true,'eventKind',kind,
     'eventKey',kind || ':' || event_key,'requestId',request_id,'bookingId',booking_id,'claimId',claim_id)),
   clock_timestamp() AT TIME ZONE 'UTC')
 ON CONFLICT ("userId",(payload->>'eventKey')) WHERE payload->>'channel'='lifecycle' DO NOTHING;
END $$;

CREATE FUNCTION fixly_offer_notice() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE recipient text; emergency boolean;
BEGIN
 IF NEW.status <> 'PENDING' THEN RETURN NEW; END IF;
 SELECT "customerId","isEmergency" INTO recipient,emergency FROM "RepairRequest" WHERE id=NEW."requestId";
 IF TG_OP='INSERT' THEN
   -- EmergencyNotificationDelivery already owns the initial emergency offer.
   IF NOT emergency THEN PERFORM fixly_lifecycle_notice(recipient,'OFFER',NEW.id,NEW."requestId",NULL,NULL); END IF;
 ELSIF OLD.status='PENDING' AND
   (OLD.price,OLD."etaMinutes",OLD."warrantyDays",trim(OLD.note)) IS DISTINCT FROM
   (NEW.price,NEW."etaMinutes",NEW."warrantyDays",trim(NEW.note)) THEN
   -- A later revision may legitimately restore earlier terms.
   PERFORM fixly_lifecycle_notice(recipient,'OFFER_REVISED',NEW.id || ':' || txid_current(),NEW."requestId",NULL,NULL);
 END IF;
 RETURN NEW;
END $$;
CREATE TRIGGER lifecycle_offer AFTER INSERT OR UPDATE OF price,note,"etaMinutes","warrantyDays" ON "Bid"
 FOR EACH ROW EXECUTE FUNCTION fixly_offer_notice();

CREATE FUNCTION fixly_booking_notice() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE booking text; kind text; recipient text;
BEGIN
 IF TG_TABLE_NAME='CashPaymentAction' THEN
   IF NEW.role <> 'PROVIDER' OR NEW.action='dispute' THEN RETURN NEW; END IF;
   SELECT "jobId" INTO booking FROM "Payment" WHERE id=NEW."paymentId";
 ELSE
   booking:=NEW.id;
 END IF;
 SELECT j."customerId" INTO recipient FROM "Job" j JOIN "RepairRequest" r ON r.id=j."requestId"
 JOIN "Bid" b ON b.id=j."acceptedBidId" AND b."requestId"=r.id AND b."providerId"=j."providerId"
 WHERE j.id=booking AND j."customerId"=r."customerId" AND b.status='ACCEPTED';
 IF TG_TABLE_NAME='CashPaymentAction' THEN
   kind:=CASE NEW.action WHEN 'propose' THEN 'PAYMENT_PROPOSED' WHEN 'confirm' THEN 'CASH_RECEIVED'
     WHEN 'accept' THEN 'PAYMENT_ACCEPTED' WHEN 'reject' THEN 'PAYMENT_REJECTED' END;
   PERFORM fixly_lifecycle_notice(recipient,kind,NEW."paymentId" || ':' || NEW.version,NULL,booking,NULL);
 ELSE
   FOR kind IN SELECT event FROM (VALUES
     ('TRAVELLING',OLD."journeyStartedAt" IS NULL AND NEW."journeyStartedAt" IS NOT NULL),
     ('ARRIVED',OLD."arrivedAt" IS NULL AND NEW."arrivedAt" IS NOT NULL),
     ('REPAIR_STARTED',OLD."startedAt" IS NULL AND NEW."startedAt" IS NOT NULL),
     ('OUTCOME',OLD."outcomeReportedAt" IS NULL AND NEW."outcomeReportedAt" IS NOT NULL AND NEW."serviceOutcome" IS NOT NULL),
     ('WARRANTY_ACTIVE',OLD."warrantyActivatedAt" IS NULL AND NEW."warrantyActivatedAt" IS NOT NULL)
   ) AS transitions(event,changed) WHERE changed LOOP
     PERFORM fixly_lifecycle_notice(recipient,kind,booking,NULL,booking,NULL);
   END LOOP;
 END IF;
 RETURN NEW;
END $$;
CREATE TRIGGER lifecycle_booking AFTER UPDATE OF "journeyStartedAt","arrivedAt","startedAt","outcomeReportedAt","warrantyActivatedAt"
 ON "Job" FOR EACH ROW EXECUTE FUNCTION fixly_booking_notice();
CREATE TRIGGER lifecycle_cash AFTER INSERT ON "CashPaymentAction" FOR EACH ROW EXECUTE FUNCTION fixly_booking_notice();

CREATE FUNCTION fixly_warranty_notice() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE claim text; kind text; recipient text; booking text; provider text;
BEGIN
 IF TG_TABLE_NAME='WarrantyClaim' THEN
   claim:=NEW.id;
   IF OLD."workflowStatus"='SUBMITTED' AND NEW."workflowStatus" IN ('ACCEPTED','REJECTED') THEN
     kind:='CLAIM_' || NEW."workflowStatus";
   END IF;
 ELSIF TG_TABLE_NAME='WarrantyRevisitAction' THEN
   claim:=NEW."claimId";
   IF NEW.action IN ('propose','counter','accept','reject') THEN kind:='REVISIT_' || upper(NEW.action); END IF;
 ELSIF TG_TABLE_NAME='WarrantyRepairAction' THEN
   SELECT "claimId" INTO claim FROM "WarrantyRepairJourney" WHERE id=NEW."journeyId";
   IF NEW.action='propose-parts' THEN kind:='PARTS_QUOTE'; END IF;
 ELSE
   claim:=NEW."claimId";
   IF TG_OP='UPDATE' AND OLD.stage=NEW.stage THEN RETURN NEW; END IF;
   IF NEW.stage IN ('ON_THE_WAY','ARRIVED','REPAIR_STARTED','SERVICE_OUTCOME') THEN kind:='WARRANTY_' || NEW.stage; END IF;
 END IF;
 IF kind IS NULL THEN RETURN NEW; END IF;
 SELECT j."customerId",j.id,j."providerId" INTO recipient,booking,provider
 FROM "WarrantyClaim" c JOIN "Warranty" w ON w.id=c."warrantyId" JOIN "Job" j ON j.id=w."jobId"
 JOIN "RepairRequest" r ON r.id=j."requestId" JOIN "Bid" b ON b.id=j."acceptedBidId"
 WHERE c.id=claim AND c."customerId"=j."customerId" AND r."customerId"=j."customerId"
 AND b."requestId"=r.id AND b."providerId"=j."providerId" AND b.status='ACCEPTED';
 IF TG_TABLE_NAME IN ('WarrantyRevisitAction','WarrantyRepairAction') THEN
   IF NEW."actorId" IS DISTINCT FROM provider THEN RETURN NEW; END IF;
 END IF;
 PERFORM fixly_lifecycle_notice(recipient,kind,NEW.id,NULL,booking,claim);
 RETURN NEW;
END $$;
CREATE TRIGGER lifecycle_claim AFTER UPDATE OF "workflowStatus" ON "WarrantyClaim" FOR EACH ROW EXECUTE FUNCTION fixly_warranty_notice();
CREATE TRIGGER lifecycle_revisit AFTER INSERT ON "WarrantyRevisitAction" FOR EACH ROW EXECUTE FUNCTION fixly_warranty_notice();
CREATE TRIGGER lifecycle_repair AFTER INSERT OR UPDATE OF stage ON "WarrantyRepairJourney" FOR EACH ROW EXECUTE FUNCTION fixly_warranty_notice();
CREATE TRIGGER lifecycle_parts AFTER INSERT ON "WarrantyRepairAction" FOR EACH ROW EXECUTE FUNCTION fixly_warranty_notice();

-- Existing case triggers handle complaint submission/withdrawal and dispute creation.
CREATE FUNCTION fixly_customer_case_status() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE recipient text; source text; kind text;
BEGIN
 IF OLD.status=NEW.status THEN RETURN NEW; END IF;
 kind:=CASE NEW.status::text WHEN 'UNDER_REVIEW' THEN 'REVIEW_STARTED' WHEN 'ESCALATED' THEN 'ESCALATED'
   WHEN 'RESOLVED' THEN 'RESOLVED' WHEN 'CLOSED' THEN 'DISMISSED' END;
 IF kind IS NULL THEN RETURN NEW; END IF;
 IF TG_TABLE_NAME='Complaint' THEN
   source:='COMPLAINT'; recipient:=NEW."complainantId";
 ELSIF TG_TABLE_NAME='Dispute' THEN
   source:='BOOKING_DISPUTE'; SELECT "customerId" INTO recipient FROM "Job" WHERE id=NEW."jobId";
 ELSE
   source:='WARRANTY_DISPUTE'; SELECT "customerId" INTO recipient FROM "WarrantyClaim" WHERE id=NEW."claimId";
 END IF;
 IF EXISTS (SELECT 1 FROM "User" WHERE id=recipient AND role='CUSTOMER') THEN
   PERFORM fixly_case_notice(recipient,source,NEW.id,kind,source || ':' || NEW.id || ':' || NEW.status::text);
 END IF;
 RETURN NEW;
END $$;
CREATE TRIGGER customer_complaint_status AFTER UPDATE OF status ON "Complaint" FOR EACH ROW EXECUTE FUNCTION fixly_customer_case_status();
CREATE TRIGGER customer_dispute_status AFTER UPDATE OF status ON "Dispute" FOR EACH ROW EXECUTE FUNCTION fixly_customer_case_status();
CREATE TRIGGER customer_warranty_status AFTER UPDATE OF status ON "WarrantyDispute" FOR EACH ROW EXECUTE FUNCTION fixly_customer_case_status();
COMMIT;
