# Maintenance email delivery — Increment 3

## Implementation and scope

Verified by reading `.git/HEAD`: `feature/maintenance-email-delivery`. No Git commands were executed.

Maintenance email delivery now consumes the existing PREPARED intents. All three kinds are supported: DIRECT maintenance reminders, RELATED service recommendations, and SEASONAL recommendations. Related and seasonal subjects/body explicitly identify optional promotional content. Direct mail contains an informational reminder, without offers or discounts.

Main additions:

- `brevoTransport.js`: shared fixed-host, bounded-timeout Brevo transport, also reused by the existing essential sender.
- `emailQuotaService.js`: persistent shared usage reservations, provider balance checks and accounting safety guard.
- `maintenanceEmailPolicy.js`: configuration validation, quota policy, templates, signed unsubscribe credentials and retry policy.
- `maintenanceEmailService.js`: bounded scheduler, persistent dispatch stages, eligibility revalidation and report reconciliation.
- `maintenanceUnsubscribeService.js` / `maintenanceEmailRoutes.js`: public, scoped unsubscribe confirmation.
- Customer Profile preference explanation now describes enabled/capacity-dependent email delivery and unsubscribe links. Independent controls and explicit email consent are unchanged.

The existing reminder engine's issuance, promotional frequency caps, deduplication and daily checkpoints remain unchanged. Its existing history/booking eligibility helpers are exported for dispatch revalidation. Account email callers still use the existing sender; the sender now reserves shared usage before its existing transactional request. No provider/Admin interface, new maintenance page, campaign rule, seed, paid dependency or live send was added.

## Brevo sending policy and transport

Brevo distinguishes promotional content from purely informational transactional content and requires marketing consent for promotions. This implementation conservatively routes **all maintenance email through the Marketing Campaigns API**, including direct maintenance. Essential OTP/account email remains on the existing transactional endpoint. There is no transactional fallback for maintenance, no test-send workaround, and no attempt to work around a marketing restriction.

Reviewed primary references:

