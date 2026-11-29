# Customer service location selection

## Workflow

In **Request a service**, enter the service area and address, and optionally add a landmark. **Choose on map** opens the Liberty map. Click or tap the map, drag the pin, or pan with the keyboard and choose **Place pin at map center**. A new or moved pin must be confirmed before saving. **Find my device location** requests browser permission and shows a separate marker and reported accuracy. Choosing that device location places a candidate service pin. Confirm it after checking the address. **Use address only** removes a candidate or confirmed pin. Saving an address without a pin confirms the written destination.

**My Requests → Saved drafts → Continue draft** reopens an owned draft. **Edit service location** restores saved values, and **Save service location** replaces the destination atomically. Changing the address or service area clears the previous pin in the editor. Existing uploaded media remains available after resuming a draft. Submitted requests and confirmed bookings do not offer a location edit.

The customer and assigned provider see the address and landmark in their booking detail. A confirmed coordinate pair can be displayed on the same map in read-only mode. Legacy and manual-only bookings display the available address. The initial map view never creates a saved location.

## Map configuration and privacy

The web client lazy-loads MapLibre GL JS. The default `VITE_SERVICE_MAP_STYLE_URL` is `https://tiles.openfreemap.org/styles/liberty`. A build can point the variable at a compatible public or self-hosted style. OpenFreeMap uses OpenStreetMap data and requires no key, paid API, subscription, or trial. MapLibre renders the source attribution, including OpenStreetMap and OpenMapTiles. Choose a replacement style that retains its required attribution. [OpenFreeMap setup and attribution](https://openfreemap.org/quick_start/)

No external geocoder or router is used. Fixly does not send address strings, coordinates, booking IDs, or account information as parameters to a location API. Viewing the map fetches tiles for the visible area, so the tile host can infer the approximate viewport from tile IDs. GPS permission is requested only when the user presses the device location button. Exact device fixes are transient browser state until a user chooses and confirms a service pin. Browser geolocation requires a secure context or localhost.

The backend keeps discovery, bids, conversation projections, and chat events free of structured exact location fields. Booking detail checks ownership through the Job query before returning a destination. A foreign booking ID returns the same 404 as a missing ID. Exact booking locations are excluded from booking lists, and private location responses use `Cache-Control: private, no-store`. Existing role, account, and bid-verification policies apply.

## Database and native client contract

`RepairRequest` already had `serviceArea`, `detailedAddress`, `latitude`, and `longitude`. The additive migration `20261125000000_service_location_selection` adds nullable `landmark` and `locationSource` fields, with a check for the source/coordinate combination. Existing rows remain intact with a null source and no backfill.

From `Backend`, apply the existing migration sequence to the intended environment and regenerate the client before restarting the API.

```sh
./node_modules/.bin/prisma migrate status --config prisma7.config.ts
./node_modules/.bin/prisma migrate deploy --config prisma7.config.ts
./node_modules/.bin/prisma generate --config prisma7.config.ts
```

Prisma deploy also applies any earlier pending migrations. Review their status for that environment before deployment. This change was migrated on disposable databases only.

`POST /api/repair-requests/drafts` accepts these location fields alongside the current draft fields. `PATCH /api/repair-requests/:requestId/location` takes the same fields as a complete replacement and rejects unrelated fields. Both require an authenticated eligible customer. Example replacement:

```json
{
  "serviceArea": "Islamabad",
  "detailedAddress": "Fixture building, Street 8",
  "landmark": "Fixture park",
  "latitude": 33.7,
  "longitude": 73.05,
  "locationSource": "MAP_PIN"
}
```

Create returns HTTP 201 and a `draft` object. PATCH returns HTTP 200:

```json
{
  "draft": {
    "id": "8e5b55e7-5313-4588-8d42-9c69e2eac884",
    "status": "DRAFT",
    "serviceArea": "Islamabad",
    "detailedAddress": "Fixture building, Street 8",
    "landmark": "Fixture park",
    "latitude": 33.7,
    "longitude": 73.05,
    "locationSource": "MAP_PIN"
  }
}
```

Customer request detail and submission include these fields under `request`. Both role-specific booking detail endpoints include them under `booking.request`. Source values are `MANUAL`, `MAP_PIN`, and `GPS`. A null source can appear in legacy reads. For manual entry, omit the coordinates or send both as null with `MANUAL`. Omitting the source defaults to manual for older clients. PIN and GPS require both coordinates as finite JSON numbers, latitude within ±90 and longitude within ±180. The address must be nonempty and at most 500 characters after trimming, and the optional landmark is limited to 200 characters. The service area must be Islamabad or Rawalpindi. Coordinates are not checked against city boundaries.

Location edits use an owner- and status-scoped update. Invalid input gives 400, a missing or foreign draft gives 404, and a non-draft gives 409. Expired drafts give 410. Changing the address using a manual update clears both coordinates. Native clients should implement the same explicit confirm and replace flow, with platform permission dialogs and local map rendering. Future live GPS should use a separate expiring or streamed location model. The booking destination represents a service address.

## Verification

The disposable PostgreSQL integration test creates a draft, replaces a pin with a manual address, restores a GPS destination, submits, and accepts an offer. It checks manual clearing, malformed and incomplete coordinates, unsupported areas, unauthorized and foreign access, pre-booking discovery, booking detail visibility, and rejected changes after submission. Start Job and the surrounding bidding and messaging regressions were run alongside it.

The frontend tests mock map and geolocation dependencies and cover explicit pin selection and confirmation, permission denial, accuracy, late callbacks, unavailable map, draft restoration, stale-pin clearing, and provider destination display. Changed frontend files passed ESLint and the production build. Vite flagged the size of the lazy map and worker chunks, as well as the application bundle.

- Full backend run on disposable PostgreSQL passed 306 of 312 tests, with no skips. The six failures were the existing profile-update tests. The live email utility is outside the automated suite.
- Full frontend run passed 336 of 339 tests, with no skips. The three known failures were the header Messages indicator and two provider-auth tests that assert older router syntax.
- Liberty served vector tiles for public city-center coordinates in Islamabad and Rawalpindi. A Chromium check using synthetic API and GPS fixtures showed the real Islamabad map, required attribution, and a responsive layout at 1280 px and 390 px. Manual verification with existing accounts remains pending.

## Manual browser verification

1. Migrate the intended local database and start both servers with `npm run dev`. Sign in as the customer and choose **Request New Service**.
2. Choose Islamabad or Rawalpindi, enter an address and optional landmark, and open the map. Pan and zoom, place a pin, and confirm it. Verify that a moved pin needs confirmation again. Try GPS with permission granted and denied.
3. Save a draft. Reopen it from **My Requests → Saved drafts**. Check the restored address and pin under **Edit service location**. Change the address, save without a pin, and verify the previous marker is gone.
4. Add media and submit. In a separate provider session, check that discovery shows the service area. Bid and accept as the customer. Confirm that the assigned provider's booking detail shows the address and landmark and can show the confirmed pin. Try a manual-only booking to verify the address appears without a marker.
5. Try the booking detail as another provider and verify it is unavailable. Reopen the submitted customer request and verify location editing is unavailable.

Coverage varies with OpenStreetMap data. WebGL, a compatible browser, and tile availability affect map rendering. Manual entry is available independently. The [live tracking page](live-location-tracking.md) uses the confirmed destination for road routing, when available. Live customer coordinates remain separate from service location selection. Arrival verification and native apps remain deferred.

## Files

- Backend Prisma schema and migration, `src/services/serviceLocation.js`, repair request service/controller/router, and booking service.
- Client MapLibre dependency, worker and stylesheet configuration, `src/components/location/`, `src/utils/serviceLocation.js`, repair request API/form/summary, My Requests, and booking detail.
- Integration and regression tests for booking, repair request, and map workflows. The booking guides link to this contract.
