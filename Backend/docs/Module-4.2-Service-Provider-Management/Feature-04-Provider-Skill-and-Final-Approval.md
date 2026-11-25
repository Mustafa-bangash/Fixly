# Module 4.2 Feature 4 — Individual Skill Approval and Final Provider Approval

## Business rules

- An Admin can approve or reject an active `PENDING` skill. Approval requires approved CNIC front, CNIC back, and police verification documents, unblocked uploads, and a `PASS` on the original provider interview. Rejection requires a reason.
- Only an Admin with reopen permission can move an active `REJECTED` skill back to `PENDING`. Reopening requires a reason and clears current review metadata. The rejected decision and reason remain in audit history. Any existing assessment result is invalidated and its revision advances.
- A profile skill selection replaces the active set. Deselecting a skill retains its row. Reselecting restores the same ID, skill decision, skill review metadata and rejection reason. Removed skills are excluded from active lists, request discovery, bidding and interviewer eligibility. Existing bids, conversations and confirmed bookings retain their history and workflow.
- Final approval is manual and one-time. The provider account email must be verified, all three required documents approved, uploads unblocked and the original interview passed. Every active skill must be reviewed and at least one active skill must be approved. An active rejected skill counts as reviewed. Final approval writes professional verification to `ProviderProfile`, with the Admin identity and UTC timestamp.
- A newly created skill on a professionally verified profile starts pending and needs a passed skill assessment. The interview belongs to the skill and records appointment, assigned interviewers, attempts and result. A pass leaves skill approval pending until an Admin approves the skill. Reviewing an additional skill leaves professional verification and other skill decisions intact.
- Removing the last approved skill retains professional verification. Category eligibility still requires an active matching skill under the configured bidding rules.
- Reopening an original rejected skill after final approval requires a fresh skill-specific assessment. Reopening before final approval continues to use the original interview prerequisites.
- Reactivating any pending skill after final approval requires its own fresh assessment, even if the original submission predated final approval. The provider lock serializes this change with final approval.
- Removing or rejecting a skill cancels any scheduled assessment in the same transaction. The assessment revision advances and its update timestamp records the cancellation. The appointment remains in history. A fresh assessment never overwrites the original provider interview.

## Admin API

Base path `/api/admin/providers/:providerId`. All routes require a valid Admin session and `admin:access`. Writes require the configured Admin Origin and `X-CSRF-Token`. IDs are UUIDs. JSON body fields are strict. `S` below means `/skills/:skillId`.

| Method and path | Permission | Body or query | Success |
| --- | --- | --- | --- |
| GET base path | `providers:read` | | Existing details with active skill ID, category, status, review timestamp, revision, rejection reason and assessment requirement |
| PATCH S/approve | `providers:skills:review` | `revision` | `{ skill }` |
| PATCH S/reject | `providers:skills:review` | `revision`, `reason` | `{ skill }` |
| PATCH S/reopen | `providers:skills:reopen` | `revision`, `reason` | `{ skill }` |
| GET /approval/eligibility | `providers:approval:read` | | Eligibility flags |
| POST /approval | `providers:approval:approve` | Empty or `{}` | `{ isVerified, approvedBy, approvedAt }` |
| GET /approval/history | `providers:approval:audit:read` | Optional `page`, 1–1000, default 1 | `{ history, pagination }` |
| GET S/assessment | `providers:skill-assessments:read` | | `{ eligible, skillRevision, assessment }`, nullable assessment |
| GET S/assessment/eligible-interviewers | `providers:skill-assessments:schedule` | | `{ admins, providers }` with ID and name |
| POST S/assessment/schedule | `providers:skill-assessments:schedule` | Appointment fields, `skillRevision`, and assessment `revision` when a record exists | `{ assessment }` |
| PATCH S/assessment/reschedule | `providers:skill-assessments:schedule` | Appointment fields, assessment `revision`, `reason` | `{ assessment }` |
| PATCH S/assessment/result | `providers:skill-assessments:review` | Assessment `revision`, `status`, `notes` | `{ assessment }` |

Skill rejection example
```json
{"revision":1,"reason":"Please provide evidence of experience with this skill."}
```

