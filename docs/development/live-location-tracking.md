# Live location and road routing

Service Tracking shows shared device positions during **On the Way** on the existing customer and provider booking tracking routes. Either participant can choose **Share My Location**. The service destination is the pin confirmed on the repair request. A participant's live location has its own marker and never changes that pin or the written address. The seven milestones, departure timestamp, and business status remain driven by the booking lifecycle.

## Architecture

- `Backend/src/services/liveLocationService.js` owns authorization, consent, sample ordering, persistence, freshness, and cleanup. The booking router exposes authenticated REST endpoints through `liveLocationController.js`. The server runs cleanup every 30 seconds.
- `Backend/src/services/liveLocationSocket.js` adds a booking-specific namespace to the existing Socket.IO server. Messages invalidate the snapshot and contain only the booking ID. The browser also fetches a snapshot at startup, on reconnect, and every 10 seconds. Messaging continues on its existing namespace.
- `Backend/src/services/bookingRouting.js` uses a private configurable OSRM origin. It calculates driving routes entirely from previously authorized server coordinates.
- The client uses `liveLocationApi.js` and `useLiveBookingLocation.js` for browser geolocation, consent and reconnect. `LiveServiceTracking.jsx` and the shared `ServiceMap.jsx` render the destination, route and live participants. `useLiveMap.js` updates existing MapLibre markers and layers. It interpolates only between two received fixes for 400 ms and jumps directly to the new fix with reduced motion. The map initially fits the destination, shared positions and first route as they become available, until the user explores or takes control. Fit, follow, recenter, fullscreen, zoom and pan are available.

## Configuration and migration

Apply the additive `20261129000000_add_live_booking_location` migration to the intended database. From `Backend`:

```sh
npx prisma migrate deploy --config prisma7.config.ts
npx prisma generate --config prisma7.config.ts
```

Keep the existing journey preview configuration for enrolling and starting journeys in development. Turning off preview enrollment leaves already-persisted On the Way journeys readable. The live-location changes do not alter local bidding verification. Set `CLIENT_URL` to the exact browser origin so the REST CORS and Socket.IO origin checks agree. Leave `BOOKING_OSRM_URL` empty to use live location without road routes.

The `BookingLiveLocation` table holds at most one latest sample and one consent record per booking role. The booking foreign key cascades on deletion. The existing `ProviderLocationPing` table is unused by this flow. Backups containing location data follow the database's own retention schedule.

## REST contract

Base path is `/api/customer/bookings/:bookingId/location` or `/api/provider/bookings/:bookingId/location`. Use the web session cookie or `Authorization: Bearer <token>`. The booking UUID comes from the URL. Responses use `Cache-Control: private, no-store`. The role is derived from the session, and the provider/customer IDs are derived from the booking. Unknown or foreign bookings return 404. Ineligible snapshots return `{ "eligible": false, "participants": [] }`. Missing, revoked or expired sessions fail authentication. Writes to an ineligible journey return 409, except that revocation is permitted for an authorized owner even after the stage closes.

| Method and suffix | Operation |
| --- | --- |
| `GET /` (base path, no suffix) | Read eligibility, server time, authorized participants, their sharing states, latest usable positions and the confirmed destination when coordinates exist. |
| `PUT /sharing` | Start with `{ "enabled": true, "lease": "<new UUID>", "revision": null }`. Use the latest own `sharingRevision` instead of `null` after the first consent change. A successful start returns the current `revision`. Stop with `{ "enabled": false, "lease": "<current UUID>" }`. Use `lease: null` for an explicit stop across this account's devices. |
| `POST /` (base path, no suffix) | Upload a fix for the active lease. The server returns `accepted` and `changed`. An exact replay or older fix is ignored. Invalid input is 400, changed or expired consent is 409, and excess requests receive 429. |
| `GET /route` | Returns 409 after arrival or `{ "route": null }` when a road route is unavailable during travel. Otherwise, `route` contains a GeoJSON LineString, `distanceMetres`, `durationSeconds`, `calculatedAt` and `originCapturedAt`. |

A sample body uses time in Unix milliseconds. Accuracy is in metres, optional heading in degrees clockwise from north, and optional speed in metres per second.

