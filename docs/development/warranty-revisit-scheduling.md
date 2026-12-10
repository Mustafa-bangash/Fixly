# Warranty revisit scheduling — Increment 3

Increment 4 adds [full warranty repair tracking](warranty-repair-tracking.md). A confirmed appointment now starts a separate claim-linked journey; scheduling is frozen once travel starts, and withdrawal also stops tracking. Increment 5 adds [warranty dispute escalation](warranty-dispute-escalation.md), retaining and freezing pending/confirmed scheduling history under dispute. The implementation and verification below describe Increment 3 at completion.

Implemented 10 December 2026 on the existing `feature/warranty-offering-activation` branch. `.git/HEAD` was read directly before implementation and checked again afterwards; no Git commands were executed. The development database was not migrated, reset or modified.

## Business rules

Scheduling is available only for managed claims with `workflowStatus = ACCEPTED`. The original customer and assigned provider may each propose a future appointment. The proposal itself records the proposer's agreement; the appointment becomes confirmed only when the other participant explicitly accepts that exact proposal. Neither participant may accept, reject or counter their own proposal.

Only one pending proposal is allowed per claim. The recipient may reject it or counter with a different future time. Countering ends the previous pending proposal and creates a new pending proposal owned by the countering participant. The original proposer must then respond. Rejection ends that proposal without closing or rejecting the warranty claim. Either participant may submit a fresh proposal once no pending proposal remains.

Rescheduling follows the same process. The existing confirmed appointment remains in effect while a replacement proposal is pending, rejected or countered. Only acceptance of a replacement marks the former appointment as replaced and confirms the new one, in the same transaction. There can be at most one confirmed appointment per claim. History retains every proposal and its outcome.

The server requires a proposed time strictly after the PostgreSQL clock, both when proposing/countering and when accepting. Equal or past times cannot be newly agreed. Pending proposals whose time has elapsed remain visible; the recipient may reject or counter them. They do not automatically disappear or confirm. An elapsed pending proposal still prevents another simultaneous proposal.

Accepted claims remain schedulable after the original warranty expires. Scheduling does not consult current warranty expiry or extend it. Original claim eligibility remains the responsibility of the existing claim submission lifecycle.

Existing withdrawal rules are preserved: the customer can withdraw submitted, accepted or unacknowledged rejected claims before repair starts. Withdrawal atomically cancels pending scheduling proposals and any confirmed revisit appointment, preserving their historical rows. Replaying old scheduling commands after withdrawal never recreates a proposal or appointment. Scheduling is unavailable for historical unmapped claims, submitted/rejected/closed/withdrawn claims, or reserved repair-started/escalated states. Acceptance of a time does not start a repair or change claim status.

No scheduling operation updates the original booking, request, bid, payment, cash settlement, earnings, review or warranty terms/expiry.

## REST APIs

Scheduling reuses the authenticated warranty routers:

- Customer base: `/api/customer/warranties`
- Provider base: `/api/provider/warranty-claims`

Both participants use the suffix `/:bookingId/claims/:claimId/revisit`.

| Method | Request | Result |
| --- | --- | --- |
| GET | Optional `page` and `limit` | Current pending proposal, confirmed appointment, eligibility, actor-specific actions, paginated history and serverNow. |
| POST | `{ "action": "propose", "appointmentAt": "2027-01-15T09:30:00.000Z" }` | Creates a pending proposal, including a proposed replacement for an existing appointment. |
| POST | `{ "action": "accept", "proposalId": "<UUID>" }` | Recipient confirms the pending future time; atomically replaces any previous confirmed appointment. |
| POST | `{ "action": "reject", "proposalId": "<UUID>" }` | Recipient rejects the pending proposal while preserving any confirmed appointment. |
| POST | `{ "action": "counter", "proposalId": "<UUID>", "appointmentAt": "2027-01-16T09:30:00.000Z" }` | Recipient ends that proposal and proposes a different future time. |

Every POST requires a UUID `Idempotency-Key` header and JSON content. Unexpected fields or query parameters are rejected. Appointment values must be valid ISO date/time strings including seconds and an explicit `Z` or numeric timezone offset; optional fractional seconds support up to millisecond precision. Calendar rollover, timezone-free dates and invalid times are rejected. Equivalent instants with different valid offsets normalize to the same UTC payload for idempotency.

