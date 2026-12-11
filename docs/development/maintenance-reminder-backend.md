# Maintenance Reminder Backend — Increment 1

## Implementation and scope

Branch verified by reading `.git/HEAD`: `feature/maintenance-reminder-backend`. No Git commands were executed.

This increment adds a database-configured automatic reminder engine, customer preferences, customer-owned notification listing/dismissal, and a durable daily worker. There are no reminder-creation APIs, provider controls, frontend interfaces, Admin endpoints, campaigns, default maintenance intervals or email delivery integrations.

The engine reuses the existing service catalog, original `Job` completion state and `Notification` storage (`type: REMINDER`). It does not modify completion, booking, matching, warranty, account, dispute or essential-notification workflows. The existing `MaintenanceReminder` rows and category fields `defaultReminderIntervalMonths` / `peakSeasonStartMonth` are preserved and are not automatically activated or interpreted as approved rules.

Main files:

- `Backend/src/services/maintenancePolicy.js`: Karachi business dates, calendar intervals, seasonal occurrences and preference defaults.
- `Backend/src/services/maintenanceReminderEngine.js`: eligibility, frequency/lifecycle handling, transactional issuance, durable checkpoints and startup scheduling.
- `Backend/src/services/maintenanceReminderService.js`: customer preferences, listing, dismissal and session checks.
- `Backend/src/routes/maintenanceReminderRoutes.js`: authorized customer read/update routes.
- `Backend/src/app.js` / `createApp.js`: scheduler startup and route registration.

## Additive schema and migration

Migration: **`20261212010000_maintenance_reminder_backend`**.

| New table | Purpose |
| --- | --- |
| `MaintenanceRule` | DIRECT / RELATED / SEASONAL type, catalog references, activation dates, optional historical cutoff, maintenance interval or annual campaign window, revision |
| `MaintenancePreference` | Per-customer/per-type independent in-app and email settings, email consent timestamp |
| `MaintenanceCycle` | One customer/rule/source-job or campaign occurrence, due date, issuance time, dismissal and direct follow-up lifecycle |
| `MaintenanceDelivery` | INITIAL or FOLLOW_UP event, business date, optional existing Notification reference, consented email preparation state |
| `MaintenanceEngineState` | Singleton durable daily scan/checkpoint: active day, last completed day, rule cursor, customer cursor |

Foreign keys reference existing users, original jobs, categories/subcategories and notifications. Composite service/category foreign keys prevent cross-category service references. Database checks validate rule type/schedule/interval shape, consent, cycle lifecycle and channel state. Rule type and catalog relationship are immutable: configuration changes to those identities require a new rule. Intervals, date windows and activation can be managed on the existing rule by a future authorized management layer.

Unique constraints enforce one cycle per `(customer, rule, occurrence)` and one delivery per `(cycle, phase)`. A partial unique index permits only one active DIRECT rule per exact target category/subcategory scope. An additional unique Notification reference prevents linking a notice to multiple reminder deliveries. Additive original-job indexes support resolved-history and subsequent-booking lookups.

The migration creates no rules, preferences, campaigns, reminder cycles or notifications. It inserts only the worker singleton. Existing tables receive no column changes or data rewrites; original Jobs receive supporting indexes. Prisma relation additions on existing models do not add database columns. The Prisma client was regenerated.

## Rule configuration

Configuration is database-backed, with `active` defaulting to false. No unapproved interval or active marketing campaign is seeded. Only reviewed configuration should be enabled through an authorized database/operations process until a future Admin management API exists.

Common fields are `name`, `active`, `revision`, `startsOn`, optional inclusive `endsOn`, target category and optional target subcategory. The target must be available in the existing catalog. Inactive, disabled or archived targets are suppressed; unavailable source services also prevent new history-based issuance. Catalog and rule rows are share-locked and rechecked during issuance, ordering it against deactivation.

| Type | Configuration |
| --- | --- |
| DIRECT | Source and target catalog scope must match. Set exactly one positive `intervalDays` or `intervalMonths`. |
| RELATED | Set source category/optional service and target category/optional service. Set exactly one positive delay in days or months after eligible source completion. |
| SEASONAL | No source, historical cutoff or maintenance interval. Set start/end month and day for an annual campaign window. No previous booking is required. |

