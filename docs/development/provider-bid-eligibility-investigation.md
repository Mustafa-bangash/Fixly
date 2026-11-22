# Provider Bid Eligibility Investigation

## Finding

`403 You are not eligible to bid on this request.` is emitted when the bid service finds no row satisfying its provider eligibility query. A valid price and proposal can reach this check. Available Jobs and Job Details deliberately use broader discovery criteria and can show jobs to providers who cannot bid. The affected provider ID, request ID, and database snapshot were unavailable for this investigation, so the failing predicate for the reported submission remains unconfirmed.

## Request path and rejection conditions

1. `Backend/src/routes/providerRequestRoutes.js` applies `requireAuth` and `requireRole("PROVIDER")` to the POST. Authentication verifies the signed JWT, resolves the current user, and checks account verification, role, and token version. A Bearer header takes precedence over the session cookie. An unverified user account ordinarily receives 401 at this stage. A signed-in customer receives a different 403 from role middleware.
2. `submitProviderBidController` in `Backend/src/controllers/providerRequestController.js` passes `req.user.id` as the provider and the URL request ID separately. In `Backend/src/services/providerBidService.js`, invalid UUIDs or quote input return 400. The transaction locks the request row, returns 404 if it is missing, and rereads the request category and lifecycle state.
3. The eligibility query joins `User.id → ProviderProfile.userId → ProviderSkill.providerId` under shared row locks. It requires a current user with role `PROVIDER` and `User.isVerified = true`, a matching profile with `ProviderProfile.isVerified = true`, and an `APPROVED` skill whose `categoryId` equals `RepairRequest.categoryId`. A missing account or changed account role/verification can fail here if it changes after middleware succeeds. A missing profile, false profile verification, absent matching skill, PENDING or REJECTED matching skill, or approval for a different category also causes this exact 403.
4. The service checks lifecycle after the provider check. Non-OPEN status, a null or elapsed deadline, an accepted bid, or a booking blocks an otherwise eligible submission with 409. An existing pending bid for this provider also yields 409. A provider who fails eligibility sees the 403 even when a lifecycle blocker is also present.

## Verification and category records

- `User.isVerified` is the account verification flag. `pendingProviderService.js` creates an email-verified provider user with a separate `ProviderProfile.isVerified = false`. Being able to sign in therefore does not establish marketplace verification.
- `ProviderProfile.isVerified` is the marketplace flag used by the bid write. `ProviderDocument.status` and `ProviderInterview.status` are separate review records in `Backend/prisma/schema.prisma`. The bid write does not derive approval from document or interview status. The technician verification-status endpoint reports documents and interview, while `GET /api/profile/me` exposes the profile flag and skill statuses.
- `ProviderSkill` is unique on `(providerId, categoryId)`. Its verification status defaults to PENDING. `profileService.js` resolves provider-selected service category names to IDs and creates new skill rows with that default. Existing selected skill rows keep their status. The bid gate uses exact IDs. Approval in another category, a similar category label, or approval on another provider's row is insufficient.
- The inspected signup, profile and document upload paths do not grant marketplace or skill approval. If a provider has completed onboarding but either bidding flag is still unset, trace the authorized review workflow for that environment before concluding that the write gate is wrong.

## Discovery compared with submission

| Condition | Available Jobs and Job Details | Bid submission |
| --- | --- | --- |
| Verified provider account and session | Required | Required and account state rechecked in the transaction |
| Marketplace profile verified | Flag is not checked | Required |
| Exact category match | PENDING or APPROVED matching skill | APPROVED matching skill |
| Missing or rejected matching skill | Excluded | 403 |
| OPEN and no related Job | Required | Required |
| Null deadline | Legacy requests can be displayed | 409 for an otherwise eligible provider |
| Elapsed deadline | Excluded on a fresh read | 409 using the PostgreSQL clock after lock waits |
| ACCEPTED bid without Job | No independent accepted-bid check | 409 for an otherwise eligible provider |
| Provider already has a pending bid | No duplicate filter | 409 |
| Geography | No area gate | No area gate |