GET pagination defaults to page 1 and limit 20, with a maximum limit of 100. History sorts by createdAt descending and ID descending. Pending and confirmed appointments are returned independently of the selected history page, so neither disappears when users browse older history.

Example read shape:

```json
{
  "schedule": {
    "eligible": true,
    "pending": {
      "id": "<proposal-UUID>",
      "appointmentAt": "2027-01-15T09:30:00.000Z",
      "proposerRole": "CUSTOMER",
      "status": "PENDING",
      "createdAt": "2026-12-10T10:00:00.000Z",
      "respondedAt": null,
      "finishedAt": null,
      "previousProposalId": null
    },
    "confirmed": null,
    "actions": ["accept", "reject", "counter"]
  },
  "history": [{
    "id": "<proposal-UUID>",
    "appointmentAt": "2027-01-15T09:30:00.000Z",
    "proposerRole": "CUSTOMER",
    "status": "PENDING",
    "createdAt": "2026-12-10T10:00:00.000Z",
    "respondedAt": null,
    "finishedAt": null,
    "previousProposalId": null
  }],
  "pagination": {"page": 1, "limit": 20, "total": 1, "totalPages": 1},
  "serverNow": "2026-12-10T10:00:00.000Z"
}
```

`actions` is authoritative for the caller: no pending proposal permits `propose`; a proposal's author waits; its recipient receives the available response actions, with acceptance omitted after the proposed instant has passed.

Mutation responses contain `{proposalId, replayed, schedule, serverNow}`. `proposalId` identifies the recorded result, including the newly created proposal for a counter. A replay returns that result ID and the **current** schedule, which may since have been replaced or cancelled.

Errors retain the existing `{message}` format: 400 malformed fields/key/calendar dates or a past proposed/countered time, 401 invalid/expired sessions, 403 wrong role or responding to one's own proposal, 404 inaccessible booking/claim, 409 ineligible/stale/already-pending proposals or conflicting idempotency content, and generic 500 for unverified infrastructure errors. Accepting an elapsed pending time returns 409. Existing write rate limits apply and may return 429.

## Schema changes and historical compatibility

Migration: `Backend/prisma/migrations/20261210020000_warranty_revisit_scheduling/migration.sql`.

The migration creates two tables and their indexes, foreign keys, checks and history-protection triggers. It does not add business columns to or rewrite historical warranty, claim, booking, payment or review records. Prisma adds only inverse relations on User and WarrantyClaim.

| Table | Purpose and fields |
| --- | --- |
| WarrantyRevisitProposal | Claim FK, proposer User FK and role snapshot, proposed appointment instant, status, createdAt, respondedAt, responder User FK, finishedAt, and optional unique self-reference to the proposal being countered. |
| WarrantyRevisitAction | Append-only successful-command ledger: claim, actor, UUID submissionKey, normalized payload hash, action, result proposal FK and createdAt. |

All appointment and audit timestamps are `TIMESTAMPTZ(3)`. UUID IDs are generated by Prisma, consistent with the existing application. Partial unique indexes enforce one `PENDING` and one `CONFIRMED` row per claim. The counter source is unique. Checks restrict status/role values, require future-relative-to-creation appointment times, validate response/end timestamp ordering, and prohibit self-confirmation.

Proposal identity, author, appointment time, creation timestamp and counter source cannot be edited. Row triggers allow only these transitions:

| From | Allowed next state |
| --- | --- |
| PENDING | CONFIRMED, REJECTED, COUNTERED, CANCELLED |
| CONFIRMED | REPLACED, CANCELLED |
| REJECTED, COUNTERED, REPLACED, CANCELLED | None |

A confirmed appointment retains its original acceptance timestamp and responder even after replacement or cancellation; finishedAt records when it ended. Pending cancellation records the withdrawing customer and cancellation instant. Proposal row deletion and command row updates/deletes are rejected by triggers. Foreign keys restrict deletion of referenced claims/users/proposals. These protections complement application transactions; direct owner-level SQL remains an administrative responsibility.

Legacy claims without managed workflowStatus are preserved read-only, even if legacy ClaimStatus is APPROVED. No appointment is inferred for historical records. Existing managed accepted claims begin with an empty schedule and can negotiate immediately. No duplicate Warranty records or new Job records are created.

