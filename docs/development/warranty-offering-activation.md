# Warranty offering and activation

Increment 2 now adds claims using the existing legacy tables; see [Warranty claims management](warranty-claims-management.md) for the current lifecycle, schema migration, APIs and verification. Increment 3 adds [mutual revisit scheduling](warranty-revisit-scheduling.md) for accepted claims. Increment 4 adds [separate warranty repair tracking](warranty-repair-tracking.md) without changing the original warranty period or booking. The notes below describe Increment 1 at its completion.

Implemented on 10 December 2026. `.git/HEAD` was read directly and points to `feature/warranty-offering-activation`. No Git commands were executed. The existing development database was neither migrated nor reset.

## Business rules

Warranty is optional and covers **workmanship only**. Providers can offer exactly 0, 7, 15, 30, 60 or 90 days. Zero means No Warranty. Missing terms on historical bids and bookings default to zero; existing bookings do not inherit a later offer change.

Providers select a duration in Job Details when submitting a bid. My Bids detail permits revision while the bid is pending, the request is open with a future deadline, the provider remains eligible, and no bid has been accepted or booking created. The repository previously had no revision write endpoint: this increment reuses submission validation, eligibility and request locking for the new revision route. Existing quote and proposal validation applies to revisions. Compare Offers shows the duration and workmanship coverage beside each price and in the selected-offer view. Acceptance copies the duration onto the Job as immutable booking terms.

Activation requires all of the following persisted conditions:

- Offered duration is positive.
- Service outcome is `RESOLVED`.
- The customer has confirmed completion (`Job.status = COMPLETED` and `completedAt` exists).
- The managed cash payment is `PAID`, with a customer confirmation and a provider confirmation matching its final amount.
- No customer or provider payment concern has a status other than `RESOLVED`.

Mutually confirmed zero settlements qualify. Completion and payment can happen in either order. The operation satisfying the last condition activates the warranty in the same transaction, using the PostgreSQL clock. Concurrent operations and retries preserve the first activation. Later payment disagreements leave activation intact. Expiry is activation plus the duration in exact 24-hour days. At the expiry instant the status is Expired; reads do not need a scheduled expiry job.

## Status and presentation

| REST status | UI label | Meaning |
| --- | --- | --- |
| `NOT_OFFERED` | Not Offered | Duration is zero, including historical terms. |
| `AWAITING_COMPLETION` | Awaiting Completion | Offered, with customer completion still outstanding. |
| `AWAITING_PAYMENT` | Awaiting Payment | Resolved and completed, but payment confirmations or an unresolved payment concern prevent activation. |
| `NOT_ELIGIBLE` | Not Eligible | Reported outcome is partially resolved/unresolved, or booking is cancelled, before activation. |
| `ACTIVE` | Active | Activated and current time is strictly before expiry. |
| `EXPIRED` | Expired | Current time equals or exceeds expiry. |

An existing activation takes precedence over subsequent concern or eligibility changes. Both participants see status, duration, coverage, activation, expiry and remaining period on booking details and tracking/payment views. Booking lists also show warranty terms. Dates explicitly use `Asia/Karachi`; remaining time displays hours rounded up and never below zero. The UI refreshes its expiry countdown each second. The server returns exact remaining milliseconds. Client countdowns depend on the device clock; server reads remain authoritative.

## Schema and implementation

Migration: `Backend/prisma/migrations/20261210000000_warranty_offering_activation/migration.sql`.

| Model | New fields |
| --- | --- |
| Bid | `warrantyDays Int @default(0)` |
| Job | `warrantyDays Int @default(0)`, nullable `warrantyActivatedAt` and `warrantyExpiresAt` as `TIMESTAMPTZ(3)` |

SQL checks restrict durations, require paired activation/expiry values, and enforce exact duration arithmetic. Triggers prevent changing an accepted bid's warranty, changing a booking's duration, or altering/removing recorded activation and expiry. Default zero preserves historical rows without inferring or backfilling offers. The legacy `Warranty`/`WarrantyClaim` models remain unchanged and are not used for this increment. New booking warranty reads use the Job snapshot.

