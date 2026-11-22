# Customer Bid Acceptance Architecture Audit

## 1. Executive Summary

Fixly can store bids, display them in Compare Offers, and read recorded bookings through completed history. Customer selection and booking creation have no application write path. The booking record is `Job`. Recommend one backend transaction for acceptance and creation of a confirmed Job, with customer UI integration in a later increment. Add a partial unique index for one ACCEPTED bid per request after checking existing data. Confirm the product decisions below before implementation.

## 2. Current Architecture

- Express mounts customer request routes at `/api/repair-requests`. `Backend/src/routes/repairRequestRoutes.js` exposes request creation, submission, cancellation, and reads, including offers. Provider bid submission and read routes live under `/api/provider`.
- Prisma backs PostgreSQL reads and writes. Customer acceptance should share the request lock already used by `cancelRepairRequest`, `submitProviderBid`, and `sendMessage`, and follow the same request-first order.
- References reviewed include the provider bidding audit, submission API, submission UI, My Bids and verification policy documents, plus `Backend/docs/customer-request-read-api.md`, `Backend/docs/pre-bid-messaging.md`, backend notes on database, repair requests, offers and completed history, and frontend request and offers notes.
- The original bidding audit and backend offers notes predate provider bid submission. The older audit describes required ETA and no duplicate pending constraint. Current schema and migration allow a null ETA and enforce pending-bid uniqueness. Older request documentation also predates the cancellation API and client-derived Expired Requests grouping. Current routes, migrations and read services govern these findings.

## 3. Relevant Prisma Models and Relationships

| Model | Prisma relationship | PostgreSQL enforcement in checked-in migrations |
| --- | --- | --- |
| `RepairRequest` | Belongs to customer `User` and category. Has many bids and an optional Job. | Required customer and category foreign keys. Job uniqueness is on the Job side. |
| `Bid` | Belongs to its request and `ProviderProfile`. Optional inverse Job. Customer ownership follows the request. | Required request and provider FKs. Request and provider indexes. Partial unique index on `(requestId, providerId)` for PENDING introduced by `20261121000000_guard_active_provider_bids`. No unique index for ACCEPTED. |
| `Job` | The booking record. References a request, selected bid, customer user and provider profile. Defaults to CONFIRMED with `confirmedAt`. | Separate required FKs and unique keys on `requestId` and `acceptedBidId` from `20261007125228_add_repair_requests`. One Job per request and one Job per selected bid. Each Job references exactly one bid. |
| `ProviderProfile` and `CustomerProfile` | Both use their user ID as primary key and FK to `User`. Bids and jobs use ProviderProfile. Job and request customer IDs point to User. | Profiles enforce a one-to-one user link. Individual FKs do not establish that the Job customer owns its request or that the user has the expected role. |
| `Payment` and `Commission` | Optional Job payment with amount and CASH/WALLET method. Optional payment commission. | Unique payment per Job and commission per Payment, with FKs. Payment starts PENDING when a row is created. No payment row is required for a Job. |

There is no separate `Booking` model. A Job requires a bid reference, but a PENDING, REJECTED, or WITHDRAWN bid can satisfy the current FK. The schema also permits a Job whose selected bid has a different request or provider, a Job with a mismatched customer, and ACCEPTED bids with no Job or multiple ACCEPTED bids on one request. These are permitted shapes, not confirmed records in an operational database. The existing Job unique keys prevent duplicate bookings for the same request or selected bid, with no guarantee on the number of ACCEPTED bid rows.

The cancellation migration `20261120000100_guard_cancelled_repair_requests` guards bid inserts/updates and Job inserts or updates of `requestId` or `acceptedBidId`. Its triggers lock the affected old/new request rows and reject cancelled parents. A separate trigger prevents leaving CANCELLED. The Job guard checks its request ID, so the guard alone cannot catch a mismatched selected bid pointing to a different request.

## 4. Bid and Request Lifecycle

