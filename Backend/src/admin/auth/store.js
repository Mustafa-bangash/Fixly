import { randomUUID } from "node:crypto";

export function authQueries(db) {
  const query = (sql, values) => db.query(sql, values);
  const one = async (sql, values) => (await query(sql, values)).rows[0];

  return {
    candidate: (email) => one(`
      SELECT "userId", "passwordHash" FROM public."AdminStaff"
      WHERE "email" = $1 AND "enabled" AND public.fixly_admin_eligible("userId")
    `, [email]),
    async lockLogin(staffId, passwordHash) {
      return (await one('SELECT public.fixly_admin_lock_login($1, $2) AS eligible', [staffId, passwordHash])).eligible;
    },
    async eligible(staffId) {
      return (await one('SELECT public.fixly_admin_eligible($1) AS eligible', [staffId])).eligible;
    },
    async throttle(key, now, until, limit) {
      return Boolean(await one(`
        INSERT INTO public."AdminAuthThrottle" AS throttle ("digest", "attempts", "expiresAt")
        VALUES ($1, 1, $3)
        ON CONFLICT ("digest") DO UPDATE
        SET "attempts" = CASE WHEN throttle."expiresAt" <= $2 THEN 1 ELSE throttle."attempts" + 1 END,
            "expiresAt" = CASE WHEN throttle."expiresAt" <= $2 THEN $3 ELSE throttle."expiresAt" END
        WHERE throttle."expiresAt" <= $2 OR throttle."attempts" < $4
        RETURNING "attempts"
      `, [key, now, until, limit]));
    },
    addSession: (hash, staffId, now, idleExpiresAt, expiresAt) => query(
      "SELECT public.fixly_admin_session_insert($1,$2,$3,$4,$5)", [hash, staffId, now, idleExpiresAt, expiresAt],
    ),
    session: (hash, now) => one("SELECT * FROM public.fixly_admin_session_read($1,$2)", [hash, now]),
    touch: (hash, now, until) => one("SELECT * FROM public.fixly_admin_session_touch($1,$2,$3)", [hash, now, until]),
    revoke: (hash) => query("SELECT public.fixly_admin_session_revoke($1)", [hash]),
    audit: (event, staffId = null) => query(`
      INSERT INTO public."AdminAuthEvent" ("id", "event", "staffId") VALUES ($1, $2, $3)
    `, [randomUUID(), event, staffId]),
  };
}
