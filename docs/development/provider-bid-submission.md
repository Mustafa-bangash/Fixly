# Provider Bid Submission API

Warranty offering and activation is now integrated. See [Warranty offering and activation](warranty-offering-activation.md) for optional bid terms, pending-bid revision, immutable booking terms and transactional completion/payment activation. This guide’s earlier scope deferrals are superseded for that increment.

## 1. Feature Overview

An eligible provider can submit a quote for an open repair request. Fixly saves it as a pending bid and the request owner can read it through the existing Compare Offers API.

## 2. Scope

This increment covers bid creation, eligibility, quote and privacy checks, and database uniqueness for active bids. Compare Offers can display a quote with no ETA. Provider submission UI, My Bids, editing, withdrawal, customer selection and booking creation are later work.

## 3. Business Rules

- A signed-in provider must have a verified user account, an existing `ProviderProfile`, and a skill for the exact request category. By default, the profile must be marketplace-verified and the skill `APPROVED`. Only `PROVIDER_BID_VERIFICATION_REQUIRED=false` permits an unverified profile and a `PENDING` or `APPROVED` matching skill. See the [verification policy](provider-bid-verification-policy.md). Geography is outside this increment.
- A request must be `OPEN`, have a non-null future deadline and have neither an accepted bid nor a booking. The deadline must be strictly later than the PostgreSQL cutoff. Legacy requests without a deadline reject bids. The write preserves the stored request status.
- `PENDING` is the active offer state. Only one pending bid per request and provider is allowed. `REJECTED` and `WITHDRAWN` are historical. An `ACCEPTED` bid blocks new submissions for the entire request.
- Quotes use PKR. `price` is a positive decimal string with up to 35 whole digits, at most two fractional digits, and no sign, exponent, grouping or whitespace. The largest value is 35 nines followed by `.99`. The existing PostgreSQL column is `DECIMAL(65,30)`.
- `note` is the required proposal, trimmed to 1–1,000 UTF-16 code units. It is stored as plain text, rendered as React text and checked by the existing pre-booking privacy policy. `etaMinutes` is optional. If supplied, it must be an integer from 1 through 2,147,483,647.
- New rows are always `PENDING`. Provider identity comes from the authenticated session, and the service and database set the remaining server-owned fields.

## 4. Existing Architecture Reused

- `Backend/src/middleware/authMiddleware.js` verifies signed cookies or Bearer JWTs, current user role, account verification and token version.
- `Backend/src/services/providerRequestEligibility.js` supplies UUID validation. The bid service checks the configured verification policy against `User`, `ProviderProfile` and `ProviderSkill`.
- `Backend/src/services/preBidMessagePolicy.js` supplies the proposal privacy rule. Cancellation and messaging provide the request-first locking pattern.
- `Backend/src/services/repairRequestService.js` already reads persisted offers and request bid counts. Its offer response emits plain decimal strings across the permitted bid price range. `Frontend/Fixly-Client/src/utils/customerRequests.js` accepts a null ETA and displays “Not provided.”

## 5. API Specification

**POST** `/api/provider/requests/:requestId/bids`

Use a provider session cookie or `Authorization: Bearer <provider-token>`. Send `Content-Type: application/json` and a repair request UUID in the path.

```json
{
  "price": "2500.00",
  "note": "I can inspect and replace the leaking valve."
}
```

Optional `etaMinutes` can be added as a JSON integer. Unknown fields are rejected, including client-supplied owner, status, currency and booking values.

**201 Created**

```json
{
  "bid": {
    "id": "7baea93a-ae05-4a09-83d3-168934ef3804",
    "requestId": "58e118f0-1495-442b-b6d8-d10ee5962b33",
    "providerId": "ae5747fa-4bb0-4e84-835f-af46a5b14be5",
    "price": "2500",
    "etaMinutes": null,
    "note": "I can inspect and replace the leaking valve.",
    "status": "PENDING",
    "createdAt": "2026-11-20T12:00:00.000Z"
  }
}
```

Prices serialize without insignificant trailing zeroes. Application errors use the existing `{"message":"..."}` shape.

| Status | Condition |
| --- | --- |
| 400 | Invalid UUID, bid fields, price, proposal, privacy or ETA |
| 401 | Missing, invalid or stale session, or unverified user account |
| 403 | Wrong role or provider ineligible under the configured verification policy |
| 404 | Request missing, or session refers to a deleted user under existing middleware behavior |
| 409 | Duplicate pending offer, non-OPEN request, expired or missing deadline, accepted bid or related job |
| 500 | Unexpected server failure with a generic message |

## 6. Backend Implementation

`Backend/src/routes/providerRequestRoutes.js` registers the POST with the provider auth middleware. `submitProviderBidController` in `Backend/src/controllers/providerRequestController.js` supplies the authenticated actor and uses the existing error handler.

`Backend/src/services/providerBidService.js` validates input before opening a Read Committed transaction. It locks and rereads the request, checks provider eligibility under shared locks, checks booking and accepted bid state, and inserts with a fresh UTC database clock. PostgreSQL determines whether the deadline predicate and the partial unique index allow insertion. The response uses only the returned bid fields.

## 7. Database and Migration

