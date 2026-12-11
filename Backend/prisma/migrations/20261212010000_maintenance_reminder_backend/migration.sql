-- CreateTable
CREATE TABLE "MaintenanceRule" (
    "id" TEXT NOT NULL,
    "kind" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "active" BOOLEAN NOT NULL DEFAULT false,
    "revision" INTEGER NOT NULL DEFAULT 1,
    "sourceCategoryId" TEXT,
    "sourceSubcategoryId" TEXT,
    "targetCategoryId" TEXT NOT NULL,
    "targetSubcategoryId" TEXT,
    "intervalMonths" INTEGER,
    "intervalDays" INTEGER,
    "startsOn" DATE NOT NULL,
    "endsOn" DATE,
    "historicalFrom" DATE,
    "seasonStartMonth" INTEGER,
    "seasonStartDay" INTEGER,
    "seasonEndMonth" INTEGER,
    "seasonEndDay" INTEGER,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "MaintenanceRule_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "MaintenancePreference" (
    "customerId" TEXT NOT NULL,
    "kind" TEXT NOT NULL,
    "inApp" BOOLEAN NOT NULL,
    "email" BOOLEAN NOT NULL DEFAULT false,
    "emailConsentAt" TIMESTAMPTZ(3),
    "updatedAt" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "MaintenancePreference_pkey" PRIMARY KEY ("customerId","kind")
);

