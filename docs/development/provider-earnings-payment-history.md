# Provider Earnings & Payments

The provider portal earnings route now reads persisted cash payment data. Desktop navigation, mobile navigation and dashboard links use Earnings & Payments. Booking links open the existing participant payment controls.

## Business rules

Confirmed earnings require a managed CASH payment with PAID status, a settlement timestamp and both CUSTOMER and PROVIDER confirmation actions matching the persisted amount. Any payment disagreement excludes the payment from confirmed earnings, including disagreements recorded after settlement. Accepted revisions change the payable amount. Pending proposals do not change it. A single confirmation remains pending.

A zero settlement requires both confirmations and contributes zero to earnings. Historical unmanaged records appear as historical regardless of their legacy paid status and contribute no confirmed earnings. Historical disputed records appear as disputed. Bookings without a payment row use their accepted bid price as pending after the service outcome. Non-cash records are excluded.

Total and monthly earnings use exact integer hundredths derived from database decimals. Responses use decimal strings and the UI groups decimal strings without converting amounts to floating point. Monthly earnings use settlement dates in the current Asia/Karachi calendar month. Summary cards cover the provider's full eligible history and remain independent of the history filters. Pending totals exclude disputed and historical records.

## REST API

Authenticated providers call GET /api/provider/bookings/earnings using the existing bearer token or session cookie. The response contains summary (total, monthly, pending, month), payments, page, pageSize and total matching records.

Optional query parameters are page (positive integer), status (all, confirmed, pending, disputed or historical), from and to (valid YYYY-MM-DD dates). Page size is 20. Date bounds are inclusive Asia/Karachi service-outcome dates. Invalid or unknown parameters return 400. History orders by service outcome descending, then booking ID descending.

Rows expose bookingId, service category name, originalAmount, amount, derived status, bookedAt, outcomeAt, completedAt and paidAt. The amount is the current agreed payable amount, including while confirmation is pending. The existing GET /api/provider/bookings/:bookingId/payment endpoint supplies proposals, confirmations and payment action history.

## Persistence and security

The implementation reuses Job, accepted Bid, Payment and CashPaymentAction. No schema changes, migrations, duplicate payment records or external services were added. Reads create no records.

The existing marketplace authentication and PROVIDER role guard protect the endpoint. The provider ID comes from the authenticated session and is applied in the database query. Client ownership parameters are rejected. Only selected payment and booking fields are returned. Responses inherit private, no-store cache headers.

Each request reads current persisted payment state and its actions together. The browser refreshes every 30 seconds, on focus, on foreground and through Refresh. Requests are cancelled on unmount or filter changes. History and summary are derived from the same read.

## Verification on 2026-12-10

The branch was verified through .git/HEAD as feature/cash-payment-management. No Git commands were executed.

- Backend cash payment, booking and completed-history database run passed 42 tests with zero skipped on a temporary PostgreSQL 18 instance. This includes the new earnings HTTP assertions for authentication, provider isolation, revisions, exact totals, pending confirmation, disagreements after settlement, zero, historical records, date validation, status filtering and page boundaries.
- Relevant frontend booking, completed-history and provider-review test files passed. The new earnings tests passed for exact formatting, loading, error, empty history and booking access.
- Prisma validation passed.
- Changed frontend source and tests passed ESLint. Backend JavaScript syntax checks passed. The backend has no configured ESLint setup.
- Production build passed with the existing warning about chunks larger than 500 kB.
- The full frontend suite retains the four previously documented failures across header, provider authentication and provider job feed tests. See the cash payment development document for baseline investigation.

## Limitations

Detailed manual acceptance testing remains deferred. History currently covers bookings with recorded service outcomes, consistent with availability of the existing payment controls. Service names use the category name.

Pagination bounds the response. The service currently reads the provider's eligible history and action records to calculate summaries and paginate in memory. Very large histories will need database aggregation and pagination with the same confirmation rules. Offset pages can shift when new outcomes arrive. Browser updates can lag up to the polling interval. Monthly calculations, date filters and provider date presentation use Asia/Karachi (UTC+05:00). Stored and returned timestamps retain UTC instants.

## Asia/Karachi boundary update

Monthly earnings now compare settlement timestamps using the Asia/Karachi calendar month. The summary month identifier uses the same timezone. Date filters convert local midnight to UTC and use an inclusive start and exclusive next-day boundary. For example, filtering December 1 includes instants from November 30 at 19:00:00Z through December 1 immediately before 19:00:00Z. Both filters continue to apply to the service outcome date.

All booked, outcome, completed and settled dates in the provider earnings interface use Asia/Karachi with explicit day, abbreviated month and year. The interface identifies Pakistan time. Database timestamps and API timestamp serialization retain UTC.

Verification passed on 2026-12-10.

- The backend run passed 44 tests with zero skipped on temporary PostgreSQL 18. Coverage includes HTTP date filters immediately before and at both local-midnight boundaries, plus month and year rollover calendar tests.
- All four relevant frontend test files passed. The earnings file's three tests passed individually, including date presentation at local midnight and month/year transitions.
- Changed frontend files passed ESLint. Changed backend JavaScript passed syntax checks. The backend has no configured linter.
- The production build passed with the existing chunk-size warning.

The initial boundary fixture violated the existing service-outcome chronology constraint. Its booking and start timestamps were corrected, and the database suite passed on rerun. No database changes were required. Detailed manual acceptance remains deferred.
