# Module 4.2 — Feature 5 — Service Provider Activity Monitoring

Admin staff can inspect a provider's submitted bids, confirmed bookings, recorded starts and completions, and currently cancelled requests linked to those activities. The API reads marketplace source records. Each response is backed by a committed access audit.

## API contract

All paths are relative to `/api/admin/providers/:providerId/activity`. Send the existing Admin session cookie with each request. Every endpoint requires `admin:access` and `providers:activity:read`. The provider listing and profile detail continue to use `providers:read`. The activity endpoints take query parameters and use `Cache-Control: no-store`. HEAD returns 405 with `Allow: GET` and does not run a report. POST and PATCH return 404.

| GET suffix | Query parameters | Result |
| --- | --- | --- |
| `/summary` | `from`, `to`, `categoryId` | All counts and current status breakdowns, with each metric's date basis |
| `/bids` | `from`, `to`, `categoryId`, `bidStatus`, `requestStatus`, `page` | Bids ordered by submission time and bid ID, both descending |
| `/jobs` | `from`, `to`, `categoryId`, `jobStatus`, `page` | Jobs ordered by confirmation time and job ID, both descending |

`providerId` and an optional `categoryId` must be UUID-shaped and are normalized to lowercase. Unknown category UUIDs produce zero counts or empty lists. Page defaults to 1, with 20 records per page. `hasNext` is true when another accessible page has records. Page 1,000 always reports false. The raw query is limited to 1,024 bytes and six parameters. Use `name=value` pairs separated by one `&`. Leading, trailing and repeated separators are invalid. Names are percent-decoded before duplicate detection, and `+` decodes to a space. Malformed escapes, unsupported names including bracket forms, duplicates, and endpoint-inapplicable parameters return 400.

| Filter | Accepted values |
| --- | --- |
| `bidStatus` | `PENDING`, `ACCEPTED`, `REJECTED`, `WITHDRAWN` |
| `requestStatus` | `DRAFT`, `OPEN`, `BIDDING_CLOSED`, `CONFIRMED`, `IN_PROGRESS`, `COMPLETED`, `CANCELLED`, `EXPIRED` |
| `jobStatus` | `CONFIRMED`, `IN_PROGRESS`, `COMPLETED`, `DISPUTED` |

## Reporting dates and metrics

Provide both dates as `YYYY-MM-DD` in Asia/Karachi, or omit both for the last 30 calendar days through today. Both `from` and `to` are inclusive. Send the selected dates unchanged. Custom windows are 1–365 calendar days, and sending the same date for both filters selects one day. Times and offsets in query inputs are invalid. PostgreSQL converts midnight at the start of `from` to the inclusive UTC lower bound and midnight after `to` to the exclusive UTC upper bound. The response returns these bounds in `interval` and the inclusive dates in `filters`. List timestamps are ISO 8601 UTC strings. Optional ETA, start, and completion values can be null.

| Metric | Cohort and counting rule |
| --- | --- |
| `submittedBids` | Bid records with `Bid.createdAt` inside the interval |
| `distinctRequestsBidOn` | Distinct request IDs in the same bid submission cohort |
| `currentBidStatuses` | Current status for every bid in that cohort, with all enum values included |
| `confirmedBookings` | Aligned jobs with `Job.confirmedAt` inside the interval |
| `startedJobs` | Aligned jobs with a recorded `Job.startedAt` inside the interval and at or after confirmation |
| `recordedCompletions` | Aligned jobs with `Job.completedAt` inside the interval and at or after confirmation, and both the job and request currently `COMPLETED`. A recorded start must lie between confirmation and completion, inclusive. A missing start is allowed for legacy completions |
| `currentJobStatuses` | Current status for every aligned job in the confirmation cohort, with all enum values included |
| `currentlyCancelledLinkedRequests` | Distinct currently `CANCELLED` request IDs linked by a submission or aligned booking confirmation inside the interval, counted once across both cohorts |

