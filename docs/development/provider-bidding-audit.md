# Fixly Provider Bidding Audit

## 1. Feature Overview

Customers publish a repair request with a bidding deadline. Eligible providers discover the request, can ask clarifying questions, and submit a price and ETA. The customer compares offers and selects one to create a booking. The current application supports discovery, messaging, and customer offer reads. Submission and selection are the missing links.

## 2. Existing Architecture

- The React client uses role-guarded routes in `Frontend/Fixly-Client/src/App.jsx`, centralized paths in `utils/routes.js`, Redux session state, and authenticated clients under `src/api`.
- Express mounts provider discovery at `/api/provider`, customer requests at `/api/repair-requests`, and messaging at `/api/conversations` in `Backend/src/app.js`. Controllers delegate to Prisma-backed services. REST and Socket.IO share messaging authorization and send logic.
- PostgreSQL stores requests, bids, bookings, and conversations. This audit traces the checked-in code and migrations. Test coverage below describes inspected test source. Live runtime, migration deployment, and browser behavior were not exercised.

## 3. Database Audit

| Model | Purpose and integrity |
| --- | --- |
| `RepairRequest` | Belongs to a customer `User` and `ServiceCategory`. Has many bids, conversations and broadcasts, and at most one `Job`. Stores general service area, detailed address, coordinates and nullable bidding duration/deadline. Indexed by customer, status/category, status/last activity, and status/deadline. Statuses are DRAFT, OPEN, BIDDING_CLOSED, CONFIRMED, IN_PROGRESS, COMPLETED, CANCELLED and EXPIRED. |
| `Bid` | UUID `id`, required `requestId` and `providerId` FKs to `RepairRequest` and `ProviderProfile.userId`, required `price` Decimal and `etaMinutes` integer, optional `note`, `status` default PENDING, `createdAt` default now, optional inverse `job` relation. Statuses are PENDING, ACCEPTED, REJECTED and WITHDRAWN. Separate request and provider indexes. Customer ownership is through the request. |
| `Job` | Booking record. Required FKs to request, selected bid, customer user and provider profile. Unique `requestId` and `acceptedBidId` allow one job per request and one job per selected bid. Defaults to CONFIRMED with `confirmedAt`. Supports IN_PROGRESS, COMPLETED and DISPUTED, tracks start/completion and follow-up, and relates to messages, location pings, rating, history, warranty, payment and disputes. Indexed by customer, provider and status. |
| `ProviderProfile`, `ProviderSkill` | Profile links one-to-one to a provider user and carries marketplace verification and geography data. Skills link profile to category, unique per provider/category, with PENDING, APPROVED or REJECTED review. |
| `Conversation`, `Message`, `RequestBroadcast` | Conversations and broadcast records each have a unique request/provider pair. Conversations bind customer and provider and retain messages. Message rows can reference a conversation or job. A broadcast records notification/response metadata and does not grant bidding rights in the current code. |
| `Rating`, `Notification` | Ratings tie to a job and provider and back the offer profile aggregates. Notification types include NEW_BID and BID_ACCEPTED. Those types alone provide no delivery workflow. |

Source is `Backend/prisma/schema.prisma`. The `20261007125228_add_repair_requests` migration defines the core tables, FKs and booking uniqueness and stores bid prices as `DECIMAL(65,30)`. The `20261007195506_add_otp_broadcast_and_indexes` and `20261015143142_add_repair_request_draft_lifecycle` migrations add relevant indexes and request bidding fields.

- One request can receive bids from many providers. The same provider can also have multiple bids on one request because there is no composite uniqueness on `Bid`. The read contract explicitly supports distinct offers from the same provider.
- Bid rows have no independent expiration, currency, or last-modified field. Price and ETA are required at the storage layer. There are no business-level checks for positive values, price scale, or eligible status transitions.
- `Job.acceptedBidId` can link the booking to a bid. The FKs do not require the bid to be ACCEPTED or match the job's request and provider, or require the job customer to own the request. Several bids could carry ACCEPTED status without violating booking uniqueness.
- `20261120000100_guard_cancelled_repair_requests` adds SQL-only triggers. Bid inserts and all updates, plus job inserts and updates to `requestId` or `acceptedBidId`, lock the affected request rows and reject CANCELLED parents with SQLSTATE 23514. Updates check both old and new request IDs. A third trigger blocks transitions out of CANCELLED. Existing rows are preserved. These triggers do not enforce deadline or open/unbooked eligibility and do not protect a job whose accepted bid references a different cancelled request.
- The existing models can represent the core workflow. Stronger database invariants may require targeted migrations after duplicate policy, monetary precision, and consistency requirements are agreed and existing rows are checked.