A null source service means the latest applicable resolved job across that category. A specific source service restricts history to that service. A null target service represents a category recommendation; a specific target service must belong to the target category. Configuration should avoid unintended overlap between category-wide and service-specific direct plans. Preserve existing rule IDs when changing intervals to retain cycle deduplication; new rule identities create separate reminder plans.

By default, only eligible completions on or after `startsOn` are considered. To deliberately activate historical jobs, configure `historicalFrom` explicitly, on or before `startsOn`; the engine considers completions on or after that business date. This is an opt-in cutoff, not an unrestricted historical backfill. The latest eligible completion wins, with descending job ID breaking equal-time ties. Old completions are not replayed individually.

Calendar-month intervals clamp to the destination month's last day (for example, Jan 31 plus one month becomes Feb 28/29). All due dates use `Asia/Karachi`. Seasonal windows are inclusive and may cross a year boundary; the start year identifies the occurrence. Impossible leap-day occurrences are skipped in non-leap years. `startsOn` / `endsOn` further bound rule activity.

No public configuration API is included. Future management must supply authorization, audit/UI policy and suitable handling of overlapping scopes; the database already supports activation/deactivation, revision metadata, valid catalog relationships and identity protection.

## Eligibility and lifecycle

Only original Jobs with all of the following qualify as source history:

- `COMPLETED` booking and request, non-null completion and outcome-report timestamps.
- `serviceOutcome: RESOLVED` and an accepted bid.
- Completion within the rule's allowed historical window and not after the processing instant.

The existing customer confirmation workflow sets booking/request completion; provider outcome reporting alone does not. Partially resolved, unresolved, ongoing/unconfirmed, disputed booking states and historical jobs without recorded outcomes do not qualify. Original warrantied services may qualify normally; warranty repair/revisit journeys are separate records and never count as maintenance source jobs. The engine does not infer completion, customer confirmation or provider fault from complaints or cancellations.

A direct source completion establishes `completion business date + configured interval`. When due, it may create one initial cycle. It can receive at most one follow-up after both the scheduled business date 30 days later and 30 elapsed days from actual initial issuance. The next daily eligible sweep sends it; missed runs never replay multiple follow-ups.

Pending follow-ups are suppressed after dismissal, both channels being disabled, a subsequent applicable accepted original booking, or a newer eligible completion for the same rule. An applicable booking matches the target category/optional service and was confirmed after the source completion; it need not have completed. A subsequent eligible completion establishes a new cycle and recalculates its due date from that completion. Dismissal applies to the current cycle, not all future maintenance after new service.

Related recommendations are unique per rule/latest source job and limited across all related rules to one per customer in a rolling 30 elapsed days. Seasonal recommendations are unique per rule/customer/annual campaign occurrence. Related and seasonal combined are capped at two per customer per Karachi calendar month. Direct initial and follow-up events are excluded from promotional limits. The monthly window starts at Karachi midnight, not UTC midnight. Rule ID and customer ID ordering make processing deterministic; there is no inferred marketing priority among simultaneous rules.

Limits count a cycle once even when both channels are enabled. Email-only prepared intents reserve the same promotional slot, so a future sender cannot bypass limits by channel. Dismissed cycles continue to count against frequency limits. An already-issued related source or seasonal occurrence is not reissued simply because preferences change or a process restarts.

## Customer preferences and APIs

All routes are mounted at **`/api/customer/maintenance-reminders`**, require the existing verified customer session/role checks and return `Cache-Control: private, no-store`.

| Method/path | Behavior |
| --- | --- |
| `GET /preferences` | Returns all three types, including defaults for missing rows; performs no preference backfill |
| `PATCH /preferences` | Partial channel updates for named types; explicit consent required to enable email |
| `GET /notifications` | Paged owned in-app maintenance notifications with currently active/available targets |
| `POST /notifications/:id/dismiss` | Idempotently dismisses the owned cycle, suppresses its pending follow-up and cancels prepared email intents |

Defaults:

| Type | In-app | Email |
| --- | --- | --- |
| DIRECT | Enabled | Disabled |
| RELATED | Disabled | Disabled |
| SEASONAL | Disabled | Disabled |

Example explicit channel update:

```json
{
  "preferences": {
    "DIRECT": { "inApp": true, "email": false },
    "RELATED": { "inApp": false, "email": true, "emailConsent": true }
  }
}
```