```json
{
  "lease": "3885de7e-e4ea-4916-9e56-8057f8c192e2",
  "latitude": 33.7,
  "longitude": 73.05,
  "accuracy": 12,
  "heading": 90,
  "speed": 6.5,
  "capturedAt": 1795690000000
}
```

A snapshot provides `role`, `userId`, `sharing`, `sharingStartedAt`, `sharingUntil`, and `position` for each participant. Only the requester gets their own `sharingRevision`, and neither participant receives a lease from this endpoint. Position records carry the original sample fields plus `receivedAt` (ISO 8601), `freshUntil`, and `visibleUntil`. The latter two and the sharing timestamps are Unix milliseconds.

```json
{
  "eligible": true,
  "serverTime": 1795690001000,
  "participants": [
    {
      "role": "CUSTOMER",
      "userId": "<assigned customer UUID>",
      "sharing": false,
      "sharingRevision": null,
      "sharingStartedAt": null,
      "sharingUntil": null,
      "position": null
    },
    {
      "role": "PROVIDER",
      "userId": "<assigned provider UUID>",
      "sharing": true,
      "sharingStartedAt": 1795690000000,
      "sharingUntil": 1795690091000,
      "position": {
        "latitude": 33.7,
        "longitude": 73.05,
        "accuracy": 12,
        "heading": 90,
        "speed": 6.5,
        "capturedAt": 1795690000000,
        "receivedAt": "2026-11-26T10:46:41.000Z",
        "freshUntil": 1795690030000,
        "visibleUntil": 1795690060000
      }
    }
  ],
  "destination": { "latitude": 33.72, "longitude": 73.08 }
}
```

## Socket.IO and native clients

Connect to namespace `/booking-location` using the authenticated cookie or Socket.IO handshake `auth: { token: "<bearer JWT>" }`. Browser requests must carry the allowed origin when an Origin header is present. Native clients can omit Origin and authenticate with the token.

1. Emit `location:subscribe` with the booking UUID and an acknowledgement callback. A successful acknowledgement is `{ "ok": true }`; errors return `{ "ok": false, "status": 404 }` or the appropriate status. A socket tracks one booking at a time.
2. On `location:changed` with `{ "bookingId": "<UUID>" }`, fetch a new REST snapshot. Notifications are published after commit and every receiving socket is reauthorized before delivery. Precise coordinates never travel in socket events.
3. On reconnect or when opening the tracking screen, subscribe again and always read a snapshot. Emit `location:unsubscribe` or disconnect when the view closes. Renew expired credentials via the existing auth flow and reconnect. Native apps can use the same REST consent and location contracts with their own system permission and foreground/background lifecycle controls.

## Privacy and expiry

- Updates are permitted only while the Job and RepairRequest remain Confirmed, the persisted journey is On the Way, neither job repair timestamp is set, and both linked accounts and the accepted bid remain eligible. Assigned-provider access follows the existing booking policy for changes to bid eligibility. A suspended customer or unverified participant disables live tracking for the pair. Existing restrictions on opening new requests remain unchanged.
- The server validates finite coordinates, accuracy (0–10,000 m), optional heading/speed, request size, and capture time (up to 30 seconds old or 5 seconds ahead). It rejects unknown fields, derives identities from authentication, checks token versions, and serializes writes by booking. Accepted samples are limited to one per role every four seconds. REST requests have an additional account limit of 100 per minute per process, with stop exempt from that limiter. Subscriptions are rate-limited per socket.
- One lease per role prevents concurrent devices from posting over each other. A newer explicit grant replaces the previous device using a compare-and-set revision. Stopping clears the persisted position in the same transaction. Delayed samples cannot enable sharing, and an old device's cleanup will not stop the replacement lease. Stop from a reopened tracking page can revoke the account's current lease.
- Samples become stale 30 seconds after capture and disappear after 60 seconds. A position is hidden immediately on revocation, no longer satisfying the lifecycle/access gate, or lease expiry. The lease expires exactly 90 seconds after the server grants consent or receives the last accepted sample, whichever is later. A known sign-in token expiry can shorten that interval. Cleanup removes stored coordinates after expiry or ineligibility, with up to a 30-second sweep delay after the storage cutoff. Small consent tombstones remain with the booking to reject delayed grants. There is no movement history.
- The browser submits at most once every five seconds for accepted fixes. It skips moves under eight metres until a real fix is at least 15 seconds newer, except that a reading that improves from over 100 m to 100 m or better can be sent after five seconds even while stationary. An HTTP success counts as shared only when the server returns `accepted: true`. Page suspension clears the watcher. Explicit stop, app navigation away, logout and permission denial attempt revocation. If revocation cannot reach the server, the normal expiry still applies.
- Only authorized participants can read the exact positions. OSRM receives only two coordinates and no participant identities. OpenFreeMap receives ordinary map asset and tile requests for the visible area. Keep the routing endpoint private and disable access logs containing request paths on the router or proxy. The system validates submitted fixes but cannot attest that a modified device reports genuine coordinates.

