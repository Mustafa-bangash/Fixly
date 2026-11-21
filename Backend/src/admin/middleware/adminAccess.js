import { equalText } from "../auth/crypto.js";

export function requireAdminOrigin(origin) {
  return (req, res, next) => {
    if (req.get("Origin") !== origin) {
      return res.status(403).json({ error: { code: "ORIGIN_DENIED", message: "Request origin is not allowed" } });
    }
    return next();
  };
}

export function requireAdminCsrf(req, res, next) {
  if (!equalText(req.get("X-CSRF-Token"), req.admin?.csrfToken)) {
    return res.status(403).json({ error: { code: "CSRF_DENIED", message: "Request could not be verified" } });
  }
  return next();
}

export function adminSessionCookieName(origin) {
  const prefix = origin.startsWith("https:") ? "__Host-" : "";
  return `${prefix}fixly_admin_session`;
}

export function requireAdminSession(auth, cookieName) {
  return async (req, res, next) => {
    const session = await auth.session(req.cookies?.[cookieName]);
    if (session?.role !== "ADMIN") {
      return res.status(401).json({ error: { code: "SESSION_REQUIRED", message: "Sign in required" } });
    }
    req.admin = session;
    return next();
  };
}

export function requirePermission(permission) {
  return (req, res, next) => {
    if (!permission || req.admin?.role !== "ADMIN" || !req.admin.permissions.includes(permission)) {
      return res.status(403).json({ error: { code: "FORBIDDEN", message: "Access denied" } });
    }
    return next();
  };
}
