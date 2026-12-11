# Provider Performance Dashboard — Increment 3

## Implementation

Verified `.git/HEAD` names `feature/provider-performance-dashboard`. No Git commands were executed. The Increment 1 and Increment 2 development documents were reviewed before implementation.

The existing provider dashboard now includes a **Your Performance** summary with the backend score out of 100, customer rating/review count, lifetime completed job count, eligibility progress, refresh control and a link to performance details. Existing quick links and booking/bid workflows remain unchanged.

The new `/provider/performance` route shows the same summary plus:

- Repair outcome credit percentage and the number of customer-confirmed completed original jobs with recorded outcomes.
- The existing outcome credits: resolved 100%, partially resolved 50%, unresolved 0%, with warranty revisit, unconfirmed outcome and missing historical outcome exclusions explained.
- Ratings weight **62.5%**, outcomes weight **37.5%**, and completion-rate weight **0%**. Completion rate is explicitly **unavailable** because reliable provider-attributable closure data is absent.
- Backend-normalized customer rating percentage, the five-star normalization explanation, lifetime calculation explanation and the distinction between completed-job count and outcome eligibility.
- Progress toward **five completed jobs with recorded outcomes** and **three valid customer ratings**, including progress after eligibility is met.

`ProviderPerformancePanel` is reused by the dashboard and details page. `ProviderPerformancePage` supplies the page heading and back-to-dashboard link. Centralized routes and the existing safe post-login return-path allowlist include the details route. The route is inside the existing `ProviderOnlyRoute` boundary.

## API integration and consistency

Each mounted panel reads `GET /api/provider/score` through the shared Axios client with cookie credentials. No provider ID or other query parameters are sent. One request supplies the entire panel; no requests are made per metric. The endpoint already supplies all displayed data, so no backend runtime code or API changes were needed.

The UI uses the returned `score`, `rating`, `completedJobCount`, `metrics`, `weights` and `eligibility` directly. It never calculates a score, rating normalization, outcome credit average or eligibility decision. Percentage formatting converts returned weight fractions to display percentages, and native progress bars cap their visual value at the required count while adjacent text preserves the actual count.

The score text uses Increment 2's shared `providerScoreText` formatter. Existing customer bid sorting continues to compare the same backend-provided score. Frontend integration tests generate fixtures using the existing backend scoring service, then verify the details display, customer projection and optional bid ordering agree. PostgreSQL/HTTP tests compare all shared provider/customer score fields and the enriched offers DTO after rating and completion updates.

`validProviderPerformance` validates the expected response contract before rendering, including finite metric ranges, rating/count availability, eligibility records, current weights and unavailable completion rate. It checks score/status consistency without recomputing scores or eligibility thresholds. A malformed response is an error, never an empty provider record.

## States and accessibility

Providers below either eligibility threshold see **New Provider**, with a null score and real progress/available metrics. No zero score is substituted. Providers with no completed jobs or ratings receive an explicit empty-state explanation; missing ratings and outcomes are labelled individually.

Initial reads and refreshes display a loading status and hide the previous snapshot. Refresh is disabled during loading. Errors use safe messages in an alert with retry; 401, 403 and 404 have appropriate account/access/unavailable messages. Backend diagnostics are never rendered.

Requests are aborted on unmount, identity change or refresh. Results are scoped to the authenticated provider identity and request attempt, so old data is hidden immediately on account changes and late responses cannot overwrite the current view. Refresh and revisiting the page fetch fresh data; there is no polling or background cache.

The layout uses existing Fixly borders, colors and typography, with responsive grids and wrapping controls. Headings, labelled native progress elements, loading status, busy state, error alerts, native buttons/links and keyboard focus styles support accessible use. Progress information and score availability are conveyed in text, not color alone.

## Security and scope

The existing score API selects the provider from the authenticated session, uses role/session/moderation checks, rejects query parameters and returns private/no-store responses. Frontend role guards are navigation controls; backend authorization remains authoritative. The new panel also avoids fetching when there is no signed-in provider identity.

Providers see only their own metric breakdown. Customer responses remain restricted to the existing public projection; the new dashboard introduces no public access to weights, metric breakdown or eligibility progress. Test coverage verifies ownership isolation, unauthorized reads, attempted provider-ID query overrides and public DTO privacy.

