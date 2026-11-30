# Provider job feed and category-based discovery

## Overview and implementation status

Providers will browse existing customer repair requests and review their general
locations before deciding whether to bid in a future feature. There is no separate
job store for discovery. Subfeature 1 (backend feed retrieval) is approved and
merged into local main. Subfeature 2 (backend details/authorization) is implemented
on 2026-11-17 (Asia/Karachi), pending review. Frontend work remains planned.

## Approved business rules

- Match the authenticated provider's saved `ProviderSkill.categoryId` values to
  `RepairRequest.categoryId`. Include PENDING and APPROVED skills; exclude REJECTED.
- No eligible skills means an empty feed, never a fallback to all categories.
- Professional profile verification, documents and interview approval do not gate
  discovery. Existing authenticated-account/email verification rules still apply.
- Only OPEN requests without a related assigned Job are eligible.
- A deadline must be strictly later than the retrieval cutoff, or null for legacy
  OPEN requests. A deadline equal to the cutoff is excluded. Reads change no status.
- No city, service area, radius, distance or coordinate filter is applied.
- Return the existing general `serviceArea`, including null when absent. Never
  invent location information. Do not select exact address, coordinates, customer
  contacts or customer relations.
- Bidding, assignment and notifications are excluded.

## Existing architecture and data flow

Express routes call controllers, which pass authenticated identity and validated
query inputs to a service. Prisma connects to PostgreSQL. Existing `requireAuth`
validates the cookie or Bearer JWT against the current User and tokenVersion;
`requireRole("PROVIDER")` rejects other roles.

Customer posts a request -> existing RepairRequest table stores it -> provider
opens feed -> backend authenticates provider -> reads eligible saved category IDs
-> database filters requests by category and availability -> paginated JSON with
general location. A future frontend will render these results. No geographical
filtering step exists.

`ProviderProfile.userId` references User. `ProviderSkill.providerId` references that
profile and `categoryId` references ServiceCategory. RepairRequest has one category
referencing the same ServiceCategory. Onboarding can submit stable IDs or legacy exact names. See the [service catalog contract](Module-4.3-Service-and-Category-Management/Feature-01-Service-Category-and-Subcategory-Management.md). Feed matching uses only
those IDs. `Job` represents assigned work and is not the feed source.

Existing indexes include RepairRequest `[status, categoryId]` and
`[status, biddingDeadline]`, plus the unique ProviderSkill provider/category pair.
No schema, migration or index change was made. Real query performance has not been
benchmarked; index changes require measured need and approval.

## Files created or modified

| Repository-relative path | Purpose | Change and reason |
| --- | --- | --- |
| `Backend/src/app.js` | Express application wiring | Mount provider router at `/api/provider` |
| `Backend/src/routes/providerRequestRoutes.js` | Provider discovery routes | Authenticated PROVIDER-only feed and details GET routes |
| `Backend/src/controllers/providerRequestController.js` | HTTP boundary | Pass session identity/query to service; map safe errors |
| `Backend/src/services/providerRequestService.js` | Retrieval and eligibility | Shared category/availability rules; paginated feed and safe details/media |
| `Backend/test/providerRequestRead.test.js` | Automated HTTP/service coverage | Mock Prisma and exercise real router, auth, controller and service |
| `Backend/docs/provider-job-feed.md` | Feature documentation | Record approved rules, implementation, evidence and remaining work |
| `Backend/developer-notes/README.txt` | Existing documentation index | Link this feature's current implementation record |

## Backend implementation

### Functions

- `listProviderRepairRequestsController`: obtains `req.user.id` and `req.query`,
  returns the service result, maps AppError to its HTTP status, and returns a generic
  500 for unexpected errors. Logs only an allowlisted Prisma error code.
- `listProviderRepairRequests`: validates parameters and owns one RepeatableRead
  transaction covering eligible skills, request count and page retrieval.
- `positiveInteger`: applies existing strict positive-decimal pagination rules.
- `providerRequestSelect`: explicit allowlist of discovery response fields.

### Database query

Inside one repeatable-read snapshot, read ProviderSkill with:

```js
where: {
  providerId: userId, // from authenticated middleware
  verificationStatus: { in: ["PENDING", "APPROVED"] }
}
select: { categoryId: true }
```

If no categories are found, return an empty page without querying RepairRequest.
A missing provider profile also cannot supply skills and therefore has no feed.
Otherwise, capture one server Date and use the same predicate for count and page:

```js
{
  categoryId: { in: savedCategoryIds },
  status: "OPEN",
  job: { is: null },
  OR: [
    { biddingDeadline: null },
    { biddingDeadline: { gt: cutoff } }
  ]
}
```

Sort by `createdAt DESC, id DESC`, with Prisma `skip` and `take`. Filtering occurs
before pagination in the database; the application never fetches the whole request
collection to filter it. There are no profile-approval or location lookups, no media
or customer relation loads, no status writes, and no external service calls.
Separate page requests can shift as requests or skills change; each response is
internally consistent. The cutoff describes retrieval, not a guarantee that the
request stays available after the response arrives.

### API contract

`GET /api/provider/requests?page=1&limit=20`

