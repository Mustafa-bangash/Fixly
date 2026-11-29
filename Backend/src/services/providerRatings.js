export const noProviderRating = { average: null, count: 0 };

export const publishedReviewFilter = {
  publishedAt: { not: null },
  job: {
    status: "COMPLETED", completedAt: { not: null }, request: { status: "COMPLETED" },
    acceptedBid: { status: "ACCEPTED" },
  },
};

export async function providerRatingAggregates(client, ids) {
  const providerIds = [...new Set(ids)];
  if (!providerIds.length) return new Map();
  const aggregates = await client.rating.groupBy({
    by: ["providerId"], where: { ...publishedReviewFilter, providerId: { in: providerIds } },
    _avg: { stars: true }, _count: { _all: true },
  });
  return new Map(aggregates.map(row => [row.providerId, { average: row._avg.stars, count: row._count._all }]));
}
