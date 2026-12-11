# Complaint Management Backend — Increment 1

Implemented 11 December 2026. `.git/HEAD` was read directly and confirmed `refs/heads/feature/complaint-management-backend`; no Git commands were executed. This document supersedes the inspection proposal with the implemented contract.

## Boundary and rules

Complaints are private, immutable triage submissions, separate from operational `Dispute` and `WarrantyDispute` records. Only the complainant can use the new APIs. Reported users receive no access, socket events, chat messages or notifications. Admin access/review, notification delivery, communication and frontend integration are deferred.

- CUSTOMER and PROVIDER accounts can submit. Existing authentication, verification, token version, expiry and moderation restrictions remain: suspended customers and suspended/deactivated providers are denied; restricted accounts retain their existing access. A reported user's later sanctions do not invalidate historical interaction proof.
- Description is required, trimmed, 1–1000 characters; NUL and unknown fields are rejected. Evidence is optional: zero to five JPEG/PNG/WebP photos, at most 5 MB each; decoded single-frame/24-megapixel validation and metadata stripping apply.
- No submission deadline. Completed bookings, historical bids, closed conversations and expired warranty contexts remain eligible if their persisted relationships establish the interaction.
- BOOKING verifies Job customer, request customer and accepted bid/request/provider alignment. BID verifies persisted request/customer/provider membership, including withdrawn/rejected offers. CONVERSATION verifies the same pair and requires a persisted bid or a message authored by the reported party. Empty threads and a complainant's own first message are insufficient. No discovery eligibility or current booking action permission is substituted for historical proof.
- The server derives the reported user as the other participant. An optional supplied ID must match; self/arbitrary targets fail. PLATFORM accepts no source ID or reported user and remains independent, including multiple active complaints in the same category.
- Booking, bid and conversation references for one request/provider pair share `REQUEST_PROVIDER:<requestId>:<providerId>`. One active complaint per complainant/category/pair is enforced in PostgreSQL. SUBMITTED, UNDER_REVIEW and ESCALATED are active. Withdrawal releases the active slot; a new submission needs a new idempotency key.
- Submission fields/evidence cannot be edited. Withdrawal retains history and is allowed only while SUBMITTED, before review begins. Reading never starts review. Review and withdrawal compete on the same row lock.
- No complaint action changes bookings, payments, commissions/earnings, warranties, original disputes, reviews, location sharing or account states.

### Categories

| Code | Role/context |
| --- | --- |
| SERVICE_CONDUCT | Both roles; interaction |
| HARASSMENT_ABUSE | Both roles; interaction |
| SAFETY_CONCERN | Both roles; interaction |
| FRAUD_IMPERSONATION | Both roles; interaction |
| ADDITIONAL_CHARGES | Customer only; interaction; never changes a payment |
| OFF_PLATFORM_SOLICITATION | Both roles; interaction |
| PLATFORM_TECHNICAL | Both roles; platform only |
| PLATFORM_POLICY_SUPPORT | Both roles; platform only |
| OTHER | Both roles; interaction or platform |

These implement the proposal's conservative interaction threshold. No request-only or arbitrary user-profile reporting context is introduced. The finalized 1000-character limit and independent platform submissions replace the earlier proposal's provisional limits/grouping.

## Schema and lifecycle

Additive migration: `Backend/prisma/migrations/20261211010000_complaint_management_backend/migration.sql`. It runs transactionally and creates only complaint tables, enum, indexes, checks, functions and triggers; no backfill or updates to historical marketplace rows.

| Record | Implemented data/protection |
| --- | --- |
| Complaint | Owner/optional reported User FKs; contextType and polymorphic sourceId; derived requestId/providerId/interactionKey; category, description; minimal versioned identity/proof snapshot; submission key/hash; unique evidence FK; status and UTC timestamps; optional future reviewer AdminStaff FK. Unique owner/submission key and partial active owner/category/interaction index. |
| ComplaintEvidence | Owner FK; category/reservation identity; key/hash; description, validated formats; UPLOADING/FINALIZED/CLEANUP lease timestamps. One UPLOADING batch per owner/category/reservation. Platform reservations use the submission key, not a shared platform group. |
| ComplaintEvent | Complaint FK; CREATED/WITHDRAWN and reserved future event kinds; exactly one User or AdminStaff actor FK; correlation key/hash, minimal internal metadata and UTC timestamp. Unique complaint/kind/key; append-only. |

`contextType` and category are strings with SQL allowlists; status is the new Prisma `ComplaintStatus` enum. Context fields have SQL consistency checks, including the canonical interaction-key formula and platform null constraints. Source IDs are polymorphic scalar references, **not cascading source FKs**: the service verifies/locks the source, and immutable proof identifiers remain in the snapshot if source retention changes. Reported/owner identities, evidence and events have relational FKs. This differs from the proposal's individual optional booking/bid/conversation FKs.

