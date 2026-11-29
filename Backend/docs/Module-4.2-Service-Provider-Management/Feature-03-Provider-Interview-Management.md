# Module 4.2 Feature 3 Provider Interview Management

## Business rules

- A candidate must have a provider account and profile, approved CNIC front and back documents, an approved police verification certificate, and unblocked document uploads.
- Each appointment has one enabled, verified Admin staff member with panel and interview review permissions and one verified provider with an approved skill in a category listed on the candidate's profile. The candidate's skill in the shared category may still be pending. Candidates cannot interview themselves.
- Scheduling creates or updates the candidate's current interview to `SCHEDULED`. It accepts a future appointment and a manually entered Google Meet or Zoom join link. Scheduling an existing `SCHEDULED` or `PASS` interview returns a conflict.
- Rescheduling a `SCHEDULED` interview submits a complete appointment, including a future time, both interviewer IDs, and a reason. History retains the prior time, URL, and assignments.
- Only the assigned Admin interviewer can record `PASS` or `FAIL`, starting at the scheduled time. Review permission must still be active. Notes are required and the database records the reviewer and time. Results are final for that attempt.
- A scheduler can use the same schedule endpoint after `FAIL`. The attempt number increases, current result fields clear, and the previous result remains in history. `PASS` records the interview outcome only. Skill approval and provider verification are separate workflows.

## Admin API

The base path is `/api/admin/providers/:providerId/interview`. All paths require a valid Admin session and `admin:access`. Writes require the configured Admin `Origin`, `X-CSRF-Token`, and `Content-Type: application/json`. IDs use UUID format.

| Method | Relative path | Additional permission | Success (200) |
| --- | --- | --- | --- |
| GET | `/` | `providers:interviews:read` | `{eligible, interview}` |
| GET | `/eligible-interviewers` | `providers:interviews:schedule` | `{admins, providers}`, arrays of `{id, fullName}` |
| POST | `/schedule` | `providers:interviews:schedule` | `{interview}`, including on retry |
| PATCH | `/reschedule` | `providers:interviews:schedule` | `{interview}` |
| PATCH | `/result` | `providers:interviews:review` | `{interview}` |
| GET | `/history?page=1` | `providers:interviews:audit:read` | `{history, pagination}` |

The `eligible` flag reflects the document prerequisites. Interview state and interviewer availability also determine whether scheduling can proceed. A candidate with no interview row returns `{"eligible":true,"interview":null}` if those prerequisites are met. Existing `PENDING` rows are returned as-is until scheduled.

Example schedule request

```json
{
  "scheduledAt": "2099-04-10T10:00:00.000Z",
  "meetingUrl": "https://meet.google.com/abc-defg-hij",
  "adminInterviewerId": "5ac5003a-85f5-44fe-b29e-42806d554f98",
  "providerInterviewerId": "50bc6769-3998-42dd-8c4a-18a940f18c50"
}
```

Send UTC ISO timestamps ending in `Z`, with seconds and optional three-digit milliseconds. Use valid calendar dates and hours from `00` through `23`. Supported HTTPS links are Google Meet meeting codes and Zoom `/j/<9–11 digits>` or `/my/<name>` links on zoom.us or one of its subdomains. Query parameters such as Zoom's `pwd` are accepted. The URL limit is 2,048 characters. For rescheduling, send the same fields plus a trimmed, nonempty `reason` of up to 1,000 characters and the current `revision`.

Example result request

```json
{"status":"PASS","notes":"Demonstrated safe diagnostic procedures.","revision":2}
```

Both PATCH endpoints require the positive integer `revision` that was returned with the interview when the form was opened. Every successful write advances an existing row's revision, including retries and results. A new row starts at 1. The database compares the submitted revision under lock and includes it in the write condition. A mismatch returns HTTP 409 with `INTERVIEW_STALE_REVISION` and produces no audit entry. A missing or invalid revision returns HTTP 400. Schedule and retry use the existing appointment payload.

Notes are trimmed and limited to 4,000 characters. A result response has the following shape.

