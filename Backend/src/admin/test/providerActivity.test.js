import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { once } from "node:events";
import { readFile } from "node:fs/promises";
import { test } from "node:test";
import pg from "pg";
import { initializeAdmin } from "../index.js";
import { digest, opaqueToken } from "../auth/crypto.js";
import { createAuthDatabase } from "../config/db.js";
import { parseActivityFilters } from "../providers/activity.js";

const url = process.env.FIXLY_ACTIVITY_TEST_DATABASE_URL;
const origin = "https://admin.example.test";
const permission = "providers:activity:read";
const filters = { from: "2026-11-02", to: "2026-11-02" };
const query = new URLSearchParams(filters).toString();

test("activity validation uses Karachi calendar days and validates all filters", () => {
  for (const [time, from, to] of [
    ["2026-11-02T18:59:59.999Z", "2026-10-04", "2026-11-02"],
    ["2026-11-02T19:00:00.000Z", "2026-10-05", "2026-11-03"],
  ]) {
    assert.deepEqual(parseActivityFilters("summary", {}, new Date(time)), { from, to, timeZone: "Asia/Karachi" });
  }
  assert.ok(parseActivityFilters("jobs", { from: "2025-01-01", to: "2025-12-31", page: "1000", jobStatus: "DISPUTED" }));
  assert.ok(parseActivityFilters("summary", { from: "2024-02-29", to: "2024-03-01" }));
  for (const invalid of [
    { from: filters.from }, { to: filters.to }, { ...filters, to: "2026-11-01" },
    { from: "2025-01-01", to: "2026-01-01" }, { ...filters, from: "2026-02-29" },
    { ...filters, from: "2026-11-02T00:00:00Z" }, { ...filters, from: [filters.from] },
    { ...filters, page: "0" }, { ...filters, page: "1001" }, { ...filters, page: ["1"] },
    { ...filters, categoryId: "bad" }, { ...filters, bidStatus: "accepted" },
    { ...filters, requestStatus: ["OPEN"] }, { ...filters, jobStatus: "CONFIRMED" },
    { ...filters, staffId: randomUUID() },
  ]) assert.equal(parseActivityFilters("bids", invalid), null);
  assert.equal(parseActivityFilters("summary", { ...filters, page: "1" }), null);
  assert.equal(parseActivityFilters("jobs", { ...filters, requestStatus: "COMPLETED" }), null);
});

