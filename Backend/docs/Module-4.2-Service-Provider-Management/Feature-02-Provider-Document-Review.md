# Module 4.2 · Feature 2 · Provider Document Review and Upload Unblocking

## 1. Feature Overview

Staff can approve a pending identity document or request a clearer or corrected submission. Three correction requests in one provider’s active cycle block all verification uploads. An authorized Admin can unblock uploads, and authorized staff can read the permanent review history.

## 2. Frontend Functionality

- Show **Approve** and **Request correction** for `PENDING` documents to staff with `providers:documents:review`. Confirm approval and require a reason for corrections. Disable both actions during submission. Remove the review actions once the document has been reviewed.
- Offer **Unblock uploads** to staff with `providers:documents:unblock` and require a reason. The Admin read payloads omit the current block flag and correction count. If the flag is unknown, confirm the action and handle an already-unblocked response. Where the state is known, disable unblocking when it is false.
- Show the paginated audit timeline to staff with `providers:documents:audit:read`. Display action, reason, optional document reference, staff email, and time. Handle an empty history and historical records for documents whose current state has changed.

## 3. API Endpoints

### Admin APIs

Every Admin endpoint below requires a valid Admin session cookie and `admin:access`, plus the permission in the table. Writes also require the configured Admin `Origin` and the session’s `X-CSRF-Token`. The browser supplies `Origin`. Send JSON bodies with `Content-Type: application/json`.

| Method | Path | Purpose | Permission | Path parameters | Query | Body |
| --- | --- | --- | --- | --- | --- | --- |
| PATCH | `/api/admin/providers/:providerId/documents/:documentId/approve` | Approve a pending document | `providers:documents:review` | `providerId`, `documentId` | None | None |
| PATCH | `/api/admin/providers/:providerId/documents/:documentId/request-correction` | Request a correction for a pending document | `providers:documents:review` | `providerId`, `documentId` | None | JSON `{ "reason": "…" }` |
| POST | `/api/admin/providers/:providerId/document-uploads/unblock` | Unblock uploads and reset the active count | `providers:documents:unblock` | `providerId` | None | JSON `{ "reason": "…" }` |
| GET | `/api/admin/providers/:providerId/document-review-history` | Read one page of audit history | `providers:documents:audit:read` | `providerId` | Optional `page` | None |

IDs must be UUID-shaped. The audit GET does not need a CSRF header.

### Provider-facing APIs

These endpoints use the marketplace `fixly_token` cookie or a valid bearer token and require the `PROVIDER` role. They operate on the authenticated provider.

| Method | Path | Purpose | Path parameters | Query | Body |
| --- | --- | --- | --- | --- | --- |
| GET | `/api/technician/me/verification-status` | Read own documents, verification state, and interview | None | None | None |
| POST | `/api/technician/me/documents/:documentType` | Submit or replace an eligible document | `documentType` from the supported types | None | Multipart with one `document` file |

## 4. Request and Response Examples

### Admin APIs

`PATCH /api/admin/providers/50bc6769-3998-42dd-8c4a-18a940f18c50/documents/98d3db62-d0f9-4c17-a426-c2fb84a45c63/approve` · 200, no request body

```json
{"status":"APPROVED"}
```

`PATCH /api/admin/providers/50bc6769-3998-42dd-8c4a-18a940f18c50/documents/98d3db62-d0f9-4c17-a426-c2fb84a45c63/request-correction`

```json
{"reason":"Please upload a clearer image of the front of your CNIC."}
```

Success (200)

```json
{"status":"CORRECTION_REQUIRED"}
```

`POST /api/admin/providers/50bc6769-3998-42dd-8c4a-18a940f18c50/document-uploads/unblock`

```json
{"reason":"Fixly Support confirmed the provider can retry."}
```

Success (200)

```json
{"activeCorrectionCount":0,"documentUploadsBlocked":false}
```

`GET /api/admin/providers/50bc6769-3998-42dd-8c4a-18a940f18c50/document-review-history?page=1` · 200