Skill response example
```json
{"skill":{"id":"c11ed093-c0a9-4cd7-b24f-c1ed840123ab","categoryId":"30f995e8-8a2b-456a-8682-7a27141baea0","verificationStatus":"REJECTED","reviewRevision":2,"assessmentRequired":false,"reviewedBy":"91bff14b-0aa3-4915-953a-e2e6c91f785c","reviewedAt":"2026-11-25T10:05:00+00:00","rejectionReason":"Please provide evidence of experience with this skill."}}
```

Eligibility response example
```json
{"eligible":false,"isVerified":false,"emailVerified":true,"documentsApproved":true,"uploadsUnblocked":true,"interviewPassed":true,"allSelectedSkillsReviewed":false,"hasApprovedSelectedSkill":true}
```

Final approval response example
```json
{"isVerified":true,"approvedBy":"91bff14b-0aa3-4915-953a-e2e6c91f785c","approvedAt":"2026-11-25T10:05:00+00:00"}
```

Assessment schedule example
```json
{"skillRevision":1,"scheduledAt":"2027-01-15T10:30:00.000Z","meetingUrl":"https://meet.google.com/abc-defg-hij","adminInterviewerId":"91bff14b-0aa3-4915-953a-e2e6c91f785c","providerInterviewerId":"ab83e54d-f036-4d04-b50b-e2ea3a1d6912"}
```

Assessment result example
```json
{"revision":2,"status":"PASS","notes":"Demonstrated the required practical skills."}
```

Assessment scheduling uses Feature 3 UTC appointment and Google Meet or Zoom URL formats, plus the same document gate. The appointment must be in the future. The assigned Admin must be enabled, verified and hold assessment review permission. The peer must be another professionally verified provider with an active approved matching skill. Only the assigned Admin can record a result after the appointment starts. The database checks current staff and peer eligibility under locks. On `INTERVIEWER_INELIGIBLE` during result submission, reload eligible interviewers and reschedule with eligible assignments.

Original interviews and skill assessments accept UTC timestamps in `YYYY-MM-DDTHH:mm:ssZ` or `YYYY-MM-DDTHH:mm:ss.sssZ` form at both the HTTP and SQL entry points. Hours run from `00` through `23`. Invalid calendar dates, leap seconds and numeric offsets return `INVALID_INPUT`.

First scheduling uses the current skill revision. Scheduling a new attempt for an existing `FAIL`, `CANCELLED` or `PENDING` assessment also requires the current assessment revision. The server compares both revisions under the provider lock. A missing required revision returns `INVALID_INPUT` (400). An outdated assessment revision returns `INTERVIEW_STALE_REVISION` (409). A new attempt increments the attempt counter. Rescheduling a `SCHEDULED` assessment preserves the attempt and requires a reason. Reasons allow 1 to 1000 characters and notes allow 1 to 4000, after trimming.

The assessment states are `PENDING` (prior result invalidated), `SCHEDULED`, `PASS`, `FAIL`, and `CANCELLED`. An assessment is null before the first appointment. A reopen or verified pending reactivation invalidates any previous result. An existing `CANCELLED` assessment stays cancelled until a new attempt is scheduled. Current skill assessment responses from the provider and Admin APIs return `meetingUrl: null` outside `SCHEDULED`. For inactive assessment states, the stored appointment and review timestamps describe the previous attempt. Admins can read cancelled assessments for removed skills by their known ID. Provider skill lists include active skills only.

Audit pages contain 20 events in descending timestamp and ID order, with `pagination.page`, `pageSize` and `hasNext`. Each event carries `id`, optional `skillId`, `action`, `reason`, `adminStaffId`, `adminEmail`, `previous`, `current`, and `createdAt`. Events include `SKILL_APPROVED`, `SKILL_REJECTED`, `SKILL_REOPENED`, `PROVIDER_APPROVED`, and `ASSESSMENT_SCHEDULED`, `ASSESSMENT_RESCHEDULED`, `ASSESSMENT_RETRIED` and `ASSESSMENT_RESULT_RECORDED`.

