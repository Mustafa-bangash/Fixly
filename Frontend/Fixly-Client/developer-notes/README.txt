FIXLY - FRONTEND/FIXLY-CLIENT DEVELOPER NOTES
Inspected 2026-10-30 on feature/provider-backend-integration.
Updated for P2.4 pending-provider frontend integration on the same branch.

SCOPE AND HOW TO READ
This is the canonical functionality-based plain-text index for this application.
Source maps use paths relative to Frontend/Fixly-Client/ (e.g. src/...), not this folder.
Sibling .txt references are relative to this folder. Cross-application note paths
below are relative to this folder. No credentials are documented.

Read items 01-03 first, then follow your feature vertically from UI through API,
controller/service and model. Read testing/maintenance last before making changes.
Every functionality note contains status, purpose, ASCII architecture, source map,
execution flow, model, API, cross-app communication, security, failures, testing,
maintenance and limitations. Diagrams describe inspected code, not planned services.

INDEX AND RECOMMENDED READING ORDER
01. system-architecture.txt
    React/Vite boot, routes, layouts, shared components and data flow.
    Counterpart: ../../../Backend/developer-notes/system-architecture.txt
02. sessions-routing.txt
    Cookie-confirmed session restoration and customer/provider route isolation.
    Counterpart: ../../../Backend/developer-notes/security.txt
03. api-state.txt
    Axios configuration, API adapters, Redux and asynchronous boundaries.
    Counterpart: ../../../Backend/developer-notes/system-architecture.txt
04. customer-auth.txt
    Customer signup/login/OTP/logout screen integration.
    Counterpart: ../../../Backend/developer-notes/customer-auth.txt
05. provider-auth.txt
    Pending signup/OTP, same-browser resume, recovery and legacy cookie isolation.
    Counterpart: ../../../Backend/developer-notes/provider-registration.txt
06. password-recovery.txt
    Role-aware forgot/reset forms and validated API payloads.
    Counterpart: ../../../Backend/developer-notes/password-recovery.txt
07. profiles.txt
    Customer settings, saved text address, state sync and photo menu.
    Counterpart: ../../../Backend/developer-notes/profiles.txt
08. repair-requests.txt
    Staged draft/upload/submit and interrupted-write handling.
    Counterpart: ../../../Backend/developer-notes/repair-requests.txt
09. requests.txt
    Owned request list/detail, grouping and retry/stale-result protection.
    Counterpart: ../../../Backend/developer-notes/repair-requests.txt
10. dashboard.txt
    Real services/search/active request and static tip boundaries.
    Counterpart: ../../../Backend/developer-notes/dashboard.txt
11. offers.txt
    Recorded offers/detail, decimal display and disabled write boundaries.
    Counterpart: ../../../Backend/developer-notes/offers.txt
12. chat.txt
    Customer HTTP history, real-time rooms/sends and uncertain delivery.
    Counterpart: ../../../Backend/developer-notes/chat.txt
13. completed-history.txt
    Completed jobs, receipts/warranties and incomplete claim actions.
    Counterpart: ../../../Backend/developer-notes/completed-history.txt
14. header-connectivity.txt
    Shared menus/logout, empty alerts and browser offline state.
    Counterpart: ../../../Backend/developer-notes/security.txt
15. public-emergency.txt
    Landing/legal/information pages, catalog tiles and static guides.
    Counterpart: ../../../Backend/developer-notes/categories-admin.txt
16. provider-prototypes.txt
    Mock onboarding/jobs/bids/stages/earnings/reviews inventory.
    Counterpart: ../../../Backend/developer-notes/database.txt
17. testing-maintenance.txt
    Node/JSX test boundaries, maintenance and manual verification gaps.
    Counterpart: ../../../Backend/developer-notes/testing-operations.txt

IMPLEMENTATION STATUS AT INSPECTION
- Implemented code: customer authentication/profile/address/photo; repair draft,
  upload and submit; owned requests/details; dashboard data via existing reads;
  customer offers/history reads; private conversation persistence and customer
  Socket.IO chat; public catalog; repair-media cleanup and operational seed tools.
- P2.4 implemented: provider pending signup/structured 503 handling, cookie-only OTP,
  same-browser resume checks, cross-device secret/new-password recovery, separate
  login and cookie-omitting explicit legacy verification/resend. No pending session
  is authenticated. Native browser/CORS/HTTPS/live mail validation remains separate.
- Backend P2.3 local migration and 18 real-PostgreSQL cases were verified previously;
  this phase neither reapplied migrations nor contacted the database/live Brevo.
- Customer read workflows do not supply provider write workflows for bid acceptance,
  completion or payment. Account password reset remains separate from registration
  recovery. Existing layouts/styles are preserved; small recovery controls added.
- Mocked: provider onboarding submission, business dashboard stats/jobs/bids,
  job advancement, earnings and reviews. Customer unsupported action/claim shells
  do not persist transactions.
- Schema/planned only: full professional approval, matching/broadcast writer,
  job progression, payment/rating/claim writes, notifications/unread, GPS tracking,
  recurring reminders/repeat-problem workflow and payouts. Read projections of
  some of these models exist; that is different from write functionality.

VERIFICATION AND PRESERVATION
The original documentation backfill was read-only except its note files. P2.4
subsequently implemented only frontend auth integration and updated these notes.
257 frontend cases pass across 11 files, including 60 provider-auth cases; modified-
file lint and production build pass. Full lint still fails on two unchanged unused
imports in ProviderRequestsPage. Existing >500 kB chunk warning remains.
No backend/schema/migration/config/CSS/business-screen changes, dependency installs,
DB writes/live emails, commits/pushes/merges or branch switch. Prior uncommitted
work is preserved. See testing-maintenance.txt for exact commands/evidence limits.

RELATED EXISTING DOCUMENTS (PRESERVED)
../README.md - React/Vite template README, not the application architecture guide.
../docs/repair-request-integration.md - earlier workflow/UI/manual test report.
../docs/category-alignment-plan.md - historical approved local alignment record.
Read testing-maintenance.txt for test commands and evidence limits; discrepancies
are indexed in ../../../Backend/developer-notes/testing-operations.txt.