Only `page` and `limit` are allowed. Defaults are 1 and 20; maximums are 1000000 and
100. Values must be single positive decimal integer strings without whitespace,
leading zeroes, exponents or fractions. Unknown and repeated parameters are 400.
This includes attempted category/provider/status/location overrides.

Success (200) is `{requests, pagination: {page, limit, total, totalPages}}`.
Each request contains exactly:

- `id`, `categoryId`, `description`
- `isComplexJob`, `isEmergency`, `emergencyType`, `status`
- `serviceArea`, `createdAt`, `submittedAt`
- `biddingDurationMinutes`, `biddingDeadline`
- `category: {id, name, description}`

Dates serialize as ISO strings. Nullable fields remain null. There is no title
field in the source model. No media, bid counts or customer information is returned
in this subfeature. Empty results preserve page/limit with total/totalPages zero.
An out-of-range page is empty but retains real totals and requested page.

Example empty response:

```json
{
  "requests": [],
  "pagination": {"page": 1, "limit": 20, "total": 0, "totalPages": 0}
}
```

Error responses use `{message}`. Invalid parameters: 400. Missing/invalid/expired,
stale or unverified-account session: 401. Wrong role: 403. Deleted authenticated
account: existing middleware returns 404. Unexpected failures: 500 with generic
message `Something went wrong. Please try again.` Authentication infrastructure
failures retain the existing middleware's generic error contract.

## Security and privacy

No caller-supplied identity or category controls eligibility. Both cookie and
Bearer sessions use the same server-derived identity. The projection excludes
`customerId`, customer relations, `detailedAddress`, latitude/longitude, raw Job,
skill verification documents and internal fields. This follows the existing privacy
page's rule that exact address/contact is disclosed only to a hired provider.
Descriptions remain customer-entered content and can contain information the
customer typed; structured-field omission is not content redaction.

## Subfeature 1 development history

Date: 2026-11-17. Goal: secure backend feed retrieval using existing requests.

1. Verified branch `feature/provider-job-feed`, clean working tree and base commit
   `73866fd` (`feature/provider-changes-saved`). Re-read relevant notes, schema,
   request routes/services, auth middleware and test conventions. No repository
   AGENTS.md found; supplied session instructions apply.
2. Added dedicated provider router/controller/service, preserving customer APIs.
3. Implemented approved skill-status, availability and general-location rules.
4. Added isolated tests and ran targeted plus full backend checks.
5. Recorded results and limitations here; linked the existing developer-note index.

Problems and solutions:

- An initial test-file command used a redundant Backend prefix from the Backend
  working directory. It created no file; the path was corrected.
- Sandboxed HTTP tests could not bind localhost (`listen EPERM`). Requested approval
  and reran outside the sandbox. Test setup now rejects server errors explicitly.
- First permitted feature run: 12 passed, one assertion failed because its expected
  category key array was unsorted. Corrected the assertion; subsequent runs pass.
- Full regression run found six failures in existing profile tests. Those tests
  import profileRoutes, not the new feed router or app.js. Their mocks replace
  top-level Prisma user methods but omit `$transaction`, while the unchanged
  profile service now uses transaction-client methods. Consequently these tests
  are not fully isolated from configured PostgreSQL and return 404 instead of the
  expected 200/409. No unrelated tests/service changes were made. The broad command
  was selected from existing testing notes, whose isolation claim is stale for
  these profile cases. No further profile runs were attempted.

Completion: Subfeature 1 implemented, targeted tests passing, and user-approved.
Commit reference: `e9fbc740df26a04678bd2c681f5d44af8e1e1b9d`.
Push remains blocked; see Git history below. No merge performed.

## Testing and actual results

Commands run from Backend unless stated otherwise:

| Command | Actual result |
| --- | --- |
| `node --import tsx --test --test-reporter=spec test/providerRequestRead.test.js` (sandbox) | Failed to bind localhost; no successful test cases |
| `node --import tsx test/providerRequestRead.test.js` (sandbox diagnostic) | Confirmed EPERM; 13 cancelled |
| Same feature test command after permission | Initially 12 passed, 1 assertion-order failure; corrected |
| `node --import tsx --test --test-reporter=spec test/*.test.js` after permission | 194 cases: 188 passed, 6 profile failures, 0 skipped/cancelled; all 13 new cases passed |
| `node --import tsx --test --test-reporter=spec test/providerRequestRead.test.js test/repairRequestRead.test.js test/repairRequest.test.js` | 32 passed, 0 failed/skipped/cancelled |
| Root: `node --check` for app, new route/controller/service and test file | All five syntax checks passed |
| Root: `git diff --check` | Passed |

The 13 new cases cover pending/approved single and multiple categories, foreign
provider skills, rejected skills, no categories, different cities/areas and missing
location, all excluded statuses, assigned jobs, future/past/null/equal deadlines,
read-only behavior, strict response keys/privacy, pagination/order/empty/out-of-range,
invalid/repeated/override parameters, missing/wrong-role/expired/stale/unverified/
deleted identity, cookie auth, missing service identity, and safe skill/count/page
failure handling. Predicate assertions ensure the mocks cannot hide a missing
category/status/job/deadline restriction.

