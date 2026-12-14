# Emergency provider eligibility and priority matching — Increment 1

## Scope and actual changes

Branch verified by reading `.git/HEAD`: `feature/emergency-provider-matching`. No Git commands were executed.

Providers can now save emergency availability independently of ordinary request eligibility. The control is on the existing provider profile/verification route (`ROUTES.providerOnboarding`), through `EmergencyAvailabilitySettings.jsx`. It defaults off, loads server-confirmed state, sends only the changed boolean, disables duplicate saves, supports retryable loading/save errors and aborts requests when the component/account changes. Saving existing verification details does not overwrite emergency availability.

Emergency matching is enforced by the existing provider eligibility, discovery and bidding services. Eligible emergency requests sort before ordinary requests. Bid submission and revision require an estimated arrival time for emergencies. Provider request cards/details, My Bids and customer request/offer interfaces display emergency context and quote estimates. Arrival times are explicitly estimates, not guarantees.

Existing emergency intake, safety guidance, configurable bidding duration and atomic acceptance remain in place. No automatic assignment, broadcast worker, new notifications, GPS tracking, pricing policy, Admin functionality or separate emergency provider page was added.

## Additive migration and Prisma

Migration: **`20261214010000_emergency_provider_matching`**.

- Adds `ProviderProfile.emergencyAvailable BOOLEAN NOT NULL DEFAULT false`.
- Adds a partial `RepairRequest_emergency_discovery_idx` on `(isEmergency DESC, createdAt DESC, id DESC)` for OPEN requests.
- Existing accounts initialize off. Existing profile, skill, bid, request and booking data is preserved; no providers are opted in or approved by the migration.
- The Prisma model includes the new boolean. The partial index is defined in SQL, consistent with existing SQL-managed indexes.

Prisma validation and client generation passed. Apply the migration to the intended authorized database before deploying code that selects the new column:

```sh
cd Backend
./node_modules/.bin/prisma validate --config prisma7.config.ts
./node_modules/.bin/prisma migrate deploy --config prisma7.config.ts
./node_modules/.bin/prisma generate --config prisma7.config.ts
```

Only disposable test databases were migrated during implementation. No development database or `.env` was changed. Normal CREATE INDEX deployment locking should be considered for large request tables.

## Existing APIs reused

| API | Integration |
| --- | --- |
| GET /api/profile/me | Own provider profile includes emergencyAvailable |
| PATCH /api/profile/me | Accepts `{ "emergencyAvailable": true }` or false for the authenticated provider only |
| GET /api/provider/requests | Emergency eligibility filtering and priority ordering applied before count/pagination |
| GET /api/provider/requests/:requestId | Same discovery eligibility; unavailable emergency requests return 404 |
| POST /api/provider/requests/:requestId/bids | Revalidates emergency eligibility and requires etaMinutes |
| PUT /api/provider/requests/:requestId/bids/:bidId | Same checks for revisions, including required etaMinutes |
| GET /api/provider/bids and /bids/:bidId | Existing owned bids remain readable; include emergency fields and quote ETA |
| Existing customer bid acceptance endpoint | Preserves atomic selection and strict emergency verification; availability withdrawal does not invalidate an existing quote |

No new endpoint was introduced. Existing new-conversation discovery and My Bid `canViewRequest` also use the shared eligibility predicate, so disabled availability does not expose a fresh emergency request through those entry points. Existing conversation history behavior is retained.

## Eligibility and ordering

Emergency discovery, details and new/revised bids require:

1. A verified PROVIDER account in ACTIVE moderation state.
2. An approved provider profile (`ProviderProfile.isVerified`).
3. `emergencyAvailable = true`.
4. A non-removed, APPROVED ProviderSkill for the request's category.
5. Provider `serviceCity` matching the request's canonical `serviceArea`.
6. An OPEN, unassigned request with an unexpired, non-null bidding deadline.

Emergency profile/skill verification is mandatory even when `PROVIDER_BID_VERIFICATION_REQUIRED=false`. Ordinary requests keep the existing pending-skill discovery and strict/relaxed bidding behavior, including ordinary cross-city discovery. Disabling emergency availability does not modify any ordinary availability or verification field.

