# Provider bid eligibility in Job Details

Job Details used request status, deadline, and existing bids to decide whether to show the bid form. Providers with visible requests could still receive a 403 because the page had no access to the server's verification decision. Job Details now returns that decision and refreshes it after a bid submission receives a 403 or 409.

## API and verification

`GET /api/provider/requests/:requestId` adds `request.bidEligibility` to the existing response. For an eligible provider the value is `{"canSubmit":true,"reason":null}`. For a blocked provider it is an object such as `{"canSubmit":false,"reason":"SKILL_APPROVAL_PENDING"}`.

| Reason | Job Details state |
| --- | --- |
| `null` with `canSubmit: true` | **Submit Bid** opens the existing form. |
| `PROFILE_VERIFICATION_PENDING` | **Verification Pending** for a provider profile awaiting verification. |
| `SKILL_APPROVAL_PENDING` | **Skill Approval Pending** for a pending matching skill when strict verification applies. |
| `SKILL_NOT_AVAILABLE` | **Skill Not Available** if the shared eligibility check finds an ineligible matching skill. Rejected skills are excluded by the current visibility filter. |
| `BID_SUBMITTED` | **Bid Submitted** with **View My Bid**. |
| `BIDDING_CLOSED` | **Bidding Closed** for a visible request without a bidding deadline, or when its deadline passes while the page is open. |
| `JOB_ALREADY_ASSIGNED` | **Job Already Assigned** when an accepted offer is visible on the request. |
| `UNAVAILABLE`, missing or unrecognized eligibility | **Unable to Submit Bid** with “You cannot submit an offer for this job right now.” |

Both verification modes require a verified provider account, an existing provider profile, and a skill with the request's exact category ID. Strict mode also requires a verified profile and approved skill. The exact environment value `PROVIDER_BID_VERIFICATION_REQUIRED=false` allows an unverified provider profile and a pending matching skill. Rejected and missing skills still block submission. All other setting values use strict mode.

An accepted bid or Job, an active pending bid by the same provider, and an open request with a missing or elapsed deadline all prevent a new bid. The existing details visibility check excludes requests outside the provider's pending or approved skill categories, requests outside OPEN status, assigned Jobs, and elapsed deadlines. These cases continue to return the existing unavailable response. An unverified account is rejected at authentication.

## Security and privacy

The controller uses the authenticated provider ID and marks the details response private and non-cacheable. Existing request fields and data scoping are preserved. The reason describes the current provider or request availability. Other providers' bid details and verification data stay private.

Details is a snapshot. Bid submission takes the request lock, rechecks the shared provider policy with shared record locks, and enforces lifecycle and duplicate guards. PostgreSQL checks the deadline at insert time. The frontend submits the existing price and proposal payload and refreshes details after an eligibility or availability rejection. Ask Customer continues to use its existing flow.

## Files changed

- `Backend/src/services/providerRequestEligibility.js`, `providerRequestService.js`, and `providerBidService.js`
- `Backend/src/controllers/providerRequestController.js`
- `Backend/test/providerRequestRead.test.js`
- `Frontend/Fixly-Client/src/pages/provider/ProviderJobDetailPage.jsx`
- `Frontend/Fixly-Client/test/providerJobFeed.test.js`
- `docs/development/provider-bid-eligibility-ui.md`

## Verification results

- Focused backend tests passed 86/86 across provider details, bid validation, customer offers, and pre-bid messaging. The details suite executes the shared verification SQL against in-memory PostgreSQL via PGlite and exercises the HTTP route with scoped fixtures.
- The broader backend run passed 242 of 251 cases. Six unrelated profile update tests failed, and three opt-in disposable PostgreSQL suites were skipped because test database URLs were unavailable. Backend syntax checks passed.
- The focused frontend suite passed 37/37. The wider frontend run passed 10 of 12 test files. The other two files had three failures involving the header unread indicator and provider authentication route assertions.
- Targeted frontend ESLint passed. Full frontend lint reported six errors and one warning in `ProviderOnboardingPage.jsx`. The production build passed with Vite's warning about a JavaScript chunk exceeding 500 kB.

## Manual browser checklist

- [ ] In strict mode, open a future, unassigned request as a verified provider with an approved matching skill. Open **Submit Bid**, enter a valid quote, submit it, then confirm **Bid Submitted** and follow **View My Bid**. Verify the owning customer can see the bid in **Compare Offers**.
- [ ] With an unverified provider profile and an approved matching skill, confirm **Verification Pending** in strict mode. With a verified profile and pending matching skill, confirm **Skill Approval Pending**. **Ask Customer** should still open the conversation for both visible requests.
- [ ] Set `PROVIDER_BID_VERIFICATION_REQUIRED=false` on a local instance and restart the backend. Use a fresh request to verify a pending matching skill can bid in relaxed mode. Restore strict mode and repeat on a fresh request to verify bidding is blocked again.
- [ ] Try a request URL with a missing or rejected matching skill. Confirm the current unavailable page, with no bid action or private details.
- [ ] Let the deadline pass with Job Details open. Confirm **Bidding Closed** and that the form is no longer available. Reload and confirm the existing unavailable page. A visible legacy request with no deadline should also display **Bidding Closed**.
- [ ] Open a visible fixture with an accepted offer and no Job record. Confirm **Job Already Assigned**. After a Job exists, the URL should show the existing unavailable page.
- [ ] Change the provider's approval after the form opens and before submitting. Confirm the page refreshes to the current verification status or the unavailable page and shows no raw HTTP error.
- [ ] Check mobile and desktop layouts. Use Tab and Enter to reach and activate supported controls, verify readable status text, and confirm there is only one bid submission action.

## Known limitations

The current visibility filter limits which reason codes can be shown on a fresh details load. A Job, elapsed deadline, or loss of the matching skill can turn a refresh into the same unavailable response used for a missing request. Browser verification remains pending.
