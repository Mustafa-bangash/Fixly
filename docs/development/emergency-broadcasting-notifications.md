# Emergency broadcasting and notifications — Increment 2

## Implementation and scope

Verified `.git/HEAD`: `feature/emergency-broadcasting-notifications`. No Git commands were executed.

Newly submitted emergency requests now enroll a durable, one-time provider broadcast. Eligible providers receive persistent new-request alerts; customers receive alerts for new emergency bids; the selected provider receives an accepted-bid alert linking to the existing booking. Both customer and provider desktop/mobile navbar Alerts use the existing popup infrastructure, including case links/counts and customer maintenance reminders.

Main changes:

- `emergencyBroadcastService.js`: bounded, transactional provider fan-out using existing `RequestBroadcast` and Increment 1 eligibility.
- `emergencyNotificationService.js` / `emergencyNotificationRoutes.js`: owned notification list/detail/read APIs, safe status/target projection, durable invalidation dispatch and startup scheduler.
- Additive database triggers: enroll submission, record new bid notifications and record accepted-booking notifications inside their source transactions.
- Existing `caseNotificationSocket.js` and `caseUpdates.js`: reuse the authenticated namespace/recipient rooms and existing reconnect/foreground recovery for empty emergency invalidations.
- Existing `CustomerAlerts.jsx` now also serves providers and displays emergency updates, unread totals, status feedback and pagination. Header removes the redundant old provider case-only popup.
- Customer request query navigation now switches the selected offers when an alert is opened while that route is already mounted. Opening a different alert cannot leave the previous request selected.

No automatic assignment, GPS tracking, email/SMS, paid service, repeated reminder broadcast, bidding extension, escalation or Admin functionality was introduced. Existing submission validation, mandatory emergency ETA, configured bidding duration, bidding/acceptance APIs and human selection workflow are retained.

## Schema and migration

Migration: **`20261214020000_emergency_broadcasting_notifications`**.

| Addition | Purpose |
| --- | --- |
| EmergencyBroadcastJob | One request-keyed PENDING/COMPLETE/SUPPRESSED job, persistent provider keyset cursor and creation timestamp |
| EmergencyNotificationDelivery | Association to an existing Notification, recipient/request/bid/booking references, unique event identity, invalidation availability/dispatch timestamps, attempt count and revision |
| emergency_submission trigger | Enroll future DRAFT → OPEN emergency submissions with submission/deadline values |
| emergency_bid_notification trigger | Create customer NEW_BID notification only after insertion of a new PENDING emergency bid |
| emergency_acceptance_notification trigger | Create selected-provider BID_ACCEPTED notification after insertion of an aligned CONFIRMED emergency Job whose bid is ACCEPTED |

No existing table columns, enum values or historical records are rewritten. Prisma reverse relations are metadata only. Existing RequestBroadcast uniqueness `(requestId, providerId)` prevents repeat broadcasts. A request-keyed job prevents repeat enrollment. Notification event uniqueness `(userId, eventKind, subjectId)` and unique notification association prevent persistent duplicates. Foreign keys, state checks and nonnegative counters enforce association boundaries. New indexes support pending jobs, recipient pagination and bounded invalidation claims.

Request alerts use the existing STATUS_CHANGE Notification type; bid/acceptance alerts use the existing NEW_BID/BID_ACCEPTED types. The new association distinguishes emergency records from case, maintenance, account and ordinary marketplace records. Payloads contain only the emergency marker, event kind and request identifier; they do not copy private request text or location/contact data.

The migration performs **no backfill** and seeds no broadcasts or notifications. Already-open requests are not retrospectively broadcast. The invoker-rights triggers do not add privileged Admin functions. Existing application database permissions must cover normal CRUD on the new tables; deploy through the normal authorized database process.

## Dispatch lifecycle and eligibility

Submission enrollment is part of the existing submission transaction. Retried/concurrent submission does not create another job. New bid and accepted-booking notifications are also created by database triggers in the same transactions as their source records. Revision does not create another new-bid alert. Acceptance replay does not create another Job or accepted alert. Failure/rollback removes the associated events as well as the source changes.

