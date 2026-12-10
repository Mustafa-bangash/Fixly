# Customer Bid Acceptance Backend

Warranty offering and activation is now integrated. See [Warranty offering and activation](warranty-offering-activation.md) for optional bid terms, pending-bid revision, immutable booking terms and transactional completion/payment activation. This guide’s earlier scope deferrals are superseded for that increment.

## 1. Feature Overview

A customer can accept one offer for an owned repair request. Fixly selects the bid, creates the confirmed Job, and confirms the request in one PostgreSQL transaction.

## 2. Scope

This increment adds the customer API, an accepted-bid uniqueness guard, and provider status metadata. The Compare Offers action and provider status presentation remain frontend work. Booking management, booking cancellation, payments, and notifications are deferred.

## 3. Approved Business Rules

- The request must be OPEN or BIDDING_CLOSED with a recorded bidding deadline. Acceptance can occur before, at, or after that deadline. An actual EXPIRED or other terminal state blocks acceptance. Legacy null deadlines are ineligible.
- The selected bid must be PENDING on the request. The selected provider must satisfy the same active eligibility policy used when submitting bids.
- The winner becomes ACCEPTED. Other PENDING bids on the request become REJECTED. Earlier terminal bids remain as stored.
- A consistent same-bid retry returns the existing result. Selecting a different bid after confirmation is a conflict.
- Confirmed jobs cannot be cancelled through the existing pre-booking request cancellation endpoint. Historic offers remain readable.

The post-deadline rule supersedes the initial recommendation in the architecture audit. New bid submission keeps its own deadline cutoff.

## 4. Authentication and Authorization

The mounted route uses `requireAuth` and `requireRole("CUSTOMER")`. The service gets the customer ID from `req.user.id` and locks only an owned request. It finds the bid by both IDs and uses its persisted provider ID. Provider role, account verification, profile, and exact matching category skill are revalidated under shared locks. Strict mode requires marketplace verification and an APPROVED skill. Exact environment value `false` preserves the existing relaxed PENDING-or-APPROVED policy.

## 5. Acceptance Endpoint

**POST** `/api/repair-requests/:requestId/offers/:bidId/accept`

Both IDs are UUIDs. Use a customer session cookie or Bearer token. The route accepts an empty body or an empty JSON object. Query parameters and nonempty JSON fields are rejected.

## 6. Request and Response Examples

Send `POST /api/repair-requests/<request-id>/offers/<bid-id>/accept` with `{}` or no body.

```json
{
  "message": "Provider selected successfully.",
  "request": { "id": "<request-id>", "status": "CONFIRMED" },
  "acceptedBid": { "id": "<bid-id>", "status": "ACCEPTED" },
  "job": { "id": "<job-id>", "status": "CONFIRMED", "confirmedAt": "2026-11-21T01:00:00.000Z" }
}
```

The above is returned with 201 on first commit and 200 on a consistent replay.

## 7. Transaction Boundaries

`acceptCustomerBid` uses a single Read Committed transaction. It checks current request, bid and booking state, handles replays, validates the provider, conditionally marks the selected bid ACCEPTED, rejects remaining pending bids, creates the Job, and confirms the request. The transaction rolls all state changes back if any write fails. The controller responds after the transaction commits.

## 8. Row Locking and Concurrency

The owned request row is locked with `FOR UPDATE` before any mutable state is read. Acceptance shares the request-first order used by cancellation and bid submission. After acquiring the lock, the operation sees any committed cancellation, accepted bid or Job. Provider account, profile and skill rows are held with shared locks until commit. The race with deadline passage intentionally differs from bid submission. Deadline passage alone does not make a still-eligible request unselectable.

## 9. Database Constraints and Migrations

`Backend/prisma/migrations/20261121010000_guard_accepted_bid_per_request/migration.sql` adds `Bid_one_accepted_per_request`, a unique index on `requestId` for ACCEPTED bids. The migration locks out bid writes during the duplicate check and index build. Duplicate winners abort the migration with an actionable error and preserve all rows. Existing Job unique keys on request ID and accepted bid ID and the cancelled-request guards remain in use.

Before deployment, run this read-only preflight on the authorized target and resolve any returned groups by review. Apply the migration before serving the endpoint.

```sql
SELECT "requestId", count(*) AS accepted_count
FROM "Bid"
WHERE status = 'ACCEPTED'
GROUP BY "requestId"
HAVING count(*) > 1;
```

Also review orphaned ACCEPTED bids, booked or cancelled request state inconsistencies, and Job party or selected-bid mismatches using the checks described in the architecture audit. The index migration needs no backfill and only detects duplicate accepted bids. Other anomalies are not rewritten.

## 10. Bid and Request Status Transitions

| Record | Change |
| --- | --- |
| Selected bid | PENDING → ACCEPTED |
| Other pending bids on this request | PENDING → REJECTED |
| Request | OPEN or BIDDING_CLOSED → CONFIRMED |
| Job | New CONFIRMED row |

No deadline is created or modified. Provider My Bids and customer offer reads expose the persisted transitions.

## 11. Job Creation and Consistency

