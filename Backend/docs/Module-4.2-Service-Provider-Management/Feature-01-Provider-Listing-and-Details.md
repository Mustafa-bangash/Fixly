# Module 4.2 · Feature 1 · Provider Listing, Details, and Document Preview

## 1. Feature Overview

Staff can browse and search providers, view profiles and submitted skills, and securely preview identity documents that belong to the selected provider.

Provider bids, bookings and activity summaries require providers:activity:read. The inclusive Karachi date filters and audited reporting endpoints are described in [Feature 05](Feature-05-Provider-Activity-Monitoring.md).

## 2. Frontend Functionality

- Show provider name, service city, verification flag, and account creation date. Support browsing before a search term is entered.
- In details, show contact information, profile photo, bio, service city, service areas, working radius, email verification, and provider verification. Use separate labels for the two verification flags.
- Show submitted skills by category with their verification status and review time. Show submitted documents with type, status, review time, and correction reason when applicable.
- Provide a preview button for staff with `providers:documents:read`. Missing or unsupported formats can be shown as unavailable. Use the preview response to handle any remaining unsupported or unavailable files.

## 3. API Endpoints

Every endpoint below requires a valid Admin session cookie and `admin:access`, plus the permission in the table. These reads have no request body and require no CSRF header.

| Method | Path | Purpose | Permission | Path parameters | Query parameters |
| --- | --- | --- | --- | --- | --- |
| GET | `/api/admin/providers` | Browse or search providers | `providers:read` | None | `q` and `page` optional |
| GET | `/api/admin/providers/:providerId` | Read profile, skills, and document metadata | `providers:read` | `providerId` | None supported |
| GET | `/api/admin/providers/:providerId/documents/:documentId/preview` | Stream the document for display | `providers:documents:read` | `providerId`, `documentId` from details | None supported |

Provider and document IDs must be UUID-shaped. `HEAD` on the preview path follows the same authorization and preview checks and returns headers without the body.

## 4. Request and Response Examples

`GET /api/admin/providers?page=1` · 200

```json
{
  "providers": [
    {
      "id": "50bc6769-3998-42dd-8c4a-18a940f18c50",
      "fullName": "Bilal Ahmed",
      "serviceCity": "Lahore",
      "isVerified": false,
      "createdAt": "2026-11-10T09:00:00.000Z"
    }
  ],
  "pagination": {
    "page": 1,
    "pageSize": 20,
    "hasNext": false
  }
}
```

`GET /api/admin/providers/50bc6769-3998-42dd-8c4a-18a940f18c50` · 200

```json
{
  "provider": {
    "id": "50bc6769-3998-42dd-8c4a-18a940f18c50",
    "fullName": "Bilal Ahmed",
    "serviceCity": "Lahore",
    "isVerified": false,
    "createdAt": "2026-11-10T09:00:00.000Z",
    "email": "bilal@example.test",
    "phone": "+923001234568",
    "profilePhotoUrl": "https://example.test/photo.jpg",
    "emailVerified": true,
    "bio": null,
    "serviceAreas": [
      "Gulberg"
    ],
    "workingRadiusKm": 10,
    "skills": [
      {
        "id": "db6ad018-247d-4a5a-a43d-20c4c738528e",
        "categoryId": "electrical",
        "categoryName": "Electrical",
        "verificationStatus": "APPROVED",
        "reviewedAt": null
      }
    ],
    "documents": [
      {
        "id": "98d3db62-d0f9-4c17-a426-c2fb84a45c63",
        "documentType": "CNIC_FRONT",
        "status": "PENDING",
        "format": "jpg",
        "reviewedAt": null,
        "correctionReason": null,
        "updatedAt": "2026-11-21T08:30:00+00:00"
      }
    ]
  }
}
```

`GET /api/admin/providers/50bc6769-3998-42dd-8c4a-18a940f18c50/documents/98d3db62-d0f9-4c17-a426-c2fb84a45c63/preview` · 200

