-- Extend both checks together to allow a request-scoped customer event.
ALTER TABLE "EmergencyNotificationDelivery"
  DROP CONSTRAINT "EmergencyNotificationDelivery_eventKind_check",
  DROP CONSTRAINT "EmergencyNotificationDelivery_check",
  ADD CONSTRAINT "EmergencyNotificationDelivery_eventKind_check"
    CHECK ("eventKind" IN ('REQUEST','BID','ACCEPTED','NO_BIDS')),
  ADD CONSTRAINT "EmergencyNotificationDelivery_check" CHECK (
    ("eventKind" IN ('REQUEST','NO_BIDS') AND "bidId" IS NULL AND "bookingId" IS NULL)
    OR ("eventKind"='BID' AND "bidId" IS NOT NULL AND "bookingId" IS NULL)
    OR ("eventKind"='ACCEPTED' AND "bidId" IS NOT NULL AND "bookingId" IS NOT NULL)
  );

CREATE INDEX "RepairRequest_emergency_deadline_idx"
  ON "RepairRequest" ("biddingDeadline", id)
  WHERE "isEmergency" AND status='OPEN' AND "biddingDeadline" IS NOT NULL;