Both provider GET endpoints use `eligibleCategoryIds` and `providerRequestEligibility` through `providerRequestService.js`. The discovery predicate also serves new pre-bid conversation creation. A successful GET and this 403 are expected for a provider with an unverified marketplace profile and a matching discovery skill, or a provider with a pending matching skill. A different approved category alone cannot explain a successful fresh discovery read using the same actor, request and unchanged records. Check the resolved session, request ID, environment and any intervening skill/category change.

## Safe record verification

1. Use the same authorized development or staging API environment and session as the failing request. In Postman or the browser, call `GET /api/profile/me` and record locally only `profile.id`, role, account verification, `providerProfile.isVerified`, and relevant skill statuses. Keep the raw response private because it includes personal data. Check for a stale Bearer header when testing with a cookie. Use the request UUID from the failed POST path, and compare with a fresh `GET /api/provider/requests/<request-id>` under the same identity. GET results are diagnostic snapshots.
2. Connect with `psql` using an existing authorized read-only connection profile for the same database as the API. Confirm the environment locally. Substitute only the two opaque IDs below using psql variables. The query uses a read-only transaction and does not select names, contact data, tokens, documents, or addresses. Left joins preserve missing rows for diagnosis.

```sql
\set provider_id 'replace-with-session-user-id'
\set request_id 'replace-with-request-uuid'

BEGIN READ ONLY;

SELECT
  account.id IS NOT NULL AS account_exists,
  account.role,
  account."isVerified" AS account_verified,
  profile."userId" IS NOT NULL AS profile_exists,
  profile."isVerified" AS marketplace_verified,
  request.id IS NOT NULL AS request_exists,
  request."categoryId" AS required_category_id,
  skill."verificationStatus" AS matching_skill_status,
  request.status AS request_status,
  request."biddingDeadline" AS deadline_utc,
  request."biddingDeadline" > (statement_timestamp() AT TIME ZONE 'UTC') AS deadline_in_future,
  EXISTS (SELECT 1 FROM "Job" WHERE "requestId" = request.id) AS has_job,
  EXISTS (
    SELECT 1 FROM "Bid" WHERE "requestId" = request.id AND status = 'ACCEPTED'
  ) AS has_accepted_bid,
  EXISTS (
    SELECT 1 FROM "Bid"
    WHERE "requestId" = request.id AND "providerId" = account.id AND status = 'PENDING'
  ) AS has_own_pending_bid
FROM (VALUES (:'provider_id', :'request_id')) AS target(provider_id, request_id)
LEFT JOIN "User" AS account ON account.id = target.provider_id
LEFT JOIN "ProviderProfile" AS profile ON profile."userId" = account.id
LEFT JOIN "RepairRequest" AS request ON request.id = target.request_id
LEFT JOIN "ProviderSkill" AS skill
  ON skill."providerId" = profile."userId" AND skill."categoryId" = request."categoryId";

ROLLBACK;
```

3. For an existing request, any false or missing provider prerequisite or matching skill status other than APPROVED explains the 403 at the time of that snapshot. A null matching status means there is no joined row for the exact required category. If every provider condition passes, compare the environment and session again, then investigate whether approval or request category changed between the failed POST and the read. Share only redacted condition results and timestamps. Avoid repeating a POST during investigation because it can create a bid once eligibility passes.

## Recommended follow-up and testing

- Keep the submission gate intact. If the records explain the rejection, use a properly approved fixture or the authorized verification process in a later approved step. If the review process says approval was completed while persisted flags disagree, investigate how that process writes independent profile and skill approvals.
- If clearer UX is needed, expose bid readiness separately from discovery when the submission UI is designed. Preserve eligible browsing and pre-bid messaging, and make the server write check authoritative. Any change to discovery policy should be reviewed separately because the current predicate is shared with pre-bid conversation creation.
- The inspected `Backend/test/providerRequestRead.test.js` covers pending versus approved discovery and category isolation. `Backend/test/providerBidDatabase.test.js` covers unverified profiles, pending and unrelated skills, approved success, and revocation while a submission waits. For any follow-up, verify GET and POST behavior together using the same fixture, including approved, pending, rejected, missing skill, null deadline, and already-booked cases. Verify that API errors remain free of private request details.
- This investigation used source inspection only. No application tests, database writes, migrations, or implementation changes were performed.
