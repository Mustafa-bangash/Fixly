# Complaint submission interfaces — Increment 2

Implemented 11 December 2026 on `feature/complaint-submission-interfaces`, verified by reading `.git/HEAD`. No Git commands were executed.

## Delivered interfaces

Both authenticated portals now have a dedicated **Submit a complaint** page:

- Customer: `/complaints/new` under the existing CustomerOnlyRoute.
- Provider: `/provider/complaints/new` under the existing ProviderOnlyRoute.
- Desktop profile menus and mobile navigation provide general complaint access.
- Booking lists/details/tracking, customer offer cards, provider bid lists/details and active conversation headers provide contextual links. Links preselect a source through `?type=BOOKING|BID|CONVERSATION&id=<UUID>`; they never establish authorization themselves.

The shared [ComplaintForm](../../Frontend/Fixly-Client/src/components/complaints/ComplaintForm.jsx) offers platform, booking, bid and conversation contexts. Categories come from the role-filtered backend metadata and are further filtered by context. No user-ID entry, reported-user picker or client-supplied lifecycle state is introduced. General platform complaints have no interaction or reported-user ID.

Interaction options use server-verified eligibility and bounded pagination. A deep link is looked up through the same scoped endpoint, including when its source is not on the first list page. Ineligible/foreign/empty-conversation links cannot enable submission; the form explains the empty state and lets the user choose another interaction or platform context. Historical completed/closed interactions remain eligible under the backend's existing rules.

The form requires a description, limits it to 1000 characters, rejects whitespace-only/NUL descriptions, and shows a character count. Up to five optional JPEG/PNG/WebP files of 5 MB each can be selected, previewed and removed. The existing camera-capture component is reused. Preview object URLs are revoked when photos change or unmount. The backend remains responsible for decoded image validation, metadata stripping and private storage.

The interface includes loading/empty/retry states, accessible labels and legends, required fields, descriptive help, live success feedback, error alerts, disabled in-flight controls and responsive layouts. Privacy copy explains that the reported user cannot see the complaint and is not notified, that submissions cannot be edited, and that complaints do not change marketplace business states. A receipt displays the case reference; replayed receipts are distinguished from new submissions, including an earlier withdrawn complaint.

No unified complaint dashboard, history/withdrawal interface, Admin UI, notification delivery or case messaging is implemented.

## API integration and essential backend addition

[complaintApi.js](../../Frontend/Fixly-Client/src/api/complaintApi.js) uses the existing authenticated Axios instance and `bookingApi.evidenceRequest` helper. It does not use public request-media uploads.

| API | Use |
| --- | --- |
| GET `/api/complaints/categories` | Role-appropriate category codes and supported contexts. |
| GET `/api/complaints/interactions` | New read-only, authenticated eligible-source picker, described below. |
| POST `/api/complaints` | Existing JSON submission without photos, or multipart with category, description, JSON context and repeated `photos`. Multipart clears the JSON content-type default so the browser supplies its boundary. UUID Idempotency-Key accompanies both transports. |

The new picker was necessary because the existing complaint API had no eligible-source listing, and normal booking/bid/chat feeds have different lifecycle/discovery restrictions. It adds only a service function and GET route; **no schema changes or migrations** are needed.

Picker query: required/optional `type` (BOOKING default, BID or CONVERSATION), `page` (default 1, 1–100000), `limit` (default 20, max 50), optional UUID `id` for a contextual lookup. Unknown fields and invalid values return 400. Response:

```json
{"interactions":[{"type":"BID","id":"<UUID>","label":"<request description, max 120 characters>","otherPartyName":"<name>","occurredAt":"<UTC ISO instant>"}],"page":1,"limit":20,"hasMore":false}
```

The SQL query checks persisted participant ownership, booking/request/accepted-bid alignment and conversation proof (a bid or counterparty-authored message), matching the create rules. It does not filter by current operational eligibility or warranty expiry. Foreign sources return an empty list. Stable date/id ordering and a limit-plus-one query support pagination. Existing auth and transactional session revalidation apply. Responses inherit `Cache-Control: private, no-store`.

Only source ID, type, truncated request description, counterparty name and source date are returned. No complaint existence/status, messages, addresses, coordinates, evidence, payments or dispute information are exposed. Creating a complaint still independently revalidates ownership and eligibility transactionally; a picker result is not a capability.

## Retry and privacy controls

