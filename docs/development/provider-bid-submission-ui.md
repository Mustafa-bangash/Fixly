# Provider Bid Submission UI

## 1. Feature Overview

Providers open a request from Available Jobs, enter a PKR amount and proposal on Job Details, and submit a pending bid. The customer can see the recorded bid through Compare Offers.

## 2. Scope

Job Details contains the submission form and pending-bid feedback. ETA, My Bids, editing, withdrawal, customer acceptance, and bookings are deferred.

## 3. Backend Job Details Response Extension

The existing authenticated `GET /api/provider/requests/:requestId` adds these fields inside `request`:

```json
{
  "myBid": { "id": "<bid-id>", "status": "PENDING" },
  "hasAcceptedBid": false
}
```

`myBid` is null without a pending bid from the authenticated provider. `hasAcceptedBid` is a boolean used to gate bidding even if an accepted bid has no related Job. The service reads these fields through the existing request lookup and transaction. Discovery filters, existing detail fields, and authorization are preserved. No migration is required.

## 4. Provider-Specific Bid State

The provider sees **Bid Submitted** for a pending offer. The page reads that state from Job Details on reload. A confirmed POST updates the same state immediately. The backend projection uses the session actor and returns only that actor's bid ID and status. The acceptance flag contains no bid or provider identity.

## 5. Submit Bid Form

**Submit Bid** opens an inline form using the existing Job Details panel and action styling. **Ask Customer** remains available. The form has **Your Bid Amount (PKR)**, **Proposal**, **Cancel**, and **Submit Bid**. Cancel clears the draft and closes the form.

## 6. API Integration

`submitProviderBid` in `Frontend/Fixly-Client/src/api/providerRequestApi.js` calls `POST /api/provider/requests/:requestId/bids` through the shared credentialed Axios client. It sends only `price` and `note`. The client checks the `201` response and matches its pending bid to the current request and provider before displaying success.

## 7. Price and Proposal Validation

The price is a positive decimal string with up to 35 whole digits and two fractional digits. Signs, whitespace, exponents, grouping, leading zeroes on multi-digit amounts, and rounding are excluded. The proposal is trimmed and must contain 1–1,000 UTF-16 code units. Inline errors explain invalid entries. The form reminds providers to keep contact information off proposals before booking.

## 8. Deadline and Lifecycle Restrictions

The action requires a loaded OPEN request, a future deadline, no accepted bid, and no active bid from the provider. The Job Details API already hides cancelled, expired, and booked requests. A page timer and the submit handler check the deadline, including equality. The page refreshes details when the window regains focus outside an in-flight submission. The backend enforces the authoritative deadline, lifecycle and eligibility checks on every write.

## 9. Loading, Success, and Error Handling

- The form disables editing and submission during the POST. A ref prevents concurrent submissions before React renders the disabled state.
- A confirmed POST closes the form, shows success, and displays **Bid Submitted**.
- On 400, the form keeps the draft and displays known validation or privacy messages. On 401, it triggers session restoration. On 403, it reports ineligibility and blocks bidding for the current snapshot.
- On 404 or 409, the page refreshes details. Known duplicate and closure messages are distinguished from generic conflicts. A missing or otherwise unavailable request shows the existing safe unavailable state.
- Network errors and unexpected responses are treated as uncertain. Details refresh before retry is available. If a pending bid is found, the page displays **Bid Submitted**. Request or account changes abort in-flight client work and prevent late results from updating a different page.

## 10. Security and Privacy

The browser sends no identity, status, or ETA fields. It uses the existing credential handling and never evaluates the verification environment setting. The server remains authoritative for provider approval, privacy, lifecycle checks and uniqueness. Proposal text is handled as plain input.

## 11. Files Changed

- `Backend/src/services/providerRequestService.js`
- `Backend/test/providerRequestRead.test.js`
- `Backend/test/providerBidDatabase.test.js`
- `Frontend/Fixly-Client/src/api/providerRequestApi.js`
- `Frontend/Fixly-Client/src/pages/provider/ProviderJobDetailPage.jsx`
- `Frontend/Fixly-Client/test/providerJobFeed.test.js`
- `docs/development/provider-bid-submission-ui.md`

## 12. Automated Tests

Tests cover provider-scoped pending bids, visibility and auth compatibility, validated request payloads, persistence on reload, duplicate clicks, deadline and lifecycle restrictions, errors, and stale responses. The focused frontend run passed 138 of 138 tests. The broader run passed 301 of 304. Three assertions failed in untouched header and provider-auth tests. Changed frontend files passed lint. Repository-wide lint reported six errors and one warning in Provider Onboarding. The production build passed with a chunk-size warning.

The targeted backend run passed 221 of 221 tests with zero skips, including bid and cancellation integration tests on disposable PostgreSQL. Targeted backend lint passed.

## 13. Manual Testing

Use development or staging fixtures and separate provider and customer sessions. Manual browser testing was not performed for this change.

1. Sign in as an eligible provider, open Available Jobs, and open an OPEN request with a future deadline. Check **Ask Customer**, then return to Job Details.
2. Open **Submit Bid**. Try a blank amount, zero, a negative value, a third decimal place, and an empty or oversized proposal. Confirm inline errors. Cancel the form and verify no bid was created.
3. Reopen the form, enter `2500.00` and a normal repair proposal, then submit. Check the loading state, success message, and **Bid Submitted**. Refresh and confirm the pending state persists without a new submission action.
4. As the request owner, open Compare Offers and verify the quote. In a fresh request, try a proposal with contact details and verify the privacy error. Use an ineligible fixture for 403.
5. With a separate eligible request, leave the form open through expiry, or cancel the request from the customer session. Confirm the action is disabled at expiry and that stale submission attempts or the next focus refresh reflect closure. Use a second provider tab to exercise the duplicate conflict.
6. Repeat the form and feedback checks at desktop and mobile widths.

## 14. Known Limitations

Job Details keeps its existing visibility rules. Once a request is unavailable through that endpoint, its bid history is outside this page. Provider-specific verification is determined at submission. A read after a network failure may precede the original write's commit, so server-side duplicate enforcement still protects retries.

The original audit predated Subfeature 1. The current database allows optional ETA and enforces pending-bid uniqueness. The submission API and verification policy documents describe those later changes.

## 15. Next Subfeature

Provider My Bids and status tracking are next, after review and manual verification of this increment.
