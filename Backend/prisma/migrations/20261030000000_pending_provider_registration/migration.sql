CREATE TABLE "PendingProviderRegistration" (
    "id" TEXT NOT NULL,
    "email" TEXT NOT NULL,
    "fullName" TEXT NOT NULL,
    "phone" TEXT NOT NULL,
    "passwordHash" TEXT NOT NULL,
    "challengeHash" TEXT NOT NULL,
    "expiresAt" TIMESTAMP(3) NOT NULL,
    "codeHash" TEXT,
    "otpExpiresAt" TIMESTAMP(3),
    "attemptCount" INTEGER NOT NULL DEFAULT 0,
    "lastSentAt" TIMESTAMP(3),
    "requestTimes" TIMESTAMP(3)[] DEFAULT ARRAY[]::TIMESTAMP(3)[],
    "recoveryHash" TEXT,
    "recoveryExpiresAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "PendingProviderRegistration_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "PendingProviderRegistration_email_key" ON "PendingProviderRegistration"("email");
CREATE UNIQUE INDEX "PendingProviderRegistration_challengeHash_key" ON "PendingProviderRegistration"("challengeHash");
CREATE UNIQUE INDEX "PendingProviderRegistration_recoveryHash_key" ON "PendingProviderRegistration"("recoveryHash");
CREATE INDEX "PendingProviderRegistration_expiresAt_idx" ON "PendingProviderRegistration"("expiresAt");