- `BidStatus` contains PENDING, ACCEPTED, REJECTED, and WITHDRAWN. The submission endpoint explicitly writes PENDING. The others represent selection, rejection, and withdrawal in stored data. No application path changes these statuses after submission. No competing-bid updates run.
- `RequestStatus` contains DRAFT, OPEN, BIDDING_CLOSED, CONFIRMED, IN_PROGRESS, COMPLETED, CANCELLED and EXPIRED. Final submission changes an active DRAFT to OPEN and sets the deadline. Normal requests receive 48 hours, and emergency requests use the configured 15–30 minute window. Stale draft paths can persist EXPIRED. There is no bidding-deadline worker that writes EXPIRED or BIDDING_CLOSED for submitted requests.
- Bid submission requires OPEN and a non-null future deadline, checks current accepted-bid and Job state after locking the request, and uses a fresh PostgreSQL clock at insertion. Discovery can show legacy null-deadline requests. Customer reads preserve the stored status, while `customerRequests.js` groups elapsed unbooked OPEN or BIDDING_CLOSED requests into Expired. A pending bid can remain PENDING after the deadline or cancellation.
- Cancellation uses `canCancelRequest` under a Read Committed request lock. It allows OPEN with no accepted bid or Job and a future or null deadline. At or after a non-null deadline, cancellation is unavailable. A pending bid does not block cancellation. Cancellation preserves offer history and supports an already-cancelled replay where no booking or accepted bid exists.
- Neither request nor Job has BOOKED as an enum value. Job states are CONFIRMED, IN_PROGRESS, COMPLETED and DISPUTED. Request and Job status are separate, and current constraints allow them to differ. Acceptance after the deadline and acceptance of legacy null-deadline requests have no implemented policy. Submission and cancellation rules are evidence for their own operations only.

## 5. Existing Booking Implementation

**Classification C for creation.** The Job schema and constraints represent a booking, but no mounted booking creation route, controller, service, acceptance path, or application Job status transition was found. Existing functionality consumes recorded Jobs. Completed history requires a COMPLETED request and a COMPLETED Job owned by the same customer with a completion timestamp. It reads optional payment, rating, and warranty without treating the bid price as payment. The customer tracking, payment and rating views are prototype scaffolding. CASH and WALLET exist in the schema, with no booking-linked payment or cash write path identified.

Booking fixtures in `providerBidDatabase.test.js` and `repairRequestCancellationDatabase.test.js` write directly to Prisma to test the interaction with bids and cancellation. The messaging suite exercises post-booking authorization. `assertCanSendMessage` uses the actual Job's customer/provider IDs to restrict sends to the matching open conversation. Existing non-selected conversations remain readable by participants. Accepting a bid without a Job would not trigger this routing. No creation service can currently be reused. The minimum new write is the Job record and coordinated bid/request state changes.

## 6. Compare Offers Integration

`GET /api/repair-requests/:requestId/offers` uses customer role and owner-scoped request lookup. In a Repeatable Read transaction it returns request status, deadline, deadline-passed flag, actual Job presence, and paginated PENDING, ACCEPTED and REJECTED bids. DRAFT yields empty offers and WITHDRAWN rows are excluded. Offers include exact PKR price, ETA, note, bid status and timestamp, and safe provider name, photo, marketplace verification, approved category names, completed jobs and rating summary. The distinct bid ID survives `offerPresentation` and is selected using bid, request and owner state. It differs from the provider ID.

`CustomerRequestsPage.jsx` uses `repairRequestApi.js` and a validated paginated loader. Offer cards show price, status and provider summary. Detail adds ETA and proposal. Elapsed, cancelled and booked requests retain readable offers, subject to request navigation and ownership. The Choose This Provider button is disabled and points to `unsupportedAction`. No acceptance client exists.

After the backend ships, add one authenticated request helper and connect the existing action to it. Use the selected bid ID, keep historical viewing separate from eligibility, confirm the selected quote, guard against repeat clicks, and refresh request/offers on success or conflict. Show committed confirmation from the server. Any UI eligibility hint must follow the approved acceptance policy or use a server capability field if existing read fields are insufficient. Preserve owner-scoped state, existing error handling and cancellation behavior. Keep tracking, cash/payment and rating outside this increment.

