# Feature 06 — Provider Account Moderation

Admin moderation applies to existing provider User records. Every provider starts in `ACTIVE` at revision 0, including legacy providers and new verified registrations. Email and professional verification, interview results, documents and skills retain their own lifecycle. Pending registrations remain outside the moderation API. Registered identifiers and historical activity are retained.

## Admin API

The state, history and command paths are relative to `/api/admin/providers/:providerId/moderation`. Use a UUID provider ID, an Admin session cookie and `admin:access` for every operation. POST requests also require the exact configured Admin Origin, the session's `X-CSRF-Token` and `Content-Type: application/json`.

| Method and path | Additional permission | Transition |
| --- | --- | --- |
| GET `/` | `providers:moderation:read` | Current state and revision |
| GET `/history?page=1` | `providers:moderation:read` | Audit in descending revision order |
| POST `/restrict` | `providers:restrict` | Active to restricted |
| POST `/unrestrict` | `providers:restrict` | Restricted to active |
| POST `/suspend` | `providers:suspend` | Active or restricted to suspended |
| POST `/unsuspend` | `providers:suspend` | Suspended to its previous active or restricted state |
| POST `/deactivate` | `providers:deactivate` | Active, restricted or suspended to deactivated |
| POST `/reinstate` | `providers:deactivate` | Deactivated to the pre-deactivation state |

Each successful change increases the revision by one. A provider restricted, then suspended, then deactivated returns to suspended on reinstatement. Unsuspension returns that provider to restricted. Each restoration is manual and requires a reason.

```json
{
  "expectedRevision": 0,
  "commandId": "907b75b3-796e-4ce0-809c-85e0e8c0ebf0",
  "reason": "Policy review completed"
}
```

A successful POST returns HTTP 200 with `{"state":"RESTRICTED","revision":1,"eventId":"907b75b3-796e-4ce0-809c-85e0e8c0ebf0"}`. GET state returns `state` and `revision`. The history response contains `page`, `pageSize`, `total` and `items`. Each item includes the command ID, actor ID, provider ID, action, private reason, optional private override reason, previous and resulting states, revision, timestamp and any affected booking IDs and request IDs. Pages accept integers 1–1000 and default to 1.

Use a new UUID for each new operator decision and retain the complete command for retries. Identical retries by the same actor return the original result, even if a subsequent decision changed the account again. Confirm current state with GET after ambiguous failures or historical replay. Reasons are trimmed and limited to 3–1000 characters. Control characters, unknown fields, and write query parameters are rejected.

Use the standard `{error:{code,message}}` response. HTTP 400 uses INVALID_INPUT for malformed commands, INVALID_ID for invalid IDs and INVALID_PAGE for invalid pagination, 401 requires a current session, 403 covers permission, Origin and CSRF failures, and 404 means no matching provider or an unmounted moderation route. HTTP 409 codes include `STALE_REVISION`, `ILLEGAL_TRANSITION`, `COMMAND_CONFLICT` and `ACTIVE_BOOKINGS`. Reload current state on stale revision. Mounted moderation endpoints return HTTP 503 with `MODERATION_UNAVAILABLE` for unexpected database failures. A failed POST response can leave the commit outcome uncertain. Retry with the original command ID and body.

## Marketplace behavior

- Restricted providers can sign in, maintain their profile and qualifications, view prior bids, and handle existing bookings, including journey and location. Discovery, new bidding, customer selection and new pre-bid conversations are unavailable. Existing pre-bid conversations remain readable under participant privacy rules, with sending disabled.
- Suspended and deactivated providers lose authenticated marketplace access. Hard sanctions increment the token version and location epoch atomically. Connected sockets consult current authorization for packets and before recipient delivery. Both participants must establish fresh location consent after a hard sanction, and a restored provider needs a fresh login. Password recovery can change credentials while the moderation state persists.
- Pending bids retain their status. The customer offers endpoint may add `availability: "UNAVAILABLE"` to a sanctioned provider's pending offer. Render a neutral message and disable selection for that offer. The selection endpoint rechecks current professional and skill eligibility as well as moderation, including under relaxed verification. Valid committed confirmation replay still returns the existing booking.
- Scheduled general interviews and skill assessments with a sanctioned peer report `reschedulingRequired: true` in Admin details. Restoration leaves this indicator in place until rescheduling. Lookup excludes all sanctioned peers. Result submission rechecks peer eligibility and rejects results for an appointment that requires rescheduling. Completed results remain recorded.