**Service-area resolution is city-level.** Existing requests store Islamabad or Rawalpindi in `serviceArea`. Provider `serviceAreas` stores neighborhood names, while requests have no corresponding structured neighborhood field. Matching therefore compares the canonical request city with the provider's configured `serviceCity`; it does not infer neighborhoods from private addresses or use coordinates/radius. An unset/mismatched provider city fails emergency matching. Skills remain category-based because that is the existing approval model; emergency type does not introduce a separate qualification matrix.

The database applies emergency eligibility before pagination. Count and page share one predicate/cutoff in the existing repeatable-read transaction. Ordering is `isEmergency DESC, createdAt DESC, id DESC`, preserving ordinary newest-first ordering and deterministic tie-breaking. Eligibility changes between separate page requests can naturally change totals/results; there is no cross-request pagination snapshot.

## Bids, estimates and existing commitments

Emergency `etaMinutes` is mandatory for both creation and revision. It uses the existing positive integer range, 1–2147483647 minutes. Missing, null, zero, negative, fractional, string and out-of-range emergency values are rejected. Ordinary ETA remains optional. The value is a provider-supplied estimate, not an arrival promise or a new response-time/pricing rule.

The provider request form collects ETA and submits it numerically. The existing bid revision form allows an emergency ETA to be supplied/updated alongside warranty changes. My Bids and customer offers display the recorded estimate and disclaimer. Emergency type, urgency and the existing bidding deadline are shown in request/bid context. Existing booking behavior is unchanged; no new emergency booking screen is introduced.

Turning availability off:

- Hides emergency requests from discovery/details and prevents new bids or revisions.
- Preserves owned bid list/detail access, including historical/accepted bids.
- Makes `canViewRequest` false for now-ineligible emergency discovery links.
- Preserves access to confirmed bookings and existing conversation history.
- Does not retract prior quotes. An existing emergency bid can still be accepted while availability is off, provided account/profile/skill verification remains eligible. Acceptance intentionally does not reapply the new availability/city discovery gates to an existing quote.

Acceptance still locks the owned request, selects one pending bid, rejects competitors and creates one confirmed Job atomically. Emergency acceptance cannot use the ordinary verification bypass after provider/skill approval is withdrawn. Existing replay, ownership, rollback and conflict handling are retained. No retroactive ETA backfill is applied to legacy bids.

The emergency bidding duration remains `EMERGENCY_BIDDING_DURATION_MINUTES`, default 15 and valid from 15 to 30 minutes. Ordinary requests retain 48 hours. Existing PostgreSQL clock checks reject late bid inserts/revisions after lock waits. The deadline closes new bidding; the existing acceptance workflow continues to allow selection after bidding closes. No automatic persisted BIDDING_CLOSED transition was added.

## Authorization and concurrency

The profile API derives the user ID from the authenticated session. Customers cannot set the provider-only field; non-booleans, caller-supplied IDs and unknown/protected fields are rejected. Existing provider marketplace locking revalidates account/session access during settings writes.

Bidding retains request-first locking and then locks the provider account, profile and skill rows before re-reading eligibility. This orders availability, city, approval and account changes against submission/revision. A committed opt-out that wins the account lock prevents a queued emergency bid. Existing final database-clock deadline enforcement and pending-bid uniqueness remain intact.

Discovery exposes the existing safe request projection, not exact addresses, customer contact details or provider account internals. The availability flag does not grant access to another provider's bids or settings. No credentials, private location data or new logging payloads were introduced.

## Tests and validation

**119 backend tests passed, zero failed/skipped in the completed targeted suites:**

- **107** across emergencyProviderDatabase, providerBidDatabase, providerRequestRead, providerBidValidation, profile and preBidMessaging.
- **12** in customerBidAcceptanceDatabase, including its parent test.

The emergency suite contains **11 tests including its parent**. It covers default-off migration behavior; boolean/role/session/ownership validation; city matching; approved skills/profile enforcement despite the ordinary bypass; deterministic priority/counts/pagination; required ETA on submission/revision; preservation of owned bids/bookings and acceptance after opt-out; account/skill/city/deadline exclusions; an observed PostgreSQL lock wait during concurrent withdrawal; migration preservation; and configured submission duration for all three emergency types.

