# Provider My Bids and Status Tracking

Warranty offering and activation is now integrated. See [Warranty offering and activation](warranty-offering-activation.md) for optional bid terms, pending-bid revision, immutable booking terms and transactional completion/payment activation. This guide’s earlier scope deferrals are superseded for that increment.

## 1. Feature Overview

My Bids lets providers review their submitted quotes and read their latest recorded statuses, including for requests that have closed.

## 2. Scope

This increment adds read-only list and detail APIs, provider navigation, a paginated list, and a bookmarkable bid detail view. Editing, withdrawal, selection, booking, notifications, and automated status transitions remain deferred.

## 3. Provider Workflow

Open **My Bids** from the desktop or mobile provider navigation or from the dashboard quick links. Select **View Details** on a bid. The detail view shows the category, quote, proposal, submission date, bid and request statuses, and a stored ETA when available. Use **Back to My Bids** to return. **View Job Details** is shown when the existing discovery rules permit opening the associated request. Job Details preserves **Bid Submitted** and offers **View My Bid** beside it.

## 4. Backend APIs

Both endpoints return 200 on success.

| Method and route | Parameters | Response |
| --- | --- | --- |
| GET `/api/provider/bids` | Optional `page` and `limit`. Defaults 1 and 20. Maximums 1,000,000 and 100. | `{ bids, pagination: { page, limit, total, totalPages } }` |
| GET `/api/provider/bids/:bidId` | Bid UUID. No query parameters. | `{ bid }` |

Each list row has `id`, `requestId`, `price` as a plain decimal string, `status`, `createdAt`, and `request: { status, biddingDeadline, category: { id, name } }`. Detail adds `note` (the full proposal or null), `etaMinutes` (integer or null), and `canViewRequest` (boolean).

The API returns 400 for invalid input or unsupported query parameters, 401 for unauthenticated or invalid sessions, 403 for a disallowed role, and the same 404 for a missing or foreign bid. It uses the existing `{message}` error format. Successful reads use private, no-store caching.

## 5. Authentication and Authorization

The existing provider router uses `requireAuth` and `requireRole("PROVIDER")`. Controllers pass only the authenticated user ID as ownership context. `listProviderBids` filters both count and rows by `providerId`. `getProviderBid` filters by bid ID and provider ID in the same Prisma query. A provider can read their own historical bids after changes to skills or marketplace verification.

## 6. Bid Status Tracking

Bid status uses the stored enum values PENDING, ACCEPTED, REJECTED, and WITHDRAWN. Request status is shown separately. For an OPEN or BIDDING_CLOSED request whose deadline has elapsed, the client adds a deadline-passed indication while retaining the stored status label. A cancelled or expired request can still have a pending bid. Reads make no status updates.

## 7. Frontend Implementation

`ProviderBidsPage.jsx` serves `/provider/bids` and `/provider/bids/:bidId` under `ProviderOnlyRoute`. The routes are allowed as provider login destinations. The page uses the shared credentialed Axios instance through `providerBidApi.js`, existing date and decimal formatting, responsive cards, and session restoration on 401. It shows separate loading, empty, retryable error, and safe not-found states. Account and bid route changes reset scoped data and abort prior reads.

## 8. Pagination and Refresh

The browser requests pages of 20 with Previous and Next. The API sorts newest first by `createdAt DESC, id DESC`. Count and list share a Repeatable Read snapshot. Initial navigation, reload and the Refresh button fetch current data. Offset pages may shift across separate requests when new bids arrive.

## 9. Data Model

`Bid.providerId` references `ProviderProfile.userId`, which references `User.id`. `Bid.requestId` references `RepairRequest` and the request links to `ServiceCategory` and optionally `Job`. The implementation uses existing tables and indexes. No migration is required.

The original audit predated bid submission and its migration. The current schema and migrations allow nullable ETA and enforce pending-bid uniqueness per provider and request, as described in the submission API documentation.

## 10. Security and Privacy

The list omits proposal text and ETA. Detail returns the authenticated provider's own proposal as plain text. Neither response includes customer contacts, addresses, request free text, messages, or competing offers. The Job Details link is computed after ownership is confirmed using the existing visibility predicate, and Job Details authorizes access again when opened.

## 11. Files Changed

