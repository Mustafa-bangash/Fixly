# Profile management — Epic 2, Story 6

All URLs below assume the default port 5000. Every endpoint uses `requireAuth` and the authenticated `req.user.id`. Use the existing login cookie (`fixly_token`) or `Authorization: Bearer <valid token>`. Accounts must satisfy existing verification and token-version checks. All writes allow CUSTOMER and PROVIDER only. No client user ID is accepted.

## Endpoints

| Method | Full URL | Body | Success message |
| --- | --- | --- | --- |
| GET | http://localhost:5000/api/profile/me | None | Profile fetched successfully |
| PATCH | http://localhost:5000/api/profile/me | JSON fields below | Profile updated successfully |
| PATCH | http://localhost:5000/api/profile/me/photo | Multipart: one file named `photo`, no extra fields | Profile photo updated successfully |
| DELETE | http://localhost:5000/api/profile/me/photo | None | Profile photo removed successfully |

Every successful endpoint returns HTTP 200 with `{ "message": "<message above>", "profile": { ... } }`. GET retains its previous structure. All updates return the same public profile fields, including both relation keys (the unrelated relation is normally null). No password, session version, OTP or token fields are selected.

Example GET response (illustrative values):

```json
{
  "message": "Profile fetched successfully",
  "profile": {
    "id": "customer-id",
    "role": "CUSTOMER",
    "fullName": "Ali Khan",
    "email": "ali@example.com",
    "phone": "+923001234567",
    "isVerified": true,
    "profilePhotoUrl": null,
    "createdAt": "2026-10-27T00:00:00.000Z",
    "updatedAt": "2026-10-27T00:00:00.000Z",
    "customerProfile": {
      "savedAddressText": "Home, Karachi",
      "savedLatitude": 24.8607,
      "savedLongitude": 67.0011
    },
    "providerProfile": null
  }
}
```

PATCH JSON success returns this same profile object with changed fields/timestamp and message `Profile updated successfully`.
Photo upload success returns it with message `Profile photo updated successfully` and a Cloudinary `profilePhotoUrl`, for example `https://res.cloudinary.com/<cloud>/image/upload/f_auto,q_auto/fixly/profile-photos/<user-id>/<uuid>` (the SDK may append delivery analytics parameters).
Photo deletion success returns it with message `Profile photo removed successfully` and `profilePhotoUrl: null`. Deleting when no photo exists also succeeds.

For providers, `customerProfile` is normally null and `providerProfile` contains `bio`, `workingRadiusKm`, `isVerified`, `reliabilityScore`, `completedJobsCount`, `cancelledJobsCount`, `baseLatitude` and `baseLongitude`. Only bio and working radius can be changed here.

## JSON update contract

Send `Content-Type: application/json`. At least one supported field is required. Unspecified fields remain unchanged. Unknown/protected fields reject the entire update with 400, including IDs, email, role, password, verification flags, photo URL, scores, job counts and provider base coordinates.

Shared fields:

- `fullName`: string, at least 2 characters after trimming.
- `phone`: string matching signup's optional leading `+` followed by 10–15 digits; trimmed. Duplicate phone: 409.

Customer-only fields:

- `savedAddressText`: nonempty trimmed string, maximum 1000 characters, or null to clear the address text.
- `savedLatitude` and `savedLongitude`: must be supplied together, as finite JSON numbers in [-90,90] and [-180,180]. Both null clears coordinates. One null with one number is invalid.
- Address and coordinate clearing are independent; send all three as null to clear the entire saved location.

```json
{
  "fullName": "Ali Khan",
  "phone": "+923001234567",
  "savedAddressText": "Home, Karachi",
  "savedLatitude": 24.8607,
  "savedLongitude": 67.0011
}
```

```json
{
  "savedAddressText": null,
  "savedLatitude": null,
  "savedLongitude": null
}
```

Provider-only fields:

- `bio`: nonempty trimmed string up to 2000 characters, or null to clear.
- `workingRadiusKm`: integer from 1 through 100 kilometers. The existing Prisma field is Int, so fractions and null are rejected. No schema migration is needed.

```json
{
  "bio": "Experienced plumber serving Karachi.",
  "workingRadiusKm": 20
}
```

Cross-role fields return 403. Relation writes use nested upsert within the user update, allowing recovery of a missing optional relation while keeping shared and relation changes atomic.

## Photos and errors

Upload the original JPEG, PNG or WebP as a multipart file named `photo`. Let Thunder Client set the multipart boundary; do not manually set Content-Type. Limit: 5 MiB (5,242,880 bytes), static image, maximum 25 million decoded pixels. Sharp inspects the actual format and decodes the content. Filename/MIME declarations alone cannot bypass validation. Animated images are rejected. Original image bytes are uploaded; delivery uses `f_auto,q_auto`.

