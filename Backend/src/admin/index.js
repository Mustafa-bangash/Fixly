
import { createAuthService } from "./auth/service.js";
import { createAuthDatabase } from "./config/db.js";
import { readAuthConfig, validateScopedDatabaseUrl } from "./config/env.js";
import { initializeCatalogDatabase } from "./categories/db.js";

export async function initializeAdmin() {
  let db;
  let moderationDb;
  let noticeDb;
  let catalogDb;

  try {
    const config = readAuthConfig();
    if (!config) return undefined;

    db = createAuthDatabase(config, { requireSafeTelemetry: true });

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
        AND NOT pg_catalog.has_any_column_privilege(current_user, 'public."AdminSession"', 'SELECT, INSERT, UPDATE, REFERENCES')
        AND NOT pg_catalog.has_table_privilege(current_user, 'public."AdminSession"', 'DELETE, TRUNCATE, TRIGGER')
        AND pg_catalog.has_function_privilege(current_user, 'public.fixly_admin_session_insert(text,text,timestamptz,timestamptz,timestamptz)', 'EXECUTE')
        AND pg_catalog.has_function_privilege(current_user, 'public.fixly_admin_session_read(text,timestamptz)', 'EXECUTE')
        AND pg_catalog.has_function_privilege(current_user, 'public.fixly_admin_session_touch(text,timestamptz,timestamptz)', 'EXECUTE')
        AND pg_catalog.has_function_privilege(current_user, 'public.fixly_admin_session_revoke(text)', 'EXECUTE')
        AS ok
    `);

    if (!role.ok) {
      throw new Error("Invalid runtime permissions");
    }

    const auth = await createAuthService({
      db,
      key: config.key,
    });

    moderationDb = await openProviderRuntime(
      config,
      process.env.ADMIN_MODERATION_DATABASE_URL,
      "fixly_admin_feature_runtime",
      [
        "public.fixly_admin_provider_moderation(text,text,uuid,text,integer,uuid,text,boolean,text,integer)",
        "public.fixly_admin_emergency_follow_ups(text,text,uuid,uuid,integer)",
      ]
    );

    noticeDb = await openProviderRuntime(
      config,
      process.env.ADMIN_MODERATION_NOTICE_DATABASE_URL,
      "fixly_provider_notice_runtime",
      [
        "public.fixly_claim_provider_notice(uuid)",
        "public.fixly_finish_provider_notice(uuid,uuid,boolean)",
      ]
    );

    catalogDb = await initializeCatalogDatabase(config);

    return {
      moderationDb,
      noticeDb,
      catalogDb,
      origin: config.origin,
      trustedProxies: config.trustedProxies,
      db,
      auth,
    };
  } catch {
    await Promise.allSettled(
      [db, moderationDb, noticeDb, catalogDb]
        .filter(Boolean)
        .map(pool => pool.close())
    );

    console.error(
      "Admin auth unavailable. Verify database connectivity, configuration, migration and runtime grants."
    );

    return undefined;
  }
}

async function openProviderRuntime(
  config,
  databaseUrl,
  name,
  requiredSignatures,
  optionalSignatures = []
) {
  if (!databaseUrl) return undefined;

  let db;

  try {
    validateScopedDatabaseUrl(
      databaseUrl,
      config.databaseUrl,
      name
    );

    db = createAuthDatabase(
      { ...config, databaseUrl },
      { requireSafeTelemetry: true }
    );

    await checkProviderRuntime(
      db,
      name,
      requiredSignatures,
      optionalSignatures
    );

    return db;
  } catch {
    await Promise.allSettled(db ? [db.close()] : []);

    console.error(
      "Scoped Admin provider capability unavailable. Verify database connectivity and runtime grants.",
      { role: name }
    );

    return undefined;
  }
}

async function checkProviderRuntime(
  db,
  name,
  requiredSignatures,
  optionalSignatures
) {
  const { rows: [{ ok }] } = await db.query(`
    SELECT current_user = $1 AND session_user = current_user
      AND NOT (SELECT rolsuper OR rolcreaterole OR rolcreatedb OR rolreplication OR rolbypassrls
        FROM pg_catalog.pg_roles WHERE rolname = current_user)
      AND NOT EXISTS (SELECT FROM pg_catalog.pg_auth_members WHERE member = current_user::regrole)
      AND NOT EXISTS (SELECT FROM pg_catalog.pg_database
        WHERE datname = current_database() AND datdba = current_user::regrole)
      AND NOT pg_catalog.has_schema_privilege(current_user, 'public', 'CREATE')
      AND NOT EXISTS (
        SELECT FROM pg_catalog.pg_class c JOIN pg_catalog.pg_namespace n ON n.oid = c.relnamespace
        WHERE n.nspname = 'public' AND c.relkind IN ('r','p','v','m','f')
          AND (pg_catalog.has_any_column_privilege(current_user, c.oid, 'SELECT, INSERT, UPDATE, REFERENCES')
            OR pg_catalog.has_table_privilege(current_user, c.oid, 'DELETE, TRUNCATE, TRIGGER'))
      )
      AND NOT EXISTS (
        SELECT FROM unnest($2::text[]) AS expected(signature)
        LEFT JOIN pg_catalog.pg_proc p ON p.oid = pg_catalog.to_regprocedure(expected.signature)
        WHERE p.oid IS NULL OR NOT p.prosecdef OR p.proowner = current_user::regrole
          OR NOT COALESCE(p.proconfig @> ARRAY['search_path=pg_catalog, pg_temp'], false)
          OR NOT pg_catalog.has_function_privilege(current_user, p.oid, 'EXECUTE')
      )
      AND NOT EXISTS (
        SELECT FROM pg_catalog.pg_proc p JOIN pg_catalog.pg_namespace n ON n.oid = p.pronamespace
        WHERE n.nspname = 'public' AND pg_catalog.has_function_privilege(current_user, p.oid, 'EXECUTE')
          AND (p.oid <> ALL ($3::regprocedure[])
            AND p.oid <> ALL (ARRAY[
              'public.guard_cancelled_request_write()'::regprocedure,
              'public.guard_cancelled_request_status()'::regprocedure,
              'public.fixly_check_customer_request_write(text)'::regprocedure,
              'public.fixly_guard_customer_request_write()'::regprocedure,
              'public.fixly_guard_customer_booking_write()'::regprocedure,
              'public.fixly_guard_customer_message()'::regprocedure
            ])
            OR pg_catalog.has_function_privilege(current_user, p.oid, 'EXECUTE WITH GRANT OPTION'))
      ) AS ok
  `, [
    name,
    requiredSignatures,
    [...requiredSignatures, ...optionalSignatures],
  ]);

  if (!ok) {
    throw new Error("Invalid scoped provider runtime privileges");
  }
}