The new and targeted request suites mock all Prisma operations they use and make
no database, mail or cloud requests. The full suite's profile transaction-mocking
gap above means that claim cannot be made for the broad run. No intentional live
integration test, schema migration, seed or production operation was performed.
Live PostgreSQL query execution/performance, transaction concurrency and browser
integration are not verified by these mocks. Frontend tests/build were not run
because this subfeature changes no frontend files.

## Frontend and remaining subfeatures (Subfeature 1 snapshot)

No frontend/API client or details endpoint was implemented. Existing provider
pages still use their current prototype data.

1. Subfeature 2: provider details endpoint with the same category/availability and
   privacy rules, plus direct-ID authorization tests.
2. Subfeature 3: real paginated provider feed and loading/empty/error/session states.
3. Subfeature 4: real discovery details/media, navigation and integration checks.

Bidding/submission/acceptance, assignment, job progress, bid management,
notifications, professional review administration and geographical restrictions
are outside this feature. Media presentation remains for the later approved stages.

## Git history

Actual branch: `feature/provider-job-feed`. Starting HEAD: `73866fd`.
Working tree was clean before implementation. User approved commit and push.
Subfeature 1 commit: `e9fbc740df26a04678bd2c681f5d44af8e1e1b9d`.
Exact commit message: `feature/provider-job-feed`.
The commit includes only the seven files listed in the file table above.

Push status: not pushed. `git push -u origin feature/provider-job-feed` failed
with `Could not resolve host: github.com` inside the sandbox. The permission
request to retry the same push outside the sandbox was rejected by the user.
No successful remote update or remote hash verification is claimed.

The Git-history update was committed separately as
`371794693f1e41083134299216079065a3109f52` with message
`docs: record provider job feed commit and blocked push`.
Both existing commits are valid local commits and must not be recreated.
No merge into main or Subfeature 2 work was performed.

### Updated Git workflow (supersedes the earlier push plan)

- Continue all subfeatures on local `feature/provider-job-feed`.
- After each subfeature is approved, create a local commit with the agreed naming
  style. Do not push this feature branch or merge individual subfeatures into main.
- Wait for approval before starting Subfeature 2.
- After the entire feature is completed, tested, documented and approved, verify
  the working tree is clean. Fetch remote references when network access is
  available and compare local main with origin/main. Stop and request approval if
  main has diverged or contains unexpected changes.
- Merge the feature into local main only after explicit approval, then run
  appropriate tests and verify the local merge.
- Push local main to origin/main only after explicit approval.
- Never force-push, reset or discard existing work.

Current status: implementation commit `e9fbc740` and documentation commit
`37179469` remain local. No further feature-branch push will be attempted. This
workflow update remains an uncommitted documentation change pending approval.

## Profile regression investigation before Subfeature 1 commit

Investigated 2026-11-17 at the user's request. Conclusion: the six profile failures
are pre-existing test-mock incompatibilities, unrelated to the provider feed.
No profile service, repository test, feed implementation or Git reference changed
in this investigation. Only this documentation was updated in the repository.

### Exact failures

All failures are `AssertionError [ERR_ASSERTION]: Expected values to be strictly
equal`. The earlier full-suite run used configured persistence and returned 404.
The controlled comparison disabled database access and returned 500 instead:

| Test in `Backend/test/profile.test.js` | Line | Expected | Earlier full-suite actual | Controlled main and feature actual |
| --- | --- | --- | --- | --- |
| name/phone partial updates trim and preserve other fields | 66 | 200 | 404 | 500 |
| duplicate phone is 409 | 68 | 409 | 404 | 500 |
| customer address, coordinates, clearing and partial updates | 69 | 200 | 404 | 500 |
| provider bio/radius and clearing | 71 | 200 | 404 | 500 |
| customer coordinate boundaries and zero are accepted without clearing the address | 263 | 200 | 404 | 500 |
| mixed invalid updates do not persist valid shared fields | 273 | 409 | 404 | 500 |

Thus the original assertion messages were `404 !== 200` (four tests) and
`404 !== 409` (two tests). Controlled comparison messages were `500 !== 200` and
`500 !== 409`, respectively. Both versions fail at the same six assertions.
The controlled response body was the controller's generic failure contract,
`{message: "Unable to update profile"}`; logs show Prisma `P1001` because the
transaction attempts to connect to the deliberately unavailable database target.
The earlier 404 is consistent with the service's P2025-to-404 mapping; the previous
run did not retain raw per-transaction diagnostics proving its underlying DB code.

### Isolated unchanged-main comparison

`git rev-parse HEAD main origin/main` returned
`73866fdf6b9550957413b2dbf870cdaffc153b2b` for all three. This refers to local main
and cached origin/main; no fetch or claim of fresh remote verification was made.
The active branch remained `feature/provider-job-feed` throughout.

Commands and setup:

1. `git status --short`, `git branch --show-current`, and
   `git rev-parse HEAD main origin/main` established branch and preserved changes.
2. `git diff main -- Backend/src/services/profileService.js Backend/test/profile.test.js Backend/src/routes/profileRoutes.js Backend/src/controllers/profileController.js`
   returned no differences.
