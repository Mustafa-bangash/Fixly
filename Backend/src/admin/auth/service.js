import bcrypt from "bcrypt";
import { createAuthCrypto, digest, opaqueToken } from "./crypto.js";
import { authQueries } from "./store.js";

const MINUTE = 60_000;
const IDLE = 15 * MINUTE;
const ABSOLUTE = 8 * 60 * MINUTE;
export const SESSION_AGE = ABSOLUTE;
export const PANEL_PERMISSION = "admin:access";

const plus = (now, ms) => new Date(now.getTime() + ms);
const tokenPattern = /^[A-Za-z0-9_-]{43}$/;
const isToken = (value) => typeof value === "string" && tokenPattern.test(value);
const denied = { error: "AUTH_FAILED" };
const limited = { error: "RATE_LIMITED" };

export async function createAuthService({ db, key, clock = () => new Date() }) {
  const crypto = createAuthCrypto(key);
  const store = authQueries(db);
  // Use the same bcrypt cost for unknown and provisioned staff.
  const dummyHash = await bcrypt.hash(opaqueToken(), 10);
  const transaction = (callback) => db.transaction((client) => callback(authQueries(client)));

  async function attempt(key, maximum, window) {
    const now = clock();
    return store.throttle(crypto.throttleKey(key), now, plus(now, window), maximum);
  }

  return {
    async login({ email, password, ip, priorToken }) {
      if (!await attempt(`login-ip:${ip}`, 75, 15 * MINUTE)) return limited;
      const normalized = typeof email === "string" ? email.trim().toLowerCase() : "";
      if (normalized.length > 254 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(normalized)
        || typeof password !== "string" || !password || Buffer.byteLength(password) > 72) {
        return denied;
      }
      if (!await attempt(`login-email:${normalized}`, 8, 15 * MINUTE)) return limited;
      const candidate = await store.candidate(normalized);
      const valid = await bcrypt.compare(password, candidate?.passwordHash ?? dummyHash);
      if (!candidate || !valid) {
        await store.audit("LOGIN_REJECTED");
        return denied;
      }

      return transaction(async (tx) => {
        // Recheck the current credentials and role while holding the staff row lock.
        if (!await tx.lockLogin(candidate.userId, candidate.passwordHash) || !await tx.eligible(candidate.userId)) {
          await tx.audit("LOGIN_REJECTED");
          return denied;
        }
        const now = clock();
        const token = opaqueToken();
        if (isToken(priorToken)) await tx.revoke(digest(priorToken));
        await tx.addSession(digest(token), candidate.userId, now, plus(now, IDLE), plus(now, ABSOLUTE));
        await tx.audit("PASSWORD_VERIFIED", candidate.userId);
        await tx.audit("SESSION_ISSUED", candidate.userId);
        return { token };
      });
    },

    async session(token) {
      if (!isToken(token)) return null;
      const result = await store.session(digest(token), clock());
      if (!result) return null;
      return { ...result, role: "ADMIN", csrfToken: crypto.csrf(token) };
    },

    async touch(token) {
      const now = clock();
      return store.touch(digest(token), now, plus(now, IDLE));
    },

    logout(token, staffId) {
      return transaction(async (tx) => {
        await tx.revoke(digest(token));
        await tx.audit("SESSION_LOGOUT", staffId);
      });
    },
  };
}
