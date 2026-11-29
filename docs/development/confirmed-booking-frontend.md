# Confirmed booking frontend integration

## Scope and navigation

Customers and providers can read persisted bookings using **My Bookings** in the Fixly header on desktop and mobile. The provider dashboard also has a shortcut. Both roles share the same list and detail page inside their existing protected portal routes. Booking reads use GET requests. Eligible legacy provider detail supports [Start Job](job-lifecycle-management.md). Both roles share the [service journey timeline](job-journey-tracking.md). Enrolled provider bookings use Start Journey when the local preview is enabled, then support [arrival and identity verification](provider-arrival-verification.md) and [repair start with before-repair evidence](repair-progress-evidence.md) from Service Tracking.

| Portal | Browser list | Browser detail | Booking API |
| --- | --- | --- | --- |
| Customer | `/bookings` | `/bookings/:bookingId` | `/api/customer/bookings` and `/api/customer/bookings/:bookingId` |
| Provider | `/provider/bookings` | `/provider/bookings/:bookingId` | `/api/provider/bookings` and `/api/provider/bookings/:bookingId` |

The existing My Requests **Job Confirmed** notice links directly to the booking using `job.id` returned by accepted-offer submission. A previously confirmed offer reached after refresh links to the booking list because Compare Offers does not return that ID. Provider **My Bids → View Details → Job Won** also links to the booking list. The bid endpoint does not return the booking ID, and the frontend does not use a bid ID in its place. The **Job Awarded to Another Provider** behavior is preserved. The existing provider Job Details page still serves pre-booking job discovery.

The shared booking page replaces the unreachable simulated tracking, payment, rating, and completion views in My Requests. Compare Offers, the real selection dialog, and request cancellation remain available according to their existing rules.

## Backend field mapping

| Backend response field | Frontend use |
| --- | --- |
| `bookings[].id`, `booking.id` | Persisted Job ID in list-to-detail URLs and direct lookup |
| `request.category.name`, `request.serviceArea` | Booking heading and service area |
| `agreedPrice` | PKR amount displayed with the existing decimal-string formatter |
| `status` | Confirmed, In progress, Completed, or Disputed |
| `confirmedAt`, `startedAt`, `completedAt` | Local display of confirmation and available lifecycle timestamps |
| `journeyStage`, `journeyStartedAt`, `arrivedAt`, `identityDecision`, `identityDecidedAt`, `canStartJourney` | Persisted journey timeline and the provider-only preview action |
| `request.description`, `request.detailedAddress` | Description and [service destination](service-location-selection.md) on authorized detail |
| `provider.fullName` or `customer.fullName` | Counterpart on the appropriate role's detail |
| `acceptedBid.createdAt`, `acceptedBid.etaMinutes`, `acceptedBid.note` | Accepted offer on detail |
| `pagination.page`, `limit`, `total`, `totalPages` | Previous/Next controls and empty results |

The backend has no request title and does not include names in list responses. Lists use the category heading and detail displays the names, without fetching every booking individually. The price remains a string, including for values beyond JavaScript's safe integer range. The page uses the Job status rather than the separate repair request status. Attachment URLs and personal contact details are excluded from display.

## Requests and session handling

The API module uses the existing credentialed Axios client. Lists send `page` and, when selected, `status`. Changing status resets to page one. Detail fetches from the URL on every fresh visit. Unmounting, changing booking ID, or changing accounts aborts the previous request. Booking data is kept in component state.

Loading and empty results are shown inline. Temporary failures show a safe message and **Retry**. HTTP 401 triggers existing session restoration, HTTP 403 shows an access message, and HTTP 404 shows the same unavailable message for missing and foreign bookings. Malformed booking IDs are rejected before fetching. Existing customer and provider guards control navigation. The backend controls ownership. The development bidding setting remains unchanged.

## Verification

- All nine focused frontend booking tests passed. They cover both roles, request paths, detail reload, exact prices, persisted status, states and retry, authorization responses, page/filter behavior, account switches, and the read-only boundary.
- The customer request and provider bid tests check confirmation navigation and the winner-only link.
- The full frontend run passed 326 of 329 tests with zero skips. The three known failures are the header Messages indicator test and two provider authentication tests that assert the old JSX route syntax.
- Backend booking, bidding, offer, acceptance, and cancellation regressions passed 109 of 109 with zero skips against disposable PostgreSQL.
- The production build and ESLint for changed frontend files passed. Vite reported a JavaScript chunk-size warning.

## Manual browser verification

1. Start the backend and frontend with `npm run dev` in their respective directories. Use separate browser sessions for a customer and a provider.
2. As the customer, open **My Requests → Compare Offers**, open an eligible pending offer, choose the provider, and confirm the selection. On **Job Confirmed**, select **View Booking**. Verify that the URL is `/bookings/<bookingId>` and that the price, provider, status, and confirmation match the selected offer. Refresh the detail page.
3. Open customer **My Bookings** from the header. Check the confirmed booking, filter to **Confirmed**, and open it again. Use **Next** or **Previous** if there is more than one page.
4. As the selected provider, open **My Bids → View Details → Go to My Bookings**, or use **My Bookings** in the header. Open the same booking at `/provider/bookings/<bookingId>`. Check that it shows the same price and status and displays the customer name. Refresh the detail.
5. Using an unrelated account of the same role, open the matching detail path and confirm that it reports the booking unavailable. Confirm a rejected offer has no booking shortcut.

Browser verification with existing accounts remains pending. Completion, payments, reviews, and attachment delivery remain outside the booking screens.

## Files

- New `Frontend/Fixly-Client/src/api/bookingApi.js`, `src/pages/bookings/BookingsPage.jsx`, and `test/bookings.test.js`.
- Updated `src/App.jsx`, `src/utils/routes.js`, `src/utils/authNavigation.js`, `src/layouts/Header.jsx`, `src/pages/customer/CustomerRequestsPage.jsx`, `src/pages/provider/ProviderDashboardPage.jsx`, and `src/pages/provider/ProviderBidsPage.jsx`.
- Updated `test/customerRequests.test.js` and `test/providerJobFeed.test.js`, plus a reference in [the backend documentation](confirmed-booking-backend.md).
