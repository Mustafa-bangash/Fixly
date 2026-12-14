CREATE TABLE "EmergencyBroadcastJob" (
 "requestId" TEXT PRIMARY KEY REFERENCES "RepairRequest"(id) ON DELETE RESTRICT,
 "state" TEXT NOT NULL DEFAULT 'PENDING' CHECK (state IN ('PENDING','COMPLETE','SUPPRESSED')),
 "providerCursor" TEXT NOT NULL DEFAULT '',
 "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE INDEX "EmergencyBroadcastJob_state_createdAt_idx" ON "EmergencyBroadcastJob"(state,"createdAt","requestId");
CREATE TABLE "EmergencyNotificationDelivery" (
 "notificationId" TEXT PRIMARY KEY REFERENCES "Notification"(id) ON DELETE RESTRICT,
 "userId" TEXT NOT NULL REFERENCES "User"(id) ON DELETE RESTRICT,
 "requestId" TEXT NOT NULL REFERENCES "RepairRequest"(id) ON DELETE RESTRICT,
 "bidId" TEXT REFERENCES "Bid"(id) ON DELETE RESTRICT,
 "bookingId" TEXT REFERENCES "Job"(id) ON DELETE RESTRICT,
 "eventKind" TEXT NOT NULL CHECK ("eventKind" IN ('REQUEST','BID','ACCEPTED')),
 "subjectId" TEXT NOT NULL,
 "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
 "availableAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
 "dispatchedAt" TIMESTAMPTZ(3),
 attempts INTEGER NOT NULL DEFAULT 0 CHECK (attempts >= 0),
 revision INTEGER NOT NULL DEFAULT 0 CHECK (revision >= 0),
 UNIQUE ("userId","eventKind","subjectId"),
 CHECK (("eventKind"='REQUEST' AND "bidId" IS NULL AND "bookingId" IS NULL)
   OR ("eventKind"='BID' AND "bidId" IS NOT NULL AND "bookingId" IS NULL)
   OR ("eventKind"='ACCEPTED' AND "bidId" IS NOT NULL AND "bookingId" IS NOT NULL))
);
CREATE INDEX "EmergencyNotificationDelivery_userId_createdAt_idx" ON "EmergencyNotificationDelivery"("userId","createdAt","notificationId");
CREATE INDEX "EmergencyNotificationDelivery_dispatch_idx" ON "EmergencyNotificationDelivery"("dispatchedAt","availableAt");

-- Only future submission transitions are enrolled; no historical request backfill.
CREATE FUNCTION fixly_emergency_submission() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
 IF OLD.status='DRAFT' AND NEW.status='OPEN' AND NEW."isEmergency"
    AND NEW."submittedAt" IS NOT NULL AND NEW."biddingDeadline" IS NOT NULL THEN
  INSERT INTO "EmergencyBroadcastJob" ("requestId") VALUES (NEW.id) ON CONFLICT DO NOTHING;
 END IF;
 RETURN NEW;
END $$;
CREATE TRIGGER emergency_submission AFTER UPDATE OF status ON "RepairRequest"
 FOR EACH ROW EXECUTE FUNCTION fixly_emergency_submission();

CREATE FUNCTION fixly_emergency_bid_notification() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE recipient TEXT; notice TEXT;
BEGIN
 SELECT "customerId" INTO recipient FROM "RepairRequest" WHERE id=NEW."requestId" AND "isEmergency";
 IF recipient IS NOT NULL AND NEW.status='PENDING' THEN
  notice:=gen_random_uuid()::text;
  INSERT INTO "Notification" (id,"userId",type,payload,"isRead","createdAt")
  VALUES (notice,recipient,'NEW_BID',jsonb_build_object('emergency',true,'eventKind','BID','requestId',NEW."requestId"),false,CURRENT_TIMESTAMP);
  INSERT INTO "EmergencyNotificationDelivery" ("notificationId","userId","requestId","bidId","eventKind","subjectId")
  VALUES (notice,recipient,NEW."requestId",NEW.id,'BID',NEW.id);
 END IF;
 RETURN NEW;
END $$;
CREATE TRIGGER emergency_bid_notification AFTER INSERT ON "Bid"
 FOR EACH ROW EXECUTE FUNCTION fixly_emergency_bid_notification();

CREATE FUNCTION fixly_emergency_acceptance_notification() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE notice TEXT;
BEGIN
 IF NEW.status='CONFIRMED' AND EXISTS (
   SELECT FROM "RepairRequest" r JOIN "Bid" b ON b.id=NEW."acceptedBidId"
   WHERE r.id=NEW."requestId" AND r."isEmergency" AND r."customerId"=NEW."customerId"
     AND b."requestId"=r.id AND b."providerId"=NEW."providerId" AND b.status='ACCEPTED'
 ) THEN
  notice:=gen_random_uuid()::text;
  INSERT INTO "Notification" (id,"userId",type,payload,"isRead","createdAt")
  VALUES (notice,NEW."providerId",'BID_ACCEPTED',jsonb_build_object('emergency',true,'eventKind','ACCEPTED','requestId',NEW."requestId"),false,CURRENT_TIMESTAMP);
  INSERT INTO "EmergencyNotificationDelivery" ("notificationId","userId","requestId","bidId","bookingId","eventKind","subjectId")
  VALUES (notice,NEW."providerId",NEW."requestId",NEW."acceptedBidId",NEW.id,'ACCEPTED',NEW.id);
 END IF;
 RETURN NEW;
END $$;
CREATE TRIGGER emergency_acceptance_notification AFTER INSERT ON "Job"
 FOR EACH ROW EXECUTE FUNCTION fixly_emergency_acceptance_notification();