`startEmergencyNotificationDelivery()` starts with the existing backend startup and ticks once per second, with a local overlapping-run guard. Each tick attempts one broadcast page and at most 25 invalidation claims. Internal batch options allow 1–100 rows for bounded tests/operations; there is no public processing-control API.

One broadcast page:

1. Takes a non-blocking PostgreSQL advisory transaction lock so multiple workers cannot advance the same fan-out concurrently.
2. Loads the oldest PENDING job and locks its request in the existing request-first ordering.
3. Suppresses requests that are no longer emergency/OPEN, have a Job or accepted bid, lack a deadline, or whose deadline has passed.
4. Selects a bounded page of candidate provider IDs in ascending order, after the durable cursor. Candidates must already have existed when the submission job was created.
5. Reuses Increment 1's locked provider eligibility and shared request predicate. Accounts must be verified, ACTIVE providers with an approved profile, opted-in emergency availability, a non-removed APPROVED matching category skill and the matching configured service city. The ordinary development bypass cannot relax these checks.
6. Uses a final PostgreSQL-clock INSERT guard after eligibility lock waits to reject expired/assigned opportunities. Creates RequestBroadcast, Notification and EmergencyNotificationDelivery atomically for each new recipient.
7. Commits recipient records and cursor together. A partial page completes the job; a full page resumes next tick. Unavailable requests become SUPPRESSED.

A failed page rolls back its records and cursor together. A fresh process/client resumes the committed cursor. Completed jobs never rescan or rebroadcast after later opt-ins. A provider becoming eligible after its cursor position has passed may still discover the request through the normal feed, but receives no repeated broadcast. This is a one-time bounded fan-out, not a subscription/reminder campaign.

City matching remains exactly Increment 1's city-level policy: request serviceArea against provider serviceCity. No neighborhood inference, distance calculation or provider-location tracking was added.

## Socket invalidations and recovery

Emergency invalidations reuse `/case-updates`, its cookie/token authentication, same-origin browser check, session/token-version revalidation and server-assigned `case-user:<authenticated user ID>` rooms. No client-supplied recipient room is accepted. The new event is:

```
emergencies:changed  {}
```

There are no addresses, coordinates, descriptions, bid values, contact details or entity identifiers in the socket payload. Each socket is revalidated before delivery. Case ready/changed events and case authorization remain unchanged.

The dispatcher claims committed EmergencyNotificationDelivery rows with `FOR UPDATE SKIP LOCKED`, at most 25 per default batch. A claim moves availability 30 seconds ahead. If a worker stops, the claim becomes retryable after that lease. Transient failures use bounded exponential backoff up to 60 seconds; there is no new customer reminder event. Success updates only the matching notification/revision/attempt identity, so an old in-flight publish cannot overwrite a newer read revision or reclaimed attempt.

Before publishing an initial REQUEST opportunity, current request/provider eligibility and deadline are rechecked. Expired/cancelled/assigned/ineligible opportunities are not pushed. Their already-committed history remains readable. Read acknowledgements increment the revision and queue another count invalidation; these read-only revisions can invalidate counts even when the underlying opportunity has become unavailable.

Socket invalidations are **at least once**, not guaranteed exactly once across a crash after emit. Persistent records remain unique, and clients debounce invalidations and reload REST rather than incrementing counters from events. Offline recipients do not require a socket for persistent delivery. Existing `cases:ready` reconnect handling, foreground/online/focus recovery and 15-second foreground polling reload authoritative REST state after gaps.

The existing Socket.IO deployment has no shared multi-instance adapter. A publisher can reach sockets attached to its own server; clients on another instance recover through REST polling/reconnect/foreground refresh. This increment does not add a broker or paid adapter. Database fan-out and invalidation claims are safe across multiple worker instances.

## REST APIs and notification behavior

All routes require the existing verified CUSTOMER/PROVIDER authentication and session checks, and return `Cache-Control: private, no-store`.

