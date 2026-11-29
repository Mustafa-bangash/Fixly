# Provider arrival and identity verification

The existing Service Tracking routes show the seven milestones to both booking participants. During **On the Way**, the assigned provider can choose **I've Arrived** and confirm. Arrival is manual and works with a denied GPS permission or a manually entered address. After arrival, the booking customer checks the assigned provider’s name, profile photo and Fixly administrative verification status, then confirms the identity or reports a mismatch.

## Lifecycle

| Journey stage | Event | Job and repair request |
| --- | --- | --- |
| `CONFIRMED` | Preview booking enrolled at bid acceptance | `CONFIRMED` |
| `ON_THE_WAY` | Assigned provider starts journey | `CONFIRMED` |
| `ARRIVED` | Assigned provider confirms arrival. Identity verification is now the current milestone. | `CONFIRMED` |
| `IDENTITY_CONFIRMED` | Booking customer confirms the provider's identity | `CONFIRMED` until the provider explicitly starts repair |
| `IDENTITY_MISMATCH` | Booking customer submits a mismatch report | `CONFIRMED` with repair start blocked |

The existing Start Job action moves both business records to `IN_PROGRESS` only when repair begins. Journey-enrolled bookings require `IDENTITY_CONFIRMED` and [before-repair evidence](repair-progress-evidence.md). Bookings with null journey fields retain the legacy Start Job behavior. The preview flag still applies to enrollment and first-time departure in development. Persisted On the Way journeys can reach arrival and verification after the flag is turned off.

## Deployment and schema

From `Backend`, with `DATABASE_URL` pointing to the intended PostgreSQL database:

```sh
npx prisma migrate deploy --config prisma7.config.ts
npx prisma generate --config prisma7.config.ts
```

Migration `20261130000000_provider_arrival_verification` extends `JobJourneyStage` and adds nullable UTC `arrivedAt` and `identityDecidedAt` fields. The stage encodes the decision. The booking API derives `identityDecision` from it. The database checks stage and timestamp consistency and orders the departure, arrival, identity decision and repair start timestamps. Existing legacy and preview data keep their existing values.

A mismatch creates an open `Dispute` with kind `PROVIDER_IDENTITY_MISMATCH`, the booking and reporting customer, normalized reason and optional description, and the decision timestamp. The unique index on `(jobId, kind)` limits each booking to one such report and permits historical disputes with a null kind.

## API and synchronization

Use the existing cookie session or a bearer token. Paths use the Job UUID. Booking responses use `Cache-Control: private, no-store`.