`Backend/prisma/migrations/20261121000000_guard_active_provider_bids/migration.sql` adds the partial unique index `Bid_one_pending_per_request_provider` on `(requestId, providerId)` for `PENDING` rows. It drops the ETA column's NOT NULL constraint and keeps existing values. The `Bid` schema declares ETA optional. The partial index is defined in SQL.

Run the following read-only preflight on the target database before deployment. Use authorized database access.

```sql
SELECT "requestId", "providerId", count(*) AS pending_count
FROM "Bid"
WHERE status = 'PENDING'
GROUP BY "requestId", "providerId"
HAVING count(*) > 1;
```

Resolve any returned groups through a reviewed business decision before deploying. The migration independently checks under a table lock, aborts atomically if pending duplicates exist, and preserves every row. Duplicate historical offers do not block it. A failed deployment requires the normal Prisma failed-migration recovery process after investigation.

Apply the migration before serving the endpoint and regenerate the Prisma client. The migration locks out bid writes for the duration of the duplicate check and index build. Use normal deployment tooling with `prisma migrate deploy --config prisma7.config.ts` and `prisma generate --config prisma7.config.ts` from `Backend/`. Only disposable databases were migrated during development.

## 8. Security and Concurrency

- The request lock serializes submissions, cancellation and the existing guarded bid and job writes. If a pending bid commits first, the existing cancellation rule can preserve it in history. Booking and acceptance changes that commit first prevent the queued submission. A future acceptance service must also take the request lock first.
- PostgreSQL checks the deadline in the insert statement after lock waits. `clock_timestamp()` advances during the transaction. Transaction-start timestamps would permit stale eligibility.
- The partial index protects direct and concurrent pending writes. The insert handles a uniqueness conflict as a controlled 409. Different providers retain separate offers.
- Shared locks on account, profile and skill records keep verification and approval stable through commit. The service checks provider eligibility before returning request lifecycle details. The response has no customer data or verification documents.
- The shared privacy policy rejects phone and email data, contact links, off-platform contact instructions, and spoken phone digits. Submission creates no conversation and changes no messaging permissions.

## 9. Automated Testing

- `Backend/test/providerBidValidation.test.js` covers invalid identity, path, money, proposal, ETA, client-controlled fields and pre-booking privacy.
- `Backend/test/providerBidDatabase.test.js` covers the HTTP route, persistence, exact money, owner visibility and counts, roles, approval, lifecycle, history and duplicate protection. Coordinated PostgreSQL transactions exercise simultaneous submissions, both cancellation orderings, booking and acceptance races, deadline crossing, and skill revocation. Set `FIXLY_BID_TEST_DATABASE_URL` to a migrated disposable database named `fixly_bid_test` to enable this suite.
- `Backend/test/repairRequestCancellationDatabase.test.js` uses a second provider for the competing pending quote fixture. The existing cancellation behavior is exercised with the new index in place. `Frontend/Fixly-Client/test/customerRequests.test.js` covers the null ETA display.
- The migration was applied to fresh disposable databases. A separate database seeded with duplicate pending bids verified that migration failure rolls back without altering rows or the schema, and that it succeeds after a fixture-only resolution with duplicate historical offers still present.
- The original submission API backend run passed 217 tests with zero failures or skips, including four new validation tests, nine bid integration cases and ten cancellation integration cases. The backend count includes the two PostgreSQL parent tests. The targeted frontend run passed 122 tests with zero failures or skips. Prisma validation, JavaScript syntax checks and targeted lint passed.

## 10. Manual Testing Guide

Use Postman or another API client against a migrated local or staging instance. Maintain separate provider and customer sessions.

1. Sign in with `POST /api/auth/provider/login` using a local fixture with a verified account, verified profile and approved category skill. Send `{"identifier":"<provider-login>","password":"<provider-password>"}` and retain the session cookie. For a pre-issued test JWT, use the Bearer header instead.
2. Call `GET /api/provider/requests` and select a matching open request with a future deadline. Verify it with `GET /api/provider/requests/<request-id>`. Appearance in the feed does not establish bid eligibility.
3. Submit the example JSON to `POST /api/provider/requests/<request-id>/bids`. Expect 201, a generated bid ID and `PENDING`.
4. Sign in as the owning customer with `POST /api/auth/customer/login`. Call `GET /api/repair-requests/<request-id>/offers` and verify the bid ID, note, price and increased total. Open the owner's Requests screen and choose Compare Offers to see the same bid. Another customer receives 404 for the API read.
5. Resend the original submission as the same provider. Expect 409 and no additional offer. Try with a second approved provider and expect 201.
6. Submit against a fixture whose deadline has passed or whose deadline is null. Expect 409 and no status transition caused by bidding.
7. Repeat with an email-verified provider whose marketplace profile is unverified, then with a profile-verified provider whose matching skill is still pending. Expect 403 for both in strict mode. See the verification policy guide for the relaxed-mode checks.
8. Try proposals containing a test phone number, email address, WhatsApp request, external contact link or English phone digit words. Expect 400 with the existing privacy message.

## 11. Known Limitations

Historical offer states remain readable. Submission does not process later transitions. Pending bids remain pending when a deadline passes or a request is cancelled, and the request deadline remains the lifecycle gate. Tests used disposable PostgreSQL fixtures. Any pending duplicates in an actual deployment database still require the read-only preflight and review.

## 12. Next Subfeature

Provider Bid Submission UI is next after review and manual verification of this API.
