import { Prisma } from '../generated/prisma/client.ts';
import { prisma } from '../config/prisma.js';
import { AppError } from '../utils/apperror.js';
import { isRepairRequestId } from './providerRequestEligibility.js';
import { createLiveLocationService, lockLocationParticipants } from './liveLocationPolicy.js';
import { getRoadRouteFor } from './bookingRouting.js';

export async function warrantyJourneyFor(db, actor, journeyId) {
  if (!isRepairRequestId(journeyId)) throw new AppError('Invalid warranty journey ID', 400);
  if (!['CUSTOMER', 'PROVIDER'].includes(actor.role) || (actor.expiresAt != null && actor.expiresAt <= Date.now())) throw new AppError('Authentication required', 401);
  const [j] = await db.$queryRaw`
    SELECT w.id, j.id AS "bookingId", j."requestId", w.stage AS "journeyStage", w."journeyStartedAt", w."arrivedAt", w."startedAt", w."completedAt",
      j."customerId", j."providerId", r.latitude, r.longitude, r."locationSource", cl."workflowStatus",
      c."tokenVersion" AS "customerVersion", p."tokenVersion" AS "providerVersion", p."providerLocationEpoch" AS "providerEpoch",
      (c.role = 'CUSTOMER' AND c."isVerified" AND NOT c."customerSuspended") AS "customerAllowed",
      (p.role = 'PROVIDER' AND p."isVerified" AND p."providerModerationState" IN ('ACTIVE','RESTRICTED')) AS "providerAllowed"
    FROM "WarrantyRepairJourney" w JOIN "WarrantyClaim" cl ON cl.id = w."claimId"
    JOIN "Warranty" wa ON wa.id = cl."warrantyId" JOIN "Job" j ON j.id = wa."jobId" AND j."customerId" = cl."customerId"
    JOIN "RepairRequest" r ON r.id = j."requestId" AND r."customerId" = j."customerId"
    JOIN "Bid" b ON b.id = j."acceptedBidId" AND b."requestId" = r.id AND b."providerId" = j."providerId" AND b.status = 'ACCEPTED'
    JOIN "User" c ON c.id = j."customerId" JOIN "User" p ON p.id = j."providerId"
    WHERE w.id = ${journeyId} AND CASE WHEN ${actor.role} = 'CUSTOMER' THEN j."customerId" ELSE j."providerId" END = ${actor.id}`;
  if (!j) throw new AppError('Warranty journey not found', 404);
  if (actor.tokenVersion !== (actor.role === 'CUSTOMER' ? j.customerVersion : j.providerVersion) || !(actor.role === 'CUSTOMER' ? j.customerAllowed : j.providerAllowed)) throw new AppError('Authentication required', 401);
  return { ...j, eligible: Boolean(j.customerAllowed && j.providerAllowed && j.journeyStage === 'ON_THE_WAY' && j.workflowStatus === 'ACCEPTED') };
}
const readState = (tx, journeyId) => tx.warrantyRepairLocation.findMany({ where: { journeyId } });
const service = createLiveLocationService({
  bookingFor: warrantyJourneyFor, readState,
  async changeLocation(actor, journeyId, operation) {
    return prisma.$transaction(async tx => {
      const current = await warrantyJourneyFor(tx, actor, journeyId);
      await tx.$queryRaw`SELECT id FROM "RepairRequest" WHERE id = ${current.requestId} FOR SHARE`;
      await tx.$queryRaw`SELECT id FROM "Job" WHERE id = ${current.bookingId} FOR UPDATE`;
      await tx.$queryRaw`SELECT id FROM "WarrantyRepairJourney" WHERE id = ${journeyId} FOR UPDATE`;
      await lockLocationParticipants(tx, current);
      const journey = await warrantyJourneyFor(tx, actor, journeyId);
      const row = (await readState(tx, journeyId)).find(r => r.role === actor.role);
      return operation(tx, journey, row, Date.now());
    });
  },
  writeStop: (tx, journeyId, role, consentAt) => tx.warrantyRepairLocation.update({ where: { journeyId_role: { journeyId, role } }, data: { expiresAt: new Date(0), consentAt, position: Prisma.DbNull, receivedAt: null } }),
  writeGrant(tx, journeyId, actor, journey, lease, consentAt, expiresAt) {
    const data = { lease, consentAt, expiresAt, tokenVersion: actor.tokenVersion, providerEpoch: journey.providerEpoch };
    return tx.warrantyRepairLocation.upsert({ where: { journeyId_role: { journeyId, role: actor.role } }, create: { journeyId, role: actor.role, ...data }, update: { ...data, position: Prisma.DbNull, receivedAt: null } });
  },
  writePosition: (tx, journeyId, actor, position, now, expiresAt) => tx.warrantyRepairLocation.update({ where: { journeyId_role: { journeyId, role: actor.role } }, data: { position, receivedAt: new Date(now), expiresAt } }),
});
export const getWarrantyLocation = service.getLocationSnapshot;
export const setWarrantySharing = service.setLocationSharing;
export const recordWarrantyLocation = service.recordLocation;
export const getWarrantyRoadRoute = (actor, id) => getRoadRouteFor(actor, id, getWarrantyLocation, `warranty:${id}`);
export const authorizeWarrantyTracking = async (actor, id) => { await warrantyJourneyFor(prisma, actor, id); return true; };
export async function cleanWarrantyLocations() {
  await prisma.$executeRaw`
    UPDATE "WarrantyRepairLocation" l SET position = NULL, "receivedAt" = NULL
    FROM "WarrantyRepairJourney" w JOIN "WarrantyClaim" cl ON cl.id = w."claimId" JOIN "Warranty" wa ON wa.id = cl."warrantyId"
    JOIN "Job" j ON j.id = wa."jobId" JOIN "User" c ON c.id = j."customerId" JOIN "User" p ON p.id = j."providerId"
    WHERE l."journeyId" = w.id AND l.position IS NOT NULL AND (
      l."receivedAt" <= ${new Date(Date.now() - 60000)} OR l."expiresAt" <= ${new Date()} OR
      w.stage <> 'ON_THE_WAY' OR cl."workflowStatus" <> 'ACCEPTED' OR l."providerEpoch" <> p."providerLocationEpoch" OR
      c."customerSuspended" OR NOT c."isVerified" OR NOT p."isVerified" OR p."providerModerationState" NOT IN ('ACTIVE','RESTRICTED') OR
      l."tokenVersion" <> CASE WHEN l.role = 'CUSTOMER' THEN c."tokenVersion" ELSE p."tokenVersion" END
    )`;
}
