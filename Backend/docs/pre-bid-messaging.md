# Pre-Bid Messaging & Clarification Integration

## Subfeature 1 — Backend Messaging Eligibility

An eligible Fixly provider can open a private clarification conversation about a
repair request before bidding. This extends the existing conversation system.
The previous creation gate depended on a request broadcast or an existing bid.
Category-based discovery lets providers find requests independently of both,
so the feed, details and conversation services now share the same eligibility
query.

### Creation and reopening

- `POST /api/conversations` uses the authenticated user and role from the
  existing cookie or Bearer session. A provider sends `{requestId}`. A legacy
  self-matching `providerId` is accepted, and an attempt to specify another
  provider is rejected. A customer sends `{requestId, providerId}` and may
  create a conversation only for their own request with an eligible provider.
- A new conversation requires a skill for the request category with PENDING
  or APPROVED status. The skill's foreign key requires a ProviderProfile.
  REJECTED skills and unrelated categories do not qualify. The request must
  be OPEN, have no assigned Job, and have a bidding deadline strictly later
  than the server cutoff or a null legacy deadline. City, service area,
  distance and professional or document approval play no role.
- An existing conversation is returned only to its recorded customer or
  provider. Reopening preserves its ID, status and history, including after a
  skill or request becomes ineligible for new conversations.
- PostgreSQL enforces uniqueness on `(requestId, providerId)`. A serializable
  transaction reads the existing conversation, checks new-conversation
  eligibility when needed, and upserts. A Prisma P2002 or P2034 conflict
  retries from a fresh snapshot, with at most three attempts. No migration,
  bid, request broadcast or assignment write is involved.

Creation success remains HTTP 200 with
`{message: "Conversation retrieved successfully", conversation}`. Invalid
request IDs and a missing customer provider ID yield 400. An unauthenticated
caller follows existing session errors. Unsupported roles and attempted
provider impersonation yield 403. A missing, inaccessible or ineligible
request yields the same 404 with `{message: "Repair request not found"}`.
Unexpected errors retain the existing generic 500 response.

### Existing REST and Socket.IO behavior

| Endpoint or event | Existing contract |
| --- | --- |
| `GET /api/conversations` | `{conversations}`, scoped to the authenticated participant |
| `GET /api/conversations/:conversationId` | `{conversation}` after checking membership |
| `GET /api/conversations/:conversationId/messages` | `{messages}` with the existing bounded history window |
| `POST /api/conversations/:conversationId/messages` | HTTP 201 with `{message, data}` after persisting the message |
| `conversation:join`, `conversation:leave` | Join checks membership and emits `conversation:joined`. Leave exits the room. |
| `message:send` | Requires a joined room and uses the same send service as REST. Success broadcasts the persisted message as `message:new`. |
| `chat:error` | Existing `{event, message}` payload for rejected room joins and sends |

The send service checks membership, conversation lock status and the current
Job. Once a Job exists, the customer and the selected provider can send only
in the conversation for that pair. Other participants can still read their
own historical threads. HTTP sends retain their existing persistence-only
behavior. The Socket.IO handshake now handles a missing user before reading
tokenVersion.

The conversation and message projections retain the participant identifiers,
display names and profile photos used by the existing chat interface. They do
not include customer phone numbers, emails, exact addresses, coordinates or
private profile records. The provider cannot obtain a new conversation for an
arbitrary request ID. User-entered text is stored and rendered under the
existing messaging contract.

### Files changed

| Repository-relative path | Purpose |
| --- | --- |
| `Backend/src/services/conversationService.js` | Replace bid and broadcast gates with shared eligibility, owner scoping, private errors and transaction retry |
| `Backend/src/services/providerRequestEligibility.js` | Share UUID validation, eligible category lookup and request availability predicates |
| `Backend/src/services/providerRequestService.js` | Reuse the shared helpers for the existing feed and details |
| `Backend/src/controllers/conversationController.js` | Send missing bodies through existing input validation |
| `Backend/src/middleware/socketAuth.js` | Handle a missing user before comparing token versions |
| `Backend/src/app.js` | Register the existing chat event handlers through their extracted module |
| `Backend/src/services/chatSocket.js` | Keep room and send events in a registration function used by production and integration tests |
| `Backend/test/preBidMessaging.test.js` | Exercise creation, history, privacy, conflicts, assignment restrictions and the Socket.IO handshake and events |
| `Backend/docs/pre-bid-messaging.md` | Record the API behavior and verification for subsequent subfeatures |