## 7. Authentication and Authorization

Reuse `requireAuth` and `requireRole("CUSTOMER")` plus the cancellation service's locked ownership pattern. Validate both UUIDs and resolve the customer from `req.user.id`. Lock the request by ID and customer ID, then find the bid by ID and request ID. Derive Job provider from the selected bid and customer from the locked request. A provider session cannot call this operation. An unknown or foreign request, or a bid outside the owned request, gets a safe 404 without identifying its owner or existence elsewhere. Check bid and request eligibility inside the transaction. Provider verification at acceptance time needs its own decision. No current write contract defines it.

## 8. Concurrency and Transaction Risks

Use one Read Committed transaction. Lock the owned request with `FOR UPDATE` before reading mutable state or changing bids. Re-read request, Job and accepted-bid state after any wait. Guard the selected bid update by request ID and PENDING status and require exactly one affected row. Use request-first lock order across all lifecycle writers. The cancellation triggers remain a backstop, and current Job unique keys plus a proposed ACCEPTED index protect concurrent or alternative write paths.

| Scenario | Required behavior and response | Verification |
| --- | --- | --- |
| A. Concurrent selection of different bids | Serialize on the request row. The winner commits one Job and one ACCEPTED bid. The loser re-reads under lock and returns 409. The Job and ACCEPTED uniqueness constraints provide a second line of enforcement. | Queue two separate transactions and assert one commit and one controlled conflict, with one winning Job and bid. |
| B. Same bid double click or timeout retry | After locking and checking ownership, return the existing Job with 200 when its parties and selected bid match the already committed, consistent outcome. Handle replay before fresh deadline/state checks. A different selection or inconsistent state returns 409. No extra idempotency table is needed for that contract. | Concurrent same-bid calls and replay after deadline return the same IDs and create one Job. |
| C. Acceptance versus cancellation | Both take the same request lock. If cancellation wins, selection sees CANCELLED and returns 409. If acceptance wins, cancellation sees the confirmed/accepted state and returns 409. | Hold and release the request lock to force each ordering. Assert preserved bids and the correct final request and Job state. |
| D. Acceptance versus a new bid | Submission already takes the request lock and rechecks Job and ACCEPTED state. If acceptance commits first, queued submission returns 409. If submission commits first, its row is included in any approved competing-bid update. | Run both commit orders and verify the resulting bid statuses and that no late pending insert occurs after booking. |
| E. Acceptance near the deadline | Apply the approved acceptance policy against a fresh database clock after lock waits. Under the recommended initial cutoff, compare strictly greater than the cutoff in the guarded decision write and return 409 at equality or later. Use `clock_timestamp()` with the same UTC convention as bid submission. | Cover future, equality, elapsed, queued-across-deadline, legacy null and any approved post-deadline window. |
| F. Failure during write | Update the selected bid, create Job, update request and apply any approved competing-bid transitions inside the same transaction. If any step fails, roll the entire set back. Map known conflicts safely and return a generic error for an unexpected failure. | Inject a failure after marking the bid and after creating Job. Check all state, including competing offers, rolls back. |
| G. Existing ACCEPTED bid | An internally consistent booking for the same bid is a replay. A different winner or orphan/mismatched state returns safe 409 and requires investigation. Never create a second or use a new acceptance to repair legacy state. | Seed orphaned, mismatched and competing outcomes and test controlled responses. Direct writes should verify the new partial index. |

Direct updates to Bid rows can acquire the row lock before their trigger asks for the request lock. Review alternate writer ordering and handle database deadlock/serialization failures with bounded retries where safe. A retry must restart the transaction and recheck the deadline, ownership, and all lifecycle state. A failed transaction must never be reported as success.

## 9. Architecture Options