3. A temporary Python script extracted the bytes from `git archive main Backend`
   into `/tmp/fixly-profile-main-6ceof5yv`. Only installed node_modules and ignored
   generated Prisma client files were symlinked from the existing installation.
   No working-tree checkout, worktree registration, stash or branch switch occurred.
4. SHA-256 comparison confirmed identical main/current bytes for profile service,
   test, routes, controller and authMiddleware. Main snapshot contains no feed code.
5. Ran the command below from the temporary main Backend and current feature
   Backend, using the same installed dependencies and runtime:

```sh
DATABASE_URL=postgresql://isolated:isolated@127.0.0.1:1/isolated \
  node --import tsx --test --test-reporter=spec test/profile.test.js
```

The URL is a synthetic disabled target, not a credential or configured database.
This prevents unmocked transactions from touching the actual database. The initial
sandbox runs could not bind the HTTP server; permitted reruns used ephemeral
localhost ports. `/tmp/fixly-profile-investigate.py` ran each subprocess and saved
its output without printing configured secrets.

| Comparison run | Exit | Actual result | Local evidence log |
| --- | --- | --- | --- |
| Unchanged main, unchanged test | 1 | 31 tests: 25 passed, same 6 failed | `/tmp/fixly-profile-main-original.log` |
| Current feature, unchanged test | 1 | 31 tests: 25 passed, same 6 failed | `/tmp/fixly-profile-feature-original.log` |

### Root cause and controlled mock experiment

The existing test setup at lines 40-53 replaces top-level
`prisma.user.findUnique` and `prisma.user.update`. It does not replace
`prisma.$transaction`. The profile service now calls `tx.user.update` followed by
`tx.user.findUnique` inside an interactive transaction (lines 312-365). Real
transaction clients do not use those top-level mock methods. Consequently fixture
users with IDs CUSTOMER/PROVIDER are not the records seen by the transaction.

A second mock gap exists: the test's `pick(u, select)` at line 26 requires `select`,
but the service's intermediate `tx.user.update` correctly omits it. Prisma permits
this and returns the record by default; the test stub throws
`TypeError: Cannot convert undefined or null to object` instead.

To test causality without editing any tracked source, a temporary preload module
`/tmp/fixly-profile-transaction-mock.mjs` supplied transaction user delegates that
forward to the test's existing top-level mocks. The first experiment only forwarded
the transaction: 27 passed, 4 failed with the select TypeError. The final runtime
adapter also supplied `{id: true}` to the old update stub when select was omitted;
the service ignores this intermediate update result and separately selects the
final profile. No production service logic was replaced. The temporary harness
supports only the methods needed by these existing tests, not full transactions.

Final command, run from the unchanged temporary main Backend:

```sh
DATABASE_URL=postgresql://isolated:isolated@127.0.0.1:1/isolated \
FIXLY_PROFILE_PRISMA_MODULE=file:///tmp/fixly-profile-main-6ceof5yv/Backend/src/config/prisma.js \
node --import tsx --import /tmp/fixly-profile-transaction-mock.mjs \
  --test --test-reporter=spec test/profile.test.js
```

Actual result: exit 0; **31 passed, 0 failed/skipped/cancelled**. The adapter recorded
12 transaction callbacks and 12 no-select updates. Evidence:
`/tmp/fixly-profile-main-runtime-mock-v2.log`. The earlier partial experiment is in
`/tmp/fixly-profile-main-runtime-mock.log`. These are temporary local diagnostics,
not committed tests or a repository fix.

History inspection (`git log -5 --oneline -- Backend/src/services/profileService.js Backend/test/profile.test.js`
and `git show f2d04a4 -- Backend/src/services/profileService.js`) shows the transaction
was introduced in `f2d04a4` (`feature/persist provider profile data`); the profile test
was last changed in `15dd7bf` (`feature/profile management`). Both precede the
provider feed and are already in main.

### Conclusion and limits

The exact same six cases fail without any provider feed code, and updating only
the runtime mock boundary makes every existing profile case pass. This establishes
that these failures do not demonstrate a Provider Job Feed regression. The profile
suite needs a separately approved test-maintenance change for transactions and
optional select behavior. The repository remains unfixed intentionally, as asked.

These experiments do not prove every live profile workflow or PostgreSQL
transaction behavior is correct; transaction atomicity and real database integration
were not tested. The configured database was not contacted during this
investigation. No commit, push, merge, profile-service edit, unrelated-test edit,
feed implementation change or Subfeature 2 work was performed.

## Subfeature 2 — Backend Job Details and Authorization

### Objective and development status

Implemented on 2026-11-17 (Asia/Karachi), pending review. Authenticated providers
can read permitted details and available media for an eligible RepairRequest.
No assigned Job is used as the discovery source. Frontend integration is pending.
This section is the current status; earlier Subfeature 1 sections retain their
historical scope and results.

Before implementation the user switched to `feature/provider-job-feed`; read-only
Git checks confirmed that branch and a clean working tree at `8dead123`. That
commit and the two earlier approved commits had been fast-forwarded into local
main in the preceding approved step. No Git writes were performed for Subfeature 2.
The current instruction is that the user handles all Git operations manually.

