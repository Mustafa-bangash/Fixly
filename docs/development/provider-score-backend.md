# Provider Score Backend — Increment 1

## Implementation and formula

`Backend/src/services/providerScoreService.js` computes lifetime scores on read. No score is persisted. Existing `ProviderProfile.reliabilityScore`, `completedJobsCount` and `cancelledJobsCount` fields are not used or updated. No schema changes or migrations were needed.

The schema and booking/completion services have no reliable provider-attributable closure ledger: `JobStatus` has no cancelled closure state, request cancellation does not establish provider fault, and disputes/complaints do not supply a verified fault denominator. Therefore **every provider uses the approved fallback**, with ratings weighted 62.5% and outcomes 37.5%. Completion rate is unavailable (`null`), with weight zero. The full 50/30/20 formula must only be introduced when reliable closure attribution is available consistently; it is not implemented as a per-provider switch.

```
ratingPercent = lifetime published average stars / 5 * 100
outcomePercent = (100 * resolved + 50 * partiallyResolved) / recordedOutcomeJobs
score = roundToTwoDecimals(ratingPercent * 0.625 + outcomePercent * 0.375)
```

Unresolved outcomes receive zero credit but remain in the outcome denominator. Intermediate values are not rounded.

## Eligibility and exclusions

A numerical score requires both five customer-confirmed completed original jobs with recorded outcomes and three valid published customer ratings. Otherwise `status` is `NEW_PROVIDER`, `label` is `New Provider` and `score` is `null`. Eligible responses use `SCORED` and `Provider Score`.

The shared `publishedReviewFilter` and `providerRatingAggregates` preserve existing rating eligibility: published reviews of completed bookings with a completion timestamp, completed requests and accepted bids. Existing review publication constraints enforce valid stars and matching participants. Ratings on historical completed jobs remain valid under the existing review rules.

Completed job count uses those same booking conditions, without requiring a rating or outcome. Outcome eligibility additionally requires `serviceOutcome` and `outcomeReportedAt`. The existing customer confirmation transition in `serviceCompletionService.js` sets both booking and request to completed; provider reporting alone does not. Historical jobs without recorded outcomes do not contribute to outcome eligibility or averages. Existing database constraints prevent an outcome without its report timestamp.

Warranty revisits live in `WarrantyRepairJourney`, which is never queried by scoring. Original warrantied jobs still count normally. Ongoing jobs, disputed jobs and unconfirmed reports do not contribute outcomes. Cancellation, complaint, dispute and platform-fault records never create a fault penalty or inferred completion metric. A complaint alone does not invalidate an otherwise valid rating or confirmed outcome.

## Read APIs and security

| API | Authorized caller | Response |
| --- | --- | --- |
| `GET /api/providers/:providerId/score` | Authenticated customer | `status`, `label`, `score`, `rating: {average, count}`, `completedJobCount` |
| `GET /api/provider/score` | Authenticated provider, own identity only | Customer fields plus `metrics`, `weights`, `eligibility` |

Provider metrics include normalized rating percentage, outcome percentage, outcome job count and unavailable completion rate. Eligibility contains `eligible`, `completedJobsWithOutcomes: {current, required: 5}` and `validRatings: {current, required: 3}`. Weights are fractions, not percentages.

Both APIs reuse session verification and role middleware, including verification, token version and moderation checks. All query parameters are rejected (400), invalid IDs return 400, missing profiles return 404 and unexpected errors return a generic 500 without database details. Providers cannot select another provider's identity. Responses use `Cache-Control: private, no-store`. Customers can read any existing provider profile, consistent with the provider reviews API; private job, complaint and customer details are never returned.

## Aggregation and updates

`providerScoreAggregates(client, providerIds)` accepts a Prisma client or transaction, deduplicates provider IDs and returns a map including empty defaults. It executes exactly three grouped aggregate queries for any nonempty batch: ratings, completed jobs and outcome counts. It loads no individual jobs/reviews and issues no per-provider queries. Empty input issues no queries. API reads also check profile existence and use a Repeatable Read transaction for a consistent snapshot. Other consumers should pass a transaction client when snapshot consistency is required.

New completions and rating changes appear on the next read. There is no cache, score table, background recalculation or write hook. Database work scales with the relevant lifetime records; existing provider indexes are reused. The internal batch service accepts trusted IDs, while public APIs expose single-provider reads only.

## Validation performed

Branch verified by reading `.git/HEAD`: `feature/provider-score-backend`. No Git commands executed.

Targeted run: three unit tests and one real PostgreSQL/HTTP integration test passed, no skips. They cover normalization, all three outcome credits, weighted averaging, thresholds, null scores, customer projection, empty batches, deduplication, exactly three aggregate calls, historical jobs, unconfirmed reports, disputed jobs, completed warranty revisit exclusion, unpublished ratings, cancelled requests, unverified complaints, API authentication/roles/own-provider access, missing providers, malformed IDs, rejected query parameters, cache headers and live rating/completion updates.

The PostgreSQL run used a newly initialized PostgreSQL 18 cluster at `/tmp/fixly-score-pg`, port 55439, database `fixly_score_test`. All 49 existing migrations were applied only there. Test fixtures use existing constraints; no constraints were disabled. The development database was not accessed or modified. The test server was stopped after validation; disposable fixtures remain in that cluster for inspection.

Run from `Backend` against a separately prepared, migrated disposable database:

```sh
FIXLY_SCORE_TEST_DATABASE_URL=postgresql://USER@HOST:PORT/fixly_score_test node --import tsx --test test/providerScore.test.js test/providerScoreDatabase.test.js
DATABASE_URL=postgresql://USER@HOST:PORT/fixly_score_test ./node_modules/.bin/prisma validate --config prisma7.config.ts
```

The database test requires an explicit test URL and validates its database name before loading the application's Prisma client. It adds isolated UUID fixtures and retains them; it never resets or cleans an existing database. Use only disposable databases.

Prisma validation passed. JavaScript syntax checks passed. Backend has no lint script/config; targeted ESLint checks used the installed frontend ESLint binary with a temporary backend-only configuration for unused variables, undefined names, unreachable code, constant conditions and constructor correctness. All changed JavaScript files passed. No frontend code was changed.

## Manual checks and limitations

Using customer and provider bearer tokens, call the two GET endpoints above. Confirm a new provider has no number, customers receive no metrics/weights/eligibility, and the provider sees progress toward five outcome jobs and three ratings. Complete an original booking through the existing customer confirmation workflow and publish a valid review; the next GET should reflect the change. A provider-submitted outcome or completed warranty revisit alone must not advance original-job eligibility. Verify wrong roles return 403 and unauthenticated requests return 401. These checks were exercised through HTTP integration fixtures; no manual changes were made to development data.

Scores rely on the existing application's completion and review invariants. There is no separate historical customer-confirmation audit field, so scoring uses the established completed booking state and requires recorded outcomes for outcome credit. No frontend, bid ranking, Admin APIs, verified-fault ledger or completion-rate attribution is included in this increment.
