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
