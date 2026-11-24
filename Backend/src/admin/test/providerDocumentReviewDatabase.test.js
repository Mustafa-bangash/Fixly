import assert from "node:assert/strict";
import { randomBytes, randomUUID } from "node:crypto";
import { once } from "node:events";
import { readFile } from "node:fs/promises";
import { Writable } from "node:stream";
import { test } from "node:test";
import jwt from "jsonwebtoken";
import pg from "pg";

const databaseUrl = process.env.FIXLY_DOCUMENT_REVIEW_TEST_DATABASE_URL;
const types = ["CNIC_FRONT", "CNIC_BACK", "POLICE_VERIFICATION_CERTIFICATE"];
const origin = "https://admin.example.test";
const permissions = ["admin:access", "providers:documents:review", "providers:documents:unblock", "providers:documents:audit:read"];

test("document review and upload races against disposable PostgreSQL", {
  skip: !databaseUrl && "Requires a disposable fixly_document_review_test PostgreSQL database with migrations applied",
}, async (t) => {
  const url = new URL(databaseUrl);
  assert.match(url.pathname, /^\/fixly_document_review_test(?:_[a-z0-9]+)?$/);
  process.env.DATABASE_URL = databaseUrl;
  process.env.JWT_SECRET = "fixture-document-review-secret";

  const { prisma } = await import("../../config/prisma.js");
  const { default: cloudinary } = await import("../../config/cloudinary.js");
  const { createApp } = await import("../../createApp.js");
  const { createAuthService } = await import("../auth/service.js");
  const { createAuthCrypto, digest, opaqueToken } = await import("../auth/crypto.js");
  const owner = new pg.Pool({ connectionString: databaseUrl });
  t.after(() => owner.end());
  t.after(() => prisma.$disconnect());
  await owner.query(`DO $$ BEGIN
    IF to_regrole('fixly_admin_auth_runtime') IS NULL THEN CREATE ROLE fixly_admin_auth_runtime LOGIN; END IF;
    IF to_regrole('unrelated') IS NULL THEN CREATE ROLE unrelated NOLOGIN; END IF;
  END $$`);
  for (const script of ["admin-auth-grants.sql", "admin-provider-read-grants.sql"]) {
    await owner.query(await readFile(new URL(`../../../prisma/${script}`, import.meta.url), "utf8"));
  }
  const reviewGrants = await readFile(new URL("../../../prisma/admin-provider-document-review-grants.sql", import.meta.url), "utf8");
  const grantClient = await owner.connect();
  try {
    for (const [setup, cleanup] of [
      ['ALTER ROLE fixly_admin_auth_runtime NOINHERIT; GRANT unrelated TO fixly_admin_auth_runtime',
        'REVOKE unrelated FROM fixly_admin_auth_runtime; ALTER ROLE fixly_admin_auth_runtime INHERIT'],
      ['GRANT SELECT ("status") ON public."ProviderDocument" TO fixly_admin_auth_runtime',
        'REVOKE SELECT ("status") ON public."ProviderDocument" FROM fixly_admin_auth_runtime'],
      ['GRANT SELECT ON public."ProviderDocumentReviewAudit" TO PUBLIC',
        'REVOKE SELECT ON public."ProviderDocumentReviewAudit" FROM PUBLIC'],
      ['GRANT UPDATE ("reason") ON public.fixly_admin_provider_document_review_history TO fixly_admin_auth_runtime',
        'REVOKE UPDATE ("reason") ON public.fixly_admin_provider_document_review_history FROM fixly_admin_auth_runtime'],
    ]) {
      await grantClient.query(setup);
      try {
        await assert.rejects(grantClient.query(reviewGrants), /Admin runtime must have no role memberships, elevated privileges, or direct provider review access/);
      } finally {
        await grantClient.query("ROLLBACK");
        await grantClient.query(cleanup);
      }
    }
    await grantClient.query(reviewGrants);
  } finally {
    grantClient.release();
  }
  url.username = "fixly_admin_auth_runtime";
  url.password = "";
  const runtime = new pg.Pool({ connectionString: url.href });
  t.after(() => runtime.end());

  for (const table of ["ProviderDocument", "ProviderVerificationState", "ProviderDocumentReviewAudit"]) {
    await assert.rejects(runtime.query(`SELECT * FROM public."${table}"`), { code: "42501" });
    await assert.rejects(runtime.query(`DELETE FROM public."${table}"`), { code: "42501" });
  }
  const stranger = await owner.connect();
  try {
    await stranger.query("SET ROLE unrelated");
    await assert.rejects(stranger.query("SELECT public.fixly_admin_review_provider_document(null,null,null,null)"), { code: "42501" });
    await assert.rejects(stranger.query("SELECT public.fixly_admin_unblock_provider_document_uploads(null,null,null)"), { code: "42501" });
    await assert.rejects(stranger.query("SELECT * FROM public.fixly_admin_provider_document_review_history"), { code: "42501" });
  } finally {
    await stranger.query("RESET ROLE");
    stranger.release();
  }

  const user = (role) => prisma.user.create({ data: {
    role, fullName: "Fixture account", email: `${randomUUID()}@example.test`,
    phone: randomUUID(), passwordHash: "fixture", isVerified: true,
    ...(role === "PROVIDER" && { providerProfile: { create: {} } }),
  } });
  const [provider, foreignProvider, admin, reader, noPanel] = await Promise.all([
    user("PROVIDER"), user("PROVIDER"), user("ADMIN"), user("ADMIN"), user("ADMIN"),
  ]);
  const key = randomBytes(32);
  async function session(staff, grants) {
    await owner.query(
      'INSERT INTO "AdminStaff" ("userId", email, "passwordHash", enabled, permissions) VALUES ($1, $2, $3, true, $4)',
      [staff.id, staff.email, "fixture", grants],
    );
    const token = opaqueToken();
    await owner.query(`INSERT INTO "AdminSession" (digest, "staffId", "idleExpiresAt", "expiresAt")
      VALUES ($1,$2,now() + interval '1 hour',now() + interval '2 hours')`, [digest(token), staff.id]);
    return { Cookie: `__Host-fixly_admin_session=${token}`, "X-CSRF-Token": createAuthCrypto(key).csrf(token) };
  }
  const [adminSession, readerSession, noPanelSession] = await Promise.all([
    session(admin, permissions), session(reader, ["admin:access", "providers:documents:audit:read"]),
    session(noPanel, permissions.slice(1)),
  ]);
  const auth = await createAuthService({ db: runtime, key });
  const server = createApp({ admin: { origin, auth, db: runtime } }).listen(0, "127.0.0.1");
  t.after(() => new Promise(resolve => server.close(resolve)));
  await once(server, "listening");
  const base = `http://127.0.0.1:${server.address().port}/api`;

  cloudinary.config({ cloud_name: "mock", api_key: "mock-key", api_secret: "mock-secret" });
  const uploaded = [];
  const deleted = [];
  let holdUpload;
  let nextFormat = "jpg";
  t.mock.method(cloudinary.uploader, "upload_stream", (options, callback) => {
    assert.equal(options.type, "authenticated");
    assert.equal(options.overwrite, false);
    uploaded.push(options.public_id);
    return new Writable({
      write(_chunk, _encoding, done) { done(); },
      final(done) {
        const finish = () => {
          callback(null, { public_id: options.public_id, resource_type: "image", format: nextFormat });
          nextFormat = "jpg";
          done();
        };
        if (holdUpload) {
          const hold = holdUpload;
          holdUpload = undefined;
          hold(finish);
        } else finish();
      },
    });
  });
  t.mock.method(cloudinary.uploader, "destroy", async (id, options) => {
    assert.equal(options.type, "authenticated");
    deleted.push(id);
  });

  const authorization = `Bearer ${jwt.sign({ id: provider.id, role: "PROVIDER", tokenVersion: 0 }, process.env.JWT_SECRET)}`;
  const read = async (response) => ({ status: response.status, body: await response.json() });
  const upload = async (type) => {
    const form = new FormData();
    form.set("document", new Blob([Buffer.from([0xff, 0xd8, 0xff])], { type: "image/jpeg" }), "test.jpg");
    return read(await fetch(`${base}/technician/me/documents/${type}`, {
      method: "POST", body: form, headers: { Authorization: authorization },
    }));
  };
  const verification = async () => (await read(await fetch(`${base}/technician/me/verification-status`, {
    headers: { Authorization: authorization },
  }))).body.verification;
  const adminRequest = async (path, { method = "GET", body, credentials = adminSession, source = origin } = {}) =>
    read(await fetch(`${base}/admin/providers/${path}`, {
      method,
      headers: { ...(source && { Origin: source }), ...credentials, "Content-Type": "application/json" },
      body: JSON.stringify(body),
    }));
  const review = (id, action, body, headers) =>
    adminRequest(`${provider.id}/documents/${id}/${action}`, { method: "PATCH", body, ...headers });
  const correct = (id, reason = "Upload a clearer image") => review(id, "request-correction", { reason });
  const unblock = (reason, extra) => adminRequest(`${provider.id}/document-uploads/unblock`, {
    method: "POST", body: { reason }, ...extra,
  });
  const history = (query = "", credentials = adminSession, id = provider.id) =>
    adminRequest(`${id}/document-review-history${query}`, { credentials });
  const state = () => prisma.providerVerificationState.findUnique({ where: { providerId: provider.id } });

  const initial = await verification();
  assert.equal(initial.interview, null);
  assert.deepEqual(initial.verificationState, {
    activeCorrectionCount: 0, correctionLimit: 3, documentUploadsBlocked: false,
  });
  await prisma.providerInterview.create({ data: { providerId: provider.id, status: "SCHEDULED",
    scheduledAt: new Date("2026-12-01T15:00:00Z"), meetingUrl: "https://example.test/interview" } });
  assert.deepEqual((await verification()).interview, {
    status: "SCHEDULED", scheduledAt: "2026-12-01T15:00:00.000Z", meetingUrl: "https://example.test/interview",
  });
  assert.deepEqual((await history()).body.history, []);
  assert.equal((await history("?page=1001")).status, 400);
  assert.equal((await history("", { Authorization: authorization })).status, 401);
  assert.equal((await history("", noPanelSession)).status, 403);
  assert.equal((await history("", adminSession, randomUUID())).status, 404);
  const preflight = await fetch(`${base}/admin/providers/${provider.id}/documents/${randomUUID()}/approve`, {
    method: "OPTIONS", headers: { Origin: origin, "Access-Control-Request-Method": "PATCH" },
  });
  assert.match(preflight.headers.get("access-control-allow-methods"), /PATCH/);

  const documents = [];
  for (const type of types) {
    const result = await upload(type);
    assert.equal(result.status, 200, JSON.stringify(result.body));
    documents.push(result.body.document.id);
  }
  const [front, back, certificate] = documents;
  assert.equal((await upload(types[0])).body.document.id, front);
  assert.ok(deleted.includes(uploaded[0]));
  await owner.query(`ALTER TABLE "ProviderDocument" ADD CONSTRAINT fixture_upload_failure
    CHECK (format <> 'fixture-invalid')`);
  try {
    const previousAsset = (await prisma.providerDocument.findUnique({ where: { id: front } })).publicId;
    nextFormat = "fixture-invalid";
    const expectedLog = t.mock.method(console, "error", () => {});
    try {
      assert.equal((await upload(types[0])).status, 500);
    } finally {
      expectedLog.mock.restore();
    }
    assert.ok(deleted.includes(uploaded.at(-1)));
    assert.equal((await prisma.providerDocument.findUnique({ where: { id: front } })).publicId, previousAsset);
    assert.ok(!deleted.includes(previousAsset));
  } finally {
    await owner.query('ALTER TABLE "ProviderDocument" DROP CONSTRAINT fixture_upload_failure');
  }
  const concurrentUploads = await Promise.all([upload(types[0]), upload(types[0])]);
  assert.deepEqual(concurrentUploads.map(outcome => outcome.status), [200, 200]);

  for (const [headers, status, code] of [
    [{ credentials: {} }, 401, "SESSION_REQUIRED"],
    [{ credentials: readerSession }, 403, "FORBIDDEN"],
    [{ credentials: noPanelSession }, 403, "FORBIDDEN"],
    [{ source: "" }, 403, "ORIGIN_DENIED"],
    [{ source: "https://other.example.test" }, 403, "ORIGIN_DENIED"],
    [{ credentials: { ...adminSession, "X-CSRF-Token": "wrong" } }, 403, "CSRF_DENIED"],
  ]) {
    const response = await review(front, "approve", undefined, headers);
    assert.equal(response.status, status);
    assert.equal(response.body.error.code, code);
  }
  const reviewFunction = "public.fixly_admin_review_provider_document(text, text, text, text)";
  await owner.query(`REVOKE EXECUTE ON FUNCTION ${reviewFunction} FROM fixly_admin_auth_runtime`);
  try {
    assert.deepEqual(await review(front, "approve"), { status: 503, body: {
      error: { code: "PROVIDER_DOCUMENT_REVIEW_UNAVAILABLE", message: "Provider review is unavailable." },
    } });
  } finally {
    await owner.query(`GRANT EXECUTE ON FUNCTION ${reviewFunction} TO fixly_admin_auth_runtime`);
  }
  assert.equal((await adminRequest(`${foreignProvider.id}/documents/${front}/approve`, { method: "PATCH" })).status, 404);
  for (const reason of [undefined, "", "  \n\t", 42]) {
    assert.equal((await review(front, "request-correction", { reason })).status, 400);
    assert.equal((await unblock(reason)).status, 400);
  }
  assert.equal((await unblock("Too early")).status, 409);
  assert.equal((await unblock("Permission required", { credentials: readerSession })).status, 403);
  await owner.query(`ALTER TABLE "ProviderDocumentReviewAudit" ADD CONSTRAINT fixture_audit_failure
    CHECK (reason IS DISTINCT FROM 'fixture audit failure')`);
  try {
    const expectedLog = t.mock.method(console, "error", () => {});
    try {
      assert.equal((await correct(front, "fixture audit failure")).status, 500);
    } finally {
      expectedLog.mock.restore();
    }
    assert.equal(await state(), null);
    assert.equal((await prisma.providerDocument.findUnique({ where: { id: front } })).status, "PENDING");
  } finally {
    await owner.query('ALTER TABLE "ProviderDocumentReviewAudit" DROP CONSTRAINT fixture_audit_failure');
  }

  const startHeldUpload = async (type) => {
    const ready = new Promise(resolve => { holdUpload = resolve; });
    const result = upload(type);
    const finish = await Promise.race([ready, result.then(value => {
      throw new Error(`Upload ended before reaching Cloudinary: ${JSON.stringify(value)}`);
    })]);
    return { finish, result, asset: uploaded.at(-1) };
  };

  assert.equal((await correct(back)).status, 200);
  const corrected = (await verification()).documents.find(doc => doc.documentType === types[1]);
  assert.equal(corrected.correctionReason, "Upload a clearer image");
  assert.ok(corrected.reviewedAt);
  assert.match(corrected.previewUrl, /https:/);
  assert.equal("rejectionReason" in corrected, false);
  assert.equal((await correct(back)).body.error.code, "DOCUMENT_NOT_PENDING");

  const inFlight = await startHeldUpload(types[2]);
  let approval;
  try {
    approval = await review(certificate, "approve", { adminStaffId: "forged", adminEmail: "forged@example.test" });
  } finally {
    inFlight.finish();
  }
  assert.deepEqual(approval, { status: 200, body: { status: "APPROVED" } });
  assert.equal((await state()).activeCorrectionCount, 1);
  const denied = await inFlight.result;
  assert.deepEqual(denied, { status: 409, body: {
    message: "This document has already been approved and cannot be replaced without Admin authorization.",
  } });
  assert.ok(deleted.includes(inFlight.asset));
  const uploadCount = uploaded.length;
  assert.equal((await upload(types[2])).status, 409);
  assert.equal(uploaded.length, uploadCount);
  assert.equal((await review(certificate, "approve")).status, 409);
  assert.equal((await correct(certificate)).status, 409);

  const replacement = await upload(types[1]);
  assert.deepEqual([replacement.status, replacement.body.document.id, replacement.body.document.status], [200, back, "PENDING"]);
  const reset = (await verification()).documents.find(doc => doc.documentType === types[1]);
  assert.equal(reset.correctionReason, null);
  assert.equal(reset.reviewedAt, null);
  assert.equal((await state()).activeCorrectionCount, 1);

  const pendingAtBlock = await startHeldUpload(types[0]);
  try {
    const outcomes = await Promise.all([correct(front), correct(back), correct(front)]);
    assert.deepEqual(outcomes.map(outcome => outcome.status).sort(), [200, 200, 409]);
  } finally {
    pendingAtBlock.finish();
  }
  const blocked = await pendingAtBlock.result;
  assert.equal(blocked.status, 409);
  assert.ok(deleted.includes(pendingAtBlock.asset));
  assert.match(blocked.body.message, /after three correction requests/);
  assert.deepEqual((await verification()).verificationState, {
    activeCorrectionCount: 3, correctionLimit: 3, documentUploadsBlocked: true,
  });
  const blockedCount = uploaded.length;
  for (const type of types) assert.deepEqual(await upload(type), blocked);
  assert.equal(uploaded.length, blockedCount);

  const unblocks = await Promise.all([unblock("Support approved"), unblock("Duplicate"), correct(front)]);
  assert.deepEqual(unblocks.map(outcome => outcome.status).sort(), [200, 409, 409]);
  assert.equal((await state()).activeCorrectionCount, 0);
  assert.equal((await state()).documentUploadsBlocked, false);

  // A second cycle, then more cycles to exercise the real page boundary.
  for (let cycle = 0; cycle < 5; cycle++) {
    for (const [type, id] of [[types[0], front], [types[1], back], [types[0], front]]) {
      assert.equal((await upload(type)).status, 200);
      assert.equal((await correct(id)).status, 200);
    }
    assert.equal((await state()).documentUploadsBlocked, true);
    assert.equal((await unblock("Authorized retry")).status, 200);
  }
  await owner.query('UPDATE "AdminStaff" SET email = $1 WHERE "userId" = $2', ["renamed@example.test", admin.id]);
  await owner.query('DELETE FROM "AdminStaff" WHERE "userId" = $1', [admin.id]);
  const first = (await history("?page=1", readerSession)).body;
  const second = (await history("?page=2", readerSession)).body;
  assert.deepEqual(first.pagination, { page: 1, pageSize: 20, hasNext: true });
  assert.deepEqual(second.pagination, { page: 2, pageSize: 20, hasNext: false });
  const records = [...first.history, ...second.history];
  assert.equal(records.length, 25);
  assert.equal(new Set(records.map(row => row.id)).size, records.length);
  assert.deepEqual(records, [...records].sort((a, b) =>
    b.createdAt.localeCompare(a.createdAt) || b.id.localeCompare(a.id)));
  assert.ok(records.every(row => row.adminStaffId === admin.id && row.adminEmail === admin.email));
  assert.ok(records.some(row => row.action === "DOCUMENT_APPROVED" && row.documentId === certificate && row.reason === null));
  assert.ok(records.some(row => row.action === "UPLOADS_UNBLOCKED" && row.documentId === null && row.reason === "Authorized retry"));
  assert.equal(records.filter(row => row.action === "CORRECTION_REQUESTED").length, 18);
  const references = await prisma.providerDocument.findMany({ select: { publicId: true } });
  assert.ok(references.every(row => !deleted.includes(row.publicId)));
});
