# Customer reviews and provider ratings

The booking customer can leave one optional review after both the Job and RepairRequest reach `COMPLETED` and the Job has a completion timestamp. The eligibility check matches the accepted bid and booking participants. The completion decision records that the service ended and works for every reported outcome, including an unresolved outcome acknowledged by the customer. A reported outcome or an open completion concern alone does not make a booking eligible. Historical bookings with an aligned completed Job and request use their recorded completion without requiring journey events or repair evidence.

Customers can open **Rate & Review** or **Skip for Now** in Service Tracking, Booking Details, or the completed repair details. Skipping makes no server request and the customer can reopen the booking later. **View Review** opens the saved, read-only review. Customers can see review counts and actual averages while comparing offers and open a provider’s review feed from the offer profile or tracking identity card. Providers can open their own read-only feed from **Ratings & Reviews**. An unrated provider displays **No Reviews Yet**.

## Deployment and schema

Run from `Backend` with `DATABASE_URL` set to the target database.

```sh
npx prisma migrate deploy --config prisma7.config.ts
npx prisma generate --config prisma7.config.ts
```

Migration `20261203000000_provider_reviews` extends the existing `Rating` table with feedback tags, photo formats, publication time and idempotency metadata. The existing unique constraint on `Rating.jobId` continues to enforce one review per booking. A check constraint validates published content and a trigger checks completed status, timestamp, and participant and bid alignment at publication. The `ReviewUpload` table records expiring attempts, with a partial unique index allowing at most one active upload per booking. Existing rating rows retain their original values. They have no publication timestamp and stay out of customer-facing feeds and averages because their consent to publication is unknown. An aligned legacy review remains visible to its booking customer and occupies the booking’s existing review slot.

The feature uses the existing JWT and `CLIENT_URL` configuration. Photo submission requires the existing `CLOUDINARY_CLOUD_NAME`, `CLOUDINARY_API_KEY` and `CLOUDINARY_API_SECRET`. Rating-only and text/tag reviews can be submitted without Cloudinary. Allow at least 26 MiB per multipart request at the proxy. Use HTTPS outside localhost, including for browser access on mobile devices. No new service or feature-specific configuration is required. The API process runs photo cleanup on startup and every five minutes.

## REST API

All endpoints accept the existing session cookie or bearer token. Successful reads and submission responses carry `Cache-Control: private, no-store`. Booking paths take a Job UUID. Provider paths use the ProviderProfile’s user UUID.

| Method and path | Access | Request and response |
| --- | --- | --- |
| `GET /api/customer/bookings/:bookingId/review` | Booking customer | Returns `{ eligible, review }`. `eligible` means the customer can submit a review. `review` is nullable. |
| `POST /api/customer/bookings/:bookingId/review` | Booking customer | Accepts a UUID `Idempotency-Key` and the fields below. Returns `{ replayed, review }` with 201 for a new publication or 200 on replay. |
| `GET /api/providers/:providerId/reviews` | Authenticated customer | Returns `{ rating, reviews, pagination }`. |
| `GET /api/provider/reviews` | Authenticated provider | Same response for the signed-in provider only. |

Submit JSON with integer `stars` (1–5), optional string `writtenReview` (up to 1,000 Unicode code points), and optional array `tags` (unique codes). For photographs, send multipart with `stars` as one digit, `writtenReview` as text, `tags` as a JSON array string, and one `photos` field per image. Every field other than `stars` is optional. The allowed tags are:

- Positive feedback uses `QUALITY_WORK`, `ON_TIME`, `CLEAR_COMMUNICATION`, and `PROFESSIONAL`.
- Negative feedback uses `POOR_QUALITY`, `LATE_ARRIVAL`, `POOR_COMMUNICATION`, and `UNPROFESSIONAL`.

