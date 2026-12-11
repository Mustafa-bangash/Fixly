# Customer Provider Score Display and Bid Ranking — Increment 2

## Changes

Verified `.git/HEAD` points to `feature/customer-provider-score-ranking`. No Git commands were executed.

Customer bid cards and their existing offer/provider detail view now display **Provider Score: N/100**, or **New Provider** when the backend reports an ineligible provider. Customer rating averages, review counts and completed job counts remain visible. Missing or invalid score data displays **Provider Score unavailable**, rather than inventing a score or classifying a failed read as a new provider.

The provider identity shown in customer booking details now loads the same score, rating and completed-job summary through `ProviderScoreProfile`. The existing customer reviews control remains available. No separate public profile route, provider dashboard or leaderboard was introduced.

The offers view has a labelled, keyboard-accessible native sort control with responsive layout and four choices. It explicitly reminds customers that they choose their provider. Scores and new-provider states use readable text and do not depend on color. Selection, confirmation dialogs, acceptance requests, matching and bid visibility/eligibility rules are unchanged.

## API integration

The existing customer-owned endpoint `GET /api/repair-requests/:requestId/offers` now enriches each provider with `performance`, using Increment 1's `providerScoreAggregates` and `customerScoreView` inside the existing Repeatable Read transaction. The DTO has the same public fields as `GET /api/providers/:providerId/score`:

```json
{
  "status": "SCORED",
  "label": "Provider Score",
  "score": 87.5,
  "rating": { "average": 4, "count": 3 },
  "completedJobCount": 7
}
```

The existing offer-level `provider.rating` and `provider.completedJobsCount` fields are supplied from those same lifetime aggregates. The legacy stored completed-job counter is no longer used in this response, ensuring agreement with the score API. No scoring rules changed: the global 62.5% ratings / 37.5% outcomes fallback and five-outcome-job / three-rating thresholds remain as documented in [Increment 1](provider-score-backend.md).

For each nonempty offer page, scoring executes three grouped queries regardless of the number of providers. Duplicate provider IDs are deduplicated by the scoring service. Empty pages require no scoring queries. No single-provider HTTP requests are made for bid cards or their profile details. Existing offer pagination and newest-first API ordering are preserved.

The booking provider summary makes one authenticated GET to `/api/providers/:providerId/score` using the shared Axios client and cookie credentials. It aborts on unmount/provider change, ignores late responses and hides stale data immediately. Loading uses a status message; failures use an alert and retry button. A 401 asks the customer to sign in again. Invalid payloads show a safe unavailable error. Backend failures during offer loading use the existing all-or-error offers state and retry control; partially loaded comparisons are never displayed.

## Sorting rules

| Choice | Primary comparison | Missing data | Tie-breaking |
| --- | --- | --- | --- |
| Newest first (default) | Preserve existing complete API order | Existing behavior | Existing created date descending, bid ID descending |
| Highest Provider Score | Numerical backend score descending | New/unavailable providers follow all scored providers | Created date descending, then bid ID descending |
| Lowest price | Exact decimal price ascending | Existing offer validation rejects missing prices | Created date descending, then bid ID descending |
| Highest customer rating | Average customer stars descending | Unrated providers follow rated providers | Created date descending, then bid ID descending |

`loadAllMyRepairRequestOffers` fetches and validates **every page** (100 offers per request) before any comparison appears. The selected sort is then applied to the whole loaded collection, including offers beyond the first page. There are no changes to API status filters or acceptance eligibility; historical offers remain readable under existing rules. Sorting never selects a provider, changes an offer or performs a write. Changing the sort makes no additional requests. An explicitly scored zero remains a scored number; a null score is never converted to zero. Price comparisons preserve decimal precision beyond JavaScript floating-point limits. Sorting returns a copy and does not mutate loaded offers.

## Security and schema

