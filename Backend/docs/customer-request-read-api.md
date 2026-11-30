# Customer repair request read API

Both endpoints require the existing authentication cookie or Bearer token and CUSTOMER role. Ownership always comes from `req.user.id`. Examples below are illustrative, not live database responses.

## GET /api/repair-requests

Query parameters (all optional):

| Parameter | Default | Accepted values |
| --- | --- | --- |
| page | 1 | Decimal integer 1–1000000 |
| limit | 20 | Decimal integer 1–100 |
| status | No filter | One exact RequestStatus enum below |
| history | Omitted | `completed` opts into eligible completed-work filtering and the completedJob projection |

Statuses: `DRAFT`, `OPEN`, `BIDDING_CLOSED`, `CONFIRMED`, `IN_PROGRESS`, `COMPLETED`, `CANCELLED`, `EXPIRED`.

Unknown parameters, repeated parameters, whitespace, leading zeros, invalid numbers and invalid statuses return 400. There is no customerId or client-controlled sort parameter. Sorting is `createdAt DESC, id DESC`. A repeatable-read transaction keeps the total and page consistent within a response. Separate page requests can shift when new records arrive.

Success (200):

```json
{
  "requests": [
    {
      "id": "40f02ecb-17bf-454d-8d4e-4c2561bf9a45",
      "categoryId": "11111111-1111-4111-8111-111111111111",
      "description": "A wooden door needs repair.",
      "isComplexJob": false,
      "isEmergency": false,
      "emergencyType": null,
      "status": "OPEN",
      "serviceArea": "Islamabad",
      "detailedAddress": "Customer-provided service address",
      "latitude": null,
      "longitude": null,
      "createdAt": "2026-10-27T20:11:32.771Z",
      "submittedAt": "2026-10-27T20:15:32.112Z",
      "biddingDurationMinutes": 2880,
      "biddingDeadline": "2026-10-29T20:15:32.112Z",
      "category": {
        "id": "11111111-1111-4111-8111-111111111111",
        "name": "Carpenter",
        "description": "Repairs for doors, cabinets, furniture, and wooden fixtures."
      },
      "bidCount": 0,
      "mediaCount": 1,
      "photoCount": 1,
      "videoCount": 0
    }
  ],
  "pagination": {
    "page": 1,
    "limit": 20,
    "total": 1,
    "totalPages": 1
  }
}
```

Empty list (200):

```json
{
  "requests": [],
  "pagination": {
    "page": 1,
    "limit": 20,
    "total": 0,
    "totalPages": 0
  }
}
```

A page beyond the last page returns an empty requests array with the actual total and totalPages; the requested page is retained.

## GET /api/repair-requests/:requestId

requestId must have UUID hexadecimal 8-4-4-4-12 structure. Missing and other customers' requests both return the same 404.

Success (200):

```json
{
  "request": {
    "id": "40f02ecb-17bf-454d-8d4e-4c2561bf9a45",
    "categoryId": "11111111-1111-4111-8111-111111111111",
    "description": "A wooden door needs repair.",
    "isComplexJob": false,
    "isEmergency": false,
    "emergencyType": null,
    "status": "OPEN",
    "serviceArea": "Islamabad",
    "detailedAddress": "Customer-provided service address",
    "latitude": null,
    "longitude": null,
    "createdAt": "2026-10-27T20:11:32.771Z",
    "submittedAt": "2026-10-27T20:15:32.112Z",
    "biddingDurationMinutes": 2880,
    "biddingDeadline": "2026-10-29T20:15:32.112Z",
    "category": {
      "id": "11111111-1111-4111-8111-111111111111",
      "name": "Carpenter",
      "description": "Repairs for doors, cabinets, furniture, and wooden fixtures."
    },
    "bidCount": 0,
    "mediaCount": 1,
    "photoCount": 1,
    "videoCount": 0,
    "media": [
      {
        "id": "22222222-2222-4222-8222-222222222222",
        "mediaType": "PHOTO",
        "fileUrl": "https://res.cloudinary.com/example/image/upload/sample.jpg",
        "stage": "BEFORE",
        "createdAt": "2026-10-27T20:13:23.948Z"
      }
    ]
  }
}
```