## Emergency follow-up

Normal suspension and deactivation return `ACTIVE_BOOKINGS` for confirmed work, travel and arrival within an active booking, in-progress work, or an unresolved dispute. A disputed booking with one or more disputes that are all resolved is outside the active set. A disputed booking with no dispute rows remains an active commitment. Pending bids and coherent completed jobs do not block a normal hard sanction. `INCONSISTENT_BOOKING` means a commitment needs manual investigation. The command preserves the underlying records.

An emergency suspension or deactivation requires the action permission, `providers:moderation:override`, an active commitment and explicit database activation. The migration leaves the owner-controlled `ProviderEmergencyActivation` table empty, which disables new emergency commands by default. Send `emergencyOverride: true` and a separate `overrideReason`. Use the same reason validation and retry rules as the primary reason. A reason without the flag, a reason with a false flag, and a true flag without a reason are invalid. A new command without active commitments returns `OVERRIDE_REQUIRES_BOOKINGS`. A disabled emergency command returns `OVERRIDE_DISABLED`. `ACTIVE_BOOKINGS`, `INCONSISTENT_BOOKING`, `OVERRIDE_REQUIRES_BOOKINGS` and `OVERRIDE_DISABLED` all return HTTP 409. A committed replay returns the original result and its `caseId`.

```js
await fetch(`/api/admin/providers/${providerId}/moderation/suspend`, {
  method: "POST",
  credentials: "include",
  headers: { "Content-Type": "application/json", "X-CSRF-Token": csrfToken },
  body: JSON.stringify({
    expectedRevision, commandId, reason,
    emergencyOverride: true, overrideReason,
  }),
});
```

Find recorded cases with `GET /api/admin/providers/moderation/emergency-follow-ups?page=1`. Supply optional `providerId` and `bookingId` UUID filters. The endpoint requires a current Admin session, `admin:access` and `providers:moderation:read`. Each item includes its case ID, provider, sanction, time, affected booking and request IDs, and delivery status by audience. Delivery states are pending, sending, retrying, suppressed or delivered. Case discovery is independent of delivery. Delivered means the email API acknowledged the send or its idempotency key. The case still requires operational follow-up. Staff without read permission receive the command result and case reference.

Customer recipients are selected from coherent commitments recorded at the sanction. The worker checks current staff verification, role, enablement and moderation read permission when claiming staff notices. Recipients receive generic operational notices without reasons. The feature records follow-up and leaves assignment, closure, booking changes, payments, refunds and dispute resolution to approved operational processes.

## Deployment and recovery

1. Keep command execution unavailable during migrations and mixed-version rollout. Apply `20261130000000_provider_account_moderation`, `20261201000000_provider_moderation_corrections`, `20261201000100_admin_session_boundary` and `20261202000000_provider_commitment_isolation` in migration order. Generate Prisma Client from the resulting schema. If an environment already applied Feature 6, preserve its migration checksums.
2. Provision separate logins for Admin authentication, Admin feature execution, notice delivery and marketplace. Set `ADMIN_DATABASE_URL`, `ADMIN_MODERATION_DATABASE_URL` and, on workers, `ADMIN_MODERATION_NOTICE_DATABASE_URL`. Match the optional URLs to the auth URL's PostgreSQL scheme, host, port and database path, with their own scoped logins and no URL options. Startup validates connectivity and privileges for each optional pool independently. Missing or unusable moderation configuration leaves its routes unmounted (HTTP 404), while an unavailable notice pool prevents the worker from starting. Healthy base Admin auth, interviews and skill assessments remain available when either optional runtime fails. Reinitialize after correcting configuration or restoring grants. Configure `log_statement=none` and `log_parameter_max_length=0`. The Admin pool sets error-parameter logging to zero. Exclude session cookies, bind values, reasons and upstream email responses from telemetry.
3. Apply `prisma/admin-auth-grants.sql` as the reviewed owner, then use `psql -X -v ON_ERROR_STOP=1 -v marketplace_role=<role> -f prisma/admin-provider-moderation-grants.sql` for intentional Feature 6 capability changes. Run `prisma/admin-provider-moderation-verify.sql` with the same arguments and owner connection to verify effective privileges in a read-only transaction. That check fails when required privileges are withdrawn. Run both features' checks for an isolated combined release using its separately reviewed patch.
4. Verify the deployed build and enforcement against every HTTP, Socket.IO and alternate marketplace writer before exposing any moderation command or granting staff action permissions. Keep routing and execution permissions gated until all old instances are drained. The SQL grants cannot certify the fleet inventory or its binaries. Keep emergency activation disabled while operational ownership and resolution procedures await approval.
5. In recovery, preserve provider state, session revocation, audit, case and delivery data. Withdraw command access if required and keep enforcement deployed. Use a forward repair or an enforcement-capable rollback build. Older binaries that ignore moderation cannot serve traffic while sanctions exist. Restore all related data together and verify privileges and enforcement on the restored database before routing traffic.

