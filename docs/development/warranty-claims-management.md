# Warranty claims management — Increment 2

Increment 3 adds [mutual warranty revisit scheduling](warranty-revisit-scheduling.md), including withdrawal cancellation. Increment 4 adds [separate warranty repair tracking](warranty-repair-tracking.md), evidence, parts agreements and customer-confirmed successful closure. Increment 5 adds [warranty dispute escalation](warranty-dispute-escalation.md), displayed as Under Dispute and kept active until future Admin resolution. The implementation and verification below describe Increment 2 at completion; consult the scheduling document for the current additional schema, APIs and tests.

Implemented 10 December 2026 on the existing `feature/warranty-offering-activation` branch, verified by reading `.git/HEAD`. No Git commands were executed. No development database migration, reset or data mutation was performed.

## Business rules

- My Warranties shows offered booking warranties, their server-derived status, workmanship coverage, duration, original activation and expiry, original booking link and paginated claim history. Historical legacy warranties are labelled separately without inventing coverage or activation eligibility.
- Only the original customer can submit against an activated Job warranty. Eligibility is `serverNow < warrantyExpiresAt`; equality is expired. A trimmed problem description of 1–1,000 characters is required. Up to five optional JPEG, PNG or WebP photos, each at most 5 MB and 24 megapixels, are supported.
- One active claim per warranty. Submitted, accepted and unacknowledged rejected claims are active. Reserved future repair-started/escalated states also block another claim, but this increment exposes no endpoints to enter them.
- Only the original assigned provider can accept or reject a submitted claim. Rejection requires a trimmed reason of 1–1,000 characters. The deadline is exactly 24 hours after the persisted submission instant. Overdue is calculated during server reads; it never automatically rejects or closes a claim. Late responses remain available.
- Customers may withdraw submitted, accepted or rejected claims, and may acknowledge a rejection to close it. Closed, withdrawn, repair-started and escalated states reject unavailable mutations. Acceptance does not start repair.
- Previously submitted claims remain actionable after warranty expiry. New claims after closure/withdrawal require the original warranty still to be active. Nothing extends or restarts the warranty.
- Claims never change original booking state, booking terms, payment, settlement, earnings or reviews.

## Schema and historical compatibility

Migration: `Backend/prisma/migrations/20261210010000_warranty_claims/migration.sql`.

The implementation reuses `Warranty` and `WarrantyClaim`, rather than adding another warranty entity. `Warranty.jobId` remains unique. A matching Warranty row is created lazily with the immutable Job activation/expiry when its first claim commits. An existing row is reused; conflicting legacy dates block new claims rather than being overwritten. Warranty reads work before this lazy row exists.

Existing ClaimStatus values and historical status fields remain intact. Nullable `workflowStatus` distinguishes new managed claims from historical claims. Added fields are submissionKey, payloadHash, responseDueAt, respondedAt, rejectionReason, closedAt, withdrawnAt and evidenceId. A warranty/submission-key unique index protects replay identity; a partial unique index enforces one active managed claim. Check constraints validate workflow values, deadline arithmetic and required lifecycle timestamps/reasons.

Historical claims are displayed read-only. Any historical claim without resolvedAt conservatively blocks new submissions, including an old rejected claim; no acknowledgement or closure is inferred from its old status. Existing multiple historical open claims do not cause migration failure because the partial index covers managed claims only. A separate reviewed historical remediation workflow is outside this increment.

Legacy Warranty issuedAt/expiresAt and WarrantyClaim createdAt/resolvedAt columns become TIMESTAMPTZ(3), interpreting existing timestamp values as UTC explicitly. Existing UTC instants and other fields are preserved. New lifecycle timestamps are TIMESTAMPTZ(3). REST returns ISO UTC instants and UI dates explicitly use Asia/Karachi.

RepairEvidence gains an optional inverse claim relation and the MediaStage enum gains CLAIM. Existing evidence records, before/after booking evidence and cleanup behavior remain unchanged.