Reviewed the complete feature document, existing architecture/security/request/media
notes, Prisma models, customer detail projection, media upload stages and provider
feed tests. No applicable repository AGENTS.md was found; supplied instructions
remain applicable.

### Files changed

| Repository-relative path | Purpose | Changes and reason |
| --- | --- | --- |
| `Backend/src/services/providerRequestService.js` | Discovery data access and authorization | Extract shared category lookup and eligibility predicate; add safe details with media in one snapshot |
| `Backend/src/controllers/providerRequestController.js` | HTTP/error boundary | Add details controller and share existing sanitized error mapping with feed |
| `Backend/src/routes/providerRequestRoutes.js` | Protected routes | Add PROVIDER-only GET `/requests/:requestId` |
| `Backend/test/providerRequestRead.test.js` | Feed/details regressions | Extend Prisma mocks for scoped detail/media projections; retain 13 feed cases and add 9 details cases |
| `Backend/docs/provider-job-feed.md` | Feature record | Add Subfeature 2 architecture, API, privacy/media rules, test results and remaining work |

No new files, dependencies, schema changes, indexes, frontend changes or unrelated
profile service/test changes were introduced.

### Important functions and data flow

- `eligibleCategoryIds(tx, userId)` reads only saved category IDs from the current
  provider's PENDING/APPROVED skills. It is used by both feed and details.
- `providerRequestEligibility(categoryIds, cutoff)` builds the common database
  predicate: matching category, OPEN status, no Job, and future or null deadline.
- `getProviderRepairRequest` validates identity, UUID and query; runs category
  lookup and scoped request/media retrieval in one RepeatableRead transaction;
  returns `{request}` or the generic not-found error.
- `providerRequestSelect` remains the explicit safe allowlist shared with the feed.
  Details extend it with an explicit nested media projection.
- `getProviderRepairRequestController` passes only session identity, route ID and
  query to the service. Both controllers use `handleError`, preserving the feed's
  previous error bodies and sanitized logging.

The existing customer UUID convention is hexadecimal 8-4-4-4-12 structure,
case-insensitive. Validation occurs before any category/request read. All query
parameters are rejected for details; no client identity, category, status, location
or media selector can alter authorization.

Within the transaction, no eligible categories immediately gives 404 without a
request read. Otherwise `findFirst` includes both the requested ID and the shared
eligibility predicate. There is no unrestricted request lookup followed by an
application-side authorization check. The shared predicate leaves feed pagination,
ordering and response fields unchanged. No GET writes statuses or creates Jobs.

Feed/details apply identical rules at their own retrieval time; a deadline passing,
assignment or category change between separate calls can legitimately make a
previously listed request unavailable. Snapshot consistency does not promise
permanent access or lock a request for future bidding.

### API and responses

`GET /api/provider/requests/:requestId`

Requires the existing cookie or Bearer authentication and PROVIDER role. Professional
profile, document and interview approval are not required. Success: HTTP 200,
`{request: {...}}`. Fields are the feed fields documented above, plus `media`:

```text
request: {
  id, categoryId, description, isComplexJob, isEmergency, emergencyType,
  status, serviceArea, createdAt, submittedAt,
  biddingDurationMinutes, biddingDeadline,
  category: {id, name, description},
  media: [{id, mediaType, fileUrl, stage, createdAt}]
}
```

This is a field map, not a literal JSON example. Dates serialize as ISO strings;
nullable values stay null and no media is `[]`. No location is synthesized.

| Condition | Status and response |
| --- | --- |
| Malformed request UUID | 400 `{message: "Invalid repair request ID"}` |
| Any query parameters | 400 `{message: "Unsupported request query parameter"}` |
| Missing, category-ineligible, rejected-only/no categories, assigned or otherwise unavailable request | 404 `{message: "Repair request not found"}` |
| Missing/invalid/expired/stale session or unverified account | Existing middleware 401 |
| Authenticated non-provider | Existing middleware 403 |
| Deleted authenticated account | Existing middleware 404 `User not found` |
| Unexpected skill/request read failure | 500 `{message: "Something went wrong. Please try again."}` |

The required generic 404 hides whether a restricted request exists. Authentication
errors retain the existing middleware contract rather than exposing request data.

### Location, privacy and media

Only stored `serviceArea` is selected; null is preserved. No geographical filter,
profile-city lookup, distance query or maps service is present. Exact address,
latitude/longitude, customer identity/contact/profile, skills/documents, raw Job
and storage administration data are not selected.

Media is loaded only through the authorized RepairRequest's nested relation,
ordered by `createdAt ASC, id ASC`. It must have `cleanupStatus: NOT_REQUIRED`.
PENDING/FAILED cleanup records are excluded; deleted rows cannot be returned.
The model has no separate deleted/failed-upload flag to invent or query.

Existing customer detail reads select available media across BEFORE and AFTER
stages. Provider details follow that convention and retain the actual stage; normal
customer request upload persists BEFORE media. Only `id`, `mediaType`, `fileUrl`,
`stage` and `createdAt` are returned. No raw `publicId`, request ownership, cleanup
attempts/errors, credential or signed verification-document URL is exposed.