| Method and path | Input | Success |
| --- | --- | --- |
| `POST /api/provider/bookings/:bookingId/arrival` | No body or `{}` | Records arrival and closes live location for both roles |
| `POST /api/customer/bookings/:bookingId/identity` | `{"decision":"CONFIRMED"}` | Records customer confirmation |
| `POST /api/customer/bookings/:bookingId/identity` | `{"decision":"MISMATCH","reason":"Different person","description":"Optional details"}` | Saves the mismatch report and blocks repair start |
| `POST /api/provider/bookings/:bookingId/start` | No body or `{}` for legacy start or replay. Multipart evidence for a new journey repair start. | Starts eligible repairs. See [repair progress and evidence](repair-progress-evidence.md#rest-api). |

Arrival and identity return HTTP 200 with `replayed` and a `booking` transition snapshot containing the ID, business status, repair start time, request ID and status, and the persisted journey fields. Arrival retries return the original `arrivedAt` and the current journey state. Repeating the same normalized identity decision returns the original `identityDecidedAt`. Conflicting decisions or changes to a filed mismatch report return 409. Mismatch reasons contain 1–120 characters after trimming and descriptions are limited to 1,000 characters. Invalid IDs, query parameters or bodies return 400. Authentication and role errors use 401 or 403. Missing and foreign bookings return 404.

Booking list and detail expose `journeyStage`, `journeyStartedAt`, `arrivedAt`, `identityDecision` and `identityDecidedAt`. A customer’s enrolled booking detail includes the provider’s public profile photo URL and `administrativelyVerified` from `ProviderProfile.isVerified`. Account verification and the customer's identity decision are independent of administrative approval. A provider awaiting administrative approval shows as pending. A missing or failed photo shows a placeholder and a text label. Booking responses omit CNIC, verification documents and mismatch report details. Mismatch leaves the provider account unchanged.

The existing authenticated `/booking-location` Socket.IO namespace accepts `journey:subscribe` with the booking UUID and emits `journey:changed` with only that UUID after commit. The server checks membership and session validity when subscribing and publishing. Clients retrieve booking detail on a matching event, after subscription or reconnect, and periodically while visible. The same REST contract supports native clients and recovery from missed events.

Transitions lock the repair request first, then the owned Job and the accepted bid. Arrival writes its time from PostgreSQL and deletes both live location records in one transaction. A racing upload or consent update takes the same Job lock and rechecks eligibility. Later uploads and route requests return 409, and a route already calculating rechecks authorization and stage before sending geometry. The arrival invalidation and tracking view cleanup cancel GPS acquisition, pending location work and the provider screen wake lock. Live location snapshots after arrival are empty.

## Tests

Run real PostgreSQL integration tests against migrated disposable databases named `fixly_location_test` and `fixly_booking_test`, with their URLs supplied separately:

```sh
# From Backend
npx tsx --test test/bookingDatabase.test.js test/liveBookingLocation.test.js test/repairRequest.test.js test/repairRequestRead.test.js
npx prisma validate --config prisma7.config.ts

# From Frontend/Fixly-Client
node --test test/bookings.test.js test/liveLocation.test.js test/serviceLocation.test.js test/repairRequestIntegration.test.js test/customerRequests.test.js test/authBoundary.test.js
npm run lint
npm run build
```

The backend suites use `FIXLY_LOCATION_TEST_DATABASE_URL` and `FIXLY_BOOKING_TEST_DATABASE_URL` for participant authorization, same-request and conflicting concurrency, location deletion, delayed uploads and routes, private reports, and the legacy and journey repair-start gates. Frontend tests exercise both role views, dialog cancellation and retry, socket invalidation, reconnect and reload, photo fallback, and release of location resources.

## Manual browser verification

1. Run the development servers with `NODE_ENV=development` and `JOB_JOURNEY_PREVIEW_ENABLED=true` on the backend. Use a disposable database and sign in as both participants in separate browser sessions. Accept a bid and open both tracking pages.
2. Start the journey, enable location sharing on both devices, and verify both have live positions. Open and dismiss the provider's arrival dialog. Confirm **I've Arrived** on the second attempt and watch both live maps disappear without a refresh. Try a separate booking with geolocation denied to verify manual arrival.
3. Check arrival and identity milestones on both pages. Refresh and verify the same arrival timestamp. As the customer, check the provider name, photo or fallback, and actual administrative verification label. Verify only the customer sees the decision actions.
4. Confirm the identity. Both pages should show confirmation and still display repair as upcoming. Add the before-repair photos and description, then choose **Start Job** as the provider when ready. Confirm that both pages now show **Repair in Progress**.
5. Repeat with a separate booking and submit a mismatch with a reason and optional description. Check that both pages show the report outcome and that repair start stays blocked after refresh. Check an unrelated account receives no access. Repeat on a narrow screen and navigate the dialogs with the keyboard.
6. Open an eligible legacy booking and confirm its direct **Start Job** action still works.

## Limitations

Manual arrival and customer identity confirmation record participant decisions. They provide no independent location or identity attestation. Report investigation and resolution, after-repair evidence, completion, payments and reviews are future work. With multiple backend replicas, immediate push depends on sharing a Socket.IO adapter. REST reconciliation covers missed notifications. The two-session browser walkthrough remains a manual check.
