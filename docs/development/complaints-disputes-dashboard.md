# Unified Complaints and Disputes Dashboard — Increment 3

Implemented 11 December 2026. `.git/HEAD` was read directly and verified as `refs/heads/feature/complaints-disputes-dashboard`. No Git commands were executed.

## Delivered behavior

Both portals now have dedicated, guarded dashboards and case-detail routes:

| Portal | Dashboard | Details |
| --- | --- | --- |
| Customer | `/cases` | `/cases/:source/:caseId` |
| Provider | `/provider/cases` | `/provider/cases/:source/:caseId` |

Desktop and mobile navigation link to **Complaints & Disputes**. Submission pages link back to the dashboard, and confirmed complaint receipts can open their case details. Existing complaint submission remains available from the dashboard.

The list combines existing records without copying, merging or creating disputes:

- **Private complaint:** Complaint records owned by the current complainant, including general platform and interaction complaints. A reported user has no complaint inbox or access.
- **Booking dispute:** existing identity mismatch, service completion and customer/provider payment concerns. Historical Dispute records with a null kind are retained as “Booking dispute”.
- **Warranty dispute:** existing WarrantyDispute records associated with an authorized original booking and claim, including historical/expired warranty context.

Case type and raw-status filters, an active-status convenience filter, stable pagination, total counts, loading/empty/error states and refresh are available. Active means SUBMITTED/OPEN/UNDER_REVIEW/ESCALATED; this is a read filter, not a lifecycle change. Case identities are `(source,id)` so different tables cannot collide in UI keys or routes.

Details distinguish complaint privacy from structured-dispute participant visibility. They show submitted description/reason, current status, case reference, authorized supporting evidence and an oldest-first timeline. Dates use `Asia/Karachi` explicitly. Related original booking links, warranty portal/claim references and applicable offer/message links preserve existing destination authorization. Warranty links open the existing portal rather than adding a new warranty management flow.

Eligible complaints offer an inline withdrawal confirmation. The client requires COMPLAINT, server eligibility, SUBMITTED and no review timestamp; the existing backend transition remains authoritative. Retry uses the same UUID within the detail page, prevents simultaneous clicks and refreshes persisted status after success or a review conflict. Withdrawal after a lost response is safe because the existing backend also treats already-withdrawn cases as replay without another event. Evidence and history are retained.

No withdrawal or other lifecycle controls are added for structured disputes. Case communication has a read-only placeholder and a disabled capability in the API; no composer, send button or message endpoint exists.

## Architecture and APIs

New [caseDashboardService.js](../../Backend/src/services/caseDashboardService.js) projects existing records. [caseDashboardRoutes.js](../../Backend/src/routes/caseDashboardRoutes.js) mounts at `/api/cases`. The service reuses the complaint session/account validator, complaint serializer, booking relationship validator and existing private-evidence signing helper. It does not call operational booking/warranty transition or evaluation services while reading cases.

| API | Contract |
| --- | --- |
| GET `/api/cases` | Optional `source=ALL|COMPLAINT|BOOKING_DISPUTE|WARRANTY_DISPUTE`; `status=ALL|ACTIVE|SUBMITTED|OPEN|UNDER_REVIEW|ESCALATED|RESOLVED|CLOSED|WITHDRAWN`; page default 1/max 100000; limit default 20/max 100. Unknown or malformed filters return 400. |
| GET `/api/cases/:source/:id` | A single owned/participant-authorized case, sanitized timeline, authorized evidence and related context. Invalid/foreign/missing identities return 404; unexpected query fields return 400. |
| POST `/api/complaints/:id/withdraw` | Existing endpoint, unchanged: empty body and UUID Idempotency-Key; only pre-review withdrawal, transactional review race protection and retained history. |

List shape is `{cases, pagination:{page,limit,total,totalPages}}`. Each summary contains id, source, category, raw status, createdAt, optional bookingId/claimId and canWithdraw. No evidence URL is signed for lists. The list uses a scoped SQL UNION over the original tables, followed by a shared filter, total and stable descending createdAt/source/id pagination. Totals remain accurate even for an out-of-range empty page. A repeatable-read transaction keeps its projection consistent.

Details return `{case}` with submitted public fields, related context, timeline and evidence when permitted. `communication` is `{enabled:false,scope:"CASE",message:"Case messaging is not available yet."}`. Complaint details also retain the existing safe complaint DTO fields; hashes, snapshots, metadata and staff identities are excluded. No generic source record is serialized directly.

[caseDashboardApi.js](../../Frontend/Fixly-Client/src/api/caseDashboardApi.js) reuses the authenticated Axios client. [CasesDashboardPage](../../Frontend/Fixly-Client/src/pages/complaints/CasesDashboardPage.jsx) stores filters in the URL; [CaseDetailsPage](../../Frontend/Fixly-Client/src/pages/complaints/CaseDetailsPage.jsx) uses namespaced case identities. Requests are abortable. User/source identity keys and request keys prevent previous private results flashing after account, route or filter changes. Both pages use existing Fixly styles, responsive panels, labels, live feedback and accessible pagination/confirmation controls.

## Security and history boundaries

