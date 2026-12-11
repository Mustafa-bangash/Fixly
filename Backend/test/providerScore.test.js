import assert from "node:assert/strict";
import test from "node:test";
import { calculateProviderScore, customerScoreView, providerScoreAggregates } from "../src/services/providerScoreService.js";

const rows = (outcome, count) => [{ serviceOutcome: outcome, _count: { _all: count } }];
test("score normalizes stars, credits outcomes and applies global fallback weights", () => {
  for (const [outcome, expected] of [["RESOLVED", 100], ["PARTIALLY_RESOLVED", 81.25], ["UNRESOLVED", 62.5]]) {
    const result = calculateProviderScore({ average: 5, count: 3 }, rows(outcome, 5), 5);
    assert.equal(result.score, expected);
    assert.equal(result.metrics.completionRate, null);
    assert.deepEqual(result.weights, { ratings: 0.625, outcomes: 0.375, completionRate: 0 });
  }
  assert.equal(calculateProviderScore({ average: 1, count: 3 }, rows("UNRESOLVED", 5)).score, 12.5);
  assert.equal(calculateProviderScore({ average: 4, count: 3 }, [
    ...rows("RESOLVED", 2), ...rows("PARTIALLY_RESOLVED", 2), ...rows("UNRESOLVED", 1),
  ]).score, 72.5);
});
test("both thresholds must hold; customer projection omits private breakdown", () => {
  for (const [jobs, ratings] of [[0, 0], [4, 3], [5, 2]]) {
    const result = calculateProviderScore({ average: ratings ? 5 : null, count: ratings }, rows("RESOLVED", jobs));
    assert.equal(result.score, null);
    assert.equal(result.label, "New Provider");
    assert.equal(result.eligibility.eligible, false);
  }
  assert.deepEqual(Object.keys(customerScoreView(calculateProviderScore())),
    ["status", "label", "score", "rating", "completedJobCount"]);
});
test("batch deduplicates IDs, returns empty defaults and uses constant grouped queries", async () => {
  let calls = 0;
  const groupBy = async options => {
    calls++;
    assert.deepEqual(options.where.providerId.in, ["a", "b"]);
    return [];
  };
  const client = { rating: { groupBy }, job: { groupBy } };
  assert.equal((await providerScoreAggregates(client, [])).size, 0);
  assert.equal(calls, 0);
  const result = await providerScoreAggregates(client, ["a", "a", "b"]);
  assert.equal(calls, 3);
  assert.equal(result.size, 2);
  assert.equal(result.get("b").score, null);
});