`warrantyService.js` contains activation and serialization. The existing `withLockedBooking` transaction wrapper evaluates warranty after completion/payment mutations, including idempotent replays. All evaluations use persisted state after the mutation, not a stale pre-operation Job. Completion, settlement and activation commit or roll back together. A guarded update requires a null activation; the request-first, Job-second locking order serializes competing completion, payment and disagreement operations. PostgreSQL supplies a millisecond timestamp after locks and eligibility checks. Timestamp storage represents UTC instants; REST serializes ISO 8601 UTC dates. The existing cash payment state machine, earnings computation, review eligibility and completion transitions retain their behavior.

Payment GET includes a warranty snapshot without activating or writing anything. Existing booking list/detail queries include the immutable terms and timestamps. Existing participant-scoped `journey:changed` events trigger authorized refetch after committed mutations. Booking detail also reconciles on reconnect, foreground and polling. Payment UI applies the returned warranty immediately.

## REST APIs

Existing authentication supports session cookies and Bearer tokens, suitable for a future React Native client. No web-specific input or additional service is required.

| Method and path | Change |
| --- | --- |
| POST `/api/provider/requests/:requestId/bids` | Optional integer `warrantyDays`, defaults to 0. Returns it on the bid. |
| PUT `/api/provider/requests/:requestId/bids/:bidId` | New full bid revision: `price`, `note`, optional `etaMinutes`, optional `warrantyDays`; 200 `{ bid }`. Only the owner of a pending eligible bid can revise. |
| GET `/api/provider/bids` and `/api/provider/bids/:bidId` | Bid payload includes `warrantyDays`. |
| GET `/api/repair-requests/:requestId/offers` | Each offer includes `warrantyDays`. |
| Existing customer/provider booking list and detail | Booking includes the `warranty` snapshot below. |
| POST `/api/customer/bookings/:bookingId/confirm-completion` | Existing response adds `booking.warranty`; evaluates activation transactionally. |
| GET/POST `/api/{customer\|provider}/bookings/:bookingId/payment` | Existing response adds top-level `warranty`; POST evaluates activation transactionally. |

Example submission/revision body:

```json
{"price":"2500.00","note":"I can repair the leaking valve.","warrantyDays":30}
```

Example warranty snapshot:

```json
{
  "status": "ACTIVE",
  "durationDays": 30,
  "coverage": "WORKMANSHIP_ONLY",
  "activatedAt": "2026-12-10T10:00:00.000Z",
  "expiresAt": "2027-01-09T10:00:00.000Z",
  "remainingMilliseconds": 2592000000
}
```

Inactive timestamps are null. Coverage is null for No Warranty. Existing `{message}` errors remain: 400 invalid input, 401 invalid authentication, 403 role/eligibility, 404 inaccessible request/booking, 409 unavailable revision or lifecycle conflict. Clients cannot set accepted duration, activation, expiry or warranty status through a booking/payment API.

## Security

Provider identity comes from the authenticated session; revision filters by bid, request and provider IDs. Submission and revision reuse current verification, skill, moderation, token-version and expiry checks. Request locking serializes revision against acceptance and rechecks the deadline using the database clock. Acceptance reads the selected bid under that same request lock before copying terms. Existing participant authorization and relation-alignment checks protect booking/payment reads and writes. The migration also protects immutable terms from accidental direct database updates. No new private information appears in socket payloads, and no claims, dispute-resolution or Admin routes were added.

## Deployment and migration

Deploy during the normal migration window: additive table alterations and trigger creation take table locks. Review lock timing for a large production database. Back up according to the existing deployment runbook. From `Backend`, use the intended deployment database explicitly:

```sh
DATABASE_URL='<authorized-target-url>' npx prisma migrate deploy --config prisma7.config.ts
npx prisma generate --config prisma7.config.ts
npx prisma validate --config prisma7.config.ts
```

