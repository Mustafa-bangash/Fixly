import { createAuthService } from "./auth/service.js";
import { createAuthDatabase } from "./config/db.js";
import { readAuthConfig } from "./config/env.js";
import { initializeCatalogDatabase } from "./categories/db.js";

export async function initializeAdmin() {
  let db;
  try {
    const config = readAuthConfig();
    if (!config) return undefined;
    db = createAuthDatabase(config);
    const { rows: [role] } = await db.query(`
      SELECT current_user = 'fixly_admin_auth_runtime'
        AND session_user = current_user
        AND NOT (SELECT rolsuper OR rolcreaterole OR rolcreatedb OR rolreplication OR rolbypassrls
                 FROM pg_catalog.pg_roles WHERE rolname = current_user)
        AND NOT EXISTS (SELECT FROM pg_catalog.pg_auth_members WHERE member = current_user::regrole)
        AND NOT EXISTS (SELECT FROM pg_catalog.pg_database
                        WHERE datname = current_database() AND datdba = current_user::regrole)
        AND NOT pg_catalog.has_schema_privilege(current_user, 'public', 'CREATE')
        AND NOT pg_catalog.has_any_column_privilege(current_user, 'public."User"', 'SELECT, INSERT, UPDATE, REFERENCES')
        AND NOT pg_catalog.has_table_privilege(current_user, 'public."User"', 'DELETE, TRUNCATE, TRIGGER')
        AND pg_catalog.has_function_privilege(current_user, 'public.fixly_admin_eligible(text)', 'EXECUTE')
        AND pg_catalog.has_function_privilege(current_user, 'public.fixly_admin_lock_login(text,text)', 'EXECUTE')
        AND pg_catalog.has_table_privilege(current_user, 'public."AdminSession"', 'SELECT')
        AS ok
    `);
    if (!role.ok) throw new Error("Invalid runtime permissions");
    const auth = await createAuthService({ db, key: config.key });
    return {
      origin: config.origin,
      trustedProxies: config.trustedProxies,
      db,
      auth,
      catalogDb: await initializeCatalogDatabase(config),
    };
  } catch {
    if (db) await db.close();
    console.error("Admin auth unavailable. Verify database connectivity, configuration, migration and runtime grants.");
    return undefined;
  }
}