## Implementation and transactional safety

`warrantyRevisitService.js` implements reads, strict instant validation and commands. `warrantyClaimService.js` exposes `withLockedWarrantyClaim`, reusing the existing request-first/Job-second lock order, booking alignment checks, provider moderation enforcement and in-transaction session validation. Both scheduling and withdrawal take that same boundary, so a concurrent acceptance, counter, new proposal or withdrawal observes committed lifecycle state after acquiring the locks.

A counter updates its source and inserts the replacement atomically. Acceptance replaces the previous confirmed appointment, confirms the pending proposal and records the command in one transaction. Any failure rolls the entire operation back. Withdrawal cancellation shares the claim mutation transaction; a failed withdrawal leaves scheduling intact. Uniqueness indexes provide a second concurrency safeguard.

Idempotency is scoped to `(claimId, actorId, submissionKey)`. Each successful command records its action, target and normalized UTC appointment hash. A same-key/same-payload retry returns replayed without reapplying lifecycle changes, including after subsequent replacement or withdrawal. Changed content conflicts. Failed transactions do not reserve a key. Stale proposal IDs cannot act on a later proposal; new-key attempts to respond to an already ended proposal conflict.

All scheduling writes use persisted claim status and server timestamps after locking. No warranty activation evaluator is invoked and no original service state is mutated.

## Interfaces and real-time behavior

`WarrantyRevisitSchedule.jsx` appears within managed accepted and withdrawn claim history in both My Warranties and provider Warranty Claims. It shows confirmed and pending times separately, who proposed the time, available actions, and paginated scheduling history. Waiting, no appointment, unavailable scheduling and network/server errors have explicit states. Controls are disabled during submission. Confirmed replacement negotiation is labelled so users can see their existing appointment remains valid.

The date/time input is explicitly labelled Asia/Karachi. `warrantyRevisit.js` resolves its wall time through Intl in that zone and sends an ISO UTC instant independently of the browser/device timezone. Existing claimDate formats all displayed times in Asia/Karachi. Server eligibility is authoritative; client clocks do not confirm an appointment.

The UI retains a command's key when retrying an uncertain response and rotates it when the submitted payload changes. Successful operations apply the returned current schedule and trigger a history refresh. Existing authenticated `warranty:changed` and `journey:changed` invalidations are published after committed writes through the shared route wrapper. Both participants refetch through existing socket, reconnect, foreground and polling reconciliation. No new socket namespace, location workflow, paid service or external scheduling provider was introduced.

## Security

Identity comes from the authenticated cookie/Bearer session, not the request body. Role and original Job participant scoping apply before returning schedules or changing them. Booking/request/accepted-bid alignment and claim/customer/warranty linkage are validated. User token version, verification, suspension/moderation policy and session expiry are rechecked for writes within the existing transaction boundary.

Only the other authorized participant can respond. The API accepts no proposer IDs, claim status, confirmed state, audit timestamps or original warranty dates. History responses expose proposer role rather than private user details. Reads remain private/no-store; all writes reuse per-user rate limiting and generic infrastructure error handling. Existing participant-only socket authorization is reused and sends booking IDs as invalidations, not schedule contents. REST reauthorizes every refetch.

## Deployment and migration instructions

Apply the migration before deploying code that reads schedules or cancels them on withdrawal, then regenerate Prisma. Use the normal backup/review process and explicitly select the intended authorized database target. From Backend:

```sh
DATABASE_URL='<authorized-target>' npx prisma migrate deploy --config prisma7.config.ts
npx prisma generate --config prisma7.config.ts
npx prisma validate --config prisma7.config.ts
```

The migration is transactional and creates new tables. Foreign-key installation takes normal metadata locks on referenced tables; plan the normal deployment window. No historical backfill, db push or development reset is needed. Rollback requires a reviewed data-preservation plan because negotiated appointments and the command ledger must be retained.

Verification used only the isolated PostgreSQL 18 server under `/tmp/fixly-claims-pg`, port 55441. `fixly_booking_test_revisit` was created fresh as UTF-8 and all **45 migrations** applied. `fixly_revisit_migration_test_upgrade` was copied from populated test data. The upgrade test removes only the new scheduling schema on that disposable copy to reconstruct Increment 2, inserts an unmapped historical claim, reapplies Increment 3 and compares all pre-existing records exactly.

