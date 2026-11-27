import { providerAccessDenied } from "../services/providerModerationPolicy.js";

import jwt from "jsonwebtoken";
import { prisma } from "../config/prisma.js";
import { AUTH_COOKIE_NAME } from "../utils/cookieOptions.js";

export function getCookieValue(cookieHeader, name) {
  if (!cookieHeader) return null;

  for (const item of cookieHeader.split(";")) {
    const separatorIndex = item.indexOf("=");

    if (separatorIndex === -1) continue;

    const key = item.slice(0, separatorIndex).trim();
    const value = item.slice(separatorIndex + 1).trim();

    if (key === name) {
      try {
        return decodeURIComponent(value);
      } catch {
        return null;
      }
    }
  }

  return null;
}

export async function canUseMarketplaceSession(user, session) {
  if (!user) return false;
  if (!["CUSTOMER", "PROVIDER"].includes(user.role)) return true;
  if (!session || (session.expiresAt !== undefined && session.expiresAt <= Date.now())) return false;

  try {
    const current = await prisma.user.findUnique({
      where: { id: user.id },
      select: { role: true, isVerified: true, tokenVersion: true, customerSuspended: true, providerModerationState: true },
    });
    return current?.role === user.role && current.isVerified &&
      !(user.role === "CUSTOMER" && current.customerSuspended) && !providerAccessDenied(current)
      && current.tokenVersion === session.tokenVersion
      && (session.expiresAt === undefined || session.expiresAt > Date.now());
  } catch {
    return false;
  }
}

export function canUseMarketplaceSocket(socket) {
  return canUseMarketplaceSession(socket.data.user, socket.data.marketplaceSession);
}

export async function socketAuth(socket, next) {
  try {
    const cookieHeader = socket.handshake.headers.cookie;
    const token = socket.handshake.auth?.token ?? getCookieValue(cookieHeader, AUTH_COOKIE_NAME);

    if (!token || !process.env.JWT_SECRET) {
      return next(new Error("Authentication required"));
    }

    const decoded = jwt.verify(token, process.env.JWT_SECRET);

    if (
      typeof decoded === "string" ||
      !decoded.id ||
      !decoded.role
    ) {
      return next(new Error("Invalid authentication token"));
    }

    const user = await prisma.user.findUnique({
      where: { id: decoded.id },
      select: {
        id: true,
        role: true,
        isVerified: true,
        tokenVersion: true,
        customerSuspended: true, providerModerationState: true,
      },
    });
    if (!user) {
      return next(new Error("Authentication required"));
    }

    if (
      !Number.isInteger(decoded.tokenVersion) ||
      decoded.tokenVersion !== user.tokenVersion
    ) {
      return next(new Error("Session expired. Please log in again."));
    }

    if ((decoded.exp !== undefined && decoded.exp * 1000 <= Date.now()) || !user.isVerified || user.role !== decoded.role ||
        (user.role === "CUSTOMER" && user.customerSuspended) || providerAccessDenied(user)) {
      return next(new Error("Invalid authentication token"));
    }

    socket.data.user = {
      id: user.id,
      role: user.role,
    };

    if (["CUSTOMER", "PROVIDER"].includes(user.role)) {
      socket.data.marketplaceSession = { tokenVersion: decoded.tokenVersion, expiresAt: decoded.exp === undefined ? undefined : decoded.exp * 1000 };
    }
    next();
  } catch {
    return next(new Error("Authentication required"));
    }
}