Review objects contain `id`, `stars`, `writtenReview`, `tags`, `createdAt`, `verifiedBooking`, and `photos` with signed URLs. The verified indicator refers to the booking. It does not certify the review content or represent provider identity verification. Provider feeds accept `page` (default 1) and `limit` (default 10, maximum 50). Pages are ordered by publication time and review ID, newest first. The response includes `{ page, limit, total, totalPages }` in `pagination` and `{ average, count }` in `rating`. An unrated provider returns `{ average: null, count: 0 }`. Offset pages can shift when a new review is published between page requests.

Retry the same normalized content and ordered original photo bytes with the same key. A changed payload for a finalized review, a second key, an active competing submission, or ineligible booking returns 409. A failed upload can be retried with the same key. After an uncertain result, fetch the booking review first or retry the same request. Invalid input returns 400, oversized images 413, unsupported request content types 415, submission rate limits 429, and photo storage failures 503. Foreign bookings return 404 and wrong roles receive 403.

## Privacy, images and consistency

The review form explains that other customers can see the submitted content and asks reviewers to omit contact details, addresses and other private information. Provider feeds project review fields only. They carry no customer identity or contacts, booking IDs or details, location, or before/after evidence. User-written text and visible photo content are published as submitted, subject to validation.

Sharp checks and decodes the actual content using the repair-evidence validator. Each of the optional 0–5 images must be a single-frame JPEG, PNG or WebP, at most 5 MiB and 24 megapixels. Review images are re-encoded with orientation applied and metadata stripped. They use Cloudinary authenticated delivery in `fixly/provider-reviews/`, with server-derived IDs in a separate namespace from repair evidence. Five-minute signed URLs can be refreshed with a new GET. A signed URL grants access to its specific review asset until expiry, including when shared by a recipient.

Booking writes reuse the existing request-first and Job-second locks, verify the accepted bid, and recheck the customer session. Rating-only reviews commit within one transaction. Photo reviews reserve a batch for 15 minutes, upload outside the transaction, and consume the reservation in the same transaction that inserts the published rating. A failed or expired attempt receives a five-minute cleanup grace period. The worker claims expired cleanup records with PostgreSQL row locks, deletes assets by their reserved IDs, and retries unconfirmed deletions. A successful rating and its photo references are committed together. Retries and abandoned batches cannot remove photos from a published review.

Booking details, history, offer comparison and review feeds query the same published review filter. PostgreSQL computes the average of persisted stars and the full provider count, including rating-only reviews. The feed reads its aggregate and page in a repeatable-read transaction. The interface rounds displayed averages to at most two decimal places. No aggregate fields need backfilling or updating on write.

## Automated verification

From `Backend`, point `FIXLY_REVIEWS_TEST_DATABASE_URL` to a migrated disposable PostgreSQL database named `fixly_reviews_test` (an alphanumeric suffix is accepted). The suite creates fixture records and mocks the Cloudinary transport.

```sh
npx prisma validate --config prisma7.config.ts
npx tsx --test test/providerReviewsDatabase.test.js test/customerOffers.test.js test/completedHistory.test.js
```

The integration suite covers completion without a review, ownership, historical bookings, input and image validation, the database constraints, matching and conflicting retries, concurrent writes, uncertain uploads, cleanup failures, signed review image scope, private-field exclusion, pagination and aggregate agreement across endpoints.

From `Frontend/Fixly-Client`:

```sh
node --test test/providerReviews.test.js test/bookings.test.js test/completedHistory.test.js test/customerRequests.test.js
npm run build
```

Frontend tests exercise skipping and returning, rating-only submission, optional feedback and images, upload retries, read-only views, provider pagination and rating refreshes. See [service outcome and completion evidence](job-completion-evidence.md) for the booking and repair-evidence regression suites.

## Limitations

There are no replies, edits, deletions, moderation, payment or dispute-resolution workflows in this feature. Cloudinary transport is mocked in automated tests. Live delivery, mobile image capture and detailed manual acceptance testing are deferred until the complete service lifecycle module is finished.
