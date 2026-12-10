# Warranty dispute escalation — Increment 5

Implemented 10 December 2026 on the existing `feature/warranty-offering-activation` branch, verified by reading `.git/HEAD` directly. No Git commands were executed and no branch was created. The development database was not migrated, reset or modified.

## Business rules and eligibility

Only the original customer may escalate a managed, active warranty claim. The server checks original claim timeliness: `warrantyActivatedAt <= claim.createdAt < warrantyExpiresAt`. Current warranty expiry does not disqualify a timely claim. Closed, withdrawn, already escalated and unmapped historical claims cannot open another dispute. No timestamp, status, outcome, appointment or quote supplied by the client is accepted as an eligibility fact.

Each submission selects one structured reason and requires a trimmed supporting description of 1–1,000 characters. Up to five supporting photos are optional. Eligibility is computed from persisted state under the same request/Job locks as claim responses, scheduling, repair and withdrawal:

| Reason | Persisted requirements |
| --- | --- |
| PROVIDER_REJECTION | Managed REJECTED claim with a recorded rejection reason and provider response timestamp; rejection has not been acknowledged/closed. |
| NO_RESPONSE | SUBMITTED claim with no provider response, and server time greater than or equal to responseDueAt. The stored deadline is exactly 24 hours after submission. |
| MISSED_APPOINTMENT | ACCEPTED claim with a CONFIRMED appointment whose instant has been reached, and no recorded arrival or repair start. A pending reschedule does not cancel the existing confirmed appointment. |
| IDENTITY_MISMATCH | Accepted/in-repair claim with a persisted identity decision and mismatch report. |
| UNSUCCESSFUL_REPAIR | Accepted/in-repair claim with PARTIALLY_RESOLVED or UNRESOLVED outcome and matching finalized AFTER evidence. |
| COMPLETION_CONCERN | Accepted/in-repair claim with a recorded customer concern and matching finalized outcome evidence. |
| UNJUSTIFIED_CHARGES | ACCEPTED or REPAIR_STARTED claim. This permits reporting demands made before scheduling or outside the app, without requiring the provider to have entered a quote first. |

Missed appointment and additional-charge reasons are **allegations**, not automatic findings of fault. Arrival is provider-declared in the existing journey. An accepted parts quote alone is not labelled unjustified; the customer must describe the alleged improper demand. Existing quote/decision history is captured for future review. The platform does not infer an extra charge or create a payment.

The instant of the confirmed appointment is the missed-appointment threshold; appointments currently have no duration or grace-period field. There is no automatic no-show event or provider sanction. No-response is eligible exactly at the stored deadline, not before. Both use PostgreSQL time, independent of the customer's device clock.

Only one active dispute is allowed per claim, including concurrent submissions. OPEN and UNDER_REVIEW are active. A successful escalation moves `WarrantyClaim.workflowStatus` to the existing reserved `ESCALATED` value, displayed as **Under Dispute**. Legacy ClaimStatus is preserved to retain the original response history. Disputed claims remain active under the existing one-active-claim-per-warranty rule.

Escalation freezes claim responses, rejection acknowledgement, withdrawal, scheduling/rescheduling, travel/arrival/identity actions, evidence finalization, parts decisions and completion. Already committed same-key retries may return current state without mutating anything. Reads remain available to both participants. Location revocation remains permitted as a privacy operation.

Live location rows are deleted in the escalation transaction. The existing post-commit publisher clears warranty route cache entries, informs both authorized participants and ends location subscriptions. New grants and samples are rejected because the persisted claim is no longer ACCEPTED; fresh REST snapshots and route requests expose no positions or route after escalation.

Original claim description/response, appointment proposals and confirmations, repair stage/outcome, identity/concern reports, finalized evidence and parts agreements are retained. Pending proposals/quotes are frozen, not silently cancelled or rejected. Original Job, RepairRequest, bid, payment, cash actions, earnings, ratings, reviews, warranty expiry and normal completed-job statistics are unchanged. No automatic suspension, resolution, refund or warranty extension occurs.

## Architecture

Warranty disputes use separate `WarrantyDispute` and `WarrantyDisputeEvidence` tables. The normal booking `Dispute` model and its Job-specific kinds are neither repurposed nor populated by escalation. Reusing the generic DisputeStatus enum does not share dispute records or resolution behavior.