An aligned job must reference a request with the same customer ID and an accepted bid with the same provider and request IDs. The provider must have a provider profile and a user with the provider role. Category filters apply to the linked request. A list shows current statuses, so status-filtered results can change between pages. Cancellation counts describe request status and link date. The source has no cancellation event timestamp or provider responsibility field.

Job history returns the stored timestamps and a `dataQualityIssues` array. Equal timestamps are valid. A valid confirmation still counts as a booking when it has inconsistent later events.

| Indicator | Meaning |
| --- | --- |
| `START_BEFORE_CONFIRMATION` | The recorded start precedes confirmation. |
| `COMPLETION_BEFORE_CONFIRMATION` | The recorded completion precedes confirmation. |
| `COMPLETION_BEFORE_START` | The recorded completion precedes the recorded start. |
| `COMPLETION_TIMESTAMP_MISSING` | Both statuses are `COMPLETED` and the completion timestamp is missing. |
| `COMPLETION_STATUS_MISMATCH` | Exactly one status is `COMPLETED`, or a stored completion timestamp lacks both terminal statuses. |

An empty array means these checks found no inconsistency. A legacy completion with a null start can qualify without an indicator. Reports leave the original marketplace records intact.

## Request and response examples

`GET /api/admin/providers/50bc6769-3998-42dd-8c4a-18a940f18c50/activity/summary?from=2026-11-02&to=2026-11-03`

```json
{
  "providerId": "50bc6769-3998-42dd-8c4a-18a940f18c50",
  "filters": { "from": "2026-11-02", "to": "2026-11-03", "timeZone": "Asia/Karachi" },
  "interval": { "from": "2026-11-01T19:00:00.000Z", "to": "2026-11-03T19:00:00.000Z" },
  "metrics": {
    "submittedBids": { "dateBasis": "bid.createdAt", "count": 1 },
    "distinctRequestsBidOn": { "dateBasis": "bid.createdAt", "count": 1 },
    "currentBidStatuses": { "dateBasis": "bid.createdAt", "counts": { "PENDING": 0, "ACCEPTED": 1, "REJECTED": 0, "WITHDRAWN": 0 } },
    "confirmedBookings": { "dateBasis": "job.confirmedAt", "count": 1 },
    "startedJobs": { "dateBasis": "job.startedAt", "count": 0 },
    "recordedCompletions": { "dateBasis": "job.completedAt", "count": 0 },
    "currentJobStatuses": { "dateBasis": "job.confirmedAt", "counts": { "CONFIRMED": 1, "IN_PROGRESS": 0, "COMPLETED": 0, "DISPUTED": 0 } },
    "currentlyCancelledLinkedRequests": { "dateBasis": ["bid.createdAt", "job.confirmedAt"], "count": 0 }
  }
}
```

`GET /api/admin/providers/50bc6769-3998-42dd-8c4a-18a940f18c50/activity/bids?from=2026-11-02&to=2026-11-03&bidStatus=ACCEPTED`

```json
{
  "providerId": "50bc6769-3998-42dd-8c4a-18a940f18c50",
  "filters": { "from": "2026-11-02", "to": "2026-11-03", "timeZone": "Asia/Karachi", "bidStatus": "ACCEPTED", "page": 1 },
  "interval": { "from": "2026-11-01T19:00:00.000Z", "to": "2026-11-03T19:00:00.000Z" },
  "bids": [{
    "bidId": "98d3db62-d0f9-4c17-a426-c2fb84a45c63",
    "requestId": "9b5f56df-803e-4daf-8241-b32525c3fe61",
    "categoryId": "db6ad018-247d-4a5a-a43d-20c4c738528e",
    "categoryName": "Electrical",
    "quotedPrice": "1800.250000000000000000000000000000",
    "etaMinutes": 45,
    "submittedAt": "2026-11-02T08:15:00.000Z",
    "bidStatus": "ACCEPTED",
    "requestStatus": "CONFIRMED"
  }],
  "pagination": { "page": 1, "pageSize": 20, "hasNext": false }
}
```