Database triggers prevent submission changes/deletion, event edits/deletion, finalized evidence changes/deletion, invalid lifecycle transitions and lifecycle timestamp changes without a transition. Attachment validation requires a finalized evidence batch matching owner, category, key, hash and description. Evidence checks constrain formats, count and lease/finalization state.

Only SUBMITTED → WITHDRAWN is exposed. UNDER_REVIEW → ESCALATED/RESOLVED/CLOSED and ESCALATED → RESOLVED/CLOSED are reserved lifecycle transitions, with review/closure timestamp checks; terminal cases cannot reopen. No Admin behavior is implemented. Future Admin code must authenticate staff, set the reviewer/review timestamp, lock the case and append an actor-attributed event in the same transaction.

## Increment 2 integration

The [customer/provider submission interfaces](complaint-submission-interfaces.md) add a read-only `GET /api/complaints/interactions` picker with scoped BOOKING/BID/CONVERSATION results, optional UUID lookup and bounded pagination. It reuses the same persisted interaction proof and authentication as submission, exposes no complaint existence, and requires no schema migration. The Increment 1 creation/lifecycle contracts and privacy boundary below remain unchanged.

## REST API

All routes are under `/api/complaints`, authenticated with existing marketplace middleware and explicitly limited to CUSTOMER/PROVIDER. Responses use `Cache-Control: private, no-store`.

| Method/path | Contract |
| --- | --- |
| GET `/categories` | Role-filtered category codes and permitted contexts. |
| POST `/` | JSON or multipart; category, description, context, optional reportedUserId; multipart repeated `photos`. UUID `Idempotency-Key` required. 201 new, 200 identical committed replay. |
| GET `/` | Owner-only history; page default 1, limit default 20/max 100; optional allowlisted status/category. Stable descending createdAt/id order; `{complaints,page,limit,total}`. |
| GET `/:id` | Owner-only details, sanitized event timeline and five-minute authenticated evidence URLs. Unknown/inaccessible IDs return 404. |
| POST `/:id/withdraw` | Empty body, UUID key; retained case plus withdrawal event; repeated withdrawal returns current case without another event. 409 once review begins. |

Create example:

```json
{"category":"HARASSMENT_ABUSE","description":"Please review this interaction.","context":{"type":"BID","id":"<bid UUID>"}}
```

Contexts: BOOKING, BID, CONVERSATION require `id`; PLATFORM has no `id`. Multipart encodes context as JSON. Create/withdraw return `{complaint,replayed}`; detail returns `{complaint}`. Internal snapshots, hashes, reservation IDs, actor/staff metadata and correlation keys are omitted. History does not sign images; fetch details for evidence. Instants serialize as UTC ISO dates; future interfaces must format with `Asia/Karachi` explicitly.

Errors: 400 malformed fields/images/key, 401 invalid session, 403 role/category denial, 404 inaccessible case/context, 409 duplicate/in-progress/idempotency/review conflict, 413 oversized files, 429 write throttling, 503 storage failure. Unexpected failures return a generic message without database/storage details. No edit/delete/Admin routes exist.

## Implementation and security

[complaintPolicy.js](../../Backend/src/services/complaintPolicy.js) validates categories, fields and context. [complaintService.js](../../Backend/src/services/complaintService.js) resolves ownership, serializes private DTOs and implements transactions. [complaintRoutes.js](../../Backend/src/routes/complaintRoutes.js) handles auth, bounded multipart parsing, pagination and per-user create/withdraw throttling (10 actions/minute shared across those routes).

Transactions serialize complaint writes per complainant using a transaction advisory lock. Interaction validation locks the request before its source row, then revalidates the complainant under a shared User lock. Source alignment and session checks repeat after external upload. PostgreSQL unique indexes remain authoritative for duplicates and simultaneous uploads. Withdrawal locks the Complaint row, matching the future review boundary.

Idempotency hashes normalized fields, exact context reference and photo-byte hashes. Identical keys replay the committed case even after withdrawal; changed payload conflicts. Alternative source aliases share duplicate protection but are different idempotency payloads. In-progress uploads return 409; failed submissions can retry after cleanup/lease expiry.

The existing `validatedPhoto`, `privateEvidence`, authenticated upload/signing helpers and cleanup worker are reused through a fixed `ComplaintEvidence` adapter and `fixly/complaint-evidence` prefix. Authentication, role/key checks and rate limiting precede multipart buffering. Source ownership is checked **after bounded parsing**, before image decoding/remote upload, and checked again at commit. No request media, public asset URLs, chat rooms, warranty publishers or Notification rows are used.