The feature SQL login receives no access to the Admin session table or session lifecycle routines. It receives opaque session evidence from Express, and protected routines bind the evidence to an enabled, eligible staff account and verify permissions. The authentication service and its login are trusted to issue sessions. The shared process, owner, database administrators and telemetry operators with access to secrets are trusted. Evidence already presented to a feature routine remains reusable until invalidated, and the routine checks current role, permissions and expiry. Use the shared Admin authentication deployment instructions when migrating existing sessions.

Marketplace writes serialize on database identities. Admin transactions explicitly begin at Read Committed, set synchronous commit and require a COMMIT acknowledgment before returning a command result. State, revocation, audit, case and outbox writes commit together. Booking progression, bid submission and acceptance, and request cancellation explicitly request Read Committed. The moderation SQL entry point and protected Job, Bid, RepairRequest and Dispute trigger paths reject other isolation levels with SQLSTATE `0A000`. Alternate writers must use Read Committed and preserve the protected links.

Dispute inserts, updates and deletes serialize against moderation. A move locks and validates both the original and destination jobs. A provider outside ACTIVE cannot gain an unresolved dispute through insertion, reopening or relocation. Moving or deleting the last resolved dispute from that provider's disputed job is also blocked, since losing the final row would make the job an active commitment. Deferred link constraints check the affected booking links at commit. Deployment keeps existing dispute privileges. For a delayed or uncertain response, reuse the exact command ID and payload. The discovery controller rechecks authorization ahead of publication. Socket recipients and the routing response are rechecked against current database state before sending. A check authorizes publication at that point. Network traffic already authorized or in transit can still arrive, and idle sockets are checked on their next activity or delivery. Cross-process database visibility is separate from distributed Socket.IO delivery.

The worker uses database time for leases, retry scheduling and acknowledgments. Failed sends emit a structured diagnostic with a delivery ID and attempt count. Retry status is stored for operational review. The outbound request uses a bounded timeout. The delivery's ID stays stable across attempts. A retry may use an account's current email address. A provider acceptance followed by a crash, timeout or expired database claim can still result in duplicate email, and Brevo documents a 30-minute deduplication window for its transactional email idempotency key. A stable key can also affect delivery after an address change. [Brevo email idempotency](https://developers.brevo.com/docs/heterogenous-versions-batch-emails)

Audit, follow-up and notification rows are retained without automatic deletion. Formal production retention remains an operational decision.

## Verification

Use migrated disposable PostgreSQL databases for SQL integration tests. Set `FIXLY_MODERATION_TEST_DATABASE_URL` to an isolated database named `fixly_moderation_test` or `fixly_moderation_test_<suffix>`. Supply a distinct marketplace login through `FIXLY_MODERATION_MARKETPLACE_TEST_DATABASE_URL`. Provision the three scoped Admin-related logins and set safe logging for the disposable database. `src/admin/test/providerModerationDatabase.test.js` covers the mounted moderation API, isolation and dispute guards, acceptance races, restoration, token and socket checks, and delivery retry with an injected sender. `src/admin/test/optionalStartupDatabase.test.js` exercises the production initializer with independent optional runtime failures and checks session, interview and skill-assessment availability. Existing Admin and marketplace suites cover ordinary customer moderation, verification, messaging, booking, and location behavior.
