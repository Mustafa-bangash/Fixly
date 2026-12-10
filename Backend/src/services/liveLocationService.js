import { prisma } from "../config/prisma.js";
import { AppError } from "../utils/apperror.js";
import { isRepairRequestId } from "./providerRequestEligibility.js";
import { createLiveLocationService, lockLocationParticipants as lockParticipants } from "./liveLocationPolicy.js";
export { validLocation } from "./liveLocationPolicy.js";
const roles = ["CUSTOMER", "PROVIDER"];
const notFound = () => new AppError("Booking not found", 404);
const visibleFor = 60_000;
async function bookingFor(db, actor, bookingId) {
  if (!isRepairRequestId(bookingId)) throw new AppError("Invalid booking ID", 400);
  if (!roles.includes(actor.role) || (actor.expiresAt != null && actor.expiresAt <= Date.now())) {
    throw new AppError("Authentication required", 401);
  }
  const [booking] = await db.$queryRaw`
    SELECT j."requestId", j.status, j."journeyStage", j."journeyStartedAt", j."arrivedAt", j."startedAt", j."completedAt",
      j."customerId", j."providerId", r.status AS "requestStatus", r.latitude, r.longitude, r."locationSource",
      c."tokenVersion" AS "customerVersion", p."tokenVersion" AS "providerVersion", p."providerLocationEpoch" AS "providerEpoch",
      (c.role = 'CUSTOMER' AND c."isVerified" AND NOT c."customerSuspended") AS "customerAllowed",
      (p.role = 'PROVIDER' AND p."isVerified" AND p."providerModerationState" IN ('ACTIVE','RESTRICTED')) AS "providerAllowed"
    FROM "Job" j JOIN "RepairRequest" r ON r.id = j."requestId" AND r."customerId" = j."customerId"
      JOIN "Bid" b ON b.id = j."acceptedBidId" AND b."requestId" = r.id AND b."providerId" = j."providerId" AND b.status = 'ACCEPTED'
      JOIN "User" c ON c.id = j."customerId" JOIN "User" p ON p.id = j."providerId"
    WHERE j.id = ${bookingId} AND
      CASE WHEN ${actor.role} = 'CUSTOMER' THEN j."customerId" ELSE j."providerId" END = ${actor.id}`;
  if (!booking) throw notFound();
  const customer = actor.role === "CUSTOMER";
  if (actor.tokenVersion !== (customer ? booking.customerVersion : booking.providerVersion) ||
      !(customer ? booking.customerAllowed : booking.providerAllowed)) {
    throw new AppError("Authentication required", 401);
  }
  const eligible = booking.customerAllowed && booking.providerAllowed && booking.journeyStage === "ON_THE_WAY" &&
    booking.status === "CONFIRMED" && booking.requestStatus === "CONFIRMED" && booking.startedAt == null && booking.completedAt == null;
  return { ...booking, eligible };
}

async function readState(db, bookingId) {
  return db.$queryRaw`
    SELECT "role", "lease", "tokenVersion", "providerEpoch", "consentAt", "expiresAt", "receivedAt", "position", "providerEpoch"
    FROM "BookingLiveLocation" WHERE "jobId" = ${bookingId}`;
}

export async function authorizeBookingSubscription(actor, bookingId) {
  await bookingFor(prisma, actor, bookingId);
  return true;
}

async function changeLocation(actor, bookingId, operation) {
  return prisma.$transaction(async tx => {
    const current = await bookingFor(tx, actor, bookingId);
    // Match the request-first lock order used by booking lifecycle transitions.
    await tx.$queryRaw`SELECT id FROM "RepairRequest" WHERE id = ${current.requestId} FOR SHARE`;
    await tx.$queryRaw`SELECT id FROM "Job" WHERE id = ${bookingId} FOR UPDATE`;
    await lockParticipants(tx, current);
    const booking = await bookingFor(tx, actor, bookingId);
    const row = (await readState(tx, bookingId)).find(value => value.role === actor.role);
    return operation(tx, booking, row, Date.now());
  });
}

export const { getLocationSnapshot, setLocationSharing, recordLocation } = createLiveLocationService({
 bookingFor, readState, changeLocation,
 async writeStop(tx, bookingId, role, consentAt) {
      await tx.$executeRaw`UPDATE "BookingLiveLocation" SET "expiresAt" = ${new Date(0)}, "consentAt" = ${consentAt},
        "position" = NULL, "receivedAt" = NULL
        WHERE "jobId" = ${bookingId} AND role = ${role}`;
 },
 async writeGrant(tx, bookingId, actor, booking, lease, consentAt, expiresAt) {
    await tx.$executeRaw`
      INSERT INTO "BookingLiveLocation" ("jobId", role, lease, "consentAt", "expiresAt", "tokenVersion", "providerEpoch")
      VALUES (${bookingId}, ${actor.role}, ${lease}, ${consentAt}, ${expiresAt}, ${actor.tokenVersion}, ${booking.providerEpoch})
      ON CONFLICT ("jobId", role) DO UPDATE SET lease = EXCLUDED.lease, "consentAt" = EXCLUDED."consentAt",
        "expiresAt" = EXCLUDED."expiresAt", "tokenVersion" = EXCLUDED."tokenVersion", "providerEpoch" = EXCLUDED."providerEpoch", position = NULL, "receivedAt" = NULL`;
 },
 async writePosition(tx, bookingId, actor, position, now, expiresAt) {
    await tx.$executeRaw`UPDATE "BookingLiveLocation" SET position = ${JSON.stringify(position)}::jsonb,
      "receivedAt" = ${new Date(now)}, "expiresAt" = ${expiresAt}
      WHERE "jobId" = ${bookingId} AND role = ${actor.role}`;
 }
});
export async function cleanBookingLocations() {
  const cutoff = new Date(Date.now() - visibleFor);
  await prisma.$executeRaw`
    UPDATE "BookingLiveLocation" l SET position = NULL, "receivedAt" = NULL
    FROM "Job" j JOIN "RepairRequest" r ON r.id = j."requestId"
    JOIN "User" c ON c.id = j."customerId" JOIN "User" p ON p.id = j."providerId"
    WHERE l."jobId" = j.id AND l.position IS NOT NULL AND (
      l."receivedAt" <= ${cutoff} OR l."expiresAt" <= ${new Date()} OR
      j."journeyStage" IS DISTINCT FROM 'ON_THE_WAY' OR j.status <> 'CONFIRMED' OR r.status <> 'CONFIRMED' OR
      j."startedAt" IS NOT NULL OR j."completedAt" IS NOT NULL OR
      l."providerEpoch" <> p."providerLocationEpoch" OR c."customerSuspended" OR NOT c."isVerified" OR NOT p."isVerified" OR
      l."tokenVersion" <> CASE WHEN l.role = 'CUSTOMER' THEN c."tokenVersion" ELSE p."tokenVersion" END
    )`;
}
