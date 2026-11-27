import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { once } from "node:events";
import { readFile } from "node:fs/promises";
import { test } from "node:test";
import { PGlite } from "@electric-sql/pglite";
import bcrypt from "bcrypt";
import jwt from "jsonwebtoken";
import { createApp } from "../../createApp.js";
import { createAuthService } from "../auth/service.js";
import { createAuthCrypto, digest, opaqueToken } from "../auth/crypto.js";
import { deliverCustomerModerationNotifications } from "../customers/notifications.js";
import { readAuthConfig } from "../config/env.js";

const origin = "https://admin.example.test";
const sessionName = "__Host-fixly_admin_session";
const MINUTE = 60_000;
const migrations = new URL("../../../prisma/migrations/", import.meta.url);
const grants = new URL("../../../prisma/admin-auth-grants.sql", import.meta.url);

async function setup(t) {
  const db = new PGlite();
  t.after(() => db.close());
  // Use the relevant marketplace identity migrations and the full Admin SQL.
  const directories = [
    "20261007100831_init_users",
    "20261017204023_add_token_version",
    "20261120000200_admin_authentication",
  ];
  for (const directory of directories) {
    await db.exec(await readFile(new URL(directory + "/migration.sql", migrations), "utf8"));
  }
  await db.exec("CREATE ROLE fixly_admin_auth_runtime NOLOGIN");

  const password = opaqueToken();
  const passwordHash = await bcrypt.hash(password, 10);
  let now = new Date("2026-11-20T12:00:00.000Z");
  const identities = [
    ["staff", "ADMIN", true, true, true],
    ["unverified", "ADMIN", false, true, true],
    ["disabled", "ADMIN", true, true, false],
    ["customer", "CUSTOMER", true, true, true],
    ["unprovisioned", "ADMIN", true, false, false],
    ["no-access", "ADMIN", true, true, true],
  ];
  for (const [id, role, verified, provisioned, enabled] of identities) {
    await db.query(`
      INSERT INTO public."User" ("id", "role", "email", "phone", "passwordHash", "isVerified", "fullName", "updatedAt")
      VALUES ($1, $2, $3, $1, 'marketplace-fixture-hash', $4, $1, CURRENT_TIMESTAMP)
    `, [id, role, id + "@example.test", verified]);
    if (!provisioned) continue;
    await db.query(`
      INSERT INTO public."AdminStaff" ("userId", email, "passwordHash", enabled, permissions)
      VALUES ($1, $2, $3, $4, $5::text[])
    `, [id, id + "@example.test", passwordHash, enabled, id === "no-access" ? [] : ["admin:access"]]);
  }

  const oldToken = opaqueToken();
  const key = randomBytes(32);
  await db.query(`
    INSERT INTO public."AdminSession" ("digest", "staffId", "createdAt", "idleExpiresAt", "expiresAt")
    VALUES ($1, 'staff', $2, $3, $4)
  `, [digest(oldToken), now, new Date(+now + 15 * MINUTE), new Date(+now + 480 * MINUTE)]);
  await db.exec(await readFile(new URL("20261121000000_remove_admin_mfa/migration.sql", migrations), "utf8"));
  await db.exec(await readFile(new URL("20261201000100_admin_session_boundary/migration.sql", migrations), "utf8"));
  await db.exec(await readFile(grants, "utf8"));

  // The application executes real SQL under the same grants as production.
  const runtime = {
    transaction: (callback) => db.transaction(async (tx) => {
      await tx.exec("SET LOCAL ROLE fixly_admin_auth_runtime");
      return callback(tx);
    }),
    query(sql, values) {
      return this.transaction((tx) => tx.query(sql, values));
    },
  };
  const auth = await createAuthService({ db: runtime, key, clock: () => now });
  const server = createApp({ admin: { origin, auth, db: runtime } }).listen(0, "127.0.0.1");
  t.after(() => new Promise((resolve) => server.close(resolve)));
  await once(server, "listening");
  const base = `http://127.0.0.1:${server.address().port}/api/admin`;

  async function request(path, { body, cookies = [], token, source = origin, headers = {}, post, scope = "/auth" } = {}) {
    if (source !== null) headers.Origin = source;
    if (cookies.length) headers.Cookie = cookies.join("; ");
    if (body) headers["Content-Type"] = "application/json";
    if (token) headers["X-CSRF-Token"] = token;
    const response = await fetch(base + scope + path, {
      method: body || post ? "POST" : "GET",
      headers,
      body: body ? JSON.stringify(body) : undefined,
    });
    const payload = response.status === 204 ? null : await response.json();
    return { response, payload, status: response.status, cookies: response.headers.getSetCookie() };
  }

  const login = (id = "staff", submitted = password, cookies = []) =>
    request("/login", { body: { email: id + "@example.test", password: submitted }, cookies });

  return {
    request, login, db, runtime, password,
    previousSession: sessionName + "=" + oldToken,
    previousCsrfToken: createAuthCrypto(key).csrf(oldToken),
    time: () => +now,
    jump: (ms) => { now = new Date(+now + ms); },
  };
}

