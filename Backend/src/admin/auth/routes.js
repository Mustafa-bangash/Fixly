import { Router } from "express";
import { SESSION_AGE, PANEL_PERMISSION } from "./service.js";
import { adminSessionCookieName, requireAdminSession, requireAdminOrigin, requireAdminCsrf, requirePermission } from "../middleware/adminAccess.js";

const fail = (res, status, code, message) => res.status(status).json({ error: { code, message } });

export function authRoutes({ origin, auth }) {
  const router = Router();
  const secure = origin.startsWith("https:");
  const sessionName = adminSessionCookieName(origin);
  const cookie = { httpOnly: true, secure, sameSite: "strict", path: "/" };
  const authenticate = requireAdminSession(auth, sessionName);

  const checkOrigin = requireAdminOrigin(origin);
  router.use((req, res, next) => {
    if (req.method === "GET" || req.method === "HEAD") return next();
    return checkOrigin(req, res, next);
  });

  router.post("/login", async (req, res) => {
    if (!req.is("application/json")) {
      return fail(res, 415, "INVALID_CONTENT_TYPE", "Use application/json");
    }
    // Only server-derived IP and cookie tokens enter the service.
    const result = await auth.login({
      email: req.body?.email,
      password: req.body?.password,
      ip: req.ip,
      priorToken: req.cookies[sessionName],
    });
    if (result.error === "RATE_LIMITED") {
      res.set("Retry-After", "900");
      return fail(res, 429, "RATE_LIMITED", "Too many attempts. Try again later.");
    }
    if (result.error) {
      return fail(res, 401, "AUTH_FAILED", "Could not authenticate. Check your email and password.");
    }
    res.cookie(sessionName, result.token, { ...cookie, maxAge: SESSION_AGE });
    return res.json({ authenticated: true });
  });
  router.get("/session", authenticate, requirePermission(PANEL_PERMISSION), async (req, res) => {
    if (req.get("X-Admin-Activity") === "1" &&
        (req.get("Sec-Fetch-Site") === "same-origin" ||
          (req.get("Sec-Fetch-Site") === "same-site" && req.get("Origin") === origin))) {
      const refreshed = await auth.touch(req.cookies[sessionName]);
      if (!refreshed) return fail(res, 401, "SESSION_REQUIRED", "Sign in required");
      req.admin.idleExpiresAt = refreshed.idleExpiresAt;
    }
    return res.json(req.admin);
  });
  router.post("/logout", authenticate, requirePermission(PANEL_PERMISSION), requireAdminCsrf, async (req, res) => {
    await auth.logout(req.cookies[sessionName], req.admin.staffId);
    res.clearCookie(sessionName, cookie);
    res.status(204).end();
  });

  return router;
}