`GET /api/admin/providers/50bc6769-3998-42dd-8c4a-18a940f18c50/activity/jobs?from=2026-11-02&to=2026-11-03&jobStatus=CONFIRMED`

```json
{
  "providerId": "50bc6769-3998-42dd-8c4a-18a940f18c50",
  "filters": { "from": "2026-11-02", "to": "2026-11-03", "timeZone": "Asia/Karachi", "jobStatus": "CONFIRMED", "page": 1 },
  "interval": { "from": "2026-11-01T19:00:00.000Z", "to": "2026-11-03T19:00:00.000Z" },
  "jobs": [{
    "jobId": "6b85b004-1db0-41f6-b685-c530f2f0a4b1",
    "requestId": "9b5f56df-803e-4daf-8241-b32525c3fe61",
    "acceptedBidId": "98d3db62-d0f9-4c17-a426-c2fb84a45c63",
    "categoryId": "db6ad018-247d-4a5a-a43d-20c4c738528e",
    "categoryName": "Electrical",
    "acceptedBidPrice": "1800.250000000000000000000000000000",
    "confirmedAt": "2026-11-02T08:30:00.000Z",
    "startedAt": null,
    "completedAt": null,
    "dataQualityIssues": [],
    "jobStatus": "CONFIRMED",
    "requestStatus": "CONFIRMED"
  }],
  "pagination": { "page": 1, "pageSize": 20, "hasNext": false }
}
```

A valid provider with no matching activity returns 200 with zero counts or an empty array. Errors use `{"error":{"code":"…","message":"…"}}`. An invalid provider UUID returns 400 (`INVALID_ID`), invalid filters return 400 (`INVALID_INPUT`), missing sessions return 401, and insufficient permission returns 403. An unknown ID or an ID belonging to a non-provider returns 404 (`PROVIDER_NOT_FOUND`).

## Database security, authorization and audit

The existing Admin session cookie and shared Admin pool remain the authentication and database boundaries. Only the fixed-search-path `public.fixly_admin_read_provider_activity` function is executable by the runtime for this feature. Its endpoint argument selects one of three predefined projections, and its typed arguments drive provider scoping, date bounds, status and category filters, pagination and the audit row. The runtime has no direct privileges on the three activity views, their marketplace source tables or the audit table. The response excludes customer identity, contacts, locations, descriptions, media, chats and bid notes. Quote fields are exact decimal strings. The projection has no currency field.

After HTTP session and permission checks, the database takes shared row locks on `AdminStaff`, the eligibility row in `User`, then the matching `AdminSession`. Staff changes lock staff before deleting sessions. The existing role-loss trigger begins with the User row and then locks staff. The activity function uses NOWAIT on User to avoid a lock cycle with that trigger. The HTTP transaction retries that contention with a bounded retry window, releasing all locks between attempts. Continued contention yields 503. Independent session deletion and ordinary staff updates serialize through their row locks.

The authorization decision occurs after all locks are held, when PostgreSQL reads `clock_timestamp()` and checks both expiry limits, the matching digest and actor, enabled staff, current verified ADMIN status and both permissions. A revocation that takes precedence is seen at this decision. Once a read is authorized, conflicting mutations wait through transaction completion. A session can expire after the decision, and revocation can finish after commit while an HTTP response is being delivered. The API reports 401 for session or eligibility failure and 403 for permission denial. Missing database objects or privileges return 503, while unexpected transaction errors use the sanitized Admin 500 response.

Every successful read inserts one audit row for the matching session actor, provider, endpoint and filters actually used by that read. The database records `createdAt` from its wall clock when it inserts the row. The row contains no session digest, credentials or response content. With the audit insert and read in the same transaction, failed reads and rollbacks leave no audit row. Unknown providers, validation failures and authorization denials leave no row. There is no audit-history endpoint.

