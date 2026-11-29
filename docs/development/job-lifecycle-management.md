# Job lifecycle management: Start Job

## Business rule

The assigned provider with a verified account can start a consistent confirmed legacy booking with null journey fields or an enrolled booking after customer identity confirmation with [before-repair evidence](repair-progress-evidence.md). Start Job changes the existing `Job` and its `RepairRequest` to `IN_PROGRESS` and records `Job.startedAt`. Bid acceptance continues to create the booking and select its bid. The direct legacy transition remains available for backwards compatibility. An unstarted enrolled booking requires recorded arrival and customer identity confirmation, plus a multipart evidence submission through Start Job. An identity mismatch blocks Start Job in every preview flag configuration. See [Job journey tracking](job-journey-tracking.md).

The existing account checks apply. Losing eligibility to submit new bids does not affect an assigned booking. Customer restriction applies to new requests and bid acceptance. Suspension continues to prevent customer authenticated access. Start Job does not modify account or verification settings.

## API

`POST /api/provider/bookings/:bookingId/start` accepts the persisted Job UUID and an existing provider session. Legacy starts and replays accept no body or `{}`. Unstarted journey bookings use the [multipart Start Job contract](repair-progress-evidence.md#rest-api). Query parameters are rejected. Only the assigned provider can start the booking.

A successful response returns HTTP 200:

```json
{
  "replayed": false,
  "booking": {
    "id": "40f02ecb-17bf-454d-8d4e-4c2561bf9a45",
    "status": "IN_PROGRESS",
    "startedAt": "2026-11-24T12:13:14.123Z",
    "request": {
      "id": "62f02ecb-17bf-454d-8d4e-4c2561bf9a45",
      "status": "IN_PROGRESS"
    }
  }
}
```

| Condition | Result |
| --- | --- |
| Aligned confirmed Job and request, aligned accepted bid and participants, and empty start/completion timestamps | 200 with the persisted start time |
| Aligned in-progress Job and request, valid existing start time, and no completion timestamp | 200 with `replayed: true` and the same timestamp |
| Invalid ID or unexpected input | 400 |
| Missing or invalid session, or wrong authenticated role | 401 or 403 under existing middleware |
| Missing or unrelated Job | Identical 404 responses |
| Journey-enrolled without confirmed identity or required evidence, completed, disputed, or inconsistent lifecycle and relationship state | 409 |
| Unexpected database failure | Generic 500 and transaction rollback |

## Database and concurrency

The service uses one PostgreSQL Read Committed transaction. It identifies the request through the owned Job, locks the request first, then locks and rechecks the owned Job and takes a shared lock on the accepted bid. This follows the request-first order used by acceptance, cancellation, and messaging. The service validates the customer, provider, request, and accepted bid relationships and both lifecycle statuses before writing. PostgreSQL supplies the UTC start time after the locks are acquired. Both updates commit together. A concurrent caller waits, observes the completed transition, and replays without a write. An inconsistent row is left untouched.

The legacy start writes `Job.status`, `Job.startedAt`, and `RepairRequest.status`. Journey repair start also finalizes the private evidence in the same transaction. Booking list and detail reads use a consistent snapshot. The journey migration adds the persisted enrollment guard used by this endpoint.

## Frontend and compatibility

Provider booking detail shows **Start Job** for an eligible legacy booking with its existing confirmation dialog. The tracking page shows an evidence form with **Start Job** after customer identity confirmation. The form disables repeated submission while the request is pending. The view applies the server response, shows the recorded start time, and refreshes the detail. On a conflict it reloads the latest booking. On a network failure it reports that the outcome could not be confirmed. Retrying is safe even if the original request committed.

Customers see the persisted status on booking lists and details, and the actual start time on detail. Reopen or refresh to retrieve a provider's update. The tracking views for enrolled bookings reconcile Start Job through Socket.IO and booking detail. Filtering uses the persisted Job status.

The request remains visible in My Requests as In Progress. Compare Offers retains the selected provider. The accepted and rejected bid statuses and agreed price remain intact. My Bids preserves its selection labels for aligned in-progress bookings. Discovery still excludes the booking, pre-booking cancellation and reselection remain blocked, and post-booking messaging stays limited to the customer and the selected provider.

## Manual browser verification

1. Run `npm run dev` in `Backend` and `Frontend/Fixly-Client`. Use separate sessions and a legacy confirmed test booking.
2. As the assigned provider, open **My Bookings → View Booking → Start Job**. Choose **Go Back** and confirm that the booking remains Confirmed. Reopen the dialog and select **Confirm Start**.
3. Verify **In progress**, **Started on**, and the unchanged agreed price. Refresh provider detail and confirm the timestamp remains the same.
4. As the customer, open **My Bookings**, filter to **In progress**, and open the booking. Confirm the same start time and the absence of a Start Job action. Check **My Requests** and **Compare Offers** for the updated request status and existing selected provider.
5. Verify the provider no longer sees the request in Available Jobs. An unrelated provider opening the booking URL should see the unavailable state.

Browser verification with existing accounts remains pending. See [Service outcome and completion evidence](job-completion-evidence.md) for the subsequent provider report, customer confirmation, and completion concern transitions.

## Automated verification

- **Backend:** 206 passed, zero failed or skipped. The real PostgreSQL booking suite verified a forced failure during the second write rolls back the first. Three concurrent requests produced one transition and the same persisted timestamp. It also verified participant reads, invalid states and relationships, auth, bid selection labels, discovery, Compare Offers, cancellation, and messaging. The wider run included authentication, provider bidding, bid acceptance, booking reads, and messaging regressions.
- **Frontend:** All 13 booking tests passed. The full suite passed 330 of 333 with zero skips. The existing failures are the header Messages indicator test and two provider authentication tests that assert the old JSX routing syntax.
- ESLint passed for all changed frontend JavaScript and JSX. The production build passed with the existing JavaScript chunk-size warning.

## Files

- Backend `src/routes/bookingRoutes.js`, `src/controllers/bookingController.js`, `src/services/bookingService.js`, and `src/services/providerBidReadService.js`.
- Backend `test/bookingDatabase.test.js`.
- Frontend `src/api/bookingApi.js`, `src/pages/bookings/BookingsPage.jsx`, and `test/bookings.test.js`.
