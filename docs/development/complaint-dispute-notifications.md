# Complaint and dispute notifications — Increment 4

Implemented 11 December 2026 on `feature/complaint-dispute-notifications`, verified by reading `.git/HEAD`. No Git commands were executed. The development database was not modified.

## Delivered behavior

Customers and providers have a persistent **Case notifications** inbox at `/case-notifications` and `/provider/case-notifications`, within their existing role guards. Desktop/mobile navigation shows an authorized unread badge; the existing Alerts dropdown links to the inbox. The inbox supports read/unread filters, pagination, explicit **Mark as read**, refresh, loading/empty/error feedback and case-detail links. Dates display in Asia/Karachi. Opening a case link does not itself mark a notification read.

The case dashboard, details, inbox and badges reconcile after recipient-only socket invalidations. They also recover through REST after reconnect, foreground/focus, online restoration, persisted-page restoration and a visible-page 15-second fallback poll. Bursts are coalesced; one per-user transport is shared among mounted subscribers and disconnected when the last subscriber leaves or the user changes. No case descriptions, evidence or credentials are persisted in this transport.

### Events currently delivered

| Persisted event | Recipients |
| --- | --- |
| ComplaintEvent CREATED | Complainant only: complaint submitted. |
| ComplaintEvent WITHDRAWN | Complainant only: complaint withdrawn. |
| New identity mismatch / service completion / customer or provider payment Dispute | Both authorized original booking participants: dispute opened. |
| New WarrantyDispute | Both authorized original booking participants: warranty dispute opened. |

No reported user is notified about a private complaint, even when they participate in its booking. Unclassified legacy booking disputes are not retroactively classified or notified. No old records are backfilled into alerts.

Admin review, information requests, responses, escalation, resolution and dismissal have reserved event-kind codes and generic display labels for future integration, but **no Admin event producer, action, simulation or notification is implemented**. No email, SMS, case messages, paid service, lifecycle transition or account action is added.

## Persistence, migration and transaction boundary

Additive migration: `Backend/prisma/migrations/20261211020000_case_notifications/migration.sql`.

- Adds `CASE_UPDATE` to the existing NotificationType enum.
- Reuses existing Notification rows, owner FK, UTC creation convention and persistent `isRead` boolean. Case notifications have a null payload, not a copy of case contents.
- Adds **CaseNotificationDelivery**, linked one-to-one to Notification and to User, with source/caseId, eventKind, eventKey, creation/availability/dispatch timestamps, attempts and revision.
- Unique `(userId,eventKey)` prevents duplicate receipts. Existing event/record identities generate deterministic keys; transaction advisory locks serialize duplicate enqueue attempts before inserting the Notification row, avoiding orphan duplicates.
- Delivery identity is immutable and checked against the Notification owner/type/null payload. Private complaint recipients are additionally checked against the persisted complainant. CASE_UPDATE notification content is immutable; only read state can change. Existing notification types remain unaffected.

Small AFTER INSERT triggers enqueue the supported events in the original source transaction. Complaint creation/withdrawal already append their immutable events atomically; structured disputes enqueue from their existing inserts. A rollback removes the case change, notification and delivery together. Existing idempotent case retries create no additional source event/record or receipt and never reset read state.

`fixly_case_notice` is an internal database enqueue helper, not an API. It uses invoker privileges, not SECURITY DEFINER. No public/client event submission, arbitrary-recipient route or staff permission is introduced. Future trusted producers must validate the implemented business transition and visibility before enqueueing; reserved codes do not authorize an Admin operation.

The migration adds no columns to legacy Notification or other marketplace tables, does not alter original business records, and does not copy cases or disputes. Existing account-notice/email workers are not reused for case delivery because their recipients and email semantics differ.

### Deployment

Review/backup and apply the migration before starting the new runtime, using an explicitly selected deployment URL:

```sh
DATABASE_URL='<deployment URL>' Backend/node_modules/.bin/prisma migrate deploy --config Backend/prisma7.config.ts
DATABASE_URL='<deployment URL>' Backend/node_modules/.bin/prisma generate --config Backend/prisma7.config.ts
```

Use the existing application database permission model; the runtime needs the new delivery table and its existing Notification permissions. No Admin-runtime grants are added. Do not use db push/reset or run these instructions against development as part of this task. No notification backfill is required.

## APIs and authorization

| Endpoint | Contract |
| --- | --- |
| GET `/api/case-notifications` | Optional `state=ALL|UNREAD|READ`; page default 1/max 100000, limit default 20/max 100. Returns `{notifications,unreadCount,pagination:{page,limit,total,totalPages}}`. Unread count covers all currently visible case notifications, regardless of list filter. |
| POST `/api/case-notifications/:id/read` | Empty body. Idempotently sets the owned, currently authorized notification to read and returns `{id,isRead:true}`. No idempotency key is needed for this resource setter. Repeats do not create events or reset the outbox revision. |

Notification items contain only id, isRead, source, caseId, eventKind and createdAt. Links are derived by the authenticated portal from `(source,caseId)`, never from an arbitrary URL in a stored payload. The case-detail API independently authorizes every read and evidence access.

Both endpoints use existing marketplace auth, explicit CUSTOMER/PROVIDER roles and transactional session/account revalidation. Read writes are throttled to 120/user/minute. Unknown query/body fields and malformed pagination are rejected. Foreign, stale-inaccessible or non-case notification IDs return 404; marketplace ADMIN JWTs return 403. Responses are private/no-store and unexpected errors are sanitized.