List items have exactly the same request fields as detail except `media` is omitted. Category description, location/coordinates, emergencyType, submittedAt, biddingDurationMinutes and biddingDeadline may be null as allowed by the schema. Dates are ISO-8601 strings. Statuses are persisted enum values, never inferred from the clock.

`bidCount` counts PENDING, ACCEPTED and REJECTED bids, excluding WITHDRAWN bids. It is not a count of selectable offers. `mediaCount`, `photoCount` and `videoCount` include only media with cleanupStatus NOT_REQUIRED, across BEFORE and AFTER stages. Detail media is ordered by createdAt then id ascending and exposes only id, mediaType (PHOTO/VIDEO), fileUrl, stage (BEFORE/AFTER), createdAt. No storage administration or cleanup metadata is returned. These reads do not call Cloudinary or verify remote asset availability.

## Errors

All error bodies use `{ "message": "..." }`.

| Situation | HTTP | Message |
| --- | --- | --- |
| Missing authentication | 401 | Authentication required |
| Invalid/expired token | 401 | Invalid or expired authentication token |
| Stale session | 401 | Session expired. Please log in again. |
| Authenticated account no longer exists | 404 | User not found |
| Non-CUSTOMER role | 403 | You do not have permission to perform this action |
| Malformed request ID | 400 | Invalid repair request ID |
| Missing or foreign request | 404 | Repair request not found |
| Unknown query key | 400 | Unsupported request query parameter |
| Invalid status | 400 | Invalid request status |
| Invalid page/limit format | 400 | page must be a positive integer / limit must be a positive integer |
| Excess page/limit | 400 | page must not exceed 1000000 / limit must not exceed 100 |
| Unexpected read failure | 500 | Something went wrong. Please try again. |

Authentication failures retain the existing middleware contract; malformed token payloads can also return `Invalid authentication token`. Unexpected authentication infrastructure errors return 500 with `Authentication failed. Please try again.` No raw error is returned.

Request reads add optional subcategory and nullable classification snapshots. See the [service catalog contract](Module-4.3-Service-and-Category-Management/Feature-01-Service-Category-and-Subcategory-Management.md) for draft classification, availability and label fallback. These endpoints do not implement bid acceptance, cancellation, payments, tracking, ratings, warranty claims or history workflows.


## Opt-in completed-repair history (Phase 7.2)

Existing URLs, envelopes, public request fields and defaults remain unchanged. No frontend or database writes are involved.

### URLs and query validation

- `GET /api/repair-requests?history=completed`
- `GET /api/repair-requests?history=completed&status=COMPLETED&page=1&limit=20`
- `GET /api/repair-requests/:requestId?history=completed`

`history` is optional. Its only accepted value is the single, case-sensitive string `completed`; blank, repeated, array and other values return 400 `{ "message": "history must be completed" }`.

For the list, `status` may be omitted or equal `COMPLETED` in history mode. Another valid status combined with history returns 400 `{ "message": "Completed history requires status COMPLETED when supplied" }`. Invalid statuses, pagination and unknown list parameters retain their existing 400 behavior. Client-supplied customer IDs are never used for ownership.

The detail route's projection selector is `history` only; its previous handling of unrelated query parameters is unchanged. In particular, a query customer ID cannot affect ownership. A valid but missing, foreign-owned, or ineligible request returns the existing 404 `{ "message": "Repair request not found" }`.

**Compatibility:** `GET /api/repair-requests?status=COMPLETED` without `history` continues returning every owned request whose request status is COMPLETED, including records without a completed job. Its totals and createdAt ordering are unchanged, and it does not gain a completedJob field. Ordinary detail reads likewise remain unchanged, even for ineligible history records. My Requests and Dashboard need no changes.