No scoring rules, schema, migrations, stored scores, matching, bid eligibility, booking/acceptance workflows, public leaderboard or Admin functionality changed. Development data was not modified.

## Validation performed

All targeted runs passed without skips:

- **179 frontend tests** across `providerPerformance.test.js`, `providerAuth.test.js`, `customerRequests.test.js`, `providerReviews.test.js` and `bookings.test.js`. Coverage includes dashboard/detail integration, one authenticated read per panel, protected-route registration and login return paths, score/formula/metrics display, both eligibility thresholds, empty and partial data, accessible progress, refresh, retry, malformed payloads, account changes, late responses, provider/customer display and bid-sort consistency, and existing customer selection/booking regressions. Two pre-existing route assertions in the auth suite were updated to match the current object-based router syntax.
- **41 backend tests** across `customerOffers.test.js`, `providerScore.test.js` and `providerScoreDatabase.test.js`. The real PostgreSQL/HTTP test verifies provider/customer/offers equality, current weights and unavailable completion rate, eligibility counts, another provider's empty state, query-override rejection, authentication, privacy and lifetime updates. Existing batch aggregation, scoring and exclusion regressions also pass.
- Changed frontend source files passed repository ESLint. Changed frontend tests passed the same configuration with Node globals supplied by a temporary test configuration. The changed backend integration test passed targeted ESLint; the backend has no lint script/config.
- Production `npm run build` passed. Vite reports a non-blocking large-chunk warning.

Commands from the respective project directories:

```sh
# Frontend/Fixly-Client
node --test test/providerPerformance.test.js test/providerAuth.test.js test/customerRequests.test.js test/providerReviews.test.js test/bookings.test.js
./node_modules/.bin/eslint src/components/performance/ProviderPerformancePanel.jsx src/pages/provider/ProviderPerformancePage.jsx src/pages/provider/ProviderDashboardPage.jsx src/utils/providerPerformance.js src/utils/routes.js src/utils/authNavigation.js src/App.jsx
npm run build

# Backend: use only a separately prepared, migrated disposable PostgreSQL database
FIXLY_SCORE_TEST_DATABASE_URL=postgresql://USER@HOST:PORT/fixly_score_test node --import tsx --test test/customerOffers.test.js test/providerScore.test.js test/providerScoreDatabase.test.js
```

The real database run reused the isolated PostgreSQL 18 cluster at `/tmp/fixly-score-pg`, port 55439, database `fixly_score_test`. It added UUID fixtures only there, without schema changes, migrations or disabled constraints. The test server was stopped after validation. Development database contents were not accessed by the integration run.

## Manual checks and limitations

Suggested browser checks (not performed during this implementation):

1. Sign in as a provider, open the dashboard and follow View performance details. Verify the summary agrees with the detail view, and Back to dashboard and existing quick links work.
2. Use an empty provider, a provider below each threshold, and an eligible provider. Confirm New Provider never shows a numerical score and progress reflects the real recorded outcome/rating counts.
3. Verify the current 62.5%/37.5% explanation and completion-rate unavailable state. Compare the score, ratings and completed-job count with the customer's profile and bid card for that provider; confirm score sorting places unscored providers after scored providers.
4. Complete a job or publish a rating through existing workflows, then Refresh performance. Simulate network failure/retry, session expiry and account switching; verify stale/private data is not retained on screen.
5. Check narrow mobile layouts, keyboard navigation, visible focus and screen-reader announcements for loading/error/progress states. Try opening the details URL as a customer and while signed out; verify the existing role/login boundaries apply and login can return to the details route.

The tests use existing Node/Vite component harnesses and real PostgreSQL/HTTP integration, not a full browser. No visual browser or screen-reader session was performed. The existing API supplies average outcome credit and qualifying job count, not a separate count of each outcome category; the dashboard explains each category's credit without inventing a distribution. Data is a snapshot refreshed manually or on mount, so separately opened customer/provider views can differ until both are refreshed. The display contract intentionally expects the current fallback weights and unavailable completion rate; future formula/API changes require updating that contract and explanatory text together. Existing historical completion/recording limitations from Increment 1 still apply.