The body contains file bytes. Supported response types are `image/jpeg`, `image/png`, and `application/pdf`. The response uses `Content-Disposition: inline` and `Cache-Control: no-store`.

Invalid list query or malformed path ID (400)

```json
{"error":{"code":"INVALID_SEARCH","message":"Use a search term of 2 to 100 characters and a page from 1 to 1000."}}
```

```json
{"error":{"code":"INVALID_ID","message":"Invalid provider or document ID."}}
```

Missing or expired session (401)

```json
{"error":{"code":"SESSION_REQUIRED","message":"Sign in required"}}
```

Missing permission (403)

```json
{"error":{"code":"FORBIDDEN","message":"Access denied"}}
```

Unsupported or missing preview format (409)

```json
{"error":{"code":"PREVIEW_UNAVAILABLE","message":"This document has no supported preview."}}
```

| Status | Other error codes | Message |
| --- | --- | --- |
| 404 | `PROVIDER_NOT_FOUND` | Provider not found. |
| 404 | `DOCUMENT_NOT_FOUND` | Document not found. |
| 502 | `PREVIEW_FETCH_FAILED` | Document preview is temporarily unavailable. |
| 503 | `PROVIDER_READ_UNAVAILABLE` | Provider review is unavailable. |

## 5. Business Rules

- Omit `q` to browse. If supplied, send one trimmed term of 2 to 100 characters, without control characters. Name and email match case-insensitive substrings. Phone matches a literal substring. The list rejects extra query parameters.
- The list sorts by case-insensitive name, then ID. It defaults to page 1, returns up to 20 providers, accepts pages 1 to 1000, and exposes `hasNext`.
- Skill statuses are `PENDING`, `APPROVED`, and `REJECTED`. Document statuses are `PENDING`, `APPROVED`, and `CORRECTION_REQUIRED`. Document types are `CNIC_FRONT`, `CNIC_BACK`, and `POLICE_VERIFICATION_CERTIFICATE`.
- The preview uses both IDs. A document belonging to a different provider returns `DOCUMENT_NOT_FOUND`. The preview permission is independent of provider list and detail access.

## 6. Frontend Integration Instructions

1. Use `credentials: "include"` for browser requests to the Admin API. Restore the session with `GET /api/admin/auth/session` and use its `permissions` and `csrfToken`. The session cookie is HttpOnly and SameSite=Strict. Serve the panel from the configured Admin origin in a same-site setup with the API. A mismatched supplied origin or a cross-site request can return `403 ORIGIN_DENIED`. Reads do not require the CSRF token.
2. Load page 1 on entry, omit empty `q`, and reset pagination when the search changes. Use the result’s ID to fetch details.
3. Fetch previews with credentials. Check the status before calling `response.blob()`. Render JPEG or PNG in an image viewer and PDF in a PDF viewer. For an object URL, revoke it when the preview closes or changes. Keep document previews out of persistent browser storage.
4. Parse JSON errors on non-success responses. On 401 prompt for sign-in. On 403 show access denied. On 404 refresh the selected detail if the document changed. On 409 show that a preview is unavailable. On 502 or 503 allow retry. Treat a failed media stream as a preview load failure.

## 7. Important Notes

A provider can have empty `skills` and `documents` arrays. Nullable profile and document fields should render as unavailable. Admin details expose neither raw asset references nor signed document URLs. Document approval and correction use [Feature 2](Feature-02-Provider-Document-Review.md). Individual skill reviews use [Feature 4](Feature-04-Provider-Skill-and-Final-Approval.md).


## Feature 4 integration

Provider details list active skills only and include the skill review revision, rejection reason and assessment requirement used by [Feature 4](Feature-04-Provider-Skill-and-Final-Approval.md).

For assessment status, load the skill assessment endpoint separately. It can return a cancelled appointment for a removed skill whose ID is already known.

Use the separate [Feature 6 moderation endpoint](Feature-06-Provider-Account-Moderation.md) for account state, revision and history. The moderation read permission governs access to those endpoints.
