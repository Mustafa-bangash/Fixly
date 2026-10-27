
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
      },
    });
    if (
  !Number.isInteger(decoded.tokenVersion) ||
  decoded.tokenVersion !== user.tokenVersion
) {
  return res.status(401).json({
    message: "Session expired. Please log in again.",
  });
}

    if (
      !user ||
      !user.isVerified ||
      user.role !== decoded.role
    ) {
      return res.status(401).json({
        message: "Invalid authentication token",
      });
    }

    req.user = {
      id: user.id,
      role: user.role,
    };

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

    console.error("HTTP authentication error:", error.message);

    return res.status(500).json({
      message: "Authentication failed. Please try again.",
    });
  }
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