| Option | Advantages | Drawbacks, consistency and schema |
| --- | --- | --- |
| A. ACCEPTED bid only | A small write with no Job creation dependency. | An accepted bid blocks new bids and cancellation, while Job-based messaging and booking reads still see no booking. Requires an explicit recovery contract for stranded states. Current enum can represent the state, but existing consumers interpret it inconsistently. |
| B. Atomic acceptance and Job creation | Keeps the selected bid, confirmed request, booking, and messaging semantics aligned. Retry can use existing Job uniqueness. | Requires the transaction, data preflight, and concurrency tests up front. Reuses Job and current states. A partial ACCEPTED index adds the missing winner invariant. |
| C. Provisional selection and later booking | Fits a future need for provider confirmation, scheduling, or authorization before commitment. | Current states cannot express a reservation clearly. Would need a state or model, expiry and release policy, retries, and recovery. Existing request/cancellation/chat consumers would need new rules. |

## 10. Recommended Approach

Choose B. Make acceptance and Job creation one atomic backend operation even if frontend work is split. In the locked transaction, verify an owned eligible request and a PENDING bid on that request, handle any valid replay, transition the winner to ACCEPTED, create its CONFIRMED Job with the verified parties, and set `RepairRequest.status = CONFIRMED`. Apply competing-bid transitions only if approved. Return success after commit. Leave payment, appointment, notification, and subsequent job transitions to separately defined features.

## 11. Required Schema Changes

- **Recommended minimum database change.** Add a SQL migration for a unique index on `"Bid" ("requestId") WHERE "status" = 'ACCEPTED'`. The existing PENDING index addresses a different invariant. Retain `Job_requestId_key`, `Job_acceptedBidId_key`, the existing FKs, and cancelled-request guards. No new table or status is required.
- **Preflight before enabling writes.** On an authorized target, use a read-only audit for duplicate ACCEPTED rows per request, accepted bids without Jobs, Jobs pointing to non-accepted or cross-request/provider bids, Jobs whose customer differs from request owner, cancelled requests with Jobs or accepted bids, and unexpected request/Job status combinations. Compare existing invariants with fixture assumptions. Duplicates block the new index. Other anomalies need explicit reconciliation or a defined fail-closed path before release. No blanket backfill or automatic mutation is proposed.
- **Migration order.** Review the preflight findings, resolve any duplicate winner groups with approved data handling, apply the unique index using a deployment approach suitable for table size and write availability, verify the index and privileges, then enable the endpoint. The migration should fail on remaining duplicate winners. Existing valid rows need no backfill.
- **Cross-row consistency.** The minimum transaction enforces selected bid/request/provider alignment, customer ownership, accepted status and confirmed Job together for this application writer. If database guarantees across other writers are required, evaluate composite FKs from Job `(acceptedBidId, requestId, providerId)` to Bid `(id, requestId, providerId)` and Job `(requestId, customerId)` to RepairRequest `(id, customerId)`. They require matching unique targets, validation of old rows and Prisma relation review. Composite FKs alone do not ensure ACCEPTED status or a Job for every accepted bid. A deferred constraint trigger or equivalent invariant is a separate decision. Avoid adding it without auditing direct writers and fixtures, including tests that intentionally create a Job against a pending bid.

## 12. Proposed API Contract

**Proposed** `POST /api/repair-requests/:requestId/offers/:bidId/accept`, adjacent to the existing customer offers route. Require existing customer cookie or Bearer authentication. Both path parameters are UUIDs. No request body is required. Reject unsupported client-owned fields such as price, provider, customer or status.

- `201 Created` on first commit and `200 OK` for a consistent same-bid replay. Return `{ request: { id, status }, bid: { id, status }, job: { id, status, confirmedAt } }`. Replay returns the existing identifiers and recorded state and never regresses a progressed Job.
- `400` malformed identifiers or invalid input, `401` invalid or missing session, `403` wrong role, `404` unknown/foreign request or bid that cannot be found under that request.
- `409` for closed or cancelled request, ineligible bid, different winner, or inconsistent recorded outcome. Use safe `{ message }` responses. On a retriable concurrency failure, retry internally with fresh checks within a bounded policy or return a safe retryable error. A repeated request must remain safe after an uncertain response.

