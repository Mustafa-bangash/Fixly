# Job journey tracking

Customers and providers share a dedicated Service Tracking page, opened from Booking Details in My Bookings. In the local preview, the assigned provider can record departure while the booking and repair request both stay Confirmed. Both tracking views reconcile persisted stages and timestamps through Socket.IO and booking detail. Existing bookings retain their direct repair-start workflow.

## Lifecycle and compatibility

| Persisted journey stage | Job and repair request | Allowed write |
| --- | --- | --- |
| `null` | Existing business lifecycle | Existing `/start` for eligible legacy bookings, followed by the outcome and customer decisions once repair starts |
| `CONFIRMED` | Both `CONFIRMED`, no repair or journey start time | Start Journey while the development preview is enabled |
| `ON_THE_WAY` | Both `CONFIRMED`, with a journey timestamp and no repair start time | Confirm arrival or replay Start Journey |
| `ARRIVED` | Both `CONFIRMED` | Customer identity decision |
| `IDENTITY_CONFIRMED` | Both `CONFIRMED` until repair starts, then both `IN_PROGRESS` | Start Job with [before-repair evidence](repair-progress-evidence.md), then record the service outcome |
| `IDENTITY_MISMATCH` | Both `CONFIRMED` | Replay the same mismatch report |
| `SERVICE_OUTCOME` | Both `IN_PROGRESS` until confirmation, then both `COMPLETED` | Customer confirmation or concern while in progress. After completion, matching retries replay the recorded result. |

See the [arrival and identity verification guide](provider-arrival-verification.md) for the later preview stages and guarded repair start. Existing in-progress, completed and disputed bookings retain their persisted statuses and timestamps. A historical booking with no journey data shows travel and verification as unavailable. Filters still use the Job status, so a travelling booking appears under Confirmed.

## Database and activation

