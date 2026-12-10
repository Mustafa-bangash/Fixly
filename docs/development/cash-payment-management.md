# Cash payment management

Warranty offering and activation is now integrated. See [Warranty offering and activation](warranty-offering-activation.md) for optional bid terms, pending-bid revision, immutable booking terms and transactional completion/payment activation. This guide’s earlier scope deferrals are superseded for that increment.

Customer and provider booking details and tracking show cash payment after the provider records a service outcome. The section remains available after completion. A booking with no payment row starts at its accepted bid price. Reading it creates no records.

## Marketplace API

Use the existing session cookie or bearer token with `/api/customer/bookings/:bookingId/payment` or `/api/provider/bookings/:bookingId/payment`. GET returns `{ payment, warranty }`. POST takes JSON and returns `{ payment, warranty, replayed }`. Both endpoints return private, non-cacheable responses.

The payment object includes exact PKR strings `originalAmount` and `amount`, display status (`Paid` or `Not Paid`), `managed`, integer `version`, the outstanding `proposal` or null, confirming roles and chronological `history`. Each history entry contains the acting role, action, prior version, timestamp and applicable amount or reason. A decision applies to the sole outstanding proposal at the submitted version.

Every POST requires `action` and the last observed `version` (initially 0). Additional fields depend on the action.

| Action | Additional fields | Effect |
| --- | --- | --- |
| propose | amount, reason | Either role can propose one full replacement amount until confirmation starts. |
| accept | none | The counterpart makes the pending amount payable. |
| reject | none | The counterpart closes the proposal and preserves the payable amount. |
| confirm | amount | The customer acknowledges paying or the provider acknowledges receiving the entire current amount. At zero, each acknowledges a settlement without a transfer. |
| dispute | reason | Each participant can record one payment disagreement, including after settlement. The reason is visible to both participants. |

For example, a first proposal can be submitted as `{"action":"propose","version":0,"amount":"1450.50","reason":"Replacement part cost"}`. Amounts accept up to 35 integer digits and two fractional digits, including zero. Use unsigned decimal strings. Responses can omit trailing fractional zeroes. Reasons accept 1–500 trimmed characters.

The first confirmation locks the amount. The second, at the same amount, sets Paid and records the settlement timestamp. Both roles explicitly confirm even after accepting a zero proposal. Completed history suppresses transfer receipts for zero settlements. A payment disagreement is independent of payment and service status. Completion concerns, identity safeguards and review eligibility continue to use the existing booking rules.

## Security and concurrency

Both routes use marketplace authentication and role middleware. The transaction rechecks participant ownership, session validity, request/job alignment and accepted bid ownership. Request and job locks follow the existing booking lock order. Updating the payment, inserting an action and recording any dispute commit together. Every successful command consumes exactly one version. Retrying its original version with the same role and normalized payload returns the current state with `replayed: true`. A competing command receives HTTP 409. Clients should read the latest state before asking the participant to decide again.

Malformed input returns 400. Authentication and role failures use 401 or 403, inaccessible bookings return 404, and invalid transitions return 409. Socket.IO publishes a booking identifier through the existing participant-authorized journey channel after commit. The browser reads the payment endpoint again on notification, reconnect, foreground and polling. Native clients can use the REST contract independently.

## Schema and deployment

Migration `20261209000000_cash_payment_management` adds `Payment.cashManaged`, the `CashPaymentAction` table keyed by payment ID and version, and customer/provider payment concern kinds on the existing `Dispute` model. Actions reference their payment. The role and immutable booking participant relationship identify who proposed, decided or confirmed. Disputes additionally record the user ID. The original price remains on the accepted bid. Commission rows are independent of this workflow.

From `Backend/`, apply migrations with `npx prisma migrate deploy --config prisma7.config.ts` and regenerate with `npx prisma generate --config prisma7.config.ts`. The existing catalog migrations require PostgreSQL 18+ with UTF-8. Historical payments retain their original fields and default to unmanaged. Historical cash records can be read and disagreements recorded. Amount changes and new confirmations require a managed payment. The endpoint returns a conflict for historical non-cash records. Historical bookings without a recorded outcome retain their existing history access.

## Verification and limitations

Use a migrated disposable PostgreSQL database named `fixly_booking_test` or `fixly_booking_test_<suffix>`. Set `FIXLY_BOOKING_TEST_DATABASE_URL` to that database, then run in `Backend/`:

```sh
npx tsx --test test/cashPaymentDatabase.test.js test/bookingDatabase.test.js
npx prisma validate --config prisma7.config.ts
```

The HTTP tests cover both participants and outsiders, stale commands, duplicate submissions, rejection, concurrent decisions, exact amounts, zero and positive settlement, separate disputes, historical records and persisted reads. They complete an unpaid booking with an open payment disagreement and verify review eligibility.

From `Frontend/Fixly-Client/`, run `node --test test/bookings.test.js test/completedHistory.test.js test/providerReviews.test.js` and `npm run build`. The booking tests exercise the customer and provider zero-settlement controls. The history tests check status and receipt behavior.

### Verification on 2026-12-10

The branch creation ref and current branch tip both identify `a2cc12f00684` as the pre-feature baseline. The baseline client was reconstructed under `/tmp` from commit tree and blob data, using the same installed dependencies as the working client. Both full frontend runs passed 14 of 17 test files. Running the three failing files individually on both versions identified the same four failures.

| Test | Failure on both versions |
| --- | --- |
| Header Messages navigation | The destination assertion passes. The test then reads props from a hidden unread-dot span that the header omits. |
| Direct provider login | The test expects JSX route attributes in the router source. The dashboard uses a route object, so the assertion fails before login is exercised. |
| Public provider registration recovery | The recovery route also uses a route object. The JSX source assertion fails before the recovery page is exercised. |
| Provider My Bids navigation | The source matcher stops at the closing bracket of the nested booking routes. Both bid routes appear later in the provider guard. |

No feature regression was identified in these failures. The tests and navigation code were left unchanged.

| Feature check | Result |
| --- | --- |
| Backend cash payment, booking and completed history | 41 passed, zero skipped. All migrations deployed to a fresh isolated PostgreSQL 18 test instance, which was stopped after the run. |
| Frontend bookings, completed history and provider reviews | 45, 27 and 4 tests passed respectively (76 total). |
| Prisma validation | Schema valid with `prisma7.config.ts`. |
| Changed-file checks | ESLint passed for all five changed frontend source and test files. The backend has no configured linter. All four changed backend JavaScript files passed Node syntax checks. |
| Frontend production build | Passed with Vite's chunk-size warning above 500 kB after minification. |

The automated results support committing and merging the feature against this baseline. A merge gate requiring an entirely green frontend suite would still see the four failures above. Detailed manual acceptance remains deferred.

Cash confirmations are participant attestations. There is no transfer processing, installment schedule, confirmation reset or Admin resolution endpoint.

## Provider earnings extension

The provider Earnings & Payments page derives summary totals and paginated history from existing cash records and confirmation actions. Payment disagreements exclude settlements from confirmed earnings. See [provider earnings and payment history](provider-earnings-payment-history.md) for business rules, REST filters, verification and limitations.