### Verification

Implementation started on a clean `feature/pre-bid-messaging` at `f0ffa0f`.
Backend tests ran directly with Node and tsx using a disabled database target.

| Check | Actual result |
| --- | --- |
| `Backend/test/preBidMessaging.test.js` | 13 passed, 0 failed |
| `Backend/test/providerRequestRead.test.js` | 22 passed, 0 failed |
| All backend `test/*.test.js` files | 216 cases, 210 passed and 6 failed |
| Starting commit's `Backend/test/profile.test.js` | 25 passed and the same 6 failed |
| `Frontend/Fixly-Client/test/messagingRead.test.js` | 41 passed, 0 failed |
| `node --check` on all eight changed JavaScript files | Passed |
| `git diff --check` | Passed |

The profile failures matched the archived starting commit by case and assertion
values. They cover profile updates, duplicate phone handling and coordinates.
The existing profile mocks do not cover the transaction client, as documented
in the Provider Job Feed notes. The new suite ran actual Express and Socket.IO
transport on an ephemeral localhost port with mocked Prisma operations.
Loopback binding required permission outside the sandbox. Concurrent requests
exercise simulated unique and serialization conflicts. Live PostgreSQL
concurrency and browser sessions were not exercised.

### Known limitations and remaining subfeatures

The send service retains the existing timing of its booking and lock checks.
Those checks run before the message-write transaction. A send already in flight
can race a booking or lock transition. There is no change to the booking
workflow or existing Socket.IO session revalidation policy.

Subfeature 2 covers contact-information detection and content filtering. A
later frontend integration can add Ask Customer using the existing
conversation endpoint. This subfeature adds no messaging UI.

## Subfeature 2 — Messaging Privacy & Anti-Bypass Protection

Implementation started on a clean `feature/pre-bid-messaging-privacy` branch
at `e81a47e`. The existing REST controller and Socket.IO handler both use
`sendMessage`. The service applies the same protections regardless of
transport.

### Content and initial-message rules

- Before booking, both participants' messages are checked for recognizable
  phone numbers, email addresses, direct-contact links or social handles,
  explicit requests to bypass Fixly booking or payment, numbered street
  addresses, and coordinate pairs. The validator uses a separate normalized
  copy of the text, including Unicode compatibility normalization, removal
  of invisible formatting characters, and normalization of Arabic-Indic
  digits and dash variants. The persisted content retains its original
  spelling and formatting, apart from existing outer whitespace trimming.
- Detection uses focused patterns and context. The tests cover normal
  measurements, numeric model and part identifiers, appliance specifications,
  dates, general areas, repair prices, and an ordinary manufacturer link.
  A contact or bypass rejection returns HTTP 400 with a static message
  asking both participants to keep the conversation on Fixly.
- A provider can save one clarification before the conversation has any
  saved customer message. A customer can reply or start the discussion.
  A saved customer message allows further repair-related messages while
  pre-booking content checks are still active. If the provider has already
  sent a message and the customer has not, the next provider attempt returns
  HTTP 403 asking them to wait for a reply. The unique request/provider
  conversation preserves this state across reopening. Failed writes and
  rejected messages have no effect on the limit.
- Once a Job identifies the conversation's two participants as the booked
  pair, the pre-booking content and initial-message restrictions no longer
  apply to them. Membership and the conversation lock still apply.
  Unsuccessful providers' existing conversations retain participant-only
  history access and remain read-only after booking.

### Enforcement, concurrency, and privacy

The send transaction reads participant membership, conversation status,
booking, and any history needed for the limit. It then updates the
conversation activity timestamp and persists the message atomically.
Serializable isolation and the shared conversation-row update force
overlapping sends to contend. A Prisma P2034 conflict retries the checks
against a fresh snapshot, up to three attempts. Exhausted retries produce a
static 503 message. The existing unique conversation key and message index
support this design without a migration.

A committed conversation lock takes effect on retries because the lock and
activity update share the conversation row. A booking already visible to the
send transaction is enforced. An overlapping booking that only changes the
Job can still be ordered after an in-flight send by PostgreSQL. Full booking
transition coordination would require a shared locking protocol with the
assignment writer and was outside this change.

