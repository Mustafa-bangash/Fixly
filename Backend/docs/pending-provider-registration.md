# P2.3 pending provider registration

Provider registration now stays in `PendingProviderRegistration` until email
verification succeeds. The initial policy is a fixed **24-hour** pending lifetime,
measured from signup, with no extension on resend or recovery. OTPs and recovery
secrets expire in **five minutes**. This is a backend contract change; P2.4 must
adapt the provider UI. Customer contracts are unchanged.

## Database setup

The additive migration `20261030000000_pending_provider_registration` only creates
a new table and indexes. It does not alter, delete or backfill existing Users,
profiles or OTPs. It has not been applied to any database during P2.3.

After confirming `DATABASE_URL` points to your **local development database**, run
from `Backend`:

```sh
npx prisma migrate dev --config prisma7.config.ts
npx prisma generate --config prisma7.config.ts
```

The first command applies outstanding migrations to that local database and can
ask about drift; review any prompt rather than resetting a database containing
valuable data. Client generation only updates ignored generated files. Do not run
these migration commands against production as part of this phase.

## HTTP contracts

All paths below are relative to `/api/auth`. Requests and responses are JSON.
The browser must send credentials (including on signup failure with status 503).
No pending operation sets the authenticated `fixly_token` cookie.

| Method / path | Input | Success / behavior |
| --- | --- | --- |
| POST `/provider/signup` | `fullName`, `email`, `phone`, `password` | 201 `{message, pending: true, expiresAt}` and pending cookie. No `user` or auth session. 503 with the same pending fields/cookie when delivery fails; registration remains resumable. |
| GET `/provider/pending-registration` | pending cookie | 200 `{pending: true, expiresAt}`. No stored personal details returned. Missing/expired challenge: 400. |
| POST `/provider/verify-email` | `{otp}` plus pending cookie | 200 `{message: "Email verified successfully"}`; clears pending cookie. Atomically creates verified PROVIDER User and ProviderProfile with professional `isVerified: false`, then deletes consumed pending row. Login is a separate request. |
| POST `/provider/resend-otp` | pending cookie; body may be `{}` | 200 `{message: "Verification code sent"}`. Cooldown/hour cap: 429; delivery failure: 503. Replaces prior OTP and invalidates outstanding recovery secret. |
| POST `/provider/recover-registration` | `{email}` | Always 200 `{message: "If an eligible pending registration exists, recovery instructions will be emailed if permitted."}` for valid email, including unknown, expired, limited and mail-failure cases. No cookie or registration details returned. Email includes a new OTP and a 256-bit recovery secret. |
| POST `/provider/recover-registration/confirm` | `{recoveryToken, newPassword}` | 200 `{pending: true, expiresAt}` plus rotated pending cookie. Requires unexpired emailed secret and a valid new password. Replaces pending password hash, consumes recovery secret and invalidates old browser challenge. Must still submit emailed OTP to `/provider/verify-email`. |

Invalid input/challenges/OTPs return 400; exhausted OTP attempts return 429.
Conflicting permanent or pending email at signup, or permanent email/phone conflict
at finalization returns 409. Unexpected database failures return sanitized 500.
An expired cookie must be replaced through fresh signup or recovery. Pending
verification ignores any supplied email; the cookie alone selects the challenge.
A conflict at finalization creates no profile and rolls back pending consumption.

## Security and compatibility

- Existing input validation is retained: normalized lowercase/trimmed email,
  trimmed phone/name, minimum eight password characters and maximum 72 UTF-8 bytes.
- Passwords and six-digit OTPs use bcrypt cost 10. Browser and email recovery
  secrets use 32 random bytes; only their SHA-256 hashes are stored. The recovery
  secret is delivered in the email body, never in a URL, log or JSON response.
- Pending cookie: HttpOnly, SameSite=Lax, Secure in production, path
  `/api/auth/provider`, lifetime up to the original pending expiry. Use HTTPS in
  production. This cookie never authorizes `/me`, sockets or provider dashboards.
- Five guesses per OTP, 60-second resend cooldown, five sends in a rolling hour,
  shared across signup, resend and recovery. Failed sends count toward limits.
  Existing IP signup/request/verification limiters also protect the new routes.
- PostgreSQL row locks serialize pending mutation. OTP attempt failures commit
  their counters. Successful creation and deletion occur in one transaction;
  database uniqueness constraints arbitrate races with customer/legacy signup.
- Email is unique among pending rows. Pending phones deliberately do not reserve
  a permanent identity: permanent User phone uniqueness is checked at signup and
  enforced again on final creation. An unverified signup cannot indefinitely
  reserve someone else's phone. Pending email cannot be overwritten while valid.
- Cross-device recovery requires a new password to avoid activating an unknown
  password supplied by another person who initiated signup with that email.
- Customer signup, auth, password recovery and role isolation are retained.
  Legacy unverified providers continue to use `{email, otp}` verification and
  `{email}` resend **without a pending cookie**. Those paths only access permanent
  Users of the expected role; they never finalize a new pending registration.
  No existing account is deleted or converted.
- Expired pending rows are rejected immediately and removed lazily when the same
  email signs up again. There is no scheduled retention cleanup yet; consider an
  operational purge of expired pending records before production rollout.
- Existing IP rate limits use the existing in-process store; multiple backend
  instances need a shared limiter store for cluster-wide IP limits. Per-pending
  limits and correctness remain database enforced.

## Validation and P2.4 handoff

`node --import tsx --test --test-reporter=spec test/providerAuth.test.js test/passwordRecovery.test.js`
uses real routes, services, crypto, JWT, cookies and limiters, with serialized
in-memory persistence/rollback and stubbed Brevo delivery. It covers new pending
flows plus legacy provider/customer regressions. It does not prove actual
PostgreSQL locking or live Brevo delivery. Run migration and concurrent API smoke
tests against a disposable local PostgreSQL database before rollout.

P2.4 must implement credentialed requests, pending resume, the new signup response,
503 pending-state handling, recovery secret/new-password entry, OTP submission,
and the separate login step. Frontend files are intentionally untouched in P2.3.

P2.3 validation results: the targeted authentication run passed **66/66** tests.
The complete `node --import tsx --test --test-reporter=spec test/*.test.js`
backend regression run passed **181/181** tests. Prisma validation and generation
passed. The new migration table/index SQL matches offline Prisma schema-diff
output. A migration-directory diff requires an unconfigured shadow database and
was not performed; no database migration was applied. HTTP tests required
permission to bind localhost because the sandbox initially rejected `listen`.
