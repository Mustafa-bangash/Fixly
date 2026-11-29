import { providerAccessDenied } from "../services/providerModerationPolicy.js";

import jwt from "jsonwebtoken";
import { prisma } from "../config/prisma.js";
import { AUTH_COOKIE_NAME } from "../utils/cookieOptions.js";

export async function requireAuth(req, res, next) {
  try {
    const authorizationHeader = req.headers.authorization;

    const bearerToken = authorizationHeader?.startsWith("Bearer ")
      ? authorizationHeader.slice(7).trim()
      : null;

    const cookieToken = req.cookies?.[AUTH_COOKIE_NAME];

    // Support both Bearer-token and cookie authentication.
    const token = bearerToken || cookieToken;

    if (!token || !process.env.JWT_SECRET) {
      return res.status(401).json({
        message: "Authentication required",
      });
    }

    const decoded = jwt.verify(token, process.env.JWT_SECRET);

    if (
      typeof decoded === "string" ||
      !decoded.id ||
      !decoded.role
    ) {
      return res.status(401).json({
        message: "Invalid authentication token",
      });
    }

    const user = await prisma.user.findUnique({
      where: { id: decoded.id },
      select: {
        id: true,
        role: true,
        isVerified: true,
        tokenVersion: true,
        customerRestricted: true,
        customerSuspended: true,
        providerModerationState: true,
      },
    });
    if (!user) {
      return res.status(404).json({ message: "User not found" });
    }

    if (
  !Number.isInteger(decoded.tokenVersion) ||
  decoded.tokenVersion !== user.tokenVersion
) {
  return res.status(401).json({
    message: "Session expired. Please log in again.",
  });
}

    if (
      (decoded.exp !== undefined && decoded.exp * 1000 <= Date.now()) ||
      !user.isVerified ||
      user.role !== decoded.role ||
      (user.role === "CUSTOMER" && user.customerSuspended) || providerAccessDenied(user)
    ) {
      return res.status(401).json({
        message: "Invalid authentication token",
      });
    }

    req.user = {
      id: user.id,
      role: user.role,
    };

    req.authSession = { tokenVersion: decoded.tokenVersion, expiresAt: decoded.exp === undefined ? undefined : decoded.exp * 1000 };
    req.customerRestricted = user.role === "CUSTOMER" && user.customerRestricted === true;
    return next();
  } catch (error) {
    if (
      error.name === "JsonWebTokenError" ||
      error.name === "TokenExpiredError" ||
      error.name === "NotBeforeError"
    ) {
      return res.status(401).json({
        message: "Invalid or expired authentication token",
      });
    }

    // Prisma/driver messages can include connection details or query values.
    const code = typeof error.code === "string" && /^(?:P[0-9]{4}|ECONNRESET|ECONNREFUSED|ENOTFOUND|EAI_AGAIN|ETIMEDOUT)$/.test(error.code)
      ? error.code : undefined;
    console.error("HTTP authentication error", { code });

    return res.status(500).json({
      message: "Authentication failed. Please try again.",
    });
  }
}

export function requireCustomerRequestAccess(req, res, next) {
  if (req.customerRestricted) {
    return res.status(403).json({ message: "This account cannot open new service requests." });
  }
  return next();
}

export function requireRole(...allowedRoles) {
  return (req, res, next) => {
    if (!req.user) {
      return res.status(401).json({
        message: "Authentication required",
      });
    }

    if (!allowedRoles.includes(req.user.role)) {
      return res.status(403).json({
        message: "You do not have permission to perform this action",
      });
    }

    return next();
  };
}
