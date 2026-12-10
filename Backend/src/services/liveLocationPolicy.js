import { prisma } from "../config/prisma.js";
import { AppError } from "../utils/apperror.js";
import { isRepairRequestId } from "./providerRequestEligibility.js";
const freshFor = 30_000;
const visibleFor = 60_000;
const leaseFor = 90_000;
const maxSharingAccuracy = 10_000;
const roles = ["CUSTOMER", "PROVIDER"];
const within = (value, min, max) => Number.isFinite(value) && value >= min && value <= max;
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

function expiry(actor, now) {
  return new Date(Math.min(now + leaseFor, actor.expiresAt ?? Infinity));
}

export function lockLocationParticipants(tx, { customerId, providerId }) {
  return tx.$queryRaw`SELECT id FROM "User" WHERE id IN (${customerId}, ${providerId}) ORDER BY id COLLATE "C" FOR SHARE`;
}


// Shared consent leases, freshness, visibility, epochs, revisions and upload policy.
// Adapters supply participant authorization, transaction locks and isolated storage.
export function createLiveLocationService({ bookingFor, readState, changeLocation, writeStop, writeGrant, writePosition }) {
async function getLocationSnapshot(actor, bookingId, { rejectAfterArrival = false } = {}) {
  // A single snapshot keeps the ownership, lifecycle and location reads consistent.
  return prisma.$transaction(async tx => {
    const booking = await bookingFor(tx, actor, bookingId);
    if (rejectAfterArrival && booking.arrivedAt) throw invalidStage();
    if (!booking.eligible) return { eligible: false, participants: [] };
    await lockLocationParticipants(tx, booking);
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

async function setLocationSharing(actor, bookingId, body) {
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
      await writeStop(tx, bookingId, actor.role, new Date(Math.max(now, +row.consentAt + 1)));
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
    await writeGrant(tx, bookingId, actor, booking, lease, consentAt, expiry(actor, now));
    return { sharing: true, changed: true, revision: +consentAt };
  });
}

async function recordLocation(actor, bookingId, body) {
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
    await writePosition(tx, bookingId, actor, position, now, expiry(actor, now));
    return { accepted: true, changed: true };
  });
}

  return { getLocationSnapshot, setLocationSharing, recordLocation };
}
