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

async function eligibleCategoryIds(tx, userId) {
  const skills = await tx.providerSkill.findMany({
    where: { providerId: userId, verificationStatus: { in: ["PENDING", "APPROVED"] } },
    select: { categoryId: true },
  });
  return skills.map(skill => skill.categoryId);
}

// Shared by feed and details so direct-ID access cannot bypass discovery rules.
function providerRequestEligibility(categoryIds, cutoff = new Date()) {
  return {
    categoryId: { in: categoryIds },
    status: "OPEN",
    job: { is: null },
    OR: [{ biddingDeadline: null }, { biddingDeadline: { gt: cutoff } }],
  };
}

export async function listProviderRepairRequests({ userId, query = {} }) {
  if (!userId) throw new AppError("Authentication required", 401);
  if (Object.keys(query).some(key => !["page", "limit"].includes(key))) {
    throw new AppError("Unsupported request query parameter", 400);
  }
  const page = positiveInteger(query.page, 1, 1000000, "page");
  const limit = positiveInteger(query.limit, 20, 100, "limit");

  return prisma.$transaction(async tx => {
    const categoryIds = await eligibleCategoryIds(tx, userId);
    if (!categoryIds.length) {
      return { requests: [], pagination: { page, limit, total: 0, totalPages: 0 } };
    }

    // One cutoff for count and page; reading never changes persisted statuses.
    const where = providerRequestEligibility(categoryIds);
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

export async function getProviderRepairRequest({ userId, requestId, query = {} }) {
  if (!userId) throw new AppError("Authentication required", 401);
  if (typeof requestId !== "string" ||
      !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(requestId)) {
    throw new AppError("Invalid repair request ID", 400);
  }
  if (Object.keys(query).length) {
    throw new AppError("Unsupported request query parameter", 400);
  }
  return prisma.$transaction(async tx => {
    const categoryIds = await eligibleCategoryIds(tx, userId);
    if (!categoryIds.length) throw new AppError("Repair request not found", 404);
    const request = await tx.repairRequest.findFirst({
      where: { id: requestId, ...providerRequestEligibility(categoryIds) },
      select: {
        ...providerRequestSelect,
        media: {
          where: { cleanupStatus: "NOT_REQUIRED" },
          orderBy: [{ createdAt: "asc" }, { id: "asc" }],
          select: { id: true, mediaType: true, fileUrl: true, stage: true, createdAt: true },
        },
      },
    });
    if (!request) throw new AppError("Repair request not found", 404);
    return { request };
  }, { isolationLevel: "RepeatableRead" });
}
