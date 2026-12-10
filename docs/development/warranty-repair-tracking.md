# Full warranty repair tracking — Increment 4

Increment 5 adds [warranty dispute escalation](warranty-dispute-escalation.md). Eligible customers can now submit a separate structured case; disputed claims freeze repair, scheduling and parts actions and stop sharing while preserving the history below. Admin review/resolution remains deferred. These implementation and test notes describe Increment 4 at completion.

Implemented 10 December 2026 on the existing `feature/warranty-offering-activation` branch. `.git/HEAD` was read directly and verified before implementation and again during final verification. No Git commands were executed and no branch was created. Development data was not migrated, reset or modified.

## Business rules

A managed accepted warranty claim with a mutually confirmed revisit appointment can have one separate repair journey. The provider selects **On the Way** against the specific confirmed appointment. Pending rescheduling must first be settled. Once travel starts, scheduling is frozen, including while travel, arrival or identity verification is pending. Scheduling retries only replay already committed commands.

The journey runs independently of the original completed booking:

| Journey stage | Available progression |
| --- | --- |
| ON_THE_WAY | Optional consent-based location sharing; provider records arrival. |
| ARRIVED | Customer confirms the assigned provider's identity or records an identity mismatch with a required reason. |
| IDENTITY_CONFIRMED | Provider submits required before-repair description/photos to start repair. |
| IDENTITY_MISMATCH | Repair start is blocked. Report is retained for subsequent escalation; customer may still withdraw. |
| REPAIR_STARTED | Provider submits required after-repair description/photos and an outcome. |
| SERVICE_OUTCOME | Customer can report a concern. Only a RESOLVED outcome without a concern permits explicit customer completion confirmation. |
| COMPLETED | Successfully resolved and customer-confirmed; claim is closed. |
| WITHDRAWN | Outstanding appointment and pending parts quotes are cancelled; sharing is stopped. Existing evidence and reports remain in history. |

Claim workflow remains ACCEPTED during travel/identity and becomes REPAIR_STARTED only when before-evidence finalization starts repair. The claim becomes CLOSED only after customer confirmation of a RESOLVED outcome. `successfullyResolved` is derived from that confirmed journey, not simply from claim closure: acknowledging an earlier rejected claim does not mark a repair successful.

PARTIALLY_RESOLVED and UNRESOLVED outcomes are retained with the claim open. A customer concern also leaves a reported RESOLVED outcome open and prevents successful closure. `escalationPending` identifies mismatch, unsuccessful outcome or concern records for Increment 5; this increment does not create an escalation or normal booking Dispute. Outcome and report records cannot be overwritten to bypass a concern.

Customers can withdraw until repair starts, including during travel, arrival, confirmed identity and identity mismatch. Withdrawal shares the journey lock, deletes live positions, cancels the confirmed appointment and pending scheduling proposals, marks the journey withdrawn, and cancels pending parts quotes atomically. After before-evidence finalization starts repair, withdrawal is blocked. Concurrent upload/withdrawal either starts repair first and blocks withdrawal or withdraws first and prevents upload finalization.

Timely claims remain actionable after the original warranty expires. Travel, evidence, outcomes and completion never re-evaluate current warranty expiry or extend it. Historical unmapped claims remain read-only; no journey or appointment is inferred from legacy APPROVED status.

Covered workmanship, travel, inspection and labour are free. Providers can propose a separate **parts-only** quote after identity confirmation and before the outcome. Only the customer can accept or reject it. One pending parts quote is allowed at a time; accepted/rejected history remains immutable. Free repair may start while a quote is pending, but the provider cannot finalize an outcome until that quote is accepted or rejected. The UI instructs providers not to supply chargeable parts before agreement. A rejected quote does not require payment or imply successful repair. Agreements are records of consent, not payment records: there is no payment collection, cash settlement revision, commission or payout operation.

No warranty operation reopens or updates the original Job, RepairRequest, bid, payment, earnings, rating or review. Warranty journeys are not Job records and do not increment normal completed-job counts or provider profile statistics.

## Architecture and reuse

`warrantyRepairService.js` implements the isolated state machine, participant reads, evidence lifecycle, parts agreement commands and successful closure. It uses the existing `withLockedWarrantyClaim` boundary: request-first/Job-second locks, aligned booking relations, claim/customer ownership, provider access policy and in-transaction session checks. The original Job is locked for serialization, never updated. Scheduling, withdrawal and journey transitions therefore observe the same persisted lifecycle after acquiring locks.

The following shared infrastructure is reused rather than copied into another complete service:

| Shared module/UI | Reuse |
| --- | --- |
| liveLocationPolicy.js | Extracted consent leases, revision checks, token/epoch checks, freshness, position visibility, upload throttling and snapshot serialization. Original bookings and warranty journeys provide authorization, locking and isolated storage adapters. |
| bookingRouting.js | Shared bounded OSRM request/response validation, route deviation checks, caching, rate of recalculation and post-request privacy checks. Warranty cache keys use a separate prefix. |
| privateEvidence.js | Shared authenticated upload verification, upload lease handling, signing and leased cleanup with SKIP LOCKED. Normal RepairEvidence and WarrantyRepairEvidence use separate tables/folders. |
| validatedPhoto.js / uploadService.js | Existing actual image decoding, limits, metadata stripping, authenticated Cloudinary storage and verified deletion. |
| liveLocationSocket.js | Existing authenticated namespace, access checks, generation-safe subscriptions and invalidation-only updates; additional warranty channels use journey IDs. |
| useLiveBookingLocation / LiveServiceTracking | Existing GPS permissions, foreground recovery, revocation, freshness, map, route/ETA, wake lock and polling logic with an injected warranty transport. |
| RepairEvidenceForm | Existing gallery/camera selection, previews, bounded files, upload progress, retry keys and error handling with an injected warranty upload callback. |

Application Prisma connections explicitly set PostgreSQL timezone to UTC. Verification against a server configured in Asia/Karachi exposed inconsistent timestamp parameter handling in new consent lease writes without that setting. Explicit UTC also preserves the existing convention for legacy timestamp-without-zone columns. The original location adapter now selects providerEpoch with its stored lease, so the shared epoch validation has the required persisted value. Normal location and valid-fixture normal evidence regressions verify the shared changes.

`WarrantyRepairTrackingPage.jsx` provides separate customer/provider screens and is linked from warranty claim history. It shows the confirmed appointment, provider identity/photo/verification badge, claim state, independent journey state, location consent, map/route/ETA, stage-specific actions, required evidence, parts agreements, reports and Karachi timestamps. Normal booking tracking is not used as the warranty state container.

## APIs

Authenticated tracking bases:

- Customer: `/api/customer/warranties/:bookingId/claims/:claimId/tracking`
- Provider: `/api/provider/warranty-claims/:bookingId/claims/:claimId/tracking`

GET returns `{journey, claimStatus, serverNow, claim, canStartJourney, appointment, provider, request, coverage}`. A claim without a journey returns `journey: null`. Historical participants can read their existing data without becoming eligible to start. The response serializes only authorized service destination and public assigned-provider fields, not arbitrary related records.

All JSON tracking commands POST to the tracking base and require a UUID `Idempotency-Key`:

| Actor | JSON action | Validation/effect |
| --- | --- | --- |
| Provider | `{action:"start-journey", appointmentId:"<UUID>"}` | Accepted claim, exact confirmed appointment, no pending rescheduling and no existing journey. |
| Provider | `{action:"arrival"}` | ON_THE_WAY only; records arrival and deletes live sharing state. |
| Customer | `{action:"identity", decision:"CONFIRMED"}` | ARRIVED only, one decision. |
| Customer | `{action:"identity", decision:"MISMATCH", reason:"…", description:"…"}` | Required reason 1–120 characters; optional details up to 1,000; prevents repair start. |
| Customer | `{action:"concern", reason:"…", description:"…"}` | After a finalized outcome, before completion; retains an immutable concern. Same text limits as mismatch. |
| Customer | `{action:"confirm-completion"}` | RESOLVED outcome, matching finalized AFTER evidence and no concern; closes the claim atomically. |
| Provider | `{action:"propose-parts", description:"…", amount:"1250.00"}` | IDENTITY_CONFIRMED or REPAIR_STARTED only. Positive PKR amount, at most two decimals; no pending quote. |
| Customer | `{action:"accept-parts", agreementId:"<UUID>"}` | Accepts the pending quote for this journey. |
| Customer | `{action:"reject-parts", agreementId:"<UUID>"}` | Rejects the pending quote for this journey. |

Mutation responses return `{journey, claimStatus, replayed, serverNow}`. Unexpected fields and query parameters are rejected. Session identity supplies actor and role; clients cannot set lifecycle timestamps, original terms, claim state or journey stage.

Provider evidence endpoints:

| Method and suffix | Multipart fields |
| --- | --- |
| POST `/before` | Required description of 1–1,000 characters and 1–5 `photos`; successful finalization starts repair. |
| POST `/after` | Same description/photos plus required outcome: RESOLVED, PARTIALLY_RESOLVED or UNRESOLVED. |