## 4. Backend Audit

Routes below are the mounted bidding and lifecycle surfaces. Controller/service names refer to files under `Backend/src/controllers` and `Backend/src/services`. Customer and provider rows use `requireAuth` and `requireRole`. Authentication checks a signed Bearer token or cookie, a current database account, account verification, role match, and token version. Conversation routes use authentication plus service-scoped participant checks. Pagination defaults to page 1 and limit 20 for request and offer lists, with maxima of 1,000,000 and 100.

| Method and route | Controller → service | Authorization and validation | Status |
| --- | --- | --- | --- |
| GET `/api/repair-requests/categories` | `getServiceCategoriesController` → `getServiceCategories` | Public category catalogue, no input contract | Fully implemented |
| POST `/api/repair-requests/drafts` | `createRepairRequestDraftController` → `createRepairRequestDraft` | CUSTOMER, owner from session. Category, description, flags/emergency type and location validation; draft lifecycle applies | Fully implemented |
| POST `/api/repair-requests/:requestId/submit` | `submitRepairRequestController` → `submitRepairRequest` | CUSTOMER, owned draft, nonempty ID, category, nonblank description ≤ 5,000, allowed city, nonblank detailed address ≤ 500, emergency type consistency, draft/media readiness | Fully implemented for request submission |
| GET `/api/repair-requests` | `listMyRepairRequestsController` → `listMyRepairRequests` | CUSTOMER, owned rows, strict pagination, status enum, completed-history option | Fully implemented |
| GET `/api/repair-requests/:requestId` | `getMyRepairRequestController` → `getMyRepairRequest` | CUSTOMER, owned UUID, optional completed-history mode, foreign/missing 404 | Fully implemented |
| POST `/api/repair-requests/:requestId/cancel` | `cancelRepairRequestController` → `cancelRepairRequest` | CUSTOMER, owned UUID, OPEN and before deadline (legacy null allowed), no accepted bid/job. Repeat cancellation returns success for an already-cancelled request without an accepted bid/job | Fully implemented |
| GET `/api/provider/requests` | `listProviderRepairRequestsController` → `listProviderRepairRequests` | PROVIDER, matching PENDING/APPROVED skill, OPEN, no Job, future or null deadline. Strict page/limit only | Fully implemented for discovery |
| GET `/api/provider/requests/:requestId` | `getProviderRepairRequestController` → `getProviderRepairRequest` | Same eligibility, UUID, rejects query parameters. Missing and ineligible share 404 | Fully implemented for discovery |
| GET `/api/repair-requests/:requestId/offers` | `getMyRepairRequestOffersController` → `getMyRepairRequestOffers` | CUSTOMER, owned UUID. Strict page/limit and optional status PENDING/ACCEPTED/REJECTED and sort newest/priceAsc/etaAsc. Foreign and missing share 404 | Fully implemented for offer reads |
| POST `/api/conversations` | `openConversation` → `createOrGetConversation` | CUSTOMER selects a provider on an owned eligible request, PROVIDER uses own ID. UUID request, nonblank provider ID for customer. Existing participant can reopen historical thread | Fully implemented |
| GET `/api/conversations` | `getMyConversations` → `listMyConversations` | CUSTOMER/PROVIDER, participant-scoped, no required input | Fully implemented |
| GET `/api/conversations/:conversationId` | `getConversationById` → `getAccessibleConversation` | CUSTOMER/PROVIDER participant, conversation ID required | Fully implemented |
| GET `/api/conversations/:conversationId/messages` | `getMessages` → `getConversationMessages` | Participant and required ID. Limit defaults to 50, integer values clamped to 1–100 | Fully implemented |
| POST `/api/conversations/:conversationId/messages` | `createMessage` → `sendMessage` | Participant and required ID, trimmed nonblank text ≤ 5,000, lifecycle, privacy and first-message controls | Fully implemented |
| GET `/api/technician/me/verification-status` | `getProviderVerificationStatusController` → `getProviderVerificationStatus` | PROVIDER, session-owned verification record, no required input | Fully implemented for verification reads |
| POST `/api/technician/me/documents/:documentType` | `uploadProviderDocumentController` → `uploadProviderDocument` | PROVIDER, session-owned document, supported type, one multipart document ≤ 10 MiB, supported file format checked in the service | Fully implemented for onboarding |
| Provider bid create, list, detail, edit and withdraw | No mounted methods/routes or handlers | No bid validators, owner-scoped reads or write authorization | Missing |
| Customer accept and reject, and booking creation | No mounted methods/routes or handlers | No ownership-checked selection transaction or booking mutation contract | Missing |

