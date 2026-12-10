// All callers hold the request and job locks. Evaluate persisted state after each
// completion/payment operation, including retries, in that same transaction.
export async function activateWarranty(tx, jobId) {
  await tx.$executeRaw`
    WITH instant AS MATERIALIZED (SELECT date_trunc('milliseconds', clock_timestamp()) AS now)
    UPDATE "Job" j SET "warrantyActivatedAt" = instant.now,
      "warrantyExpiresAt" = instant.now + j."warrantyDays" * INTERVAL '24 hours'
    FROM instant
    WHERE j.id = ${jobId} AND j."warrantyDays" > 0 AND j."warrantyActivatedAt" IS NULL
      AND j.status = 'COMPLETED' AND j."completedAt" IS NOT NULL AND j."serviceOutcome" = 'RESOLVED'
      AND NOT EXISTS (SELECT 1 FROM "Dispute" d WHERE d."jobId" = j.id
        AND d.kind IN ('CUSTOMER_PAYMENT_CONCERN', 'PROVIDER_PAYMENT_CONCERN') AND d.status <> 'RESOLVED')
      AND EXISTS (SELECT 1 FROM "Payment" p WHERE p."jobId" = j.id AND p.method = 'CASH'
        AND p."cashManaged" AND p.status = 'PAID'
        AND EXISTS (SELECT 1 FROM "CashPaymentAction" a WHERE a."paymentId" = p.id
          AND a.action = 'confirm' AND a.role = 'CUSTOMER' AND a.amount = p.amount)
        AND EXISTS (SELECT 1 FROM "CashPaymentAction" a WHERE a."paymentId" = p.id
          AND a.action = 'confirm' AND a.role = 'PROVIDER' AND a.amount = p.amount))`;
}

export function warrantySnapshot(job, now = new Date()) {
  const durationDays = job.warrantyDays ?? 0;
  const activatedAt = job.warrantyActivatedAt ?? null;
  const expiresAt = job.warrantyExpiresAt ?? null;
  const remainingMilliseconds = expiresAt ? Math.max(0, +new Date(expiresAt) - +now) : 0;
  const status = !durationDays ? 'NOT_OFFERED' : activatedAt ?
    (remainingMilliseconds > 0 ? 'ACTIVE' : 'EXPIRED') :
    (job.serviceOutcome && job.serviceOutcome !== 'RESOLVED') || job.status === 'CANCELLED' ? 'NOT_ELIGIBLE' :
    job.status !== 'COMPLETED' || !job.completedAt ? 'AWAITING_COMPLETION' : 'AWAITING_PAYMENT';
  return { status, durationDays, coverage: durationDays ? 'WORKMANSHIP_ONLY' : null,
    activatedAt, expiresAt, remainingMilliseconds };
}