Repair media uses existing public Cloudinary `fileUrl` values, so no signing,
download proxy or new access service is needed. Retrieval does not contact
Cloudinary or verify remote asset existence. This database authorization does not
revoke a public media URL already known to someone. Descriptions and photos/videos
are customer content and can themselves contain sensitive details; structured
field privacy is not automatic content redaction.

### Development and testing record

1. Extracted feed category/availability logic without changing its semantics.
2. Added UUID-scoped details route/controller/service with explicit safe projection.
3. Reused existing available-media filtering, stages and deterministic ordering.
4. Expanded the existing isolated HTTP tests using real middleware/controllers and
   mocked persistence, including predicate/projection assertions.
5. Updated this document; no user-managed Git operation was executed.

Initial test invocations: one used a test-relative path from the repository root
and failed with file-not-found; corrected the working directory. The sandboxed
provider suite then failed before cases could run because localhost server binding
is restricted. Requested permission and ran the actual isolated HTTP suites with
localhost access. These were environment/command issues, not application failures.

Commands run from Backend:

| Command | Actual result |
| --- | --- |
| `node --import tsx --test --test-reporter=spec test/providerRequestRead.test.js` (sandbox) | File-level failure before HTTP cases; rerun with localhost permission |
| `node --import tsx --test --test-reporter=spec test/providerRequestRead.test.js test/repairRequestRead.test.js test/repairRequest.test.js test/customerOffers.test.js test/completedHistory.test.js` | Exit 0: 98 passed, 0 failed/skipped/cancelled |
| `node --import tsx --test --test-reporter=spec test/providerAuth.test.js test/passwordRecovery.test.js test/seedCategories.test.js` | Exit 0: 74 passed, 0 failed/skipped/cancelled |
| Root: `node --check` on modified service, controller, router and test file | All four passed |
| Root: `git diff --check` | Passed |

Total: **172 passed, zero failed in the permitted runs**, across all backend
`.test.js` suites except the existing profile suite. Provider suite contains 22
passing cases: 13 feed regressions and 9 new details cases. The nine new cases cover
pending/approved/multiple skills and cookie auth; manual-ID/rejected/no-skill/foreign
provider access; every unavailable status and assignment; future/past/null/equal
cutoffs; missing IDs; cross-city/null location; invalid UUID/query overrides;
auth/role/session boundaries; safe fields and associated photo/video visibility,
stages, ordering and cleanup exclusions; and sanitized DB errors/missing identity.
Fixture comparisons confirm no request/media mutation.

The known profile suite was intentionally not rerun: six cases already fail on
unchanged main because of the documented transaction/select mock gaps. It was not
modified or counted as a new passing/failing run. `emailTest.js` is a live-email
utility and was not executed. No database, mail or Cloudinary call, seed, migration
or dependency installation was performed by these isolated regression runs.

### Known limitations and future integration

No native PostgreSQL integration, concurrency/performance test or actual cloud URL
availability check was performed. Mocked tests validate predicates, response
allowlists and HTTP authorization but cannot prove database query plans or public
media delivery. No frontend tests/build are needed for this backend-only change.

Subfeature 3 must use the real feed with pagination and loading/empty/error/session
states. Subfeature 4 must use this details endpoint with RepairRequest UUIDs,
handle 400/401/403/404 safely, display null location honestly and render supported
media/stages without inventing customer identity, exact location or bidding actions.
No frontend, bidding, acceptance, assignment, notifications or professional review
was implemented here. No Subfeature 3 work started.

Git status for this subfeature: five modified files, all unstaged/uncommitted on
`feature/provider-job-feed`; no branch switch, stage, commit, merge or push by the
agent. Suggested commit message for user review: `feature/provider-job-feed`.

## Subfeature 3 — Frontend Job Feed Integration

### Objective and implementation

Implemented on 2026-11-18 (Asia/Karachi) on `feature/provider-job-feed` from
clean starting commit `790b51d`. Available Jobs now displays eligible customer
repair requests through the existing provider route. The implementation reviewed
the backend contract and existing provider UI, added the Axios adapter, replaced
the feed and details prototypes, removed misleading dashboard content, and added
frontend regression coverage.

| Repository-relative path | Responsibility |
| --- | --- |
| `Frontend/Fixly-Client/src/api/providerRequestApi.js` | Read one authenticated page, validate the response envelope and card field types, and collapse duplicate IDs within the page |
| `Frontend/Fixly-Client/src/pages/provider/ProviderRequestsPage.jsx` | Manage feed state, render cards and status messages, and handle search, pagination, retry and detail links |
| `Frontend/Fixly-Client/src/pages/provider/ProviderDashboardPage.jsx` | Preserve the dashboard greeting, Browse Available Jobs action and quick links while removing prototype statistics, activity, tracking links and the fabricated verification banner |
| `Frontend/Fixly-Client/src/pages/provider/ProviderJobDetailPage.jsx` | Show a neutral placeholder and a link back to Available Jobs |
| `Frontend/Fixly-Client/test/providerJobFeed.test.js` | Exercise transformed frontend components and the real Axios adapter with a mocked transport |
| `Backend/docs/provider-job-feed.md` | Record this integration, verification results and the scope of Subfeature 4 |