```json
{
  "interview": {
    "id": "b3a5b106-1fe0-41bb-8639-d7d398b1b211",
    "providerId": "3bd7c4b6-6f3e-4ebb-9051-e65a92745048",
    "status": "PASS",
    "scheduledAt": "2099-04-10T10:00:00+00:00",
    "meetingUrl": "https://meet.google.com/abc-defg-hij",
    "adminInterviewerId": "5ac5003a-85f5-44fe-b29e-42806d554f98",
    "providerInterviewerId": "50bc6769-3998-42dd-8c4a-18a940f18c50",
    "attempt": 1,
    "revision": 3,
    "notes": "Demonstrated safe diagnostic procedures.",
    "reviewedBy": "5ac5003a-85f5-44fe-b29e-42806d554f98",
    "reviewedAt": "2099-04-10T10:40:00+00:00",
    "createdAt": "2099-04-09T09:00:00+00:00",
    "updatedAt": "2099-04-10T10:40:00+00:00"
  }
}
```

Example empty history page

```json
{"history":[],"pagination":{"page":1,"pageSize":20,"hasNext":false}}
```

History accepts pages 1 through 1000 and sorts by descending creation time and ID. Page 1000 always returns `pagination.hasNext: false`. Each entry includes `id`, `action`, `reason`, `adminStaffId`, `adminEmail`, `previous`, `current`, and `createdAt`. New snapshots use the interview response shape. Snapshots written before the hardening migration retain their original fields and may omit `revision`. The first schedule has a null previous snapshot if the row did not exist. Actions are `SCHEDULED`, `RESCHEDULED`, `RETRIED`, and `RESULT_RECORDED`. The first three retain appointment and assignment changes in their snapshots.

Example conflict

```json
{"error":{"code":"INTERVIEW_NOT_STARTED","message":"The interview has not started."}}
```

Other relevant responses are 400 for invalid fields, IDs, pages, or past appointment times, 401 for a missing Admin session, 403 for permissions, reviewer mismatch, Origin or CSRF, 404 for a missing provider, 409 for eligibility or state conflicts, and 503 if the interview database interface is unavailable.

## Frontend integration

Use `credentials: "include"` and get the CSRF token and permission list from `GET /api/admin/auth/session`. Use the lookup for both interviewer pickers and submit their IDs. Offer **Schedule** for a missing or pending interview, **Retry** for `FAIL`, and **Reschedule** for `SCHEDULED`. Enable the result form for the assigned Admin reviewer once the interview starts. Refresh details and history after writes or conflicts. On a stale revision, show the refreshed appointment for review before allowing another submission. When resubmitting an appointment from an Admin read, convert its timestamp to UTC with `Date#toISOString()`.

The candidate uses the existing `GET /api/technician/me/verification-status`. Its `verification.interview` remains null or contains `status`, `scheduledAt`, and `meetingUrl`. The existing document and upload state fields are available in the same response. Staff assignments, notes, and audit history are available only through the permissioned Admin API.

## Database and deployment

1. Apply `20261125000000_provider_interview_management` and `20261126000000_harden_provider_interviews` through the normal release migration process from Backend using the migration owner and `prisma migrate deploy --config prisma7.config.ts`. Deploy a Prisma client generated from the updated schema using `prisma generate --config prisma7.config.ts`. Coordinate the release with Admin API clients so in-flight forms are refreshed and both PATCH requests include the revision.
2. Keep the existing Admin auth, provider read, and document review grants. Run `psql -X -v ON_ERROR_STOP=1 -f prisma/admin-provider-interview-grants.sql` against the target database as the reviewed migration owner. Supply the owner connection via the deployment environment.
3. Use the existing restricted `fixly_admin_auth_runtime` login for the Admin connection. Assign the four staff permissions according to role using the established Admin access process. Verify that the selected Admin interviewers have review permission and that verified providers with approved matching skills exist.

The migration adds assignments and an attempt counter to `ProviderInterview` and creates `ProviderInterviewAudit`. The Admin runtime can invoke a narrowly scoped `SECURITY DEFINER` function. The function uses a fixed search path, schema-qualified objects and active staff permission checks. Interviewer and history projections use security-barrier views with no direct runtime access. Dates, eligibility, state and the assigned reviewer are checked at the database boundary. Writes acquire the same candidate profile lock as document review and upload persistence. Scheduling takes a shared lock on the peer's provider account, then locks candidate and peer profiles in ID order so reciprocal schedules cannot deadlock on those rows. Shared locks on the verified peer profile and one matching skill pair keep them eligible until commit. The selected Admin staff account and review permission are also locked through scheduling. The result transaction rechecks the assigned Admin's live review permission. Each mutation and its audit entry commit together. An audit trigger rejects updates, deletes and truncation.

