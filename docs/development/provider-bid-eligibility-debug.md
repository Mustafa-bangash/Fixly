# Provider Bid Eligibility 403 Debugging

## Findings

**A. Configuration issue confirmed on the local backend.** The Fixly Node process listening on port 5000 runs from `Backend/` with `src/app.js`. Its launch environment does not define `PROVIDER_BID_VERIFICATION_REQUIRED`, and inspection found no custom dotenv path or Node preload options. The saved `Backend/.env` does not define the flag either. A fresh `dotenv/config` probe started from `Backend/` reported `relaxedModeActive: false`.

These checks establish that the inspected local startup configuration selects strict mode. The failing client's base URL, effective authenticated account, and target request were unavailable. The exact database predicate responsible for the reported 403 is therefore undetermined (G). Identity mismatch, a missing profile, and missing or ineligible skills remain possible. The source investigation did not establish an implementation bug (F).

## Configuration loading

`Backend/src/config/prisma.js` imports `dotenv/config` when loaded by the backend. By default, dotenv reads `.env` relative to the process working directory and preserves values already supplied to the process. A different working directory, explicit dotenv path or override, service manager, container, or inherited shell setting can change the effective value.

`submitProviderBid` reads `process.env.PROVIDER_BID_VERIFICATION_REQUIRED === "false"` for each submission. Only the exact effective string `false` activates relaxed mode. Dotenv loads the file at process initialization. Reading `process.env` per submission does not reread the file. Save the file, restart the backend serving the client's base URL, and check for any conflicting process-level setting. When using more than one instance, check each relevant instance.

## Eligibility decision flow

1. `providerRequestRoutes.js` runs `requireAuth` and requires the PROVIDER role. In `authMiddleware.js`, a nonempty Bearer token takes precedence over the session cookie. Middleware verifies the signed token, looks up the account, checks the current account verification, role and token version, then sets `req.user.id`. An unverified account normally fails here with 401. A customer fails the role check with a different 403.
2. `providerRequestController.js` passes that account ID and the URL request UUID to `submitProviderBid`. The service validates input and locks the request row. A missing request returns 404.
3. The eligibility query requires the current `User` row to have role `PROVIDER` and `isVerified = true`. It joins `ProviderProfile.userId = User.id` and `ProviderSkill.providerId = ProviderProfile.userId`, with the skill's category ID equal to the request's category ID. Missing profile, missing or unrelated skill, or a concurrent account verification or role change can leave the query with no matching row.
4. Strict mode also requires `ProviderProfile.isVerified = true` and skill status `APPROVED`. Relaxed mode accepts `PENDING` or `APPROVED` and still requires the profile row. `REJECTED` fails in both modes. Zero matching rows produce the exact eligibility 403.
5. Lifecycle and duplicate checks follow eligibility and return separate 409 messages. Deadline, cancellation, booking, service area, document status, and interview status are outside this specific eligibility query.

## Read-only local diagnostic

1. Confirm the failed POST's base URL in Postman. Using exactly the same cookie and Authorization header, call `GET /api/auth/me` on that base URL. Privately note `user.id` and use the UUID from the failed POST path. Keep the raw API response and credentials out of shared output. If the Bearer header selects a different account than intended, correct the client identity before proceeding.
2. From `Backend/`, use the same launch environment and database configuration as the backend. Paste the block below into Bash. It prompts for opaque IDs and prints only the requested eligibility fields. The first query in the transaction makes it read-only. This is a fresh process snapshot. Compare it with the actual backend launch configuration and restart status when diagnosing a stale worker.

```bash
read -r -p 'Session user ID: ' FIXLY_DIAG_PROVIDER_ID
read -r -p 'Request UUID: ' FIXLY_DIAG_REQUEST_ID
FIXLY_DIAG_PROVIDER_ID="$FIXLY_DIAG_PROVIDER_ID" FIXLY_DIAG_REQUEST_ID="$FIXLY_DIAG_REQUEST_ID" \
  node --import tsx --input-type=module <<'JS'
import { prisma } from './src/config/prisma.js';

try {
  const providerId = process.env.FIXLY_DIAG_PROVIDER_ID;
  const requestId = process.env.FIXLY_DIAG_REQUEST_ID;
  if (!providerId || !requestId) throw new Error();
  const result = await prisma.$transaction(async tx => {
    await tx.$executeRaw`SET TRANSACTION READ ONLY`;
    const [row] = await tx.$queryRaw`
      SELECT COALESCE(account.role = 'PROVIDER', false) AS "accountIsProvider",
        COALESCE(account."isVerified", false) AS "accountIsVerified",
        profile."userId" IS NOT NULL AS "profileExists",
        skill.id IS NOT NULL AS "matchingSkillExists",
        skill."verificationStatus"::text AS "matchingSkillStatus",
        COALESCE(skill."categoryId" = request."categoryId", false) AS "categoryMatches"
      FROM "RepairRequest" AS request
      LEFT JOIN "User" AS account ON account.id = ${providerId}
      LEFT JOIN "ProviderProfile" AS profile ON profile."userId" = account.id
      LEFT JOIN "ProviderSkill" AS skill ON skill."providerId" = profile."userId"
        AND skill."categoryId" = request."categoryId"
      WHERE request.id = ${requestId}
    `;
    if (!row) throw new Error();
    return row;
  });
  console.log(JSON.stringify({
    relaxedModeActive: process.env.PROVIDER_BID_VERIFICATION_REQUIRED === 'false',
    ...result,
  }, null, 2));
} catch {
  console.error('Diagnostic unavailable. Check the request UUID and the authorized backend database configuration.');
  process.exitCode = 1;
} finally {
  await prisma.$disconnect();
}
JS
unset FIXLY_DIAG_PROVIDER_ID FIXLY_DIAG_REQUEST_ID
```

A false `matchingSkillExists` means no skill joined for the exact required category. A matching skill with `REJECTED` explains the rejection even with relaxed mode active. This minimal output intentionally omits marketplace profile verification. If the backend is strict and the matching skill is APPROVED, inspect only the profile verification flag privately from the same session's `GET /api/profile/me` response.

## Recommended next action

If Postman targets the inspected local backend, save `PROVIDER_BID_VERIFICATION_REQUIRED=false` in `Backend/.env` and restart the process serving port 5000. Confirm the base URL and run the read-only diagnostic before retrying a bid. If relaxed mode is active and the diagnostic still shows an ineligible record, report only the failing field. If every field passes and the same 403 persists, verify that the POST reaches the same backend instance and uses the same identity.

This investigation did not query the configured database because the affected IDs were unavailable. Application code, environment settings, and database records were left untouched.
