import { isIP } from "node:net";

const localHosts = new Set(["127.0.0.1", "[::1]", "localhost"]);
const parseUrl = (value) => value && URL.canParse(value) ? new URL(value) : null;

export function readAuthConfig(env = process.env) {
  if (!env.ADMIN_DATABASE_URL && !env.ADMIN_AUTH_KEY && !env.ADMIN_FRONTEND_ORIGIN) return null;

  const origin = env.ADMIN_FRONTEND_ORIGIN ?? "http://127.0.0.1:5174";
  const frontend = parseUrl(origin);
  if (!frontend || !["http:", "https:"].includes(frontend.protocol) || frontend.origin !== origin) {
    throw new Error("ADMIN_FRONTEND_ORIGIN must be a single HTTP(S) origin without a trailing slash");
  }
  if (frontend.protocol === "http:" && (env.NODE_ENV === "production" || !localHosts.has(frontend.hostname))) {
    throw new Error("Admin HTTP is limited to local development");
  }

  if (origin === parseUrl(env.CLIENT_URL)?.origin) {
    throw new Error("ADMIN_FRONTEND_ORIGIN must differ from the marketplace frontend origin");
  }

  const databaseUrl = env.ADMIN_DATABASE_URL;
  const db = parseUrl(databaseUrl);
  if (!db || !["postgres:", "postgresql:"].includes(db.protocol)
      || db.username !== "fixly_admin_auth_runtime" || !db.hostname || db.pathname.length < 2
      || db.search || db.hash) {
    throw new Error("ADMIN_DATABASE_URL must explicitly target the Admin auth runtime login and database, without URL options");
  }
  const marketplace = parseUrl(env.DATABASE_URL);
  if (!marketplace || !["postgres:", "postgresql:"].includes(marketplace.protocol)
      || db.hostname !== marketplace.hostname || (db.port || "5432") !== (marketplace.port || "5432")
      || decodeURIComponent(db.pathname) !== decodeURIComponent(marketplace.pathname)) {
    throw new Error("ADMIN_DATABASE_URL must match the marketplace PostgreSQL host, port and database");
  }
  const databaseTls = env.NODE_ENV === "production" || !localHosts.has(db.hostname);

  const encodedKey = env.ADMIN_AUTH_KEY ?? "";
  const key = Buffer.from(encodedKey, "base64url");
  if (key.length !== 32 || key.toString("base64url") !== encodedKey) {
    throw new Error("ADMIN_AUTH_KEY must be a base64url-encoded 32-byte key");
  }

  const trustedProxies = (env.ADMIN_TRUSTED_PROXY_IPS ?? "").split(",").map((value) => value.trim()).filter(Boolean);
  if (trustedProxies.some((value) => !isIP(value))) {
    throw new Error("ADMIN_TRUSTED_PROXY_IPS must contain only exact IP addresses");
  }

  return { origin, databaseUrl, databaseTls, key, trustedProxies };
}

export function validateScopedDatabaseUrl(value, authDatabaseUrl, login) {
  const db = new URL(authDatabaseUrl);
  const parsed = parseUrl(value);
  if (!parsed || parsed.protocol !== db.protocol || parsed.username !== login ||
      parsed.host !== db.host || parsed.pathname !== db.pathname || parsed.search || parsed.hash) {
    throw new Error("Invalid scoped Admin database configuration");
  }
  return value;
}
