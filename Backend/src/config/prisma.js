import "dotenv/config";
import { PrismaPg } from "@prisma/adapter-pg";
import { PrismaClient } from "../generated/prisma/client.ts";

const adapter = new PrismaPg({
  connectionString: process.env.DATABASE_URL,
  // Prisma timestamp parameters and legacy timestamp-without-zone columns use UTC.
  options: "-c timezone=UTC",
});

export const prisma = new PrismaClient({ adapter });
