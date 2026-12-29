# Changelog

## CareSync 3.0 · Integrated hospital care

Restricted prescription reads and writes to the doctor’s active hospital profile, including legacy profile-only assignments. Added migration 011, restricted PDF attachments, independent review downloads, prescription corrections, terminal reminder cleanup, specialist translation coverage and continuous return-visit regression. [Requirements matrix](docs/CARE_TRACEABILITY.md)

[Integrated care demo and architecture](docs/INTEGRATED_CARE.md) · [Current verification and limits](docs/INTEGRATED_CARE_VERIFICATION.md) · [Technical walkthrough](docs/CARE_INTERVIEW.md)

The new branch adds pharmacy, laboratory, consent and follow-up workflows with two additive migrations and synthetic fixtures. See the integrated guide for role-specific steps and diagrams.

Earlier sections below retain their release-specific context.

## Unreleased · Intelligent patient flow

- Add wait ranges, scoped live updates, secure QR arrival and paired waiting-room displays with optional Tamil and English speech.
- Rank available hospitals using directory and scheduling data. Add migration 009, synthetic fixtures, regression coverage and benchmark scripts.

## Fictional doctor directory and language improvements

- Add an explicit, repeatable fictional demo directory command with 104 additional doctors and eight hospitals.
- Expand doctor search, add descriptive specialty terms, location filtering, result count and pagination.
- Use patient-friendly labels on the directory and selected patient screens, with English and Tamil controls across public and patient views.
- Add a synthetic directory regression and browser screenshot gallery.

## Professional enhancement and security remediation

- Update Vite and React Router, consolidate sign-in redirects and use Node watch mode for backend development.
- Add CI commands for Node tests, production build and four-role Chromium regression.
- Add Docker Compose configuration for loopback frontend and persistent SQLite storage.
- Serve interactive OpenAPI documentation in development/testing with route coverage and environment regression tests.
- Improve Swagger method contrast and interactive control accessibility. Add synthetic screenshots, portfolio demo script and container instructions.

## Repository release preparation — 3 December 2026

- Grouped the release into eleven dependency-ordered local commits.
- Corrected delay-route authorization error handling and cleared stale administrator alerts after successful retry.
- Made booking fixtures relative to the IST calendar and verified all eight migration IDs.


## Final release verification — 3 December 2026

- Added browser coverage for staff-to-doctor walk-in intake, family booking, waitlist acceptance and sandbox receipt download.
- Verified all dashboards at four widths, improved sampled contrast and labels, and fixed cancellation focus management.
- Added a synthetic SQLite WAL backup/restore regression and documented the historical JWT fallback.


## Phase 6 — 3 December 2026

- Added release regression tests, additional role-based browser coverage and a synthetic local benchmark.
- Hardened production provider, rate-limit and CORS defaults. Restricted demo seeding to a new database.
- Improved sign-in feedback, keyboard navigation, motion preferences and responsive spacing.
- Added system, API, database, testing, deployment and demonstration documentation.

## Phase 5 — 2 December 2026

- Added daily clinic and administrator dashboards with role-specific navigation, OPD consultation controls and hospital analytics filters.
- Added reviewable doctor leave and affected-appointment tracking. Availability closes after approval, and replacement visits require patient consent.
- Added hospital-scoped specialist referrals, referral-quota booking and a patient view for clinical instructions.
- Added administrator account provisioning, hospital and department assignment, and account activation and deactivation. Deactivation revokes existing sessions.
- Added schedule, hospital hours, holiday, break and quota controls with safeguards for existing visits.
- Added migration 008, including a repair for completed visits with unfinished OPD tokens. Queued prescriptions preserve the active consultation until it is completed.
- Added backend scenarios, frontend unit tests and a repeatable Chrome browser test suite with isolated synthetic data.

## Phase 4 — 2 December 2026

- Added the patient dashboard, including an appointment timeline, exceptional cancellation requests and status, waitlist and reschedule offers, and family profiles.
- Enabled registration with an optional development OTP and bookings for the account holder or a family member.
- Added counter payment selection, development-only sandbox checkout, payment history, and receipt viewing and downloads.
- Added a private notification inbox with read and read-all actions.
- Preserved waitlist expiry jobs on rejected responses and prevented stale reschedule offers from reviving inactive appointments.
- Reused the Phase 3 database schema.

## Phase 3 — 2 December 2026

- Added the hospital-scoped staff dashboard with capacity, intake, live queue and consultation controls.
- Routed walk-in booking and token issuance through the existing allocation and quota checks in one transaction.
- Added idempotent check-in, transactional call-next, reviewed status transitions, and audited pause, resume and clinical emergency priority.
- Added migration 007 and seven tests for desk workflows, concurrency and hospital authorization.

## Phase 2 — 2 December 2026

- Scoped queue, leave, payment, cancellation and analytics access to the appropriate hospital or owner.
- Added production JWT validation, current account authorization, verified sandbox callbacks and production restrictions on mock payments.
- Added HTTP security headers and centralized JSON error handling.
- Added non-destructive migration 006 for operational hospital attribution.
- Fixed host-dependent weekday calculations and added a two-hospital regression suite to the default backend test command.
