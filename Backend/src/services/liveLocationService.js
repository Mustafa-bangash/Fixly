import { prisma } from "../config/prisma.js";
import { AppError } from "../utils/apperror.js";
import { isRepairRequestId } from "./providerRequestEligibility.js";

const freshFor = 30_000;
const visibleFor = 60_000;
const leaseFor = 90_000;
const maxSharingAccuracy = 10_000;
const roles = ["CUSTOMER", "PROVIDER"];
const within = (value, min, max) => Number.isFinite(value) && value >= min && value <= max;
const notFound = () => new AppError("Booking not found", 404);
const invalidStage = () => new AppError("Location sharing is unavailable for this booking", 409);

export function validLocation(bookingId, body, now = Date.now()) {
  if (!isRepairRequestId(bookingId) || !body || Array.isArray(body) || typeof body !== "object" ||
      Object.keys(body).some(key => !["lease", "latitude", "longitude", "accuracy", "heading", "speed", "capturedAt"].includes(key)) ||
      !isRepairRequestId(body.lease) || !within(body.latitude, -90, 90) || !within(body.longitude, -180, 180) ||
      !within(body.accuracy, 0, maxSharingAccuracy) ||
      (body.heading != null && (!within(body.heading, 0, 360) || body.heading === 360)) ||
      (body.speed != null && !within(body.speed, 0, 150)) ||
      !Number.isSafeInteger(body.capturedAt) || !within(body.capturedAt, now - freshFor, now + 5000)) {
    throw new AppError("Invalid location sample", 400);
  }
  const { latitude, longitude, accuracy, heading, speed, capturedAt } = body;
  return { latitude, longitude, accuracy, heading: heading ?? null, speed: speed ?? null, capturedAt };
}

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
    SELECT "role", "lease", "tokenVersion", "consentAt", "expiresAt", "receivedAt", "position", "providerEpoch"
    FROM "BookingLiveLocation" WHERE "jobId" = ${bookingId}`;
}

function expiry(actor, now) {
  return new Date(Math.min(now + leaseFor, actor.expiresAt ?? Infinity));
}

export async function authorizeBookingSubscription(actor, bookingId) {
  await bookingFor(prisma, actor, bookingId);
  return true;
}

export async function getLocationSnapshot(actor, bookingId, { rejectAfterArrival = false } = {}) {
  // A single snapshot keeps the ownership, lifecycle and location reads consistent.
  return prisma.$transaction(async tx => {
    const booking = await bookingFor(tx, actor, bookingId);
    if (rejectAfterArrival && booking.arrivedAt) throw invalidStage();
    if (!booking.eligible) return { eligible: false, participants: [] };
    await lockParticipants(tx, booking);
    const rows = await readState(tx, bookingId);
    const now = Date.now();
    if (actor.expiresAt != null && actor.expiresAt <= now) throw new AppError("Authentication required", 401);
    const participants = roles.map(role => {
      const customer = role === "CUSTOMER";
      const row = rows.find(value => value.role === role);
      const sharing = Boolean(row && +row.expiresAt > now &&
        row.providerEpoch === booking.providerEpoch && row.tokenVersion === (customer ? booking.customerVersion : booking.providerVersion) &&
        +row.consentAt >= +booking.journeyStartedAt);
      const position = sharing && row.position && row.position.capturedAt + visibleFor > now ? {
        ...row.position, receivedAt: row.receivedAt.toISOString(),
        freshUntil: row.position.capturedAt + freshFor, visibleUntil: row.position.capturedAt + visibleFor,
      } : null;
      return { role, ...(role === actor.role && { sharingRevision: row ? +row.consentAt : null }),
        sharingStartedAt: sharing ? +row.consentAt : null, userId: customer ? booking.customerId : booking.providerId, sharing,
        sharingUntil: sharing ? +row.expiresAt : null, position };
    });
    const destination = ["GPS", "MAP_PIN"].includes(booking.locationSource) &&
      within(booking.latitude, -90, 90) && within(booking.longitude, -180, 180)
      ? { latitude: booking.latitude, longitude: booking.longitude } : null;
    return { eligible: true, serverTime: now, participants, destination };
  }, { isolationLevel: "RepeatableRead" });
}

function lockParticipants(tx, { customerId, providerId }) {
  return tx.$queryRaw`SELECT id FROM "User" WHERE id IN (${customerId}, ${providerId}) ORDER BY id COLLATE "C" FOR SHARE`;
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

export async function setLocationSharing(actor, bookingId, body) {
  if (!body || typeof body.enabled !== "boolean" ||
      Object.keys(body).some(key => !["enabled", "lease", "revision"].includes(key)) ||
      (body.lease !== null && !isRepairRequestId(body.lease)) ||
      (body.enabled && (body.lease === null || (body.revision !== null && !Number.isSafeInteger(body.revision))))) {
    throw new AppError("Invalid sharing request", 400);
  }
  const { enabled, lease, revision } = body;
  return changeLocation(actor, bookingId, async (tx, booking, row, now) => {
    if (!enabled) {
      // A delayed stop from an old tab cannot turn off a newer explicit grant.
      if (!row || +row.expiresAt === 0 || (lease !== null && row.lease !== lease)) {
        return { sharing: false, changed: false };
      }
      await tx.$executeRaw`UPDATE "BookingLiveLocation" SET "expiresAt" = ${new Date(0)}, "consentAt" = ${new Date(Math.max(now, +row.consentAt + 1))},
        "position" = NULL, "receivedAt" = NULL
        WHERE "jobId" = ${bookingId} AND role = ${actor.role}`;
      return { sharing: false, changed: true };
    }
    if (!booking.eligible) throw invalidStage();
    if (row?.lease === lease) {
      if (row.providerEpoch !== booking.providerEpoch || +row.expiresAt <= now || row.tokenVersion !== actor.tokenVersion) throw invalidStage();
      return { sharing: true, changed: false, revision: +row.consentAt };
    }
    if (revision !== (row ? +row.consentAt : null)) throw new AppError("Sharing changed on another device", 409);
    if (row && row.providerEpoch === booking.providerEpoch && +row.expiresAt > now && now - +row.consentAt < 2000) throw new AppError("Please wait before starting sharing again", 429);
    const consentAt = new Date(Math.max(now, +(row?.consentAt ?? 0) + 1));
    await tx.$executeRaw`
      INSERT INTO "BookingLiveLocation" ("jobId", role, lease, "consentAt", "expiresAt", "tokenVersion", "providerEpoch")
      VALUES (${bookingId}, ${actor.role}, ${lease}, ${consentAt}, ${expiry(actor, now)}, ${actor.tokenVersion}, ${booking.providerEpoch})
      ON CONFLICT ("jobId", role) DO UPDATE SET lease = EXCLUDED.lease, "consentAt" = EXCLUDED."consentAt",
        "expiresAt" = EXCLUDED."expiresAt", "tokenVersion" = EXCLUDED."tokenVersion", "providerEpoch" = EXCLUDED."providerEpoch", position = NULL, "receivedAt" = NULL`;
    return { sharing: true, changed: true, revision: +consentAt };
  });
}

export async function recordLocation(actor, bookingId, body) {
  const position = validLocation(bookingId, body);
  return changeLocation(actor, bookingId, async (tx, booking, row, now) => {
    if (!booking.eligible) throw invalidStage();
    if (position.capturedAt + freshFor <= now) return { accepted: false, changed: false };
    if (!row || row.providerEpoch !== booking.providerEpoch || row.lease !== body.lease || +row.expiresAt <= now || row.tokenVersion !== actor.tokenVersion) {
      throw new AppError("Location sharing is inactive", 409);
    }
    if (position.capturedAt < +row.consentAt - 1000 || position.capturedAt <= row.position?.capturedAt) {
      return { accepted: false, changed: false };
    }
    if (row.receivedAt && now - +row.receivedAt < 4000) throw new AppError("Location updates are too frequent", 429);
    await tx.$executeRaw`UPDATE "BookingLiveLocation" SET position = ${JSON.stringify(position)}::jsonb,
      "receivedAt" = ${new Date(now)}, "expiresAt" = ${expiry(actor, now)}
      WHERE "jobId" = ${bookingId} AND role = ${actor.role}`;
    return { accepted: true, changed: true };
  });
}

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