Run from repository root with explicit disposable URLs:

```sh
FIXLY_BOOKING_TEST_DATABASE_URL='<disposable-booking-url>' Backend/node_modules/.bin/tsx --test --test-concurrency=1 Backend/test/warrantyRevisitDatabase.test.js Backend/test/warrantyClaimsDatabase.test.js Backend/test/warrantyDatabase.test.js Backend/test/warranty.test.js Backend/test/cashPaymentDatabase.test.js Backend/test/bookingDatabase.test.js
FIXLY_REVISIT_MIGRATION_TEST_DATABASE_URL='<populated-disposable-copy-url>' Backend/node_modules/.bin/tsx --test Backend/test/warrantyRevisitMigration.test.js
```

The booking URL guard requires `fixly_booking_test` or a suffixed variant. The migration test requires `fixly_revisit_migration_test_<suffix>` and reconstructs schema; **never target development or production**. Run backend database suites sequentially because failure-injection tests install temporary triggers.

From Frontend/Fixly-Client:

```sh
node --experimental-test-isolation=none --test test/warrantyRevisit.test.js test/warrantyClaims.test.js test/warranty.test.js test/bookings.test.js test/customerRequests.test.js test/providerEarnings.test.js
node --experimental-test-isolation=none --test test/*.test.js
npm run build
```

## Verification results

- **51 real PostgreSQL/unit tests passed, zero failures/skips** in the relevant combined revisit, claim, activation, cash-payment and booking suite. Revisit coverage includes acceptance eligibility, participant and REST authorization, session expiry/version, strict dates, proposal acceptance/rejection, both proposer roles, counter-proposals, rejected replacement preservation, accepted rescheduling, history pagination, duplicate/same-key/concurrent submissions, conflicting concurrent responses, database uniqueness, immutable history, withdrawal races and cancellation, elapsed proposals, post-expiry scheduling, historical read-only behavior and deferred-state guards.
- Forced database failures confirm acceptance rolls back replacement and withdrawal rolls back proposal/appointment cancellation. Original booking, bid, request, warranty, published review, cash payment/actions and provider earnings are unchanged across a complete rescheduling flow.
- Real authenticated Socket.IO integration verifies both participants receive scheduling invalidations and an unrelated customer does not.
- **Populated migration preservation: 1 passed.** Exact snapshots of User, ProviderProfile, RepairRequest, Bid, Job, Warranty, WarrantyClaim, Payment, CashPaymentAction, Rating and RepairEvidence are unchanged. New scheduling tables start empty and the pending/confirmed unique indexes exist.
- **Focused frontend: 118 passed.** Seven new tests exercise the actual scheduling component and conversion/request helpers: timezone-independent Karachi input, calendar validation, action payloads, retry keys, pending/confirmed display, counter/accept/reject controls, cancelled/history pagination, historical/withdrawn action suppression and elapsed proposal actions.
- **Full frontend: 422 passed, 4 pre-existing failures.** The same documented assertions remain for unread navigation dot, provider dashboard route syntax, password recovery route syntax and My Bids route syntax. They were left unchanged.
- Prisma generation and validation passed. Changed backend/test JS lint passed with ESLint recommended Node globals, including the new frontend test; changed frontend source lint passed with repository configuration. Production build passed with the existing large-chunk warning. PostgreSQL tests still emit the existing pg concurrent-query deprecation warning.

## Limitations and deferred acceptance

Detailed manual browser/device acceptance remains deferred. Socket and component behavior have automated coverage, but full interactive device acceptance has not been performed. Existing process-local socket delivery and polling fallback remain; there is no durable notification queue or external calendar synchronization.

This increment schedules appointments only. Live location, arrival, identity checks, revisit repair tracking/completion, dispute escalation and Admin Panel changes remain deferred. There is no automatic appointment completion, no automatic pending-proposal expiry and no separate appointment cancellation flow; claim withdrawal cancels outstanding scheduling. Accepted claims remain active under the existing lifecycle. Historical unmapped claims remain read-only. Deployment still requires applying the migration to the intended development/production target through the normal authorized process.
