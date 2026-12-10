import { authorizeWarrantyTracking, getWarrantyLocation } from './warrantyRepairLocationService.js';
import { clearBookingRoute } from './bookingRouting.js';
import { providerAccessDenied } from "./providerModerationPolicy.js";
import jwt from "jsonwebtoken";
import { prisma } from "../config/prisma.js";
import { AUTH_COOKIE_NAME } from "../utils/cookieOptions.js";
import { canUseMarketplaceSession, getCookieValue } from "../middleware/socketAuth.js";
import { authorizeBookingSubscription, getLocationSnapshot } from "./liveLocationService.js";

export function registerLiveLocationSocket(io) {
  const namespace = io.of("/booking-location");
  namespace.use(async (socket, next) => {
    try {
      const origin = socket.handshake.headers.origin;
      if (origin && origin !== (process.env.CLIENT_URL || "http://localhost:5173")) throw new Error();
      const token = socket.handshake.auth?.token ??
        getCookieValue(socket.handshake.headers.cookie, AUTH_COOKIE_NAME);
      const decoded = jwt.verify(token, process.env.JWT_SECRET);
      if (!decoded.id || !["CUSTOMER", "PROVIDER"].includes(decoded.role) ||
          !Number.isInteger(decoded.tokenVersion)) throw new Error();
      const current = await prisma.user.findUnique({ where: { id: decoded.id },
        select: { tokenVersion: true, role: true, isVerified: true, customerSuspended: true, providerModerationState: true } });
      if ((decoded.exp !== undefined && decoded.exp * 1000 <= Date.now()) || !current?.isVerified || current.role !== decoded.role || current.tokenVersion !== decoded.tokenVersion ||
          (current.role === "CUSTOMER" && current.customerSuspended) || providerAccessDenied(current)) throw new Error();
      socket.data.actor = { id: decoded.id, role: decoded.role, tokenVersion: decoded.tokenVersion,
        expiresAt: decoded.exp === undefined ? undefined : decoded.exp * 1000 };
      next();
    } catch {
      next(new Error("Authentication required"));
    }
  });
  const locationAllowed = async (actor, bookingId) => (await getLocationSnapshot(actor, bookingId)).eligible;
  const journeyAllowed = authorizeBookingSubscription;

  namespace.on("connection", socket => {
    socket.join(`warranties:${socket.data.actor.id}`);
    socket.use(async (_packet, next) => {
      const actor = socket.data.actor;
      if (await canUseMarketplaceSession(actor, actor)) return next();
      socket.disconnect(true);
    });

    registerBookingSubscription(socket, "location", locationAllowed);
    registerBookingSubscription(socket, "journey", journeyAllowed);
    registerBookingSubscription(socket, "warranty-location", async (actor, id) => (await getWarrantyLocation(actor, id)).eligible);
    registerBookingSubscription(socket, "warranty-journey", authorizeWarrantyTracking);
  });

  // Invalidate only. REST applies authorization again before returning booking data.
  return {
    publishBookingLocation: (bookingId, ended = false) => publish("location", bookingId, ended
      ? journeyAllowed : locationAllowed, ended),
    publishBookingJourney: bookingId => publish("journey", bookingId, journeyAllowed),
    publishWarrantyLocation: (id, ended = false) => publish('warranty-location', id, ended ? authorizeWarrantyTracking : async (actor, journeyId) => (await getWarrantyLocation(actor, journeyId)).eligible, ended),
    publishWarrantyClaimTracking: async claimId => {
      const journey = await prisma.warrantyRepairJourney.findUnique({ where: { claimId }, select: { id: true } });
      if (!journey) return;
      clearBookingRoute(`warranty:${journey.id}`);
      await publish('warranty-journey', journey.id, authorizeWarrantyTracking);
      await publish('warranty-location', journey.id, authorizeWarrantyTracking, true);
    },
    publishWarrantyClaims: async bookingId => {
      const job = await prisma.job.findUnique({ where: { id: bookingId }, select: { customerId: true, providerId: true } });
      if (!job) return;
      for (const id of [job.customerId, job.providerId]) {
        const sockets = await namespace.in(`warranties:${id}`).fetchSockets();
        for (const socket of sockets) {
          const actor = socket.data.actor;
          try {
            if (await canUseMarketplaceSession(actor, actor) && await journeyAllowed(actor, bookingId)) socket.emit('warranty:changed', { bookingId });
          } catch {
            // One revoked recipient must not prevent delivery to the other participant.
            await socket.leave(`warranties:${id}`);
          }
        }
      }
    },
  };

  async function publish(channel, bookingId, allowed, ended = false) {
    const room = `${channel}:${bookingId}`;
    const recipients = await namespace.in(room).fetchSockets();
    await Promise.all(recipients.map(async socket => {
      try {
        if (await allowed(socket.data.actor, bookingId) && socket.data[channel] === bookingId) {
          socket.emit(`${channel}:changed`, { bookingId });
          if (!ended) return;
        }
      } catch {
        // Remove a recipient whose session or booking access is no longer valid.
      }
      await socket.leave(room);
    }));
  }
}

function registerBookingSubscription(socket, channel, allowed) {
  let handledAt = 0;
  let generation = 0;
  socket.on(`${channel}:subscribe`, async (bookingId, acknowledge) => {
    if (typeof acknowledge !== "function") return;
    if (Date.now() - handledAt < 1000) return acknowledge({ ok: false, status: 429 });
    handledAt = Date.now();
    const attempt = ++generation;
    if (socket.data[channel]) await socket.leave(`${channel}:${socket.data[channel]}`);
    socket.data[channel] = null;
    try {
      const eligible = await allowed(socket.data.actor, bookingId);
      if (!eligible || generation !== attempt || !socket.connected) return acknowledge({ ok: false, status: 409 });
      await socket.join(`${channel}:${bookingId}`);
      if (generation !== attempt || !socket.connected) {
        await socket.leave(`${channel}:${bookingId}`);
        return acknowledge({ ok: false, status: 409 });
      }
      socket.data[channel] = bookingId;
      acknowledge({ ok: true });
    } catch (error) {
      acknowledge({ ok: false, status: error.status ?? 500 });
    }
  });
  socket.on(`${channel}:unsubscribe`, () => {
    generation++;
    if (socket.data[channel]) void socket.leave(`${channel}:${socket.data[channel]}`);
    socket.data[channel] = null;
  });
}