# Repair progress and before-repair evidence

After the customer confirms identity, the provider opens Service Tracking, records the initial problem, and selects one to five before-repair photos. **Start Job** submits the evidence and starts repair. While the provider prepares, the customer sees a waiting message. Both tracking views show **Repair in Progress** and the persisted start timestamp after commit. The seven milestones and the preview configuration are unchanged.

Legacy bookings with null journey fields retain the original Start Job action. Previously started repairs keep their existing start timestamps and can replay the legacy JSON request. If they have no evidence, the provider view shows its absence. Every journey-enabled booking that has yet to start requires evidence after identity confirmation. An identity mismatch continues to block repair start.

## Database and deployment

From `Backend`, point `DATABASE_URL` at the intended PostgreSQL database:

```sh
npx prisma migrate deploy --config prisma7.config.ts
npx prisma generate --config prisma7.config.ts
```

Migration `20261201000000_add_repair_evidence` adds `RepairEvidence`, linked to `Job` and classified by the existing `MediaStage` enum. This feature writes stage `BEFORE`. The row stores the initial description, ordered photo formats, idempotency key and payload hash, reservation and finalization timestamps, and a cleanup deadline. Cloudinary IDs derive from the evidence UUID and photo order. Finalized evidence and its job reference are retained for authorized investigation. Existing bookings and repairs require no backfill.

The partial unique index permits one uploading or finalized batch per job and stage. Check constraints enforce photo counts, supported formats, normalized description length, and consistency between state and timestamps. The request and Job locks follow the existing booking lock order. The first transaction reserves the evidence batch and commits before Cloudinary I/O. The final transaction verifies eligibility and the upload lease again, then finalizes evidence and updates both business records to `IN_PROGRESS` with one PostgreSQL-generated timestamp. A failed final write rolls the entire transition back. Deploy the evidence-aware backend to every instance serving Start Job before enabling the new form.

## REST API

Use the existing authenticated session cookie or bearer token and the Job UUID. Evidence routes require the assigned provider. Booking and evidence responses use `Cache-Control: private, no-store`.

| Endpoint | Request | Result |
| --- | --- | --- |
| `POST /api/provider/bookings/:bookingId/start` | `multipart/form-data`, UUID `Idempotency-Key` header, one `description` text field, and 1–5 repeated `photos` file fields | The existing `{ replayed, booking }` response including the persisted `startedAt` and both business statuses |
| `POST /api/provider/bookings/:bookingId/start` | No body or JSON `{}` | Existing legacy start and previously-started replay. Unstarted enrolled bookings return 409. |
| `GET /api/provider/bookings/:bookingId/before-repair-evidence` | No query parameters | `{ evidence: { description, savedAt, expiresAt, photos: [{ position, url }] } }` after repair starts, or `{ evidence: null }` for historical repairs with no saved evidence |

The multipart route validates ownership and lifecycle before parsing file data and rate limits attempts per provider. The server decodes each image with Sharp to check actual content. Supported formats are single-frame JPEG, PNG and WebP. The byte limit is 5,242,880 per photo and the decoded input limit is 24 megapixels per photo. Descriptions must contain 1–1,000 characters after trimming. Invalid input returns 400, oversized photos return 413, rate limits return 429, and Cloudinary upload failures return 503. Missing or foreign bookings return 404. An invalid session or role receives the existing authentication response.

Clients should reuse the key and ordered payload on retry. Once committed, matching retries replay the original timestamp without uploading again. A conflicting payload or active upload returns 409. After an uncertain response, retrieve booking detail to check whether the repair started. The web form keeps photos and description for retries while the page remains open. The same REST workflow supports native clients.

The existing booking Socket.IO channel publishes only the booking UUID after commit. Both participants reconcile through ordinary booking detail on that event, after reconnect, and on polling fallback. Customer lists, detail, and socket events contain no photo URLs or evidence descriptions. The provider view requests evidence separately.

## Cloudinary and cleanup

Set the existing `CLOUDINARY_CLOUD_NAME`, `CLOUDINARY_API_KEY` and `CLOUDINARY_API_SECRET` backend variables. Keep all instances and the cleanup scheduler pointed at the same Cloudinary environment. No additional credentials, token-auth plan, or service are required. The existing client origin configuration must permit the web client’s authenticated requests and the multipart request’s `Idempotency-Key` preflight. For a reverse proxy, allow a multipart request of at least 26 MiB and enough request time for the client upload and Cloudinary calls.