Both require UUID Idempotency-Key. Each photo must be a decoded JPEG, PNG or WebP, at most 5 MB, at most 24 megapixels and single-frame. Metadata is stripped before upload. Reads return signed, short-lived private URLs for finalized evidence only.

Existing customer withdrawal endpoint remains `POST /api/customer/warranties/:bookingId/claims/:claimId` with `{action:"withdraw"}`. Its existing response adds no payment behavior; cancellation now also covers the independent repair journey.

Location bases use the **new journey ID**, not the original booking ID:

- `/api/customer/warranty-tracking/:journeyId/location`
- `/api/provider/warranty-tracking/:journeyId/location`

| Method and suffix | Behavior |
| --- | --- |
| GET base | Existing location snapshot shape: eligible, participants, serverTime and saved destination while eligible. |
| PUT `/sharing` | Existing `{enabled, lease, revision}` consent/revocation protocol; disabling accepts the existing stop shape without revision. |
| POST base | Existing lease, latitude, longitude, accuracy, capturedAt and optional heading/speed sample protocol. |
| GET `/route` | Existing `{route}` response, including validated geometry, distance and duration; null when prerequisites or OSRM are unavailable. |

No original booking location endpoint is repurposed. Route requests use existing BOOKING_OSRM_URL configuration and never a client-supplied routing host or destination.

Errors use the existing `{message}` format: 400 malformed fields/key/evidence, 401 invalid authentication, 403 role or provider-access denial, 404 inaccessible resources, 409 lifecycle/idempotency/consent conflict, 429 rate limits and 503 unavailable private storage/upload. Generic 500 responses avoid disclosing infrastructure details. Direct service provider-token policy may report 403; REST authentication rejects an invalid token version before the service.

## State integrity, concurrency and idempotency

Journey and claim mutations commit together. Before-evidence finalization starts the journey repair and changes claim workflow to REPAIR_STARTED in the same transaction. After-evidence finalization records exactly one outcome. Customer confirmation sets journey completion and claim closure together. Failure injection verifies both completion and evidence-start rollback. A customer concern and completion confirmation compete under the same lock; they cannot both win.

A unique claim relation prevents duplicate journeys. Each journey pins the agreed appointment. Database checks constrain stages, timestamp ordering, successful completion and withdrawal before start. Triggers prohibit rewinding journeys, editing recorded mismatch/concern/outcome timestamps or reports, deleting journey/action history, changing parts agreements after a decision and modifying finalized evidence. One active evidence batch per journey/stage and one pending parts quote are enforced with partial unique indexes.

JSON command idempotency is scoped to `(journeyId, actorId, submissionKey)` and hashes normalized action payloads. Same-key/same-content retries return the current journey without repeating a transition, even after completion or withdrawal. Changed content conflicts. Failed transactions do not reserve a key. Evidence keys and original file hashes are checked per stage; finalized retries replay, changed content conflicts, and simultaneous reservations are serialized. Clients retain a key across an uncertain response.

Uploads run outside database locks. A persisted 15-minute reservation, active-stage index and final transactional state/lease check prevent concurrent or withdrawn uploads from starting repair. Failed or uncertain uploads become cleanup work; finalized evidence is retained. A cleanup grace period permits uncertain remote uploads to settle before deletion retries. Cleanup uses the existing startup/five-minute cadence; location cleanup uses the existing 30-second tracking cadence.

## Location privacy and real-time security

Location sharing is optional for either participant and possible only during ON_THE_WAY on an accepted claim. No consent is inferred from the original booking, appointment, identity check or another device. New journey IDs, storage rows, leases and recovery resource kinds isolate warranty sharing from normal booking sharing. Logout revokes the correct warranty endpoint; a stale stop lease cannot revoke a newer grant.

The shared policy retains existing limits: 30-second fresh samples, five-second future tolerance, last-known positions visible for at most 60 seconds, 90-second leases capped by authentication expiry, 4-second server upload throttling and a 10,000-metre maximum accepted accuracy. Routes require a fresh provider position with accuracy at most 100 metres. Stale/expired/revoked samples cannot supply an ETA. Destinations come from the authorized saved service location, not live customer GPS unless that participant separately consents to sharing.

Session token versions, verification/suspension policy and provider location epoch are checked on reads/writes. Consent revisions and per-device leases prevent stale grants/stops from restoring or cancelling newer consent. Position cleanup also removes stale, expired, invalid-session and invalid-stage coordinates. Arrival deletes both participants' rows; withdrawal does the same transactionally. Routes recheck access/consent/freshness after OSRM returns, so withdrawal or arrival during routing cannot return a stale route.