Acceptance regression assertions retain the exact allowed response field set and all prior checks. They now verify both presence and actual values of `isEmergency`/`emergencyType` in detail and list responses. Ordinary fixtures assert false/null; the emergency regression verifies true/FLOODING. Existing checks for ownership, one confirmed booking, rejected competing bids, safe projections, conversation access, idempotent replay, concurrent selection/cancellation/bidding, approval withdrawal and transactional rollback remain intact.

The last continuation changed only these field-value assertions and documentation. Both affected real PostgreSQL suites were rerun: **11/11 emergency tests and 12/12 acceptance tests passed**, with no failures/skips. The other completed checks were not repeated.

**134 frontend tests passed:**

| Script, from Frontend/Fixly-Client | Passed |
| --- | ---: |
| node test/providerJobFeed.test.js | 40 |
| node test/customerRequests.test.js | 59 |
| node test/repairRequestIntegration.test.js | 35 |

Coverage includes emergency ETA validation/numeric payloads, emergency labels, default-off settings, isolated availability patches, save-error state preservation, loading retry, existing feed/bid navigation, customer offers and request creation. Test adapters were updated for existing unrelated child components and nested route structure without changing production behavior.

Changed backend/test JS passed recommended ESLint with Node globals and the existing underscore argument convention using a temporary configuration. Changed frontend source passed the repository ESLint configuration. The two final assertion changes were linted again. Prisma validation/client generation passed. Production `npm run build` passed; Vite retains its existing large-chunk warning.

Real PostgreSQL testing used only disposable `fixly_bid_test_emergency` and `fixly_acceptance_test_emergency` databases, followed by fresh `fixly_bid_test_emergencyfinal` and `fixly_acceptance_test_emergencyfinal` databases for the final assertion checks, on PostgreSQL 18 at port 55439. Existing migrations plus the additive migration were applied. Test database name guards remain unchanged. No tests contacted paid services or sent emails.

Example targeted database runs, after migrating explicitly prepared disposable databases:

```sh
cd Backend
FIXLY_BID_TEST_DATABASE_URL=postgresql://USER@HOST:PORT/fixly_bid_test_emergencyfinal \
  node --import tsx --test test/emergencyProviderDatabase.test.js
FIXLY_ACCEPTANCE_TEST_DATABASE_URL=postgresql://USER@HOST:PORT/fixly_acceptance_test_emergencyfinal \
  node --import tsx --test test/customerBidAcceptanceDatabase.test.js
```

Exploratory runs also identified pre-existing standalone harness import failures in `Backend/test/repairRequest.test.js` (data-URL relative providerRatings import) and the customer-only `Frontend/Fixly-Client/test/profileIntegration.test.js` (MaintenancePreferences import). Those unrelated harnesses were not changed and are excluded from the passing totals. Emergency intake/duration and provider settings are covered by the successful PostgreSQL and frontend suites above.

## Manual checks and remaining limitations

Browser visual, mobile-device and screen-reader checks were not performed. Before deployment, check:

1. Existing provider profile/verification route on desktop/mobile: checkbox label, keyboard access, loading/error/retry and saved-state persistence.
2. Approved same-city provider with availability off/on, another city, pending verification/skill, and restricted accounts. Ordinary discovery should remain unchanged.
3. Multiple emergency/ordinary pages and equal-time requests: emergency priority, stable tie ordering, consistent totals and no private-address leakage.
4. Missing/invalid/valid ETA during creation and revision; estimate disclaimer in provider bids and customer offers.
5. Disable availability with existing bids/bookings, verify access is preserved, and accept a previously submitted quote without duplicate booking creation.
6. Concurrent opt-out, city/approval changes and a bid near its deadline on staging.

City-level matching cannot enforce selected neighborhood coverage or actual travel feasibility. ETA is not computed, tracked or guaranteed. Discovery is pull-based and can become stale until refreshed; backend write checks remain authoritative. No broadcasting, emergency notification/escalation, automatic assignment, pricing rules, continuous GPS or new Admin controls are included. These remain outside Increment 1.
