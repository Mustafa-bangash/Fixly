import { pathToFileURL } from "node:url";
import { randomUUID } from "node:crypto";

export const SERVICE_CATEGORIES = [
  { name: "Plumbing", description: "Pipes, leaks, taps, drains, and water systems." },
  { name: "Electrician", description: "Wiring, switches, sockets, and electrical repairs." },
  { name: "Carpenter", description: "Doors, cabinets, furniture, and wooden fixtures." },
  { name: "Painter", description: "Interior and exterior painting for your home." },
  { name: "Sofa Cleaning", description: "Cleaning sofas, cushions, and upholstery." },
  { name: "Washroom Cleaning", description: "Cleaning washroom floors, tiles, and fixtures." },
  { name: "Deep House Cleaning", description: "Thorough cleaning of rooms, floors, and household surfaces." },
  { name: "Water Tank Cleaning", description: "Cleaning water tanks and removing settled dirt." },
];

export function categorySeedTarget(databaseUrl, environment) {
  const target = new URL(databaseUrl);
  const database = decodeURIComponent(target.pathname.slice(1));
  if (!["postgres:", "postgresql:"].includes(target.protocol) ||
      !["localhost", "127.0.0.1", "[::1]"].includes(target.hostname) ||
      (target.port && target.port !== "5432") || database !== "fixly_db" ||
      (environment && environment !== "development")) {
    throw new Error("Category seeding is restricted to the confirmed local development database.");
  }
  return { host: target.hostname, port: target.port || "5432", database, environment: environment || "development (NODE_ENV unset)" };
}

// Bootstrap identity comes from the seed key or normalized canonical name.
// Legacy aliases such as Electrical remain separate rows. Seeding can add
// Electrician alongside Electrical unless the data is aligned before seeding.
export async function seedCategories(prisma) {
  return prisma.$transaction(async tx => {
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(52140601)`;
    await tx.$queryRaw`
      SELECT set_config('fixly.catalog_actor', 'system:category-seed', true),
             set_config('fixly.catalog_reason', 'Bootstrap service categories', true)
    `;
    const inserted = [];
    const preserved = [];
    for (const { name, description } of SERVICE_CATEGORIES) {
      const created = await tx.$executeRaw`
        INSERT INTO public."ServiceCategory" ("id", "name", "description", "seedKey")
        VALUES (${randomUUID()}, ${name}, ${description}, public.fixly_catalog_normalize(${name}))
        ON CONFLICT DO NOTHING
      `;
      (created ? inserted : preserved).push(name);
    }
    return { inserted, preserved, count: await tx.serviceCategory.count() };
  });
}

async function main() {
  // Reuse the backend's dotenv configuration, adapter and generated client.
  const { prisma } = await import("../src/config/prisma.js");
  try {
    const target = categorySeedTarget(process.env.DATABASE_URL, process.env.NODE_ENV);
    console.log("Category seed target:", target);
    // Check server identity in a read-only query before any write transaction.
    const [identity] = await prisma.$queryRaw`SELECT current_database() AS database, inet_server_addr()::text AS address, inet_server_port() AS port`;
    if (identity.database !== target.database || identity.port !== 5432 ||
        !["127.0.0.1/32", "127.0.0.1", "::1/128", "::1"].includes(identity.address)) {
      throw new Error("Database server identity does not match the approved local target.");
    }
    console.log("Category seed result:", await seedCategories(prisma));
  } finally {
    await prisma.$disconnect();
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().catch(() => {
    // Raw database errors can contain connection details or credentials.
    console.error("Category seed stopped. Verify the local target, database availability, and applied migrations. No raw connection details were logged.");
    process.exitCode = 1;
  });
}
