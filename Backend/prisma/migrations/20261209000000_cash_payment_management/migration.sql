ALTER TYPE "DisputeKind" ADD VALUE 'CUSTOMER_PAYMENT_CONCERN';
ALTER TYPE "DisputeKind" ADD VALUE 'PROVIDER_PAYMENT_CONCERN';
ALTER TABLE "Payment" ADD COLUMN "cashManaged" BOOLEAN NOT NULL DEFAULT false;
CREATE TABLE "CashPaymentAction" (
  "paymentId" TEXT NOT NULL REFERENCES "Payment"(id) ON UPDATE CASCADE,
  version INTEGER NOT NULL CHECK (version >= 0),
  role "Role" NOT NULL,
  action TEXT NOT NULL CHECK (action IN ('propose','accept','reject','confirm','dispute')),
  amount DECIMAL(65,30),
  reason TEXT,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY ("paymentId", version)
);
