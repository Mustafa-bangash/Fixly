# Service outcome and completion evidence

Warranty offering and activation is now integrated. See [Warranty offering and activation](warranty-offering-activation.md) for optional bid terms, pending-bid revision, immutable booking terms and transactional completion/payment activation. This guide’s earlier scope deferrals are superseded for that increment.

In Service Tracking, the assigned provider opens **Record Service Outcome** during **Repair in Progress**. The provider selects 1–5 after-repair photos, enters a final repair description of 1–1,000 characters, and chooses **Resolved**, **Partially resolved**, or **Unresolved**. A successful submission moves both tracking views to **Service Outcome** and keeps the Job and RepairRequest `IN_PROGRESS`.

The booking customer sees the reported outcome and can **Confirm Completion** or **Raise a Concern**. Confirmation acknowledges that the service has ended and is available for every reported outcome. It moves both records to `COMPLETED` and saves the PostgreSQL completion timestamp on the Job. A concern requires a reason and accepts an optional description. It stays open and blocks confirmation until a future authorized resolution. The reported outcome persists through either decision.

After completion, the customer can submit an optional review or return to it later. See [customer reviews and provider ratings](provider-reviews.md).

The completed timeline uses the existing seven milestones. Existing repairs with missing travel or identity history display those milestones as unavailable. Historical completed jobs retain their recorded status and timestamps. An in-progress legacy repair can submit after-repair evidence while preserving its null journey fields.

## Deployment and configuration

From `Backend`, set `DATABASE_URL` to the intended PostgreSQL database and run:

```sh
npx prisma migrate deploy --config prisma7.config.ts
npx prisma generate --config prisma7.config.ts
```

Migration `20261202000000_job_completion_evidence` adds the nullable `Job.serviceOutcome` and `Job.outcomeReportedAt` fields, the `SERVICE_OUTCOME` journey stage, and the `SERVICE_COMPLETION_CONCERN` dispute kind. It checks outcome, journey stage, status, and timestamp consistency. The existing `Dispute(jobId, kind)` constraint allows one completion concern per job. The existing partial evidence index limits each job and stage to one uploading or finalized batch. Existing rows need no backfill. The Job retains the journey stage after confirmation and the completed status drives the final milestone.

Use the existing `CLOUDINARY_CLOUD_NAME`, `CLOUDINARY_API_KEY`, `CLOUDINARY_API_SECRET`, and `CLIENT_URL` configuration. The reverse proxy should accept multipart requests of at least 26 MiB and allow time for both client and Cloudinary uploads. For a new booking walkthrough, enable the existing [journey preview](job-journey-tracking.md). No additional services or configuration keys are required.

## Authenticated REST API

These routes use the existing session cookie or bearer token, the Job UUID, and `Cache-Control: private, no-store`. Query parameters are rejected.

| Method and path | Who | Input |
| --- | --- | --- |
| `POST /api/provider/bookings/:id/service-outcome` | Assigned provider | Multipart `description`, `outcome`, 1–5 repeated `photos` fields, UUID `Idempotency-Key` header |
| `GET /api/provider/bookings/:id/after-repair-evidence` | Assigned provider | Returns `{ evidence: null }` until finalization, then `{ evidence: { description, savedAt, expiresAt, photos: [{ position, url }] } }` |
| `POST /api/customer/bookings/:id/confirm-completion` | Booking customer | Empty JSON object or no body |
| `POST /api/customer/bookings/:id/completion-concern` | Booking customer | JSON `reason` (1–120 trimmed characters) and optional `description` (up to 1,000 trimmed characters) |

Mutation responses are `{ replayed, booking }` with the Job and request statuses, journey stage, service outcome, report and completion timestamps, and `completionConcernOpen`. Booking detail returns the same persisted outcome and concern indicator, and booking lists expose the reported outcome and report timestamp when present. Evidence descriptions, photo URLs, and concern details are omitted from participant booking payloads and socket events.

Uploads reuse the same key and ordered payload on retry. A matching finalized submission returns the stored result without re-uploading, including after completion. A changed payload, second submission, blocked transition, or conflicting customer decision returns 409. Identical concern retries replay while the booking is in progress. Confirmation retries replay the persisted completion timestamp. Invalid input returns 400, oversized uploads return 413, provider upload rate limits return 429, and storage failures return 503. After an uncertain response, retrieve booking detail before retrying.