### API, state and behavior

- The adapter uses the shared Axios client with its existing cookie and API base
  configuration. It reads `GET /api/provider/requests?page=1&limit=20`, starting
  on page 1, and consumes `{requests, pagination: {page, limit, total, totalPages}}`.
  Only page and limit are sent. The existing provider route guard and Redux
  session remain the source of frontend identity.
- Feed page, retry attempt, search and response state live in the feed component
  scoped to the authenticated provider ID. Superseded requests are aborted,
  including on account changes. Strict Mode's discarded setup can cancel before
  dispatching an HTTP request. A page replacement clears previous cards while
  loading, and search changes make no network calls.
- Backend eligibility applies to every result. Saved PENDING and APPROVED
  categories qualify, REJECTED categories are excluded, and a provider without
  eligible categories receives an empty feed. The frontend applies no geography
  or professional-verification condition. Cards display category, description,
  general service area, posting timestamp (submitted first, with created as a
  fallback), deadline, status and the emergency flag when present. Missing
  area or dates have explicit fallbacks. Structured customer fields, exact
  address and coordinates are never rendered.
- Previous and Next use server pagination and respect the API cap of 1,000,000
  pages. A page beyond current totals offers a First page action. Failed pages
  can be retried, or the provider can go back from page 2 or later. Results are
  replaced per page rather than appended. Offset pagination can shift between
  page reads when the underlying feed changes.
- Search matches category names and descriptions on the displayed page. It is
  labeled accordingly and offers Clear search when no requests match. Search
  changes keep the current page, and moving between pages clears the search.
  The mock category and city dropdowns were removed.
- Loading, empty feed, empty page, no search match and failed reads have their
  own UI states. Failed reads show safe messages and a Retry action. A 401 or a
  deleted-account 404 dispatches the existing Redux session restoration, and the
  provider guard handles reauthentication. A 403 shows a provider-role message.
- View Details links use the returned repair request ID at `/provider/job/:id`.
  The route remains protected alongside the existing provider navigation and
  shows the placeholder on direct visits as well. The feed's fake jobs, bid
  modal and success confirmation, and the details screen's mock assignment
  records and progress controls were removed. No backend or dependency change
  was required.

### Verification and limits

Commands ran from `Frontend/Fixly-Client` unless noted.

| Check | Actual result |
| --- | --- |
| `node test/providerJobFeed.test.js` | 9 passed, 0 failed |
| Each `test/*.test.js` run directly with Node | 266 cases across 12 files, 263 passed and 3 failed, zero skipped or cancelled |
| `npm run lint` | 6 errors and 1 warning, all in the existing `ProviderOnboardingPage.jsx` |
| ESLint on the changed JavaScript and JSX files | Passed |
| `npm run build` | Passed. Vite warned that the main JavaScript chunk exceeds 500 kB after minification |
| Repository root `git diff --check` | Passed |

The same three test failures and onboarding lint findings were reproduced using
an archived copy of the starting commit and the same installed dependencies.
The failed tests are the Messages unread-dot assertion in `header.test.js` and
the dashboard and public recovery route assertions in `providerAuth.test.js`.
The new suite covers authenticated retrieval, safe card content, cross-city and
missing areas, date fallbacks, loading and empty states, error and retry, auth
restoration, page boundaries and recovery, stale requests, search, provider links,
and removal of fake bid and progress actions.

The tests use mocked HTTP transport. Live browser and backend integration,
including cookie delivery and CORS, was not exercised. Request descriptions are
customer-entered text and can contain details supplied by the customer.

Subfeature 4 should replace the placeholder using
`GET /api/provider/requests/:requestId`, retaining the guard and safe handling of
invalid, unauthorized and unavailable requests. It should render the authorized
details and supported media, handle null location, and account for requests that
become unavailable after the feed was loaded. Bidding, acceptance, assignment and
job progress remain outside this integration.

## Subfeature 4 — Frontend Job Details and Integration

### Objective and development

Implemented on 2026-11-18 (Asia/Karachi) on `feature/provider-job-feed` from
clean starting commit `6af567b`. The protected details page now displays the
authorized repair request and its photos and videos. Development followed the
existing backend route, service projection and authorization tests, the frontend
feed and session guard, and the Fixly card and media-preview conventions.

| Repository-relative path | Change |
| --- | --- |
| `Frontend/Fixly-Client/src/api/providerRequestApi.js` | Add request ID validation and an authenticated details read. Validate the response envelope, request ID, card fields and media array. |
| `Frontend/Fixly-Client/src/pages/provider/ProviderJobDetailPage.jsx` | Replace the placeholder with a responsive details view, media gallery, back link, and loading, unavailable and retry states. |
| `Frontend/Fixly-Client/test/providerJobFeed.test.js` | Extend the feed regression suite with details, media, privacy, failure, race and navigation cases. |
| `Backend/docs/provider-job-feed.md` | Add the final integration record and end-to-end flow summary. |

### API, session and navigation