Cloudinary receives the original bytes under `fixly/repair-evidence/<evidence UUID>/<position>` as authenticated image assets without overwrites. Fixly stores no public delivery URL. The provider-only API issues five-minute signed Cloudinary download URLs. These URLs grant temporary bearer access, so clients should keep them out of logs and persistent storage. The provider UI lazy-loads saved images and can retrieve fresh links after expiry. This path uses signed original delivery and adds no public thumbnails or CDN transforms.

Every expected Cloudinary ID is known before external I/O. If a cloud write fails, including a timeout with an uncertain remote result, the batch moves to cleanup with a five-minute grace period. If the process stops or the database is unavailable, a 15-minute upload lease expires and cleanup applies the same grace period before deletion. The worker runs at startup and every five minutes. It claims due batches in PostgreSQL with `FOR UPDATE SKIP LOCKED`, deletes authenticated assets idempotently and retains the batch for retry if any deletion fails. Finalized batches are excluded from cleanup. Fixly uses a later attempt's new asset IDs to keep the retry independent of older deletion work.

## Automated verification

Run these commands with migrated disposable databases named `fixly_booking_test_evidence`, `fixly_booking_test`, and `fixly_location_test`. Set `FIXLY_EVIDENCE_TEST_DATABASE_URL`, `FIXLY_BOOKING_TEST_DATABASE_URL`, and `FIXLY_LOCATION_TEST_DATABASE_URL` to their respective URLs.

```sh
# Backend
npx prisma validate --config prisma7.config.ts
npx tsx --test test/repairEvidenceDatabase.test.js test/bookingDatabase.test.js test/liveBookingLocation.test.js test/repairRequest.test.js test/repairRequestRead.test.js

# Frontend/Fixly-Client
node --test test/bookings.test.js test/liveLocation.test.js test/serviceLocation.test.js test/repairRequestIntegration.test.js test/customerRequests.test.js test/authBoundary.test.js
npx eslint src/api/bookingApi.js src/pages/bookings/BookingsPage.jsx src/pages/bookings/BeforeRepairEvidence.jsx test/bookings.test.js
npm run build
```

The evidence integration suite uses real PostgreSQL, authenticated HTTP and Socket.IO, with the Cloudinary upload and destroy boundary mocked. Cases include original-byte preservation, signed access, unauthorized reads, concurrent starts, malformed and oversized images, partial uploads, retried cleanup, stale batches, legacy repairs and forced transactional rollback. Frontend tests cover camera and gallery inputs, validation, previews, removal, progress, retry, role privacy, socket reconciliation and reload.

## Manual browser verification

1. Use a disposable database and the regular Cloudinary development credentials. Enable the journey preview, then sign in as the assigned provider and customer in separate browser sessions. Accept a bid, start the journey, mark arrival and confirm the provider's identity.
2. Verify the customer sees the waiting message. On the provider tracking page, take a photo on a mobile device served over HTTPS, add a gallery photo, remove one preview, and enter a description. Confirm that invalid files and a missing description prevent submission.
3. Start Job on a throttled connection. Verify upload progress, then ensure both tracking pages show Repair in Progress without reloading and display the same persisted time. Reload the provider page and confirm the read-only description and photos are present. Verify the customer never sees an evidence form or evidence content.
4. Repeat with a blocked upload and retry after restoring connectivity. The repair remains Confirmed until an attempt saves the entire batch. Try the evidence endpoint with an unrelated provider and with the customer session. Check that the unsigned authenticated Cloudinary endpoint cannot deliver the asset and a signed link expires.
5. Open a previously started booking without evidence and an eligible legacy booking. Verify the historical start time and the legacy direct Start Job action.

## Limitations

Evidence requires a network connection. HEIC, AVIF and animated images are unsupported. Live Cloudinary delivery and physical mobile camera capture require the manual walkthrough. See [Service outcome and completion evidence](job-completion-evidence.md) for the shared after-repair upload and customer decision workflows.
