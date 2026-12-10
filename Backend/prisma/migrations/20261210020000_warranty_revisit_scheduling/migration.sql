BEGIN;
-- New tables only. No historical claims, warranty terms or original bookings are rewritten.
CREATE TABLE "WarrantyRevisitProposal" (
  id TEXT PRIMARY KEY,
  "claimId" TEXT NOT NULL REFERENCES "WarrantyClaim"(id) ON DELETE RESTRICT ON UPDATE CASCADE,
  "proposerId" TEXT NOT NULL REFERENCES "User"(id) ON DELETE RESTRICT ON UPDATE CASCADE,
  "proposerRole" "Role" NOT NULL,
  "appointmentAt" TIMESTAMPTZ(3) NOT NULL,
  status TEXT NOT NULL DEFAULT 'PENDING',
  "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "respondedAt" TIMESTAMPTZ(3),
  "responderId" TEXT REFERENCES "User"(id) ON DELETE RESTRICT ON UPDATE CASCADE,
  "finishedAt" TIMESTAMPTZ(3),
  "previousProposalId" TEXT REFERENCES "WarrantyRevisitProposal"(id) ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT "WarrantyRevisitProposal_state_check" CHECK (
    "proposerRole" IN ('CUSTOMER', 'PROVIDER') AND "appointmentAt" > "createdAt"
    AND ("respondedAt" IS NULL) = ("responderId" IS NULL)
    AND ("respondedAt" IS NULL OR "respondedAt" >= "createdAt")
    AND ("finishedAt" IS NULL OR "finishedAt" >= COALESCE("respondedAt", "createdAt"))
    AND ((status = 'PENDING' AND "respondedAt" IS NULL AND "finishedAt" IS NULL)
      OR (status = 'CONFIRMED' AND "respondedAt" IS NOT NULL AND "finishedAt" IS NULL AND "responderId" <> "proposerId")
      OR (status IN ('REJECTED','COUNTERED','REPLACED') AND "respondedAt" IS NOT NULL AND "finishedAt" IS NOT NULL AND "responderId" <> "proposerId")
      OR (status = 'CANCELLED' AND "finishedAt" IS NOT NULL))
  )
);
CREATE UNIQUE INDEX "WarrantyRevisitProposal_previousProposalId_key" ON "WarrantyRevisitProposal"("previousProposalId");
CREATE INDEX "WarrantyRevisitProposal_claimId_createdAt_id_idx" ON "WarrantyRevisitProposal"("claimId", "createdAt", id);
CREATE UNIQUE INDEX "WarrantyRevisitProposal_one_pending" ON "WarrantyRevisitProposal"("claimId") WHERE status = 'PENDING';
CREATE UNIQUE INDEX "WarrantyRevisitProposal_one_confirmed" ON "WarrantyRevisitProposal"("claimId") WHERE status = 'CONFIRMED';
CREATE TABLE "WarrantyRevisitAction" (
  id TEXT PRIMARY KEY,
  "claimId" TEXT NOT NULL REFERENCES "WarrantyClaim"(id) ON DELETE RESTRICT ON UPDATE CASCADE,
  "actorId" TEXT NOT NULL REFERENCES "User"(id) ON DELETE RESTRICT ON UPDATE CASCADE,
  "submissionKey" TEXT NOT NULL,
  "payloadHash" TEXT NOT NULL,
  action TEXT NOT NULL CHECK (action IN ('propose','accept','reject','counter')),
  "proposalId" TEXT NOT NULL REFERENCES "WarrantyRevisitProposal"(id) ON DELETE RESTRICT ON UPDATE CASCADE,
  "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE UNIQUE INDEX "WarrantyRevisitAction_claimId_actorId_submissionKey_key" ON "WarrantyRevisitAction"("claimId", "actorId", "submissionKey");
CREATE FUNCTION fixly_guard_revisit_history() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_TABLE_NAME = 'WarrantyRevisitAction' OR TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'Revisit history is retained' USING ERRCODE = '23514';
  END IF;
  IF (NEW.id, NEW."claimId", NEW."proposerId", NEW."proposerRole", NEW."appointmentAt", NEW."createdAt", NEW."previousProposalId")
    IS DISTINCT FROM
    (OLD.id, OLD."claimId", OLD."proposerId", OLD."proposerRole", OLD."appointmentAt", OLD."createdAt", OLD."previousProposalId")
    OR NOT ((OLD.status = 'PENDING' AND NEW.status IN ('CONFIRMED','REJECTED','COUNTERED','CANCELLED'))
      OR (OLD.status = 'CONFIRMED' AND NEW.status IN ('REPLACED','CANCELLED')
        AND (NEW."respondedAt", NEW."responderId") IS NOT DISTINCT FROM (OLD."respondedAt", OLD."responderId"))) THEN
    RAISE EXCEPTION 'Invalid revisit history transition' USING ERRCODE = '23514';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER "WarrantyRevisitProposal_guard" BEFORE UPDATE OR DELETE ON "WarrantyRevisitProposal"
  FOR EACH ROW EXECUTE FUNCTION fixly_guard_revisit_history();
CREATE TRIGGER "WarrantyRevisitAction_guard" BEFORE UPDATE OR DELETE ON "WarrantyRevisitAction"
  FOR EACH ROW EXECUTE FUNCTION fixly_guard_revisit_history();
COMMIT;