- The feed's existing View Details link opens `/provider/job/:id` using the
  repair request UUID. The page reads the route directly, so it does not require
  feed state. It validates the UUID format before sending
  `GET /api/provider/requests/:requestId` through the shared credentialed Axios
  adapter. The API returns `{request}`, and the returned ID must match the URL.
- `ProviderOnlyRoute` still handles session checking, sign-in redirect and role
  access. The details page delegates 401 responses to the existing Redux
  session restore. It sends no provider ID, category or location override.
- The backend determines eligibility for each details read, including direct
  links and requests that became unavailable after being listed. A 403 or 404
  shows the same unavailable message without identifying the underlying cause.
  Missing or invalid IDs supplied to the page and a backend 400 show an invalid
  link message. The existing application fallback handles URLs without a
  matching route.
- The request view is keyed by provider and request ID. Navigation, account
  changes and unmounts abort pending reads. Async results from abandoned reads
  cannot replace the active request. Loading has a dedicated status message.
  Network, server and unexpected response failures offer Retry for the same ID.
- Back to Available Jobs is available in every page state and opens the feed
  through the existing routes. Normal history navigation also returns to the
  feed, which loads its default page. Refresh on the detail URL relies on the
  same SPA hosting fallback and authenticated session restoration as other
  protected routes.

### UI, media and privacy

The category heading and persisted status appear above a responsive card layout.
On wide screens, the repair description and gallery sit beside request
information. On narrow screens, the cards stack. The information card shows
general service area, date posted and bidding deadline. Date formatting matches
the feed. A missing area shows “Not provided” and a null deadline shows “No
deadline specified”. Status and deadline reflect the server response at the time
of the read. The page provides no countdown or bidding controls.

The gallery uses the details response's ordered PHOTO and VIDEO attachments.
HTTPS file URLs are used as supplied after validating the scheme and excluding
embedded credentials. Images have numbered accessible labels, lazy loading and
a full-size link. Videos have accessible labels and native playback controls.
Broken or unusable URLs show a per-item fallback. An empty media array shows an
empty-gallery message. The customer upload preview is tied to local File
objects and removal controls, so the details gallery uses native read-only
elements with the existing card styling.

The UI renders explicit public-facing fields. Exact address, coordinates,
customer contact/profile fields and storage metadata are omitted. The backend
also excludes these structured fields in its projection and controls access for
manually entered IDs. Public Cloudinary URLs are used as delivered. The
discovery gate cannot revoke a media URL already known to someone. Customer
descriptions and media may contain information the customer added directly.

### Verification and remaining work

| Check | Actual result |
| --- | --- |
| `node test/providerJobFeed.test.js` | 17 passed, including 8 new details cases |
| Each frontend `test/*.test.js` executed directly with Node | 274 cases across 12 files, 271 passed, 3 failed, zero skipped or cancelled |
| ESLint on the modified adapter, page and test | Passed |
| `npm run build` | Passed with Vite's main bundle size warning |
| Repository root `git diff --check` | Passed |

An archive of the starting commit reproduced the same three regression-suite
failures using the same dependencies. They are the Messages unread-dot test in
`header.test.js` and the dashboard registration and public recovery route tests
in `providerAuth.test.js`. The auth boundary suite passed all 10 cases.
Details tests used transformed components, the real Axios adapter with a mocked
transport, static React markup and an in-memory router for direct entries,
history and feed returns. They exercised the gallery error handlers and checked
rendered HTML for structured private information and unsafe media URLs.

The integration review traced login and guard restoration through the existing
feed request, category matching, details request and return navigation. No live
browser/backend session was exercised. Browser refresh against deployed
hosting, real cookie and CORS behavior, responsive rendering in a browser, and
Cloudinary asset playback remain unverified. Backend, hosting and upload
infrastructure received no changes. Bidding, acceptance, assignment and job
progress belong to future approved work.

### Completed provider discovery flow

1. A provider signs in through the existing session flow and opens Available
   Jobs from the provider dashboard.
2. The frontend requests one page of repair requests. Express resolves the
   authenticated user and enforces the PROVIDER role. Prisma matches registered
   PENDING and APPROVED skills to request categories, then selects OPEN,
   unassigned requests with future or null deadlines across all service areas.
3. The feed renders the safe projected results with page navigation and
   page-local search. View Details opens the selected request UUID.
4. The details API repeats authorization and availability checks for that ID,
   and returns the safe request projection plus available photo and video URLs.
   The frontend renders the description, general area, dates and gallery, or a
   safe error when the request cannot be accessed.
5. The provider returns to the paginated feed through browser history or Back
   to Available Jobs. Both API operations are read-only.

Suggested commit message is `feature/provider-job-feed`. All Git operations are
user-managed.


## Provider skill selection

Category eligibility applies to active selected skills. Deselecting a skill
removes it from discovery, bid submission and new bid acceptance in either
bidding verification mode. Reselecting restores the same skill decision, with a
fresh assessment required for a pending skill reactivated after final approval.
Removing the last approved skill retains professional verification. The existing
strict and relaxed verification rules apply to active skills. Existing confirmed
bookings remain available to their parties and can still be started. See [Module 4.2 Feature 4](Module-4.2-Service-Provider-Management/Feature-04-Provider-Skill-and-Final-Approval.md).