## Implementation and security

`warrantyClaimService.js` uses the existing request-first, Job-second transaction lock ordering, aligned booking relation validation, provider access policy and an in-transaction session check. This serializes submissions and responses against each other without changing original booking state. PostgreSQL supplies submission and response times after locks. Provider authorization derives from the assigned Job provider; customer authorization derives from Job ownership. Participant-scoped reads reject inaccessible booking IDs and filter historical claim ownership.

Submission requires a UUID Idempotency-Key. Its normalized description and original photo bytes are hashed. A committed same-key/same-payload retry returns the original claim, including after expiry or closure; changed payload conflicts. Lifecycle actions use state-based idempotency: an identical already-applied action returns replayed, and cannot resurrect a withdrawn/closed claim. Reject replay additionally requires the same reason.

Uploads reuse validatePhoto with metadata stripping, authenticated private image storage, short-lived signed participant-only reads and RepairEvidence's leased reservation/cleanup mechanism. Authorization precedes multipart buffering. Files are validated before reservation; remote upload runs outside the booking transaction. The final transaction checks the upload lease, concurrent claim state and reservation-time warranty eligibility. A successfully finalized upload retains the reservation's submission instant, so crossing expiry during upload does not disqualify that submission. A failed finalization or losing concurrent upload leaves cleanup work, not an extra active claim. Cleanup includes uncertain remote upload results and retries through the existing scheduled cleaner. No public upload URLs or client-provided asset IDs are accepted. Persistent claim payloads do not contain signed URLs.

Routes use cookie/Bearer authentication, role checks, private/no-store responses, strict pagination and request fields, bounded in-memory multipart parsing and per-user write rate limiting. Participant-scoped `warranty:changed` invalidations reuse the authenticated booking socket namespace and recheck session/booking access before emission. Existing `journey:changed` invalidations remain supported. Lists and details reconcile on reconnect and polling; cards additionally reconcile on foreground/network restoration. Socket events contain a booking ID only and all data is refetched through authorized REST.

## REST APIs

Customer base: `/api/customer/warranties`.
Provider base: `/api/provider/warranty-claims`.

| Method and suffix | Behavior |
| --- | --- |
| GET `/` | Paginated warranties; provider section includes only warranties with claims. Returns latest claim summary, serverNow and pagination. |
| GET `/:bookingId/claims` | Paginated participant-scoped claim history, signed photos, serverNow and pagination. |
| POST `/:bookingId/claims` | Customer only. JSON `{description}` or multipart `description` plus optional `photos`. Required UUID Idempotency-Key header. |
| POST `/:bookingId/claims/:claimId` | Provider `{action:"accept"}` or `{action:"reject",reason:"…"}`; customer `{action:"withdraw"}` or `{action:"acknowledge"}`. |

Pagination supports page (default 1) and limit (default 20, maximum 100), with stable date/ID ordering. Warranty and history pagination are independent. Mutation responses contain `{claim, replayed}`. Claim reads include status, historical, active, overdue, description, lifecycle timestamps, rejection reason and signed photos. Errors use existing `{message}` envelopes: 400 malformed requests, 401 invalid session, 403 wrong role, 404 inaccessible participant resource, 409 lifecycle/eligibility/idempotency conflict, and generic 500 for unverified infrastructure failures.

## Migration and deployment

Use the normal reviewed deployment process and back up the intended target. This atomic migration adds columns/indexes and converts legacy timestamp types, requiring locks and potentially a table rewrite; assess production table size and lock windows before deployment. Legacy timestamps are assumed to follow the repository's UTC convention. Audit any externally imported legacy data with different timezone semantics before applying the migration.

From Backend, explicitly select the authorized deployment target:

```sh
DATABASE_URL='<authorized-target>' npx prisma migrate deploy --config prisma7.config.ts
npx prisma generate --config prisma7.config.ts
npx prisma validate --config prisma7.config.ts
```

