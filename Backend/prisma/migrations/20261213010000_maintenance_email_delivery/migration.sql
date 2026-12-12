CREATE TABLE "MaintenanceEmailDispatch" (
 "id" TEXT PRIMARY KEY,
 "deliveryId" TEXT NOT NULL UNIQUE REFERENCES "MaintenanceDelivery"(id) ON DELETE RESTRICT,
 "state" TEXT NOT NULL DEFAULT 'READY' CHECK ("state" IN ('READY','IN_FLIGHT','ACCEPTED','DELIVERED','BOUNCED','UNKNOWN','FAILED','CANCELLED')),
 "stage" TEXT NOT NULL DEFAULT 'LIST' CHECK ("stage" IN ('LIST','CONTACT','CAMPAIGN','SEND')),
 "attempts" INTEGER NOT NULL DEFAULT 0 CHECK ("attempts" BETWEEN 0 AND 3),
 "sendAttempts" INTEGER NOT NULL DEFAULT 0 CHECK ("sendAttempts" BETWEEN 0 AND 3),
 "notBefore" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
 "leaseUntil" TIMESTAMPTZ(3),
 "listId" INTEGER UNIQUE,
 "campaignId" INTEGER UNIQUE,
 "acceptedAt" TIMESTAMPTZ(3),
 "deliveredAt" TIMESTAMPTZ(3),
 "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
 "updatedAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE INDEX "MaintenanceEmailDispatch_state_notBefore_idx" ON "MaintenanceEmailDispatch"("state","notBefore");
CREATE TABLE "EmailUsage" (
 "id" TEXT PRIMARY KEY,
 "kind" TEXT NOT NULL CHECK ("kind" IN ('ESSENTIAL','MAINTENANCE')),
 "units" INTEGER NOT NULL CHECK ("units" > 0),
 "state" TEXT NOT NULL DEFAULT 'RESERVED' CHECK ("state" IN ('RESERVED','ACCEPTED','REJECTED','UNKNOWN')),
 "dispatchId" TEXT REFERENCES "MaintenanceEmailDispatch"(id) ON DELETE RESTRICT,
 "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE INDEX "EmailUsage_createdAt_kind_idx" ON "EmailUsage"("createdAt","kind");
CREATE TABLE "EmailQuotaSafety" (
 "id" TEXT PRIMARY KEY CHECK (id = 'brevo'),
 "safeAfter" TIMESTAMPTZ(3) NOT NULL
);
-- Existing sends before accounting was installed must age out first.
INSERT INTO "EmailQuotaSafety" VALUES ('brevo', CURRENT_TIMESTAMP + INTERVAL '24 hours');
