import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import test from "node:test";
import { PrismaPg } from "@prisma/adapter-pg";
import { seedCategories } from "../prisma/seedCategories.js";

const databaseUrl = process.env.FIXLY_CATEGORY_TEST_DATABASE_URL;

test("service catalog on disposable PostgreSQL", {
  skip: !databaseUrl && "Requires a fresh migrated fixly_category_test database",
}, async t => {
  const target = new URL(databaseUrl);
  assert.match(target.pathname, /^\/fixly_category_test(?:_[a-z0-9]+)?$/);
  assert.ok(["localhost", "127.0.0.1", "[::1]"].includes(target.hostname));
  const { PrismaClient } = await import("../src/generated/prisma/client.ts");
  const prisma = new PrismaClient({ adapter: new PrismaPg({ connectionString: databaseUrl }) });
  t.after(() => prisma.$disconnect());

  const edit = callback => prisma.$transaction(async tx => {
    await tx.$queryRaw`SELECT set_config('fixly.catalog_actor', 'fixture-admin', true),
                            set_config('fixly.catalog_reason', 'Catalog test', true)`;
    return callback(tx);
  });

  const custom = await prisma.serviceCategory.create({ data: { name: "Custom fixtures" } });
  assert.match((await prisma.serviceCatalogAudit.findFirstOrThrow({ where: { entityId: custom.id } })).actor, /^database:/);
  const legacy = await prisma.serviceCategory.create({
    data: { name: "Electrical", description: "Legacy description" },
  });
  const seed = await seedCategories(prisma);
  assert.equal(seed.count, 10);
  assert.equal(seed.inserted.length, 8);
  const seeded = await prisma.serviceCategory.findMany({
    where: { seedKey: { not: null } }, select: { name: true, description: true },
  });
  assert.deepEqual(Object.fromEntries(seeded.map(({ name, description }) => [name, description])), {
    Plumbing: "Pipes, leaks, taps, drains, and water systems.",
    Electrician: "Wiring, switches, sockets, and electrical repairs.",
    Carpenter: "Doors, cabinets, furniture, and wooden fixtures.",
    Painter: "Interior and exterior painting for your home.",
    "Sofa Cleaning": "Cleaning sofas, cushions, and upholstery.",
    "Washroom Cleaning": "Cleaning washroom floors, tiles, and fixtures.",
    "Deep House Cleaning": "Thorough cleaning of rooms, floors, and household surfaces.",
    "Water Tank Cleaning": "Cleaning water tanks and removing settled dirt.",
  });
  assert.deepEqual(await prisma.serviceCategory.findUnique({ where: { id: legacy.id } }), legacy);
  const parent = await prisma.serviceCategory.findUniqueOrThrow({ where: { seedKey: "plumbing" } });
  const child = await edit(tx => tx.serviceSubcategory.create({
    data: { categoryId: parent.id, name: "Pipe fittings" },
  }));
  await edit(tx => tx.serviceSubcategory.create({ data: { categoryId: custom.id, name: child.name } }));
  await assert.rejects(edit(tx => tx.serviceSubcategory.create({
    data: { categoryId: parent.id, name: "  PIPE   FITTINGS " },
  })), { code: "P2002" });
  await assert.rejects(edit(tx => tx.serviceCategory.create({
    data: { name: "  CUSTOM    FIXTURES " },
  })), { code: "P2002" });
  await assert.rejects(edit(tx => tx.serviceCategory.create({ data: { name: "   " } })));
  await assert.rejects(edit(tx => tx.serviceSubcategory.create({
    data: { categoryId: randomUUID(), name: "Orphan" },
  })), { code: "P2003" });

  await t.test("Unicode names reserve their folded form across normalization and whitespace variants", async () => {
    await prisma.serviceCategory.create({ data: { name: "\u00c9lectricit\u00e9 Stra\u00dfe" } });
    await assert.rejects(prisma.serviceCategory.create({
      data: { name: "\u0085E\u0301LECTRICITE\u0301\u2003STRASSE\u202f" },
    }), { code: "P2002" });
    await edit(tx => tx.serviceSubcategory.create({ data: { categoryId: parent.id, name: "\u212aits" } }));
    await assert.rejects(edit(tx => tx.serviceSubcategory.create({
      data: { categoryId: parent.id, name: "KITS" },
    })), { code: "P2002" });
    await assert.rejects(prisma.serviceCategory.create({ data: { name: "\u0085\u2003" } }));
  });

  const customer = await prisma.user.create({
    data: { role: "CUSTOMER", fullName: "Fixture", email: "catalog@example.invalid", phone: randomUUID(), passwordHash: "fixture" },
  });
  const requestData = { customerId: customer.id, description: "Fix a pipe" };
  await assert.rejects(prisma.repairRequest.create({
    data: { ...requestData, categoryId: custom.id, subcategoryId: child.id },
  }), { code: "P2003" });
  const request = await prisma.repairRequest.create({
    data: { ...requestData, categoryId: parent.id, subcategoryId: child.id },
  });
  const categoryOnly = await prisma.repairRequest.create({ data: { ...requestData, categoryId: custom.id } });
  assert.equal(categoryOnly.subcategoryNameSnapshot, null);
  assert.equal(categoryOnly.categoryNameSnapshot, custom.name);

  const update = data => edit(tx => tx.serviceCategory.update({ where: { id: parent.id }, data }));
  const available = async () => {
    const [row] = await prisma.$queryRaw`SELECT "isAvailable" FROM public."ServiceSubcategoryAvailability" WHERE id = ${child.id}`;
    return row.isAvailable;
  };
  assert.equal(await available(), true);
  await assert.rejects(update({ status: "ARCHIVED" }));
  await assert.rejects(prisma.serviceCategory.update({ where: { id: parent.id }, data: { name: "Unaudited" } }));
  await assert.rejects(edit(tx => tx.serviceSubcategory.update({
    where: { id: child.id }, data: { categoryId: custom.id },
  })));

  const disabled = await update({ name: "Pipe services", status: "DISABLED" });
  assert.equal(disabled.revision, parent.revision + 1);
  assert.equal(await available(), false);
  assert.equal((await prisma.serviceSubcategory.findUniqueOrThrow({ where: { id: child.id } })).status, "ACTIVE");
  const stale = await edit(tx => tx.serviceCategory.updateMany({
    where: { id: parent.id, revision: parent.revision }, data: { name: "Stale edit" },
  }));
  assert.equal(stale.count, 0);
  await update({ status: "ACTIVE" });
  assert.equal(await available(), true);
  await edit(tx => tx.serviceSubcategory.update({ where: { id: child.id }, data: { name: "Pipe parts" } }));
  const renamedRequest = await prisma.repairRequest.update({
    where: { id: request.id }, data: { categoryNameSnapshot: "Overwrite", subcategoryNameSnapshot: "Overwrite" },
  });
  assert.equal(renamedRequest.categoryNameSnapshot, parent.name);
  assert.equal(renamedRequest.subcategoryNameSnapshot, child.name);

  const events = () => prisma.serviceCatalogAudit.findMany({ where: { entityId: parent.id }, orderBy: { id: "asc" } });
  const beforeRollback = await events();
  await assert.rejects(edit(async tx => {
    await tx.serviceCategory.update({ where: { id: parent.id }, data: { name: "Rolled back" } });
    throw new Error("Rollback fixture");
  }), /Rollback fixture/);
  assert.deepEqual(await events(), beforeRollback);

  await update({ status: "DISABLED" });
  await update({ status: "ARCHIVED" });
  assert.equal(await available(), false);
  await assert.rejects(update({ status: "DISABLED" }));
  await t.test("alternate writes cannot edit archived rows or release their names", async () => {
    await assert.rejects(edit(tx => tx.$executeRaw`
      UPDATE public."ServiceCategory" SET name = 'Released', "revision" = "revision" + 1 WHERE id = ${parent.id}
    `), error => error.meta?.driverAdapterError?.cause?.originalCode === "23514");
    await assert.rejects(prisma.serviceCategory.create({ data: { name: "  PIPE SERVICES" } }), { code: "P2002" });
    for (const status of ["DISABLED", "ARCHIVED"]) {
      await edit(tx => tx.serviceSubcategory.update({ where: { id: child.id }, data: { status } }));
    }
    await assert.rejects(edit(tx => tx.$executeRaw`
      UPDATE public."ServiceSubcategory" SET description = 'Changed' WHERE id = ${child.id}
    `), error => error.meta?.driverAdapterError?.cause?.originalCode === "23514");
    await assert.rejects(edit(tx => tx.serviceSubcategory.create({
      data: { categoryId: parent.id, name: "PIPE PARTS" },
    })), { code: "P2002" });
  });
  await assert.rejects(prisma.serviceCategory.delete({ where: { id: custom.id } }));
  await assert.rejects(prisma.serviceSubcategory.delete({ where: { id: child.id } }));

  const history = await events();
  assert.deepEqual(history.map(({ action }) => action), ["CREATE", "DISABLED", "ACTIVE", "DISABLED", "ARCHIVED"]);
  assert.equal(history[0].before, null);
  assert.equal(history[1].before.name, parent.name);
  assert.equal(history[1].after.name, "Pipe services");
  assert.equal(history[1].actor, "fixture-admin");
  assert.equal(history[1].reason, "Catalog test");
  assert.ok(history[1].createdAt instanceof Date);
  await assert.rejects(prisma.serviceCatalogAudit.delete({ where: { id: history[0].id } }));
  await assert.rejects(prisma.$executeRaw`TRUNCATE public."ServiceCatalogAudit"`);

  const beforeSeed = await prisma.serviceCategory.findMany({ orderBy: { id: "asc" } });
  assert.equal((await seedCategories(prisma)).inserted.length, 0);
  assert.deepEqual(await prisma.serviceCategory.findMany({ orderBy: { id: "asc" } }), beforeSeed);
  assert.deepEqual(await events(), history);
});