Apply migration and regenerate before deploying application code. Do not use db push, reset development data, backfill warranty terms from current offers or alter historical claim status to make the unique index apply. Rollback requires a reviewed data-preservation plan because managed claims contain new lifecycle fields. No development database was modified during implementation.

## Automated verification

Final isolated PostgreSQL 18 cluster: `/tmp/fixly-claims-pg`, port 55441. Fresh UTF-8 database `fixly_booking_test_claims4`: all 44 migrations applied successfully. Populated upgrade copy: `fixly_claims_migration_test_final`. The initial disposable database used SQL_ASCII and failed an existing migration's UTF-8 conversion; subsequent tests used newly created UTF-8 databases. This did not involve the development database.

Commands from repository root (test URLs must point only to disposable databases):

```sh
FIXLY_BOOKING_TEST_DATABASE_URL='<disposable-booking-url>' Backend/node_modules/.bin/tsx --test --test-concurrency=1 Backend/test/warrantyClaimsDatabase.test.js Backend/test/warrantyDatabase.test.js Backend/test/warranty.test.js Backend/test/cashPaymentDatabase.test.js Backend/test/bookingDatabase.test.js
FIXLY_CLAIMS_MIGRATION_TEST_DATABASE_URL='<populated-disposable-copy-url>' Backend/node_modules/.bin/tsx --test Backend/test/warrantyClaimsMigration.test.js
```

The migration test reconstructs the preceding schema on its disposable copy before reapplying this migration. It must never target development or production. Its URL guard requires `fixly_claims_migration_test_<suffix>`. Booking tests require `fixly_booking_test` or a suffixed variant. Run backend suites sequentially because existing tests install temporary global database triggers.

Results:

- Real PostgreSQL claims/warranty/payment/booking tests: **38 passed, zero failed or skipped**. Covers eligibility, expired warranties, existing exact expiry-boundary unit tests, duplicate and distinct-key concurrency, same-key concurrency, database uniqueness, participant authorization and REST role/read protection, acceptance, rejection/reason validation, overdue late responses, response replay, withdrawal/acceptance races, rejection acknowledgement, subsequent claims, post-expiry actions, future-state mutation guards and immutable original booking/payment/bid/review snapshots.
- Private photo validation, authenticated upload finalization, photo replay and failed-upload cleanup tests pass. Cloudinary transport is mocked; no live remote storage writes were made.
- Populated upgrade preservation test: **1 passed**. Legacy rejected claims, warranty values, claim values, UTC timestamp epochs, bookings, bids and payments preserved without inferred lifecycle backfill.
- Frontend focused warranty/claims/bookings/customer requests/provider earnings: **111 passed**. New tests cover Karachi day boundaries and role/lifecycle/overdue/historical action availability.
- Full frontend suite: **415 passed, 4 pre-existing failures**: unread navigation dot, provider dashboard route syntax, password recovery route syntax and My Bids route syntax. These match the preceding increment's documented failures and remain unchanged.
- Prisma generation and validation passed. Changed backend/test JS lint passed with ESLint recommended Node globals; changed frontend source lint passed with repository configuration. Production frontend build passed with the existing large-chunk warning. Backend tests emit the existing pg concurrent-query deprecation warning.

## Limitations and deferred work

Detailed manual browser/device acceptance remains deferred. Live Cloudinary connectivity and interactive real-time behavior still need environment acceptance; automated tests cover storage lifecycle with a mocked transport and frontend action/date logic rather than full browser interaction. Existing process-local socket delivery limits remain; there is no durable notification inbox or multi-process delivery service introduced here.

Revisit scheduling, repair progress, closing accepted claims after repair, escalation workflows and Admin Panel changes are deliberately deferred. Accepted claims remain active until withdrawal or a later increment supplies repair completion. Historical records are preserved, with ambiguous unresolved legacy claims conservatively blocking new submissions. The development database still requires the normal authorized deployment migration before running the feature there. No paid or new external service was introduced.
