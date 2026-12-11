import { noProviderRating, providerRatingAggregates, publishedReviewFilter } from "./providerRatings.js";

// No reliable provider-attributable closure ledger exists. Use this formula globally.
export const scoreWeights = Object.freeze({ ratings: 0.625, outcomes: 0.375, completionRate: 0 });
export const outcomeCredits = Object.freeze({ RESOLVED: 100, PARTIALLY_RESOLVED: 50, UNRESOLVED: 0 });
const round = value => Math.round(value * 100) / 100;

export function calculateProviderScore(rating = noProviderRating, outcomes = [], completedJobCount = 0) {
  const outcomeJobCount = outcomes.reduce((sum, row) => sum + row._count._all, 0);
  const outcomePercent = outcomeJobCount ? outcomes.reduce((sum, row) =>
    sum + outcomeCredits[row.serviceOutcome] * row._count._all, 0) / outcomeJobCount : null;
  const ratingPercent = rating.count ? rating.average / 5 * 100 : null;
  const eligible = outcomeJobCount >= 5 && rating.count >= 3;
  return {
    status: eligible ? "SCORED" : "NEW_PROVIDER",
    label: eligible ? "Provider Score" : "New Provider",
    score: eligible ? round(ratingPercent * scoreWeights.ratings + outcomePercent * scoreWeights.outcomes) : null,
    rating, completedJobCount,
    metrics: { ratingPercent, outcomePercent, completionRate: null, outcomeJobCount },
    weights: scoreWeights,
    eligibility: { eligible, completedJobsWithOutcomes: { current: outcomeJobCount, required: 5 },
      validRatings: { current: rating.count, required: 3 } },
  };
}

// Three grouped queries regardless of provider count; never load individual jobs/reviews.
// Pass a RepeatableRead transaction client when a consistent snapshot is required.
export async function providerScoreAggregates(client, ids) {
  const providerIds = [...new Set(ids)];
  if (!providerIds.length) return new Map();
  const where = { ...publishedReviewFilter.job, providerId: { in: providerIds } };
  const [ratings, completed, outcomes] = await Promise.all([
    providerRatingAggregates(client, providerIds),
    client.job.groupBy({ by: ["providerId"], where, _count: { _all: true } }),
    client.job.groupBy({ by: ["providerId", "serviceOutcome"],
      where: { ...where, serviceOutcome: { not: null }, outcomeReportedAt: { not: null } },
      _count: { _all: true } }),
  ]);
  const counts = new Map(completed.map(row => [row.providerId, row._count._all]));
  const grouped = new Map();
  for (const row of outcomes) {
    if (!grouped.has(row.providerId)) grouped.set(row.providerId, []);
    grouped.get(row.providerId).push(row);
  }
  return new Map(providerIds.map(id => [id,
    calculateProviderScore(ratings.get(id), grouped.get(id), counts.get(id))]));
}

export function customerScoreView(result) {
  const { status, label, score, rating, completedJobCount } = result;
  return { status, label, score, rating, completedJobCount };
}
