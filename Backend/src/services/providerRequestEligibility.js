export function isRepairRequestId(id) {
  return typeof id === "string" &&
    /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(id);
}

export async function eligibleCategoryIds(tx, userId) {
  const skills = await tx.providerSkill.findMany({
    where: { providerId: userId, removedAt: null, verificationStatus: { in: ["PENDING", "APPROVED"] },
      provider: { user: { providerModerationState: "ACTIVE" } } },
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

export async function bidProviderBlockReason(tx, { providerId, categoryId, lock = false, tokenVersion }) {
  const relaxedVerification = process.env.PROVIDER_BID_VERIFICATION_REQUIRED === "false";
  if (lock) {
    const [account] = await tx.$queryRaw`
      SELECT id FROM "User" WHERE id = ${providerId} AND role = 'PROVIDER' AND "isVerified"
        AND "providerModerationState" = 'ACTIVE'
        AND (${tokenVersion ?? null}::int IS NULL OR "tokenVersion" = ${tokenVersion ?? null})
      FOR SHARE`;
    if (!account) return "UNAVAILABLE";
    await tx.$queryRaw`SELECT "userId" FROM "ProviderProfile" WHERE "userId" = ${providerId} FOR SHARE`;
    await tx.$queryRaw`SELECT id FROM "ProviderSkill" WHERE "providerId" = ${providerId} AND "categoryId" = ${categoryId} FOR SHARE`;
  }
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
      AND account."providerModerationState" = 'ACTIVE'
      AND (${tokenVersion ?? null}::int IS NULL OR account."tokenVersion" = ${tokenVersion ?? null})
      AND skill."categoryId" = ${categoryId} AND skill."removedAt" IS NULL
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