| Method/path | Behavior |
| --- | --- |
| GET /api/emergency-notifications | Owned list, safe current status/target and unread count |
| GET /api/emergency-notifications/:id | Re-resolve one owned alert's current availability and authorized destination |
| POST /api/emergency-notifications/:id/read | Idempotent read acknowledgement; no body fields/query parameters |

List filters: page (default 1, maximum 100000), limit (default 10, maximum 50), state=ALL/UNREAD/READ (default ALL). Unknown fields, invalid pages/limits/states and recipient override parameters are rejected. List/count/page share a repeatable-read transaction and stable descending creation-time/notification-ID ordering. `unreadCount` is the owned unread total across all pages, independent of the selected read-state filter.

Returned information is limited to notification identity/kind/read state/time, emergency type, catalog category name, city, deadline, current request status, safe feedback and an optional `{view, id}` target. Both the association and underlying Notification must belong to the authenticated user. Foreign IDs, essential/case/maintenance notification IDs and malformed IDs return 404 from emergency detail/read operations. Read writes are rate limited to 120 per customer/provider per minute.

| Event | Authorized navigation |
| --- | --- |
| REQUEST | Existing provider request detail, only while currently eligible/open/unassigned/unexpired |
| BID | Owning customer's existing request/offer view; closed/unavailable states get feedback rather than an actionable target |
| ACCEPTED | Selected provider's aligned existing booking, including after emergency availability is disabled |

Past bidding deadlines do not invent a new acceptance cutoff: customers can still review existing offers under the existing workflow. Cancelled/expired/suspended/deactivated requests return unavailable feedback. Historical alerts are not silently deleted or automatically read when availability changes; unread history remains counted until acknowledged.

Navbar Alerts sums existing case counts, customer maintenance counts where applicable, and emergency unread counts exactly once. Existing case links/badges and customer maintenance read/dismiss/preferences remain available. Provider popups do not call customer maintenance APIs. Emergency pages are independent from maintenance pages inside the same popup. Refresh, loading, empty/error/retry feedback, native labelled buttons, Escape/outside close, focus restoration and viewport-constrained scrolling remain supported.

Opening an emergency update first acknowledges it, then reloads its current status via GET. Only a supported role-scoped target maps to an existing application route. Unavailable feedback stays in the popup. A destination that becomes unavailable immediately after that check is still protected by the existing destination API. Reading/refreshing never submits a bid, accepts an offer, creates a booking or extends bidding.

## Security and preservation

- Provider eligibility is locked and revalidated against current account/profile/skill state; it is not trusted from client state or initial candidate selection.
- Request locking orders fan-out against cancellation, bidding/selection and assignment. The database clock handles expiry after lock waits.
- Source triggers create only aligned source-event associations; accepted alerts require matching request/customer/provider/accepted bid relationships.
- APIs derive recipient identity from the authenticated session. Socket rooms derive identity from authenticated socket data. Neither accepts a target user ID.
- Notifications exclude request descriptions, private addresses, contact details, exact coordinates and media URLs. Socket payloads are empty.
- Errors/logs are generic; no new credentials, private payload logging, email/SMS or external service calls are introduced.
- Existing booking constraints remain enabled in tests. A legacy accepted-bid inconsistency is simulated only inside an always-rolled-back transaction; no invalid fixture is committed.
- Existing case, maintenance, account and ordinary marketplace records are not replaced, backfilled, marked read or deleted by emergency APIs. Reading an emergency alert updates only its owned Notification.

## Validation performed

**158 backend tests passed, zero failed/skipped in the targeted final suites:**

| Suite group | Passed |
| --- | ---: |
| New emergency PostgreSQL/HTTP/Socket.IO integration suite, including parent | 18 |
| Existing emergency matching, ordinary bids, discovery, bid validation, profile and pre-bid messaging | 107 |
| Existing real PostgreSQL atomic bid acceptance/booking regressions | 12 |
| Existing maintenance policy/database and warranty regressions | 21 |

