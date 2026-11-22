export function isRepairRequestId(id) {
  return typeof id === "string" &&
    /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(id);
}

export async function eligibleCategoryIds(tx, userId) {
  const skills = await tx.providerSkill.findMany({
    where: { providerId: userId, verificationStatus: { in: ["PENDING", "APPROVED"] } },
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

export async function lockEligibleBidProvider(tx, { providerId, categoryId }) {
  const relaxedVerification = process.env.PROVIDER_BID_VERIFICATION_REQUIRED === "false";
  // Hold shared locks on eligibility records through commit so revocation
  // either takes effect before this check or waits until the bid is recorded.
  const [eligible] = await tx.$queryRaw`
    SELECT profile."userId" FROM "User" AS account
    JOIN "ProviderProfile" AS profile ON profile."userId" = account.id
    JOIN "ProviderSkill" AS skill ON skill."providerId" = profile."userId"
    WHERE account.id = ${providerId} AND account.role = 'PROVIDER' AND account."isVerified"
      AND skill."categoryId" = ${categoryId}
      AND (profile."isVerified" OR ${relaxedVerification})
      AND (skill."verificationStatus" = 'APPROVED'
        OR (${relaxedVerification} AND skill."verificationStatus" = 'PENDING'))
    FOR SHARE OF account, profile, skill
  `;
  return Boolean(eligible);
}