Both interviewer IDs are nullable foreign keys. The Admin assignment references `AdminStaff.userId` and the peer assignment references `ProviderProfile.userId`. Each uses `ON DELETE RESTRICT`, including on completed interviews with a current assignment. Disable staff or revoke eligibility when a current interview still references the account. An eligible scheduler can change assignments on a scheduled interview through rescheduling. Audit actor IDs and snapshots are historical values and survive interviewer deletion once live references are gone. The audit's candidate foreign key also restricts deletion of profiles with interview history.

Existing interviews retain their status and data and receive revision 1. The foreign keys validate existing non-null assignments at deployment. If an earlier deployment has orphaned IDs, the migration fails transactionally. Review and reconcile those live references before retrying deployment. Historical snapshots remain available as recorded. Scheduled rows predating the feature need rescheduling with both assignments before review. Legacy results have no synthesized history, and a retry after legacy `FAIL` captures that result in its previous snapshot. Links are entered manually and are checked for format only. An interview can be reviewed once its start time arrives. There is no integration to determine attendance or meeting completion.

## Tests

Run `node --test src/admin/test/providerInterviews.test.js` for the embedded PostgreSQL checks. Set `FIXLY_INTERVIEW_TEST_DATABASE_URL` to a disposable migrated database named `fixly_interview_test` or `fixly_interview_test_<suffix>` for the real PostgreSQL run. That fixture requires local test authentication for the owner and restricted runtime login, and persists test data. It checks parallel schedules and results over separate database connections, reciprocal scheduling, and competing verification and skill updates in both lock acquisition orders. It also calls the existing candidate API with a provider token.

### Previously reported hardening results

The hardening run passed Prisma validation and generation. All 25 migrations deployed to a fresh disposable PostgreSQL database. Migration status reported up to date and the schema diff reported no differences. The configured development database had not applied the original Feature 3 migration at the initial status check. The release uses a separate hardening migration and preserves the original migration file.

The focused interview suite passed on PGlite (1 test) and real PostgreSQL (2 tests, including the concurrency subtest). Coverage includes legacy rows and existing audit snapshots on upgrade, interviewer foreign keys, review permission revocation, stale writes after rescheduling and retry, maximum pagination, audit deletion, restricted runtime grants, and the candidate verification response. The Admin regression suite passed all 15 tests, including the real PostgreSQL document review test.

The full backend suite ran all `*.test.js` files with disposable PostgreSQL fixtures. It reported 307 passed, 6 failed, and 0 skipped. The six failures were marketplace profile PATCH tests returning 404 and reproduced in the standalone profile suite. The separate manual email smoke script sends an external email and was excluded.

### Independent verification

Prisma schema validation passed. The interview suite reported 1 passed and 0 failed. The Admin regression suite reported 14 passed, 0 failed, and 1 skipped (the disposable PostgreSQL document-review test). The marketplace profile suite reported 25 passed and 6 failed.

Baseline commit `20f5724` reproduced the same six failing profile tests, with database authentication errors because the temporary worktree had no `.env`. The investigation identified a missing `prisma.$transaction` mock and a mock helper that incorrectly required `select`. Temporarily correcting both mocks in the baseline worktree yielded 31 passed and 0 failed. The diagnostic mocks provide no evidence about real transaction atomicity or rollback. The temporary changes were restored and the worktree was removed. These findings strongly indicate that the marketplace test failures predate Feature 3.


## Feature 4 integration

[Feature 4](Feature-04-Provider-Skill-and-Final-Approval.md) shares appointment validation and the document gate with original interviews. Both interviewer lookups and assignment checks exclude removed skills. Skill assessments also recheck interviewer eligibility at result submission, require assessment revision on retries, and cancel on candidate skill removal or rejection. The original provider interview remains the final approval prerequisite and retains its own record and lifecycle.

Feature 6 excludes sanctioned peers and flags affected scheduled interviews and skill assessments for rescheduling. Restoration and generic updates leave an affected appointment flagged. Use the authorized reschedule endpoint to establish new appointment evidence. The result endpoint checks current peer eligibility and protects recorded outcomes. [Provider Account Moderation](Feature-06-Provider-Account-Moderation.md)