REST retains its response shapes. Socket.IO retains `message:send`,
`message:new` and `chat:error`. It broadcasts successful sends only after
commit and emits the same policy message on rejection. A rejection leaves
message storage and conversation timestamps untouched. The controller logs
a static message for unexpected failures so database diagnostics cannot
echo message text. Existing conversation, sender and request projections
continue to omit structured phone, email, exact address, coordinates and
private profile data. Previously stored messages remain available under
the existing participant history policy.

### Files changed

| Repository-relative path | Purpose |
| --- | --- |
| `Backend/src/services/preBidMessagePolicy.js` | Reusable normalization and contact, address and bypass detection |
| `Backend/src/services/messageService.js` | Shared send transaction, initial-message enforcement and bounded retries |
| `Backend/src/services/conversationService.js` | Read authorization and booking state through the send transaction |
| `Backend/src/controllers/messageController.js` | Avoid logging sensitive database details and handle a missing request body |
| `Backend/test/preBidMessagePolicy.test.js` | Focused blocked-content and legitimate-repair cases |
| `Backend/test/preBidMessaging.test.js` | REST and Socket.IO protections, rollback, post-booking exceptions and simulated conflict retries |
| `Backend/docs/pre-bid-messaging.md` | Feature behavior, verification and remaining work |

### Verification

| Check | Actual result |
| --- | --- |
| Backend policy suite | 6 passed |
| Backend messaging REST and Socket.IO suite | 18 passed, including 5 new cases |
| Backend provider request suite | 22 passed |
| All backend `test/*.test.js` files, run with Node and tsx | 227 cases, 221 passed and 6 failed |
| Starting commit's profile suite | 25 passed and the same 6 failed, with matching assertion values |
| Frontend messaging suite | 41 passed |
| Disposable PostgreSQL 14 smoke check | 12 rounds of four concurrent provider sends saved exactly one initial message per conversation. The customer reply restored sending in every round. An overlapping conversation lock blocked the send. |
| `node --check` on all six changed JavaScript files and `git diff --check` | Passed |

The backend regression runs used a disabled database target and mocked Prisma
where supported. The PostgreSQL smoke check used a temporary local cluster,
the existing Prisma schema and synthetic data. It exercised the actual
message service and tested a lock transition, with no claim of complete
booking-transition protection.

### Limitations and frontend work

Pattern matching covers recognizable text and can miss unsupported languages,
multi-message fragments, unknown platforms and disguised data. Phone-like
numbers, address-like text and quotes of bypass language can still yield
false positives. The checks apply to new messages, with no retroactive edits
to history or filtering of other customer-provided content.

The future frontend work can connect Ask Customer to the existing conversation
endpoint and guide users through the waiting-for-reply and privacy errors.
This subfeature requires no new UI, endpoint, socket event, schema or
dependency.

## Subfeature 3 — Provider Job Details Messaging Integration

Implementation started on a clean `feature/provider-job-messaging` branch at
`38471cc`. Local `main`, cached `origin/main`, and the starting commit matched.

### Ask Customer and navigation

1. A provider opens an authorized request at `/provider/job/:id`. Ask Customer
   appears only after the details API succeeds.
2. The action calls `POST /api/conversations` with `{requestId}` through the
   shared credentialed Axios client. The session supplies the provider identity.
   The action shows a loading state and uses an in-flight guard to prevent
   duplicate clicks. Navigation or an account change aborts obsolete requests.
3. The frontend validates that the returned conversation ID is a UUID and that
   the conversation matches the current request and provider. A new or existing
   conversation opens the same way at `/provider/messages?conversationId=<id>`.
4. The provider route uses the existing chat screen. The URL selects a conversation
   from the authorized inbox and supports refresh, Back, and direct entry. The
   provider login return allowlist preserves this URL. The provider dashboard
   links to the inbox for later access, including to existing historical threads.
5. A manipulated or unavailable conversation ID shows a generic error without
   selecting another conversation's messages. The room is joined only after
   separate authorized detail and history reads. View Request links back to the
   related protected request, which can itself become unavailable.

Ask Customer failures keep the provider on the request. A network or malformed
response allows another attempt. A 401 invokes the existing Redux session restore.
A 403 or 404 shows the same safe unavailable message.

### Shared inbox, message delivery and privacy