## Browser location acquisition

After explicit consent, Fixly starts a standard-accuracy watch with a 12-second acquisition timeout. This lets the browser use OS or network positioning on desktop. Fixly requests higher accuracy with a 20-second timeout when the standard watch times out, is unavailable, or reports a poor or invalid reading. After successfully sharing an approximate reading, it waits for the five-second submission interval before asking for a finer reading. If the higher-accuracy watch times out or is unavailable, Fixly returns to standard accuracy once. Both modes request a fresh browser reading with `maximumAge: 0` and submit the original capture timestamp. A browser may wait for permission or foreground visibility before its acquisition timeout starts. [W3C Geolocation API](https://www.w3.org/TR/geolocation/#position_options_interface)

A reading over 100 m and up to 10 km can be shared as approximate. Both participants see the reported accuracy, and a provider reading over 100 m leaves routing and ETA unavailable. Readings over 10 km, malformed coordinates and out-of-window timestamps are withheld. The provider or customer sharing their location sees separate feedback for denied permission, acquisition timeout, unavailable location, poor accuracy and rejected uploads. **Retry Location** restarts acquisition under the current consent lease without reloading. If consent has expired or was revoked, use **Share My Location** to grant it again.

The earlier “No usable GPS fix” message came from the browser success callback when local validation rejected a reading. It grouped invalid coordinates, invalid accuracy or timestamps, and accuracy above the former 5 km ceiling. The reported session did not include the rejected reading or its validation reason, so the specific failing field is unconfirmed.

## Screen wake lock and foreground recovery

While the provider actively shares from a visible tracking page, Fixly requests a screen wake lock if the browser supports it. Sharing still works if the API is missing or the browser refuses the lock. The lock is released on stop, revocation, ineligibility, page exit, or when the page is hidden. The browser can also release it, for example in power-saving mode. [W3C Screen Wake Lock API](https://www.w3.org/TR/screen-wake-lock/)

A five-second screen lock can interrupt browser work while the server lease is still active. Fixly reconciles its socket and location watch when the page returns to the foreground. A short lock leaves a recently renewed 90-second server lease valid unless sign-in expires, consent changes or the booking becomes ineligible. [Chrome Page Lifecycle](https://developer.chrome.com/docs/web-platform/page-lifecycle-api) · [Socket.IO client API](https://socket.io/docs/v4/client-api/#socketactive)

Fixly suspends the watch and cancels pending location work when the page is hidden or frozen. Visibility, focus and browser resume events share a recovery path that requests a fresh authorized snapshot, reconnects a stalled socket, and avoids repeating an acknowledged or pending subscription. It starts one fresh GPS watch and requests a provider wake lock only after the server confirms the same active, unexpired consent revision. A first fix blocked by upload throttling gets one automatic retry. After expiry or revocation the provider sees an instruction to select **Share My Location** again. An ineligible booking cannot resume sharing. When fixes stop arriving, viewers see **Last known** after 30 seconds. After 60 seconds the marker disappears and the viewer sees **Location temporarily unavailable** if sharing is still active. Route and ETA are withheld once the provider fix is stale.

Screen wake lock can keep the display awake during foreground use. Browsers can pause GPS or JavaScript when the app is backgrounded or the phone is locked, including when the user presses the power button. A future native mobile client should use platform background location APIs, OS permissions and visible sharing controls, and reuse Fixly's authenticated booking consent, upload and revocation contracts.

### Android pagehide and consent recovery

The Android trace confirmed that the client recovered a valid consent revision, connected its socket, and then received `pagehide` with `persisted: false`. The old handler interpreted that event as an intentional stop and revoked the lease. The next tracking mount found no active grant. The regression reproduced this sequence and failed at the premature revocation before the correction.

Both forms of `pagehide` now pause location acquisition, abort pending location work and release screen wake lock. The tab keeps the lease ID, revision and participant and booking scope in session storage. It stores no coordinates or sign-in credentials there. Before restarting location after restoration, reload or remount, the client fetches an authenticated snapshot and checks eligibility, the participant identity, the same revision and server-side expiry. Recovery does not issue a new consent grant. The server's 90-second inactivity limit and sign-in expiry cap still apply.

**Stop Sharing**, logout and navigation to a different Fixly route clear the saved recovery state and request revocation of the matching lease. If the browser closes or leaves the site through a full-document navigation, foreground location work stops immediately. Since those browser events can also mean restoration or reload, any server grant left behind expires under the normal limit. Revoked, expired, replaced or ineligible consent cannot be recovered.

Android acceptance passed on the affected phone. Live sharing resumed after a manual screen lock and after a page refresh while consent was valid. Sharing stayed off after consent expired and after **Stop Sharing**. The customer received real provider positions, and the Android/laptop walkthrough also confirmed OSRM road routing, distance and ETA. The temporary development tracing code was removed after acceptance.

## Local OSRM for Islamabad and Rawalpindi

The [Fixly OSRM runbook](../../infrastructure/osrm/README.md) covers setup, readiness, data refresh, rollback, and shared deployment. From the repository root, run `./infrastructure/osrm/setup.sh` to build the Geofabrik Pakistan road graph and start the loopback-only router. Setup probes a real route from the host before activating a new graph and after starting OSRM on port 5001. Setup also repairs `pakistan.osrm*` file modes to `0644` on new and reused releases so the capability-restricted router can read them. Completed graphs survive probe failures. If an older setup exited with code 127 because Bash was absent inside the container, rerun setup to reuse the checksum-verified cached PBF and rebuild only if the processed graph is missing. Then run `./infrastructure/osrm/verify.sh --restart`.

Set `BOOKING_OSRM_URL=http://127.0.0.1:5001` in `Backend/.env` for a backend running on the same host, then restart the backend through its usual development command. For a shared environment, configure the URL on the backend host. Browsers continue to call the authenticated Fixly API. The OSRM route estimates use the car profile and OpenStreetMap data. Live traffic is unavailable.

The server takes the provider's fresh position when accuracy is 100 m or better, plus the saved service destination coordinates. It uses an in-memory, bounded cache to coalesce requests. It recalculates when the provider moves at least 25 m or deviates over 45 m from the route, with a minimum interval of 12 seconds for a stable destination and grant. Cache entries expire after 35 seconds. A response must still match the consent epoch, current eligibility, destination and a nearby recent position before being returned. The adapter times out after 3.5 seconds and rejects invalid route data. Unconfigured routing, poor GPS, a manual address, timeout or no road match leave route and ETA unavailable while sharing continues. No public routing demo is used.

## Optional HTTPS testing on Android

Use the laptop's LAN address on a trusted network. The phone must trust the local CA, and the certificate must list the laptop IP in its Subject Alternative Names. The Vite mode reads `~/.local/share/fixly-certs/fixly.pem` and `fixly-key.pem` from the host. Set `FIXLY_CERT_DIR` in the frontend shell to use another directory outside the checkout. Keep the private key on the laptop. If the laptop IP changes, update the URL and bind address below and use a certificate that covers the new IP. If the phone cannot connect, confirm both devices are on the same network and the laptop firewall allows TCP 5173 from that network.

Start the backend in one terminal from the repository root:

```sh
cd Backend
NODE_ENV=development PORT=5000 FIXLY_BIND_HOST=127.0.0.1 \
  CLIENT_URL=https://192.168.100.251:5173 AUTH_COOKIE_SECURE=true npm run dev
```

Start Vite in a second terminal from the repository root:

```sh
cd Frontend/Fixly-Client
npm run dev:https -- --host 192.168.100.251
```

Open **https://192.168.100.251:5173** on Android and use the same origin for the laptop's test browser. Sign in on HTTPS for this test. The opt-in mode serves Axios at the relative `/api` base even if `VITE_API_URL` is configured. Vite proxies `/api` and `/socket.io` to Express on `127.0.0.1:5000`, including Socket.IO polling and WebSocket upgrades for Messaging and live tracking. The browser origin reaches the backend unchanged, so `CLIENT_URL` must exactly match the HTTPS origin above. Login uses the existing host-only, Secure, HttpOnly, SameSite=Lax session cookie. OSRM remains at `BOOKING_OSRM_URL=http://127.0.0.1:5001` on the backend.

Log in on both devices with separate booking roles, open an **On the Way** booking, and select **Share My Location** on Android. Confirm the laptop receives the marker and that Messaging and live tracking both connect. In browser developer tools, verify that API requests use HTTPS and that `/socket.io/` can upgrade to WSS. Browser location permission and Android's device location setting must both allow the test.

To return to ordinary development, stop these processes and start both with their usual `npm run dev` commands and normal backend environment. The inline backend overrides apply only to the command above. Production builds and Vite preview use the existing API URL configuration.

## Manual verification

1. Apply the migration to a disposable development database. Enable journey preview, run both applications, and book a service with a confirmed map pin and landmark.
2. Use separate customer and provider browser sessions. On a phone use the optional HTTPS setup above or an HTTPS deployment. A LAN HTTP address generally cannot request location.
3. Start the provider's journey. Confirm both tracking pages show On the Way and the same departure time. Verify that no live markers appear until sharing is explicitly approved. Grant provider sharing, then optional customer sharing. Confirm both participants see the appropriate markers and accuracy and that the destination remains separate.
4. On the affected desktop, test a real network-based reading with separate provider and customer sessions. Confirm approximate readings show an accuracy warning, and that Retry Location recovers after a timeout or unavailable reading without reloading. Check denied and revoked permissions, offline and reconnect, and both Stop Sharing actions. Check that an old fix becomes last known and disappears, and that a foreign account cannot open or subscribe to the booking.
5. On an HTTPS mobile session, test a real higher-accuracy reading and confirm the customer receives the provider marker. With a fresh reading of 100 m accuracy or better and OSRM running, check the route follows roads to the saved pin. Move on a safe route as a passenger to verify recalculation. Check distance and estimated time. Turn OSRM off and confirm sharing continues without an ETA. Repeat with a manual address.
6. Verify fit, follow, fullscreen, zoom, panning and reduced motion at mobile and desktop widths. Confirm that manual panning disengages follow.
7. On Android, verify the screen stays on while the provider shares in the foreground, then check that **Stop Sharing** releases the lock. On a second session, manually lock the provider phone. Confirm the customer sees **Last known** and then the marker disappears if no new readings arrive. Return before the lease expires and verify the watcher, wake lock and socket recover under the same grant. Repeat after expiry and verify sharing stays paused until explicitly started again.

Socket push and the route cache are process-local. Deployments with multiple backend replicas rely on REST reconciliation unless they configure a shared Socket.IO adapter. Manual arrival deletes both participants’ leases and stored positions and ends GPS acquisition on both clients. See [arrival and identity verification](provider-arrival-verification.md).

## Automated verification

The merge check passed 113 focused frontend tests, ESLint for the changed tracking and HTTPS setup files, and the production build. Vite reported its existing chunk-size warning. The suite covers the Android `pagehide` regression, cached restoration, explicit stop and logout, navigation away, socket recovery, stale locations, and refusal to recover expired, revoked, replaced, ineligible or mismatched-account consent.

From `Frontend/Fixly-Client`:

```sh
node --experimental-test-isolation=none --test test/{liveLocation,bookings,httpsMobile,authBoundary,serviceLocation,repairRequestIntegration,passwordRecovery}.test.js
npm run build
```

The backend accuracy/freshness and authentication-cookie checks passed. The full PostgreSQL and Socket.IO integration suite could not run during the merge check because the sandbox blocked both TCP and Unix socket listeners for a freshly initialized disposable PostgreSQL cluster. On a host with local listener access, create a disposable database named `fixly_location_test`, then run from `Backend` with its connection string in `FIXLY_LOCATION_TEST_DATABASE_URL`:

```sh
DATABASE_URL="$FIXLY_LOCATION_TEST_DATABASE_URL" npx prisma migrate deploy --config prisma7.config.ts
node --import tsx --experimental-test-isolation=none --test test/liveBookingLocation.test.js test/authCookieOptions.test.js
```

The host confirmed real OSRM road routing and restart verification using the permanent Compose service. The [OSRM runbook](../../infrastructure/osrm/README.md) includes the independent route and restart check.