## 13. Product Decisions Requiring Approval

| Decision | Current behavior and tradeoff | Recommended default for approval |
| --- | --- | --- |
| Accept after deadline or on BIDDING_CLOSED | Offers remain visible. No acceptance window exists. Post-close hiring supports comparison after collection but needs an explicit selection window and clear expired-state UI. | Start with OPEN and a non-null future deadline. Reject legacy null deadlines initially. Approve a separate window explicitly if needed. |
| Competing pending offers | No automatic transitions. Leaving them pending preserves original state but confuses providers after a winner is chosen. | Mark remaining PENDING bids REJECTED atomically if the product treats selection as rejection. Preserve all rows and other terminal statuses. |
| Booking timing | No booking write. Delaying Job creation leaves existing chat and booking checks with incompatible signals. | Create the CONFIRMED Job in the same transaction. |
| Same-bid repeat | No acceptance action exists. Returning the existing committed result supports safe retries after network loss. | Return 200 with the existing consistent outcome. |
| Cancellation after acceptance | Existing request cancellation rejects an accepted bid or Job. | Preserve this behavior. Any post-booking cancellation requires a separate policy. |
| Provider notification | My Bids shows persisted status at read time. Enum support for BID_ACCEPTED is not delivery behavior. | Use status tracking initially. Add notifications only with an approved delivery and retry contract. |
| Historical offers after booking | Owner offers and My Bids already preserve eligible historical views. | Preserve history and show persisted states. Keep selection controls unavailable once booked. |
| Recheck provider eligibility | Submission checks the active profile and skill policy. No selection-time rule exists. Rechecking avoids booking a newly ineligible provider but can invalidate visible offers. | Decide explicitly before coding. If required, reuse the approved policy in the backend and account for concurrent revocation. |

## 14. Implementation Plan

1. Obtain approval for the acceptance window, competing-bid outcomes, booking timing, replay, post-booking cancellation, notifications, history, and provider revalidation.
2. Run the read-only integrity preflight, reconcile approved exceptions, and plan the ACCEPTED unique index. Exercise the migration on a disposable migrated database.
3. Implement the owned, locked acceptance and Job transaction behind the existing customer router. Verify commit, replay, conflict and rollback behavior on PostgreSQL before exposing a customer control.
4. Connect Choose This Provider and refresh real booking/offer state. Verify My Bids, existing request cancellation and messaging permissions across separate accounts.

## 15. Suggested Automated Tests

- HTTP validation and session/role boundaries, foreign request or cross-request bid concealment, eligible PENDING selection, all terminal statuses, each deadline edge and every approved legacy case.
- Disposable PostgreSQL tests for all seven concurrency scenarios, partial index migration against clean and duplicate data, rollback and invariant checks. Use separate connections and explicit lock coordination. Assert consistent identifiers, parties and persisted states.
- Regress `providerBidDatabase.test.js`, `repairRequestCancellationDatabase.test.js`, `preBidMessaging.test.js`, `customerOffers.test.js`, and `completedHistory.test.js`. Verify selected and unselected conversation behavior through REST and Socket.IO, historical quote visibility, and completed history's handling of absent payment.
- Future customer UI tests should cover selected bid ID payload, double clicks, expired/stale views, safe conflicts and committed success. Verify provider My Bids reflects updated persisted status after refresh.

## 16. Known Risks and Limitations

This is a source, migration and test inspection. No database was queried, no migrations or tests were run, and deployed constraints and legacy records are unverified. Approved product behavior may change the proposed deadline or transitions. External writers can still bypass cross-row application guarantees unless stronger database constraints are approved. Payment, scheduling, Job progression and notifications need distinct contracts. The transaction must preserve messaging privacy and the existing cancellation guard.