## Transactions, evidence, and synchronization

The provider route checks ownership and lifecycle before multipart parsing. Sharp decodes the file content and accepts single-frame JPEG, PNG, and WebP up to 5 MiB and 24 megapixels per photo. Shared evidence code reserves a `RepairEvidence` batch with stage `AFTER`, uploads original bytes to authenticated Cloudinary storage, and finalizes the batch and Job outcome in one PostgreSQL transaction. The payload hash includes the selected outcome, normalized description, and ordered photo bytes. The reservation expires after 15 minutes. Failed or expired batches enter cleanup with a five-minute grace period. The existing worker deletes orphan assets by their reserved IDs and retries failed deletions. Finalized assets are retained and the provider receives five-minute signed delivery URLs. See [before-repair evidence](repair-progress-evidence.md) for cleanup and storage details.

Writes lock RepairRequest first and Job second. The final upload transaction rechecks role, session, booking relations, transition eligibility, and the reservation. Both customer actions take those same locks and require the matching finalized after-repair batch. A racing confirmation and concern cannot both succeed. Confirmation writes the Job completion timestamp and both statuses atomically. The UI keeps completed bookings and saved evidence read-only.

The existing participant-scoped Socket.IO channel publishes the Job UUID after each committed change. Both tracking pages refetch authorized booking detail following an event, reconnect, visibility change, or polling interval. Native clients can use the same REST endpoints and reconcile on reconnect or uncertain responses.

## Automated verification

Set `FIXLY_EVIDENCE_TEST_DATABASE_URL`, `FIXLY_BOOKING_TEST_DATABASE_URL`, and `FIXLY_LOCATION_TEST_DATABASE_URL` to migrated disposable PostgreSQL databases named `fixly_booking_test_evidence`, `fixly_booking_test`, and `fixly_location_test`.

```sh
# Backend
npx prisma validate --config prisma7.config.ts
npx tsx --test test/repairEvidenceDatabase.test.js test/bookingDatabase.test.js test/liveBookingLocation.test.js test/repairRequest.test.js test/repairRequestRead.test.js

# Frontend/Fixly-Client
node --test test/bookings.test.js test/liveLocation.test.js test/serviceLocation.test.js test/repairRequestIntegration.test.js test/customerRequests.test.js test/authBoundary.test.js
npx eslint src/api/bookingApi.js src/pages/bookings/{BookingsPage,BeforeRepairEvidence,JourneyDecisionActions}.jsx test/bookings.test.js
npm run build
```

The evidence suite runs authenticated HTTP and Socket.IO against real PostgreSQL with mocked Cloudinary upload and deletion. It covers all outcomes, authorization, signed evidence access, validation, premature confirmation, retries, concurrent submissions and decisions, orphan cleanup, forced PostgreSQL rollback, and legacy repairs. Frontend tests exercise both roles, evidence validation and retry, live reconciliation, decision dialogs, the full timeline, and reopen persistence.

## Manual verification

1. Open the assigned provider and booking customer in separate sessions. Accept a bid, start the journey, mark arrival, verify identity, and start repair with before-repair evidence.
2. On the provider tracking page, open **Record Service Outcome**. Use a mobile camera and gallery over HTTPS to add photos. Remove a preview, submit a final description and **Unresolved**, and observe upload progress. To test retry, interrupt an upload and restore connectivity before retrying.
3. Check that both pages show **Service Outcome** while the records remain in progress. Reload both sessions and confirm that only the assigned provider can see both saved evidence sets.
4. Confirm completion in the customer session. Compare timestamps and timeline checkmarks in both sessions, then reload. The outcome should still read **Unresolved**.
5. Repeat on a second booking and raise a concern. Verify a blank reason is rejected, both sessions show the block after submission, and the booking stays in progress after reload.

## Limitations

Completion requires an explicit customer decision. Open concerns need a future authorized resolution workflow. The integration tests mock Cloudinary, so live delivery and physical mobile camera capture require manual verification. Supported photo formats exclude HEIC, AVIF, and animated images.