### Eligibility and ordering

History mode requires all of:

1. Request customerId equals the authenticated customer's server-side identity.
2. Request status is COMPLETED.
3. A related Job exists and its customerId also equals that identity.
4. Job status is COMPLETED.
5. Job.completedAt is not null.

Every other request status and non-completed/disputed job is excluded. Payment, rating, warranty and RepairHistory-record presence do not determine work completion. Inconsistent statuses are not repaired or inferred.

Eligibility is applied in the database before both counting and pagination. History order is `Job.completedAt DESC, RepairRequest.id DESC`, not request creation time. Page/limit defaults and bounds are unchanged. Empty and out-of-range pages have the existing envelope. List rows, counts and rating aggregates use one repeatable-read transaction; opt-in details also use a repeatable-read transaction.

Only the requested page of eligible requests is loaded. Related public data uses nested explicit selections; provider rating aggregation is batched across the unique providers on that page with one groupBy query (zero on empty pages), without per-row aggregate queries.

### Response contract

Every returned history request retains its existing public request fields and adds `completedJob`. List rows still omit media; opt-in details still include the existing available-media array. Neither the raw Job nor raw Bid records are exposed.

The following is an illustrative list response, not a real database verification:

```json
{
  "requests": [
    {
      "id": "11111111-1111-4111-8111-111111111111",
      "categoryId": "22222222-2222-4222-8222-222222222222",
      "description": "Repair a wooden door.",
      "isComplexJob": false,
      "isEmergency": false,
      "emergencyType": null,
      "status": "COMPLETED",
      "serviceArea": "Islamabad",
      "detailedAddress": "Customer-provided service address",
      "latitude": null,
      "longitude": null,
      "createdAt": "2026-10-01T10:00:00.000Z",
      "submittedAt": "2026-10-01T10:10:00.000Z",
      "biddingDurationMinutes": 2880,
      "biddingDeadline": "2026-10-03T10:10:00.000Z",
      "category": {
        "id": "22222222-2222-4222-8222-222222222222",
        "name": "Carpenter",
        "description": null
      },
      "bidCount": 2,
      "mediaCount": 0,
      "photoCount": 0,
      "videoCount": 0,
      "completedJob": {
        "id": "33333333-3333-4333-8333-333333333333",
        "completedAt": "2026-10-05T12:00:00.000Z",
        "provider": {
          "fullName": "Example Provider",
          "profilePhotoUrl": null,
          "isVerified": false,
          "completedJobsCount": 1,
          "ratingAverage": null,
          "ratingCount": 0
        },
        "acceptedBidPrice": "2500",
        "payment": {
          "amount": "2400.5",
          "method": "WALLET",
          "walletProvider": "JAZZCASH",
          "status": "PENDING",
          "paidAt": null
        },
        "customerRating": null,
        "warranty": null,
        "otherBidPrices": [
          "2600.5"
        ]
      }
    }
  ],
  "pagination": {
    "page": 1,
    "limit": 20,
    "total": 1,
    "totalPages": 1
  }
}
```

Opt-in detail uses `{ "request": <the same history request plus its media array> }`. For the illustrated no-media request, the extra field is `"media": []`. Empty list:

```json
{ "requests": [], "pagination": { "page": 1, "limit": 20, "total": 0, "totalPages": 0 } }
```

### completedJob fields and semantics