Uploads reserve a 15-minute lease, run outside database locks and finalize evidence/case/CREATED event atomically. Failures become CLEANUP with the existing five-minute grace; scheduled cleanup verifies private deletion and retries expired leases in bounded batches. No-photo cases require no storage configuration. Finalized evidence remains retained after withdrawal; signed URLs remain capabilities until their five-minute expiry.

## Migration and verification

Deploy with the existing Prisma 7 config after review/backup using an explicitly selected deployment URL:

```sh
DATABASE_URL='<deployment URL>' Backend/node_modules/.bin/prisma migrate deploy --config Backend/prisma7.config.ts
DATABASE_URL='<deployment URL>' Backend/node_modules/.bin/prisma generate --config Backend/prisma7.config.ts
```

Apply migration before starting the new runtime/cleanup worker. Do not use `db push`, reset or manual deletion as an upgrade path. No development database migration was executed during this implementation.

Actual checks on 11 December 2026:

- Fresh isolated PostgreSQL 18 database under `/tmp`, port 55441: all 48 migrations deployed successfully.
- `complaintPolicy.test.js` and `complaintDatabase.test.js`: targeted pure-policy/photo units and real PostgreSQL/API tests, including canonical booking/bid/conversation races, same-key concurrency, independent platform cases, target/owner authorization, historic/expired context, review/withdraw race, immutable records, signed evidence privacy, MIME forgery, file limits, metadata stripping, failed upload cleanup and finalization rollback, account/session restrictions, Admin JWT denial, pagination and throttling.
- `complaintMigration.test.js`: populated disposable clone reset only its complaint domain to the predecessor schema, reapplied the migration, compared every legacy table and verified empty complaint tables/active index. Populated original Job, Payment, Commission, Rating, Dispute, Warranty, WarrantyClaim and WarrantyDispute records are preserved.
- Prisma validation and changed-file ESLint checks passed. Prisma client regenerated. **Final totals: 13/13 targeted unit/PostgreSQL/API tests and 1/1 migration-preservation test passed, with no skips or failures.**
- Preservation snapshots and publisher spies verify no original marketplace business changes, Notification inserts or shared complaint events.

Reproduce only with disposable URLs matching the tests' guards:

```sh
FIXLY_COMPLAINT_TEST_DATABASE_URL='<fixly_complaint_test_* URL>' Backend/node_modules/.bin/tsx --test --test-concurrency=1 Backend/test/complaintPolicy.test.js Backend/test/complaintDatabase.test.js
FIXLY_COMPLAINT_MIGRATION_TEST_DATABASE_URL='<populated fixly_complaint_migration_test_* clone URL>' Backend/node_modules/.bin/tsx --test Backend/test/complaintMigration.test.js
```

The migration test intentionally drops/recreates **only complaint tables/functions in its guarded disposable clone**. Never point either test at development/production. Without the explicit test URL, database tests skip.

## Limitations and deferred checks

No frontend, Admin routes/modules, notification delivery, case messaging, automatic sanctions/refunds or operational dispute changes. No unrelated regression suite or frontend build was run. Manual browser/device acceptance remains deferred; automated HTTP tests cover the backend contracts. Private storage is exercised with mocked Cloudinary transport and real photo decoding/SQL; real cloud upload/deletion acceptance remains a deployment manual check. Deferred manual checks include signed-URL expiry, real private asset deletion after failed uploads and owner/reported-user sessions against deployment configuration. No manual browser or live-cloud acceptance is claimed.

Rate limiting uses the existing in-process limiter; distributed enforcement needs a future shared store if deployment uses multiple processes. Retention/redaction policy, future staff permissions/access audit, explicit review assignment, resolution summaries, reopening policy, disclosure decisions and case-message visibility require later Admin work. Internal events/actor fields provide a foundation, not notification delivery guarantees. Do not reuse the normal two-participant chat/dispute serializers for future complaint communication.

## Increment 3 integration

The [unified Complaints and Disputes dashboard](complaints-disputes-dashboard.md) adds private complaint history/details/withdrawal and participant-scoped structured-dispute projections through read-only `/api/cases` APIs. Existing submission, authorization and lifecycle rules remain unchanged; no schema migration is added.

## Increment 4 integration

[Complaint and dispute notifications](complaint-dispute-notifications.md) now persist supported case receipts in the existing Notification model with a minimal deduplicated outbox. Recipient-scoped `/api/case-notifications` APIs and `/case-updates` socket invalidations provide unread/read state and dashboard recovery. Private complaints notify only the complainant. Earlier verification/deferred-feature statements above describe their original increment; no Admin producer or lifecycle change is added.