Request submission opens bidding in a transaction and sets 48 hours for normal requests. Emergency duration defaults to 15 minutes and is configured within 15–30 minutes. Discovery and offer pagination use Repeatable Read. Offer reads return persisted status and compute deadline context. An elapsed bidding deadline can coexist with persisted OPEN. The stale-draft cleanup path can write EXPIRED for abandoned drafts. There is no discovered automatic bidding-close transition.

Cancellation uses Read Committed and locks the owned request before checking the current deadline and job or accepted-bid state. A pending bid does not by itself stop cancellation. No bid or booking service writes exist, so amount validation, eligibility at write time, status transitions and simultaneous acceptance handling are absent.

Existing tests include `Backend/test/providerRequestRead.test.js`, `repairRequest.test.js`, `repairRequestRead.test.js`, `customerOffers.test.js`, `completedHistory.test.js`, `providerAuth.test.js`, `preBidMessaging.test.js`, and `preBidMessagePolicy.test.js`. Offer tests use fixture-backed Prisma operations and cover owner scope, exact Decimal serialization, sorting, history and privacy. `repairRequestCancellationDatabase.test.js` exercises real PostgreSQL request locks and triggers with direct bid/job writes and is opt-in via `FIXLY_CANCELLATION_TEST_DATABASE_URL` on a disposable migrated database. Those tests do not exercise a bid API.

## 5. Frontend Audit

- `ProviderDashboardPage.jsx` greets the current user and links to Available Jobs. Provider routes include dashboard, onboarding, Available Jobs, Job Details, messages, earnings and reviews. There is no My Bids route or navigation item.
- `ProviderRequestsPage.jsx` uses `providerRequestApi.js` for the live paginated feed with page-local search. `ProviderJobDetailPage.jsx` fetches live details for direct links, validates the response, shows deadline and media, and exposes Ask Customer after successful eligible detail loading. No Submit Bid button, bid form, mutation client, bid list/detail, status tracking, edit, or withdrawal UI exists.
- Discovery hides cancelled, expired/non-OPEN, and assigned requests through the server predicate. A direct visit to an unavailable request gets the safe unavailable state. A previously loaded detail is only a snapshot, so future submission needs a fresh server check after deadline, cancellation, or booking.
- The discovery/Ask Customer gate reflects discovery eligibility. Onboarding copy about approval supplies no bidding authorization. The discovery and job detail screens have genuine empty/error states and use no mock job records. There are no provider bid screens to classify as placeholders. The adjacent Earnings and Reviews screens use `MOCK_EARNINGS` and `MOCK_REVIEWS` and do not demonstrate booking or bid integration.
- Reuse guarded routes and navigation, authenticated clients, abortable account/request-scoped loading, loading/empty/error patterns, detail cards, date formatting, and shared form primitives from `components/repair-requests/RepairRequestUI.jsx`. Keep discovery and messaging behavior intact when adding a separate bidding permission.

## 6. Customer Integration

