# Phase 4.4: customer repair-request workflow

## Customer experience

The existing state/actions and HTTP clients are retained. The page uses Fixly's navy/brand palette, responsive cards, accessible labels, focus states, alerts, and a three-step indicator: Repair Details, Add Media, Submit Request. Focus moves to the page heading after a confirmed step change.

Saved details are shown as a compact read-only summary. Request IDs are available only in expandable Request reference details. The normal media screen has no restart/edit-details action. A secondary restart action appears only for an expired request or an upload/creation outcome that prevents continuing safely.

Photo/video zones remain separate. Local previews can be removed before upload; they are not represented as already saved. Photo-only, video-only and combined selection are supported. Controls lock during critical operations. Confirmed upload advances to review/submission; confirmed submission advances to a success summary with Go to Dashboard. No link to the mock requests page or fabricated offers/providers is added.

## Preserved contracts

- GET /api/repair-requests/categories returns { categories }.
- POST /api/repair-requests/drafts sends categoryId, description, isComplexJob, isEmergency, emergencyType, serviceArea and detailedAddress; returns { message, draft }.
- POST /api/upload/:requestId/media uses multipart images and video; returns { success, data: { requestId, images, video } }.
- POST /api/repair-requests/:requestId/submit returns { message, alreadySubmitted, request }.

Authentication, canonical categories/IDs, saved-address choice, backend validation, media processing/storage and schemas are unchanged. No production backend code was modified.

## Validation and safety

Photos: JPG/JPEG/PNG, at most 10; video: one MP4 up to five minutes. Each file must be nonempty and at most 100 MiB (100 MB in the UI). Description/address limits and service areas retain the backend contract. The backend remains the final authority for actual media content and duration.

Progress is numeric only when Axios provides a finite total. Byte transfer reaching 100% means files were sent; it is not treated as persistence confirmation. Upload success requires the same request ID and expected media counts/URLs. Final success requires the same request ID, OPEN status and valid server-returned submission/deadline data.

Synchronous locks prevent in-flight duplicates and stale callbacks from repeating already-confirmed creation/upload/submission. Removal is local-only before upload and blocked during/after upload. No server deletion endpoint is invented.

## Known limitations

Draft retrieval/editing/resumption and media retrieval/reconciliation remain unsupported. The page gently warns customers to finish before leaving. A per-customer sessionStorage marker stores only stage/reference, not form contents or files; after an interruption the page explains that it cannot restore the earlier request. It never pretends to resume it.

An upload whose result cannot be confirmed is not automatically retried, and repeat upload to that request remains blocked. Customers can explicitly start a new request after acknowledging that an earlier request is not deleted. Some earlier files may already be stored. Expired requests cannot proceed. Unconfirmed final submission can retry the same ID using existing server behavior, without uploading files again.

## Executed checks

- Frontend: 64 passed, zero failed (29 repair workflow tests plus earlier authentication/profile/recovery regressions).
- Backend: 55 passed, zero failed, with database/email/Cloudinary mocked.
- Frontend production build, changed-file lint, syntax checks and Git whitespace checks passed.
- Full-project lint retains three pre-existing unused-variable errors in CustomerRequestsPage/CustomerHistoryPage. The existing bundle-size warning remains.
- Headless Chrome static previews inspected at 320px/390px mobile and 1280px desktop, using isolated mock HTTP data. These are presentation checks, not live end-to-end submission tests.
- No live database writes, Cloudinary uploads or emails were performed during this task. Actual native file selection, uploads and final persistence still require manual verification.

## Manual browser verification

1. Start the frontend/backend normally. Log in as a verified customer and open /repair-requests/new, optionally from a service/emergency tile.
2. Confirm step 1, the correct category context, editable selections, empty repair address until explicitly choosing a saved address, and validation for missing/invalid input.
3. Save valid details once. Confirm step 2, the read-only service/area/address/emergency summary, and a collapsed Request reference. Verify no prominent full ID, restart or edit-details action.
4. Try unsupported/empty/oversized photos, more than ten images, unsupported video and video longer than five minutes. Confirm useful errors and no upload request.
5. Select valid photos. Verify thumbnails/counts, remove a preview and confirm removal sends no HTTP request. Repeat with video-only and combined photo/video selections.
6. Upload using Upload & Continue. In Network, verify images/video multipart names, one POST despite repeated clicks, locked controls, progress where available and no submission action until upload is confirmed.
7. Confirm step 3 and saved-media confirmation. Submit once; verify one submit POST and loading feedback. Confirm the final success summary and Go to Dashboard action. Check persistence through the backend using approved development testing practices; do not infer it from static previews.
8. Simulate a dropped upload response only in a controlled development test. Confirm no false success, no automatic retry and no second upload to that request. Use the explicit restart option only if intended.
9. Simulate a failed final response; confirm no success screen. Retrying submission must use the same request ID without another media upload. Test a prepared expired request for expiry handling.
10. Refresh/leave an unfinished request, accepting the browser warning. Confirm clear interruption messaging without claimed restoration. Test keyboard tab/focus, expandable reference, screen-reader status announcements and 320–390px layouts.

Stop for manual verification before proceeding to another phase.
