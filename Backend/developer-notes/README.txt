FIXLY - BACKEND DEVELOPER NOTES
Inspected 2026-10-30 on feature/provider-backend-integration.
Updated after local P2.3 migration/integration verification on 2026-10-30.

SCOPE AND HOW TO READ
This is the canonical functionality-based plain-text index for this application.
Source maps use paths relative to Backend/ (e.g. src/...), not this folder.
Sibling .txt references are relative to this folder. Cross-application note paths
below are relative to this folder. No credentials are documented.

Read items 01-03 first, then follow your feature vertically from UI through API,
controller/service and model. Read testing/maintenance last before making changes.
Every functionality note contains status, purpose, ASCII architecture, source map,
execution flow, model, API, cross-app communication, security, failures, testing,
maintenance and limitations. Diagrams describe inspected code, not planned services.

INDEX AND RECOMMENDED READING ORDER
01. system-architecture.txt
    Express startup, HTTP/socket wiring and external dependencies.
    Counterpart: ../../Frontend/Fixly-Client/developer-notes/system-architecture.txt
02. database.txt
    Prisma/PostgreSQL model boundaries and migration inventory.
    Counterpart: ../../Frontend/Fixly-Client/developer-notes/api-state.txt
03. security.txt
    Authentication/role/ownership controls and known security boundaries.
    Counterpart: ../../Frontend/Fixly-Client/developer-notes/sessions-routing.txt
04. customer-auth.txt
    Customer registration, verification, login and cookie sessions.
    Counterpart: ../../Frontend/Fixly-Client/developer-notes/customer-auth.txt
05. provider-registration.txt
    Provider pending lifecycle, resume/recovery, atomic creation and legacy auth.
    Counterpart: ../../Frontend/Fixly-Client/developer-notes/provider-auth.txt
06. otp-email.txt
    OTP hashing/attempts/resend policy and Brevo delivery.
    Counterpart: ../../Frontend/Fixly-Client/developer-notes/customer-auth.txt
07. password-recovery.txt
    Verified-account reset and token-version invalidation.
    Counterpart: ../../Frontend/Fixly-Client/developer-notes/password-recovery.txt
08. profiles.txt
    Allowed profile/address edits and Cloudinary avatar lifecycle.
    Counterpart: ../../Frontend/Fixly-Client/developer-notes/profiles.txt
09. categories-admin.txt
    Public catalog, guarded category seed and separate admin bootstrap.
    See admin-service-category-management.txt for lifecycle and deployment.
    Counterpart: ../../Frontend/Fixly-Client/developer-notes/public-emergency.txt
10. repair-requests.txt
    Draft creation, validation, submission and owned reads.
    Counterpart: ../../Frontend/Fixly-Client/developer-notes/repair-requests.txt
11. media-storage.txt
    Cloudinary repair images, MP4 processing and compensation.
    Counterpart: ../../Frontend/Fixly-Client/developer-notes/repair-requests.txt
12. draft-cleanup.txt
    24-hour repair draft expiry and durable media deletion retry.
    Counterpart: ../../Frontend/Fixly-Client/developer-notes/repair-requests.txt
13. dashboard.txt
    Existing read APIs consumed by customer dashboard.
    Counterpart: ../../Frontend/Fixly-Client/developer-notes/dashboard.txt
14. offers.txt
    Read-only quote/provider projection; absent bid/acceptance writes.
    Counterpart: ../../Frontend/Fixly-Client/developer-notes/offers.txt
15. chat.txt
    Conversations, persisted messages and Socket.IO permissions/events.
    Counterpart: ../../Frontend/Fixly-Client/developer-notes/chat.txt
16. completed-history.txt
    Eligible completed jobs and truthful payment/warranty projections.
    Counterpart: ../../Frontend/Fixly-Client/developer-notes/completed-history.txt
17. testing-operations.txt
    Test evidence, operational caveats and documentation discrepancy register.
    Counterpart: ../../Frontend/Fixly-Client/developer-notes/testing-maintenance.txt

18. admin-provider-skill-and-final-approval.txt
    Admin skill review, final professional approval and skill assessments.
19. admin-provider-activity-monitoring.txt
    Admin bid and booking reports, inclusive Karachi dates, and audited database reads.

IMPLEMENTATION STATUS AT INSPECTION
- Implemented code: customer authentication/profile/address/photo; repair draft,
  upload and submit; owned requests/details; dashboard data via existing reads;
  customer offers/history reads; private conversation persistence and customer
  Socket.IO chat; public catalog; repair-media cleanup and operational seed tools.
- Implemented and verified on local PostgreSQL: pending provider registration,
  cookie resume, cross-device recovery, limits, concurrent finalization and legacy
  compatibility. P2.3 migration applied locally; 18/18 real-DB scenarios passed.
  Brevo fetch was stubbed: no real email/provider calls or inbox delivery proof.
  Original 5 Users/1 ProviderProfile preserved; 19 disposable identities cleaned.
- Partially integrated: provider auth forms use older navigation/503 assumptions.
  No pending resume/recovery adapters/screens yet. Customer read workflows do not
  supply provider write workflows for bid acceptance, completion or payment.
- Mocked: provider onboarding submission, business dashboard stats/jobs/bids,
  job advancement, earnings and reviews. Customer unsupported action/claim shells
  do not persist transactions.
- Implemented: Admin professional approval, individual skill review and skill
  assessments. Stop legacy profile skill writers before migration. See item 18
  for deployment, rollback and PostgreSQL verification details.
- Schema/planned only: matching/broadcast writer,
  job progression, payment/rating/claim writes, notifications/unread, GPS tracking,
  recurring reminders/repeat-problem workflow and payouts. Read projections of
  some of these models exist; that is different from write functionality.

VERIFICATION AND PRESERVATION
The original documentation backfill was read-only except its note files. The
subsequent authorized P2.3 verification applied the existing additive migration to
confirmed local fixly_db, regenerated the ignored Prisma client, validated schema
and ran 18 real-PostgreSQL scenarios plus 181 isolated backend regression tests.
All passed; migration status is up to date, post-application schema diff empty.
Exact commands/guard failures/evidence limits: testing-operations.txt.
No seed/reset/drop/truncate, existing-user alteration, live external-provider call,
frontend change, commit/push/merge/branch switch or P2.4 implementation.
All pre-existing source/config/schema/migration/Markdown work is preserved.
Frontend and existing Markdown notes remain historical pre-migration snapshots;
current local status is authoritative here, database.txt and provider-registration.txt.

RELATED EXISTING DOCUMENTS (PRESERVED)
../docs/provider-job-feed.md - Subfeature 1 provider feed, approved eligibility,
privacy, API contract and current test results (2026-11-17); details/UI pending.
../docs/pending-provider-registration.md - prior P2.3 API and migration handoff.
../docs/profile-management.md - profile contracts and historical manual review.
../docs/customer-request-read-api.md - detailed reads/history/offers contracts.
../../README.md - broad product/technology overview, not verified runtime inventory.
Read testing-operations.txt for discrepancies and safe test/migration guidance.

admin-provider-interview-management.txt - Module 4.2 Feature 3 API revisions, interviewer integrity, permissions, activation and test results.
admin-provider-account-moderation.txt - Module 4.2 Feature 6 state changes, enforcement, outbox and deployment.