The shared [caseVisibility.js](../../Backend/src/services/caseVisibility.js) projection is extracted from the existing dashboard query, preserving its rules. Inbox rows and counts require both Notification ownership and current case access. Complaints remain owner-only; structured disputes require aligned booking/request/accepted-bid relations and warranty/customer linkage. Legacy notifications and their payloads are never returned by these APIs. There is no cross-user unread count or client-selected recipient parameter.

## Authenticated sockets and reliable recovery

[caseNotificationSocket.js](../../Backend/src/services/caseNotificationSocket.js) registers `/case-updates`, reusing socketAuth and marketplace session checks with an explicit role/origin restriction. The server alone joins `case-user:<authenticated UUID>`. No subscribe/join-by-user-ID action exists.

- `cases:ready`: `{}` after an authenticated connection joins its own room; triggers REST recovery on each connection/reconnection.
- `cases:changed`: `{}` to authorized recipient sockets only. It carries no notification/case/user identifier, status, description, note, image URL or evidence.
- `cases:sync`: optional authenticated acknowledgement `{ok:true}`; no case data or subscription capability.

A dispatcher starts from the application runtime, claims up to 50 committed delivery rows per second with a 30-second lease and SKIP LOCKED, then revalidates the socket session and current case access before sending. It marks dispatch only after the publish attempt, retries failures with capped backoff and recovers abandoned leases after restart. Conditional completion uses attempts/revision so an older dispatch cannot erase a newer read-state invalidation. Marking a receipt read dirties its outbox row, allowing unread counts in other sessions to refresh without creating a new notification.

`dispatchedAt` means an invalidation attempt, **not** a client read/receipt acknowledgement. Offline recipients retain their unread Notification; reconnect/REST recovers it. A crash may repeat an invalidation but cannot duplicate the durable receipt. Clients refetch authoritative state rather than appending event payloads, so repeated/merged signals are safe.

The current deployment uses the existing in-process Socket.IO adapter. In multiple application processes, a shared adapter would be needed for immediate cross-node push; persistent REST and fallback polling still recover state. No new external service or adapter is introduced here.

## Verification

Actual targeted checks on 11 December 2026:

| Check | Result |
| --- | --- |
| Notification frontend tests | 6 passed: inbox/read/filter/pagination/error states, badge refresh, API contracts, per-user shared transport, reconnect/foreground/poll recovery, burst coalescing and cleanup. |
| Dashboard frontend tests | 10 passed, including recipient-only refresh signals updating authoritative list/detail state. |
| Complaint submission/API and warranty dispute frontend compatibility | 22 passed (13 submission, 1 transport, 8 warranty dispute). |
| Real PostgreSQL and authenticated Socket.IO | 17 passed, no skips; fresh disposable PostgreSQL 18 instance under `/tmp`, port 55444; all 49 migrations deployed. |
| Populated migration preservation | 1 passed on a separate disposable clone; reapplying only the new notification layer preserves every original row and creates no retrospective delivery entries. The enum value remains during clone reset because PostgreSQL enum values cannot simply be removed; a fresh full deployment separately verifies enum addition. |
| Changed-file frontend/backend lint | Passed. |
| Prisma validation and client generation | Passed. |
| Frontend production build | Passed with the existing large-chunk warning. |
| Existing Header suite | 9 passed, 1 documented pre-existing unread-dot assertion still fails; it remains unchanged. Its former mock-empty Alerts assertion was updated for the real inbox link. |

Database/socket coverage includes private complaint recipient exclusion, all four supported booking dispute kinds and warranty recipients, concurrent deduplication, unchanged read state after replay, unauthorized/legacy-notice read rejection, concurrent read setters, source-transaction rollback, content immutability, pagination, sanitized payloads, HTTP role/auth checks, authenticated user rooms, rejected unauthenticated/Admin sockets, no publication before dispatcher processing, single dispatch under competing workers, offline/reconnect REST recovery, failed dispatch retry, read-versus-dispatch races and token-version revocation before emission. Existing case/evidence/lifecycle/privacy tests also pass.

Original marketplace-state snapshots still compare booking/payment/commission/review/warranty/dispute/account rows and **legacy** notifications. New CASE_UPDATE rows are intentionally checked separately rather than treated as unrelated writes. No notification worker runs against the development database.

Reproduce frontend checks from `Frontend/Fixly-Client` with `node --test --test-concurrency=1 test/caseNotifications.test.js test/caseDashboard.test.js test/complaints.test.js test/complaintApi.test.js test/warrantyDisputes.test.js`, plus `npm run build`. PostgreSQL/socket checks use `FIXLY_COMPLAINT_TEST_DATABASE_URL` with the guarded `fixly_complaint_test_*` database and existing complaint test files under tsx. Migration preservation uses `FIXLY_NOTIFICATION_MIGRATION_TEST_DATABASE_URL` matching `fixly_notification_migration_test_*`. The migration test drops/recreates only the notification feature layer in its disposable clone; never target development or production.

## Deferred manual checks and limitations

Browser/device acceptance remains deferred. Verify both portals at phone/desktop widths, accessible unread/read controls, two-session read synchronization, focus/online/network reconnect recovery, safe navigation to unavailable cases, source-event rollback during uploads and real deployment database permissions. Frontend tests use the repository's transformed-component harness; authenticated sockets and SQL use real local servers. No unrelated full regression suite was run.

Only the supported, implemented events above produce notifications. Future Admin flows must define audited recipient/privacy rules and integrate real persisted events; no fake review/response/resolution stream exists. Read-to-unread toggling, bulk read/dismissal, retention/purge policy, notification preferences, message delivery, email/SMS and multi-node socket adapters remain outside this increment. Read actions are explicit; viewing an item does not imply it has been read. Existing operational case/dispute and evidence rules remain authoritative.
