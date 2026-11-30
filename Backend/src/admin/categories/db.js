import { createAuthDatabase } from "../config/db.js";

export async function initializeCatalogDatabase(config, url = process.env.ADMIN_CATALOG_DATABASE_URL) {
  if (!url) return undefined;
  let db;
  try {
    const catalog = new URL(url);
    const auth = new URL(config.databaseUrl);
    if (!["postgres:", "postgresql:"].includes(catalog.protocol)
        || catalog.username !== "fixly_admin_catalog_runtime" || catalog.search || catalog.hash
        || catalog.hostname !== auth.hostname || (catalog.port || "5432") !== (auth.port || "5432")
        || decodeURIComponent(catalog.pathname) !== decodeURIComponent(auth.pathname)) {
      throw new Error("Invalid catalog database URL");
    }
    db = createAuthDatabase({ ...config, databaseUrl: url }, { requireSafeTelemetry: true });
    const { rows: [role] } = await db.query(`
      SELECT current_user = 'fixly_admin_catalog_runtime' AND session_user = current_user
        AND NOT EXISTS (SELECT FROM pg_catalog.pg_roles WHERE rolname = current_user
          AND (rolsuper OR rolcreaterole OR rolcreatedb OR rolreplication OR rolbypassrls))
        AND NOT EXISTS (SELECT FROM pg_catalog.pg_auth_members
          WHERE member = current_user::regrole OR roleid = current_user::regrole)
        AND NOT EXISTS (SELECT FROM pg_catalog.pg_database
          WHERE datname = current_database() AND datdba = current_user::regrole)
        AND NOT pg_catalog.has_schema_privilege(current_user, 'public', 'CREATE')
        AND NOT EXISTS (
          SELECT FROM unnest(ARRAY[
            'public."ServiceCategory"'::regclass, 'public."ServiceSubcategory"'::regclass,
            'public."ServiceSubcategoryAvailability"'::regclass, 'public."ServiceCatalogAudit"'::regclass,
            'public."AdminStaff"'::regclass, 'public."AdminSession"'::regclass, 'public."User"'::regclass
          ]) AS protected_relation(id)
          WHERE has_any_column_privilege(current_user, id, 'SELECT, INSERT, UPDATE, REFERENCES')
             OR has_table_privilege(current_user, id, 'DELETE, TRUNCATE, TRIGGER')
             OR CASE WHEN current_setting('server_version_num')::integer >= 170000
                THEN has_table_privilege(current_user, id, 'MAINTAIN') ELSE false END
        )
        AND NOT has_sequence_privilege(current_user, 'public."ServiceCatalogAudit_id_seq"', 'USAGE, SELECT, UPDATE')
        AND NOT has_function_privilege(current_user, 'public.fixly_catalog_staff(text,text,boolean)', 'EXECUTE')
        AND NOT has_function_privilege(current_user, 'public.fixly_catalog_record_audit()', 'EXECUTE')
        AND has_function_privilege(current_user,
          'public.fixly_admin_catalog_read(text,boolean,text,text,boolean,text,public."ServiceCatalogStatus",integer,bigint)', 'EXECUTE')
        AND has_function_privilege(current_user,
          'public.fixly_admin_catalog_write(text,text,text,text,integer,text,text,boolean,text)', 'EXECUTE') AS ok
    `);
    if (!role.ok) throw new Error("Invalid catalog runtime grants");
    return db;
  } catch {
    if (db) await db.close();
    console.error("Admin service catalog unavailable. Verify catalog database configuration, parameter logging and grants.");
    return undefined;
  }
}