The Job references the request, selected bid, request owner, and stored bid provider. The acceptance service fails closed on a conflicting or inconsistent existing outcome, including a Job on another request that references a bid from this request. PostgreSQL guarantees valid foreign-key targets and uniqueness. Full cross-row party and status alignment is enforced by this transaction for application writes. Independent existing foreign keys do not enforce that alignment for external writers.

## 12. Provider-Facing Status Mapping

Provider My Bids list and detail preserve `status` and add `statusLabel` and nullable `statusMessage`. With a consistent CONFIRMED request and Job, the selected ACCEPTED bid returns **Job Won** and “Congratulations! The customer selected your offer.” A REJECTED bid whose request has such a Job selecting a different provider returns **Job Awarded to Another Provider** and “The customer selected another provider for this job. Better luck next time! Explore more available jobs.” Other rows return their plain status label and null message. The schema does not store rejection reasons. The contextual label identifies the confirmed outcome, while preserving the bid's recorded status. No provider UI was changed.

## 13. Error Handling and Idempotency

| HTTP | Result |
| --- | --- |
| 201 | Provider selected and new Job committed |
| 200 | Same bid already has the consistent confirmed outcome. IDs and timestamp are unchanged. |
| 400 | Invalid IDs, JSON fields, or query parameters |
| 401 | Invalid or missing session under existing auth rules |
| 403 | Authenticated caller has the wrong role |
| 404 | Request is unavailable to the caller or the bid is absent from that request |
| 409 | Request or bid ineligible, conflicting or inconsistent selection, or known database contention |
| 500 | Unexpected error with a generic message |

Replay precedes fresh eligibility checks. Revocation after a successful booking does not invalidate a replay. Replay requires the confirmed request and Job to match the accepted bid and parties and the request to have no competing pending bids.

## 14. Security and Privacy

The API takes no caller-supplied identity, quote, or status. Responses contain only the request, bid and job identifiers, statuses, and confirmation time. Provider reads expose no winning provider ID or attributes to competitors. Messaging keeps existing Job-based participant rules and pre-booking privacy enforcement.

## 15. Files Changed

- `Backend/src/controllers/repairRequestController.js`
- `Backend/src/routes/repairRequestRoutes.js`
- `Backend/src/services/customerBidAcceptanceService.js`
- `Backend/src/services/providerBidService.js`
- `Backend/src/services/providerRequestEligibility.js`
- `Backend/src/services/providerBidReadService.js`
- `Backend/prisma/migrations/20261121010000_guard_accepted_bid_per_request/migration.sql`
- `Backend/test/customerBidAcceptanceDatabase.test.js`
- `docs/development/customer-bid-acceptance-backend.md`

## 16. Automated Tests

The opt-in PostgreSQL suite uses `FIXLY_ACCEPTANCE_TEST_DATABASE_URL` for a migrated disposable database named `fixly_acceptance_test`. It exercises real HTTP and database writes, privacy, rejection mapping, historical reads, strict and relaxed eligibility, commits, replay, simultaneous selections, cancellation and submission lock order, deadline passage versus persisted expiration, provider revocation and Job insert rollback. A separate duplicate-data fixture verifies migration abort and preservation.

- From `Backend/`, `./node_modules/.bin/tsx --test --test-concurrency=4 test/*.test.js` ran 280 tests with all database URLs pointed at disposable PostgreSQL. It passed 274, failed six, and skipped zero. All 11 new acceptance integration cases and the existing bid, cancellation, offers, and messaging cases passed.
- All six failures reproduced in `test/profile.test.js` alone (25 passed, six failed). Profile tests mock the root Prisma user methods, while profile updates use the transaction client and do not find the mock users, returning 404. The profile files are unchanged.
- The migration applied to three disposable databases. On a separate fixture with duplicate accepted bids it aborted, preserved all three rows and left no index. Syntax checks and targeted lint passed.

## 17. Manual Postman Testing

Manual Postman testing is pending. Use a migrated development database with an owned request and two eligible pending bids.

1. Sign in with `POST /api/auth/customer/login`. Use the cookie for `GET /api/repair-requests/<request-id>/offers` and take the two bid IDs.
2. POST the acceptance URL for one bid. Expect 201, ACCEPTED and a confirmed Job ID. Refetch offers and confirm `hasJob: true` and REJECTED on the competing offer. If needed, verify the Job in a read-only database session by filtering on its returned ID.
3. Repeat the same request and expect 200 with the same IDs. Submit the other bid and expect 409. Try the original URL as another customer and as a provider and expect 404 and 403 respectively.
4. Attempt pre-booking cancellation and a new bid submission. Expect 409 for an otherwise eligible provider. Check the winner and competing providers' `GET /api/provider/bids` or `GET /api/provider/bids/<bid-id>` responses for their own stored status and contextual label.
5. Verify historical offers are still readable. Use a request with a passed deadline that remains OPEN or BIDDING_CLOSED and confirm acceptance still works. Verify an EXPIRED request and a null deadline return 409.

## 18. Known Limitations

The provider outcome message is API metadata until frontend integration. The current replay contract covers confirmed outcomes. Future Job progression will need its own replay compatibility decision. Deployed database anomalies were not audited. No production migration was run.

## 19. Next Increment

Connect the Customer Compare Offers acceptance action to this API after review and manual verification.
