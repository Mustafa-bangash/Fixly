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