Only booleans and supported keys are accepted. Enabling email without `emailConsent: true` is rejected. Consent is timestamped on the server; disabling email clears the preference's consent and cancels existing PREPARED intents for that type. Re-enabling requires explicit consent again. In-app and email settings are independent. Updates and dismissals have a per-customer rate limit of 60/minute.

Notification filters: `page` (default 1, max 100000), `limit` (default 20, max 100), `state=ACTIVE|DISMISSED|ALL` (default ACTIVE), optional `kind=DIRECT|RELATED|SEASONAL`. Results contain notification ID, type, phase, creation/due dates, dismissal timestamp and safe target category/service identifiers/names. Email-only intents are not listed as delivered in-app notices. Existing in-app notices are retained when a preference is disabled; unavailable/deactivated targets are hidden by the reminder listing.

Dismissal accepts no query parameters or body fields (an empty JSON object is allowed). Missing, foreign, malformed or essential-notification IDs return 404. Dismissing one phase marks the cycle's reminder notices read and hides them from ACTIVE results, without deleting history. There is no endpoint for selecting another customer, creating a reminder, changing a rule or running the scheduler.

## Scheduling, recovery and concurrency

`startMaintenanceReminderScheduler()` starts automatically from the existing backend startup. A lightweight one-second timer advances **one bounded batch**, not a new reminder run each second. A completed Karachi business day becomes a no-op until the next business date. Default batch size is 25 customers, with an internal maximum of 100, processing one configured rule at a time. Rules and customers use persistent keyset cursors, not offset pagination.

Each batch transaction:

1. Takes a non-blocking PostgreSQL transaction advisory lock for the reminder worker. Other workers return BUSY and retry later.
2. Resumes or starts the durable day/rule/customer checkpoint, selecting an active available rule.
3. Locks rule/catalog configuration and eligible customer rows. Customers must be verified CUSTOMER accounts, not suspended or restricted, and already created at the processing instant.
4. Rechecks preferences and source history, applies lifecycle and frequency limits, and atomically creates the cycle, optional in-app Notification and delivery intent.
5. Commits the next cursor in the same transaction. A failure rolls back issuance and checkpoint together.

Preference updates and dismissals take the same customer row lock and revalidate session token version/expiry. They therefore serialize with worker decisions. Accepted booking/completion writes already lock the customer in the existing workflow, ordering those commits against processing. A committed dismissal/opt-out cannot be bypassed by a stale worker preference read. Unique constraints remain a second duplicate-prevention boundary.

After restart, unfinished pages resume. Missed dates are coalesced into a current-state due sweep: overdue latest-service reminders are recovered, but old daily marketing messages are not replayed. A stalled old-day sweep finishes its cursor, then a current-day sweep revisits all candidates. Only currently active seasonal windows can issue; expired missed campaigns are not delivered late. Actual issuance time/business date determine follow-ups and promotional limits. New rules, opt-ins or completions after a day has finished are considered in the next daily sweep.

The scheduler needs the backend process to be running; it does not depend on an external paid scheduler or new package. Multiple backend instances can run it safely. Errors are logged generically and retried without leaking connection details. `MaintenanceEngineState` is available for authorized operational inspection; no public scheduler control API is exposed.

## Notifications and future email delivery

In-app delivery reuses existing `Notification` records with REMINDER payload metadata and an owned `MaintenanceDelivery` reference. It does not reuse case-update sockets, change essential notification preferences or alter account/booking/dispute notification delivery.

Email preparation records only `PREPARED` intent plus a consent snapshot; no email address/content is copied into a sending queue and no SMTP/provider call is made. Opt-out or dismissal changes prepared intent to CANCELLED. There is no sender, sender retry loop or email delivery claim in this increment. Before implementing a future sender, revalidate current consent, account eligibility, rule/catalog availability and dismissal, and add an idempotent dispatch lifecycle; PREPARED is not proof an email was sent.

## Migration and deployment instructions

On an authorized target database, before starting the updated backend:

```sh
cd Backend
# DATABASE_URL must identify the intended authorized target.
./node_modules/.bin/prisma validate --config prisma7.config.ts
./node_modules/.bin/prisma migrate deploy --config prisma7.config.ts
./node_modules/.bin/prisma generate --config prisma7.config.ts
```

Use the normal reviewed deployment process; do not reset, seed, resolve or repair unrelated migrations. This migration does not activate any rule. After deployment, review approved rule configuration and historical cutoffs separately before activation. Changing interval/date/activation values should also increment rule revision through the future management layer. Direct scope activation is protected by the partial unique index; deactivate the old active direct rule before activating another in the same exact scope.

