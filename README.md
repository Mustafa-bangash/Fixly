<div align="center">

# 🛠️ Fixly

**A bidding-based marketplace for home maintenance services**

Post a repair request, compare provider offers, and follow the confirmed job from booking through completion.

[![Client React 19.3.0](https://img.shields.io/badge/Client-React%2019.3.0-087ea4?style=flat-square&logo=react&logoColor=white)](#technology-stack)
[![Express 5.2.1](https://img.shields.io/badge/API-Express%205.2.1-404040?style=flat-square&logo=express&logoColor=white)](#technology-stack)
[![Prisma 7.10.0](https://img.shields.io/badge/Data-Prisma%207.10.0-394868?style=flat-square&logo=prisma&logoColor=white)](#technology-stack)
[![Socket.IO 4.8.4](https://img.shields.io/badge/Realtime-Socket.IO%204.8.4-444444?style=flat-square&logo=socketdotio&logoColor=white)](#security-and-privacy)
[![OSRM 6.0.0](https://img.shields.io/badge/Routing-OSRM%206.0.0-267354?style=flat-square&logo=openstreetmap&logoColor=white)](#optional-road-routing)

[Explore the architecture](#system-architecture) · [Run locally](#local-setup) · [Test on mobile](#https-mobile-testing)

</div>

## Contents

- [Project overview](#project-overview)
- [Capabilities and status](#capabilities-and-status)
- [System architecture](#system-architecture)
- [Service lifecycle](#service-lifecycle)
- [Technology stack](#technology-stack)
- [Repository structure](#repository-structure)
- [Local setup](#local-setup)
- [HTTPS mobile testing](#https-mobile-testing)
- [Security and privacy](#security-and-privacy)
- [Testing and development](#testing-and-development)
- [Documentation](#documentation)
- [Current limitations](#current-limitations)
- [FYP team and academic information](#fyp-team-and-academic-information)

## Project overview

Finding a provider for a home repair can mean repeating the same job description and comparing quotes that give different levels of detail. Fixly puts the request, service area, messages, offers and booking in one workflow. Providers can find relevant work and quote a price in PKR, an estimated arrival time and a proposal. Customers can compare offers alongside provider skills, verification and published ratings.

The marketplace uses **competitive bidding**. Eligible providers respond to a request, and the customer selects one offer. Acceptance records the agreed price and creates a booking for the chosen provider. The booking then supports service tracking, an outcome and an optional verified-booking review. After the service outcome, both participants can agree a revised cash amount, confirm settlement and record a disagreement. See [Cash payment management](docs/development/cash-payment-management.md). Providers may also offer an optional workmanship warranty; accepted terms activate after resolved, customer-confirmed completion and mutually confirmed settlement without an unresolved payment concern. See [Warranty offering and activation](docs/development/warranty-offering-activation.md). Customers can submit warranty claims and assigned providers can respond; accepted claims support mutually agreed revisit appointments, rescheduling and a separate repair journey with optional live location, identity confirmation, private evidence, outcomes and customer-confirmed successful closure. Eligible customers can escalate a claim into a separate warranty dispute, freezing its lifecycle and preserving evidence for future Admin review. See [Warranty claims management](docs/development/warranty-claims-management.md), [Warranty revisit scheduling](docs/development/warranty-revisit-scheduling.md), [Warranty repair tracking](docs/development/warranty-repair-tracking.md) and [Warranty dispute escalation](docs/development/warranty-dispute-escalation.md).

## Capabilities and status

| Role | Implemented | In progress or planned |
| --- | --- | --- |
| **Customer** | Email verification and account recovery, profile, request drafts with media and location, request submission and cancellation within lifecycle rules, offer comparison and acceptance, private messaging, bookings and completed repair history. In the journey preview, customers can follow travel, verify provider identity, and share location by consent. They can confirm completion or raise a concern after the provider reports an outcome, and leave one optional review after an eligible completion. | Detailed lifecycle acceptance is ongoing. Warranty claims, mutual revisit scheduling and separate repair tracking are implemented. Customer warranty dispute escalation is implemented; manual acceptance and Admin dispute review/resolution remain deferred. |
| **Service provider** | Registration and recovery, document and skill submission, verification status, eligible job feed, quote submission, My Bids, messaging, assigned bookings, private before/after repair evidence, service outcome and read-only received reviews. Departure, location sharing and arrival are available for enrolled preview bookings. Accepted warranty claims also support separate scheduled repair tracking and parts agreement records. | After-repair and review camera acceptance is pending. Earnings and payouts are not integrated. |
| **Admin** | The separate Admin API supports staff sign-in and sessions, customer search and account moderation, provider listing, document review, interview scheduling and results, skill assessment and final approval. | The standalone Admin web app is a UI prototype with mock data and local sign-in state. Connecting it to the Admin API and implementing the remaining operational modules are future work. |
| **Native mobile** | The marketplace web app supports mobile browser use and local HTTPS camera and location testing. | React Native and Expo are planned. The repository contains two web applications. |

## System architecture

```mermaid
flowchart LR
    Client["Marketplace web app<br/>Customer and provider"]
    AdminUI["Admin web app<br/>Mock prototype"]
    Map["MapLibre + public map tiles"]
    Cloud["Cloudinary<br/>Uploads and signed delivery"]
    Router["Private OSRM<br/>Pakistan road graph"]
    DB[("PostgreSQL")]

    subgraph Backend["Shared Node.js / Express process"]
        HTTP["Marketplace REST<br/>/api"]
        Realtime["Socket.IO<br/>Chat and booking updates"]
        Prisma["Prisma + PostgreSQL adapter"]
        AdminAPI["Separate Admin Express modules<br/>/api/admin"]
        AdminPG["Restricted Admin pg connection"]

        HTTP --> Prisma
        Realtime --> Prisma
        AdminAPI --> AdminPG
    end

    Client -->|REST| HTTP
    Client <-->|Socket.IO| Realtime
    Client --> Map
    AdminUI -.->|Planned API integration| AdminAPI
    Prisma --> DB
    AdminPG -->|Scoped grants and approved functions| DB
    HTTP -->|Media upload and cleanup| Cloud
    AdminAPI -->|Authorized verification document retrieval| Cloud
    Client -->|Permitted media delivery| Cloud
    HTTP -->|Authorized route coordinates| Router
```

The marketplace and Admin routes share one server process and database. Admin uses its own authentication, permissions and restricted database connection. The dashed line shows the intended integration of the current mock Admin UI. Schema and migration ownership live in [Backend/prisma](Backend/prisma).

## Service lifecycle

```mermaid
flowchart TD
    Draft["Customer creates a service request"]
    Bids["Eligible providers submit bids"]
    Choice["Customer compares offers and accepts one"]
    Booked["Confirmed booking"]
    Journey["Provider starts journey<br/>Optional live location"]
    Arrive["Provider marks arrival<br/>Live sharing ends"]
    Identity{"Customer verifies provider identity"}
    Blocked["Mismatch recorded<br/>Repair start blocked"]
    Before["Provider submits before-repair evidence"]
    Repair["Repair in progress"]
    Outcome["Provider reports outcome<br/>After-repair evidence required"]
    Decision{"Customer decision"}
    Concern["Open concern<br/>Completion blocked"]
    Complete["Completed booking"]
    Review["Optional verified-booking review"]

    Draft --> Bids --> Choice --> Booked
    Booked -->|Development journey preview| Journey
    Journey --> Arrive --> Identity
    Identity -->|Confirmed| Before --> Repair
    Identity -->|Mismatch| Blocked
    Booked -->|Eligible legacy direct start| Repair
    Repair --> Outcome --> Decision
    Decision -->|Raise concern| Concern
    Decision -->|Confirm completion| Complete --> Review
```

Preview enrollment applies to newly accepted bookings while enabled. Existing bookings retain their recorded lifecycle. Confirming completion acknowledges that the service ended, including when the reported repair outcome was partial or unresolved. [Journey enrollment](docs/development/job-journey-tracking.md) · [Completion rules](docs/development/job-completion-evidence.md) · [Provider reviews](docs/development/provider-reviews.md)

## Technology stack

Versions below are resolved from the tracked lockfiles unless otherwise noted. Client and Admin use independent lockfiles.

| Layer | Technology | Purpose |
| --- | --- | --- |
| 🖥️ Web UI | React **19.3.0** client / **19.3.1** Admin, Vite **8.3.4** / **8.3.8** | Marketplace and Admin prototype, with separate dev and build workflows |
| 🎨 Styling and icons | Tailwind CSS **4.3.3** client / **4.3.5** Admin, Lucide React **1.77.0** Admin | Responsive styling and Admin iconography |
| 🧭 Client state and validation | Redux Toolkit **2.13.0**, Zod **4.6.7**, Axios **1.20.0** | Session and application state, form schemas and REST calls |
| ⚙️ API | Node.js **22.12+** on the 22.x line for local setup, Express **5.2.1**, tsx **4.23.15** | REST services and the development runner |
| 🗄️ Persistence | PostgreSQL **18+** with UTF-8, Prisma **7.10.0**, pg **8.23.1** | Marketplace data, migrations and the restricted Admin database connection |
| 🔄 Real-time | Socket.IO and client **4.8.4** | Private chat and booking/location notifications |
| 🗺️ Maps and routing | MapLibre GL JS **6.19.0**, OpenFreeMap tiles, OSRM **6.0.0** | Map rendering and optional private road routes, distance and ETA |
| 📸 Media | Cloudinary SDK **2.11.0**, Sharp **0.35.5**, Multer **2.4.0**, FFmpeg / ffprobe | Storage, file upload handling, image decoding and request video processing |
| ✉️ Email | Brevo transactional HTTP API | Verification and password recovery email, plus customer moderation notifications |
| 🧪 Test tooling | Node.js test runner, PGlite **0.4.3**, disposable PostgreSQL | Client and API behavior, selected embedded database checks, real transaction and permission tests |

## Repository structure

```text
Fixly/
├── Backend/
│   ├── .env.example
│   ├── prisma7.config.ts
│   ├── prisma/                      # Schema, migrations, seeds and Admin grants
│   ├── src/
│   │   ├── app.js                   # HTTP and Socket.IO startup
│   │   ├── createApp.js             # Express route composition
│   │   ├── controllers/
│   │   ├── routes/
│   │   ├── services/
│   │   └── admin/                   # Separate auth, customers and providers modules
│   │       └── test/
│   ├── test/                        # Marketplace API and PostgreSQL suites
│   ├── docs/                        # API and Admin module guides
│   └── developer-notes/
├── Frontend/
│   ├── Fixly-Client/
│   │   ├── .env.example
│   │   ├── src/                     # Customer and provider web application
│   │   └── test/
│   └── Fixly-Admin/
│       └── src/                     # Admin web prototype and mock data
├── infrastructure/
│   └── osrm/                       # Compose, graph setup, updates and verification
├── docs/
│   └── development/                 # Marketplace workflow and feature guides
└── README.md
```

## Local setup

### 1. Install prerequisites and dependencies

Use Node.js 22.12 or later on the 22.x release line, npm, and a local PostgreSQL 18+ UTF-8 server with `psql`, `createuser` and `createdb`. Install FFmpeg and ffprobe on `PATH` to exercise request video uploads. Prepare your own Cloudinary account for media and a Brevo API key with an authorized sender for email flows. Docker Engine and Compose v2 are needed only for local OSRM.

From the repository root:

```sh
npm --prefix Backend ci
npm --prefix Frontend/Fixly-Client ci
npm --prefix Frontend/Fixly-Admin ci
cp Backend/.env.example Backend/.env
cp Frontend/Fixly-Client/.env.example Frontend/Fixly-Client/.env
```

For an existing setup, edit its local environment files in place. Keep secrets out of version control and use one assignment per variable, including `JWT_SECRET`.

### 2. Set up PostgreSQL and environment variables

Run these commands with a local PostgreSQL administrator that can create roles and databases. The first prompts for a password for the new development login.

```sh
createuser --pwprompt fixly_dev
createdb --owner=fixly_dev fixly_db
```

Set the following values in `Backend/.env`. Replace illustrative values with local configuration. Percent-encode special characters in database URL credentials.

```dotenv
NODE_ENV=development
PORT=5000
FIXLY_BIND_HOST=127.0.0.1
DATABASE_URL=postgresql://fixly_dev:replace-with-url-encoded-password@127.0.0.1:5432/fixly_db
JWT_SECRET=replace-with-a-locally-generated-secret
JWT_EXPIRES_IN=7d
CLIENT_URL=http://localhost:5173
CLOUDINARY_CLOUD_NAME=your-cloud-name
CLOUDINARY_API_KEY=your-cloudinary-key
CLOUDINARY_API_SECRET=your-cloudinary-secret
BREVO_API_KEY=your-brevo-key
BREVO_SENDER_EMAIL=verified-sender@example.invalid
BREVO_SENDER_NAME=Fixly
```

Generate a local JWT secret privately with `node -e "console.log(require('node:crypto').randomBytes(32).toString('base64url'))"`. In `Frontend/Fixly-Client/.env`, set `VITE_API_URL=http://localhost:5000`. An optional `VITE_SERVICE_MAP_STYLE_URL` overrides the default OpenFreeMap style. Leave the Admin settings blank until the Admin API is provisioned.

<details>
<summary>Optional marketplace settings</summary>

| Variable | Use |
| --- | --- |
| `EMERGENCY_BIDDING_DURATION_MINUTES` | Emergency bidding duration. Default 15, accepted range 15–30 minutes. |
| `JOB_JOURNEY_PREVIEW_ENABLED` | Set to `true` with `NODE_ENV=development` before accepting a new bid to enroll the booking. |
| `PROVIDER_BID_VERIFICATION_REQUIRED` | Keep the default strict policy. The [verification policy](docs/development/provider-bid-verification-policy.md) describes the local override. |
| `BOOKING_OSRM_URL` | Optional private routing origin. Leave blank for tracking without road routes or ETA. |
| `AUTH_COOKIE_SECURE` | Set to `true` when using the HTTPS mobile proxy. |

</details>

### 3. Apply migrations and seed service categories

From the repository root:

```sh
cd Backend
npx prisma validate --config prisma7.config.ts
npx prisma migrate deploy --config prisma7.config.ts
npx prisma generate --config prisma7.config.ts
npx tsx prisma/seedCategories.js
```

The category seed is guarded for development on loopback PostgreSQL port **5432**, database **`fixly_db`**. It inserts missing canonical categories and preserves existing entries. Review aliases such as Electrical before seeding because Electrician can be added alongside them.

### 4. Start the backend and both web apps

Use separate terminals from the repository root.

| Application | Command | Local address |
| --- | --- | --- |
| Express and Socket.IO | `cd Backend && npm run dev` | `http://localhost:5000` |
| Marketplace web | `cd Frontend/Fixly-Client && npm run dev -- --strictPort` | `http://localhost:5173` |
| Admin prototype | `cd Frontend/Fixly-Admin && npm run dev -- --host 127.0.0.1 --strictPort` | `http://127.0.0.1:5174` |

Use the exact marketplace origin configured in `CLIENT_URL` so the browser, CORS and Socket.IO agree. The [Admin prototype source](Frontend/Fixly-Admin/src/context/AdminContext.jsx) uses demo sign-in state and sample data. Use synthetic data when exploring it. The prototype requires no frontend environment file.

<details>
<summary>Provision the separate Admin API locally</summary>

The Admin API is optional for the marketplace setup. Its health endpoint is `/api/admin/health`. Authenticated endpoints require explicit staff provisioning and restricted PostgreSQL access. Run these steps only against your local development database.

1. If provisioning Admin on a fresh database, create its PostgreSQL **login** before running migrations. Use the name `fixly_admin_auth_runtime` with a privately chosen password, no role memberships, and no elevated attributes. On PostgreSQL setups where `PUBLIC` can create objects in the `public` schema, revoke that grant as the schema owner on the disposable local database. The runtime login must have neither schema creation privileges nor direct access to the marketplace `User` table.
2. After migrations, apply the grant files from `Backend` as the migration object owner. If the runtime role was created after migrations, also apply the scoped `GRANT EXECUTE` from the [customer moderation migration](Backend/prisma/migrations/20261121000100_customer_moderation/migration.sql) as its function owner. Use the local owner connection and enter its password when prompted.

   ```sh
   for grants in admin-auth-grants admin-customer-read-grants admin-customer-search-grants \
     admin-provider-read-grants admin-provider-document-review-grants \
     admin-provider-interview-grants admin-provider-approval-grants; do
     psql -X -v ON_ERROR_STOP=1 -h 127.0.0.1 -U fixly_dev -d fixly_db -f "prisma/${grants}.sql" || break
   done
   ```

3. Set `ADMIN_FRONTEND_ORIGIN=http://127.0.0.1:5174` for the approved local test origin, and set `ADMIN_DATABASE_URL=postgresql://fixly_admin_auth_runtime:replace-with-url-encoded-password@127.0.0.1:5432/fixly_db`. Set `ADMIN_AUTH_KEY` to a generated 32-byte base64url value. The database host, port and name must match `DATABASE_URL`. `ADMIN_TRUSTED_PROXY_IPS` is optional and accepts exact trusted IPs.
4. Use a trusted local operator to provision a verified `ADMIN` user and the matching enabled `AdminStaff` row, with normalized email, dedicated bcrypt password hash, `admin:access`, and the required feature permissions. The optional `npx tsx prisma/seedAdmin.js` can create the underlying local `User` using privately supplied `ADMIN_FULL_NAME`, `ADMIN_EMAIL`, `ADMIN_PHONE` and `ADMIN_PASSWORD`. The separate staff password material can be generated privately with `node src/admin/scripts/password-material.js`.
5. For optional service catalog access, provision the distinct `fixly_admin_catalog_runtime` login, install `prisma/admin-service-catalog-grants.sql` as owner, and set `ADMIN_CATALOG_DATABASE_URL` for the same database target. Configure both PostgreSQL bind parameter logging limits to zero and assign catalog permissions explicitly. [Service catalog and rollout](Backend/docs/Module-4.3-Service-and-Category-Management/Feature-01-Service-Category-and-Subcategory-Management.md)
6. Restart Express and exercise `/api/admin/auth/session` and the authorized feature endpoints with an API client. The prototype browser UI does not use these endpoints. [Admin authentication and staff provisioning](Backend/developer-notes/admin-authentication-implementation.txt) · [Admin feature permissions](Backend/docs/Module-4.2-Service-Provider-Management/Feature-04-Provider-Skill-and-Final-Approval.md)

</details>

### Optional road routing

On Linux or WSL with Docker access, follow the [OSRM runbook](infrastructure/osrm/README.md) for system requirements and disk space. From the repository root:

```sh
(cd infrastructure/osrm && ./setup.sh && ./verify.sh)
```

The scripts prepare a Pakistan road graph and bind OSRM to `127.0.0.1:5001`. Set `BOOKING_OSRM_URL=http://127.0.0.1:5001` and restart Express. Location sharing remains available when routing is disabled or unavailable.

## HTTPS mobile testing

Use a trusted LAN, a disposable booking, and the development computer's LAN IPv4 address. Both devices must be on the same network. The phone must trust the local CA, and the certificate must include the selected IP in its subject alternative names. Install `mkcert` or use your organization's local CA. With `mkcert`, set these variables to match your setup:

```sh
# Replace the documentation address with your development computer's LAN IP.
export FIXLY_LAN_IP=192.0.2.10
export FIXLY_CERT_DIR="$HOME/.local/share/fixly-certs"
mkdir -p "$FIXLY_CERT_DIR"
mkcert -install
mkcert -cert-file "$FIXLY_CERT_DIR/fixly.pem" -key-file "$FIXLY_CERT_DIR/fixly-key.pem" "$FIXLY_LAN_IP" localhost 127.0.0.1
```

Use `mkcert -CAROOT` to locate `rootCA.pem`. Install that certificate as a trusted user CA on the test phone. Keep the CA private key and the server key on the development computer. Set the same `FIXLY_LAN_IP` in both terminals and export `FIXLY_CERT_DIR` in the frontend terminal if it differs from the default.

```sh
# Backend terminal, from Backend
PORT=5000 FIXLY_BIND_HOST=127.0.0.1 NODE_ENV=development JOB_JOURNEY_PREVIEW_ENABLED=true \
  CLIENT_URL="https://${FIXLY_LAN_IP}:5173" AUTH_COOKIE_SECURE=true npm run dev
```

```sh
# Frontend terminal, from Frontend/Fixly-Client
npm run dev:https -- --host "$FIXLY_LAN_IP"
```

Open `https://<your-LAN-IP>:5173` in Android Chrome. Sign in again on that HTTPS origin. Allow camera access when using **Take a photo**, and allow location access after choosing **Share My Location**. Vite serves the client and proxies `/api` and `/socket.io`, including WebSocket upgrades, to Express at `127.0.0.1:5000`. Allow LAN access to port **5173** and leave Express and OSRM on loopback. If the LAN IP changes, update the binding and origin and use a certificate covering the new IP. [Mobile tracking walkthrough](docs/development/live-location-tracking.md#optional-https-testing-on-android) · [Camera acceptance notes](docs/development/evidence-form-state-fix.md)

## Security and privacy

| Area | Implemented safeguards |
| --- | --- |
| **Marketplace access** | Role and ownership checks on REST and Socket.IO; verified-account and token-version checks; HttpOnly JWT session cookies with SameSite=Lax and Secure in HTTPS mode; exact frontend origin for credentialed requests. |
| **Admin access** | Separate staff sessions and credentials, explicit permissions, CSRF and origin checks, restricted PostgreSQL role, scoped reads and audited review or moderation operations. |
| **Real-time** | Messages persist before authorized broadcast. Journey and location notifications prompt participants to fetch a fresh authorized REST snapshot. Reconnect and polling recover missed updates. |
| **Media** | Cloudinary handles uploads. Sharp validates evidence and review image contents. Repair evidence and verification documents use authenticated storage with authorized delivery. Published review photos use a separate authenticated namespace and short-lived signed URLs. Review feeds omit customer contact details, precise booking locations and private repair evidence. |
| **Location** | Sharing is opt-in and booking-scoped. The active consent lease and latest usable fix expire. Arrival ends live sharing. The private OSRM router receives route coordinates without participant identity. |

[Pre-bid messaging](Backend/docs/pre-bid-messaging.md) · [Private repair evidence](docs/development/repair-progress-evidence.md) · [Location privacy](docs/development/live-location-tracking.md)

## Testing and development

Run focused suites for the areas you change. From the repository root:

```sh
(cd Frontend/Fixly-Client && node --test test/bookings.test.js test/liveLocation.test.js test/httpsMobile.test.js test/providerReviews.test.js)
(cd Frontend/Fixly-Client && npm run lint && npm run build)
(cd Frontend/Fixly-Admin && npm run build)
(cd Backend && npx prisma validate --config prisma7.config.ts)
(cd Backend && npx tsx --test test/customerOffers.test.js test/completedHistory.test.js)
(cd Backend && node --test src/admin/test/app.test.js src/admin/test/auth.test.js src/admin/test/providers.test.js)
python3 infrastructure/osrm/test-runtime.py
```

Backend tests cover authorization, state transitions, concurrency, database constraints and privacy. Use migrated **disposable PostgreSQL databases** for the real booking, bidding, location, evidence, review and Admin integration suites. Their feature guides document the fixture environment variables and database names. Selected tests mock Cloudinary or email. The frontend tests exercise web state and API boundaries. The OSRM runtime suite stubs Docker and HTTP, while `verify.sh` checks a running router.

For changes to persistence, review the Prisma schema and additive migrations together, validate the schema and regenerate the client. For changes to user flows, run the relevant API and frontend suites and record actual device or browser acceptance separately. Keep request fixtures, credentials and private media outside the repository.

## Documentation

| Topic | Guide |
| --- | --- |
| Request creation and location | [Repair request integration](Frontend/Fixly-Client/docs/repair-request-integration.md) · [Service location selection](docs/development/service-location-selection.md) |
| Discovery, bidding and booking | [Provider job feed](Backend/docs/provider-job-feed.md) · [Bid submission](docs/development/provider-bid-submission.md) · [Offer acceptance](docs/development/customer-bid-acceptance-backend.md) · [Confirmed booking](docs/development/confirmed-booking-frontend.md) |
| Journey through completion | [Live tracking](docs/development/live-location-tracking.md) · [Arrival and identity](docs/development/provider-arrival-verification.md) · [Completion and evidence](docs/development/job-completion-evidence.md) |
| Reviews and camera | [Provider reviews](docs/development/provider-reviews.md) · [Evidence form state and camera](docs/development/evidence-form-state-fix.md) |
| Admin and routing | [Customer management](Backend/docs/Module-4.1-Customer-Management) · [Provider management](Backend/docs/Module-4.2-Service-Provider-Management) · [OSRM runbook](infrastructure/osrm/README.md) |

## Current limitations

- The journey is a development preview and full manual lifecycle acceptance is ongoing. Android Chrome before-repair inline capture, preview persistence and a successful **Start Job** were confirmed by the project maintainer. After-repair and review camera acceptance are pending.
- A full browser reload ends an in-memory photo draft. Camera and geolocation require a secure origin and user permission. Routing uses the Pakistan road extract and does not provide live traffic.
- The Admin browser UI is a prototype. Online payments, commission collection, provider payouts, review moderation and replies, Admin warranty-dispute resolution, and normal booking dispute resolution are outside the implemented marketplace workflow.
- Socket.IO broadcasting and route caching are process-local. Multi-instance coordination and production rollout require separate work.

## FYP team and academic information

Verified team names, student identifiers, institution, program, and supervisor details are unavailable in the repository documentation. This section is reserved for approved academic attribution.

Warranty claims implementation and deployment: [Warranty claims management](docs/development/warranty-claims-management.md).

Warranty revisit scheduling implementation and deployment: [Warranty revisit scheduling](docs/development/warranty-revisit-scheduling.md).

Warranty repair architecture, APIs, migrations and verification: [Warranty repair tracking](docs/development/warranty-repair-tracking.md).

Warranty dispute rules, private evidence, migration and future Admin requirements: [Warranty dispute escalation](docs/development/warranty-dispute-escalation.md).