- Immediate in-flight protection prevents repeated clicks before React rerenders. One attempt uses one UUID; unchanged retries retain it.
- Network failures, 5xx and 409 conflicts leave the form locked to preserve the payload and offer **Retry same submission**. Duplicate/in-progress conflicts explain that another active complaint/upload may exist. No automatic retry loop or new-key retry is used.
- A SHA-256 fingerprint of normalized fields and original photo bytes associates uncertain attempts with their keys. Per-user retry mappings persist in sessionStorage for the current tab; only opaque fingerprints and UUIDs are saved, never descriptions, filenames or images. Storage failures fall back to in-memory retry identity.
- Reloaded retries require the same context, category, trimmed description and original files **in the same order**. Changing or recapturing photos changes the payload. This is recovery metadata, not a draft store. A new tab, cleared/disabled storage, lost files or a changed payload cannot guarantee recovery of an uncertain platform submission. Do not blindly recreate an uncertain submission in those cases.
- Definitive non-409 4xx failures permit corrections. Confirmed success clears the retry mapping. Unmount/cancellation before a confirmed receipt retains it. A beforeunload warning is installed while submitting or awaiting an uncertain result; it does not intercept every SPA navigation.
- No backend authorization, duplicate index, account restriction or idempotency rule is weakened. The client never chooses the reported user. No complaint events are sent through sockets/chat, and no notification records are written by this increment.
- Descriptions and labels render as plain React text. Nothing is placed in query strings except source type/ID. No draft content is logged or persisted. Browser previews use local blob URLs; private server evidence is handled only by the existing backend.

Existing booking/payment/warranty/review/dispute/account workflows are preserved. The picker is read-only and no migration or development database modification was performed. Server instants stay UTC; this form does not display scheduling or lifecycle dates.

## Verification

Targeted checks on 11 December 2026:

| Check | Result |
| --- | --- |
| New frontend form/policy/transport tests | 13 passed: context/role filtering, ineligible deep links, pagination, field limits, evidence validation/removal, preview cleanup, receipt, loading errors, duplicate/unknown retries, same-key/file replay, immediate double-click protection, opaque session recovery, guarded routes/entry points, JSON/multipart headers and existing evidence helper. |
| Existing booking suite | 45 passed. |
| Existing customer-request suite | 57 passed. |
| Existing messaging suite | 50 passed. |
| Existing avatar-menu suite | 4 passed. |
| Existing Header suite | 9 passed, **1 pre-existing failure**: “Messages navigation keeps its destination but the unsupported unread dot is hidden”. A temporary test fixture removing only the two new complaint menu links reproduces the same failure; no unrelated Header behavior/test was changed. |
| Real PostgreSQL complaint suite | 14 passed on a fresh disposable PostgreSQL 18 database at port 55442, including picker ownership for both roles, equivalent source lookups, foreign-source exclusion, filters/pagination, conversation proof and prior complaint lifecycle/security regressions. All 48 existing migrations deployed to that disposable database. |
| Changed-file lint | Frontend and backend checks passed, including the updated test loaders. |
| Frontend production build | Passed; Vite reports the existing large-chunk warning. No bundle-splitting changes were added. |

Existing source-transform test loaders were updated to resolve the actual shared ComplaintLink component. The messaging layout assertion was updated for intentional responsive wrapping; its request navigation behavior remains intact. No unrelated full regression suite was run.

Reproduce frontend checks from `Frontend/Fixly-Client` with `node --test --test-concurrency=1 test/complaints.test.js test/complaintApi.test.js`, plus the targeted existing files above. Run `npm run build` for the production bundle. Backend picker checks use `FIXLY_COMPLAINT_TEST_DATABASE_URL` with a guarded disposable `fixly_complaint_test_*` database and the existing `complaintPolicy.test.js`/`complaintDatabase.test.js` files. Never point those tests at development/production.

## Deferred manual acceptance and limitations

Browser/device acceptance has not been performed. Check both roles at phone and desktop widths, keyboard/screen-reader labels and focus, contextual navigation, empty/foreign links, photo selection/camera/preview/removal, slow uploads, lost responses and same-tab retry with the same original files. Verify actual private cloud storage with deployment credentials separately; automated tests mock storage transport while exercising real decoding and PostgreSQL.

Frontend tests follow the repository's transformed-component/hook harness; they do not replace a real browser accessibility or camera test. No new dependencies or external services were introduced. Category availability and source eligibility can change after loading; the backend remains authoritative and the form shows its rejection. Withdrawal and post-submission case management remain backend-only until a later interface increment. Future unified dashboards, Admin review/disclosure policies, notifications and communication must retain the private complaint boundary.

## Increment 3 integration

The [unified Complaints and Disputes dashboard](complaints-disputes-dashboard.md) adds private complaint history/details/withdrawal and participant-scoped structured-dispute projections through read-only `/api/cases` APIs. Existing submission, authorization and lifecycle rules remain unchanged; no schema migration is added.

## Increment 4 integration

[Complaint and dispute notifications](complaint-dispute-notifications.md) now persist supported case receipts in the existing Notification model with a minimal deduplicated outbox. Recipient-scoped `/api/case-notifications` APIs and `/case-updates` socket invalidations provide unread/read state and dashboard recovery. Private complaints notify only the complainant. Earlier verification/deferred-feature statements above describe their original increment; no Admin producer or lifecycle change is added.