The Admin approval history route requires `providers:approval:audit:read`. Its immutable `previous` and `current` snapshots can contain historical meeting URLs, including links retained after a result or cancellation. Treat those URLs as privileged audit data. Use the current assessment response to render meeting controls.

Errors use `{ "error": { "code": "...", "message": "..." } }`. Missing authentication returns 401. Insufficient permissions or a failed write security check returns 403. Missing providers and cross-provider skills return 404. Removed skills return 404 for mutations and interviewer lookup. Invalid input returns 400. Stale revisions, unmet prerequisites, invalid state transitions and duplicate approval return 409. Examples include `SKILL_STALE_REVISION`, `SKILL_ASSESSMENT_REQUIRED`, `INTERVIEW_STALE_REVISION`, `PROVIDER_APPROVAL_INELIGIBLE` and `PROVIDER_ALREADY_APPROVED`. Refresh the relevant detail on stale revision and rerun eligibility after an approval conflict.

## Provider API and frontend integration

`GET /api/technician/me/verification-status` keeps the existing `verification.documents`, `verification.verificationState` and original `verification.interview`. It adds `professionalVerification` and `skills` for the authenticated provider. Assessment output contains status, appointment, meeting URL, attempt and review timestamp. Staff identities and assessment notes are confined to Admin access.

```json
{
  "professionalVerification":{"isVerified":true,"approvedAt":"2026-11-25T10:05:00.000Z"},
  "skills":[{
    "id":"c11ed093-c0a9-4cd7-b24f-c1ed840123ab",
    "categoryId":"30f995e8-8a2b-456a-8682-7a27141baea0",
    "categoryName":"Electrical",
    "verificationStatus":"PENDING",
    "reviewedAt":null,
    "rejectionReason":null,
    "assessmentRequired":true,
    "assessment":{"status":"SCHEDULED","scheduledAt":"2027-01-15T10:30:00.000Z","meetingUrl":"https://meet.google.com/abc-defg-hij","attempt":1,"reviewedAt":null}
  }]
}
```

For provider profile editing, continue sending the complete set of category names in `PATCH /api/profile/me`, including `[]` to remove all skills. In Admin, refresh the provider details after review and use the returned review revision for the next action. Load assessment details for the assessment revision separately and send it with each retry. Render meeting controls only for `SCHEDULED`. After an eligibility conflict, reload interviewer choices and offer rescheduling. Show final approval only when the caller has permission and eligibility says it can proceed. Keep the original and skill assessments as separate UI flows. Legacy verified profiles may have a null `approvedAt`.

## Deployment and database security

1. Verify the target database and check the migration ledger. Take a backup and record the previous release and grants. If an earlier version of this Feature 4 migration is already applied in a persistent environment, stop and prepare a forward migration for that environment.
2. Drain and stop all old profile skill writers before migration, including backend replicas and jobs. Block profile skill writes until replacement instances are ready. Old selection code hard-deletes skill rows that Feature 4 must preserve.
3. Apply the full Prisma migration history with `npx prisma migrate deploy --config prisma7.config.ts` as the trusted migration owner that owns the existing provider interview function. Feature 4 is migration `20261127000000_provider_skill_approval`. Generate the Prisma client for the new release with `npx prisma generate --config prisma7.config.ts`.
4. Reapply `prisma/admin-provider-read-grants.sql` to update active-skill details. Retain the existing Admin auth, document and interview grants. Apply `prisma/admin-provider-approval-grants.sql` as the trusted migration owner with `psql -X -v ON_ERROR_STOP=1`. Treat any privilege check failure as a deployment failure. Correct the owner, role or ACL configuration and rerun the script before enabling the new traffic.
5. Verify the existing provider API database role can read the assessment columns used by verification status (`id`, `skillId`, `status`, `scheduledAt`, `meetingUrl`, `attempt` and `reviewedAt`). Skill selection writes its own selection fields and the migration-owned trigger performs assessment transitions. Assign granular staff permissions from the API table. Check both runtime roles, persisted Admin sessions, Origin, CSRF and the feature endpoints before restoring traffic. Verify no old skill writer can come back through autoscaling or rollback.