function cookie(result, name) {
  const set = result.cookies.find((value) => value.startsWith(name + "="));
  assert.ok(set, "expected cookie");
  return set.split(";")[0];
}

test("password login, session rotation, logout and least-privilege grants", async (t) => {
  const ctx = await setup(t);

  const wrong = await ctx.login("staff", opaqueToken());
  assert.equal(wrong.status, 401);
  for (const id of ["unverified", "disabled", "customer", "unprovisioned", "no-access", "unknown"]) {
    const result = await ctx.login(id);
    assert.equal(result.status, 401);
    assert.deepEqual(result.payload, wrong.payload);
    assert.equal(result.cookies.length, 0);
  }

  const foreign = await ctx.request("/login", {
    body: { email: "staff@example.test", password: ctx.password }, source: "https://other.example",
  });
  assert.equal(foreign.status, 403);
  assert.equal(foreign.response.headers.get("access-control-allow-origin"), null);
  for (const role of ["CUSTOMER", "PROVIDER", "ADMIN"]) {
    const token = jwt.sign({ id: "staff", role, tokenVersion: 0 }, "marketplace-test-secret");
    assert.equal((await ctx.request("/session", { cookies: ["fixly_token=" + token] })).status, 401);
    assert.equal((await ctx.request("/session", { headers: { Authorization: "Bearer " + token } })).status, 401);
  }

  const login = await ctx.login();
  assert.equal(login.status, 200);
  assert.deepEqual(login.payload, { authenticated: true });
  assert.equal(login.response.headers.get("cache-control"), "no-store");
  assert.equal(login.cookies.length, 1);
  const session = cookie(login, sessionName);
  assert.match(login.cookies[0], /HttpOnly; Secure; SameSite=Strict/);
  assert.match(login.cookies[0], /Path=\//);
  assert.doesNotMatch(login.cookies[0], /Domain=/i);
  const localSession = await ctx.request("/session", {
    cookies: [session], headers: { "Sec-Fetch-Site": "same-site", "X-Admin-Activity": "1" },
  });
  assert.equal(localSession.response.headers.get("access-control-allow-origin"), origin);
  assert.equal(localSession.response.headers.get("access-control-allow-credentials"), "true");
  assert.equal(localSession.status, 200);
  assert.deepEqual(Object.keys(localSession.payload).sort(), [
    "csrfToken", "expiresAt", "idleExpiresAt", "permissions", "role", "staffId",
  ]);
  assert.equal(localSession.payload.role, "ADMIN");
  const { rows } = await ctx.db.query('SELECT 1 FROM public."AdminSession" WHERE digest = $1',
    [digest(session.split("=")[1])]);
  assert.equal(rows.length, 1);

  const rotated = cookie(await ctx.login("staff", ctx.password, [session]), sessionName);
  assert.notEqual(rotated, session);
  assert.equal((await ctx.request("/session", { cookies: [session] })).status, 401);
  const active = await ctx.request("/session", { cookies: [rotated] });
  const csrfToken = active.payload.csrfToken;
  assert.equal((await ctx.request("/logout", { post: true, cookies: [rotated] })).status, 403);
  assert.equal((await ctx.request("/logout", {
    post: true, source: null, token: csrfToken, cookies: [rotated],
  })).status, 403);
  const logout = await ctx.request("/logout", { post: true, token: csrfToken, cookies: [rotated] });
  assert.equal(logout.status, 204);
  assert.equal(cookie(logout, sessionName), sessionName + "=");
  assert.equal((await ctx.request("/session", { cookies: [rotated] })).status, 401);

  await assert.rejects(ctx.runtime.query('SELECT "passwordHash" FROM public."User"'), { code: "42501" });
  await assert.rejects(ctx.runtime.query('UPDATE public."AdminStaff" SET "enabled" = false'), { code: "42501" });
  await assert.rejects(ctx.runtime.query('DELETE FROM public."AdminAuthEvent"'), { code: "42501" });
  const events = (await ctx.db.query('SELECT event FROM public."AdminAuthEvent"')).rows.map(({ event }) => event);
  for (const event of ["LOGIN_REJECTED", "PASSWORD_VERIFIED", "SESSION_ISSUED", "SESSION_LOGOUT"]) {
    assert.ok(events.includes(event));
  }
});

test("persistent login throttle and revocation on disable or role loss", async (t) => {
  const ctx = await setup(t);
  for (let index = 0; index < 8; index++) assert.equal((await ctx.login("unknown")).status, 401);
  assert.equal((await ctx.login("unknown")).status, 429);

  const session = cookie(await ctx.login(), sessionName);
  await ctx.db.exec(`UPDATE public."AdminStaff" SET enabled = false WHERE "userId" = 'staff'`);
  await ctx.db.exec(`UPDATE public."AdminStaff" SET enabled = true WHERE "userId" = 'staff'`);
  assert.equal((await ctx.request("/session", { cookies: [session] })).status, 401);
  const nextSession = cookie(await ctx.login(), sessionName);
  await ctx.db.exec(`UPDATE public."User" SET role = 'PROVIDER' WHERE id = 'staff'`);
  await ctx.db.exec(`UPDATE public."User" SET role = 'ADMIN' WHERE id = 'staff'`);
  assert.equal((await ctx.request("/session", { cookies: [nextSession] })).status, 401);
});

test("forward migration preserves staff credentials, permissions and a valid existing session", async (t) => {
  const ctx = await setup(t);
  const restored = await ctx.request("/session", { cookies: [ctx.previousSession] });
  assert.equal(restored.status, 200);
  assert.deepEqual(restored.payload.permissions, ["admin:access"]);
  assert.equal(restored.payload.staffId, "staff");
  assert.equal(restored.payload.csrfToken, ctx.previousCsrfToken);
  const { rows } = await ctx.db.query(`
    SELECT table_name FROM information_schema.tables
    WHERE table_schema = 'public' AND table_name IN ('AdminMfa', 'AdminChallenge', 'AdminRecoveryCode')
  `);
  assert.deepEqual(rows, []);
  assert.equal((await ctx.login()).status, 200);
  for (const endpoint of ["/mfa/enroll", "/mfa/confirm", "/mfa/verify", "/mfa/recovery"]) {
    assert.equal((await ctx.request(endpoint, { body: { code: "000000" } })).status, 404);
  }
});

test("idle expiration and absolute expiration remain enforced even with real activity", async (t) => {
  const ctx = await setup(t);
  const first = cookie(await ctx.login(), sessionName);
  ctx.jump(15 * MINUTE);
  assert.equal((await ctx.request("/session", { cookies: [first] })).status, 401);
  const session = cookie(await ctx.login(), sessionName);
  const start = ctx.time();
  while (ctx.time() + 14 * MINUTE < start + 480 * MINUTE) {
    ctx.jump(14 * MINUTE);
    const response = await ctx.request("/session", {
      cookies: [session], headers: { "Sec-Fetch-Site": "same-origin", "X-Admin-Activity": "1" },
    });
    assert.equal(response.status, 200);
    assert.ok(Date.parse(response.payload.idleExpiresAt) <= start + 480 * MINUTE);
  }
  ctx.jump(start + 480 * MINUTE - ctx.time());
  assert.equal((await ctx.request("/session", { cookies: [session] })).status, 401);
});

test("customer search requires staff permission and exposes only paginated customer summaries", async (t) => {
  const ctx = await setup(t);
  const request = (query, cookies = [], headers) => ctx.request("/customers?" + query, {
    scope: "", cookies, headers,
  });

  assert.equal((await request("q=needle")).status, 401);
  for (const role of ["CUSTOMER", "PROVIDER", "ADMIN"]) {
    const jwtToken = jwt.sign({ id: "staff", role, tokenVersion: 0 }, "marketplace-fixture-key");
    assert.equal((await request("q=needle", ["fixly_token=" + jwtToken], {
      Authorization: "Bearer " + jwtToken,
    })).status, 401);
  }

  const session = cookie(await ctx.login(), sessionName);
  assert.equal((await request("q=needle", [session])).status, 403);

  await ctx.db.exec(`UPDATE public."AdminStaff" SET permissions = ARRAY['admin:access', 'customers:read']
    WHERE "userId" = 'staff'`);
  let response = await request("q=needle", [session]);
  assert.equal(response.status, 503);
  assert.deepEqual(response.payload, {
    error: { code: "SEARCH_UNAVAILABLE", message: "Customer search is unavailable." },
  });

  const provisionSearch = await readFile(new URL("../../../prisma/admin-customer-search-grants.sql", import.meta.url), "utf8");
  await ctx.db.exec(provisionSearch);
  await ctx.db.exec(provisionSearch);
  await ctx.db.exec(`
    INSERT INTO public."User" ("id", role, "fullName", email, phone, "passwordHash", "updatedAt")
    SELECT 'customer-' || lpad(i::text, 2, '0'), 'CUSTOMER', 'Needle Customer',
      'needle-' || i || '@example.test', '77000000' || lpad(i::text, 2, '0'),
      'customer-private-hash', CURRENT_TIMESTAMP
    FROM generate_series(1, 23) AS i;
    UPDATE public."User" SET "fullName" = 'Needle Staff' WHERE id = 'staff';
    INSERT INTO public."User" ("id", role, "fullName", email, phone, "passwordHash", "updatedAt")
    VALUES ('provider', 'PROVIDER', 'Needle Provider', 'provider-needle@example.test',
      '+10000000001', 'provider-private-hash', CURRENT_TIMESTAMP);
  `);

  for (const query of ["", "q=x", "q=aa%00", "q=a&q=b", "q=needle&page=0", "q=needle&page=1001",
    "q=needle&page=2&page=3", "q=needle&extra=1", "q=" + "a".repeat(101)]) {
    assert.equal((await request(query, [session])).status, 400, query);
  }
  response = await request("q=%20nEeDlE%20", [session]);
  assert.equal(response.status, 200);
  assert.equal(response.response.headers.get("cache-control"), "no-store");
  assert.deepEqual(response.payload.pagination, { page: 1, pageSize: 20, hasNext: true });
  assert.equal(response.payload.customers.length, 20);
  assert.deepEqual(response.payload.customers[0], {
    id: "customer-01", fullName: "Needle Customer", email: "needle-1@example.test", phone: "7700000001",
  });
  assert.equal(response.payload.customers.at(-1).id, "customer-20");

  response = await request("q=needle&page=2", [session]);
  assert.deepEqual(response.payload.pagination, { page: 2, pageSize: 20, hasNext: false });
  assert.deepEqual(response.payload.customers.map((customer) => customer.id),
    ["customer-21", "customer-22", "customer-23"]);
  assert.deepEqual((await request("q=needle&page=3", [session])).payload.customers, []);
  assert.equal((await request("q=NEEDLE-23%40", [session])).payload.customers[0].id, "customer-23");
  assert.equal((await request("q=7700000023", [session])).payload.customers[0].id, "customer-23");
  for (const q of ["%%", "' OR 1=1 --", "provider-needle"]) {
    assert.deepEqual((await request(new URLSearchParams({ q }).toString(), [session])).payload.customers, []);
  }

  await assert.rejects(ctx.runtime.query('SELECT "email" FROM public."User"'), { code: "42501" });
  await assert.rejects(ctx.runtime.query('SELECT "passwordHash" FROM public.fixly_admin_customer_search'), { code: "42703" });
  await assert.rejects(ctx.runtime.query("DELETE FROM public.fixly_admin_customer_search"), { code: "42501" });
  const view = await ctx.runtime.query("SELECT id FROM public.fixly_admin_customer_search");
  assert.ok(!view.rows.some(({ id }) => ["staff", "provider"].includes(id)));
  await ctx.db.exec("REVOKE SELECT ON public.fixly_admin_customer_search FROM fixly_admin_auth_runtime");
  assert.equal((await request("q=needle", [session])).status, 503);
  await ctx.db.exec(provisionSearch);
  assert.equal((await request("q=needle", [session])).status, 200);
  await assert.rejects(ctx.runtime.query('SELECT "email" FROM public."User"'), { code: "42501" });
});

async function installRequestSchema(db) {
  for (const migration of [
    "20261007111527_add_profiles",
    "20261007111917_add_profiles",
    "20261007125228_add_repair_requests",
  ]) {
    await db.exec(await readFile(new URL(migration + "/migration.sql", migrations), "utf8"));
  }
  const draftSql = await readFile(new URL("20261015143142_add_repair_request_draft_lifecycle/migration.sql", migrations), "utf8");
  const enumEnd = draftSql.indexOf(";") + 1;
  // PostgreSQL must commit a new enum value before the next statement can use it.
  await db.exec(draftSql.slice(0, enumEnd));
  await db.exec(draftSql.slice(enumEnd));
}

test("customer details and activity are permissioned, scoped and use recorded milestones only", async (t) => {
  const ctx = await setup(t);
  const details = "/customers/customer";
  const activity = details + "/activity";
  const request = (path, cookies = [], headers) => ctx.request(path, { scope: "", cookies, headers });
  for (const path of [details, activity]) {
    assert.equal((await request(path)).status, 401);
    const marketplaceToken = jwt.sign({ id: "customer", role: "CUSTOMER" }, "marketplace-fixture-key");
    assert.equal((await request(path, ["fixly_token=" + marketplaceToken], {
      Authorization: "Bearer " + marketplaceToken,
    })).status, 401);
  }

  const session = cookie(await ctx.login(), sessionName);
  for (const path of [details, activity]) {
    assert.equal((await request(path, [session])).status, 403);
  }
  await ctx.db.exec(`UPDATE public."AdminStaff" SET permissions = ARRAY['admin:access', 'customers:read']
    WHERE "userId" = 'staff'`);
  for (const path of [details, activity]) {
    assert.equal((await request(path, [session])).status, 503);
  }

  await installRequestSchema(ctx.db);
  await ctx.db.exec(await readFile(new URL("../../../prisma/admin-customer-read-grants.sql", import.meta.url), "utf8"));
  await ctx.db.exec(`
    UPDATE public."User" SET "createdAt" = '2026-01-01 12:00:00',
      "profilePhotoUrl" = 'https://example.test/avatar.png' WHERE id = 'customer';
    INSERT INTO public."User" ("id", role, "fullName", email, phone, "passwordHash", "updatedAt")
    VALUES ('empty', 'CUSTOMER', 'No activity', 'empty@example.test', '7700000022', 'fixture', CURRENT_TIMESTAMP),
      ('provider', 'PROVIDER', 'Provider', 'provider@example.test', '7700000023', 'fixture', CURRENT_TIMESTAMP);
    INSERT INTO public."CustomerProfile" ("userId", "savedAddressText", "savedLatitude", "savedLongitude")
    VALUES ('customer', 'private address', 1, 2);
    INSERT INTO public."ProviderProfile" ("userId") VALUES ('provider');
    INSERT INTO public."ServiceCategory" (id, name) VALUES ('category', 'Test category');

    INSERT INTO public."RepairRequest" (id, "customerId", "categoryId", description,
      latitude, longitude, status, "createdAt", "submittedAt")
    VALUES ('request', 'customer', 'category', 'private request', 1, 2, 'COMPLETED',
      '2026-01-01 00:00:00', '2026-01-02 00:00:00'),
      ('provider-request', 'provider', 'category', 'private request', 1, 2, 'OPEN',
        '2026-02-01 00:00:00', NULL);
    INSERT INTO public."RepairRequest" (id, "customerId", "categoryId", description,
      latitude, longitude, status, "createdAt")
    SELECT 'older-' || lpad(i::text, 2, '0'), 'customer', 'category', 'private request', 1, 2,
      'CANCELLED', '2025-12-31 00:00:00' FROM generate_series(1, 18) AS i;
    INSERT INTO public."Bid" (id, "requestId", "providerId", price, "etaMinutes", note, status, "createdAt")
    VALUES ('bid', 'request', 'provider', 100, 15, 'private bid', 'ACCEPTED', '2026-01-03 00:00:00');
    INSERT INTO public."Job" (id, "requestId", "acceptedBidId", "customerId", "providerId",
      status, "confirmedAt", "completedAt")
    VALUES ('job', 'request', 'bid', 'customer', 'provider',
      'COMPLETED', '2026-01-04 00:00:00', '2026-01-05 00:00:00');
  `);

  const found = await request(details, [session]);
  assert.equal(found.status, 200);
  assert.equal(found.response.headers.get("cache-control"), "no-store");
  assert.deepEqual(found.payload, { customer: {
    id: "customer", fullName: "customer", email: "customer@example.test", phone: "customer",
    isVerified: true, profilePhotoUrl: "https://example.test/avatar.png",
    createdAt: "2026-01-01T12:00:00.000Z",
  } });
  assert.equal((await request("/customers/empty", [session])).status, 200);
  for (const id of ["missing", "provider", "staff"]) {
    for (const suffix of ["", "/activity"]) {
      const result = await request("/customers/" + id + suffix, [session]);
      assert.equal(result.status, 404);
      assert.equal(result.payload.error.code, "CUSTOMER_NOT_FOUND");
    }
  }
  for (const query of ["page=0", "page=1001", "page=1&page=2", "extra=1"]) {
    assert.equal((await request(activity + "?" + query, [session])).status, 400);
  }

  const pageOne = await request(activity, [session]);
  assert.equal(pageOne.status, 200);
  assert.deepEqual(pageOne.payload.pagination, { page: 1, pageSize: 20, hasNext: true });
  assert.equal(pageOne.payload.activity.length, 20);
  assert.deepEqual(pageOne.payload.activity.slice(0, 5).map(({ type, recordId }) => [type, recordId]), [
    ["JOB_COMPLETED", "job"], ["JOB_CONFIRMED", "job"], ["BID_CREATED", "bid"],
    ["REQUEST_SUBMITTED", "request"], ["REQUEST_CREATED", "request"],
  ]);
  assert.deepEqual(pageOne.payload.activity[0], {
    type: "JOB_COMPLETED", recordId: "job", requestId: "request", status: "COMPLETED",
    timestamp: "2026-01-05T00:00:00.000Z",
  });
  assert.equal(pageOne.payload.activity.at(-1).recordId, "older-15");
  const pageTwo = await request(activity + "?page=2", [session]);
  assert.deepEqual(pageTwo.payload.pagination, { page: 2, pageSize: 20, hasNext: false });
  assert.deepEqual(pageTwo.payload.activity.map(({ recordId }) => recordId), ["older-16", "older-17", "older-18"]);

  for (const [path, page] of [[activity + "?page=3", 3], ["/customers/empty/activity", 1]]) {
    assert.deepEqual((await request(path, [session])).payload, {
      activity: [], pagination: { page, pageSize: 20, hasNext: false },
    });
  }
  for (const table of ["User", "CustomerProfile", "RepairRequest", "Bid", "Job", "Payment", "Message"]) {
    await assert.rejects(ctx.runtime.query('SELECT * FROM public."' + table + '"'), { code: "42501" });
  }
  await assert.rejects(ctx.runtime.query("SELECT description FROM public.fixly_admin_customer_activity"), { code: "42703" });
  await assert.rejects(ctx.runtime.query("UPDATE public.fixly_admin_customer_details SET phone = 'changed'"), { code: "42501" });
  const projection = await ctx.runtime.query('SELECT DISTINCT "customerId" FROM public.fixly_admin_customer_activity');
  assert.deepEqual(projection.rows, [{ customerId: "customer" }]);
});

test("moderation commits one customer-only state transition, audit and notice per change", async (t) => {
  const ctx = await setup(t);
  await installRequestSchema(ctx.db);
  await ctx.db.exec(await readFile(new URL("20261121000100_customer_moderation/migration.sql", migrations), "utf8"));
  const reason = "Internal evidence for the account decision";
  const send = (action, { id = "customer", cookies = [session], token = csrf, source = origin,
    body = { reason } } = {}) =>
    ctx.request(`/customers/${id}/${action}`, { scope: "", cookies, token, source, body });
  const session = cookie(await ctx.login(), sessionName);
  const { payload: { csrfToken: csrf } } = await ctx.request("/session", { cookies: [session] });

  assert.equal((await send("restrict", { cookies: [] })).status, 401);
  assert.equal((await send("restrict")).status, 403);
  await ctx.db.exec(`UPDATE "AdminStaff" SET permissions = ARRAY['admin:access','customers:restrict']
    WHERE "userId" = 'staff'`);
  assert.equal((await send("suspend")).status, 403);
  assert.equal((await send("restrict", { token: "bad" })).payload.error.code, "CSRF_DENIED");
  assert.equal((await send("restrict", { source: null })).payload.error.code, "ORIGIN_DENIED");
  for (const body of [{}, { reason: "  " }, { reason: "a\u0000b" }, { reason: 12 },
    { reason: "x".repeat(1001) }, { reason, staffId: "forged" }]) {
    assert.equal((await send("restrict", { body })).status, 400);
  }
  assert.equal((await send("restrict", { id: "%20" })).payload.error.code, "INVALID_CUSTOMER_ID");
  await ctx.db.query(`
    INSERT INTO "User" (id, role, email, phone, "fullName", "passwordHash", "updatedAt")
    VALUES ('provider', 'PROVIDER', 'provider@fixture.test', 'provider', 'Provider', 'fixture', CURRENT_TIMESTAMP)
  `);
  for (const id of ["missing", "staff", "provider"]) {
    assert.equal((await send("restrict", { id })).status, 404);
  }

  await ctx.db.exec(`
    INSERT INTO "ServiceCategory" (id, name) VALUES ('category', 'Fixture category');
    INSERT INTO "ProviderProfile" ("userId") VALUES ('provider');
    INSERT INTO "RepairRequest" (id, "customerId", "categoryId", description, latitude, longitude)
    VALUES ('draft', 'customer', 'category', 'Existing draft', 1, 2), ('booked', 'customer', 'category', 'Existing job', 1, 2);
    INSERT INTO "Bid" (id, "requestId", "providerId", price, "etaMinutes", status)
    VALUES ('bid', 'draft', 'provider', 100, 15, 'PENDING'), ('existing-bid', 'booked', 'provider', 100, 15, 'ACCEPTED');
    INSERT INTO "Job" (id, "requestId", "acceptedBidId", "customerId", "providerId")
    VALUES ('existing-job', 'booked', 'existing-bid', 'customer', 'provider');
  `);
  const first = await Promise.all([send("restrict"), send("restrict")]);
  assert.deepEqual(first.map(({ status }) => status), [200, 200]);
  assert.deepEqual(first.map(({ payload }) => payload.changed).sort(), [false, true]);
  assert.deepEqual(first[0].payload.state, { restricted: true, suspended: false });
  await assert.rejects(ctx.db.exec(`INSERT INTO "RepairRequest" (id,"customerId","categoryId",description,latitude,longitude)
    VALUES ('blocked', 'customer', 'category', 'Blocked', 1, 2)`), { code: "23514" });
  await assert.rejects(ctx.db.exec(`UPDATE "RepairRequest" SET status = 'OPEN' WHERE id = 'draft'`), { code: "23514" });
  await assert.rejects(ctx.db.exec(`UPDATE "Bid" SET status = 'ACCEPTED' WHERE id = 'bid'`), { code: "23514" });
  await assert.rejects(ctx.db.exec(`INSERT INTO "Job" (id,"requestId","acceptedBidId","customerId","providerId")
    VALUES ('blocked-job','draft','bid','customer','provider')`), { code: "23514" });
  await ctx.db.exec(`UPDATE "Job" SET status = 'IN_PROGRESS' WHERE id = 'existing-job'`);

  await ctx.db.exec(`UPDATE "AdminStaff" SET permissions = ARRAY['admin:access','customers:restrict','customers:suspend']
    WHERE "userId" = 'staff'`);
  assert.deepEqual((await send("suspend")).payload.state, { restricted: true, suspended: true });
  assert.equal((await send("suspend")).payload.changed, false);
  await assert.rejects(ctx.db.exec(`INSERT INTO "Message" (id, "senderId", content)
    VALUES ('blocked-message','customer','Blocked')`), { code: "23514" });
  assert.deepEqual((await send("unsuspend")).payload.state, { restricted: true, suspended: false });
  assert.deepEqual((await send("suspend")).payload.state, { restricted: true, suspended: true });
  assert.deepEqual((await send("unrestrict")).payload.state, { restricted: false, suspended: true });
  assert.deepEqual((await send("unsuspend")).payload.state, { restricted: false, suspended: false });
  assert.equal((await send("unrestrict")).payload.changed, false);
  await ctx.db.exec(`UPDATE "RepairRequest" SET status = 'OPEN' WHERE id = 'draft';
    UPDATE "Bid" SET status = 'ACCEPTED' WHERE id = 'bid';`);

  const { rows: [customer] } = await ctx.db.query(`SELECT "tokenVersion" FROM "User" WHERE id = 'customer'`);
  assert.equal(customer.tokenVersion, 2);
  const events = (await ctx.db.query('SELECT * FROM "CustomerModerationEvent"')).rows;
  assert.equal(events.length, 6);
  assert.ok(events.every((event) => event.staffId === "staff" && event.customerId === "customer" && event.reason === reason));
  const restriction = events.find(({ action }) => action === "restrict");
  assert.deepEqual(restriction.before, { restricted: false, suspended: false });
  assert.deepEqual(restriction.after, { restricted: true, suspended: false });
  assert.ok(restriction.createdAt);
  const notices = (await ctx.db.query('SELECT * FROM "Notification"')).rows;
  assert.equal(notices.length, 6);
  assert.ok(notices.every((notice) => notice.userId === "customer" && notice.payload.message && notice.payload.action));
  assert.ok(!JSON.stringify(notices).includes(reason));
  assert.equal((await ctx.db.query('SELECT 1 FROM "CustomerModerationDelivery"')).rows.length, 6);
  await assert.rejects(ctx.runtime.query('SELECT * FROM "CustomerModerationEvent"'), { code: "42501" });
  await assert.rejects(ctx.runtime.query('UPDATE "User" SET "customerSuspended" = true'), { code: "42501" });

  await ctx.db.exec('ALTER TABLE "CustomerModerationDelivery" ADD CONSTRAINT fixture_fail_delivery CHECK (false) NOT VALID');
  const errors = t.mock.method(console, "error", () => {});
  assert.equal((await send("suspend")).status, 500);
  assert.ok(errors.mock.calls.length);
  const rolledBack = (await ctx.db.query(`SELECT "customerSuspended","tokenVersion" FROM "User" WHERE id = 'customer'`)).rows[0];
  assert.deepEqual(rolledBack, { customerSuspended: false, tokenVersion: 2 });
  assert.equal((await ctx.db.query('SELECT 1 FROM "CustomerModerationEvent"')).rows.length, 6);
  assert.equal((await ctx.db.query('SELECT 1 FROM "Notification"')).rows.length, 6);

  await ctx.db.exec('ALTER TABLE "CustomerModerationDelivery" DROP CONSTRAINT fixture_fail_delivery');

  // Exercise the real claim SQL with a simulated outbound transport.
  const workDb = {
    async $queryRaw(strings, ...values) {
      const sql = strings.map((part, i) => i ? "$" + i + part : part).join("");
      return (await ctx.db.query(sql, values)).rows;
    },
    customerModerationDelivery: {
      async updateMany({ where, data }) {
        await ctx.db.query(`
          UPDATE "CustomerModerationDelivery"
          SET "claimToken" = NULL, "deliveredAt" = $3,
              "nextAttemptAt" = COALESCE($4, "nextAttemptAt")
          WHERE "notificationId" = $1 AND "claimToken" = $2
        `, [where.notificationId, where.claimToken, data.deliveredAt ?? null, data.nextAttemptAt ?? null]);
      },
    },
  };
  let clock = new Date(Date.now() + 1000);
  let attempts = 0;
  const delivered = [];
  t.mock.method(console, "warn", () => {});
  const deliver = () => deliverCustomerModerationNotifications({
    db: workDb,
    now: () => clock,
    send: async (email, message) => {
      if (++attempts === 1) throw new Error("simulated unavailable transport");
      delivered.push({ email, message });
    },
  });
  await deliver();
  assert.equal(delivered.length, 5);
  clock = new Date(+clock + 60_001);
  await deliver();
  assert.equal(delivered.length, 6);
  assert.ok(delivered.every(({ email, message }) => email === "customer@example.test" && !message.includes(reason)));
  assert.equal((await ctx.db.query('SELECT 1 FROM "CustomerModerationDelivery" WHERE "deliveredAt" IS NOT NULL')).rows.length, 6);
});

test("unexpected auth errors are sanitized in logs and responses", async (t) => {
  const sentinel = opaqueToken();
  const sink = t.mock.method(console, "error", () => {});
  const auth = { login: async () => { throw new Error(sentinel); } };
  const server = createApp({ admin: { origin, auth } }).listen(0, "127.0.0.1");
  t.after(() => new Promise((resolve) => server.close(resolve)));
  await once(server, "listening");
  const response = await fetch(`http://127.0.0.1:${server.address().port}/api/admin/auth/login`, {
    method: "POST",
    headers: { Origin: origin, "Content-Type": "application/json" },
    body: JSON.stringify({ password: sentinel }),
  });
  assert.equal(response.status, 500);
  assert.ok(!(await response.text()).includes(sentinel));
  assert.ok(sink.mock.calls.length > 0);
  assert.ok(!JSON.stringify(sink.mock.calls.map((call) => call.arguments)).includes(sentinel));
});

test("auth configuration rejects owner credentials and production HTTP", () => {
  const key = randomBytes(32).toString("base64url");
  const config = {
    ADMIN_AUTH_KEY: key,
    DATABASE_URL: "postgres://marketplace@127.0.0.1:5432/test",
    ADMIN_DATABASE_URL: "postgres://fixly_admin_auth_runtime@127.0.0.1:5432/test",
  };
  assert.equal(readAuthConfig(config).databaseTls, false);
  assert.equal(readAuthConfig({}), null);
  assert.throws(() => readAuthConfig({
    ...config, CLIENT_URL: "http://127.0.0.1:5174/",
  }), /must differ/);
  assert.throws(() => readAuthConfig({
    ...config, DATABASE_URL: "postgres://marketplace@127.0.0.1:5432/other",
  }), /must match/);
  assert.throws(() => readAuthConfig({ ...config, NODE_ENV: "production" }), /local development/);
  assert.throws(() => readAuthConfig({
    ...config, ADMIN_DATABASE_URL: "postgres://postgres@127.0.0.1/test",
  }), /runtime login/);
  assert.throws(() => readAuthConfig({
    ...config, ADMIN_DATABASE_URL: config.ADMIN_DATABASE_URL + "?sslmode=disable",
  }), /URL options/);
});