The offers route retains authenticated customer-role and request-ownership checks. Foreign and nonexistent requests remain indistinguishable 404 responses, before score aggregation. Customer summaries contain no metric breakdown, weights, eligibility progress, complaints or private provider/customer fields. The booking summary reuses Increment 1's authorized customer read API. Existing private/no-store response behavior remains in place.

No database schema, migrations, stored scores, scoring formula, matching rules, bid eligibility, acceptance workflow, provider performance dashboard or Admin behavior changed. Development data was not modified.

## Tests and checks

All targeted runs passed with no skips:

- **110 frontend tests** across `customerRequests.test.js`, `providerReviews.test.js` and `bookings.test.js`: existing selection/confirmation behavior, all-page loading and partial-page failures, optional sorting across 101 offers, deterministic ties, null versus zero scores, exact decimal prices, unchanged input/default ordering, score display in profiles, cookie API use, retry, malformed responses and delayed-response suppression.
- **41 backend tests** across `customerOffers.test.js`, `providerScore.test.js` and `providerScoreDatabase.test.js`: existing offer authorization/filtering/pagination, public DTO boundaries, one batched rating and two job aggregate calls, duplicate providers, lifetime completed counts replacing stale counters, scored/new-provider summaries, existing calculations/exclusions and a real PostgreSQL comparison between enriched offers and the authorized single-provider score API.
- Changed frontend source files passed the repository ESLint configuration. Changed frontend tests passed that configuration with Node globals added through a temporary configuration. Changed backend files passed targeted ESLint rules for unused/undefined variables, unreachable code, constant conditions and constructor correctness; the backend has no lint script/config.
- `npm run build` passed. Vite reports a non-blocking large-chunk warning; bundle splitting is outside this increment.

Commands, from their respective project directories:

```sh
# Frontend/Fixly-Client
node --test test/customerRequests.test.js test/providerReviews.test.js test/bookings.test.js
./node_modules/.bin/eslint src/utils/customerRequests.js src/pages/customer/CustomerRequestsPage.jsx src/pages/bookings/ProviderIdentity.jsx src/components/reviews/ProviderScoreProfile.jsx
npm run build

# Backend: explicitly point the database integration test at a migrated disposable DB
FIXLY_SCORE_TEST_DATABASE_URL=postgresql://USER@HOST:PORT/fixly_score_test node --import tsx --test test/customerOffers.test.js test/providerScore.test.js test/providerScoreDatabase.test.js
```

Real database validation used the existing isolated PostgreSQL 18 cluster under `/tmp/fixly-score-pg`, port 55439, database `fixly_score_test`. It added UUID test fixtures only there, without migrations or schema changes. The test server was stopped afterward. The development database was not accessed by these integration tests.

## Manual checks and limitations

Suggested browser checks (not performed during this implementation):

1. Sign in as a customer and open an owned request's offers. Verify initial newest-first ordering and real score/rating/job-count summaries. Check a provider below the thresholds displays New Provider.
2. Select each optional sort, including a request with more than 100 offers. Confirm a high-scoring provider from a later page appears first, new providers follow scored providers, and changing sort never opens a confirmation dialog or chooses a provider.
3. Open an offer detail and a customer's booking provider profile. Confirm summaries agree with the API, then use View Customer Reviews. Verify keyboard operation and narrow mobile layouts.
4. Simulate an unavailable score API and retry; verify loading/error text and absence of a fabricated score. Simulate a failed later offer page and verify no partial comparison is shown.
5. Complete a job/publish a rating through existing workflows, then reload offers/profile and confirm the refreshed lifetime values.

Frontend tests use the repository's component harnesses and server rendering rather than a full browser. No visual browser or screen-reader session was performed. Data reflects each read, with no polling or push refresh. Offer pages each use a consistent transaction, but the full multi-page load is not one database snapshot: existing pagination guards detect changed totals, duplicate bids and changed request context, while simultaneous rating/job changes can still span snapshots. Sorting covers all successfully loaded visible offers. Very large collections retain the existing cost of loading/rendering every page. Only the customer UI implements these new optional score/rating sorts; no new server-side sort parameters are exposed.