Apply the migration and regenerate before serving the updated application. Do not use `db push`, reset a development database, or backfill historical bookings from current bids. This migration is atomic and does not delete or rewrite existing business fields. Rollback needs a reviewed deployment plan because removing the new columns would discard accepted warranty terms.

Verification used a new PostgreSQL 18 cluster under `/tmp/fixly-warranty-pg`, port 55439, with disposable databases only. All 43 migrations applied to a fresh database. The populated upgrade test reconstructed the preceding schema on a disposable copy, reapplied the new migration and compared every pre-existing bid, Job and Payment field. They were unchanged, and all historical warranty terms/timestamps defaulted to zero/null.

## Automated verification

Run backend tests sequentially: existing booking tests install temporary global failure triggers which can interfere with another suite sharing the same database.

```sh
# Backend: set the existing FIXLY_* test URLs to migrated disposable databases.
npx tsx --test --test-concurrency=1 test/providerBidValidation.test.js test/providerBidDatabase.test.js test/customerBidAcceptanceDatabase.test.js test/warranty.test.js test/warrantyDatabase.test.js test/warrantyMigration.test.js test/cashPaymentDatabase.test.js test/bookingDatabase.test.js

# Frontend/Fixly-Client
node --experimental-test-isolation=none --test test/bookings.test.js test/customerRequests.test.js test/providerEarnings.test.js test/warranty.test.js
node test/providerJobFeed.test.js
npm run build
```

`warrantyDatabase.test.js` uses `FIXLY_BOOKING_TEST_DATABASE_URL` with a database named `fixly_booking_test` or `fixly_booking_test_<suffix>`. The migration test requires `FIXLY_WARRANTY_MIGRATION_TEST_DATABASE_URL` named `fixly_warranty_migration_test` or with a suffix, populated from a migrated fixture database. It intentionally reconstructs schema on that disposable database; never point it at development data.

Results:

- Targeted real PostgreSQL and unit run: **63 passed, zero failures/skips**. Covers allowed durations, revisions, ownership/roles, REST offer comparison, immutable accepted terms, acceptance/revision races, both activation orders, concurrent completion and payment retries, simultaneous completion/payment, zero settlement, disagreements before/after activation, exact expiry boundaries, historical defaults and forced activation failure rolling back payment.
- Focused frontend: **107 passed, zero failures**. Provider flow suite: **36 passed, one unrelated existing route assertion failure**. The submission test now selects 30 days and verifies the actual POST body. New presentation tests verify Karachi dates and expiry boundaries; existing booking, offer and earnings suites pass.
- Full frontend: **411 of 415 passed**. Four existing assertions fail: header unread dot, provider dashboard route syntax, password recovery route syntax, and My Bids route syntax. Those assertions concern unchanged navigation/routing code and remain unchanged.
- Broader PostgreSQL evidence/review run exposed existing fixture failures: those suites insert an accepted bid in a separate transaction before creating its Job, violating the existing deferred `Inconsistent booking commitment` constraint. The failure was independently reproduced against the preceding schema, before applying the warranty migration. They remain unchanged. Final broad run: **63 of 79 passed**, with **16 failures** (14 existing failing subtests plus their two parent suites), zero skips.
- Prisma generation and validation passed. Changed frontend source lint passed using repository configuration. Changed backend and test JavaScript lint passed with ESLint recommended Node globals and `ignoreRestSiblings` (the existing booking serializer intentionally omits customer identity). Production build passed with the existing large-chunk warning. Backend runs also emit an existing `pg` concurrent-query deprecation warning.

## Limitations and deferred acceptance

Detailed manual browser/device acceptance remains deferred. Claims, revisits, repair tracking, dispute resolution, Admin changes, external services and non-cash settlement activation are outside scope. No expiry worker or status mutation is needed. An unresolved payment concern blocks activation; a future resolution workflow must use the same booking lock and activation evaluator when it resolves the final blocking concern. No such resolution workflow exists in this increment. Existing process-local real-time scaling limitations still apply. The development database still needs an authorized deployment migration before running this feature there.