HTTP releases activity only after PostgreSQL acknowledges a COMMIT command tag. The transaction sets `synchronous_commit = on`. A lost connection or response can leave a committed audit without a received success response. A direct SQL caller can observe results inside its own transaction before rolling back, which also removes the audit. This design does not provide independently durable auditing of every disclosure to a direct SQL caller.

The runtime credential is trusted to authenticate the caller. It retains the existing session-management grants and can read and create session rows. Database and application owners are trusted to administer roles, objects and retained audit data. Limit access to these credentials. The Admin pool checks `log_parameter_max_length = 0` when opening each connection and disables bind logging on errors on that connection. Keep statement-plan logging that can expose parameter values disabled for Admin. Configure proxies, query collectors and APM to omit cookies, credentials, bind variables and response bodies. Review administrator-managed telemetry when deploying.



## Frontend integration and limits

For a future Admin view, gate activity controls on `providers:activity:read`, use credentialed requests from the configured Admin origin, and keep summary, bids and jobs filters aligned when the user changes the reporting period. Send the selected first and last dates unchanged. Use the normalized local dates for the displayed report context and `hasNext` for navigation. Label cohorts and current statuses explicitly, distinguish empty activity from unavailable data, and keep decimal values as strings. Offset pagination can shift if records change between requests.

Coverage reflects recorded source rows. Completion reporting requires stored timestamps and matching terminal statuses. This feature has no historical status timeline or cancellation event data, and it exposes no rates, earnings, payments, review data or account actions.

## Performance evidence

A disposable PostgreSQL 19 fixture had 40,502 bids and 20,500 aligned jobs for a single provider, with one category holding 2,050 jobs. The runtime role executed the full read-and-audit function. Shared block counts include hits and reads.

| Request | Execution | Shared blocks | Temp blocks read / written |
| --- | ---: | ---: | ---: |
| Summary, one sparse day | 377.0 ms | 214,389 | 0 / 0 |
| Summary, one day with 20,060 bids | 381.6 ms | 212,513 | 0 / 0 |
| Summary, 365 days | 423.6 ms | 212,511 | 0 / 0 |
| Summary, 365 days, selective category | 67.3 ms | 25,519 | 0 / 0 |
| Bids, one dense day, page 1,000 | 47.5 ms | 1,663 | 595 / 596 |
| Bids, 365 days, page 1,000 | 69.0 ms | 1,372 | 762 / 1,185 |
| Bids, 365 days, selective category, page 1,000 | 10.5 ms | 1,371 | 0 / 0 |
| Jobs, one day, selective category, page 1 | 4.6 ms | 1,374 | 0 / 0 |
| Jobs, 365 days, page 1,000 | 399.1 ms | 211,157 | 749 / 751 |

Nested generic plans showed the sparse summary admitted 45 bids and 45 jobs while a job index scan visited 20,500 rows. The selective one-day job page scanned 58 jobs and returned six, with an in-memory sort. Deep unfiltered bid and job pages returned 20 rows and used external merge sorts. A 24-request concurrent mix of activity, provider listing and detail returned all 200s with a 1.05 s median and 1.55 s p95 on the shared local Admin pool. These synthetic timings are a baseline for tracking production query and audit growth. The existing indexes remain in use.



## Verification, deployment and rollback

The PostgreSQL verification suite requires a real disposable database named `fixly_activity_test` or `fixly_activity_test_<suffix>`. Apply the migrations there and disable bind logging on the fixture server. Use a fixture owner with the privileges needed to exercise provisioning drift and disconnect a fixture backend. Then set `FIXLY_ACTIVITY_TEST_DATABASE_URL` to the disposable owner's connection string. Run `node --test src/admin/test/providerActivity.test.js` from Backend. The suite exercises the production Admin initializer and app mount, session and permission isolation, event chronology, database privileges, committed audit contents, both revocation orderings, delayed expiry, failed commit and pool recovery. Missing fixture configuration fails the suite.

