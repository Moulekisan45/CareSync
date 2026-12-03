# CareSync final project report

Final release verification on 3 December 2026. Node 22.14.0 and synthetic data were used throughout.

## Executive summary

CareSync connects four role-specific workspaces for government hospital appointments and OPD operations. Phases 1–5 are present. Phase 6 prepared a release candidate with production safeguards, sign-in and keyboard improvements, reproducible demo seeding, a local benchmark, expanded browser journeys and deployment documentation.

## Feature completion matrix

| Capability | Evidence | Remaining coverage |
| --- | --- | --- |
| Four-role sign-in, role navigation, hospital administration | Edge journeys and backend regressions | Full endpoint-by-endpoint authorization certification |
| Patient registration and OTP | Edge registration with mock OTP, backend rate-limit regression | Real OTP delivery |
| Appointments, scheduling, quota, cancellation and family booking | Backend tests and Edge family booking, cancellation, referral and replacement bookings | Broader booking combinations across browser engines |
| Staff OPD intake, tokens, call-next and no-show | Backend concurrency and desk suites, Edge registration, walk-in admission, call-next and doctor completion | Dedicated Edge check-in and emergency workflow |
| Doctor queue, delays, prescriptions, instructions and referrals | Edge and backend suites | Screen-reader and broader accessibility testing |
| Admin resources, scheduling, provisioning, leave decisions and analytics | Edge scoped and global admin journeys, backend tests | Larger installation and load testing |
| Waitlist, notifications, receipts and payment workflows | Backend waitlist, expiry, recovery and payment tests, Edge waitlist acceptance, mock checkout and receipt download | Real payment and messaging providers |
| Deployment | Build, production-mode SPA/health smoke, disposable SQLite migrations | Public deployment, operational recovery drill with real deployment storage, production integrations |

## Completion estimates

Judgment estimates against the requested scope are **90% backend**, **85% frontend** and **88% overall** using equal weighting and rounding. The core workflows, database checks and four-role browser journeys passed. The gaps include real providers, browser coverage of selected remaining paths, broader accessibility verification and larger-scale reliability evidence. These figures represent implementation coverage rather than production readiness.

## Verification

- **Automated suites** — 39 backend and 3 frontend tests passed, with 0 failures. Edge completed the extended role journeys and negative sign-in check.
- **Browser** — Doctor, scoped admin, global admin, patient and staff journeys passed. The release tests add family registration and booking, sandbox checkout with a downloaded receipt, waitlist joining and acceptance after another patient cancels, and staff intake through doctor completion of the same token. All four dashboards passed horizontal-overflow checks at 320, 390, 768 and 1440 px in Edge. The failed sign-in produced only the expected HTTP 401 and displayed an inline alert. No other console or network errors were reported.
- **Accessibility** — Tested keyboard navigation to the skip link, focus landing in main content, labels on login and registration inputs, primary button contrast of at least 4.5:1, and cancellation focus on open and return on dismissal. Scope is focused smoke coverage.
- **Build and production rehearsal** — Vite transformed 118 modules. JavaScript was 356.90 kB raw and 105.73 kB gzipped. The production health endpoint and SPA shell responded successfully, and the built JavaScript omitted demo convenience credentials.
- **Database** — A synthetic four-table legacy database upgraded through 008 and preserved linked records. Repeat initialization, integrity and foreign-key checks passed. A synthetic WAL database was backed up with `VACUUM INTO` and restored independently. The restored appointment retained its pre-backup state and foreign keys. The actual `caresync.db`, WAL and SHM hashes were identical before and after the checks.
- **Performance** — Final staged snapshot p50/p95 in milliseconds: filtered doctor search 5.327/9.211, appointment booking 18.110/24.626, queue pause/resume 8.061/9.313, administrator analytics 10.695/15.676, indexed appointment read 0.011/0.018. Simultaneous bookings produced one HTTP 201 and one HTTP 409. See [method and conditions](docs/TESTING.md).

## Security audit and bugs fixed

Phase 2 controls were rechecked through existing tests for scoping, ownership, queue privacy, JWT startup policy and webhook behavior. Phase 6 disabled the test limiter override and mock messaging in production, removed OTP and notification body logging, and set production CORS to same origin by default. The seed command now requires a fresh explicit SQLite file and rejects production or existing paths. Failed login remains on the page with an associated accessible message. The login demo buttons are development-only. Phase 6 added reduced-motion support, focus indication, a skip link and responsive card spacing.

The release review checked tracked filenames, staged content and reachable history with targeted patterns. The legacy hardcoded JWT fallback remains in preserved Git history. The maintainer confirmed that CareSync has only run locally. The current application requires a strong JWT signing key in production. Treat the historical fallback as public if publishing the repository. Replace it and invalidate old sessions anywhere it was used. Pattern scans provide limited evidence and do not replace an independent security review.


## Changed files

Backend changes cover `server.js`, `db/seed.js`, `middleware/rateLimit.js`, `providers/{notificationProvider,otpProvider}.js`, and `services/notificationService.js`. New backend files are `.env.example`, `scripts/benchmark.cjs`, and `tests/release.test.js`. Frontend changes cover `index.html`, `src/App.jsx`, `src/index.css`, `src/api/axios.js`, `src/pages/Login.jsx`, and `tests/phase5-browser.cjs`. Documentation includes `.gitignore`, the five root project documents, this report, and the six guides under `docs/`. Final verification further changed `frontend/src/index.css`, `frontend/src/pages/Register.jsx`, `frontend/src/pages/PatientDashboard.jsx`, `frontend/tests/phase5-browser.cjs`, `backend/tests/release.test.js` and the release documentation. No application schema migration was added.

## Final verification fixes

- Darkened shared primary and destructive button colors to improve text contrast.
- Linked registration labels to inputs and gave registration errors an alert role.
- Focused the cancellation confirmation or exceptional-cancellation reason when opened, and returned focus to its trigger when dismissed.

## Run and demonstrate

Use the [exact PowerShell commands and synthetic accounts](docs/DEMO_GUIDE.md). For production-mode local startup, environment variables and SQLite backup guidance, see [deployment preparation](docs/DEPLOYMENT.md). No external deployment was performed.

## Local commit sequence

1. Database migrations and guarded synthetic seeding.
2. Authentication, OTP, rate limits and audit handling.
3. Hospitals, department assignments and schedule protection.
4. Booking, OPD, waitlist and payment services.
5. Operational, clinical and administrative API wiring.
6. Patient dashboard, search, booking and shared UI.
7. Staff OPD desk and navigation.
8. Doctor dashboard and delay-report authorization handling.
9. Administrator dashboard and remaining role routing.
10. Automated tests and SQLite recovery.
11. Documentation, benchmarks and deployment configuration.

## Verdict

**Academic demo** — Ready on the verified release candidate with a disposable synthetic database.
**Portfolio** — Ready as a documented synthetic demonstration.
**Production** — Pending the provider, operational and security work above.

The release was prepared in local Git commits. Public publication and deployment require separate approval.