test("provider activity, permissions and audit on disposable PostgreSQL", async t => {
  assert.ok(url, "Set FIXLY_ACTIVITY_TEST_DATABASE_URL to migrated disposable PostgreSQL");
  const runtimeUrl = new URL(url);
  assert.match(runtimeUrl.pathname, /^\/fixly_activity_test(?:_[a-z0-9]+)?$/);
  const owner = new pg.Pool({ connectionString: url });
  t.after(() => owner.end());
  await owner.query(`
    DO $$ BEGIN
      IF to_regrole('fixly_admin_auth_runtime') IS NULL THEN CREATE ROLE fixly_admin_auth_runtime LOGIN; END IF;
      IF to_regrole('fixly_activity_outsider') IS NULL THEN CREATE ROLE fixly_activity_outsider LOGIN; END IF;
    END $$;
  `);
  const load = file => readFile(new URL(`../../../prisma/${file}`, import.meta.url), "utf8");
  for (const file of ["admin-auth-grants.sql", "admin-provider-read-grants.sql"]) await owner.query(await load(file));
  const grants = await load("admin-provider-activity-grants.sql");
  const grantClient = await owner.connect();
  try {
    await grantClient.query('GRANT SELECT ("note") ON public."Bid" TO fixly_admin_auth_runtime');
    await assert.rejects(grantClient.query(grants), /direct provider activity privileges/);
    await grantClient.query("ROLLBACK");
    await grantClient.query('REVOKE SELECT ("note") ON public."Bid" FROM fixly_admin_auth_runtime');
    await grantClient.query('GRANT INSERT ON public."ProviderActivityAccessAudit" TO PUBLIC');
    await assert.rejects(grantClient.query(grants), /direct provider activity privileges/);
    await grantClient.query("ROLLBACK");
    await grantClient.query('REVOKE INSERT ON public."ProviderActivityAccessAudit" FROM PUBLIC');
    await grantClient.query(grants);

    for (const [create, drop, message] of [
      ["GRANT fixly_activity_outsider TO fixly_admin_auth_runtime", "REVOKE fixly_activity_outsider FROM fixly_admin_auth_runtime", /no elevated/],
      ["ALTER ROLE fixly_admin_auth_runtime CREATEDB", "ALTER ROLE fixly_admin_auth_runtime NOCREATEDB", /no elevated/],
      ["ALTER SCHEMA public OWNER TO fixly_admin_auth_runtime", "ALTER SCHEMA public OWNER TO pg_database_owner", /no elevated/],
      ["GRANT CREATE ON SCHEMA public TO PUBLIC", "REVOKE CREATE ON SCHEMA public FROM PUBLIC", /no elevated/],
      ["GRANT USAGE ON SCHEMA public TO fixly_admin_auth_runtime WITH GRANT OPTION", "REVOKE GRANT OPTION FOR USAGE ON SCHEMA public FROM fixly_admin_auth_runtime", /no elevated/],
      ["GRANT SELECT ON public.fixly_admin_provider_activity_bids TO fixly_admin_auth_runtime", "REVOKE SELECT ON public.fixly_admin_provider_activity_bids FROM fixly_admin_auth_runtime", /direct provider activity/],
      ['GRANT TRUNCATE ON public."ProviderActivityAccessAudit" TO fixly_admin_auth_runtime', 'REVOKE TRUNCATE ON public."ProviderActivityAccessAudit" FROM fixly_admin_auth_runtime', /direct provider activity/],
      ['GRANT SELECT ON public."AdminStaff" TO fixly_admin_auth_runtime WITH GRANT OPTION', 'REVOKE GRANT OPTION FOR SELECT ON public."AdminStaff" FROM fixly_admin_auth_runtime', /unexpected table privileges/],
      ['ALTER TABLE public."Bid" OWNER TO fixly_activity_outsider', 'ALTER TABLE public."Bid" OWNER TO CURRENT_USER', /ownership and grants/],
      ["ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT EXECUTE ON FUNCTIONS TO fixly_activity_outsider", "ALTER DEFAULT PRIVILEGES IN SCHEMA public REVOKE EXECUTE ON FUNCTIONS FROM fixly_activity_outsider", /ownership and grants/],
      ["GRANT EXECUTE ON FUNCTION public.fixly_admin_revoke_on_role_loss() TO PUBLIC", "REVOKE EXECUTE ON FUNCTION public.fixly_admin_revoke_on_role_loss() FROM PUBLIC", /Unexpected Admin runtime function execution/],
    ]) {
      await grantClient.query(create);
      try {
        await assert.rejects(grantClient.query(grants), message);
      } finally {
        await grantClient.query("ROLLBACK");
        await grantClient.query(drop);
      }
    }
    const { rows: [server] } = await grantClient.query("SHOW server_version_num");
    if (Number(server.server_version_num) >= 170000) {
      await grantClient.query('GRANT MAINTAIN ON public."Job" TO fixly_admin_auth_runtime');
      try {
        await assert.rejects(grantClient.query(grants), /unexpected table privileges/);
      } finally {
        await grantClient.query("ROLLBACK");
        await grantClient.query('REVOKE MAINTAIN ON public."Job" FROM fixly_admin_auth_runtime');
      }
    }
    const { rows: [database] } = await grantClient.query("SELECT current_database() AS name, current_user AS owner");
    await grantClient.query('ALTER DATABASE "' + database.name + '" OWNER TO fixly_admin_auth_runtime');
    try {
      await assert.rejects(grantClient.query(grants), /no elevated/);
    } finally {
      await grantClient.query("ROLLBACK");
      assert.match(database.owner, /^[a-z_][a-z_0-9]*$/);
      await grantClient.query('ALTER DATABASE "' + database.name + '" OWNER TO "' + database.owner + '"');
    }

    await grantClient.query(grants);
  } finally {
    grantClient.release();
  }

  runtimeUrl.username = "fixly_admin_auth_runtime";
  runtimeUrl.password = "";
  const db = createAuthDatabase({ databaseUrl: runtimeUrl.href });
  t.after(() => db.close());
  assert.equal((await db.query("SELECT session_user AS role")).rows[0].role, "fixly_admin_auth_runtime");

  for (const table of ["User", "ProviderProfile", "RepairRequest", "Bid", "Job", "ServiceCategory", "ProviderActivityAccessAudit"]) {
    for (const operation of [`SELECT * FROM "${table}"`, `INSERT INTO "${table}" DEFAULT VALUES`, `DELETE FROM "${table}"`]) {
      await assert.rejects(db.query(operation), { code: "42501" });
    }
  }
  await assert.rejects(db.query('UPDATE "ProviderActivityAccessAudit" SET "staffId" = NULL'), { code: "42501" });
  assert.equal((await db.query("SELECT has_table_privilege(current_user, 'fixly_admin_provider_activity_bids', 'DELETE') AS allowed")).rows[0].allowed, false);
  for (const projection of ["ids", "bids", "jobs"]) {
    await assert.rejects(db.query("SELECT * FROM public.fixly_admin_provider_activity_" + projection), { code: "42501" });
  }
  await assert.rejects(db.query('TRUNCATE "ProviderActivityAccessAudit"'), { code: "42501" });
  const outsiderUrl = new URL(runtimeUrl);
  outsiderUrl.username = "fixly_activity_outsider";
  const outsider = new pg.Pool({ connectionString: outsiderUrl.href });
  t.after(() => outsider.end());
  const auditSql = "SELECT public.fixly_admin_read_provider_activity($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11)";
  const auditArgs = (hash, actor, id) => [hash, actor, id, "summary", filters.from, filters.to, null, null, null, null, null];

  const user = async role => {
    const id = randomUUID();
    await owner.query(`INSERT INTO "User" (id, role, "fullName", email, phone, "passwordHash", "isVerified", "updatedAt")
      VALUES ($1, $2, 'private name', $1 || '@example.test', $1, 'fixture', true, now())`, [id, role]);
    return id;
  };
  const provider = async () => {
    const id = await user("PROVIDER");
    await owner.query('INSERT INTO "ProviderProfile" ("userId", "completedJobsCount") VALUES ($1, 999)', [id]);
    return id;
  };
  const session = async permissions => {
    const id = await user("ADMIN");
    await owner.query(`INSERT INTO "AdminStaff" ("userId", email, "passwordHash", enabled, permissions)
      VALUES ($1, $1 || '@example.test', 'fixture', true, $2)`, [id, permissions]);
    const token = opaqueToken();
    await owner.query(`INSERT INTO "AdminSession" ("digest", "staffId", "idleExpiresAt", "expiresAt")
      VALUES ($1, $2, now() + interval '15 minutes', now() + interval '1 hour')`, [digest(token), id]);
    return { id, token };
  };
  const [providerId, otherProvider, emptyProvider, customer, otherCustomer, actor, profileReader, noPanel] = await Promise.all([
    provider(), provider(), provider(), user("CUSTOMER"), user("CUSTOMER"),
    session(["admin:access", permission]), session(["admin:access", "providers:read"]), session([permission]),
  ]);
  await assert.rejects(outsider.query(auditSql, auditArgs(digest(actor.token), actor.id, providerId)), { code: "42501" });
  await assert.rejects(outsider.query("SELECT * FROM public.fixly_admin_provider_activity_jobs"), { code: "42501" });
  await assert.rejects(db.query(auditSql, auditArgs(digest(actor.token), profileReader.id, providerId)), { code: "FA401" });
  await assert.rejects(db.query(auditSql, auditArgs(digest(profileReader.token), profileReader.id, providerId)), { code: "FA403" });
  await assert.rejects(db.query(auditSql, auditArgs(digest(opaqueToken()), actor.id, providerId)), { code: "FA401" });

  for (const args of [
    { 0: "bad digest" }, { 4: "2025-01-01", 5: "2026-01-01" }, { 4: "infinity" },
    { 3: "bids", 7: 1001 }, { 3: "jobs", 7: 1, 9: "COMPLETED" }, { 3: "invented" },
  ]) {
    const parameters = Object.assign(auditArgs(digest(actor.token), actor.id, providerId), args);
    await assert.rejects(db.query(auditSql, parameters), { code: args[0] ? "FA401" : "22023" });
  }

  const category = async name => {
    const id = randomUUID();
    await owner.query('INSERT INTO "ServiceCategory" (id, name) VALUES ($1,$2)', [id, name + id]);
    return id;
  };
  const categoryId = await category("Electrical ");
  const pagingCategory = await category("Paging ");
  const request = async (status, selectedCategory = categoryId) => {
    const id = randomUUID();
    await owner.query(`INSERT INTO "RepairRequest" (id, "customerId", "categoryId", status, description)
      VALUES ($1,$2,$3,$4,'private description')`, [id, customer, selectedCategory, status]);
    return id;
  };
  const start = "2026-11-01 19:00:00";
  const middle = "2026-11-02 10:00:00";
  const end = "2026-11-02 19:00:00";
  const price = "123456789012345.123456789012345678901234567890";
  const bid = async (requestId, status, at = middle, ownerId = providerId, eta = null) => {
    const id = randomUUID();
    await owner.query(`INSERT INTO "Bid" (id,"requestId","providerId",status,"createdAt",price,"etaMinutes",note)
      VALUES ($1,$2,$3,$4,$5,$6,$7,'private bid note')`, [id, requestId, ownerId, status, at, price, eta]);
    return id;
  };
  const job = async (r, b, { status = "CONFIRMED", confirmed = middle, started = null, completed = null, buyer = customer, ownerId = providerId } = {}) => {
    const id = randomUUID();
    await owner.query(`INSERT INTO "Job" (id,"requestId","acceptedBidId","customerId","providerId",status,"confirmedAt","startedAt","completedAt")
      VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9)`, [id, r, b, buyer, ownerId, status, confirmed, started, completed]);
    return id;
  };
  const cancelled = await request("OPEN");
  const winner = await bid(cancelled, "ACCEPTED", start, providerId, 45);
  const secondBid = await bid(cancelled, "REJECTED");
  const thirdBid = await bid(cancelled, "WITHDRAWN");
  const confirmedJob = await job(cancelled, winner);
  await owner.query('UPDATE "RepairRequest" SET status = \'CANCELLED\' WHERE id = $1', [cancelled]);
  const older = await request("COMPLETED");
  const prior = "2026-11-01 18:59:59.999";
  await job(older, await bid(older, "ACCEPTED", prior), { confirmed: prior, started: start, completed: middle, status: "COMPLETED" });
  const mismatchedCompletion = await request("IN_PROGRESS");
  const mismatch = await job(mismatchedCompletion, await bid(mismatchedCompletion, "ACCEPTED"), { status: "COMPLETED", completed: middle, started: end });
  const outside = await request("CONFIRMED");
  await job(outside, await bid(outside, "ACCEPTED", end), { confirmed: end });
  const pending = await request("OPEN");
  await job(pending, await bid(pending, "PENDING"));
  const wrongOwner = await request("CONFIRMED");
  await job(wrongOwner, await bid(wrongOwner, "ACCEPTED", middle, otherProvider));
  const wrongCustomer = await request("CONFIRMED");
  await job(wrongCustomer, await bid(wrongCustomer, "ACCEPTED"), { buyer: otherCustomer });
  const wrongRequest = await request("CONFIRMED");
  await job(wrongRequest, await bid(await request("CONFIRMED"), "ACCEPTED"));

  const pagingRequest = await request("OPEN", pagingCategory);
  await owner.query(`INSERT INTO "Bid" (id,"requestId","providerId",status,"createdAt",price)
    SELECT $1 || '-' || lpad(n::text, 5, '0'), $1, $2, 'REJECTED', $3, 1 FROM generate_series(1,20001) n`,
  [pagingRequest, otherProvider, middle]);

  process.env.DATABASE_URL = url;
  process.env.ADMIN_DATABASE_URL = runtimeUrl.href;
  process.env.ADMIN_FRONTEND_ORIGIN = origin;
  process.env.ADMIN_AUTH_KEY = Buffer.alloc(32, 7).toString("base64url");
  const logs = [];
  const log = t.mock.method(console, "error", (...args) => logs.push(args));
  const dbName = runtimeUrl.pathname.slice(1);
  await owner.query("ALTER ROLE fixly_admin_auth_runtime IN DATABASE " + dbName + " SET log_parameter_max_length = -1");
  try {
    assert.equal(await initializeAdmin(), undefined);
    assert.deepEqual(logs, [["Admin auth unavailable. Verify database connectivity, configuration, migration and runtime grants."]]);
  } finally {
    await owner.query("ALTER ROLE fixly_admin_auth_runtime IN DATABASE " + dbName + " RESET log_parameter_max_length");
    log.mock.restore();
  }
  const admin = await initializeAdmin();
  assert.ok(admin, "Production Admin startup");
  t.after(() => admin.db.close());
  const { createApp } = await import("../../createApp.js");
  let beforeRead;
  let afterRead;
  const observedDb = {
    query: admin.db.query,
    transaction: callback => admin.db.transaction(client => callback({
      query: async (sql, values) => {
        if (!values) return client.query(sql);
        if (beforeRead) await beforeRead(client);
        const result = await client.query(sql, values);
        if (afterRead) await afterRead(client);
        return result;
      },
    })),
  };
  const app = createApp({ admin: { ...admin, db: observedDb } });
  const server = app.listen(0, "127.0.0.1");
  await once(server, "listening");
  t.after(() => new Promise(resolve => server.close(resolve)));
  const base = `http://127.0.0.1:${server.address().port}/api/admin/providers/`;
  const expectedAudits = [];
  const call = async (endpoint, { id = providerId, token = actor.token, q = query, status = 200, method = "GET" } = {}) => {
    const response = await fetch(base + id + "/activity/" + endpoint + "?" + q, {
      method,
      headers: { Cookie: "__Host-fixly_admin_session=" + token, "X-Admin-Staff-Id": profileReader.id },
    });
    const result = method === "HEAD" ? null : await response.json();
    assert.equal(response.status, status, JSON.stringify(result));
    assert.equal(response.headers.get("cache-control"), "no-store");
    if (status === 200 && token === actor.token) {
      const expected = parseActivityFilters(endpoint, Object.fromEntries(new URLSearchParams(q)));
      assert.deepEqual(result.filters, expected);
      expectedAudits.push({ staffId: actor.id, providerId: id, endpoint, filters: expected });
    }
    return result;
  };
  const auditRows = async () => (await owner.query('SELECT * FROM "ProviderActivityAccessAudit" WHERE "staffId" = $1 ORDER BY "createdAt"', [actor.id])).rows;
  for (const endpoint of ["summary", "bids", "jobs"]) {
    await call(endpoint, { token: "", status: 401 });
    await call(endpoint, { token: profileReader.token, status: 403 });
    await call(endpoint, { token: noPanel.token, status: 403 });
    await call(endpoint, { id: "invalid", status: 400 });
    await call(endpoint, { id: randomUUID(), status: 404 });
    await call(endpoint, { id: customer, status: 404 });
    await call(endpoint, { q: query + "&staffId=" + profileReader.id, status: 400 });
  }
  assert.deepEqual(await auditRows(), []);
  const summary = await call("summary");
  assert.deepEqual(summary.interval, { from: "2026-11-01T19:00:00.000Z", to: "2026-11-02T19:00:00.000Z" });
  assert.deepEqual(summary.metrics, {
    submittedBids: { dateBasis: "bid.createdAt", count: 7 },
    distinctRequestsBidOn: { dateBasis: "bid.createdAt", count: 5 },
    currentBidStatuses: { dateBasis: "bid.createdAt", counts: { PENDING: 1, ACCEPTED: 4, REJECTED: 1, WITHDRAWN: 1 } },
    confirmedBookings: { dateBasis: "job.confirmedAt", count: 2 },
    startedJobs: { dateBasis: "job.startedAt", count: 1 },
    recordedCompletions: { dateBasis: "job.completedAt", count: 1 },
    currentJobStatuses: { dateBasis: "job.confirmedAt", counts: { CONFIRMED: 1, IN_PROGRESS: 0, COMPLETED: 1, DISPUTED: 0 } },
    currentlyCancelledLinkedRequests: { dateBasis: ["bid.createdAt", "job.confirmedAt"], count: 1 },
  });
  const bidList = await call("bids", { q: query + "&requestStatus=CANCELLED&categoryId=" + categoryId.toUpperCase() });
  assert.deepEqual(bidList.bids.map(row => row.bidId), [[secondBid, thirdBid].sort().reverse(), winner].flat());
  assert.deepEqual(Object.keys(bidList.bids[0]).sort(), [
    "bidId", "requestId", "categoryId", "categoryName", "quotedPrice", "etaMinutes", "submittedAt", "bidStatus", "requestStatus",
  ].sort());
  assert.equal(bidList.bids.at(-1).etaMinutes, 45);
  assert.equal(bidList.bids[0].etaMinutes, null);
  assert.equal(bidList.bids[0].quotedPrice, price);
  assert.equal((await call("bids", { q: query + "&bidStatus=WITHDRAWN" })).bids[0].bidId, thirdBid);
  const jobList = await call("jobs");
  assert.deepEqual(jobList.jobs.map(row => row.jobId), [confirmedJob, mismatch].sort().reverse());
  const booking = jobList.jobs.find(row => row.jobId === confirmedJob);
  assert.deepEqual(Object.keys(booking).sort(), [
    "dataQualityIssues", "jobId", "requestId", "acceptedBidId", "categoryId", "categoryName", "acceptedBidPrice", "confirmedAt", "startedAt", "completedAt", "jobStatus", "requestStatus",
  ].sort());
  assert.equal(booking.acceptedBidPrice, price);
  assert.equal(booking.startedAt, null);
  assert.equal(booking.completedAt, null);
  assert.equal((await call("jobs", { q: query + "&jobStatus=COMPLETED&categoryId=" + categoryId })).jobs[0].jobId, mismatch);
  const empty = await call("summary", { id: emptyProvider });
  for (const metric of Object.values(empty.metrics)) assert.ok((metric.counts ? Object.values(metric.counts) : [metric.count]).every(value => value === 0));
  for (const endpoint of ["bids", "jobs"]) {
    const result = await call(endpoint, { id: emptyProvider });
    assert.deepEqual(result[endpoint], []);
    assert.deepEqual(result.pagination, { page: 1, pageSize: 20, hasNext: false });
  }
  const paged = async page => call("bids", { id: otherProvider, q: query + "&categoryId=" + pagingCategory + "&page=" + page });
  const firstPage = await paged(1);
  const secondPage = await paged(2);
  const capped = await paged(1000);
  assert.equal(firstPage.bids[0].bidId, pagingRequest + "-20001");
  assert.equal(secondPage.bids[0].bidId, pagingRequest + "-19981");
  assert.equal(firstPage.pagination.hasNext, true);
  assert.equal(capped.bids.length, 20);
  assert.equal(capped.pagination.hasNext, false);
  assert.deepEqual((await call("bids", { q: query + "&page=2" })).bids, []);

  const beforeFailure = await auditRows();
  assert.equal(beforeFailure.length, 12);
  assert.deepEqual(beforeFailure.find(row => row.endpoint === "bids" && row.filters.requestStatus).filters, {
    ...filters, timeZone: "Asia/Karachi", page: 1, categoryId, requestStatus: "CANCELLED",
  });
  for (const event of beforeFailure) {
    assert.ok(event.createdAt instanceof Date);
    assert.deepEqual(Object.keys(event).sort(), ["createdAt", "endpoint", "filters", "id", "providerId", "staffId"]);
    assert.ok([providerId, otherProvider, emptyProvider].includes(event.providerId));
  }
  try {
    await owner.query('ALTER TABLE "ProviderActivityAccessAudit" RENAME TO "ProviderActivityAccessAudit_fixture"');
    for (const endpoint of ["summary", "bids", "jobs"]) {
      const failure = await call(endpoint, { status: 503 });
      assert.equal(failure.error.code, "PROVIDER_ACTIVITY_UNAVAILABLE");
      assert.deepEqual(Object.keys(failure), ["error"]);
    }
  } finally {
    await owner.query('ALTER TABLE "ProviderActivityAccessAudit_fixture" RENAME TO "ProviderActivityAccessAudit"');
  }
  assert.deepEqual(await auditRows(), beforeFailure);


  await t.test("raw query bounds, inclusive dates, host timezone and permission isolation", async () => {
    const before = (await auditRows()).length;
    for (const q of [
      query + "&from=2026-11-02", query + "&%66rom=2026-11-02", query + "&from[]=x",
      query + "&bad=%FF", query + "&categoryId=%E0%A4%A", query + "&%ZZ=x",
      "&" + query, query + "&&page=1", query + "&", query + "&missing",
      query + "&" + "&".repeat(1000) + "unknown=x",
      query + "&" + "&".repeat(1000) + "from=2026-11-02",
      query + "&categoryId=" + "x".repeat(1024),
      query + "&a=1&b=1&c=1&d=1&e=1",
      "from=2025-01-01&to=2026-01-01",
    ]) await call("bids", { q, status: 400 });
    for (const [method, status] of [["HEAD", 405], ["POST", 404], ["PATCH", 404]]) {
      await call("summary", { method, status });
    }
    for (const suffix of ["", providerId]) {
      for (const [identity, status] of [[actor, 403], [profileReader, 200]]) {
        const response = await fetch(base + suffix, { headers: { Cookie: "__Host-fixly_admin_session=" + identity.token } });
        assert.equal(response.status, status);
        await response.arrayBuffer();
      }
    }
    const ineligibleProvider = await user("CUSTOMER");
    await owner.query('INSERT INTO "ProviderProfile" ("userId") VALUES ($1)', [ineligibleProvider]);
    await call("summary", { id: ineligibleProvider, status: 404 });
    for (const variant of ["disabled", "role", "idle", "absolute"]) {
      const identity = await session(["admin:access", permission]);
      if (variant === "disabled") await owner.query('UPDATE "AdminStaff" SET enabled = false WHERE "userId" = $1', [identity.id]);
      if (variant === "role") await owner.query('UPDATE "User" SET role = \'CUSTOMER\' WHERE id = $1', [identity.id]);
      if (variant === "idle") await owner.query('UPDATE "AdminSession" SET "idleExpiresAt" = now() - interval \'1 second\' WHERE "staffId" = $1', [identity.id]);
      if (variant === "absolute") await owner.query('UPDATE "AdminSession" SET "idleExpiresAt" = now() - interval \'2 seconds\', "expiresAt" = now() - interval \'1 second\' WHERE "staffId" = $1', [identity.id]);
      if (["disabled", "role"].includes(variant)) {
        // Revocation triggers removed the original session. Seed a stale session to test eligibility independently.
        await owner.query('INSERT INTO "AdminSession" ("digest","staffId","idleExpiresAt","expiresAt") VALUES ($1,$2,now() + interval \'1 minute\',now() + interval \'2 minutes\')', [digest(identity.token), identity.id]);
      }
      await call("summary", { token: identity.token, status: 401 });
    }
    assert.equal((await auditRows()).length, before);

    const oldTimezone = process.env.TZ;
    try {
      for (const zone of ["Pacific/Honolulu", "Australia/Sydney"]) {
        process.env.TZ = zone;
        const leap = await call("summary", { q: "from=2024-02-29&to=2024-02-29" });
        assert.deepEqual(leap.interval, { from: "2024-02-28T19:00:00.000Z", to: "2024-02-29T19:00:00.000Z" });
        const wide = await call("summary", { q: "from=2025-01-01&to=2025-12-31" });
        assert.equal((Date.parse(wide.interval.to) - Date.parse(wide.interval.from)) / 86400000, 365);
        const expected = parseActivityFilters("summary", {});
        const defaultResult = await call("summary", { q: "" });
        assert.deepEqual(defaultResult.filters, expected);
        assert.equal((Date.parse(defaultResult.interval.to) - Date.parse(defaultResult.interval.from)) / 86400000, 30);
      }
      const early = await call("summary", { q: "from=0001-01-01&to=0001-01-01" });
      assert.match(early.interval.from, /^0000-12-31T/);
      const late = await call("summary", { q: "from=9999-12-31&to=9999-12-31" });
      assert.match(late.interval.to, /^9999-12-31T19:00:00/);
    } finally {
      if (oldTimezone === undefined) delete process.env.TZ;
      else process.env.TZ = oldTimezone;
    }
  });

  await t.test("independent chronology, event boundaries and cancellation cohorts", async () => {
    const cases = [
      { confirmed: middle, started: start, completed: middle, counts: [1, 0, 0], issues: ["START_BEFORE_CONFIRMATION"] },
      { confirmed: middle, completed: start, counts: [1, 0, 0], issues: ["COMPLETION_BEFORE_CONFIRMATION"] },
      { confirmed: start, started: middle, completed: start, counts: [1, 1, 0], issues: ["COMPLETION_BEFORE_START"] },
      { confirmed: start, started: start, completed: start, counts: [1, 1, 1], issues: [] },
      { confirmed: middle, started: middle, counts: [1, 1, 0], issues: ["COMPLETION_TIMESTAMP_MISSING"] },
      { confirmed: middle, completed: middle, counts: [1, 0, 1], issues: [] },
      { confirmed: middle, completed: middle, requestStatus: "IN_PROGRESS", counts: [1, 0, 0], issues: ["COMPLETION_STATUS_MISMATCH"] },
      { confirmed: middle, completed: middle, status: "IN_PROGRESS", counts: [1, 0, 0], issues: ["COMPLETION_STATUS_MISMATCH"] },
      { confirmed: prior, started: prior, completed: prior, counts: [0, 0, 0] },
      { confirmed: prior, started: start, completed: start, counts: [0, 1, 1] },
      { confirmed: middle, started: "2026-11-02 18:59:59.999", completed: "2026-11-02 18:59:59.999", counts: [1, 1, 1], issues: [] },
      { confirmed: middle, started: end, completed: end, counts: [1, 0, 0], issues: [] },
    ];
    for (const fixture of cases) {
      const categoryId = await category("Chronology ");
      const r = await request(fixture.requestStatus ?? "COMPLETED", categoryId);
      const id = await job(r, await bid(r, "ACCEPTED", fixture.confirmed), { status: "COMPLETED", ...fixture });
      const q = query + "&categoryId=" + categoryId;
      const { metrics } = await call("summary", { q });
      assert.deepEqual([metrics.confirmedBookings.count, metrics.startedJobs.count, metrics.recordedCompletions.count], fixture.counts);
      const { jobs } = await call("jobs", { q });
      if (!fixture.issues) {
        assert.deepEqual(jobs, []);
      } else {
        assert.equal(jobs[0].jobId, id);
        assert.deepEqual(jobs[0].dataQualityIssues, fixture.issues);
        for (const key of ["confirmed", "started", "completed"]) {
          assert.equal(jobs[0][key + "At"], fixture[key] ? new Date(fixture[key].replace(" ", "T") + "Z").toISOString() : null);
        }
      }
    }

    const categoryId = await category("Cancellations ");
    for (const [submittedAt, confirmedAt] of [[start, null], [prior, start], [end, end]]) {
      const r = await request("OPEN", categoryId);
      const b = await bid(r, confirmedAt ? "ACCEPTED" : "REJECTED", submittedAt);
      if (confirmedAt) await job(r, b, { confirmed: confirmedAt });
      await owner.query('UPDATE "RepairRequest" SET status = \'CANCELLED\' WHERE id = $1', [r]);
    }
    const { metrics } = await call("summary", { q: query + "&categoryId=" + categoryId });
    assert.equal(metrics.submittedBids.count, 1);
    assert.equal(metrics.confirmedBookings.count, 1);
    assert.equal(metrics.currentlyCancelledLinkedRequests.count, 2);
  });

  const barrier = () => {
    let open;
    const wait = new Promise(resolve => { open = resolve; });
    return { wait, open };
  };
  const pid = async client => (await client.query("SELECT pg_backend_pid() AS pid")).rows[0].pid;
  const blocked = async (waiter, blocker) => {
    for (let i = 0; i < 200; i++) {
      const { rows: [row] } = await owner.query("SELECT $2::int = ANY(pg_blocking_pids($1)) AS blocked", [waiter, blocker]);
      if (row.blocked) return;
      await new Promise(resolve => setTimeout(resolve, 10));
    }
    assert.fail("Expected a PostgreSQL lock wait");
  };
  const countFor = async id => Number((await owner.query(
    'SELECT count(*) FROM "ProviderActivityAccessAudit" WHERE "staffId" = $1', [id],
  )).rows[0].count);

  await t.test("revocation serializes with access in both transaction orderings", async () => {
    for (const [sql, denial] of [
      ['DELETE FROM "AdminSession" WHERE "staffId" = $1', 401],
      ['UPDATE "AdminStaff" SET enabled = false WHERE "userId" = $1', 401],
      ['UPDATE "User" SET role = \'CUSTOMER\' WHERE id = $1', 401],
      ['UPDATE "AdminStaff" SET permissions = ARRAY[\'admin:access\'] WHERE "userId" = $1', 403],
      ['UPDATE "User" SET "isVerified" = false WHERE id = $1', 401],
    ]) {
      for (const accessFirst of [false, true]) {
        const identity = await session(["admin:access", permission]);
        const arrived = barrier();
        const proceed = barrier();
        const revoke = await owner.connect();
        const revokePid = await pid(revoke);
        let accessPid;
        let revoking;
        const pause = async client => {
          accessPid = await pid(client);
          arrived.open();
          await proceed.wait;
        };
        if (accessFirst) afterRead = pause;
        else beforeRead = pause;
        const pending = call("summary", { token: identity.token, status: accessFirst ? 200 : denial });
        try {
          await arrived.wait;
          await revoke.query("BEGIN");
          revoking = revoke.query(sql, [identity.id]);
          if (accessFirst) {
            await blocked(revokePid, accessPid);
            assert.equal(await countFor(identity.id), 0);
            proceed.open();
            await pending;
            await revoking;
          } else {
            await revoking;
            proceed.open();
            await blocked(accessPid, revokePid);
          }
          await revoke.query("COMMIT");
          const result = await pending;
          assert.equal(Boolean(result.metrics), accessFirst);
          assert.equal(await countFor(identity.id), Number(accessFirst));
          await call("summary", { token: identity.token, status: denial });
        } finally {
          proceed.open();
          await revoking?.catch(() => {});
          await revoke.query("ROLLBACK");
          revoke.release();
          beforeRead = afterRead = undefined;
        }
      }
    }
    await call("summary");
  });


  await t.test("role-lock inversion releases staff before retrying", async () => {
    const identity = await session(["admin:access", permission]);
    const revoke = await owner.connect();
    const retrying = barrier();
    const release = barrier();
    let attempts = 0;
    beforeRead = async () => {
      if (++attempts === 2) {
        retrying.open();
        await release.wait;
      }
    };
    try {
      await revoke.query("BEGIN");
      await revoke.query('SELECT FROM "User" WHERE id = $1 FOR UPDATE', [identity.id]);
      const pending = call("summary", { token: identity.token, status: 401 });
      await Promise.race([retrying.wait, pending.then(() => assert.fail("Expected role-lock retry"))]);
      await revoke.query('UPDATE "User" SET role = \'CUSTOMER\' WHERE id = $1', [identity.id]);
      await revoke.query("COMMIT");
      release.open();
      assert.deepEqual(Object.keys(await pending), ["error"]);
      assert.equal(await countFor(identity.id), 0);
    } finally {
      release.open();
      await revoke.query("ROLLBACK");
      revoke.release();
      beforeRead = undefined;
    }
  });


  await t.test("wall-clock expiry after waiting for a session lock", async () => {
    for (const absolute of [false, true]) {
      const identity = await session(["admin:access", permission]);
      const arrived = barrier();
      const proceed = barrier();
      let accessPid;
      beforeRead = async client => {
        accessPid = await pid(client);
        arrived.open();
        await proceed.wait;
      };
      const pending = call("summary", { token: identity.token, status: 401 });
      const lock = await owner.connect();
      try {
        await arrived.wait;
        await lock.query(absolute
          ? 'UPDATE "AdminSession" SET "idleExpiresAt" = statement_timestamp() + interval \'1 second\', "expiresAt" = statement_timestamp() + interval \'1 second\' WHERE "staffId" = $1'
          : 'UPDATE "AdminSession" SET "idleExpiresAt" = statement_timestamp() + interval \'1 second\' WHERE "staffId" = $1', [identity.id]);
        await lock.query("BEGIN");
        await lock.query('SELECT FROM "AdminSession" WHERE "staffId" = $1 FOR UPDATE', [identity.id]);
        proceed.open();
        await blocked(accessPid, await pid(lock));
        await lock.query("SELECT pg_sleep(1.1)");
        await lock.query("COMMIT");
        const result = await pending;
        assert.deepEqual(Object.keys(result), ["error"]);
        assert.equal(await countFor(identity.id), 0);
      } finally {
        proceed.open();
        await lock.query("ROLLBACK");
        lock.release();
        beforeRead = undefined;
      }
    }
    await call("summary");

    const identity = await session(["admin:access", permission]);
    const arrived = barrier();
    const proceed = barrier();
    let accessPid;
    beforeRead = async client => {
      accessPid = await pid(client);
      arrived.open();
      await proceed.wait;
    };
    const pending = call("summary", { token: identity.token });
    const lock = await owner.connect();
    try {
      await arrived.wait;
      await lock.query('UPDATE "AdminSession" SET "idleExpiresAt" = statement_timestamp() + interval \'1 second\' WHERE "staffId" = $1', [identity.id]);
      await lock.query("BEGIN");
      await lock.query('LOCK TABLE "ProviderActivityAccessAudit" IN ACCESS EXCLUSIVE MODE');
      proceed.open();
      await blocked(accessPid, await pid(lock));
      await lock.query("SELECT pg_sleep(1.1)");
      await lock.query("COMMIT");
      assert.ok((await pending).metrics);
      assert.equal(await countFor(identity.id), 1);
    } finally {
      proceed.open();
      await lock.query("ROLLBACK");
      lock.release();
      beforeRead = undefined;
    }
    await call("summary", { token: identity.token, status: 401 });

  });

  await t.test("commit failure, ROLLBACK command tag, lost connection and recovery", async () => {
    const logs = [];
    const spy = t.mock.method(console, "error", (...args) => logs.push(args));
    const before = (await auditRows()).length;
    try {
      await owner.query(
        'CREATE FUNCTION public.fixly_activity_fixture_commit_failure() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN RAISE EXCEPTION \'fixture failure\'; END $$; ' +
        'REVOKE ALL ON FUNCTION public.fixly_activity_fixture_commit_failure() FROM PUBLIC; ' +
        'CREATE CONSTRAINT TRIGGER fixture_commit_failure AFTER INSERT ON public."ProviderActivityAccessAudit" ' +
        'DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION public.fixly_activity_fixture_commit_failure()',
      );
      let inserted = false;
      afterRead = async client => {
        inserted = true;
        assert.equal((await client.query("SHOW synchronous_commit")).rows[0].synchronous_commit, "on");
      };
      assert.deepEqual(Object.keys(await call("summary", { status: 500 })), ["error"]);
      assert.equal(inserted, true);
      await owner.query('DROP TRIGGER fixture_commit_failure ON public."ProviderActivityAccessAudit"; DROP FUNCTION public.fixly_activity_fixture_commit_failure()');
      afterRead = async client => {
        await assert.rejects(client.query("SELECT 1/0"), { code: "22012" });
      };
      assert.deepEqual(Object.keys(await call("summary", { status: 500 })), ["error"]);

      const blocker = await owner.connect();
      let terminate;
      try {
        await blocker.query("BEGIN");
        await blocker.query("SELECT pg_advisory_xact_lock(1948575)");
        const blockerPid = await pid(blocker);
        await owner.query(
          'CREATE FUNCTION public.fixly_activity_fixture_commit_loss() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN ' +
          'PERFORM pg_advisory_xact_lock(1948575); RETURN NULL; END $$; ' +
          'REVOKE ALL ON FUNCTION public.fixly_activity_fixture_commit_loss() FROM PUBLIC; ' +
          'CREATE CONSTRAINT TRIGGER fixture_commit_loss AFTER INSERT ON public."ProviderActivityAccessAudit" ' +
          'DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION public.fixly_activity_fixture_commit_loss()',
        );
        afterRead = async client => {
          const backend = await pid(client);
          terminate = (async () => {
            await blocked(backend, blockerPid);
            const { rows: [{ committing }] } = await owner.query("SELECT query = 'COMMIT' AS committing FROM pg_stat_activity WHERE pid = $1", [backend]);
            assert.equal(committing, true);
            assert.equal((await owner.query("SELECT pg_terminate_backend($1, 3000) AS terminated", [backend])).rows[0].terminated, true);
          })();
        };
        assert.deepEqual(Object.keys(await call("summary", { status: 500 })), ["error"]);
        await terminate;
      } finally {
        await blocker.query("ROLLBACK");
        blocker.release();
        await owner.query('DROP TRIGGER IF EXISTS fixture_commit_loss ON public."ProviderActivityAccessAudit"; DROP FUNCTION IF EXISTS public.fixly_activity_fixture_commit_loss()');
      }

      assert.equal((await auditRows()).length, before);
      assert.deepEqual(logs, Array.from({ length: 3 }, () => ["An unexpected Admin API error occurred"]));
    } finally {
      spy.mock.restore();
      afterRead = undefined;
    }
    await call("summary");
    assert.equal((await auditRows()).length, before + 1);
  });

  await t.test("SQL results are visible before rollback and audit timestamps use the insertion clock", async () => {
    const connection = new pg.Client({ connectionString: runtimeUrl.href });
    await connection.connect();
    const before = (await auditRows()).length;
    try {
      await connection.query("BEGIN");
      const { rows: [body] } = await connection.query(auditSql, auditArgs(digest(actor.token), actor.id, providerId));
      assert.equal(Object.values(body)[0].providerId, providerId);
      assert.equal((await auditRows()).length, before);
      await connection.query("ROLLBACK");
    } finally {
      await connection.end();
    }
    let minimum;
    beforeRead = async client => {
      const { rows: [row] } = await client.query("SELECT transaction_timestamp() AS started, clock_timestamp() AS current");
      await client.query("SELECT pg_sleep(0.02)");
      minimum = row.current.getTime() + 15;
    };
    try {
      await call("summary");
    } finally {
      beforeRead = undefined;
    }
    const latest = (await auditRows()).at(-1);
    assert.ok(latest.createdAt.getTime() >= minimum);
    assert.equal((await auditRows()).length, before + 1);
  });



  const auditKey = event => JSON.stringify([event.staffId, event.providerId, event.endpoint,
    Object.entries(event.filters).sort(([left], [right]) => left.localeCompare(right))]);
  assert.deepEqual((await auditRows()).map(auditKey).sort(), expectedAudits.map(auditKey).sort());
  await owner.query('REVOKE EXECUTE ON FUNCTION public.fixly_admin_read_provider_activity(text,text,uuid,text,date,date,uuid,integer,public."BidStatus",public."RequestStatus",public."JobStatus") FROM fixly_admin_auth_runtime');
  await call("summary", { status: 503 });
  assert.deepEqual((await auditRows()).map(auditKey).sort(), expectedAudits.map(auditKey).sort());
  await owner.query(grants);

  if (process.env.FIXLY_ACTIVITY_EXPLAIN === "1") {
    const planCategory = await category("Plan fixture ");
    await owner.query(`
      WITH fixture AS MATERIALIZED (
        SELECT gen_random_uuid()::text AS request_id, gen_random_uuid()::text AS bid_id,
               timestamp '2026-01-01 00:00:00' + n * interval '25 minutes' AS confirmed_at,
               CASE WHEN n % 10 = 0 THEN $3 ELSE $4 END AS category_id
        FROM generate_series(1,20500) n
      ), requests AS (
        INSERT INTO "RepairRequest" (id,"customerId","categoryId",status,description)
        SELECT request_id,$1,category_id,'COMPLETED','plan fixture' FROM fixture RETURNING id
      ), bids AS (
        INSERT INTO "Bid" (id,"requestId","providerId",status,"createdAt",price)
        SELECT bid_id,request_id,$2,'ACCEPTED',confirmed_at,1 FROM fixture JOIN requests ON requests.id = request_id
        RETURNING id
      )
      INSERT INTO "Job" (id,"requestId","acceptedBidId","customerId","providerId",status,"confirmedAt","startedAt","completedAt")
      SELECT gen_random_uuid()::text, request_id, bid_id, $1, $2, 'COMPLETED', confirmed_at,
             confirmed_at + interval '1 hour', confirmed_at + interval '2 hours'
      FROM fixture JOIN bids ON bids.id = bid_id
    `, [customer, otherProvider, planCategory, categoryId]);
    for (const endpoint of ["summary", "jobs"]) {
      await call(endpoint, { id: otherProvider, q: "from=2026-10-01&to=2026-12-01" });
    }
    await owner.query('ANALYZE public."Bid"; ANALYZE public."Job"; ANALYZE public."RepairRequest"');
    for (const [endpoint, startDate, endDate, categoryFilter, page] of [
      ["summary", "2026-11-02", "2026-11-02", null, null],
      ["summary", "2026-01-01", "2026-12-31", null, null],
      ["summary", "2026-01-01", "2026-12-31", planCategory, null],
      ["bids", "2026-11-02", "2026-11-02", pagingCategory, 1000],
      ["bids", "2026-01-01", "2026-12-31", null, 1000],
      ["jobs", "2026-11-02", "2026-11-02", planCategory, 1],
      ["jobs", "2026-01-01", "2026-12-31", null, 1000],
    ]) {
      const parameters = [digest(actor.token), actor.id, otherProvider, endpoint, startDate, endDate, categoryFilter, page, null, null, null];
      const { rows } = await db.query("EXPLAIN (ANALYZE, BUFFERS, FORMAT JSON) " + auditSql, parameters);
      const [plan] = rows[0]["QUERY PLAN"];
      t.diagnostic(JSON.stringify({ endpoint, startDate, endDate, categoryFiltered: Boolean(categoryFilter), page,
        executionMs: plan["Execution Time"], sharedBlocks: plan.Plan["Shared Hit Blocks"] + plan.Plan["Shared Read Blocks"],
        tempReadBlocks: plan.Plan["Temp Read Blocks"], tempWrittenBlocks: plan.Plan["Temp Written Blocks"] }));
    }
    const startTime = performance.now();
    const elapsed = await Promise.all(Array.from({ length: 24 }, async (_, i) => {
      const time = performance.now();
      if (i % 4 === 3) {
        const response = await fetch(base, { headers: { Cookie: "__Host-fixly_admin_session=" + profileReader.token } });
        assert.equal(response.status, 200);
        await response.arrayBuffer();
      } else {
        const endpoint = ["summary", "bids", "jobs"][i % 4];
        await call(endpoint, { id: otherProvider, q: "from=2026-01-01&to=2026-12-31" + (endpoint === "summary" ? "" : "&page=1000") });
      }
      return performance.now() - time;
    }));
    elapsed.sort((a, b) => a - b);
    t.diagnostic(JSON.stringify({ mixedRequests: elapsed.length, elapsedMs: performance.now() - startTime,
      medianMs: elapsed[11], p95Ms: elapsed[22], maxMs: elapsed.at(-1) }));
  }
});
