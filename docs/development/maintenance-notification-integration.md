# Customer maintenance notification integration — Increment 2

## Scope and actual changes

Verified `.git/HEAD` contains `ref: refs/heads/feature/maintenance-notification-integration`. No Git commands were executed.

Customer desktop and mobile navbar Alerts now use `CustomerAlerts.jsx`. The popup includes the existing case notification link/count and paginated maintenance notices. Provider navigation retains its existing behavior. No maintenance page, dashboard section or navigation item was added.

- DIRECT: “Maintenance reminder”.
- RELATED: “Optional promotion · Related service”.
- SEASONAL: “Optional promotion · Seasonal recommendation”.

Each notice offers Open request form, Mark read (when unread) and Dismiss. Opening first records the read action, then navigates to the existing request form. Read failure leaves the popup open with a retryable error. No draft creation, upload or request submission happens on navigation.

Customer Profile now includes `MaintenancePreferences.jsx` with independent in-app and email controls for each type. Preferences load from the backend; the UI does not initialize or persist guessed defaults. Email enablement requires a separate, unchecked consent checkbox followed by the email toggle. Each update patches only the selected type/channel, and enabling email supplies `emailConsent: true`. Disabling email needs no consent. Controls are disabled while saving; failures preserve the last server-confirmed settings. The UI explains that email delivery is not yet available.

The request form now validates category/service query context against the available catalog, offers a service selector, clears the service when category changes, and passes a selected `subcategoryId` through the existing draft API. Missing or unavailable services remain unselected. Category-only requests retain the prior payload shape. Route query changes remount the form so a different reminder selects its own target.

## API integration and notification behavior

All maintenance calls use the existing authenticated Axios instance and `/api/customer/maintenance-reminders`:

| Operation | Endpoint |
| --- | --- |
| Load preferences | GET /preferences |
| Save one channel | PATCH /preferences |
| List active notices | GET /notifications?page=N&limit=10 |
| Dismiss cycle | POST /notifications/:id/dismiss with {} |
| Mark notice read (new integration endpoint) | POST /notifications/:id/read with {} |

Minimal backend changes add `isRead` to listed notices and `unreadCount` to the list response, plus the owned read endpoint. Count, total and page rows use one repeatable-read transaction and identical availability/ownership filters. Count covers the filtered result across all pages, not just the current page. Pagination is independent of unread status; read notices remain visible until dismissed. Read updates the existing Notification record and is idempotent.

The Alerts badge sums the existing case unread count and maintenance unread count. The case link retains its own case-only count. No case rows are copied into the maintenance list, and no new Notification records are created by this integration. Account/booking/dispute delivery and preferences are unchanged. Opening the popup, explicit refresh, case invalidations, pagination and successful actions reload counts. A failed refresh hides the badge count rather than presenting it as current.

Dismissal reuses the existing cycle-level API: all phases disappear from ACTIVE listing, associated notices become read, pending follow-up is suppressed and prepared email intents are cancelled. Disabling preferences preserves already-issued in-app notices, as defined by Increment 1.

Backend defaults remain DIRECT in-app true/email false, RELATED and SEASONAL both channels false. No defaults, rules, campaigns, schemas, worker behavior or email delivery were changed.

## Security

Existing verified-customer authentication, private/no-store caching, session checks and write rate limits apply. The read endpoint validates the ID, rejects bodies/query fields, locks and revalidates the customer session, and finds only that customer's active, undismissed, currently available reminder. Foreign IDs and essential-notification IDs return 404. Updates additionally constrain Notification.userId.

The backend remains authoritative for service availability, ownership and consent. Listing/counts suppress unavailable or inactive target rules/catalog entries. Request selection independently checks current catalog membership; draft creation revalidates category/service relationships on the server. React renders catalog text without HTML injection. Encoded URL parameters carry only category/service identifiers.

## Validation performed

- Frontend: **44 tests passed**: 35 request/UI integration tests, 3 maintenance utility tests, 6 existing case notification tests. Run each with `node test/repairRequestIntegration.test.js`, `node test/maintenanceNotifications.test.js` and `node test/caseNotifications.test.js` from Frontend/Fixly-Client.
- UI harness coverage includes loading, empty, error/recovery, aggregate counts, pagination, read and dismissal, separate email consent, category/service preselection, unavailable-service handling, selected-service draft payload and absence of automatic draft creation.
- Backend: **21 tests passed, no skips** using `node --import tsx --test test/maintenancePolicy.test.js test/maintenanceReminderDatabase.test.js test/warranty.test.js`, with FIXLY_MAINTENANCE_TEST_DATABASE_URL pointing only to the isolated `fixly_maintenance_test_integration` database on port 55439.
- All existing migrations were applied to that fresh disposable database. No development database or .env changes were made.
- Added HTTP integration assertions for foreign/essential read rejection, invalid read payload rejection, repeated read idempotency, persisted read state and pagination-independent counts. Existing integration coverage checks dismissal, availability suppression, preferences/consent, authorization and essential-notification preservation.
- Changed frontend source files passed the repository ESLint configuration. Changed backend and test JS passed ESLint recommended rules with Node globals and the existing underscore argument convention, using a temporary config outside the repository.
- Production `npm run build` passed. Vite reports chunks above 500 kB; no bundle splitting changes are included.

## Manual checks and limitations

Browser visual checks were not performed. On staging with approved fixture rules, check:

1. Desktop and narrow mobile navbar popup: viewport width, scrolling, keyboard focus, Escape, outside click, close button and screen-reader labels.
2. Compare badge totals with case and maintenance unread data across multiple pages; mark read and dismiss direct initial/follow-up notices.
3. Open category-only and service-specific reminders, including a target disabled after listing. Verify selected catalog values and that saving/submission requires deliberate user actions.
4. Toggle all six channel preferences, test email consent rejection/re-enabling, retry failures and confirm persistence after reload.
5. Verify account, booking and dispute workflows continue normally; no email is sent.

Tests use the existing component/API harness rather than a browser or screen reader. Popup controls use native buttons/checkboxes, labelled regions, expanded state, live loading/error messages and focus restoration on explicit close/Escape. The popup constrains width to the viewport and scrolls within 75vh.

Maintenance has no new real-time delivery channel or background polling. Counts refresh on popup open/manual refresh and case invalidations; separate tabs can remain stale until refreshed. Email settings record consent/preferences only. No provider/Admin features, schema changes, campaign activation or email sender are included.
