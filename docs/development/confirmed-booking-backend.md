# Confirmed booking management

## Scope and architecture

[Warranty repair tracking](warranty-repair-tracking.md) reuses the location privacy policy, bounded OSRM client and private evidence upload/cleanup infrastructure through isolated adapters. Warranty revisits have separate claim-linked state and never reopen these completed Jobs or RepairRequests, change their settlement/reviews, or increment normal completed-job statistics.

The customer bid acceptance transaction creates a `Job` and links it to the selected `Bid`, the `RepairRequest`, and both participants. These endpoints read that persisted job. Bid acceptance also records enrollment for new bookings created with the [local journey preview enabled](job-journey-tracking.md). Pending and rejected bids do not generate bookings.

The read service uses `Job`, `RepairRequest`, `Bid`, `ServiceCategory`, `User`, `ProviderProfile`, and `RequestMedia`. It uses the existing ownership indexes, Prisma client, authentication middleware, and pagination utility. Apply the [journey migration](job-journey-tracking.md#database-and-activation) for the journey fields.

## Endpoints

| Method and path | Required role | Response |
| --- | --- | --- |
| `GET /api/customer/bookings` | Customer | `{ bookings, pagination }` |
| `GET /api/customer/bookings/:bookingId` | Customer | `{ booking }` |
| `GET /api/provider/bookings` | Provider | `{ bookings, pagination }` |
| `GET /api/provider/bookings/:bookingId` | Provider | `{ booking }` |

Clients may use the existing session cookie or bearer authentication. `bookingId` is the UUID of the `Job`. Details accept no query parameters. List endpoints support the following optional parameters.

| Parameter | Accepted values | Default |
| --- | --- | --- |
| `page` | Integer from 1 to 1,000,000 | 1 |
| `limit` | Integer from 1 to 100 | 20 |
| `status` | `CONFIRMED`, `IN_PROGRESS`, `COMPLETED`, or `DISPUTED` | All statuses |

The database orders by `confirmedAt` descending and then `id` descending. Count and page reads share one snapshot. A page beyond the last page returns an empty array and retains the matching total. An empty result set has `totalPages: 0`. Unknown parameters and repeated values return HTTP 400.

## Response examples

Examples use fixture values. A list response is identical in shape for both roles.

```json
{
  "bookings": [
    {
      "id": "c6dd27ad-bedd-4bc3-a5bd-56cb3b067b0e",
      "requestId": "4d4e29cc-0881-4d56-bfe4-8429c739551c",
      "acceptedBidId": "58f34bdf-13d8-4a75-9c83-12c31b1212c3",
      "status": "CONFIRMED",
      "confirmedAt": "2026-11-24T10:00:00.000Z",
      "startedAt": null,
      "completedAt": null,
      "journeyStage": null,
      "journeyStartedAt": null,
      "arrivedAt": null,
      "identityDecision": null,
      "identityDecidedAt": null,
      "agreedPrice": "2500.01",
      "request": {
        "id": "4d4e29cc-0881-4d56-bfe4-8429c739551c",
        "status": "CONFIRMED",
        "serviceArea": "Fixture area",
        "category": { "id": "13507051-dc09-4ee2-8fa8-1edc031cd00b", "name": "Plumbing" }
      }
    }
  ],
  "pagination": { "page": 1, "limit": 20, "total": 1, "totalPages": 1 }
}
```

Provider detail example.

```json
{
  "booking": {
    "id": "c6dd27ad-bedd-4bc3-a5bd-56cb3b067b0e",
    "requestId": "4d4e29cc-0881-4d56-bfe4-8429c739551c",
    "acceptedBidId": "58f34bdf-13d8-4a75-9c83-12c31b1212c3",
    "status": "CONFIRMED",
    "confirmedAt": "2026-11-24T10:00:00.000Z",
    "startedAt": null,
    "completedAt": null,
    "journeyStage": null,
    "journeyStartedAt": null,
    "arrivedAt": null,
    "identityDecision": null,
    "identityDecidedAt": null,
    "agreedPrice": "2500.01",
    "request": {
      "id": "4d4e29cc-0881-4d56-bfe4-8429c739551c",
      "status": "CONFIRMED",
      "serviceArea": "Fixture area",
      "category": { "id": "13507051-dc09-4ee2-8fa8-1edc031cd00b", "name": "Plumbing" },
      "description": "Repair the leaking tap",
      "media": [
        {
          "id": "46140680-1cc4-4ccf-8b8a-fce54929eb78",
          "mediaType": "PHOTO",
          "stage": "BEFORE",
          "createdAt": "2026-11-24T09:40:00.000Z"
        }
      ]
    },
    "acceptedBid": {
      "id": "58f34bdf-13d8-4a75-9c83-12c31b1212c3",
      "status": "ACCEPTED",
      "note": "Replace the worn seal",
      "etaMinutes": 45,
      "createdAt": "2026-11-24T09:55:00.000Z"
    },
    "customer": { "id": "a6620641-44b3-45fa-bb80-f920b4dc6dee", "fullName": "Customer fixture" },
    "canStartJourney": false
  }
}
```

Customer detail includes `provider: { id, fullName }`. Both participants' booking details expose the authorized [service destination](service-location-selection.md). The agreed price is the accepted bid's Decimal serialized as a string. The bid UI uses PKR, and the schema has no per-booking currency or request title field.

## Authorization and privacy

- The query scopes each list and detail to the signed-in customer's `Job.customerId` or provider's `Job.providerId`. Detail lookup combines the owner and booking ID in one database predicate. Missing and foreign IDs both return `404 {"message":"Booking not found"}`.
- The shared auth middleware enforces standard account eligibility. An assigned provider can read an existing booking after losing eligibility for new bids. A restricted customer can still read their bookings. Missing authentication returns 401, and the wrong role returns 403.
- Explicit projections expose the counterpart's ID and name on detail and exclude contact fields, verification documents, and credentials. Detail returns metadata for up to 50 attachments marked `NOT_REQUIRED` for cleanup. URLs and storage identifiers stay private. All booking responses use `Cache-Control: private, no-store`.
- Independently stored foreign keys are checked for alignment before returning related details. A mismatched detail returns 404, and a page containing an inconsistent row fails closed with a generic 500. Reads do not change status or other records.

## Verification and frontend integration

Run the opt-in integration suite from `Backend` with `FIXLY_BOOKING_TEST_DATABASE_URL` pointing at a dedicated migrated database named `fixly_booking_test`. It creates fixtures and leaves fixture rows in that database.

```sh
node --import tsx --test test/bookingDatabase.test.js
```

The booking suite and six bidding, offer, acceptance, and cancellation regression suites passed **109 tests**, with zero failures or skips on disposable PostgreSQL. The booking test calls the existing acceptance endpoint, reads the resulting job through both roles, and compares persisted rows before and after the reads.

To verify manually, sign in with the customer and provider accounts for a known booking in separate browser sessions. Visit each role's list with `?page=1&limit=20&status=CONFIRMED`, then open the corresponding detail URL with the returned booking ID. Compare `agreedPrice` with the accepted offer. Sign in as an unrelated account of the same role and confirm detail returns 404. Use the existing session cookie and keep credentials out of logs and screenshots.

The [confirmed booking frontend integration](confirmed-booking-frontend.md) uses the role-specific lists and opens customer detail with `job.id` from bid acceptance. It renders the persisted `booking.status` and formats the accepted bid's decimal string. The separate [Start Job endpoint](job-lifecycle-management.md) advances an eligible legacy booking or an [identity-confirmed journey booking with before-repair evidence](repair-progress-evidence.md) to In progress. Provider detail includes `canStartJourney` for the [journey preview](job-journey-tracking.md). Attachment delivery, payment, and reviews are future phases.

## Files

- `Backend/src/createApp.js` and `Backend/src/routes/providerRequestRoutes.js`
- `Backend/src/routes/bookingRoutes.js`
- `Backend/src/controllers/bookingController.js`
- `Backend/src/services/bookingService.js`
- `Backend/test/bookingDatabase.test.js`
- `docs/development/confirmed-booking-backend.md`