`CustomerRequestsPage.jsx` opens Received Offers from Compare Offers or View Offers. `loadAllMyRepairRequestOffers` in `utils/customerRequests.js` fetches paginated newest-first data through `repairRequestApi.js`. The API reads PostgreSQL through Prisma. It returns context with request status, deadline, deadline-passed flag and real job presence. Drafts return empty offers and WITHDRAWN bids are excluded.

Offer cards show PKR price, provider name and photo/initial, verification, approved trades, rating/review count, completed jobs and persisted status. Detail adds quoted ETA and optional provider note. The API includes creation time and serializes Decimal price as a string. Warranty is displayed as unavailable. The API supports price and ETA sort. The current browser loads newest-first and comparison badges are disabled.

Elapsed-deadline and cancelled requests retain their recorded visible offers. The client groups elapsed unbooked bidding requests into Expired and keeps historical offers readable, including pending rows labeled “Pending at cancellation” on cancelled requests. Foreign requests return 404 and never enter offer lookup. Projections omit provider contact and private verification data.

“View Details & Hire” navigates to offer details. “Choose This Provider” is disabled, no functional rejection exists, and the offer view creates no booking. Subsequent tracking, payment and rating scaffolding in the page does not establish a working booking write. The Chat link opens the messages area under existing conversation rules. Reuse the offer client, owner scoping, safe DTO, list/details, and historical states for live bids. Add hiring controls only after the selection transaction is available.

## 7. Existing Business Rules

| Rule | Assessment |
| --- | --- |
| Authentication and roles | **Already enforced** on existing reads and messaging. Account verification and token version are distinct from trade approval. |
| Provider marketplace verification | **Partially enforced.** Profile verification, document and interview states exist. Discovery/chat creation allow pending or approved matching skills and do not require `ProviderProfile.isVerified`. Exact bid gate requires confirmation. |
| Category match | **Already enforced** for discovery and new conversations. **Not implemented** for bid writes. |
| Area match and account restrictions | **Partially enforced.** Onboarding/profile validates supported service city/sectors and authentication rejects stale or unverified accounts. Discovery is cross-city. No separate bid-specific restriction or area rule exists. Match granularity and any further restriction are **business decisions requiring clarification**. |
| Customer ownership | **Already enforced** for request reads, offers and cancellation. Bid mutations and selection have no authorization implementation. |
| Request status and deadline | **Already enforced** for discovery, new conversations, unbooked sends and cancellation. Deadline equality is closed; null is allowed in these legacy paths. **Not implemented** for bid writes and hiring. |
| Cancellation and booking | **Partially enforced.** Cancellation checks job and accepted bids and is serialized against guarded writes when migration is applied. Discovery checks Job presence, without an independent ACCEPTED bid check. SQL guards only cover cancellation. |
| Price, ETA, optional note, currency and precision | **Partially enforced** by column types/nullability only. UI displays PKR. Input range, scale, text limits and single-currency policy are **business decisions requiring clarification**. |
| Duplicate bids and provider ownership | **Not implemented** for bid creation/modification. Duplicate business policy is a **business decision requiring clarification**. |
| Simultaneous acceptance and booking consistency | **Partially enforced** by booking uniqueness. No acceptance transaction or cross-row guarantee for selected bid, job and request state. |
| Messaging | **Already enforced** for existing participants. Pre-booking privacy filters apply to both senders, and providers get one initial message until the customer replies. Cancelled/closed/elapsed unbooked threads preserve readable history and block sending. Existing conversations are independent of bid status. A real matching Job permits messages between booked participants on an open thread and blocks other providers from sending. |

## 8. Missing Functionality