`warrantyDisputeService.js` implements shared read/write eligibility, participant history, snapshot creation, idempotency and upload reservation/finalization. It reuses:

- `withLockedWarrantyClaim` for request-first/Job-second ordering, relation alignment, original participant scope, provider access policy where applicable, and in-transaction customer session checks.
- The immutable original warranty terms and claim submission instant rather than a new warranty record or extension.
- `validatePhoto` for decoded image limits and metadata stripping.
- `privateEvidence.js` / existing authenticated Cloudinary uploads, verified result format, five-minute signing and leased cleanup. A fixed `dispute` storage adapter supplies its own table and folder.
- The existing authenticated warranty routers, rate limits, private/no-store responses and post-commit notification wrapper.
- Existing per-user `warranty:changed` and claim-linked tracking/location invalidations in the authenticated socket namespace.

The frontend's `WarrantyDisputes.jsx` is shared by both warranty portals and dedicated tracking screens. It shows server-eligible reasons, required supporting description, optional photos, current dispute status, private evidence, saved appointment/outcome context and paginated history. Active dispute details remain visible independently of the selected history page. Provider views are read-only. Scheduling history stays visible under dispute with actions disabled. Repair controls and the live sharing interface are hidden when claimStatus is ESCALATED. All displayed instants use Asia/Karachi.

## Structured review record

Each successful submission stores a version-1 immutable snapshot captured from the final transaction, before changing the claim state:

- Original booking/request IDs and participant IDs.
- Original warranty activation, expiry, duration and workmanship coverage.
- Claim status before escalation, description, submission/deadline/response timestamps, rejection reason and claim evidence ID.
- Current confirmed appointment and pending proposal, including original dates and response timestamps.
- Journey ID/stage/timestamps, identity mismatch report, outcome and completion concern.
- References and descriptions/outcomes of finalized repair evidence batches.
- Parts quote amounts/currency, descriptions, decisions and decision timestamps.

The snapshot contains no live GPS coordinates, signed URLs, password/session data, copied payment settlement or copied review record. Existing evidence is referenced rather than uploaded again. Additional escalation photos have their own immutable finalized batch. The record stores original customer and assigned provider IDs explicitly for future review queues.

## REST APIs

Customer base: `/api/customer/warranties`.
Provider base: `/api/provider/warranty-claims`.

Both roles may GET `/:bookingId/claims/:claimId/disputes`. Only the customer may POST to that suffix. Authentication supports existing session cookies and Bearer tokens.

GET supports page (default 1) and limit (default 20, maximum 100). History sorts by createdAt descending then ID descending. The response contains:

```json
{
  "disputes": [],
  "activeDispute": null,
  "claimStatus": "REJECTED",
  "eligibleReasons": ["PROVIDER_REJECTION"],
  "serverNow": "2026-12-10T10:00:00.000Z",
  "pagination": {"page": 1, "limit": 20, "total": 0, "totalPages": 0}
}
```

Providers receive no escalation actions; eligibleReasons is empty for them. Active dispute is returned separately from the paginated history. Closed/historical participants can read existing history without becoming eligible to submit.

POST requires a UUID `Idempotency-Key` and either JSON or multipart content. JSON without photos:

```json
{
  "reason": "PROVIDER_REJECTION",
  "description": "The same covered workmanship defect has returned; please review the recorded rejection."
}
```

Multipart accepts the same `reason` and `description` fields plus optional repeated `photos` files. Unknown fields, queries, client statuses, supplied snapshots, timestamps and financial instructions are rejected.

The mutation response is `{dispute, claimStatus:"ESCALATED", replayed, serverNow}`. A dispute includes ID, claimId, reason, description, status, createdAt, reviewStartedAt, resolvedAt, immutable snapshot and optional signed evidence. Internal submission keys, hashes and reviewer identity fields are not returned. No resolution or status-update endpoint exists.