Implementation validation applied migrations only to disposable PostgreSQL databases at the isolated `/tmp/fixly-score-pg` cluster, port 55439. The finalized migration was applied from a clean baseline to **`fixly_maintenance_test_final`** (50 migrations total). No development database migration or data modification was performed. The isolated server was stopped after validation.

## Tests and checks

**21 tests passed, 0 failed, 0 skipped** using `maintenancePolicy.test.js`, `maintenanceReminderDatabase.test.js` and the relevant existing `warranty.test.js` regressions. This includes three policy tests, fifteen real-PostgreSQL integration subtests plus their parent test, and two warranty policy tests.

Coverage includes Karachi day/month boundaries, month clamping and leap years; seasonal windows/annual occurrences; preferences and explicit consent; HTTP authentication, roles and ownership; resolved/confirmed versus excluded source history; controlled historical activation and latest service selection; real customer completion integration; warranty revisit exclusion; due date recalculation; 30-day follow-up timing and one-follow-up maximum; booking/dismissal suppression; related rolling and combined monthly limits; seasonal recommendations without history; email-only preparation and cancellation; service/category availability; account eligibility; immutable/valid rule constraints and active direct-scope uniqueness; bounded concurrent batches; persistent missed-run recovery; database deduplication; concurrent opt-out ordering; rollback/retry of a failed delivery/checkpoint; and preservation of populated legacy records by the additive migration.

The migration preservation test executes the finalized SQL in a transaction-isolated fixture schema with copied populated legacy tables, compares their contents before/after, verifies no rules/cycles were seeded, and rolls the fixture schema back. Integration fixtures never disable existing constraints. Fixture rules and intervals exist only in disposable test databases. Tests retain UUID fixtures; earlier reminder fixtures are restricted/deactivated so repeated runs remain bounded. Never point these tests at a shared or development database.

Run against an explicitly prepared, migrated disposable database:

```sh
cd Backend
FIXLY_MAINTENANCE_TEST_DATABASE_URL=postgresql://USER@HOST:PORT/fixly_maintenance_test_final node --import tsx --test test/maintenancePolicy.test.js test/maintenanceReminderDatabase.test.js test/warranty.test.js
```

The database test validates the `fixly_maintenance_test` name (with optional suffix) before loading the application's Prisma client. Prisma validation and client generation passed. Changed JavaScript files passed ESLint recommended rules with Node globals and the repository's underscore convention for intentionally unused middleware parameters, using the installed ESLint binary and a temporary backend configuration. No dependency installation, frontend implementation or frontend build was needed.

## Manual checks and limitations

Suggested checks on a disposable/staging environment (no manual development-data changes were made):

1. Deploy the migration and start the backend with no active rules. Verify no reminder notices or campaigns are created and GET preferences returns the approved defaults.
2. Configure reviewed inactive fixture rules against active catalog entries, with explicit historical cutoffs where needed; activate them. Observe the automatic daily sweep/checkpoint and latest eligible history selection. Unavailable services must suppress issuance/listing.
3. Compare confirmed resolved, partial/unresolved, unconfirmed and warranty revisit histories. Complete an original resolved job through the existing customer workflow; verify the new maintenance due date on the next applicable sweep.
4. Exercise preferences, email opt-in rejection without consent, opt-out, listing/pagination, dismissal and foreign/essential-notification rejection. Verify essential notifications remain intact and no email is sent.
5. Restart during an unfinished sweep or run two backend instances. Verify checkpoint recovery, no duplicates and frequency caps. Use controlled integration fixtures for elapsed 30-day and seasonal/month-boundary checks rather than changing a real system clock.

There is no UI, Admin configuration authorization/audit workflow, email sender or real-time reminder push. Customer confirmation relies on the existing completed booking/request invariants; there is no separate historical confirmation-audit field, so missing outcomes are excluded and historical activation is explicitly controlled. Related recommendations are once per source/rule and seasonal occurrences are annual. The engine scans eligible customers for configured rules in bounded pages; very large rule/customer populations need operational throughput monitoring, and configuration changes after a completed daily sweep wait until the next business day. Partial category/service scope overlap needs deliberate configuration review. Prepared email intents reserve promotional capacity even while email delivery is deferred. Delivery records and legacy reminder rows are retained; no retention/deletion process is introduced.