The shared screen and hooks read the existing conversation list, detail and
history APIs, validate participant IDs, and use the existing Socket.IO client
to send and receive. The provider sees the customer's display name and a
request link. Customer private contact data, exact addresses and coordinates
are not rendered as structured fields. The customer's inbox and category
lookup use their existing endpoints and refresh behavior. View Request passes
the conversation's request ID to the existing customer request route so the
customer can identify the right request when several have the same category.

For an unbooked provider conversation, the UI explains the one-clarification rule.
When the history window is complete and shows a provider message without a
customer reply, the shared composer displays the waiting state. A saved customer
reply re-enables the composer. A full history window can omit earlier replies,
so the frontend leaves that decision to the server in those cases. The existing
server-side privacy, rate and booking checks still apply to every send.

A voluntary numeric `submissionId` on `message:send` is echoed on `chat:error`
only for explicit application rejections. This is the sole backend contract
addition and lets the shared UI distinguish a confirmed policy denial from
an uncertain delivery. It keeps the draft editable after confirmed rejections,
shows the privacy or waiting message, and never inserts an unsaved bubble.
Clients that omit the ID still receive the original error payload. Unknown
errors and disconnects retain the existing uncertain-delivery behavior.
No persistence, eligibility, assignment or bid workflow changed.

### Files changed

| Repository-relative path | Purpose |
| --- | --- |
| `Frontend/Fixly-Client/src/pages/provider/ProviderJobDetailPage.jsx` | Add Ask Customer, request validation, retry, cancellation and navigation |
| `Frontend/Fixly-Client/src/pages/provider/ProviderDashboardPage.jsx` | Link to the provider inbox |
| `Frontend/Fixly-Client/src/App.jsx` | Register the shared chat screen under the provider guard |
| `Frontend/Fixly-Client/src/utils/routes.js` | Define the provider messaging path |
| `Frontend/Fixly-Client/src/utils/authNavigation.js` | Preserve provider inbox deep links after login |
| `Frontend/Fixly-Client/src/api/messagingApi.js` | Add the existing conversation endpoint adapter and ID validation |
| `Frontend/Fixly-Client/src/pages/customer/CustomerMessagesPage.jsx` | Reuse the existing inbox layout for providers and link each role to its request |
| `Frontend/Fixly-Client/src/hooks/useCustomerMessages.js` | Load and select authorized conversations for either role and derive the provider waiting state |
| `Frontend/Fixly-Client/src/hooks/useConversationChat.js` | Accept either conversation counterpart and correlate explicit send rejections |
| `Frontend/Fixly-Client/test/providerJobFeed.test.js` | Test Ask Customer eligibility, duplicate clicks, retries, and navigation |
| `Frontend/Fixly-Client/test/messagingRead.test.js` | Test provider selection, shared sending, customer replies and inbox compatibility |
| `Backend/src/services/chatSocket.js` | Echo the optional submission ID on explicit rejections |
| `Backend/test/preBidMessaging.test.js` | Verify socket policy errors with and without a submission ID |
| `Backend/docs/pre-bid-messaging.md` | Document the frontend integration and verification |

### Verification and limitations

| Check | Actual result |
| --- | --- |
| Frontend `test/providerJobFeed.test.js` | 22 passed, including 5 new cases |
| Frontend `test/messagingRead.test.js` | 46 passed, including 5 new cases |
| All 12 frontend test files run individually with Node | 284 cases, 281 passed, 3 failed |
| Backend messaging, message policy and provider request suites | 18, 6 and 22 passed respectively |
| Frontend ESLint on changed files and backend syntax checks | Passed |
| Frontend `npm run build` | Passed with Vite's bundle-size warning |
| `git diff --check` | Passed |

The three frontend failures reproduced on the archived starting commit. They
are the header Messages unread-dot assertion and the provider-auth dashboard
and public recovery route assertions. Frontend tests used mocked Axios and
Socket.IO boundaries and an in-memory router. Backend transport tests ran over
localhost with mocked Prisma and a disabled database target. Live multi-browser
behavior and deployed refresh were not exercised. New customer conversations
are visible on the existing inbox load or focus refresh, with no new inbox
notification behavior. The history endpoint still supplies up to 100 messages,
and the existing persisted-message reconciliation governs uncertain delivery.

[Provider account moderation](Module-4.2-Service-Provider-Management/Feature-06-Provider-Account-Moderation.md) makes existing pre-bid conversations read-only under the existing participant privacy rules and prevents new pre-bid conversations with sanctioned providers.
