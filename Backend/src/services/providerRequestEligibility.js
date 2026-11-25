import { Prisma } from "../generated/prisma/client.ts";

export function isRepairRequestId(id) {
  return typeof id === "string" &&
    /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(id);
}

export async function eligibleCategoryIds(tx, userId) {
  const skills = await tx.providerSkill.findMany({
    where: { providerId: userId, removedAt: null, verificationStatus: { in: ["PENDING", "APPROVED"] } },
    select: { categoryId: true },
  });
  return skills.map(skill => skill.categoryId);
}

// Keep discovery reads and pre-bid conversation creation on the same rules.
export function providerRequestEligibility(categoryIds, cutoff = new Date()) {
  return {
    categoryId: { in: categoryIds },
    status: "OPEN",
    job: { is: null },
    OR: [{ biddingDeadline: null }, { biddingDeadline: { gt: cutoff } }],
  };
}

export async function bidProviderBlockReason(tx, { providerId, categoryId, lock = false }) {
  const relaxedVerification = process.env.PROVIDER_BID_VERIFICATION_REQUIRED === "false";
  // On submission, hold shared locks through commit so revocation either
  // takes effect before this check or waits until the bid is recorded.
  const [provider] = await tx.$queryRaw`
    SELECT CASE
      WHEN skill."verificationStatus" NOT IN ('APPROVED', 'PENDING') THEN 'SKILL_NOT_AVAILABLE'
      WHEN NOT profile."isVerified" AND NOT ${relaxedVerification} THEN 'PROFILE_VERIFICATION_PENDING'
      WHEN skill."verificationStatus" = 'PENDING' AND NOT ${relaxedVerification} THEN 'SKILL_APPROVAL_PENDING'
      ELSE NULL
    END AS reason
    FROM "User" AS account
    JOIN "ProviderProfile" AS profile ON profile."userId" = account.id
    JOIN "ProviderSkill" AS skill ON skill."providerId" = profile."userId"
    WHERE account.id = ${providerId} AND account.role = 'PROVIDER' AND account."isVerified"
      AND skill."categoryId" = ${categoryId} AND skill."removedAt" IS NULL
    ${lock ? Prisma.sql`FOR SHARE OF account, profile, skill` : Prisma.empty}
  `;
  return provider ? provider.reason : "UNAVAILABLE";
}

export async function lockEligibleBidProvider(tx, provider) {
  return (await bidProviderBlockReason(tx, { ...provider, lock: true })) === null;
}

export function bidLifecycleBlockReason({ status, biddingDeadline, assigned }) {
  if (assigned) return "JOB_ALREADY_ASSIGNED";
  if (status !== "OPEN" || biddingDeadline === null) return "BIDDING_CLOSED";
  return null;
}