Uploads get unique IDs inside `fixly/profile-photos/<authenticated-user-id>/`. Public IDs are recovered only from recognized delivery URLs in the configured cloud and the authenticated user's namespace. Legacy, foreign-cloud, other-user and repair-media URLs are never deleted.

Replacement uploads first, conditionally saves the new URL, then deletes the old owned asset. Database failure cleans the newly uploaded asset. Concurrent photo changes return 409 rather than overwriting another change. DELETE clears the reference before attempting owned-asset deletion.

| Status | Meaning / example JSON |
| --- | --- |
| 400 | Invalid input: `{ "message": "Coordinates must be valid numbers or both null" }` |
| 400 | Unknown/protected field: `{ "message": "Unknown or protected profile field" }` |
| 400 | Unsupported/corrupt/animated photo: `{ "message": "Photo must be a valid, static JPEG, PNG, or WebP image" }` |
| 400 | Missing photo, wrong/multiple file fields, extra multipart fields |
| 401 | Missing/invalid/expired authentication or stale session (existing auth messages) |
| 403 | Cross-role fields or unsupported write role |
| 404 | `{ "message": "User not found" }` |
| 409 | `{ "message": "This phone number is already registered" }` |
| 409 | `{ "message": "Profile photo changed; please retry" }` |
| 413 | `{ "message": "Photo must not exceed 5 MiB" }` |
| 503 | Missing Cloudinary configuration: `{ "message": "Profile photo uploads are temporarily unavailable" }` |
| 502 | `{ "message": "Unable to upload profile photo" }` |
| 500 | Generic fetch/update failure, without raw Prisma/Cloudinary details |

## Thunder Client sequence

1. Start the backend using its existing development command. Log in with a verified CUSTOMER using the existing login endpoint. Preserve the cookie or supply a valid bearer token.
2. GET `http://localhost:5000/api/profile/me`. Confirm the customer relation and safe public fields.
3. PATCH the same URL with the customer JSON above, using an available phone number. Confirm 200 and trimmed saved fields. GET again to confirm persistence.
4. PATCH only `fullName`; confirm phone/address remain unchanged. Try a registered phone (409), `{}` (400), short name (400), invalid coordinates (400), only one coordinate (400), protected field (400), and `bio` as the customer (403).
5. PATCH the customer clearing example; confirm all saved-location fields become null.
6. Log in as a verified PROVIDER. GET their profile, then PATCH the provider example. Confirm updated relation and unchanged server-managed fields. Set `bio` to null. Try radius 0, 101, 1.5 and a string (400), and customer address fields (403).
7. PATCH `http://localhost:5000/api/profile/me/photo`, choose multipart/form-data, add one File field named `photo`, and select a JPEG, PNG or WebP under 5 MiB. Confirm 200 and open the returned Cloudinary URL.
8. Upload another photo through the same endpoint. Confirm the new URL loads and the old owned asset is removed from Cloudinary after successful replacement.
9. Try a GIF, text renamed to PNG, file over 5 MiB, two files, or an extra `id` field; confirm 400/413 and unchanged stored photo.
10. DELETE `http://localhost:5000/api/profile/me/photo` without a body. Confirm null URL; repeat to verify no-photo handling. Repeat the photo sequence as PROVIDER.
11. Remove authentication and verify all four endpoint/method combinations return 401. Try a client user ID in JSON/multipart (400); verify the other account remains unchanged.

## Automated verification and limits

Run from Backend:

```sh
node --import tsx --test test/profile.test.js
```

31 isolated tests passed. They exercise the real Express routes, auth middleware, controllers, services, Multer, Sharp, JWT and cookie parsing, with Prisma and Cloudinary mocked. Coverage includes public retrieval for both roles; shared and role-specific updates; validation/clearing; protected fields; duplicate phone; missing/invalid/expired/stale authentication; deleted accounts; JPEG/PNG/WebP; size/content/file-count checks; replacement/removal; ownership; concurrent-change conflict; failed upload, failed database write and failed cleanup.

Syntax checks and `git diff --check` passed. Backend startup passed on an ephemeral port with scheduled database-cleanup calls mocked. No lint configuration/script is available. Live PostgreSQL nested-write/uniqueness behavior and real Cloudinary upload, delivery and deletion still require the manual sequence above. Signup/OTP/recovery flows were not integration-tested; their implementation was not changed.