Errors retain `{message}` envelopes: 400 malformed reason/description/key/query/image input, 401 invalid session, 403 non-customer escalation or denied role, 404 inaccessible booking/claim, 409 ineligible state/already-active dispute/conflicting retry/in-progress reservation, 429 write rate limits, 503 unavailable private storage/upload and generic 500 for unverified infrastructure failures. Normal provider-only and customer-only lifecycle errors retain their existing behavior.

## Concurrency and idempotency

Submission keys are unique per claim. A SHA-256 hash covers normalized reason, trimmed description, file count and each original file's content digest. Same-key/same-content committed retries return the existing case and current status, including if a future reviewer has moved it to UNDER_REVIEW. Different content conflicts. Failed transactions do not reserve a committed key. Distinct-key concurrent escalations serialize under booking locks; a partial unique index independently enforces one OPEN/UNDER_REVIEW row per claim.

Photo submission reserves one UPLOADING batch per claim with the existing 15-minute lease. Remote uploads run outside locks. Eligibility and existing disputes are checked again in the final transaction, not assumed from reservation time. Thus a provider response, arrival, rejection acknowledgement or customer withdrawal that wins before finalization may invalidate that selected reason; its upload becomes cleanup work. Conversely, escalation that wins first prevents subsequent lifecycle changes, including an in-flight repair upload's finalization.

Photo finalization, dispute insertion, snapshot capture, claim escalation and location deletion commit or roll back together. No-photo requests use the same transaction path without requiring storage availability. Failed/expired uploads use the existing five-minute cleanup grace, SKIP LOCKED leases, verified authenticated-image deletion and retry mechanism. Finalized case evidence is never included in cleanup.

The existing API wrapper publishes invalidations only after a successful committed mutation, and suppresses publication for replay. Other participants refetch through authorized REST on event/reconnect/polling. Notification failure cannot undo a committed dispute; this reuses existing process-local delivery rather than adding a durable messaging service.

## Schema and safe migration

Migration: `Backend/prisma/migrations/20261210040000_warranty_dispute_escalation/migration.sql`.

| New table | Fields and purpose |
| --- | --- |
| WarrantyDispute | Claim/customer/provider FKs, structured reason, supporting description, status, submissionKey/payloadHash, versioned JSON snapshot, optional unique evidence FK, createdAt and reserved review/resolution fields. |
| WarrantyDisputeEvidence | Claim FK, state, submissionKey/payloadHash, description, formats, creation/finalization/cleanup timestamps. |

Indexes cover claim history, status/date/ID review queues and provider/date lookup. Unique claim/submissionKey protects idempotency; the partial active index covers OPEN and UNDER_REVIEW. Another partial index permits only one in-progress escalation upload per claim. SQL checks constrain reasons, description/hash/format limits, snapshot version, evidence state/timestamps and reserved review/resolution metadata. Triggers prevent editing/deleting submitted case facts or finalized evidence; cleanup can remove only unfinalized evidence.

All new instants use TIMESTAMPTZ(3), application connections use UTC, REST emits ISO UTC and UI uses Asia/Karachi. Prisma adds inverse relations to existing User/WarrantyClaim models, with no historical business-column rewrite. Existing claim constraints already support ESCALATED as an active workflow state, so they are not rebuilt. No normal Dispute row, payment row or original booking is backfilled or converted.

Existing unmapped historical claims and any manually seeded ESCALATED claims without a case remain unchanged; this migration does not invent missing history. Such records need a separately reviewed historical audit rather than silent inference.

From Backend, explicitly target the authorized deployment database through the normal backup/review process:

```sh
DATABASE_URL='<authorized-target>' npx prisma migrate deploy --config prisma7.config.ts
npx prisma generate --config prisma7.config.ts
npx prisma validate --config prisma7.config.ts
```

Apply migration and regenerate before serving updated code. New tables and foreign keys take normal metadata locks; use the normal deployment window. Do not use db push, reset development data or drop case history as a rollback. Any rollback needs a reviewed data-retention and lifecycle-freeze plan.

## Security

Identity and role come from authentication, never the request body. Reads validate original participant scope, Job/request/accepted-bid alignment and claim/customer/warranty linkage. Writes repeat session validity and lifecycle checks inside the existing lock boundary. An assigned provider can inspect their case but cannot escalate, withdraw, resolve or alter it. Another customer/provider receives 404 rather than private case contents.