```json
{
  "history": [
    {
      "id": "21072d16-c0bc-48fd-aed3-854033f60248",
      "documentId": "98d3db62-d0f9-4c17-a426-c2fb84a45c63",
      "action": "CORRECTION_REQUESTED",
      "reason": "Please upload a clearer image of the front of your CNIC.",
      "adminStaffId": "5ac5003a-85f5-44fe-b29e-42806d554f98",
      "adminEmail": "reviewer@example.test",
      "createdAt": "2026-11-21T09:00:00.000Z"
    }
  ],
  "pagination": {
    "page": 1,
    "pageSize": 20,
    "hasNext": false
  }
}
```

Missing or invalid reason (400)

```json
{"error":{"code":"INVALID_REASON","message":"Enter a reason."}}
```

Review attempted on a document that is already reviewed (409)

```json
{"error":{"code":"DOCUMENT_NOT_PENDING","message":"Only pending documents can be reviewed."}}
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
| 400 | `INVALID_ID` | Invalid provider or document ID. |
| 400 | `INVALID_PAGE` | Use a page from 1 to 1000. |
| 404 | `PROVIDER_NOT_FOUND` | Provider not found. |
| 404 | `DOCUMENT_NOT_FOUND` | Document not found. |
| 409 | `DOCUMENT_UPLOADS_BLOCKED` | Document uploads are already blocked. |
| 409 | `DOCUMENT_UPLOADS_NOT_BLOCKED` | Document uploads are already unblocked. |
| 503 | `PROVIDER_DOCUMENT_REVIEW_UNAVAILABLE` | Provider review is unavailable. |

### Provider-facing APIs

`GET /api/technician/me/verification-status` · 200

```json
{
  "message": "Verification status retrieved successfully",
  "verification": {
    "documents": [
      {
        "documentType": "CNIC_FRONT",
        "status": "CORRECTION_REQUIRED",
        "reviewedAt": "2026-11-21T09:00:00.000Z",
        "format": "jpg",
        "correctionReason": "Please upload a clearer image of the front of your CNIC.",
        "previewUrl": "https://example.test/signed-document-preview"
      }
    ],
    "verificationState": {
      "activeCorrectionCount": 1,
      "correctionLimit": 3,
      "documentUploadsBlocked": false
    },
    "interview": null
  }
}
```

`POST /api/technician/me/documents/CNIC_FRONT` · 200 after sending a multipart file

```json
{
  "message": "Verification document uploaded successfully",
  "document": {
    "id": "98d3db62-d0f9-4c17-a426-c2fb84a45c63",
    "documentType": "CNIC_FRONT",
    "status": "PENDING",
    "createdAt": "2026-11-21T08:30:00.000Z",
    "updatedAt": "2026-11-21T10:00:00.000Z"
  }
}
```

Blocked upload (409)

```json
{"message":"Document uploads are temporarily blocked after three correction requests. Please contact Fixly Support through WhatsApp or email."}
```

Approved document replacement (409)

```json
{"message":"This document has already been approved and cannot be replaced without Admin authorization."}
```

Missing marketplace authentication (401) and wrong marketplace role (403)

```json
{"message":"Authentication required"}
```

```json
{"message":"You do not have permission to perform this action"}
```

Invalid upload content (400)

```json
{"message":"Only valid JPEG, PNG or PDF documents are allowed"}
```

| Status | Other provider responses |
| --- | --- |
| 400 | Invalid verification document type |
| 400 | Please select a document to upload |
| 400 | Upload one document file at a time |
| 404 | Technician profile not found |
| 413 | Document must not exceed 10 MiB |
| 500 | Unable to upload verification document |
| 500 | Unable to retrieve verification status |

## 5. Business Rules

- Approval and correction require a `PENDING` document owned by the provider in the path. Approval sets `APPROVED` and clears the correction reason. A correction sets `CORRECTION_REQUIRED` and stores the reason. Both record a review timestamp and actor.
- Correction and unblock reasons are trimmed and must be nonempty strings without a NUL character. The Admin JSON body limit is 16 KiB.
- Each successful correction adds one to the provider-wide count, even when successive corrections concern the same document type after replacement. Approval and replacement do not reset the count. The third correction blocks every supported type, including first-time uploads. Further corrections while blocked fail. Approval of a pending document remains available.
- Unblocking a blocked provider resets the count to zero and keeps document statuses and past audit entries. Historical `REJECTED` documents appear as `CORRECTION_REQUIRED` and do not count toward the limit.
- When unblocked, providers can submit a new document or replace a `PENDING` or `CORRECTION_REQUIRED` document. A replacement returns to `PENDING`, clears the reason and review metadata, and keeps audit history. The normal upload API does not replace approved documents. Supported types are `CNIC_FRONT`, `CNIC_BACK`, and `POLICE_VERIFICATION_CERTIFICATE`. Uploads accept one valid JPEG, PNG, or PDF up to 10 MiB.
- Audit actions are `DOCUMENT_APPROVED`, `CORRECTION_REQUESTED`, and `UPLOADS_UNBLOCKED`. Approval has `reason: null`. Unblocking has `documentId: null`. Pages default to 1, contain up to 20 records, and accept pages 1 through 1000. Records sort newest first, then descending audit ID for ties.

## 6. Frontend Integration Instructions

1. Use `credentials: "include"` for browser requests to the Admin API. Restore the session with `GET /api/admin/auth/session` and use its `permissions` and `csrfToken`. The session cookie is HttpOnly and SameSite=Strict. Serve the panel from the configured Admin origin in a same-site setup with the API. A mismatched supplied origin or a cross-site request can return `403 ORIGIN_DENIED`. Use the specific permission for each action and send `X-CSRF-Token` on writes.
2. Load [provider details and preview](Feature-01-Provider-Listing-and-Details.md), and take IDs from the returned provider and document. Send only the reason for correction or unblocking. Approval requires no body.
3. On success, refresh provider details and reset audit history to page 1 if the Admin can read it. Use the unblock response to update local state. Review responses contain only `status`, so the UI cannot infer a confirmed current count or block flag from them.
4. On 409 show the specific message and refresh the relevant data. A changed document may have been reviewed by someone else. Show validation errors in the reason form, reauthenticate on 401, distinguish 403 reasons by error code, and allow retry for 503.
5. In the provider app, read `verification.verificationState` to disable uploads globally when blocked. Also disable replacement for approved documents. Refresh verification after upload or an upload conflict. With `FormData`, let the browser set the multipart content type and boundary.

## 7. Important Notes

**Provider API contract change:** Replace reads of `rejectionReason` with `correctionReason`. For `PENDING` or `APPROVED`, `correctionReason` is null. Historical or current corrections can carry a reason and a real review timestamp. The state defaults to count 0 and unblocked. `previewUrl` is signed for five minutes and can be null. The interview remains null or an object with `status`, `scheduledAt`, and `meetingUrl`.

Admin audit identity comes from the authenticated session and staff record. Send no actor or status fields. Audit records have no edit or delete endpoints and are never part of the provider response. The Admin API has no dedicated current verification state read, document rejection action, or approved-document replacement workflow.

[Feature 3 provider interviews](Feature-03-Provider-Interview-Management.md) uses the approved document statuses and upload block state as scheduling prerequisites. Interview writes share the candidate profile lock with document review and upload persistence. The Admin interview API requires a revision for rescheduling and recording results. The candidate verification response continues to expose only status, appointment time and meeting link for an existing interview.


## Feature 4 integration

[Feature 4](Feature-04-Provider-Skill-and-Final-Approval.md) uses the same approved required documents and upload block state for skill and final approval. Original interview and additional assessment scheduling use the same document gate. The verification response exposes original interview and skill assessment states separately.