| Gap | Why and dependency | Work and principal risk |
| --- | --- | --- |
| Essential: bid submission | Creates rows the existing owner-scoped offers read can display. Depends on confirmed eligibility, input and duplicate rules | Backend write and provider form. Existing columns suffice for the current quote shape; duplicate/precision constraints depend on policy. Stale authorization and deadline races are the primary risks. |
| Essential: provider bid list and status | Lets providers verify persisted submissions and track outcomes after discovery closes. Depends on bid ownership and status contract | Backend scoped list and UI. Individual detail API only if the list projection is insufficient. Existing fields suffice. Avoid exposing competing bids or private request details. |
| Essential: selection and confirmed booking | Completes marketplace workflow. Depends on offer read, confirmed hiring window and status policy | Backend transaction and customer action, using existing Job. Extra constraints depend on desired database guarantees. Prevent inconsistent parties, double booking, and partial updates. |
| Optional or policy-dependent: edit, withdraw, explicit reject | Useful for corrections and customer triage if supported. Depends on approved transitions and behavior on closed or booked requests | Backend and UI. Withdrawal/rejection statuses exist; edit history would require storage if requested. These actions can race selection, cancellation and expiry. |
| Optional: advanced sorting, ranking and notifications | Improves discovery of relevant offers and follow-up after lifecycle is stable | Existing offer sorts and notification enum provide building blocks. UI and delivery work depend on chosen behavior. Preserve historical visibility and avoid misleading rankings or duplicate delivery. |

## 9. Security and Concurrency Risks

- Derive provider identity from the session and customer identity from request ownership. Scope every bid read and mutation to the actor and request. Recheck authority in the service after acquiring the request lock where writes depend on mutable state.
- Keep bid money as a decimal string across the API and apply explicit scale/range validation before storage once agreed. The existing database type can round excess fractional digits. Validate integer ETA separately. Bid notes are returned to customers, so contact details in a note could bypass the current chat rules unless the submission contract covers them.
- Use the request as the first lock for bid creation, cancellation and selection. Read lifecycle/deadline after acquiring it and evaluate against a fresh server cutoff. Existing triggers cover cancellation but allow direct writes to other ineligible statuses. If a pending bid commits first, current rules allow a later cancellation to retain it as history.
- Check-and-insert alone can race. If policy permits one bid per provider/request, coordinate the request lock with a database unique constraint after reconciling duplicates. Test double-clicks, retries after lost responses and competing providers separately.
- A booking transaction should derive job parties from the owned request and selected bid, check their consistency, and commit the Job, selected bid and request state together. Apply other-bid transitions only as agreed. The existing unique keys protect the final job count while request locking protects the surrounding lifecycle. Keep a consistent lock order with chat and cancellation and handle conflicts without returning a partial success.
- Creating a bid must leave conversations and privacy unchanged. Publishing a booking can change chat permissions through existing Job-based checks. Acceptance should expose no new pre-booking contact, precise address, or verification data through offer or provider bid payloads.

## 10. Recommended Development Roadmap