The additive migration `20261128000000_add_job_journey` adds the nullable `JobJourneyStage` enum field and `journeyStartedAt` UTC timestamp to Job. Existing rows remain nullable without a backfill. The [arrival migration](provider-arrival-verification.md#deployment-and-schema) extends the timestamp constraints through identity verification and repair start.

From `Backend`, with `DATABASE_URL` pointing to the intended database, apply the forward migration and regenerate Prisma Client before running the new backend.

```sh
npx prisma migrate deploy --config prisma7.config.ts
npx prisma generate --config prisma7.config.ts
```

The preview is disabled by default and hard-gated to `NODE_ENV=development`. To test it, use a local disposable database and set `NODE_ENV=development` and `JOB_JOURNEY_PREVIEW_ENABLED=true` in the backend environment. Restart the backend and accept a new bid. Enrollment is written during bid acceptance and applies only to newly created bookings. Previously confirmed bookings and acceptance replays retain their enrollment state. The existing `PROVIDER_BID_VERIFICATION_REQUIRED` policy is independent of this flag. A local value of `false` continues to behave as documented in the [provider bid verification policy](provider-bid-verification-policy.md).

Run only the journey-aware backend against preview data. Every instance serving Start Job must have the persisted guard before any enrollment. A rollback to older code requires a database without enrolled fixtures.

Switching the preview off stops new enrollment and first-time journey starts. Recorded stages remain visible and valid journey replays still work. `/start` requires customer identity confirmation and before-repair evidence to commence an enrolled repair under either flag setting. Keep preview bookings in disposable test data.

## REST contract

Use the same cookie or bearer session as the existing booking endpoints. The assigned provider sends `POST /api/provider/bookings/:bookingId/start-journey` with no body or an empty JSON object and no query parameters. Use the Job UUID as the booking ID. A successful first request returns HTTP 200.

```json
{
  "replayed": false,
  "booking": {
    "id": "40f02ecb-17bf-454d-8d4e-4c2561bf9a45",
    "status": "CONFIRMED",
    "startedAt": null,
    "journeyStage": "ON_THE_WAY",
    "journeyStartedAt": "2026-11-26T10:15:00.123Z",
    "request": {
      "id": "62f02ecb-17bf-454d-8d4e-4c2561bf9a45",
      "status": "CONFIRMED"
    }
  }
}
```

An authorized retry while On the Way returns the same booking payload with `replayed: true`. Both roles' booking detail and list GET responses include `journeyStage` and `journeyStartedAt`. Provider detail additionally returns `canStartJourney` for rendering the action. The POST performs its own validation. Clients should retrieve detail after reconnecting or when a mutation's outcome is uncertain.

| Condition | HTTP response |
| --- | --- |
| Invalid ID, body or query | 400 |
| Missing or invalid session or wrong role | 401 or 403 |
| Missing or foreign booking | Identical 404 |
| Disabled first-time start, ineligible state, inconsistent linkage, or direct Start Job without evidence for an unstarted enrolled booking | 409 |
| Unexpected database failure | Generic 500 |

The transition uses one PostgreSQL Read Committed transaction. It takes the request lock first, then the owned Job lock, then shared locks on the accepted bid and verified provider account. It checks participant and accepted bid alignment and requires both business statuses to remain Confirmed. A committed change touches only the Job's journey fields and uses the database clock after acquiring the locks. Concurrent starts serialize and return one timestamp. Failed commits roll back. Losing eligibility to submit new bids after assignment follows the existing booking policy. Location access, customer restrictions and messaging continue to use their existing policies.

## Tracking interface

The customer route is `/bookings/:bookingId/tracking`. The provider route is `/provider/bookings/:bookingId/tracking`. Each is nested under its Booking Details route and uses the corresponding portal's existing role guard.

- **Customer** opens **Track Service** from Booking Details on any enrolled booking, including before departure.
- **Provider** confirms **Start Journey** on an eligible booking. A validated successful POST opens Service Tracking automatically. A failed POST leaves the provider on the same page. An already-started booking offers **Continue Tracking**. An eligible provider who opens the tracking URL before departure can also start from there.
- **Both roles** can return via **Back to Booking Details** or reopen the tracking URL directly. Booking Details shows the booking, offer, participants, destination, and a concise journey summary. Legacy bookings keep the existing **Start Job** action and have no tracking link. If opened directly, their tracking URL shows persisted historical progress and marks travel unavailable.

The client uses the existing authenticated booking detail endpoint on direct access, refresh and reopening. The server remains responsible for participant authorization, location access, preview enrollment, and mutation validation. Missing and foreign bookings share the existing unavailable message. A rejected refresh due to lost access removes the previously displayed booking data.

The shared tracking view in `src/pages/bookings/BookingsPage.jsx` uses `src/components/ProgressSteps.jsx` and the same map component as Booking Details. The repair request workflow retains its original three labels and layout through its existing `RepairSteps` wrapper. Tracking uses seven read-only milestones with numbered markers, checkmarks and visible status labels. It adapts to two, four or seven columns based on panel width. Connectors join adjacent milestones within each row and turn blue when both have been reached. During On the Way, the saved destination map opens automatically as the largest part of the page. Address and landmark remain available when there is no saved pin or the map cannot load.

Animations are scoped to tracking. Short CSS keyframes animate entrance, changed stage content, persisted blue connectors, checkmarks and the current marker. Controls use motion-safe transitions and the loading skeleton pulses only when motion is allowed. `prefers-reduced-motion` disables these effects while retaining the current-step ring and all progress states. Progress is rendered from the booking response and never waits for an animation.

| Milestone | Persisted evidence and display |
| --- | --- |
| Booking Confirmed | `confirmedAt` records confirmation. This is the current step while the booking is Confirmed and departure has yet to be recorded. |
| On the Way | `journeyStage: ON_THE_WAY` makes this the current step and shows `journeyStartedAt`. Upcoming for enrolled bookings awaiting departure and unavailable for legacy bookings. |
| Arrival | Completes when the provider manually records `arrivedAt`. |
| Identity Verification | Current after arrival, completed on confirmation, and recorded on mismatch. |
| Repair in Progress | Current after repair starts and completed when the provider reports an outcome. The stage uses the recorded `startedAt`. A historical start is recorded for disputed bookings and completed for completed bookings. Upcoming for eligible legacy bookings and identity-confirmed journeys. |
| Service Outcome | Current once the provider finalizes after-repair evidence and reports an outcome. Completed after customer confirmation. |
| Service Completed | `COMPLETED` shows a checkmark and uses `completedAt` when present. A completion timestamp on a disputed booking is shown as recorded. Upcoming during repair and while customer confirmation is pending. Also upcoming for legacy confirmed bookings. |

Both roles see the same milestone states and persisted times. The stage panel supplies the role-specific heading, status and eligible action. Start Journey applies the validated response and refreshes booking detail. A failed transition leaves the displayed progress in place until the server reports a new stage.

### Manual browser verification

1. Apply the migrations on a disposable local database. Enable the preview and run `npm run dev` in `Backend` and `Frontend/Fixly-Client`. Sign in as a customer and provider in separate browser sessions.
2. Submit a request with a saved destination, place an eligible bid and accept it. Open **My Bookings → View Booking** in both sessions. Confirm Booking Details has a short journey summary and the customer can open **Track Service** before departure.
3. On the provider's Booking Details, dismiss **Start Journey** once. Confirm the URL and stage stay unchanged. Reopen it and confirm. Check navigation to **Service Tracking**, the confirmation checkmark, the blue connector, the On the Way highlight, the recorded time and the destination map. Use **Back to Booking Details**, then **Continue Tracking**. The booking should remain under Confirmed.
4. As the customer, check **Provider On the Way** and the same timestamp without a manual refresh. Reload both tracking URLs and confirm progress persists. Continue with the [arrival and identity walkthrough](provider-arrival-verification.md#manual-browser-verification).
5. Check narrow and desktop layouts for intact labels and no horizontal overflow. Tab through the page to confirm milestones are read-only. In browser developer tools, emulate reduced motion, reopen the tracking page and confirm that the links, status and connector still work with animations disabled.
6. Repeat with a manual address and check the saved text. Open the tracking URL as an unrelated provider and confirm the unavailable message. Confirm that a legacy confirmed booking still offers **Start Job** from Booking Details.

The destination map reuses MapLibre GL JS and OpenFreeMap Liberty. During On the Way, the [live location feature](live-location-tracking.md) adds consent-based sharing, snapshot refresh and private OSRM routing. A manual or legacy address still uses saved text. Any ETA quoted in an accepted bid remains labeled as a quote.

Future mobile clients can use the same lifecycle REST contract with bearer authentication and UTC timestamps. The live location contract also supports native clients. See [Service outcome and completion evidence](job-completion-evidence.md) for the final two journey stages and completion concerns.

## Automated verification

Run the backend booking suite with `FIXLY_BOOKING_TEST_DATABASE_URL` set to a migrated disposable PostgreSQL database named `fixly_booking_test`.

- Backend booking and repair request regression suites passed 41 tests with zero skips. Command from `Backend`: `npx tsx --test test/bookingDatabase.test.js test/repairRequest.test.js test/repairRequestRead.test.js`. The booking suite includes preview gating, authorization, rollback at commit, concurrent starts, and the direct Start Job bypass guard.
- Client booking, repair request integration, customer request, service location and authentication boundary suites passed 125 tests with zero skips. Command from `Frontend/Fixly-Client`: `node --test test/bookings.test.js test/repairRequestIntegration.test.js test/customerRequests.test.js test/serviceLocation.test.js test/authBoundary.test.js`. Coverage includes provider navigation after success, staying on Booking Details after failure, both tracking links and the back link, access failures, refresh and reopening, legacy progress gaps, seven read-only milestones and the original repair request indicator.
- ESLint passed for all five changed JavaScript and JSX files. The client production build passed with its existing chunk-size warning.
- Headless Chrome exercised the built application with local API and map-style fixtures. It verified failed and successful provider navigation, Continue Tracking, the back link, reload persistence, the MapLibre destination pin, and the customer Track Service and refresh flow. At 320, 640, and 1024 pixels the seven milestones rendered in two, four, and seven columns without label or page overflow. Emulated reduced motion disabled every tracking animation while retaining progress.
- The two-browser walkthrough with development accounts and the live map style remains a manual verification step.