-- CreateTable
CREATE TABLE "MaintenanceCycle" (
    "id" TEXT NOT NULL,
    "customerId" TEXT NOT NULL,
    "ruleId" TEXT NOT NULL,
    "kind" TEXT NOT NULL,
    "sourceJobId" TEXT,
    "occurrenceKey" TEXT NOT NULL,
    "dueOn" DATE NOT NULL,
    "issuedAt" TIMESTAMPTZ(3) NOT NULL,
    "dismissedAt" TIMESTAMPTZ(3),
    "followUpDueOn" DATE,
    "followUpStatus" TEXT NOT NULL DEFAULT 'NOT_APPLICABLE',

    CONSTRAINT "MaintenanceCycle_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "MaintenanceDelivery" (
    "id" TEXT NOT NULL,
    "cycleId" TEXT NOT NULL,
    "phase" TEXT NOT NULL,
    "businessDate" DATE NOT NULL,
    "createdAt" TIMESTAMPTZ(3) NOT NULL,
    "notificationId" TEXT,
    "emailState" TEXT NOT NULL DEFAULT 'NONE',
    "emailConsentAt" TIMESTAMPTZ(3),

    CONSTRAINT "MaintenanceDelivery_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "MaintenanceEngineState" (
    "id" TEXT NOT NULL,
    "activeDay" DATE,
    "lastCompletedDay" DATE,
    "ruleCursor" TEXT NOT NULL DEFAULT '',
    "customerCursor" TEXT,

    CONSTRAINT "MaintenanceEngineState_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "MaintenanceRule_active_id_idx" ON "MaintenanceRule"("active", "id");

-- CreateIndex
CREATE INDEX "MaintenanceCycle_customerId_kind_issuedAt_idx" ON "MaintenanceCycle"("customerId", "kind", "issuedAt");

-- CreateIndex
CREATE INDEX "MaintenanceCycle_customerId_ruleId_followUpStatus_idx" ON "MaintenanceCycle"("customerId", "ruleId", "followUpStatus");

-- CreateIndex
CREATE UNIQUE INDEX "MaintenanceCycle_customerId_ruleId_occurrenceKey_key" ON "MaintenanceCycle"("customerId", "ruleId", "occurrenceKey");

-- CreateIndex
CREATE UNIQUE INDEX "MaintenanceDelivery_notificationId_key" ON "MaintenanceDelivery"("notificationId");

-- CreateIndex
CREATE INDEX "MaintenanceDelivery_businessDate_cycleId_idx" ON "MaintenanceDelivery"("businessDate", "cycleId");

-- CreateIndex
CREATE UNIQUE INDEX "MaintenanceDelivery_cycleId_phase_key" ON "MaintenanceDelivery"("cycleId", "phase");

-- AddForeignKey
ALTER TABLE "MaintenanceRule" ADD CONSTRAINT "MaintenanceRule_sourceCategoryId_fkey" FOREIGN KEY ("sourceCategoryId") REFERENCES "ServiceCategory"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "MaintenanceRule" ADD CONSTRAINT "MaintenanceRule_sourceCategoryId_sourceSubcategoryId_fkey" FOREIGN KEY ("sourceCategoryId", "sourceSubcategoryId") REFERENCES "ServiceSubcategory"("categoryId", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "MaintenanceRule" ADD CONSTRAINT "MaintenanceRule_targetCategoryId_fkey" FOREIGN KEY ("targetCategoryId") REFERENCES "ServiceCategory"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "MaintenanceRule" ADD CONSTRAINT "MaintenanceRule_targetCategoryId_targetSubcategoryId_fkey" FOREIGN KEY ("targetCategoryId", "targetSubcategoryId") REFERENCES "ServiceSubcategory"("categoryId", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "MaintenancePreference" ADD CONSTRAINT "MaintenancePreference_customerId_fkey" FOREIGN KEY ("customerId") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "MaintenanceCycle" ADD CONSTRAINT "MaintenanceCycle_customerId_fkey" FOREIGN KEY ("customerId") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "MaintenanceCycle" ADD CONSTRAINT "MaintenanceCycle_ruleId_fkey" FOREIGN KEY ("ruleId") REFERENCES "MaintenanceRule"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "MaintenanceCycle" ADD CONSTRAINT "MaintenanceCycle_sourceJobId_fkey" FOREIGN KEY ("sourceJobId") REFERENCES "Job"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "MaintenanceDelivery" ADD CONSTRAINT "MaintenanceDelivery_cycleId_fkey" FOREIGN KEY ("cycleId") REFERENCES "MaintenanceCycle"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "MaintenanceDelivery" ADD CONSTRAINT "MaintenanceDelivery_notificationId_fkey" FOREIGN KEY ("notificationId") REFERENCES "Notification"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE "MaintenanceRule" ADD CONSTRAINT "MaintenanceRule_configuration_check" CHECK (
  kind IN ('DIRECT','RELATED','SEASONAL') AND length(btrim(name)) BETWEEN 1 AND 120 AND revision > 0
  AND ("endsOn" IS NULL OR "endsOn" >= "startsOn")
  AND ("historicalFrom" IS NULL OR "historicalFrom" <= "startsOn")
  AND ("sourceSubcategoryId" IS NULL OR "sourceCategoryId" IS NOT NULL)
  AND CASE WHEN kind = 'SEASONAL' THEN
    "sourceCategoryId" IS NULL AND "sourceSubcategoryId" IS NULL AND "historicalFrom" IS NULL
    AND "intervalMonths" IS NULL AND "intervalDays" IS NULL
    AND "seasonStartMonth" IS NOT NULL AND "seasonStartDay" IS NOT NULL
    AND "seasonEndMonth" IS NOT NULL AND "seasonEndDay" IS NOT NULL
    AND make_date(2000,"seasonStartMonth","seasonStartDay") IS NOT NULL
    AND make_date(2000,"seasonEndMonth","seasonEndDay") IS NOT NULL
  ELSE
    "sourceCategoryId" IS NOT NULL
    AND (("intervalMonths" IS NOT NULL AND "intervalMonths" > 0 AND "intervalDays" IS NULL)
      OR ("intervalDays" IS NOT NULL AND "intervalDays" > 0 AND "intervalMonths" IS NULL))
    AND "seasonStartMonth" IS NULL AND "seasonStartDay" IS NULL AND "seasonEndMonth" IS NULL AND "seasonEndDay" IS NULL
    AND (kind <> 'DIRECT' OR ("sourceCategoryId" = "targetCategoryId" AND "sourceSubcategoryId" IS NOT DISTINCT FROM "targetSubcategoryId"))
  END
);
ALTER TABLE "MaintenancePreference" ADD CONSTRAINT "MaintenancePreference_consent_check" CHECK (
  kind IN ('DIRECT','RELATED','SEASONAL') AND email = ("emailConsentAt" IS NOT NULL)
);
ALTER TABLE "MaintenanceCycle" ADD CONSTRAINT "MaintenanceCycle_lifecycle_check" CHECK (
  kind IN ('DIRECT','RELATED','SEASONAL')
  AND ((kind = 'SEASONAL' AND "sourceJobId" IS NULL) OR (kind <> 'SEASONAL' AND "sourceJobId" IS NOT NULL))
  AND "followUpStatus" IN ('NOT_APPLICABLE','PENDING','SENT','SUPPRESSED')
  AND ((kind = 'DIRECT' AND "followUpDueOn" IS NOT NULL AND "followUpStatus" <> 'NOT_APPLICABLE')
    OR (kind <> 'DIRECT' AND "followUpDueOn" IS NULL AND "followUpStatus" = 'NOT_APPLICABLE'))
);
ALTER TABLE "MaintenanceDelivery" ADD CONSTRAINT "MaintenanceDelivery_channel_check" CHECK (
  phase IN ('INITIAL','FOLLOW_UP') AND "emailState" IN ('NONE','PREPARED','CANCELLED')
  AND ("emailState" = 'NONE') = ("emailConsentAt" IS NULL)
  AND ("notificationId" IS NOT NULL OR "emailState" <> 'NONE')
);
ALTER TABLE "MaintenanceEngineState" ADD CONSTRAINT "MaintenanceEngineState_singleton_check" CHECK (id = 'daily');
INSERT INTO "MaintenanceEngineState" (id) VALUES ('daily');

-- Preserve cycle identity and promotion history when future configuration is managed.
CREATE FUNCTION fixly_maintenance_rule_identity() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN
  IF (NEW.kind,NEW."sourceCategoryId",NEW."sourceSubcategoryId",NEW."targetCategoryId",NEW."targetSubcategoryId")
    IS DISTINCT FROM (OLD.kind,OLD."sourceCategoryId",OLD."sourceSubcategoryId",OLD."targetCategoryId",OLD."targetSubcategoryId") THEN
    RAISE EXCEPTION 'Create a new rule for a different reminder type or catalog relationship';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER "MaintenanceRule_identity" BEFORE UPDATE ON "MaintenanceRule"
  FOR EACH ROW EXECUTE FUNCTION fixly_maintenance_rule_identity();

CREATE INDEX "maintenance_completed_history_idx" ON "Job" ("customerId","completedAt" DESC,id DESC)
  WHERE status='COMPLETED' AND "serviceOutcome"='RESOLVED';
CREATE INDEX "maintenance_applicable_booking_idx" ON "Job" ("customerId","confirmedAt");
CREATE UNIQUE INDEX "MaintenanceRule_active_direct_target_key"
  ON "MaintenanceRule" ("targetCategoryId", COALESCE("targetSubcategoryId",'')) WHERE active AND kind='DIRECT';