| Step and scope | Reuse, changes and dependencies | Automated tests, browser checks and completion |
| --- | --- | --- |
| 1. Submit a bid through an authenticated provider API | Reuse auth middleware, UUID helper, category lookup concepts and cancellation lock ordering. Add a service, route and request validation. Derive provider from session, validate approved policy under a request lock, create PENDING and return a safe DTO. No UI. Existing columns suffice for the basic write; add uniqueness only if the agreed policy requires it and duplicate data is reconciled. Depends on eligibility, price/note and duplicate decisions. | Test role and provider gates, input boundaries, null/exact/elapsed deadlines, cancelled/assigned requests, concurrent duplicates and cancellation ordering in PostgreSQL. In a browser, sign in as customer and refresh Compare Offers after an authenticated provider API submission. Done when exactly the intended row persists and the owner sees the recorded offer. |
| 2. Add submission to Job Details | Reuse safe detail loading, authenticated client, form controls and existing button/modal patterns. Add price/ETA/note inputs per contract, submitting and recoverable failure states. Use server-provided bidding eligibility if needed. Depends on step 1. No schema changes. | Test validation, single in-flight submit, account/route changes and safe stale-request errors. In two sessions, open Job Details, submit and view the offer. Repeat after cancellation or deadline while the form is open. Done when the UI reflects the committed quote and server conflicts. |
| 3. Add My Bids and status tracking | Reuse provider navigation, list/pagination states and Decimal/date formatting. Add provider-owned listing with request context safe after closure, and detail if needed. Depends on the write contract. No schema change for current status fields. | Test session boundaries, multi-provider isolation, filter/pagination, all stored statuses and stale account results. Refresh My Bids and open an entry for an unavailable request without exposing private details. Done when providers can reliably find their own bids and persisted states. |
| 4. Select an offer and create a booking atomically | Reuse owner-scoped offers, request lock, Job unique keys and messaging contract. Add customer selection endpoint and confirmation/result UI. Check owner, selected bid/request match, allowed window and current state inside one transaction; write Job, request and bid states together. Depends on confirmed hiring, competing bid and retry policies. Assess additional DB integrity constraints after checking existing data. | Test foreign/replayed selection, simultaneous selections, expiry and cancellation races, rollback, correct parties and selected/unselected conversation permissions. In three accounts, compare two offers, select one and verify the resulting booking and both chat states. Done when one consistent booking commits and UI shows the persisted outcome. |
| 5. Add approved bid management actions | If in scope, implement edit/withdraw or explicit reject as separate changes. Reuse request lock and list/detail components. Enforce owner and transition rules server-side. History fields or versioning depend on approved policy. | Test each allowed/forbidden transition and races with selection or cancellation. In a browser, verify status and visibility across both portals. Done when each supported transition matches the approved contract. |
| 6. End-to-end lifecycle regression | Reuse fixture suites and disposable PostgreSQL integration setup. Exercise discovery → chat → submit → compare → book, plus cancelled and elapsed histories. No new product scope. | Automate repository-level lifecycle and persistence checks. Manually walk fresh and existing requests with separate accounts and verify privacy boundaries and safe error states. Done when current request, offer, messaging and booking expectations pass together. |

## 11. First Recommended Subfeature

Start with the authenticated provider submission API and its transaction tests. It can be verified through the existing customer offer reader before introducing a form or a booking write. Confirm provider approval and geography rules, quote input and note privacy, duplicate behavior, and treatment of legacy null deadlines. Then use the existing request-lock pattern and persist one pending quote per allowed submission. Keep acceptance and chat changes out of this increment.

## 12. Testing Strategy

- Extend service/HTTP tests for authenticated role boundaries, ownership, validation, stable error/DTO shapes and exact decimal round-tripping. Cover categories, geography and verification according to approved rules, including absent and changed eligibility.
- Extend database tests using isolated PostgreSQL with checked-in migrations applied. Coordinate two transactions to verify lock ordering, both cancellation/submission commit orders, deadline crossing while waiting, duplicate policy, simultaneous selection, rollback and existing cancelled-write guards.
- Use frontend tests alongside `Frontend/Fixly-Client/test/providerJobFeed.test.js`, `customerRequests.test.js`, `messagingRead.test.js`, and `authBoundary.test.js`. Cover recoverable errors, loading/empty states, cancellation and elapsed history, account/route changes, and booked/unbooked rendering.
- Manually use distinct customer and provider sessions. Verify direct links, refreshing offers, competing bids, historical visibility and messaging restrictions before and after booking. Check that sensitive fields are absent from API responses as well as visible UI.

## 13. Known Limitations and Open Decisions

- Decide whether `ProviderProfile.isVerified`, APPROVED category status, document/interview state or additional account restrictions are required at submission and selection. Existing onboarding copy indicates approval intent without defining an enforceable contract.
- Define geography matching, including city versus sector and legacy location data. Request `serviceArea` currently represents a city while provider `serviceCity` and `serviceAreas` capture city and sectors.
- Confirm one bid per provider/request versus multiple quotes, retry behavior, and whether withdrawal permits resubmission. Check existing rows before adding any uniqueness.
- Confirm PKR as the API contract, permitted price scale/range, ETA bounds, and note length and contact handling. Decide whether edits, explicit rejection and withdrawal are in initial scope.
- Decide when customers can select, including after the bidding deadline or on BIDDING_CLOSED, and how to handle legacy null deadlines. Decide what happens to competing pending offers and whether their statuses change.
- Confirm how much booking UI is needed immediately after confirmation. Existing Job data and chat behavior provide a starting point. Operational data, applied migration state, and runtime behavior remain unverified in this source audit.
