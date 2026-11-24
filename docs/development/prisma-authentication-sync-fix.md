# Prisma authentication synchronization

## Cause and resolution

Both customer and provider login returned HTTP 500 and logged `Authentication operation failed { code: undefined }`. The shared login query selects `User.customerSuspended`. The previous generated Prisma Client rejected the field with `PrismaClientValidationError` before password verification. The checked-in schema defined the field, but the local development database also lacked the column.

The three existing migrations were applied and Prisma Client 7.10.0 was regenerated in `Backend/src/generated/prisma`. The backend imports that directory through `Backend/src/config/prisma.js`. The real login lookup now accepts `customerSuspended`, and a diagnostic identifier absent from the database returned HTTP 401 from both login controllers.

## Backup and migration checks

The user confirmed the loopback PostgreSQL target was the intended local development database. Before deployment, Prisma found 22 migrations and identified three pending migrations. Completed migration checksums matched the repository. There were no unresolved failed records or history-only migrations. Both existing bid uniqueness indexes were valid. Two directories share a timestamp prefix, but the full names are distinct and the bid migration was already applied.

A PostgreSQL 14 custom-format backup was created at `/tmp/fixly-prisma-sync.e6PhVNv3/development.dump` with file mode `0600` in a directory with mode `0700`. It was restored successfully into a disposable database on a separate, password-protected PostgreSQL cluster bound to loopback. The backup is outside the repository, and its location is temporary.

The migrations ran in this order on both the disposable restore and development database.

| Migration | Verified effect |
| --- | --- |
| `20261120000200_admin_authentication` | Created the admin authentication structures, including the MFA objects removed in the next migration. |
| `20261121000000_remove_admin_mfa` | Removed the approved `AdminRecoveryCode`, `AdminChallenge`, and `AdminMfa` tables and `AdminStaff.enrollmentDigest` and `AdminStaff.enrollmentExpiresAt` columns. These objects were absent on the development target before deployment. |
| `20261121000100_customer_moderation` | Added moderation structures and guards. Both `User.customerSuspended` and `User.customerRestricted` are non-null booleans with default `false`. |

Row counts and fingerprints of existing row fields matched across 28 application tables before backup, after restore, after disposable migration, and after development deployment. This covered customer and provider accounts, profiles, repair requests, bids, jobs, provider documents, conversations, and messages. The two moderation columns were verified separately. The bid uniqueness index definitions matched, the indexes were valid, and there were no unvalidated constraints in the public schema. Admin authentication and moderation tables were present after deployment. Prisma reported the schema up to date on both databases.

## Commands executed

Prisma commands ran from `Backend` with the installed CLI and explicit configuration. Status ran before and after deployment. Deployment ran on the disposable restore first.

```sh
./node_modules/.bin/prisma migrate status --config prisma7.config.ts
./node_modules/.bin/prisma migrate deploy --config prisma7.config.ts
./node_modules/.bin/prisma generate --config prisma7.config.ts
```

Backup and restore used `pg_dump --format=custom --no-password`, `pg_restore --list`, and `pg_restore --exit-on-error --single-transaction --no-password`. A separate cluster and test clones were started with `initdb`, `pg_ctl`, and `createdb`. Connection credentials were supplied to the processes without including them in command output. No Git commands were run.

## Regression results

- The development diagnostic used the real Prisma lookup and both login controllers. The original validation exception did not recur.
- The real HTTP flow passed seven login cases on a disposable database. It covered provider email and phone login, customer login, incorrect password and role, an unverified provider, and a suspended customer. Successful requests also verified the signed JWT, HTTP-only cookie, session restoration, and the first protected provider request.
- The backend `providerAuth.test.js` suite passed all 64 cases with zero failures or skips.
- Backend bidding regressions passed 101 cases with zero failures or skips, including the disposable PostgreSQL bid, acceptance, and cancellation suites. Coverage included Available Jobs, Job Details eligibility, strict and relaxed verification, bid submission, My Bids, Compare Offers, acceptance, and confirmed job creation.
- Frontend provider job feed, customer requests, repair request integration, and dashboard integration suites passed 137 cases with zero failures or skips.

## Manual browser verification

Restart the backend from `Backend` with `npm run dev` to load the regenerated client. In the development frontend, sign in with your existing verified provider account using email or phone. Confirm the browser reaches the provider dashboard, then open Available Jobs and a Job Details page. The login POST and the first protected request should return HTTP 200. If retrying with browser Network tools, keep request bodies, cookies, and credentials private.

The browser smoke test with an existing account remains pending. The disposable PostgreSQL cluster was stopped after testing. The development bidding setting remains `PROVIDER_BID_VERIFICATION_REQUIRED=false`. Authentication and bidding business logic and existing migration files were preserved.
