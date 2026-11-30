
import cors from "cors";
import express from "express";
import { authRoutes } from "./auth/routes.js";
import { customerRoutes } from "./customers/routes.js";
import { providerRoutes } from "./providers/routes.js";
import { categoryRoutes } from "./categories/routes.js";
import { handleError } from "./middleware/errors.js";

export function createAdminApp({
  origin,
  trustedProxies = [],
  auth,
  db,
  moderationDb,
  fetchDocument,
  catalogDb,
} = {}) {
  const admin = express();
  admin.disable("x-powered-by");
  // Keep trusted-proxy handling local to Admin. Marketplace req.ip is unchanged.
  admin.set("trust proxy", trustedProxies);

  admin.use((req, res, next) => {
    res.removeHeader("X-Powered-By");
    res.set({
      "Cache-Control": "no-store",
      "Referrer-Policy": "no-referrer",
      "X-Content-Type-Options": "nosniff",
    });
    const requestOrigin = req.get("Origin");
    const localOnly = origin?.startsWith("http:");
    const localPeer = ["127.0.0.1", "::1", "::ffff:127.0.0.1"].includes(req.socket.remoteAddress);
    if ((localOnly && !localPeer) ||
        (requestOrigin && requestOrigin !== origin) || req.get("Sec-Fetch-Site") === "cross-site") {
      return res.status(403).json({ error: { code: "ORIGIN_DENIED", message: "Request origin is not allowed" } });
    }
    return next();
  });

  if (origin) admin.use(cors({
    origin: (requestOrigin, callback) => callback(null, requestOrigin === origin),
    credentials: true,
    methods: ["GET", "HEAD", "POST", "PATCH"],
    allowedHeaders: ["Content-Type", "X-CSRF-Token", "X-Admin-Activity"],
    exposedHeaders: ["Retry-After"],
  }));

  admin.use(express.json({ limit: "16kb" }));
  admin.get("/health", (_req, res) => res.json({ status: "ok" }));
  if (auth) admin.use("/auth", authRoutes({ origin, auth }));
  if (auth && db) admin.use("/customers", customerRoutes({ origin, auth, db }));
  if (auth && db) admin.use("/providers", providerRoutes({ origin, auth, db, moderationDb, fetchDocument }));
  if (auth) admin.use("/categories", categoryRoutes({ origin, auth, catalogDb }));

  admin.use((_req, res) => {
    res.status(404).json({ error: { code: "NOT_FOUND", message: "Route not found" } });
  });
  admin.use(handleError);
  return admin;
}
