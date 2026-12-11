import { Prisma } from '../generated/prisma/client.ts';
// Shared participant/owner projection: callers must authenticate and revalidate the session.
export function visibleCasesSql(actor) {
  return Prisma.sql`
        SELECT c.id, 'COMPLAINT'::text AS source, c.category, c.status::text AS status, c."createdAt",
          NULL::text AS "bookingId", NULL::text AS "claimId",
          (c.status = 'SUBMITTED' AND c."reviewStartedAt" IS NULL) AS "canWithdraw"
        FROM "Complaint" c WHERE c."complainantId" = ${actor.userId}
        UNION ALL
        SELECT d.id, 'BOOKING_DISPUTE', COALESCE(d.kind::text, 'LEGACY_BOOKING_DISPUTE'), d.status::text, d."createdAt", j.id, NULL::text, false
        FROM "Dispute" d JOIN "Job" j ON j.id = d."jobId" JOIN "RepairRequest" r ON r.id = j."requestId" JOIN "Bid" b ON b.id = j."acceptedBidId"
        WHERE r."customerId" = j."customerId" AND b."requestId" = j."requestId" AND b."providerId" = j."providerId" AND b.status = 'ACCEPTED'
        AND ((${actor.role} = 'CUSTOMER' AND j."customerId" = ${actor.userId}) OR (${actor.role} = 'PROVIDER' AND j."providerId" = ${actor.userId}))
        UNION ALL
        SELECT d.id, 'WARRANTY_DISPUTE', d.reason, d.status::text, d."createdAt", j.id, c.id, false
        FROM "WarrantyDispute" d JOIN "WarrantyClaim" c ON c.id = d."claimId" JOIN "Warranty" w ON w.id = c."warrantyId" JOIN "Job" j ON j.id = w."jobId"
          JOIN "RepairRequest" r ON r.id = j."requestId" JOIN "Bid" b ON b.id = j."acceptedBidId"
        WHERE c."customerId" = j."customerId" AND r."customerId" = j."customerId" AND b."requestId" = j."requestId" AND b."providerId" = j."providerId" AND b.status = 'ACCEPTED'
        AND ((${actor.role} = 'CUSTOMER' AND j."customerId" = ${actor.userId}) OR (${actor.role} = 'PROVIDER' AND j."providerId" = ${actor.userId}))`;
}
