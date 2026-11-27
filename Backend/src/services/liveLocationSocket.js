import { providerAccessDenied } from "./providerModerationPolicy.js";
import jwt from "jsonwebtoken";
import { prisma } from "../config/prisma.js";
import { AUTH_COOKIE_NAME } from "../utils/cookieOptions.js";
import { canUseMarketplaceSession, getCookieValue } from "../middleware/socketAuth.js";
import { getLocationSnapshot } from "./liveLocationService.js";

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
  namespace.on("connection", socket => {
    socket.use(async (_packet, next) => {
      const actor = socket.data.actor;
      if (await canUseMarketplaceSession(actor, actor)) return next();
      socket.disconnect(true);
    });
    let handledAt = 0;
    let generation = 0;
    socket.on("location:subscribe", async (bookingId, acknowledge) => {
      if (typeof acknowledge !== "function") return;
      if (Date.now() - handledAt < 1000) return acknowledge({ ok: false, status: 429 });
      handledAt = Date.now();
      const attempt = ++generation;
      if (socket.data.bookingId) await socket.leave(`booking:${socket.data.bookingId}`);
      socket.data.bookingId = null;
      try {
        const result = await getLocationSnapshot(socket.data.actor, bookingId);
        if (!result.eligible || generation !== attempt || !socket.connected) return acknowledge({ ok: false, status: 409 });
        await socket.join(`booking:${bookingId}`);
        if (generation !== attempt || !socket.connected) {
          await socket.leave(`booking:${bookingId}`);
          return acknowledge({ ok: false, status: 409 });
        }
        socket.data.bookingId = bookingId;
        acknowledge({ ok: true });
      } catch (error) {
        acknowledge({ ok: false, status: error.status ?? 500 });
      }
    });
    socket.on("location:unsubscribe", () => {
      generation++;
      if (socket.data.bookingId) void socket.leave(`booking:${socket.data.bookingId}`);
      socket.data.bookingId = null;
    });
  });

  // The notification is only an invalidation. The REST read authorizes every coordinate.
  return async bookingId => {
    const room = `booking:${bookingId}`;
    const recipients = await namespace.in(room).fetchSockets();
    await Promise.all(recipients.map(async socket => {
      try {
        const result = await getLocationSnapshot(socket.data.actor, bookingId);
        if (result.eligible && socket.data.bookingId === bookingId) {
          socket.emit("location:changed", { bookingId });
          return;
        }
      } catch {
        // Remove a recipient whose session or booking access is no longer valid.
      }
      await socket.leave(room);
    }));
  };
}