The optional `FIXLY_ACTIVITY_EXPLAIN=1` run seeds a long provider history and exercises narrow and wide windows, selective filters, page 1,000 and mixed Admin traffic. Use a disposable server with `EXPLAIN (ANALYZE, BUFFERS)` and sanitized nested-plan logging to investigate the underlying statements. The migration adds no marketplace indexes.

1. Inspect the target's migration ledger before rollout. Apply the feature migration with the reviewed database owner. Preserve previously applied migrations and existing data. There is no backfill.
2. Keep the existing restricted Admin login and apply the existing Admin grant scripts. Set `log_parameter_max_length = 0` at the server or for the runtime login in the target database before starting the backend. The feature provisioning script requires `fsync`, `full_page_writes` and a logged audit table. Verify production WAL and storage durability. With synchronous replication configured, verify the standby and failover guarantees against the deployment's audit recovery requirements.
3. Run `psql -v ON_ERROR_STOP=1 -f prisma/admin-provider-activity-grants.sql` as the reviewed database and migration object owner during intentional feature activation. This permission-changing provisioning script validates role attributes, memberships, ownership, grant options, ACLs and relevant default grants, then grants feature EXECUTE. Use the read-only inspection below for recurring checks. Keep the provisioning script out of scheduled drift checks.
4. Assign `providers:activity:read` to approved staff, then verify a successful GET and its committed audit row. Verify the live runtime cannot select the feature views or mutate the audit table, and that an outsider cannot execute the function.

### Read-only effective EXECUTE inspection

Run this query after role or grant changes and for recurring feature EXECUTE drift checks. It checks effective access for the runtime role, including grants through PUBLIC or inherited roles. Expect `t` while provisioned and `f` after rollback.

```sql
BEGIN READ ONLY;
SELECT pg_catalog.has_function_privilege(
  'fixly_admin_auth_runtime',
  'public.fixly_admin_read_provider_activity(text,text,uuid,text,date,date,uuid,integer,public."BidStatus",public."RequestStatus",public."JobStatus")',
  'EXECUTE'
) AS runtime_can_execute;
COMMIT;
```

### Rollback and reactivation

1. Suspend all scheduled jobs and deployment automation that can provision feature EXECUTE before starting rollback. Wait for any in-flight provisioning run to finish.
2. Withdraw `providers:activity:read` from all staff and, as the reviewed object owner, revoke feature EXECUTE.

   ```sql
   REVOKE EXECUTE ON FUNCTION public.fixly_admin_read_provider_activity(
     text,text,uuid,text,date,date,uuid,integer,public."BidStatus",public."RequestStatus",public."JobStatus"
   ) FROM fixly_admin_auth_runtime;
   ```

3. Run the read-only inspection and require `runtime_can_execute = f`. If effective access remains, inspect role memberships and routine grants, including PUBLIC, and remove any remaining grant paths. Verify that a direct call as the runtime is denied with SQLSTATE `42501`. While the route is deployed, verify that an authenticated staff member who lost the capability receives 403 and that denied requests add no audit rows.
4. Preserve the audit table, its records and the migration ledger through any application rollback. Remove unused database objects only through a reviewed forward migration.
5. Keep provisioning suspended until an intentional feature reactivation. During reactivation, run the provisioning step, then reassign the capability to approved staff and verify a successful GET with a committed audit row. Continue using the read-only query for drift checks.

The database operations owner monitors audit growth and leads backups and recovery. Track row growth and total table plus index size with `pg_total_relation_size`, alongside WAL and backup capacity. One row is added for every successful activity read, including an empty report. Include the audit table in the database backup and recovery plan. Periodically restore to an isolated database, compare row counts and representative actor/provider/endpoint/filter/timestamp values, and recheck access grants. The data owner must approve a retention policy before any deletion is scheduled.