New coverage includes transactional submission and concurrent submission retries; recipient eligibility despite development bypass; bounded cursor/new-client restart recovery; concurrent workers; withdrawal between pages; expiry/cancellation/assignment/accepted-bid suppression; expiry after an observed provider lock wait; rollback of broadcast/notice/cursor; bid revision/replay deduplication; concurrent bids and selection; list/read authorization, pagination and counts; read without bid/booking side effects; essential-record preservation; durable lease/retry and read-revision races; recipient-only empty socket events; uncommitted event invisibility; reconnect/token revocation; and migration preservation of populated Notification/RequestBroadcast records with no backfill.

The finalized migration was applied from a clean baseline to `fixly_emergency_test_notificationsfinal`, on disposable PostgreSQL 18 at 127.0.0.1:55439. Earlier runs used `fixly_emergency_test_notifications`; preservation regression copies used `fixly_bid_test_notifications`, `fixly_acceptance_test_notifications` and `fixly_maintenance_test_notifications`. No development database, environment configuration or real service delivery was changed.

**157 frontend tests passed:**

| Script from Frontend/Fixly-Client | Passed |
| --- | ---: |
| test/repairRequestIntegration.test.js | 36 |
| test/customerRequests.test.js | 60 |
| test/providerJobFeed.test.js | 40 |
| test/header.test.js | 10 |
| test/caseNotifications.test.js | 6 |
| test/maintenanceNotifications.test.js | 3 |
| test/emergencyNotifications.test.js | 2 |

Coverage includes combined counts, provider/customer popup integration, independent pagination, read/status actions, safe role-scoped links, fresh unavailable feedback, customer query switching, reconnect/foreground invalidations, preserved maintenance interactions and absence of automatic bid/acceptance calls. Component tests use the existing harness; they do not replace browser/device/screen-reader checks.

Prisma validation/client generation passed. Changed frontend sources passed the repository ESLint configuration; changed backend/test JavaScript passed recommended ESLint with Node globals and the existing underscore argument convention using a temporary config. Production `npm run build` passed. Vite retains its large-chunk warning; bundle splitting was not expanded into this increment.

Example run after preparing/migrating an explicitly disposable database:

```sh
cd Backend
FIXLY_EMERGENCY_TEST_DATABASE_URL=postgresql://USER@HOST:PORT/fixly_emergency_test_notificationsfinal \
  node --import tsx --test test/emergencyNotificationsDatabase.test.js
```

The test refuses database names outside its disposable naming pattern. All provider/customer identities, addresses, catalog records and media references in these tests are fixtures; no real messages are sent.

## Deployment, manual checks and limitations

Apply migrations through the normal authorized deployment process before starting the updated backend, then generate the Prisma client and use the normal build/start process. No new environment variable, public scheduler control, campaign or Admin setting is needed. Workers start with existing backend startup. Do not manually backfill jobs for historical requests as part of this increment.

Suggested staging checks, not performed in a real browser/device:

1. Submit one emergency with same-city approved/available and excluded providers. Confirm a single opportunity per eligible provider, including after worker restart.
2. Use desktop/mobile Alerts, keyboard navigation, Escape/outside close and screen-reader labels. Check viewport width, scrolling, loading/error/retry and independent pages.
3. Compare REST unread totals with both navbar roles. Read an alert in another tab; verify count recovery and reconnect/foreground refresh.
4. Expire/cancel/assign a request or withdraw provider availability between listing and opening. Verify safe feedback and no bid/selection side effect.
5. Submit/revise emergency bids, accept one, and retry acceptance. Check customer/provider alerts, ordinary bids, case links, maintenance dismissal and existing booking access.
6. Run multiple backend instances; verify durable database deduplication and document the current local-socket/REST-fallback behavior before claiming cross-instance instant delivery.

Remaining limits: city-level matching and provider-supplied ETA remain unchanged. Broadcasts are one-time scans; later opt-ins/new providers rely on discovery rather than a new broadcast. Throughput and delivery timeliness depend on backend uptime and bounded worker capacity within the existing bidding window. Notification/job/broadcast history has no new retention cleanup. Empty socket invalidations can repeat after an ambiguous crash and can be delayed by the existing multi-instance transport limitation; REST remains authoritative. No live-browser visual/accessibility checks, automatic assignment, repeated reminders, no-bid escalation, bidding extension or email/SMS delivery were added.
