# Module 4.1 · Feature 2 · Customer Account Moderation

## 1. Feature Overview

Staff can restrict or restore selected marketplace actions, or suspend or restore sign-in and authenticated access. Each action requires a reason. Restriction and suspension are separate flags.

## 2. Frontend Functionality

- Offer **Restrict** and **Unrestrict** to staff with `customers:restrict`. Offer **Suspend** and **Unsuspend** to staff with `customers:suspend`.
- Confirm the target account and action in a dialog with a required reason field. Disable submission for invalid reasons and while a request is in progress.
- When the current flags are known from an action response, display both and enable the applicable action for each flag. On a fresh page, the list and detail APIs leave both flags unknown. Keep authorized actions available with explicit confirmation until the API returns state. Avoid assuming a missing flag is false.

## 3. API Endpoints

Every Admin endpoint below requires a valid Admin session cookie and `admin:access`, plus the permission in the table. Writes also require the configured Admin `Origin` and the session’s `X-CSRF-Token`. The browser supplies `Origin`. Send JSON bodies with `Content-Type: application/json`.

Every endpoint takes the selected `customerId` in the path and has no supported query parameters. The body must contain only the `reason` string.

| Method | Path | Purpose | Permission |
| --- | --- | --- | --- |
| POST | `/api/admin/customers/:customerId/restrict` | Set `restricted` to true | `customers:restrict` |
| POST | `/api/admin/customers/:customerId/unrestrict` | Set `restricted` to false | `customers:restrict` |
| POST | `/api/admin/customers/:customerId/suspend` | Set `suspended` to true | `customers:suspend` |
| POST | `/api/admin/customers/:customerId/unsuspend` | Set `suspended` to false | `customers:suspend` |

## 4. Request and Response Examples

`POST /api/admin/customers/34a83960-a45f-4de2-9892-756067d290b1/restrict`

```json
{"reason":"Repeated misuse of the service request flow."}
```

Successful change (200)

```json
{
  "customerId": "34a83960-a45f-4de2-9892-756067d290b1",
  "changed": true,
  "state": {
    "restricted": true,
    "suspended": false
  }
}
```

Repeating the same action when the flag already matches (200)

```json
{
  "customerId": "34a83960-a45f-4de2-9892-756067d290b1",
  "changed": false,
  "state": {
    "restricted": true,
    "suspended": false
  }
}
```

Invalid reason (400)

```json
{"error":{"code":"INVALID_REASON","message":"Enter a reason from 3 to 1000 characters."}}
```

Missing or expired session (401)

```json
{"error":{"code":"SESSION_REQUIRED","message":"Sign in required"}}
```

Missing permission (403)

```json
{"error":{"code":"FORBIDDEN","message":"Access denied"}}
```

Origin or CSRF verification failure (403)

```json
{"error":{"code":"ORIGIN_DENIED","message":"Request origin is not allowed"}}
```

```json
{"error":{"code":"CSRF_DENIED","message":"Request could not be verified"}}
```

| Status | Other error codes | Message |
| --- | --- | --- |
| 400 | `INVALID_CUSTOMER_ID` | Invalid customer ID. |
| 404 | `CUSTOMER_NOT_FOUND` | Customer not found. |
| 415 | `INVALID_CONTENT_TYPE` | Use application/json. |
| 503 | `MODERATION_UNAVAILABLE` | Customer moderation is unavailable. |

A repeated action returns the no-change response above. There is no feature-specific 409 response.

## 5. Business Rules

- The reason is trimmed, must contain 3 to 1000 characters, and cannot contain embedded ASCII control characters or DEL. Extra body fields are rejected. The ID must be 1 to 128 characters, start with an ASCII letter or digit, and contain only letters, digits, underscores, or hyphens.
- Restriction blocks opening new service requests and accepting bids. Suspension blocks sign-in and authenticated customer access and invalidates existing sessions. The customer must sign in again after suspension is lifted.
- Each action changes only its own flag. Unrestricting a suspended account leaves it suspended. Unsuspending a restricted account leaves its request and bid restrictions in place.
- A state change records the action and queues a customer notice. Repeated actions produce no new event or notice.

## 6. Frontend Integration Instructions

1. Use `credentials: "include"` for browser requests to the Admin API. Restore the session with `GET /api/admin/auth/session` and use its `permissions` and `csrfToken`. The session cookie is HttpOnly and SameSite=Strict. Serve the panel from the configured Admin origin in a same-site setup with the API. A mismatched supplied origin or a cross-site request can return `403 ORIGIN_DENIED`. Gate each action by its own permission.
2. From the detail view, open the reason form, submit the target ID in the path, and send `X-CSRF-Token` with the value from the session response. Send only `{ "reason": "…" }` as JSON.
3. On 200, update both local badges from `state`. Use `changed` to distinguish an update from an already-matching state. If refreshing customer details, retain the returned moderation flags separately because the detail payload omits them.
4. On 400 keep the reason form open and display the validation message. On 401 prompt for sign-in. On 403 distinguish permission, origin, and CSRF failures by `error.code`. On 404 indicate the selected account is unavailable. On 503 keep the prior UI state and allow a retry.

## 7. Important Notes

The reason is recorded for internal moderation. Customer notices use standard wording, and the synchronous response does not confirm email delivery. There is no moderation status or moderation-history read endpoint in this feature. Customer lookup uses [Feature 1](Feature-01-Customer-Search-and-Details.md).