| Field | JSON type / absence | Meaning |
| --- | --- | --- |
| id | string | Internal job ID; not a generated customer-facing reference |
| completedAt | ISO-8601 string, non-null | Actual job completion time |
| provider.fullName | string | Booked provider's public name |
| provider.profilePhotoUrl | string or null | Stored public photo URL |
| provider.isVerified | boolean | ProviderProfile verification; not User email verification |
| provider.completedJobsCount | integer | Stored provider count, not recalculated here |
| provider.ratingAverage | number or null | Arithmetic mean of all stored ratings for this provider; no invented default or rounding |
| provider.ratingCount | integer | Count of those ratings; zero with no ratings |
| acceptedBidPrice | decimal string or null | Linked accepted-bid quote, never proof of payment; null if its request/provider associations are inconsistent |
| payment | object or null | Actual related Payment record; never synthesized from a quote |
| customerRating | object or null | Matching customer's saved review for this job/provider; null if missing or associations are inconsistent |
| warranty | object or null | Actual related warranty, without claim records |
| otherBidPrices | decimal-string array | This owned request's PENDING/REJECTED bid prices, ordered by bid createdAt then ID ascending; excludes ACCEPTED/WITHDRAWN bids and all bidder identities |

Payment exposes exactly `{ amount, method, walletProvider, status, paidAt }`. Monetary values are decimal strings to avoid JavaScript precision loss. No currency is invented because the model has no currency field.

- method: CASH or WALLET.
- walletProvider: JAZZCASH, EASYPAISA, or null as stored.
- status: PENDING, PAID, or DISPUTED as stored.
- paidAt: persisted ISO date or null.
- amount is the payment record's amount; it must not be labelled Amount Paid when status is PENDING or DISPUTED. The reader does not reconcile inconsistent status/date combinations or equate completion with payment.

A saved customer rating exposes exactly `{ stars, writtenReview, createdAt }`; writtenReview may be null. Provider-wide aggregates are separate from this customer's own rating. No provider documents, reviewer identities or other customers' review text are returned by aggregation.

A warranty exposes exactly `{ issuedAt, expiresAt, status }`, with persisted status ACTIVE, EXPIRED, or CLAIMED. Null means no warranty record, not expired coverage. Dates do not mutate persisted status; no remaining-day counts, guaranteed coverage decisions, or claim actions are manufactured.

### Privacy, limitations and frontend guidance

Authentication, CUSTOMER authorization, error envelopes and masked foreign/missing 404 behavior are unchanged. Both request and related job ownership are required. Nested completed-job data contains no passwords, tokens, provider contact details, verification documents, provider coordinates, commission/payout records or warranty-claim resolution information. Existing owned-request fields, including its existing coordinates, are retained for compatibility; no extra location data is introduced.

Future History integration should opt in explicitly, use request/job IDs internally, display real category/description/address from the base request, use completedJob.completedAt for completion dates, and handle every nullable relation truthfully. It must not substitute a quote for payment or absent coverage for expired coverage. No human-facing FX reference, scheduled appointment, payment processing, rating submission, warranty claim endpoint, or provider workflow is added.

This change is backend read functionality only. Automated fixtures do not prove that eligible completed jobs exist in the local database or that the unimplemented provider/completion workflows can generate them. Live data verification and frontend presentation decisions remain separate tasks.

## Customer offers read API (Phase 8.4)

`GET /api/repair-requests/:requestId/offers` requires the existing authenticated CUSTOMER session (HTTP-only cookie or supported Bearer authentication). The UUID is internal; ownership is always scoped to `req.user.id`. Missing and foreign-owned requests both return `404 { "message": "Repair request not found" }`. Authentication and role failures return 401 and 403 respectively.

Example: `GET /api/repair-requests/<request UUID>/offers?page=1&limit=20&status=PENDING&sort=priceAsc`.

| Query | Default | Accepted values |
| --- | --- | --- |
| page | 1 | Integer 1–1,000,000 |
| limit | 20 | Integer 1–100 |
| status | All visible statuses | PENDING, ACCEPTED, REJECTED |
| sort | newest | newest, priceAsc, etaAsc |

Unknown, repeated, array and malformed parameters return 400 with a safe `message`. WITHDRAWN is never visible, including as a filter. Invalid UUIDs return 400. Unexpected failures return a safe 500; missing required provider relations are integrity errors, never fabricated or silently discarded rows.

