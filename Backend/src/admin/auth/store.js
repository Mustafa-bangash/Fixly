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
    addSession: (hash, staffId, now, idleExpiresAt, expiresAt) => query(`
      INSERT INTO public."AdminSession" ("digest", "staffId", "createdAt", "idleExpiresAt", "expiresAt")
      VALUES ($1, $2, $3, $4, $5)
    `, [hash, staffId, now, idleExpiresAt, expiresAt]),
    session: (hash, now) => one(`
      SELECT s."staffId", s."idleExpiresAt", s."expiresAt", a."permissions"
      FROM public."AdminSession" s JOIN public."AdminStaff" a ON a."userId" = s."staffId"
      WHERE s."digest" = $1 AND s."idleExpiresAt" > $2 AND s."expiresAt" > $2
        AND a."enabled" AND public.fixly_admin_eligible(a."userId")
    `, [hash, now]),
    touch: (hash, now, until) => one(`
      UPDATE public."AdminSession" s SET "idleExpiresAt" = LEAST(s."expiresAt", GREATEST(s."idleExpiresAt", $3))
      FROM public."AdminStaff" a WHERE a."userId" = s."staffId" AND s."digest" = $1
      AND s."idleExpiresAt" > $2 AND s."expiresAt" > $2
      AND a."enabled" AND public.fixly_admin_eligible(a."userId")
      RETURNING s."idleExpiresAt"
    `, [hash, now, until]),
    revoke: (hash) => query('DELETE FROM public."AdminSession" WHERE "digest" = $1', [hash]),
    audit: (event, staffId = null) => query(`
      INSERT INTO public."AdminAuthEvent" ("id", "event", "staffId") VALUES ($1, $2, $3)
    `, [randomUUID(), event, staffId]),
  };
}
