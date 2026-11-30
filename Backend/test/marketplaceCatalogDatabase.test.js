import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { once } from "node:events";
import { setTimeout as delay } from "node:timers/promises";
import test from "node:test";
import express from "express";
import jwt from "jsonwebtoken";
import pg from "pg";

const databaseUrl = process.env.FIXLY_MARKETPLACE_CATALOG_TEST_DATABASE_URL;

test("marketplace catalog on disposable PostgreSQL", {
  skip: !databaseUrl && "Requires a fresh migrated fixly_marketplace_catalog_test database",
}, async t => {
  const target = new URL(databaseUrl);
  assert.match(target.pathname, /^\/fixly_marketplace_catalog_test(?:_[a-z0-9]+)?$/);
  assert.ok(["localhost", "127.0.0.1", "[::1]"].includes(target.hostname));
  process.env.DATABASE_URL = databaseUrl;
  process.env.JWT_SECRET = randomUUID();
  process.env.PROVIDER_BID_VERIFICATION_REQUIRED = "true";
  process.env.EMERGENCY_BIDDING_DURATION_MINUTES = "20";
  process.env.JOB_JOURNEY_PREVIEW_ENABLED = "false";

  const { prisma } = await import("../src/config/prisma.js");
  const { default: routes } = await import("../src/routes/repairRequestRoutes.js");
  const { updateMyProfile } = await import("../src/services/profileService.js");
  const { getProviderRepairRequest } = await import("../src/services/providerRequestService.js");
  const { createOrGetConversation, listMyConversations } = await import("../src/services/conversationService.js");
  const { submitProviderBid } = await import("../src/services/providerBidService.js");
  const { listProviderBids } = await import("../src/services/providerBidReadService.js");
  const { acceptCustomerBid } = await import("../src/services/customerBidAcceptanceService.js");
  const { getBooking, startBooking } = await import("../src/services/bookingService.js");
  t.after(() => prisma.$disconnect());
  const app = express();
  app.use(express.json());
  app.use(routes);
  const server = app.listen(0, "127.0.0.1");
  await once(server, "listening");
  t.after(() => new Promise(resolve => server.close(resolve)));

  const user = role => prisma.user.create({ data: {
    role, fullName: "Catalog Fixture", email: `${randomUUID()}@example.invalid`,
    phone: randomUUID(), passwordHash: "fixture", isVerified: true,
    ...(role === "PROVIDER" && { providerProfile: { create: { isVerified: true } } }),
  } });
  const [customer, otherCustomer, approved, pending, newProvider, removedProvider] = await Promise.all([
    user("CUSTOMER"), user("CUSTOMER"), user("PROVIDER"), user("PROVIDER"), user("PROVIDER"), user("PROVIDER"),
  ]);
  const api = async (path, method = "GET", body, actor = customer) => {
    const token = jwt.sign({ id: actor.id, role: actor.role, tokenVersion: actor.tokenVersion }, process.env.JWT_SECRET);
    const response = await fetch(`http://127.0.0.1:${server.address().port}${path}`, {
      method, headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
      body: JSON.stringify(body),
    });
    return { status: response.status, body: await response.json() };
  };
  const category = await prisma.serviceCategory.create({ data: { name: "Fixture Plumbing" } });
  const replacement = await prisma.serviceCategory.create({ data: { name: "Fixture Drainage" } });
  const edit = callback => prisma.$transaction(async tx => {
    await tx.$queryRaw`SELECT set_config('fixly.catalog_actor', 'catalog-fixture', true),
                              set_config('fixly.catalog_reason', 'Catalog fixture', true)`;
    return callback(tx);
  });
  const child = await edit(tx => tx.serviceSubcategory.create({
    data: { categoryId: category.id, name: "Fixture Pipes" },
  }));
  const [approvedSkill, pendingSkill] = await Promise.all([
    prisma.providerSkill.create({ data: { providerId: approved.id, categoryId: category.id, verificationStatus: "APPROVED" } }),
    prisma.providerSkill.create({ data: { providerId: pending.id, categoryId: category.id } }),
    prisma.providerSkill.create({ data: { providerId: newProvider.id, categoryId: replacement.id } }),
    prisma.providerSkill.create({ data: { providerId: removedProvider.id, categoryId: category.id, removedAt: new Date() } }),
  ]);
  const assessment = await prisma.providerSkillAssessment.create({ data: { skillId: pendingSkill.id } });
  const input = { categoryId: category.id, description: "Fix leaking pipes", serviceArea: "Islamabad", detailedAddress: "Fixture address" };
  const create = async extra => {
    const result = await api("/drafts", "POST", { ...input, ...extra });
    assert.equal(result.status, 201, JSON.stringify(result.body));
    const { draft } = result.body;
    await prisma.requestMedia.create({
      data: { requestId: draft.id, mediaType: "PHOTO", stage: "BEFORE", fileUrl: "https://example.invalid/fixture", publicId: randomUUID() },
    });
    return draft;
  };
  const classify = (draft, body, actor) => api(`/${draft.id}/classification`, "PATCH", body, actor);
  const submit = draft => api(`/${draft.id}/submit`, "POST");
  const transition = (id, data) => edit(tx => tx.serviceCategory.update({ where: { id }, data }));

  await t.test("public hierarchy, input validation, optional child and emergency intake", async () => {
    const { body: { categories } } = await api("/categories");
    assert.deepEqual(categories.find(row => row.id === category.id), {
      id: category.id, name: category.name, description: null,
      subcategories: [{ id: child.id, categoryId: category.id, name: child.name, description: null }],
    });
    assert.equal((await api("/drafts", "POST", { ...input, categoryId: null })).status, 400);
    assert.equal((await api("/drafts", "POST", { ...input, categoryId: randomUUID() })).status, 404);
    assert.equal((await api("/drafts", "POST", { ...input, subcategoryId: "" })).status, 400);
    assert.equal((await api("/drafts", "POST", { ...input, categoryId: replacement.id, subcategoryId: child.id })).status, 400);
    assert.equal((await api("/drafts", "POST", { ...input, serviceArea: "Karachi" })).status, 400);
    const emergency = await create({ isEmergency: true, emergencyType: "FLOODING" });
    assert.equal(emergency.subcategoryId, null);
    assert.equal((await submit(emergency)).body.request.biddingDurationMinutes, 20);
  });

  const open = await create({ subcategoryId: child.id });
  const draft = await create({ subcategoryId: child.id });
  assert.equal((await submit(open)).body.request.biddingDurationMinutes, 2880);
  await edit(tx => tx.serviceSubcategory.update({ where: { id: child.id }, data: { name: "Retired Pipes", status: "DISABLED" } }));
  await t.test("disabled subcategory blocks selection and submission with parent still active", async () => {
    assert.deepEqual((await api("/categories")).body.categories.find(row => row.id === category.id).subcategories, []);
    assert.equal((await api("/drafts", "POST", { ...input, subcategoryId: child.id })).status, 409);
    assert.equal((await submit(draft)).status, 409);
    assert.equal((await classify(await create(), { categoryId: category.id, subcategoryId: child.id })).status, 409);
  });
  await transition(category.id, { name: "Retired Plumbing", status: "DISABLED" });
  await transition(category.id, { status: "ARCHIVED" });

  await t.test("retired services remain readable and replaceable in drafts", async () => {
    assert.deepEqual((await api("/categories")).body.categories.map(row => row.id), [replacement.id]);
    const detail = (await api(`/${draft.id}`)).body.request;
    assert.equal(detail.category.name, category.name);
    assert.equal(detail.subcategory.name, child.name);
    assert.equal(detail.categoryNameSnapshot, category.name);
    assert.equal(detail.subcategoryNameSnapshot, child.name);
    assert.equal((await classify(draft, { categoryId: replacement.id }, otherCustomer)).status, 404);
    assert.equal((await classify(open, { categoryId: replacement.id })).status, 409);
    assert.equal((await submit(draft)).status, 409);
    const change = await classify(draft, { categoryId: replacement.id });
    assert.equal(change.status, 200, JSON.stringify(change.body));
    assert.equal(change.body.draft.categoryNameSnapshot, replacement.name);
    assert.equal(change.body.draft.subcategoryNameSnapshot, null);
    assert.equal((await submit(draft)).status, 200);
    assert.equal((await submit(open)).body.alreadySubmitted, true);
  });

  await t.test("skill selection and assessments keep existing decisions", async () => {
    const retain = await updateMyProfile(approved.id, { skillCategoryIds: [category.id] });
    assert.equal(retain.providerProfile.skills[0].verificationStatus, "APPROVED");
    assert.equal((await updateMyProfile(approved.id, { bio: "Updated" })).providerProfile.bio, "Updated");
    await assert.rejects(updateMyProfile(newProvider.id, { skills: ["Retired Plumbing"], bio: "Must roll back" }), { status: 409 });
    const unchanged = await prisma.providerProfile.findUnique({ where: { userId: newProvider.id }, include: { skills: true } });
    assert.equal(unchanged.bio, null);
    assert.equal(unchanged.skills[0].removedAt, null);
    await assert.rejects(updateMyProfile(removedProvider.id, { skillCategoryIds: [category.id] }), { status: 409 });
    await assert.rejects(prisma.providerSkillAssessment.create({ data: { skillId: approvedSkill.id } }),
      error => error.meta?.driverAdapterError?.cause?.originalCode === "P4302");
    await prisma.$executeRaw`INSERT INTO public."ProviderSkillAssessment" (id, "skillId", "updatedAt")
      VALUES (${randomUUID()}, ${pendingSkill.id}, now()) ON CONFLICT ("skillId") DO UPDATE SET "notes" = 'existing'`;
    assert.equal((await prisma.providerSkillAssessment.findUnique({ where: { id: assessment.id } })).notes, "existing");
  });

  await t.test("OPEN bidding, conversations, booking and history survive retirement", async () => {
    const actor = { userId: pending.id, requestId: open.id };
    const { request } = await getProviderRepairRequest(actor);
    assert.equal(request.category.name, category.name);
    assert.equal(request.subcategory.name, child.name);
    const conversation = await createOrGetConversation({ ...actor, role: "PROVIDER" });
    assert.equal((await createOrGetConversation({ ...actor, role: "PROVIDER" })).id, conversation.id);
    assert.equal((await listMyConversations({ userId: pending.id, role: "PROVIDER" }))[0].request.category.name, category.name);
    const bidInput = { ...actor, input: { price: "1200", note: "I can repair the pipe." } };
    await assert.rejects(submitProviderBid(bidInput), { status: 403 });
    assert.equal((await submitProviderBid({ ...bidInput, userId: approved.id })).status, "PENDING");
    process.env.PROVIDER_BID_VERIFICATION_REQUIRED = "false";
    const bid = await submitProviderBid(bidInput);
    assert.equal((await listProviderBids({ userId: pending.id })).bids[0].request.categoryNameSnapshot, category.name);
    const { job } = await acceptCustomerBid({ userId: customer.id, requestId: open.id, bidId: bid.id });
    const booking = { userId: pending.id, role: "PROVIDER", bookingId: job.id };
    assert.equal((await getBooking(booking)).booking.request.subcategory.name, child.name);
    await startBooking(booking);
    assert.equal((await getBooking(booking)).booking.status, "IN_PROGRESS");
    await prisma.$transaction(async tx => {
      await tx.job.update({ where: { id: job.id }, data: { status: "COMPLETED", completedAt: new Date() } });
      await tx.repairRequest.update({ where: { id: open.id }, data: { status: "COMPLETED" } });
    });
    assert.equal((await api(`/${open.id}?history=completed`)).body.request.category.name, category.name);
    assert.equal((await getBooking(booking)).booking.status, "COMPLETED");
  });

  await t.test("unknown snapshots stay null with current labels as display fallback", async () => {
    const legacy = await prisma.$transaction(async tx => {
      // Simulate a row written before the snapshot trigger existed.
      await tx.$executeRaw`SET LOCAL session_replication_role = replica`;
      return tx.repairRequest.create({ data: { ...input, customerId: customer.id, subcategoryId: child.id } });
    });
    const { body: { request } } = await api(`/${legacy.id}`);
    assert.equal(request.categoryNameSnapshot, null);
    assert.equal(request.subcategoryNameSnapshot, null);
    assert.equal(request.category.name, "Retired Plumbing");
    assert.equal(request.subcategory.name, "Retired Pipes");
    const preserved = await prisma.repairRequest.update({
      where: { id: legacy.id },
      data: { categoryNameSnapshot: "Replacement", subcategoryNameSnapshot: "Replacement" },
    });
    assert.equal(preserved.categoryNameSnapshot, null);
    assert.equal(preserved.subcategoryNameSnapshot, null);
  });

  await t.test("direct request writes preserve published classification and enforce availability", async () => {
    const hasCode = code => error => error.meta?.driverAdapterError?.cause?.originalCode === code;
    await assert.rejects(prisma.$executeRaw`
      UPDATE public."RepairRequest" SET "categoryId" = ${replacement.id}, "subcategoryId" = NULL
      WHERE id = ${open.id}
    `, hasCode("23514"));
    const published = await prisma.repairRequest.findUniqueOrThrow({ where: { id: open.id } });
    assert.equal(published.categoryId, category.id);
    assert.equal(published.subcategoryId, child.id);
    assert.equal(published.categoryNameSnapshot, category.name);
    assert.equal(published.subcategoryNameSnapshot, child.name);
    const data = { ...input, customerId: customer.id, subcategoryId: child.id };
    await assert.rejects(prisma.repairRequest.create({ data: { ...data, status: "OPEN" } }), hasCode("P4302"));
    const expired = await prisma.repairRequest.create({ data: { ...data, status: "EXPIRED" } });
    for (const status of ["OPEN", "DRAFT"]) {
      await assert.rejects(prisma.$executeRaw`
        UPDATE public."RepairRequest" SET status = ${status}::public."RequestStatus" WHERE id = ${expired.id}
      `, hasCode("23514"));
    }
  });

  await t.test("catalog disable wins in-flight submission, selection, skill and assessment races", async () => {
    const raceDraft = await create({ categoryId: replacement.id });
    const alternatives = await prisma.serviceCategory.create({ data: { name: "Fixture alternatives" } });
    const unselected = await create({ categoryId: alternatives.id });
    const replacementChild = await edit(tx => tx.serviceSubcategory.create({
      data: { categoryId: replacement.id, name: "Fixture drains" },
    }));
    const childDraft = await create({ categoryId: replacement.id, subcategoryId: replacementChild.id });
    const editor = new pg.Client({ connectionString: databaseUrl });
    const observer = new pg.Client({ connectionString: databaseUrl });
    await editor.connect();
    await observer.connect();
    try {
      const race = async (operation, disableChild = false) => {
        await editor.query("BEGIN");
        try {
          await editor.query(`SELECT set_config('fixly.catalog_actor', 'race-admin', true),
            set_config('fixly.catalog_reason', 'Concurrent disable', true)`);
          if (disableChild) {
            await editor.query('UPDATE public."ServiceSubcategory" SET status = $1 WHERE id = $2', ["DISABLED", replacementChild.id]);
          } else {
            await editor.query('UPDATE public."ServiceCategory" SET status = $1 WHERE id = $2', ["DISABLED", replacement.id]);
          }
          const pendingResult = Promise.resolve().then(operation).catch(error => error);
          const deadline = Date.now() + 3000;
          let blocked;
          do {
            ({ rows: [{ blocked }] } = await observer.query(
              "SELECT EXISTS (SELECT FROM pg_stat_activity WHERE $1 = ANY(pg_blocking_pids(pid))) AS blocked",
              [editor.processID],
            ));
            if (!blocked) await delay(20);
          } while (!blocked && Date.now() < deadline);
          assert.equal(blocked, true, "marketplace writer should wait on the catalog lock");
          await editor.query("COMMIT");
          return pendingResult;
        } finally {
          await editor.query("ROLLBACK");
        }
      };
      assert.equal((await race(() => submit(childDraft), true)).status, 409);
      assert.equal((await race(() => submit(raceDraft))).status, 409);
      await transition(replacement.id, { status: "ACTIVE" });
      assert.equal((await race(() => api("/drafts", "POST", { ...input, categoryId: replacement.id }))).status, 409);
      await transition(replacement.id, { status: "ACTIVE" });
      assert.equal((await race(() => classify(unselected, { categoryId: replacement.id }))).status, 409);
      await transition(replacement.id, { status: "ACTIVE" });
      assert.equal((await race(() => updateMyProfile(approved.id, { skillCategoryIds: [replacement.id] }))).status, 409);
      await transition(replacement.id, { status: "ACTIVE" });
      const selected = await prisma.providerSkill.findFirstOrThrow({ where: { providerId: newProvider.id } });
      const assessmentError = await race(() => prisma.providerSkillAssessment.create({ data: { skillId: selected.id } }));
      assert.equal(assessmentError.meta?.driverAdapterError?.cause?.originalCode, "P4302");
      assert.equal(await prisma.providerSkillAssessment.count({ where: { skillId: selected.id } }), 0);
      assert.equal((await prisma.repairRequest.findUnique({ where: { id: raceDraft.id } })).status, "DRAFT");
    } finally {
      await Promise.all([editor.end(), observer.end()]);
    }
  });
});