The two `SECURITY DEFINER` entry points use `pg_catalog, pg_temp`, UTC and schema-qualified relations. They check current staff permissions. The migration rejects unexpected explicit default execution grants. The transactional grant script verifies both functions against the executing migration owner and Feature 4 table owners, checks function settings and ACL grantors, and permits execution only for the owner and `fixly_admin_auth_runtime`, with no runtime grant option. It rejects runtime memberships, elevated attributes, database ownership, schema creation rights and direct access to protected data. The original interview and skill assessment share an invoker function for document eligibility.

The grant script also fails if the Admin runtime can insert, update, delete or truncate `AdminStaff`, or create triggers on it. The checks include table and column grants, inherited privileges and grants to `PUBLIC`. Admin authentication retains its existing staff read access. Use the existing trusted staff management process for changes to staff records.

Verification writes serialize on the candidate profile. Staff and peer account eligibility locks precede profile locks where needed. Operations involving two profiles acquire them by ID. Assessment mutations compare revisions and check current assignment eligibility while holding the relevant locks. The migration-owned skill trigger uses a fixed search path and executes with owner privileges so the provider role needs only read access to assessment data. The trigger cancels a scheduled assessment in the same transaction as removal or rejection. The original appointment and result snapshots remain in immutable audit history.

For rollback after rollout, block affected writes and disable Feature 4 traffic first. Preserve the migrated schema, audit data and soft-deleted rows. Redeploy a compatible release with the soft-removal writer, or keep profile skill writes blocked while preparing a forward repair. Restore backend and grants together if taking a full database backup rollback, and reconcile all writes made after the backup before reopening traffic. Never resume the pre-Feature 4 hard-delete writer against retained skill rows.

## Testing and limitations

The real PostgreSQL suites `src/admin/test/providerApprovalDatabase.test.js` and `src/admin/test/providerApprovalRuntimeDatabase.test.js` require `FIXLY_APPROVAL_TEST_DATABASE_URL` for a disposable database named `fixly_approval_test` or `fixly_approval_test_<suffix>`. Apply migrations first and use an owner connection that can create and assume the fixture runtime roles. The provider smoke test grants only the access needed for its endpoints and checks that the effective runtime cannot set assessment results, approve skills, or access approval audit rows. The original interview and document suites use separate disposable database URLs and expect passwordless fixture role logins. Run the Admin suites serially when they share one isolated test cluster, since the document suite temporarily changes the Admin fixture role's memberships. Use configured disposable fixture URLs for the booking, acceptance, bid and cancellation suites.

Verification used Node 26.13.1 and isolated PostgreSQL 19 fixtures. All 26 migrations deployed and Prisma validation, client generation, schema drift and whitespace checks passed. A default execution grant to an unexpected role also caused the Feature 4 migration to roll back completely in a disposable fixture.

| Command | Passed | Failed | Skipped |
| --- | ---: | ---: | ---: |
| `node --test --test-concurrency=1 src/admin/test/providerApprovalDatabase.test.js src/admin/test/providerApprovalRuntimeDatabase.test.js` | 17 | 0 | 0 |
| `node --test --test-concurrency=1 "src/admin/test/*.test.js"` | 33 | 0 | 0 |
| `node --test "test/**/*.test.js"` | 291 | 6 | 0 |

The Admin results include the real PostgreSQL original interview concurrency and document upload race tests. The Feature 4 suites cover persisted sessions and permission changes, database ownership and grants, each final prerequisite, both orders of the profile/final approval race, result versus removal and reopening, interviewer eligibility changes, audit rollback, revisions, cancellation, interview parity and booking continuity. Production bid submission and acceptance each race skill deselection in both transaction orders, in strict mode with a verified provider and approved skill and in relaxed mode with a professionally unverified provider and pending skill. The tests assert persisted bid and booking outcomes and confirm booking access after deselection. The six marketplace failures are the pre-existing profile PATCH cases in `test/profile.test.js`.

Earlier hard-deleted skills and historic review reasons without stored data cannot be reconstructed. Existing skill statuses and verified profiles keep their stored values. The migration has no historical record of which legacy pending skills were first submitted after verification. This workflow does not introduce professional revocation, interviewer notifications, or a skill assessment appeal policy. Feature 4 also checks interviewer eligibility when recording a skill assessment result.
