# Module 4.1 · Feature 1 · Customer Search, Listing, Details, and Activity History

## 1. Feature Overview

Staff can find a customer by name, email, or phone, open the account summary, and review the recorded request, bid, and job milestones for that customer.

## 2. Frontend Functionality

- Build a search input and a paginated results list showing name, email, and phone. Keep the results in an initial prompt state until the Admin enters at least two characters.
- Open the customer detail view from a result. Show the account verification flag, signup date, and profile photo when available.
- Show an activity timeline with event type, timestamp, source status, and the request reference. Page the timeline independently of search results. Use separate empty states for no matches and no recorded activity.

## 3. API Endpoints

Every endpoint below requires a valid Admin session cookie and `admin:access`, plus the permission in the table. These reads have no request body and require no CSRF header.

| Method | Path | Purpose | Permission | Path parameters | Query parameters |
| --- | --- | --- | --- | --- | --- |
| GET | `/api/admin/customers` | List matching customers | `customers:read` | None | `q` required, `page` optional |
| GET | `/api/admin/customers/:customerId` | Read one account summary | `customers:read` | `customerId` from a search result | None supported |
| GET | `/api/admin/customers/:customerId/activity` | Read one page of milestones | `customers:read` | `customerId` from a search result | `page` optional |

## 4. Request and Response Examples

`GET /api/admin/customers?q=amina&page=1` · 200

```json
{
  "customers": [
    {
      "id": "34a83960-a45f-4de2-9892-756067d290b1",
      "fullName": "Amina Khan",
      "email": "amina@example.test",
      "phone": "+923001234567"
    }
  ],
  "pagination": {
    "page": 1,
    "pageSize": 20,
    "hasNext": false
  }
}
```

`GET /api/admin/customers/34a83960-a45f-4de2-9892-756067d290b1` · 200

```json
{
  "customer": {
    "id": "34a83960-a45f-4de2-9892-756067d290b1",
    "fullName": "Amina Khan",
    "email": "amina@example.test",
    "phone": "+923001234567",
    "isVerified": true,
    "profilePhotoUrl": null,
    "createdAt": "2026-11-10T09:00:00.000Z"
  }
}
```

`GET /api/admin/customers/34a83960-a45f-4de2-9892-756067d290b1/activity?page=1` · 200

```json
{
  "activity": [
    {
      "type": "JOB_COMPLETED",
      "recordId": "job-123",
      "requestId": "request-456",
      "status": "COMPLETED",
      "timestamp": "2026-11-17T14:00:00.000Z"
    }
  ],
  "pagination": {
    "page": 1,
    "pageSize": 20,
    "hasNext": false
  }
}
```

Invalid search or activity pagination (400)

```json
{"error":{"code":"INVALID_SEARCH","message":"Enter 2 to 100 characters and a page from 1 to 1000."}}
```

```json
{"error":{"code":"INVALID_PAGE","message":"Page must be an integer from 1 to 1000."}}
```

Missing or expired session (401)

```json
{"error":{"code":"SESSION_REQUIRED","message":"Sign in required"}}
```

Missing permission (403)

```json
{"error":{"code":"FORBIDDEN","message":"Access denied"}}
```

Missing account or an ID belonging to a non-customer (404)

```json
{"error":{"code":"CUSTOMER_NOT_FOUND","message":"Customer not found."}}
```

| Status | Other error codes | Message |
| --- | --- | --- |
| 503 | `SEARCH_UNAVAILABLE` | Customer search is unavailable. |
| 503 | `CUSTOMER_DETAILS_UNAVAILABLE` | Customer details are unavailable. |
| 503 | `CUSTOMER_ACTIVITY_UNAVAILABLE` | Customer activity is unavailable. |

These read endpoints have no feature-specific conflict response.

## 5. Business Rules

- Search requires a single trimmed term of 2 to 100 characters. Control characters and extra query parameters are rejected. Name and email use case-insensitive substring matching. Phone uses a literal substring.
- Search results sort by case-insensitive name, then ID. Activity sorts by timestamp descending, then type and record ID. Both default to page 1, return up to 20 entries, and accept pages 1 to 1000. Use `hasNext` for pagination.
- Activity types are `REQUEST_CREATED`, `REQUEST_SUBMITTED`, `BID_CREATED`, `JOB_CONFIRMED`, `JOB_STARTED`, and `JOB_COMPLETED`. Events require a recorded timestamp. Each event’s `status` is the source record’s current status and can differ from its status when the event occurred. A request event uses the request ID for both `recordId` and `requestId`.

## 6. Frontend Integration Instructions

1. Use `credentials: "include"` for browser requests to the Admin API. Restore the session with `GET /api/admin/auth/session` and use its `permissions` and `csrfToken`. The session cookie is HttpOnly and SameSite=Strict. Serve the panel from the configured Admin origin in a same-site setup with the API. A mismatched supplied origin or a cross-site request can return `403 ORIGIN_DENIED`. Reads do not require the CSRF token.
2. Trim and encode `q` with `URLSearchParams`. Reset to page 1 when it changes and keep `q` on subsequent requests. Prevent older responses from replacing newer search results.
3. On selection, load details and page 1 of activity. Use `pagination.hasNext` to enable Next and show a dedicated empty state when an array is empty.
4. On 401 return to sign-in. On 403 show access denied. Show validation feedback for 400, an unavailable account for 404, and a retry option for 503. Refresh the detail or timeline by calling the corresponding read endpoint again.

## 7. Important Notes

The customer list requires a search term. The APIs expose account summaries and milestone metadata. There is no Admin endpoint here for full request contents, bid contents, moderation state, or moderation history. The verification flag describes the account and is independent of moderation. Manage moderation through [Feature 2](Feature-02-Customer-Account-Moderation.md).