Existing `/booking-location` socket authentication is reused. Warranty subscriptions are `warranty-journey:subscribe` and `warranty-location:subscribe`; changed events contain only `{bookingId: <warrantyJourneyId>}` for compatibility with the shared hook. The field denotes a journey ID on these channels. Participant access is checked on subscription and publication. Normal `journey:changed` and per-user `warranty:changed` continue to reconcile booking-linked portals; no coordinates, evidence or reports are broadcast. REST reauthorizes every refetch. Arrival/withdrawal clear warranty route cache entries and terminate location subscriptions through existing invalidation behavior.

REST responses remain private/no-store and reuse authenticated cookie/Bearer access and per-user rate limits. Location revocation bypasses throttling as before. Multipart buffering is participant-authorized and bounded. Private evidence signed URLs remain capabilities valid until their short expiry, matching existing storage behavior.

## Schema and migration

Migration: `Backend/prisma/migrations/20261210030000_warranty_repair_tracking/migration.sql`.

| New table | Purpose |
| --- | --- |
| WarrantyRepairJourney | Unique claim/appointment links, independent stages/timestamps, outcome, identity mismatch and completion concern. |
| WarrantyRepairLocation | Per-journey/per-role consent, lease, session/epoch metadata and ephemeral position. |
| WarrantyRepairEvidence | Independent BEFORE/AFTER batches, leases, hashes, formats, description/outcome and finalization/cleanup state. |
| WarrantyRepairAction | Append-only actor/key/payload-hash journal for successful JSON commands. |
| WarrantyPartsAgreement | Immutable quote/decision history for separately agreed parts costs, without a Payment relation. |

All new timestamps are TIMESTAMPTZ(3); REST uses ISO UTC instants and displays use Asia/Karachi. Existing tables receive only Prisma inverse relations, not new SQL business columns or backfilled rows. The migration creates new tables, foreign keys, indexes, checks and triggers atomically. No original record is rewritten, and no extra Warranty, Job or RepairRequest is created for a revisit.

Deploy through the normal reviewed backup/migration process. From Backend, explicitly select the authorized target:

```sh
DATABASE_URL='<authorized-target>' npx prisma migrate deploy --config prisma7.config.ts
npx prisma generate --config prisma7.config.ts
npx prisma validate --config prisma7.config.ts
```

Apply the migration before serving updated code: scheduling, withdrawal and tracking now reference the new tables. Foreign-key creation takes ordinary metadata locks on existing tables; plan the normal deployment window. Do not use db push, reset development data or infer historical journeys from original completed jobs. Rollback requires a reviewed retention plan for new journeys, evidence and agreements. Connection UTC enforcement assumes the repository's established UTC interpretation of legacy timestamps; imported data with different timezone semantics requires a separate audit.

## Verification

Final verification uses a fresh PostgreSQL 18 UTF-8 cluster under `/tmp/fixly-repair-pg`, port 55441, and disposable databases only. The temporary environment was cleared between conversation turns, so final verification was rerun rather than relying on missing logs. All 46 migrations apply to a fresh database. Populated migration verification reconstructs the Increment 3 schema on a disposable copy and compares all original tables before/after applying Increment 4.

From repository root:

```sh
FIXLY_BOOKING_TEST_DATABASE_URL='<disposable-booking-url>' Backend/node_modules/.bin/tsx --test --test-concurrency=1 Backend/test/warrantyRepairDatabase.test.js Backend/test/warrantyRevisitDatabase.test.js Backend/test/warrantyClaimsDatabase.test.js Backend/test/warrantyDatabase.test.js Backend/test/warranty.test.js Backend/test/cashPaymentDatabase.test.js Backend/test/bookingDatabase.test.js
FIXLY_LOCATION_TEST_DATABASE_URL='<disposable-location-url>' Backend/node_modules/.bin/tsx --test Backend/test/liveBookingLocation.test.js
FIXLY_REPAIR_MIGRATION_TEST_DATABASE_URL='<populated-disposable-copy-url>' Backend/node_modules/.bin/tsx --test Backend/test/warrantyRepairMigration.test.js
```

URL guards require `fixly_booking_test` or a suffixed variant, `fixly_location_test` or a suffixed variant, and `fixly_repair_migration_test_<suffix>` respectively. The migration test drops/reconstructs only new schema on its disposable copy: never target development or production. Run database suites sequentially because failure-injection tests install temporary triggers.

From Frontend/Fixly-Client:

```sh
node --experimental-test-isolation=none --test test/warrantyRepair.test.js test/liveLocation.test.js test/warrantyRevisit.test.js test/warrantyClaims.test.js test/warranty.test.js test/bookings.test.js test/customerRequests.test.js test/providerEarnings.test.js
node --experimental-test-isolation=none --test test/*.test.js
npm run build
```

Final results:

- **Combined backend regression: 67 passed, zero failures/skips.** Includes the full warranty lifecycle, original booking/payment regression suites and the new repair journey tests. Coverage includes eligibility, participant/session authorization, resolved customer-confirmed closure, unsuccessful outcomes, immutable mismatch/concern reports, separate parts agreements, photo validation and multipart upload, cleanup after failed uploads, concurrent journey/identity/outcome/withdrawal actions, scheduling freeze, forced-failure rollback, expired warranties, historical read-only behavior and authenticated socket invalidations.
- **Normal location/socket/OSRM regression: 10 passed, zero failures/skips.** The new warranty suite also checks its independent consent leases, freshness versus last-known positions, expiry, ownership, cleanup, route/ETA revocation and arrival shutdown against real PostgreSQL with a local OSRM stub.
- The valid-fixture normal booking smoke test passes before-evidence upload, failed-upload cleanup, repair start, after-evidence outcome and customer completion through the shared infrastructure. It uses normal bid acceptance to create a valid booking, leaving the legacy failing test fixtures unchanged.
- Original Job, RepairRequest, bid, Warranty, payment/actions, published review, provider profile and completed-job count snapshots remain unchanged across the warranty lifecycle. Provider earnings output is also unchanged.
- **Populated migration preservation: 1 passed.** Exact snapshots of User, ProviderProfile, RepairRequest, Bid, Job, Payment, CashPaymentAction, Rating, RepairEvidence, Warranty, WarrantyClaim, WarrantyRevisitProposal, WarrantyRevisitAction and BookingLiveLocation are unchanged. New tracking tables begin empty. Final databases: `fixly_booking_test_repaircontinue`, `fixly_repair_migration_test_continue` and `fixly_location_test_repaircontinue`.
- **Focused frontend: 161 passed.** The actual tracking component tests cover journey start, warranty transport/channel selection, customer identity actions, reused evidence form callbacks, customer-confirmed closure, unsuccessful outcome controls, parts agreement and withdrawal. Hook/API tests cover warranty consent recovery, invalidation shutdown and logout revocation through the correct isolated endpoint. Existing booking/evidence/map tests also pass.
- **Full frontend: 431 passed, 4 pre-existing failures.** The unchanged assertions concern the unread navigation dot, provider dashboard route syntax, password recovery route syntax and My Bids route syntax.
- The existing `repairEvidenceDatabase.test.js` suite reports **10 failures (nine fixture subtests plus their parent)** before exercising its workflow. Each fails with `Inconsistent booking commitment` because the fixture commits an ACCEPTED Bid before creating its Job. The same nine errors were reproduced on a disposable copy with the new tracking schema removed, reconstructing Increment 3. No failing fixture or existing booking-commitment constraint was changed. New valid-fixture tests cover the shared upload/cleanup/completion path despite this unrelated suite blocker.
- Prisma generation/validation passed. Changed backend and test JS lint passed with recommended Node globals; changed frontend source lint passed with repository configuration. Production build passed with the existing large-chunk warning. Tests still emit the existing pg concurrent-query deprecation warning.

Evidence-suite reproduction uses separate guarded `fixly_booking_test_evidence_current` and `fixly_booking_test_evidence_prior` copies through FIXLY_EVIDENCE_TEST_DATABASE_URL; neither is the development database.

## Limitations and deferred work

Detailed manual browser/device acceptance remains deferred. Tests use mocked Cloudinary transport and a local OSRM stub; no live remote photo writes or paid services were introduced. Production routing still requires the existing self-hosted OSRM configuration. GPS/camera behavior on individual devices requires manual acceptance, and sharing depends on HTTPS/localhost and explicit browser permission.

Arrival is provider-declared, followed by customer identity verification, as in the existing normal journey. It does not claim GPS/geofenced proof of physical arrival and does not require users to consent to GPS to receive service. Scheduling prevents conflicts after travel starts; there is no additional early-arrival/time-window policy beyond having a mutually confirmed appointment.

One journey per claim is supported. Unsuccessful outcomes, mismatches and customer concerns remain open for Increment 5 rather than being automatically resolved, retried or escalated. Full dispute escalation, Admin resolution and Admin Panel changes are not implemented. Separate parts agreements record consent only; collection, reimbursement or settlement changes are outside scope. Existing process-local socket/cache limits and polling reconciliation remain. The development database still requires the normal authorized migration before running this feature there.