Photo buffering is authenticated and participant-scoped before parsing. Files are limited to five, 5 MB each, at most 24 megapixels and decoded single-frame JPEG/PNG/WebP. Metadata is stripped. Asset paths are generated server-side under a separate authenticated folder; client URLs and asset IDs are not accepted. Only scoped REST reads mint short-lived signed URLs. Existing minted URLs remain capabilities until their short expiry, matching the established evidence infrastructure.

Snapshots and events omit live coordinates. The escalation transaction deletes travel positions, existing server state blocks new sharing, route results recheck state after OSRM, and the existing publisher invalidates caches/subscriptions. Socket authentication and per-recipient access checks are unchanged; events carry IDs, not allegations, photos or coordinates. Provider moderation, token version, earnings and completed-job counts are not mutated as a side effect.

## Verification

Verification uses the isolated PostgreSQL 18 server at port 55441 and disposable databases only. Fresh UTF-8 `fixly_booking_test_dispute` applies all 47 migrations. Upgrade verification reconstructs Increment 4 on a populated disposable copy, reapplies Increment 5, compares all historical tables exactly and verifies the new dispute tables start empty.

Run sequentially from repository root with explicitly disposable URLs:

```sh
FIXLY_BOOKING_TEST_DATABASE_URL='<disposable-booking-url>' Backend/node_modules/.bin/tsx --test --test-concurrency=1 Backend/test/warrantyDisputeDatabase.test.js Backend/test/warrantyRepairDatabase.test.js Backend/test/warrantyRevisitDatabase.test.js Backend/test/warrantyClaimsDatabase.test.js Backend/test/warrantyDatabase.test.js Backend/test/warranty.test.js Backend/test/cashPaymentDatabase.test.js Backend/test/bookingDatabase.test.js
FIXLY_DISPUTE_MIGRATION_TEST_DATABASE_URL='<populated-disposable-copy-url>' Backend/node_modules/.bin/tsx --test Backend/test/warrantyDisputeMigration.test.js
FIXLY_LOCATION_TEST_DATABASE_URL='<disposable-location-url>' Backend/node_modules/.bin/tsx --test Backend/test/liveBookingLocation.test.js
```

The booking guard requires `fixly_booking_test` or a suffixed variant; the migration guard requires `fixly_dispute_migration_test_<suffix>`; location uses the existing `fixly_location_test` naming guard. The migration test drops/reconstructs only the new schema on its copy. Never point it at development or production. Database suites use sequential execution because some install temporary failure-injection triggers.

From Frontend/Fixly-Client:

```sh
node --experimental-test-isolation=none --test test/warrantyDisputes.test.js test/warrantyRepair.test.js test/warrantyRevisit.test.js test/warrantyClaims.test.js test/warranty.test.js test/bookings.test.js test/customerRequests.test.js test/providerEarnings.test.js test/liveLocation.test.js
node --experimental-test-isolation=none --test test/*.test.js
npm run build
```

Final results:

- **Combined backend regression: 81 passed, zero failures/skips.** This includes 14 new escalation tests (13 subtests and their parent), the repair lifecycle and valid-fixture normal evidence smoke check, scheduling, claim, activation, cash payment and booking regressions.
- New coverage includes every reason; exact 24-hour/appointment boundaries; rejection/arrival/counterparty state checks; allegations before scheduling; required description and optional private photos; metadata stripping; JSON/multipart authorization; same-key retry and changed-content conflicts; distinct-key concurrency and database active uniqueness; UNDER_REVIEW uniqueness/display; lifecycle freeze; location shutdown; stale uploads losing to acknowledgement/escalation; provider-response races; failed-transaction rollback; original-period boundaries and post-expiry outcomes; legacy/withdrawn rejection; and authenticated provider notifications without unrelated-recipient leakage.
- Original booking/request/bid, warranty terms, payment/actions, published review, normal Dispute, provider profile, normal completed-job count, repair outcome/evidence/parts history and scheduling snapshots remain unchanged. Provider earnings output is unchanged. No provider suspension is introduced.
- **Normal location/socket regression: 10 passed, zero failures/skips.** Existing privacy, consent, invalidation and OSRM behavior remains intact.
- **Populated migration preservation: 1 passed.** Exact snapshots of User, ProviderProfile, RepairRequest, Bid, Job, Payment, CashPaymentAction, Rating, normal Dispute, Warranty, WarrantyClaim, WarrantyRevisitProposal/Action, WarrantyRepairJourney/Evidence/Action, WarrantyPartsAgreement, RepairEvidence, BookingLiveLocation and WarrantyRepairLocation are unchanged. New dispute tables start empty and the active-case index exists. Copy: `fixly_dispute_migration_test_upgrade`.
- **Focused frontend: 170 passed.** Eight new dispute component tests cover server eligibility, required description, optional photos, exact multipart payloads, stable retry keys, private provider read-only display, Karachi dates, validation, history pagination and revoked-authorization clearing. A tracking regression verifies all mutation/live-sharing controls disappear under dispute. Existing warranty, booking, earnings and GPS hook tests pass.
- **Full frontend: 440 passed, 4 pre-existing failures.** The unchanged assertions concern the unread navigation dot, provider dashboard route syntax, password recovery route syntax and My Bids route syntax.
- The legacy normal `repairEvidenceDatabase.test.js` suite retains **10 failures: nine fixture subtests plus their parent**, each originating from `Inconsistent booking commitment`. It commits an ACCEPTED bid before creating its Job. This is reproduced on both current and reconstructed preceding schemas using separate disposable evidence copies; fixtures and booking constraints remain unchanged. The valid-fixture normal evidence upload/cleanup/completion smoke test remains green in the combined suite.
- Prisma generation and validation passed. Changed backend/test JavaScript lint passed with ESLint recommended Node globals; changed frontend source lint passed with repository configuration. Production frontend build passed with the existing large-chunk warning. Backend tests still emit the existing pg concurrent-query deprecation warning.

Verification logs remain under `/tmp/fixly-dispute-*.log`; they are temporary test artifacts, not deployment records. No detailed manual acceptance or live remote photo upload was performed.

## Future Admin integration requirements

This increment prepares records only. Future work must provide:

1. A distinct, authorized warranty-dispute review queue based on WarrantyDispute, never the normal Job Dispute queue. Use workflowStatus for managed claims rather than interpreting the preserved legacy ClaimStatus as current lifecycle.
2. Authenticated Admin staff identity, least-privilege access and immutable audited review/status/resolution actions before populating reviewedBy, reviewStartedAt, resolutionSummary or resolvedAt. These fields are reserved; no public write API exposes them now.
3. Participant-scoped evidence signing and reviewed access to original claim/repair batches referenced by the snapshot. Do not expose internal reviewer notes or private credentials through participant serializers.
4. Transactional resolution under the same request/Job/claim lock ordering. Review must explicitly determine claim closure or resumption, pending proposal/quote handling and whether another repair attempt or dispute can be allowed. A resolved case alone must not silently unfreeze a claim.
5. A defined policy for alleged unjustified charges, no-show evidence and the lack of an appointment duration/grace period. A pending or accepted parts quote is not itself proof of wrongdoing.
6. Explicit retention/audit policy for claims, snapshots and private photos; migration/trigger changes must preserve immutable submission facts. Any refunds, provider sanctions, financial settlement or warranty changes require separate authorized business rules and implementation.

Existing reserved status/metadata columns are not a functioning Admin review or resolution service.

## Limitations and deferred acceptance

Detailed manual browser/device acceptance remains deferred. Photo tests mock Cloudinary; no live remote evidence writes or new paid services were introduced. Authenticated socket integration runs locally. Delivery remains process-local with polling/reconnect reconciliation; there is no durable notification outbox, email delivery or multi-instance fan-out added here.

Closed/withdrawn and unmapped legacy claims do not reopen through this API. Current eligibility considers the original submission period and persisted lifecycle; it cannot independently prove physical arrival, an off-platform demand or fault. Review must decide those allegations later. A disputed claim remains active/frozen until future Admin resolution work supplies an explicit policy; there is no customer/provider dispute withdrawal or resolution endpoint. Pending scheduling/parts rows and all existing repair history remain retained and frozen.

Deployment still requires applying the new migration to the intended environment through the normal authorized process. The development database was left unchanged.