- [Brevo's email classifications and consent requirements](https://help.brevo.com/hc/en-us/articles/360021196220-What-are-the-differences-between-marketing-transactional-and-automation-emails).
- [Create a campaign](https://developers.brevo.com/reference/create-email-campaign) and [send a campaign](https://developers.brevo.com/reference/send-email-campaign-now).
- [Account remaining credits](https://developers.brevo.com/reference/get-account): the documented free/sendLimit credit balance is used; ambiguous or unsupported shapes are rejected.
- [Campaign delivery reports](https://developers.brevo.com/reference/get-email-campaign) and [contact-list membership/blocklist information](https://developers.brevo.com/reference/get-contacts-from-list).

Each intent uses a dedicated one-recipient contact list and a draft classic campaign. These are transport objects for an already-issued, consented reminder, not newly configured marketing rules or bulk audiences. The steps are POST /contacts/lists, POST /contacts (updateEnabled, email and listIds only), POST /emailCampaigns, then POST /emailCampaigns/:id/sendNow. IDs are persisted between steps. No operation clears Brevo blocklists, forces contact merges or globally resubscribes recipients.

Immediately before sendNow, the worker checks that the list contains exactly the intended email, the contact is not blacklisted/unsubscribed from the list, and the campaign is still a draft targeting only that list without segments. Unexpected scope or ambiguous provider state is held rather than sent.

## Configuration and activation

Live reminder sending is **disabled by default**. A disabled worker performs no provider requests and creates no dispatch rows.

Required configuration when explicitly enabling:

| Variable | Behavior |
| --- | --- |
| MAINTENANCE_EMAIL_ENABLED | Only the literal `true` enables delivery |
| MAINTENANCE_EMAIL_DAILY_LIMIT | Default 50; integer 0–50; lower values, including 0, are supported |
| MAINTENANCE_EMAIL_ESSENTIAL_RESERVE | Default 250; integer 250–300; may increase protection |
| BREVO_API_KEY | Existing Brevo credential; never logged |
| BREVO_SENDER_EMAIL / BREVO_SENDER_NAME | Existing authorized sender; name defaults to Fixly |
| BREVO_MAINTENANCE_FOLDER_ID | Existing dedicated Brevo folder ID, positive integer |
| MAINTENANCE_UNSUBSCRIBE_SECRET | Dedicated stable secret, at least 32 characters; generate with a cryptographically secure secret manager |
| CLIENT_URL | HTTPS origin for existing request forms; no credentials, query, fragment or path |
| PUBLIC_API_ORIGIN | HTTPS public backend origin for unsubscribe; same origin restrictions |

The configured sender/account must be permitted to send marketing mail and the dedicated folder/lists must not be reused or edited by other campaigns/automations. Provider denial produces a terminal/held dispatch; it never causes a transactional fallback.

Activation procedure:

1. Leave MAINTENANCE_EMAIL_ENABLED unset/false. Deploy and apply the additive migration through the reviewed database deployment process.
2. Generate the Prisma client and validate the schema with the normal commands below.
3. Deploy shared accounting to **all** essential senders/backend instances sharing the Brevo account. Keep other tools and campaigns from sending outside this accounting. Do not run mixed old/new sender versions after enabling.
4. Keep reminder sending disabled while account approval, authenticated sender, dedicated folder, secure origins, unsubscribe routing and proxy log redaction are checked. Confirm provider limits/available free-account features.
5. Allow the migration's 24-hour accounting warm-up to pass. Review already-configured approved reminder rules and consented intents; no rules are activated by this migration.
6. Explicitly set MAINTENANCE_EMAIL_ENABLED=true in the approved environment. Start with a lower cap if desired. Observe dispatch states and quota records through authorized operational database access.
7. To pause future handoffs, set the flag false on every worker instance and restart/reload configuration. Provider-accepted mail cannot reliably be recalled.

No production configuration, credential, .env, rule activation or live provider call was performed in this implementation.

## Additive schema and delivery lifecycle

Migration: **20261213010000_maintenance_email_delivery**. It creates only:

| Table | Purpose |
| --- | --- |
| MaintenanceEmailDispatch | One row per existing MaintenanceDelivery; persistent stage, state, counters, not-before time, lease, provider list/campaign IDs, acceptance and delivery-observation timestamps |
| EmailUsage | Shared ESSENTIAL/MAINTENANCE usage reservations, recipient units and RESERVED/ACCEPTED/REJECTED/UNKNOWN outcomes |
| EmailQuotaSafety | Singleton safety guard, initially preventing reminder sends for 24 hours |

Foreign keys, unique intent/provider identifiers, state/stage checks and 0–3 counter checks enforce dispatch boundaries. Existing maintenance and other application tables/columns/data are unchanged. No email addresses, rendered email bodies, credentials or raw unsubscribe secrets are added to queue/usage storage. A relation from the existing MaintenanceDelivery model is Prisma metadata only.

The original intent emailState remains PREPARED/NONE/CANCELLED. **MaintenanceEmailDispatch is authoritative for provider dispatch and delivery status**; PREPARED alone never means mail was accepted or delivered. Later opt-out may cancel the original intent while an accepted dispatch remains recorded.

Persistent stages: LIST → CONTACT → CAMPAIGN → SEND. Each tick advances at most one stage after materializing at most 100 missing dispatches. A PostgreSQL advisory transaction lock serializes workers across instances. READY work is ordered DIRECT before RELATED/SEASONAL and then by age/ID.

Before each external step, IN_FLIGHT and a five-minute lease are committed independently of the external-call transaction. Successful preparation commits the next provider ID/stage. A restart resumes committed READY stages; expired IN_FLIGHT claims become UNKNOWN. It does not replay uncertain operations.

| State | Meaning |
| --- | --- |
| READY | Eligible for a future step, retry or quota reevaluation |
| IN_FLIGHT | Persisted claim; operation may have reached provider |
| ACCEPTED | Provider accepted the campaign handoff, or a report confirms queued/sent |
| DELIVERED | Provider campaign report says one email was delivered; deliveredAt is observation time |
| BOUNCED | Provider report records a hard bounce |
| UNKNOWN | Possible external effect; no automatic resend |
| FAILED | Permanent rejection or exhausted safely retryable attempts |
| CANCELLED | Locally suppressed/withdrawn before a provider handoff |

Only explicit HTTP 429 rejection is automatically retried. Backoff is persisted (one minute, then two minutes); there are at most three attempts per preparation stage and **three sendNow attempts total**. Other 4xx responses are terminal, including unsupported account permissions. Timeouts, connection loss, 5xx, malformed successful creation responses, and failed database commits after an external effect are ambiguous and held. Claim and quota reservation survive a failure after acceptance.

Accepted/unknown campaigns are polled when no READY work is due, at least 15 minutes between report checks. Reports can resolve UNKNOWN into ACCEPTED/DELIVERED/BOUNCED and reconcile its usage without another sendNow. Draft/unclear reports stay held. Soft bounces do not imply final non-delivery. No webhook or unverified public delivery callback is exposed.

## Quota management

The shared allowance is treated as **300 emails**, not 300 reminders. The initial reminder cap is 50. The initial future-essential reserve is 250.

All existing essential sends through postBrevoEmail reserve recipient units before the provider call; to/cc/bcc recipients count separately. Essential sends do not check reminder limits or wait for reminder eligibility. Accounting/provider outcomes are recorded separately. Accounting failure does not reject essential mail: the process fails reminders closed and attempts to persist a 24-hour quarantine. Later successful accounting persists the local quarantine as well.

A reminder send requires all of these:

- A present safety row whose warm-up/quarantine has elapsed, and no local unsafe-accounting period.
- A fresh successful GET /account response with exactly one free/sendLimit plan and integer remaining credits in 0–300.
- Prior rolling-24-hour reminder reservations below the configured limit.
- Prior rolling-24-hour shared reservations below 300 minus the configured essential reserve.
- Provider remaining credits, after conservative pending/unknown reservations, strictly greater than the essential reserve.

The global quota advisory lock serializes reservations across essential and reminder callers. Reminder usage is committed before sendNow, so a crash cannot erase a possible send. Rejected attempts also consume the local rolling budget conservatively. Reserved/ambiguous operations and accepted asynchronous campaigns remain held against provider balance until reconciled; they are never assumed unused simply because a day changed.

A rolling 24-hour window deliberately avoids assuming that Brevo resets in Karachi or UTC. Karachi business dates still govern reminder eligibility and promotional expiry. This policy is conservative: substantial essential usage can leave zero reminder capacity even before the nominal reminder cap is reached.

Unavailable/malformed quota, unavailable accounting, insufficient reserve or exhausted cap defers READY work for 15 minutes without sending. Eligibility is rechecked on every later attempt. This never modifies in-app notices or relaxes promotional frequency rules.

The quota model assumes this application accounts for all senders on the shared account. External/mixed-version sends and provider reporting lag cannot be made atomic with PostgreSQL. Available provider credits and the reserve provide additional protection, but no system can guarantee future essential demand fits a 300-email provider allowance. After an accounting outage affecting all database writes, keep reminders disabled across instances until the incident is reconciled and a full 24-hour accounting window is established; essential delivery continues to attempt normally.

## Eligibility, consent and suppression

Final handoff locks rule/catalog rows for share and the customer row for update, matching existing issuance/booking/preference ordering. It reloads state and checks:

- Verified CUSTOMER account; not suspended or restricted.
- Current email preference and consent timestamp exactly matching the original intent's consent generation.
- No dismissal; original email intent still PREPARED.
- Current active rule/date range and available source/target catalog.
- Latest eligible resolved/confirmed original source job still matches; no subsequent applicable accepted booking.
- Current maintenance interval is due; direct follow-up timing remains valid.
- Seasonal occurrence is still active and matches the original year.
- Deferred promotions remain within the original Karachi calendar month and younger than 30 elapsed days.
- An initial direct email is suppressed once a follow-up delivery supersedes it.

Preference withdrawal and dismissal synchronously cancel READY dispatches as well as prepared intents. Customer locking orders concurrent withdrawal against handoff: withdrawal committed first prevents sending; an already accepted handoff cannot be undone. In-app creation, visibility, counts and read state are independent of email failures.

## Unsubscribe and privacy

Email contains both the application's type-scoped unsubscribe link and Brevo's built-in marketing unsubscribe link. Brevo's own suppression remains authoritative; application preferences never clear it.

GET /api/maintenance-email/unsubscribe/:token renders a native confirmation form without login or mutation, so email scanners cannot silently withdraw consent. POST to the same URL performs the idempotent update. The signed HMAC token contains only the random dispatch ID; database relationships scope it to one customer, one kind and its consent generation. It disables email only, preserves in-app/other kinds/essential mail, and cancels pending intents/READY dispatches. An older email cannot revoke a later explicit opt-in. Tokens have no wall-clock expiry; their consent-generation scope prevents old links from controlling new consent. Keep the signing secret stable; rotating it invalidates old links.

Routes are rate limited, private/no-store and use no-referrer, restrictive CSP/frame policy and generic errors. Forms do not reflect private catalog/customer data. Configure reverse proxies/APM/access logs to omit or redact the entire unsubscribe token path, and never log provider response bodies, recipient payloads or credentials.

Request links use the configured trusted HTTPS frontend origin and existing /repair-requests/new route with URL-encoded category/service IDs. Catalog text is HTML escaped. No draft creation or submission occurs when opening the link; existing authentication and catalog validation still apply.

## Validation performed

**120 backend tests passed, zero failed/skipped**, with Brevo mocked throughout:

- Six new email policy tests: default-off/configuration validation, quota interpretation/boundaries, token tampering, escaped links/content and retry classification.
- Real PostgreSQL email tests: all three kinds, acceptance versus delivery, shared/capped/provider-unknown quota, warm-up, last-slot concurrency, direct priority, three-attempt backoff, timeout/5xx safety, stale-claim recovery, concurrent workers, post-acceptance transaction failure, report reconciliation, suppression, unauthenticated unsubscribe and consent generations.
- Preservation checks cover essential sending/accounting, fallback essential sending during accounting failure, in-app independence and additive migration preservation of populated prepared deliveries with no dispatch/email-usage backfill.
- Existing maintenance policy/database, warranty and customer/provider authentication regressions also pass.

The disposable database was **fixly_maintenance_test_email**, PostgreSQL 18 at 127.0.0.1:55439. Existing migrations plus the new migration were applied there only. Tests reject database names outside the approved disposable naming pattern. No development database changes and no real email sends occurred.

From Backend, with an explicitly prepared migrated disposable database:

```sh
FIXLY_MAINTENANCE_TEST_DATABASE_URL=postgresql://USER@HOST:PORT/fixly_maintenance_test_email \
  node --import tsx --test --test-concurrency=1 \
  test/maintenanceEmailPolicy.test.js test/maintenanceEmailDatabase.test.js \
  test/maintenancePolicy.test.js test/maintenanceReminderDatabase.test.js \
  test/warranty.test.js test/providerAuth.test.js
./node_modules/.bin/prisma validate --config prisma7.config.ts
./node_modules/.bin/prisma generate --config prisma7.config.ts
# Deployment only against the intended authorized database:
./node_modules/.bin/prisma migrate deploy --config prisma7.config.ts
```

**44 frontend tests passed**: 35 existing request/popup/preferences integration tests (including the updated availability explanation and explicit consent), 3 maintenance utility tests and 6 case notification tests. Changed frontend source passed the repository ESLint config; changed backend/test JS passed recommended ESLint with Node globals and the existing underscore argument convention. Prisma validation/client generation and production frontend build passed. Vite retains its chunk-size warning.

## Manual checks and limitations

No live Brevo account validation, production migration, real sends, browser visual checks or screen-reader checks were performed. Before activation verify sender/marketing permission, free-account API features/limits, dedicated folder isolation, actual campaign footer rendering, unsubscribe confirmation/proxy redaction, login-preserved service links, and provider report behavior with an explicitly approved staging recipient.

Provider campaign/list/contact assets are retained for audit/reconciliation; no automatic provider-resource cleanup or retention policy is introduced. Free-account object/recipient limits must be monitored and approved operational cleanup performed only after terminal outcomes are retained locally. Held creation operations may leave an orphaned draft/list and require provider-side audit. No operator/Admin interface or automatic replay tool is provided. Never reset UNKNOWN to READY without provider evidence and an authorized reconciliation decision.

Delivery is provider-reported, not proof that a human read the message. A provider-accepted campaign may send later or be blocked by Brevo; local withdrawal cannot reliably recall it. Reports are polled rather than pushed and can wait behind due work. Existing rule/customer scans and the new single-step email worker require backend uptime. The reserve, warm-up and ambiguous holds favor essential capacity and duplicate prevention over maximizing reminder throughput.
