import { prisma } from "../config/prisma.js";
import { AppError } from "../utils/apperror.js";

// Discovery is visible before hiring: never select exact location or customer data.
const providerRequestSelect = {
  id: true,
  categoryId: true,
  description: true,
  isComplexJob: true,
  isEmergency: true,
  emergencyType: true,
  status: true,
  serviceArea: true,
  createdAt: true,
  submittedAt: true,
  biddingDurationMinutes: true,
  biddingDeadline: true,
  category: { select: { id: true, name: true, description: true } },
};

function positiveInteger(value, fallback, maximum, name) {
  if (value === undefined) return fallback;
  if (typeof value !== "string" || !/^[1-9]\d*$/.test(value)) {
    throw new AppError(`${name} must be a positive integer`, 400);
  }
  const number = Number(value);
  if (!Number.isSafeInteger(number) || number > maximum) {
    throw new AppError(`${name} must not exceed ${maximum}`, 400);
  }
  return number;
}

export async function listProviderRepairRequests({ userId, query = {} }) {
  if (!userId) throw new AppError("Authentication required", 401);
  if (Object.keys(query).some(key => !["page", "limit"].includes(key))) {
    throw new AppError("Unsupported request query parameter", 400);
  }
  const page = positiveInteger(query.page, 1, 1000000, "page");
  const limit = positiveInteger(query.limit, 20, 100, "limit");

  return prisma.$transaction(async tx => {
    const skills = await tx.providerSkill.findMany({
      where: { providerId: userId, verificationStatus: { in: ["PENDING", "APPROVED"] } },
      select: { categoryId: true },
    });
    if (!skills.length) {
      return { requests: [], pagination: { page, limit, total: 0, totalPages: 0 } };
    }

    // One cutoff for count and page; reading never changes persisted statuses.
    const now = new Date();
    const where = {
      categoryId: { in: skills.map(skill => skill.categoryId) },
      status: "OPEN",
      job: { is: null },
      OR: [{ biddingDeadline: null }, { biddingDeadline: { gt: now } }],
    };
    const total = await tx.repairRequest.count({ where });
    const requests = await tx.repairRequest.findMany({
      where,
      orderBy: [{ createdAt: "desc" }, { id: "desc" }],
      skip: (page - 1) * limit,
      take: limit,
      select: providerRequestSelect,
    });
    return { requests, pagination: { page, limit, total, totalPages: Math.ceil(total / limit) } };
  }, { isolationLevel: "RepeatableRead" });
}