- Existing marketplace authentication and explicit CUSTOMER/PROVIDER role checks apply; a marketplace ADMIN JWT is denied. Session token version, verification, expiry and account restrictions are revalidated transactionally using the existing complaint validator. No moderation bypass or new staff access is introduced.
- Complaint reads, filters and counts are scoped by complainantId before aggregation. Being the reported user, a booking participant or the creator of another dispute does not confer complaint access.
- Booking disputes require the current original customer/provider and aligned request/accepted-bid relations. Warranty disputes also require the claim to belong to that booking's warranty/customer, matching the existing warranty-dispute read boundary. Current expiry or operational action eligibility does not hide a historical case.
- Case attachments use the existing private signing infrastructure after ownership checks. Complaint evidence is owner-only; warranty dispute evidence retains both authorized participants' access. Normal Dispute has no case-evidence attachment model: the dashboard does **not** expose provider-only repair photos or unrelated request/booking evidence to fill that gap.
- Private evidence URLs expire after five minutes. The UI refreshes explicitly and reports failed/expired photos. Image links accept HTTPS, use no-referrer and open with noopener/noreferrer. Existing signed URLs remain capabilities until expiry.
- Complaint history includes only CREATED, WITHDRAWN, REVIEW_STARTED, ESCALATED, RESOLVED and CLOSED audit kinds, stripped of actor/internal metadata. Unsupported MESSAGE_ADDED events are hidden. Missing milestones may be represented by their persisted lifecycle timestamps; no review timestamp is invented for legacy booking disputes. Duplicate event/timestamp milestones are not added.
- Structured histories use only recorded creation/review/resolution instants. `resolvedBy`, `reviewedBy`, resolutionSummary, snapshots, hashes, internal event metadata and future staff notes are never returned. Status does not imply that an Admin investigation/resolution feature was implemented here.
- Responses are `Cache-Control: private, no-store`. Unexpected failures are sanitized; no descriptions/photos are logged or stored in dashboard browser persistence. Shared sockets, marketplace chat and notification delivery are not used.

## Schema and future communication

**No schema changes or migrations.** Complaint, ComplaintEvidence, ComplaintEvent, Dispute and WarrantyDispute remain the sources of truth. All original booking, payment, commission/earnings, warranty, review, account and dispute states are preserved; only explicitly requested complaint withdrawal uses its existing transition.

The existing ComplaintEvent actor/correlation fields and `(source,id)` case references form a foundation for future Admin integration. Future case communication must define staff permissions, participant visibility, internal-note separation and per-case authorization before adding any message reads/writes. The disabled capability is not a promise of current delivery. Do not reuse ordinary two-party chat for private complaints or infer accused-user access from a shared booking.

## Verification

Targeted checks on 11 December 2026:

| Check | Actual result |
| --- | --- |
| New dashboard frontend tests | 9 passed: filtering/pagination, type distinction, private details/evidence, history/timezone, expired-photo feedback, withdrawal confirmation/retry/review races, unsupported actions, unavailable cases, cancellation and transport contracts. |
| Complaint submission + transport tests | 14 passed, including the new receipt-to-detail action. |
| Existing warranty-dispute frontend tests | 8 passed. |
| Real PostgreSQL complaint/case integration | 15 passed on a fresh disposable PostgreSQL 18 instance under `/tmp`, port 55443. All 48 existing migrations deploy successfully; no new migration is required. |
| Header navigation suite | 9 passed; the documented pre-existing “Messages navigation keeps its destination but the unsupported unread dot is hidden” assertion still fails. It remains unchanged. |
| Changed-file frontend/backend lint | Passed. Node timer imports are explicit in the modified component-harness tests. |
| Prisma validation | Passed with the existing schema; no development connection required. |
| Frontend production build | Passed with the existing Vite large-chunk warning. |

PostgreSQL coverage includes complaint owner/reported-user/outsider privacy; both participant roles; all four structured booking concern kinds plus legacy null kinds and warranty disputes; existing warranty-dispute API compatibility; private complaint/warranty photos; exclusion of internal metadata/summary fields; source/status filtering, stable pagination and accurate out-of-range totals; HTTP 401/403/404/no-store behavior; withdrawal through the existing endpoint and chronological projected history; review/withdrawal races from the prior suite; and byte-for-byte original marketplace state snapshots. No duplicate disputes, notifications or shared events are created.

Run frontend checks from `Frontend/Fixly-Client` using `node --test --test-concurrency=1 test/caseDashboard.test.js test/complaints.test.js test/complaintApi.test.js test/warrantyDisputes.test.js`, and `npm run build`. Backend checks use the existing guarded `FIXLY_COMPLAINT_TEST_DATABASE_URL` (`fixly_complaint_test_*`) with `complaintPolicy.test.js` and `complaintDatabase.test.js` under tsx. Use only disposable databases. No development database was modified and no unrelated full regression suite was run.

## Manual checks and limitations

Browser/device acceptance remains deferred. Check customer/provider desktop and phone navigation, keyboard/screen-reader filters and confirmation, deep-link/reload behavior, signed-photo refresh, empty/forbidden cases, pagination beyond the last page, a live review/withdrawal race and lost-response withdrawal retry. Automated frontend checks use the repository's transformed-component/hook harness rather than a browser. Storage signing/authorization and real PostgreSQL are exercised; live cloud transport acceptance still needs deployment credentials and manual validation.

Legacy structured disputes contain only limited lifecycle timestamps, not a complete event audit. Booking-only evidence stays in its existing role-scoped workflow. The dashboard refreshes on load/filter changes and explicit refresh; no new real-time or notification channel is introduced. Admin investigation/resolution, case messages, notification delivery and unrelated marketplace workflows remain deferred. No new dependencies or paid/external services were added.

## Increment 4 integration

[Complaint and dispute notifications](complaint-dispute-notifications.md) now persist supported case receipts in the existing Notification model with a minimal deduplicated outbox. Recipient-scoped `/api/case-notifications` APIs and `/case-updates` socket invalidations provide unread/read state and dashboard recovery. Private complaints notify only the complainant. Earlier verification/deferred-feature statements above describe their original increment; no Admin producer or lifecycle change is added.
