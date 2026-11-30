import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { readFile } from "node:fs/promises";
import { test } from "node:test";
import pg from "pg";
import { createAuthDatabase } from "../config/db.js";
import { initializeCatalogDatabase } from "../categories/db.js";
import { digest, opaqueToken } from "../auth/crypto.js";

const databaseUrl = process.env.FIXLY_CATALOG_TEST_DATABASE_URL;
const catalogRole = "fixly_admin_catalog_runtime";

test("catalog routines enforce permission, concurrency, lifecycle and audit integrity in PostgreSQL", {
  skip: !databaseUrl && "Requires a migrated disposable fixly_catalog_test PostgreSQL database",
}, async (t) => {
  const url = new URL(databaseUrl);
  assert.ok(["localhost", "127.0.0.1", "[::1]"].includes(url.hostname));
  assert.match(url.pathname, /^\/fixly_catalog_test(?:_[a-z0-9]+)?$/);
  const owner = new pg.Pool({ connectionString: databaseUrl });
  t.after(() => owner.end());
  await owner.query(`
    DO $$ BEGIN
      IF to_regrole('${catalogRole}') IS NULL THEN CREATE ROLE ${catalogRole} LOGIN; END IF;
    END $$;
  `);
  const grants = await readFile(new URL("../../../prisma/admin-service-catalog-grants.sql", import.meta.url), "utf8");
  await owner.query(grants);
  const runtimeUrl = new URL(url);
  runtimeUrl.username = catalogRole;
  runtimeUrl.password = "";
  const config = { databaseUrl, databaseTls: false };
  const runtime = await initializeCatalogDatabase(config, runtimeUrl.href);
  assert.ok(runtime);
  t.after(() => runtime.close());

  const authRole = "fixly_admin_auth_runtime";
  await owner.query(`
    DO $$ BEGIN
      IF to_regrole('${authRole}') IS NULL THEN CREATE ROLE ${authRole} LOGIN; END IF;
    END $$;
  `);
  await owner.query(await readFile(new URL("../../../prisma/admin-auth-grants.sql", import.meta.url), "utf8"));
  const authUrl = new URL(url);
  authUrl.username = authRole;
  authUrl.password = "";
  const authDb = createAuthDatabase({ ...config, databaseUrl: authUrl.href });
  t.after(() => authDb.close());
  await assert.rejects(authDb.query(
    "SELECT public.fixly_admin_catalog_write(NULL,'create',NULL,NULL,NULL,'Forbidden',NULL,false,NULL)",
  ), { code: "42501" });
  await assert.rejects(authDb.query('UPDATE public."ServiceCategory" SET name = name'), { code: "42501" });

  const privileges = ["read", "create", "update", "disable", "enable", "archive", "audit:read"]
    .map((name) => "categories:" + name);
  const staff = randomUUID();
  const token = opaqueToken();
  await owner.query(`INSERT INTO public."User" (id, role, "fullName", email, phone, "passwordHash", "isVerified", "updatedAt")
    VALUES ($1, 'ADMIN', 'Catalog staff', $1 || '@example.test', $1, 'fixture', true, now())`, [staff]);
  const setPermissions = (permissions) => owner.query('UPDATE public."AdminStaff" SET permissions=$2 WHERE "userId"=$1', [staff, permissions]);
  await owner.query(`INSERT INTO public."AdminStaff" ("userId", email, "passwordHash", enabled, permissions)
    VALUES ($1, $1 || '@example.test', 'fixture', true, $2)`, [staff, ["admin:access", ...privileges]]);
  await owner.query(`INSERT INTO public."AdminSession" ("digest", "staffId", "idleExpiresAt", "expiresAt")
    VALUES ($1, $2, (now() AT TIME ZONE 'UTC') + interval '1 hour',
      (now() AT TIME ZONE 'UTC') + interval '2 hours')`, [digest(token), staff]);

  const write = async (op, { parent = null, id = null, revision = null, name = null,
    description = null, setDescription = false, reason = null, session = token } = {}, db = runtime) => (
    await db.query("SELECT public.fixly_admin_catalog_write($1,$2,$3,$4,$5,$6,$7,$8,$9) AS result",
      [session, op, parent, id, revision, name, description, setDescription, reason])
  ).rows[0].result;
  const read = async ({ parent = null, id = null, audit = false, search = null, status = null, beforeId = null } = {}) => (
    await runtime.query("SELECT public.fixly_admin_catalog_read($1,$2,$3,$4,$5,$6,$7,$8,$9) AS result",
      [token, parent !== null, parent, id, audit, search, status, 1, beforeId])
  ).rows[0].result;

  const label = "Catalog " + staff;
  await assert.rejects(write("create", { name: label, session: digest(token) }), { code: "FC403" });
  await setPermissions(["admin:access", "categories:read"]);
  await assert.rejects(write("create", { name: label }), { code: "FC403" });
  await assert.rejects(read({ id: staff, audit: true }), { code: "FC403" });
  await setPermissions(["admin:access", ...privileges]);

  const category = await runtime.transaction(async (client) => {
    await client.query("SELECT set_config('fixly.catalog_actor', 'spoofed', true), set_config('fixly.catalog_reason', 'spoofed', true)");
    return write("create", { name: label }, client);
  });
  const id = category.id;
  assert.equal((await read({ id, audit: true }))[0].actor, staff);
  assert.equal((await read({ id, audit: true }))[0].reason, "Admin catalog create");
  assert.equal((await read({ id, audit: true }))[0].before, null);
  assert.equal((await read({ search: label.toUpperCase(), status: "ACTIVE" }))[0].id, id);
  assert.equal((await read({ id })).revision, 1);
  await assert.rejects(write("create", { name: label.toUpperCase() }), { code: "23505" });

  const unicode = await write("create", { name: "\u00c9lectricit\u00e9 Stra\u00dfe" });
  const unicodeVariant = "\u0085E\u0301LECTRICITE\u0301\u2003STRASSE\u202f";
  assert.equal((await read({ search: unicodeVariant }))[0].id, unicode.id);
  await assert.rejects(write("create", { name: unicodeVariant }), { code: "23505" });

  const child = await write("create", { parent: id, name: "Child" });
  const other = await write("create", { name: label + " other" });
  await assert.rejects(write("update", { parent: other.id, id: child.id, revision: 1, name: "Moved" }), { code: "FC404" });
  await assert.rejects(write("archive", { id, revision: 1, reason: "Too soon" }), { code: "FC409" });
  await assert.rejects(write("disable", { id, revision: 1 }), { code: "FC400" });
  await write("disable", { parent: id, id: child.id, revision: 1, reason: "Child pause" });
  await write("disable", { id, revision: 1, reason: "Parent pause" });
  assert.equal((await read({ parent: id, id: child.id })).isAvailable, false);
  await write("enable", { id, revision: 2, reason: "Parent resume" });
  assert.equal((await read({ parent: id }))[0].status, "DISABLED");
  await write("enable", { parent: id, id: child.id, revision: 2, reason: "Child resume" });
  assert.equal((await read({ parent: id, id: child.id })).isAvailable, true);

  const edits = await Promise.allSettled(["one", "two"].map((suffix) =>
    write("update", { id, revision: 3, name: label + " " + suffix })));
  assert.equal(edits.filter((edit) => edit.status === "fulfilled").length, 1);
  assert.equal(edits.find((edit) => edit.status === "rejected").reason.code, "FC412");
  assert.equal((await read({ id, audit: true })).length, 4);

  await assert.rejects(runtime.transaction(async (client) => {
    await write("update", { id, revision: 4, name: label + " rolled back" }, client);
    throw new Error("rollback fixture");
  }), /rollback fixture/);
  assert.equal((await read({ id })).revision, 4);
  assert.equal((await read({ id, audit: true })).length, 4);

  await owner.query(`CREATE FUNCTION public.catalog_test_reject_audit() RETURNS trigger
    LANGUAGE plpgsql AS $$ BEGIN RAISE EXCEPTION 'fixture audit failure'; END; $$;
    CREATE TRIGGER catalog_test_reject_audit BEFORE INSERT ON public."ServiceCatalogAudit"
    FOR EACH ROW EXECUTE FUNCTION public.catalog_test_reject_audit()`);
  try {
    await assert.rejects(write("disable", { id, revision: 4, reason: "Audit fails" }), /fixture audit failure/);
    assert.equal((await read({ id })).revision, 4);
  } finally {
    await owner.query('DROP TRIGGER catalog_test_reject_audit ON public."ServiceCatalogAudit"; DROP FUNCTION public.catalog_test_reject_audit()');
  }

  await write("disable", { id, revision: 4, reason: "Retire" });
  const archived = await write("archive", { id, revision: 5, reason: "Support ended" });
  assert.equal(archived.status, "ARCHIVED");
  assert.equal((await read({ parent: id }))[0].status, "ACTIVE");
  assert.equal((await read({ parent: id }))[0].isAvailable, false);
  await assert.rejects(write("enable", { id, revision: 6, reason: "Restore" }), { code: "FC409" });
  await assert.rejects(write("update", { id, revision: 6, name: "Rename archived" }), { code: "FC409" });
  await assert.rejects(write("create", { name: archived.name.toUpperCase() }), { code: "23505" });
  await assert.rejects(write("create", { parent: id, name: "Orphan" }), { code: "FC409" });
  const history = await read({ id, audit: true });
  assert.equal(history[0].reason, "Support ended");
  assert.equal(history[0].after.revision, 6);
  assert.equal(history[0].displayName, archived.name);
  assert.deepEqual(await read({ id, audit: true, beforeId: history.at(-1).id }), []);
  for (let revision = 1; revision <= 24; revision += 1) {
    await write("update", { id: other.id, revision, name: label + " other " + revision });
  }
  const first = await read({ id: other.id, audit: true });
  const second = await read({ id: other.id, audit: true, beforeId: first[19].id });
  assert.equal(first.length, 21);
  assert.deepEqual(second.map((event) => event.after.revision), [5, 4, 3, 2, 1]);

  for (const sql of [
    'UPDATE public."ServiceCategory" SET name = name',
    'DELETE FROM public."ServiceSubcategory"',
    'SELECT * FROM public."ServiceCatalogAudit"',
    'INSERT INTO public."ServiceCatalogAudit" DEFAULT VALUES',
    'UPDATE public."ServiceCatalogAudit" SET actor = actor',
    'TRUNCATE public."ServiceCatalogAudit"',
    'SELECT nextval(\'public."ServiceCatalogAudit_id_seq"\')',
    'SELECT * FROM public."AdminSession"',
    'UPDATE public."AdminStaff" SET permissions = permissions',
    "SELECT public.fixly_catalog_staff(NULL,'categories:create',false)",
  ]) await assert.rejects(runtime.query(sql), { code: "42501" });
  await assert.rejects(runtime.transaction(async (client) => {
    await client.query("CREATE TEMP TABLE fabricated_catalog_row (id text, status text)");
    await client.query(`CREATE TRIGGER fabricated_catalog_audit AFTER INSERT ON fabricated_catalog_row
      FOR EACH ROW EXECUTE FUNCTION public.fixly_catalog_record_audit('CATEGORY')`);
  }), { code: "42501" });

  await setPermissions(["categories:create"]);
  await assert.rejects(write("create", { name: label }), { code: "FC403" });
  await setPermissions(["admin:access", ...privileges]);
  await owner.query(`INSERT INTO public."AdminSession" ("digest", "staffId", "idleExpiresAt", "expiresAt")
    VALUES ($1, $2, (now() AT TIME ZONE 'UTC') - interval '1 minute',
      (now() AT TIME ZONE 'UTC') + interval '1 hour')`, [digest(token), staff]);
  await assert.rejects(write("create", { name: label }), { code: "FC403" });
  await owner.query(`GRANT UPDATE (name) ON public."ServiceCategory" TO ${catalogRole}`);
  try {
    assert.equal(await initializeCatalogDatabase(config, runtimeUrl.href), undefined);
    const client = await owner.connect();
    try {
      await assert.rejects(client.query(grants), /Unsafe catalog runtime privileges/);
      await client.query("ROLLBACK");
    } finally {
      client.release();
    }
  } finally {
    await owner.query(`REVOKE UPDATE (name) ON public."ServiceCategory" FROM ${catalogRole}`);
  }

  await t.test("catalog connections reject unsafe parameter logging at startup and after disconnect", async () => {
    const database = url.pathname.slice(1);
    const setting = (name, value) => owner.query(
      `ALTER ROLE ${catalogRole} IN DATABASE "${database}" ${value === undefined ? `RESET ${name}` : `SET ${name} = ${value}`}`,
    );
    for (const name of ["log_parameter_max_length", "log_parameter_max_length_on_error"]) {
      await setting(name, 64);
      try {
        assert.equal(await initializeCatalogDatabase(config, runtimeUrl.href), undefined);
      } finally {
        await setting(name);
      }
    }

    const { rows: [{ pid }] } = await runtime.query("SELECT pg_backend_pid() AS pid");
    await setting("log_parameter_max_length", 64);
    try {
      const { rows: [{ stopped }] } = await owner.query("SELECT pg_terminate_backend($1, 5000) AS stopped", [pid]);
      assert.equal(stopped, true);
      await assert.rejects(runtime.query("SELECT 1"), /Unsafe Admin database logging configuration/);
    } finally {
      await setting("log_parameter_max_length");
    }
    const { rows: [connection] } = await runtime.query(
      "SELECT pg_backend_pid() AS pid, current_setting('log_parameter_max_length') AS logging",
    );
    assert.notEqual(connection.pid, pid);
    assert.equal(connection.logging, "0");
  });
});
