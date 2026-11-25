
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { once } from "node:events";
import { readFile } from "node:fs/promises";
import { test } from "node:test";
import { PGlite } from "@electric-sql/pglite";
import cloudinary from "../../config/cloudinary.js";
import { createApp } from "../../createApp.js";

const origin = "https://admin.example.test";
const prisma = new URL("../../../prisma/", import.meta.url);

test("provider review uses scoped grants, independent permissions, and redacted responses", async (t) => {
  const db = new PGlite();
  t.after(() => db.close());
  const migrations = [
    "20261007100831_init_users",
    "20261007111527_add_profiles",
    "20261007111917_add_profiles",
    "20261007113141_add_provider_skills",
    "20261110184636_add_provider_service_areas",
    "20261111092846_add_provider_verification",
    "20261114191802_add_provider_document_format",
  ];
  for (const name of migrations) {
    await db.exec(await readFile(new URL(`migrations/${name}/migration.sql`, prisma), "utf8"));
  }

  const ids = Array.from({ length: 23 }, () => randomUUID());
  const [providerId, otherProviderId, customerId] = ids;
  const documentId = randomUUID();
  const legacyDocumentId = randomUUID();
  const password = "private-password-hash";
  const asset = "private-asset-id";
  for (const [index, id] of ids.entries()) {
    await db.query(`
      INSERT INTO "User" ("id", "role", "fullName", "email", "phone", "passwordHash",
                          "isVerified", "profilePhotoUrl", "updatedAt")
      VALUES ($1, $2, $3, $4, $5, $6, true, 'https://example.test/photo.jpg', now())
    `, [id, id === customerId ? "CUSTOMER" : "PROVIDER",
      `Provider ${String(index).padStart(2, "0")}`, `person${index}@example.test`, String(index), password]);
    if (id !== customerId) {
      await db.query(`INSERT INTO "ProviderProfile" ("userId", "serviceCity", "serviceAreas", "isVerified")
        VALUES ($1, 'Lahore', ARRAY['Gulberg'], $2)`, [id, id === providerId]);
    }
  }
  await db.exec(`INSERT INTO "ServiceCategory" (id, name) VALUES ('electrical', 'Electrical')`);
  await db.query(`
    INSERT INTO "ProviderSkill" ("id", "providerId", "categoryId", "verificationStatus", "verificationDocUrl")
    VALUES ('skill-1', $1, 'electrical', 'APPROVED', 'https://example.test/private-skill')
  `, [providerId]);
  await db.query(`
    INSERT INTO "ProviderDocument" ("id", "providerId", "documentType", "publicId", "resourceType", "format", "updatedAt")
    VALUES ($1, $2, 'CNIC_FRONT', $3, 'image', 'pdf', now()),
           ($4, $2, 'CNIC_BACK', 'legacy-asset', 'image', NULL, now())
  `, [documentId, providerId, asset, legacyDocumentId]);
  await db.exec("CREATE ROLE fixly_admin_auth_runtime NOLOGIN; CREATE ROLE unrelated NOLOGIN");
  const providerGrants = await readFile(new URL("admin-provider-read-grants.sql", prisma), "utf8");
  const legacyGrants = providerGrants
    .replace('d."correctionReason"', 'd."rejectionReason"')
    .replace(/, s\."reviewRevision",\s+s\."assessmentRequired", s\."rejectionReason"/, '')
    .replace(/\s+WHERE s\."removedAt" IS NULL/, '');
  await db.exec(legacyGrants);
  await db.query(`
    UPDATE "ProviderDocument" SET status = 'REJECTED', "reviewedBy" = 'legacy-reviewer',
      "reviewedAt" = '2026-11-01 10:15:00', "rejectionReason" = 'Legacy reason' WHERE id = $1
  `, [legacyDocumentId]);
  await db.query(`
    INSERT INTO "ProviderDocument" ("id", "providerId", "documentType", "publicId", "resourceType", "status", "updatedAt")
    VALUES ($1, $2, 'POLICE_VERIFICATION_CERTIFICATE', 'previously-approved', 'image', 'APPROVED', now())
  `, [randomUUID(), providerId]);
  await db.exec(await readFile(new URL("migrations/20261123000000_provider_document_review/migration.sql", prisma), "utf8"));
  const { rows: [legacy] } = await db.query(`
    SELECT status, "reviewedBy", "reviewedAt"::text, "correctionReason" FROM "ProviderDocument" WHERE id = $1
  `, [legacyDocumentId]);
  assert.deepEqual(legacy, {
    status: "CORRECTION_REQUIRED", reviewedBy: "legacy-reviewer",
    reviewedAt: "2026-11-01 10:15:00", correctionReason: "Legacy reason",
  });
  assert.deepEqual((await db.query('SELECT status FROM "ProviderDocument" ORDER BY "documentType"')).rows,
    [{ status: "PENDING" }, { status: "CORRECTION_REQUIRED" }, { status: "APPROVED" }]);
  assert.equal((await db.query('SELECT * FROM "ProviderVerificationState"')).rows.length, 0);
  await db.exec("SET ROLE fixly_admin_auth_runtime");
  assert.equal((await db.query("SELECT status FROM public.fixly_admin_provider_documents WHERE id = $1",
    [legacyDocumentId])).rows[0].status, "CORRECTION_REQUIRED");
  await db.exec("RESET ROLE");
  for (const name of [
    "20261120000200_admin_authentication", "20261121000000_remove_admin_mfa",
    "20261125000000_provider_interview_management", "20261126000000_harden_provider_interviews",
    "20261127000000_provider_skill_approval",
  ]) {
    await db.exec(await readFile(new URL(`migrations/${name}/migration.sql`, prisma), "utf8"));
  }
  for (const script of ["admin-provider-read-grants.sql", "admin-customer-search-grants.sql"]) {
    await db.exec(await readFile(new URL(script, prisma), "utf8"));
  }
  await db.exec("SET ROLE unrelated");
  await assert.rejects(db.query("SELECT * FROM public.fixly_admin_provider_profiles"), { code: "42501" });
  await assert.rejects(db.query("SELECT * FROM public.fixly_admin_provider_document_asset($1, $2)",
    [providerId, documentId]), { code: "42501" });
  await db.exec("SET ROLE fixly_admin_auth_runtime");
  for (const table of ["User", "ProviderProfile", "ProviderDocument", "ProviderSkill"]) {
    await assert.rejects(db.query(`SELECT * FROM public."${table}"`), { code: "42501" });
  }
  await assert.rejects(db.query('UPDATE "ProviderProfile" SET "isVerified" = false'), { code: "42501" });

  cloudinary.config({ cloud_name: "mock", api_key: "mock-key", api_secret: "mock-secret" });
  const fetched = [];
  let mediaStatus = 200;
  const fetchDocument = async (url, options) => {
    fetched.push(new URL(url));
    assert.equal(options.redirect, "error");
    return new Response("%PDF-test", { status: mediaStatus, headers: { "Content-Type": "application/pdf" } });
  };
  const sessions = {
    noPanel: ["providers:read", "providers:documents:read"],
    reader: ["admin:access", "providers:read"],
    previewer: ["admin:access", "providers:documents:read"],
    customerReader: ["admin:access", "customers:read"],
  };
  const auth = { session: async (token) => sessions[token] && { role: "ADMIN", permissions: sessions[token] } };
  const server = createApp({ admin: { origin, auth, db, fetchDocument } }).listen(0, "127.0.0.1");
  t.after(() => new Promise(resolve => server.close(resolve)));
  await once(server, "listening");
  const get = (path, session) => fetch(`http://127.0.0.1:${server.address().port}/api/admin${path}`, {
    headers: { Origin: origin, ...(session ? { Cookie: `__Host-fixly_admin_session=${session}` } : {}) },
  });

  assert.equal((await get("/providers")).status, 401);
  assert.equal((await get("/providers", "noPanel")).status, 403);
  assert.equal((await get("/providers", "previewer")).status, 403);

  const first = await (await get("/providers", "reader")).json();
  assert.equal(first.providers.length, 20);
  assert.equal(first.providers[0].id, providerId);
  assert.deepEqual(first.pagination, { page: 1, pageSize: 20, hasNext: true });
  const second = await (await get("/providers?page=2", "reader")).json();
  assert.deepEqual(second.providers.map(p => p.id), ids.slice(-2));
  assert.equal(second.pagination.hasNext, false);
  const searched = await (await get("/providers?q=PERSON0%40", "reader")).json();
  assert.deepEqual(searched.providers.map(p => p.id), [providerId]);
  assert.deepEqual(Object.keys(searched.providers[0]).sort(), ["createdAt", "fullName", "id", "isVerified", "serviceCity"]);
  for (const query of ["?q=x", "?q=one&q=two", "?page=1001", "?extra=x"]) {
    assert.equal((await get("/providers" + query, "reader")).status, 400);
  }

  const detailResponse = await get(`/providers/${providerId}`, "reader");
  assert.equal(detailResponse.status, 200);
  const detail = await detailResponse.text();
  const { provider } = JSON.parse(detail);
  assert.equal(provider.profilePhotoUrl, "https://example.test/photo.jpg");
  assert.deepEqual(provider.serviceAreas, ["Gulberg"]);
  assert.equal(provider.emailVerified, true);
  assert.equal(provider.isVerified, true);
  assert.deepEqual(provider.skills, [{
    id: "skill-1", categoryId: "electrical", categoryName: "Electrical", verificationStatus: "APPROVED", reviewedAt: null,
    reviewRevision: 1, assessmentRequired: false, rejectionReason: null,
  }]);
  assert.equal(provider.documents.find(d => d.id === documentId).status, "PENDING");
  for (const hidden of [password, asset, "publicId", "resourceType", "private-skill", "reviewedBy"]) {
    assert.equal(detail.includes(hidden), false);
  }
  const empty = await (await get(`/providers/${otherProviderId}`, "reader")).json();
  assert.deepEqual(empty.provider.skills, []);
  assert.deepEqual(empty.provider.documents, []);
  assert.equal((await get("/providers/invalid", "reader")).status, 400);
  assert.equal((await get(`/providers/${customerId}`, "reader")).status, 404);

  const previewPath = `/providers/${providerId}/documents/${documentId}/preview`;
  assert.equal((await get(previewPath)).status, 401);
  assert.equal((await get(previewPath, "reader")).status, 403);
  assert.equal((await get(`/providers/${otherProviderId}/documents/${documentId}/preview`, "previewer")).status, 404);
  assert.equal((await get(`/providers/${providerId}/documents/${randomUUID()}/preview`, "previewer")).status, 404);
  assert.equal((await get(`/providers/${providerId}/documents/invalid/preview`, "previewer")).status, 400);
  assert.equal((await get(`/providers/${providerId}/documents/${legacyDocumentId}/preview`, "previewer")).status, 409);
  assert.equal(fetched.length, 0);
  const preview = await get(previewPath, "previewer");
  assert.equal(preview.status, 200);
  assert.equal(preview.headers.get("content-type"), "application/pdf");
  assert.equal(preview.headers.get("cache-control"), "no-store");
  assert.equal(preview.headers.get("location"), null);
  assert.equal(await preview.text(), "%PDF-test");
  assert.equal(fetched[0].searchParams.get("public_id"), asset);
  const remaining = Number(fetched[0].searchParams.get("expires_at")) - Math.floor(Date.now() / 1000);
  assert.ok(remaining > 0 && remaining <= 300);

  mediaStatus = 404;
  const unavailable = await get(previewPath, "previewer");
  assert.equal(unavailable.status, 502);
  assert.equal((await unavailable.text()).includes(asset), false);

  const customer = await get("/customers?q=person2%40", "customerReader");
  assert.equal(customer.status, 200);
  assert.deepEqual((await customer.json()).customers.map(c => c.id), [customerId]);
});