Default visibility includes PENDING, ACCEPTED and REJECTED. DRAFT requests always return an empty list and zero totals, even if inconsistent bid records exist. OPEN, BIDDING_CLOSED, CONFIRMED, IN_PROGRESS, COMPLETED, CANCELLED and EXPIRED requests retain readable historical offers. No GET changes statuses, creates bookings or determines hiring eligibility.

Sorting and pagination execute in the database, with the same visibility filter for count and page:

- newest: createdAt DESC, id DESC.
- priceAsc: Decimal price ASC, createdAt DESC, id DESC.
- etaAsc: etaMinutes ASC, createdAt DESC, id DESC.

Ownership, request context, count, page and rating aggregates use one RepeatableRead transaction. Existing requestId/providerId indexes support filtering; no schema/index migration is introduced. Large-volume performance remains subject to real database measurements.

Illustrative response (fixture values, not a live database result):

```json
{
  "request": {
    "id": "11111111-1111-4111-8111-111111111111",
    "status": "OPEN",
    "biddingDeadline": "2026-10-30T12:00:00.000Z",
    "biddingDeadlinePassed": false,
    "hasJob": false
  },
  "offers": [
    {
      "id": "22222222-2222-4222-8222-222222222222",
      "status": "PENDING",
      "price": "2500.5",
      "etaMinutes": 60,
      "note": null,
      "createdAt": "2026-10-29T10:00:00.000Z",
      "provider": {
        "id": "33333333-3333-4333-8333-333333333333",
        "fullName": "Example Provider",
        "profilePhotoUrl": null,
        "isVerified": false,
        "completedJobsCount": 7,
        "rating": { "average": null, "count": 0 },
        "verifiedSkills": ["Carpenter", "Plumbing"]
      }
    }
  ],
  "pagination": { "page": 1, "limit": 20, "total": 1, "totalPages": 1 },
  "asOf": "2026-10-29T12:00:00.000Z"
}
```

`biddingDeadlinePassed` compares the persisted deadline with the exact server timestamp in `asOf` (true when deadline <= asOf); both deadline and passed are null when no deadline exists. `hasJob` reflects an actual related Job, never an ACCEPTED bid alone. A passed deadline does not alter the persisted status. Neither ACCEPTED nor hasJob implies that hiring is available.

Prices are exact Decimal strings, with database numeric ordering and no floating-point conversion. No currency or payment confirmation is invented. etaMinutes is the saved quote, not a scheduled appointment. note and profilePhotoUrl may be null. Dates serialize as ISO strings. Provider ID is the provider's user ID, distinct from the bid ID; multiple bids from the same provider remain separate offers.

Provider fields come from explicit public projections. isVerified is ProviderProfile verification, not email verification or an added background-check claim. completedJobsCount is the persisted count. rating averages all stored provider ratings without invented defaults or rounding; unrated providers return average null/count 0. Aggregation is batched over unique providers on the selected page. verifiedSkills is an array of APPROVED category names ordered by category name then skill ID; pending/rejected skills and verification documents are excluded.

The response excludes provider email, phone, passwords, tokens, private coordinates, verification documents, private moderation details, commission or payout information and reviewer identities. A pending offer from a sanctioned provider carries the neutral `availability: "UNAVAILABLE"` indication defined by [Feature 6](Module-4.2-Service-Provider-Management/Feature-06-Provider-Account-Moderation.md). No distance, warranty, site-visit or appointment fields are synthesized.

For zero visible offers, offers is [] and total/totalPages are 0. For an out-of-range page, offers is [] while the real total/totalPages remain populated. Requested page and limit are retained in both cases.

Future frontend integration must reuse the existing UI, use stable bid/provider/request IDs internally, preserve Decimal price strings, handle nullable fields and separate historical status/context from hiring actions. No frontend integration, bid submission/acceptance, job creation or payment functionality is included here. Automated tests mock Prisma and do not establish live database contents or real PostgreSQL query performance.