Cleanup limitation: the existing durable media retry queue requires a RepairRequest relation, so it cannot represent profile assets safely. No migration or unrelated-media records were introduced. Failed deletion logs the server-generated public ID and leaves the committed profile consistent; an operator must retry deletion after verifying the asset is no longer referenced. A process crash or ambiguous upload/DB network outcome can leave an orphan asset requiring reconciliation. Legacy/unrecognized photo references are cleared/replaced without deleting their assets. Automatic durable cleanup retries are not implemented.

No schema changes, destructive database commands, commits, pushes, branch switches or external asset mutations were performed during automated verification.


## Upload failure diagnosis (local configuration)

The inspected local environment did not configure `CLOUDINARY_CLOUD_NAME`, `CLOUDINARY_API_KEY`, or `CLOUDINARY_API_SECRET`. The SDK configuration presence check confirmed all three absent; no credential values were printed. These variable names already exist in `.env.example`.

Set valid values in Backend/.env (or inject them into the backend process environment) and restart the backend from Backend. Do not paste secrets into API requests or logs. Live uploads cannot succeed until configuration is supplied.

Previously, `changeMyProfilePhoto` caught the original Cloudinary error without logging it, attempted compensating deletion even when configuration was absent, and returned the generic upload message (502 in this implementation). The cleanup warning was a secondary failure. The new guard returns 503 before upload/deletion when required settings are missing. Cloudinary upload failures still return a safe 502. Logs identify configuration, upload, delivery URL generation, database update/reconciliation, or asset deletion operations, with classified errors and allowed error/status codes only; raw provider messages and query data are excluded.

Tests additionally cover missing configuration without upload/cleanup/database changes, delivery URL generation failure, and diagnostic redaction. Existing DB-failure and cleanup-outage tests remain passing. The real Cloudinary account has not been verified with valid credentials, so successful live upload/replacement/removal still requires the Thunder Client sequence above.


## Final customer review

Customer manual Thunder Client tests were reported passing by the user for retrieval, shared fields, saved address/GPS, photo upload/replacement/removal, protected fields and invalid GPS. Provider manual testing remains deferred; existing provider regression tests were run without changing provider business logic.

Review confirmed route-only endpoint wiring, dedicated multipart middleware, HTTP controllers, service-owned validation/Prisma/Cloudinary operations, authenticated-ID ownership, explicit update allowlists, safe public selections, P2002-to-409 mapping, paired coordinates and partial-update preservation. Photos retain original upload bytes and optimize at delivery time. No direct external uploads, database writes or cleanup operations were performed during this review.

One shared security defect was fixed: requireAuth logged raw unexpected error messages, potentially including Prisma connection/query information. It now logs only an allowlisted database/network code while preserving its generic 500 response. Added regression coverage verifies log/client redaction, original-byte preservation, genuinely concurrent photo replacements, safe behavior when reconciliation is unavailable, coordinate boundary/zero values and rejection of mixed invalid updates without partial persistence.

Final automated result: 31 passed, 0 failed, 0 skipped using `node --import tsx --test test/profile.test.js` from Backend. Prisma and Cloudinary were mocked. Syntax checks passed for app, profile modules, auth middleware and tests; `git diff --check` passed. No lint command is configured. The unrelated emailTest.js was inspected but not executed because it sends a real email and is outside this review.

Merge assessment: customer functionality is suitable for merging into development with the cleanup limitations tracked. This is not production-readiness approval or a sign-off on provider manual testing. Failed Cloudinary deletion and process termination between upload, database update and cleanup can leave orphan assets. There is no durable photo cleanup queue; logs need operational retention/manual reconciliation, and retrying deletion must first verify the asset is not currently referenced. Unknown/legacy URLs are intentionally retained. Real database error/transaction semantics are represented by mocks rather than fault-injected PostgreSQL integration tests. No schema/configuration changes, commits or pushes were made.


## Provider skill selection

Send the complete set of skill category IDs in `skillCategoryIds` or use the legacy exact-name `skills` field. Send only one field. See the [service catalog contract](Module-4.3-Service-and-Category-Management/Feature-01-Service-Category-and-Subcategory-Management.md) for retained unavailable skills and selection errors.
Deselection hides a skill from active profile lists and eligibility and cancels
any scheduled assessment atomically. Selecting it again restores the same skill ID,
decision and review metadata. A pending skill reactivated after final approval
requires a fresh skill assessment. Removing the last approved skill retains
professional verification. Send an empty array to deselect all skills. See [Module 4.2 Feature 4](Module-4.2-Service-Provider-Management/Feature-04-Provider-Skill-and-Final-Approval.md)
for review rules and the provider verification status response.
