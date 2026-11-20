# Temporary Provider Bid Verification Policy

## Purpose

The administrative workflow for marketplace profile and skill approval is pending. An explicit backend setting allows development testing with email-verified providers while preserving the strict default and the other bid safeguards.

## Configuration and behavior

| Effective value | Marketplace profile verification | Matching skill |
| --- | --- | --- |
| Exact string `false` | Existing profile required. Its verification flag may be false. | PENDING or APPROVED |
| `true`, unset, empty, or any other value | Existing profile with `isVerified = true` | APPROVED |

The backend compares the effective process environment value exactly, including case and whitespace. To opt in on a local instance, add the following line to `Backend/.env` or set it in the backend process environment and restart the backend.

```dotenv
PROVIDER_BID_VERIFICATION_REQUIRED=false
```

Keep production strict. Once administrative verification is ready, remove the override or set `PROVIDER_BID_VERIFICATION_REQUIRED=true`, restart the backend, and confirm that a pending skill receives 403 while a verified profile with an approved matching skill can submit. Existing bids and stored verification values are preserved across mode changes.

## Safeguards and discovery

Both modes enforce the verified user session, provider role, existing profile, and exact category ID match. Missing, unrelated, and rejected skills are ineligible. The request lock and PostgreSQL clock enforce OPEN status, a non-null future deadline, and current booking and acceptance state. The partial unique index still prevents two active PENDING bids from the same provider on one request. Price, proposal, and pre-booking privacy checks still apply.

Available Jobs and Job Details already use exact category matching with PENDING or APPROVED skills. The relaxed policy matches that category rule. Discovery still has a broader lifecycle filter, so a visible request can remain ineligible for bidding, for example if its deadline is null, an accepted bid exists without a job, or the provider already has a pending bid.

## Manual verification in Postman

1. With strict mode enabled, sign in via `POST /api/auth/provider/login` using a local email-verified provider fixture with an existing profile and a pending matching skill. Keep the session cookie in Postman. Find a matching OPEN request with a future deadline via `GET /api/provider/requests`.
2. Send `POST /api/provider/requests/<request-id>/bids` with JSON `{"price":"2500.00","note":"I can inspect the leaking valve."}`. Expect 403.
3. Enable relaxed mode and restart the backend. Repeat with the same session and request. Expect 201 and a PENDING bid. Repeat again and expect 409. Verify the bid as the request owner through `GET /api/repair-requests/<request-id>/offers`.
4. Use disposable fixtures to check a missing, rejected, or unrelated skill (403), expired or cancelled request (409), and a proposal such as “Message me on WhatsApp.” (400). Use a fresh eligible request for each successful case.
5. Restore strict mode and use a fresh request to verify the pending fixture is blocked and a marketplace-verified provider with an approved matching skill can bid.

## Test coverage

`Backend/test/providerBidDatabase.test.js` exercises strict approval, missing and invalid configuration, relaxed eligibility and the unchanged HTTP role, lifecycle, duplicate and privacy guards against disposable PostgreSQL. Existing discovery, offer, authentication, cancellation, messaging and bid regressions run alongside it.

The targeted backend run passed 220 tests with zero failures or skips. This includes 12 bid and 10 cancellation integration cases against disposable PostgreSQL. The changed JavaScript files also passed syntax checks and targeted lint. Manual Postman testing is pending.

## Files modified

- `Backend/src/services/providerBidService.js`
- `Backend/test/providerBidDatabase.test.js`
- `Backend/.env.example`
- `docs/development/provider-bid-submission.md`
- `docs/development/provider-bid-verification-policy.md`

## Known limitations

The setting applies to every bid submission served by that backend process. It does not provide tenant- or user-specific overrides. If it is explicitly enabled in a deployed environment, eligible pending providers can create real bids. Restoring strict mode applies to future submissions. The policy adds no administrative approvals, UI, or database migration.