- `Backend/src/routes/providerRequestRoutes.js`
- `Backend/src/controllers/providerRequestController.js`
- `Backend/src/services/providerBidReadService.js`
- `Backend/src/services/providerRequestService.js`
- `Backend/src/utils/pagination.js`
- `Backend/test/providerBidDatabase.test.js`
- `Frontend/Fixly-Client/src/App.jsx`
- `Frontend/Fixly-Client/src/api/providerBidApi.js`
- `Frontend/Fixly-Client/src/layouts/Header.jsx`
- `Frontend/Fixly-Client/src/pages/provider/ProviderBidsPage.jsx`
- `Frontend/Fixly-Client/src/pages/provider/ProviderDashboardPage.jsx`
- `Frontend/Fixly-Client/src/pages/provider/ProviderJobDetailPage.jsx`
- `Frontend/Fixly-Client/src/utils/authNavigation.js`
- `Frontend/Fixly-Client/src/utils/customerRequests.js`
- `Frontend/Fixly-Client/src/utils/routes.js`
- `Frontend/Fixly-Client/test/providerJobFeed.test.js`
- `docs/development/provider-my-bids.md`

## 12. Automated Tests

- Backend from `Backend/` with both disposable test database URLs set. `./node_modules/.bin/tsx --test test/providerBid*.test.js test/providerRequestRead.test.js test/repairRequest*.test.js test/customerOffers.test.js test/preBid*.test.js test/providerAuth.test.js test/completedHistory.test.js` passed **222**, with zero failures or skips. This includes 13 bid and 10 cancellation PostgreSQL integration cases. The My Bids case verifies ownership, private not-found responses, bounded pagination, deterministic ties, exact decimals, preserved history, and unchanged rows.
- Frontend from `Frontend/Fixly-Client/`. `node --test --experimental-test-isolation=none test/providerJobFeed.test.js test/customerRequests.test.js test/messagingRead.test.js test/authBoundary.test.js` passed **144**, with zero failures or skips. `node --test --experimental-test-isolation=none test/*.test.js` passed **307**, failed **3**, and skipped zero.
- Baseline before edits, `node --experimental-test-isolation=none --test test/header.test.js test/providerAuth.test.js`, passed **67** and reproduced all **3** failures. The Messages test raises `Cannot read properties of undefined (reading 'props')` because it expects a hidden unread-indicator span that the header no longer renders. The dashboard and recovery tests report `The input did not match the regular expression` because they look for JSX `path={...}` attributes in the object-based router. The failures concern existing source expectations and reproduce without the My Bids tests.
- Changed-file frontend and targeted backend lint passed. `npm run lint` reported six errors and one warning in untouched `ProviderOnboardingPage.jsx`. `npm run build -- --outDir /tmp/fixly-my-bids-dist` passed with the bundle-size warning.

## 13. Manual Testing

Manual browser testing is pending. Use development or staging fixtures and separate provider and customer sessions.

1. Sign in as a provider, open My Bids from the dashboard and test desktop and mobile navigation. Verify the newest quote, PKR amount, bid status, request status and date. Use Refresh and pagination when available.
2. Select a quote, verify its full proposal and optional ETA, then reload the direct URL and return via Back to My Bids. Check the Job Details link on an accessible request. Verify a historical bid still opens when the job link is unavailable.
3. Switch to a different provider and confirm the first provider's rows are absent. Open a copied bid URL and verify the safe not-found state. Use a provider without bids to check the empty state.
4. In Postman, authenticate as the provider and call `GET /api/provider/bids?page=1&limit=2` and `GET /api/provider/bids/<own-bid-id>`. Verify list and detail fields. Try the detail as another provider and expect 404. Try either API as a customer and expect 403.
5. Revisit Provider Job Details, verify **Bid Submitted**, **View My Bid**, and **Ask Customer**, and submit a quote on a different eligible request. Verify that quote appears in the request owner's Compare Offers.

## 14. Known Limitations

Status changes are fetched on navigation or refresh. The page does not subscribe to real-time updates. Historical bids show category and status without private request content. Job link visibility reflects the latest bid details read and may change before navigation.

## 15. Next Subfeature

Customer offer selection and its booking transaction are the next planned increment, subject to review of authorization, lifecycle, and concurrency rules.
