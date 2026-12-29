# CareSync project audit

## CareSync 3.0 development branch

Review the consent boundary, immutable corrections, in-transit exceptions and document threat model before sharing. Docker and hosted checks remain outstanding. [Requirements matrix](docs/CARE_TRACEABILITY.md)

[Integrated care demo and architecture](docs/INTEGRATED_CARE.md) · [Current verification and limits](docs/INTEGRATED_CARE_VERIFICATION.md) · [Technical walkthrough](docs/CARE_INTERVIEW.md)

Review priorities include specialist authorization, transfer reconciliation, grant expiry, report release, reminder recovery and the remaining limitations in the current verification report.

Earlier sections below retain their release-specific context.

## Patient flow audit

Authorization, replay, hospital reassignment, expiry, rollback and display privacy are covered in the [current verification report](docs/FLOW_VERIFICATION.md). The historical release counts below refer to earlier revisions.

## Fictional doctor directory expansion

The optional demo command adds 104 doctors and eight hospitals to a freshly seeded disposable database. Repeating the command adds no records. The resulting 110 doctors span 14 formal specialties and 10 hospitals. Search accepts a name, formal specialty or plain-language care term alongside hospital, department, district and date filters. Public response privacy and hospital authorization remain covered by the backend suite. Qualification and spoken-language fields are absent from the current schema, so the directory does not claim those details. See [distribution and setup](docs/DOCTOR_DIRECTORY.md).

Release verification used Node.js 22.14.0 and isolated synthetic data.

## Current status

Phases 1–5 are implemented. CareSync uses React, Vite and Tailwind CSS with an Express API, JWT authentication and SQLite through `node:sqlite`. Patients sign in to `/patient/dashboard`, staff to `/staff/opd`, doctors to `/doctor/dashboard` and administrators to `/admin/dashboard`. The Hospital Hub remains available for existing workflows.

## Phase 2 security changes

| Area | Current behavior |
| --- | --- |
| JWT | Production startup requires a strong configured `JWT_SECRET`. Protected routes verify an expiring HS256 token and reload current role and hospital assignments from SQLite. Unassigned staff are denied. |
| OPD and leave | Staff and hospital administrators are scoped to their hospital. Doctors manage their own queue and leave. Patients check in to their own appointments and see an anonymized live queue. Internal leave records are limited to the doctor and authorized hospital personnel or global administrators. |
| Payments | Patients see their own payments. Counter confirmation and receipts require hospital or owner access. The sandbox webhook authenticates the request body before processing it, and retries are checked against their payment and event. Sandbox order creation, callbacks and client confirmation are disabled in production. Free and counter payments remain supported. |
| Cancellation and analytics | Cancellation review is limited to the appointment hospital. Approval updates the request and appointment atomically. Analytics scope all appointment, queue, waitlist, utilization and payment figures to the assigned hospital. Global admins retain system-wide access. |
| Public doctor responses | List and detail responses omit private email, phone and account identifiers. Booking profile identifiers remain available. |
| HTTP | Security headers apply to the API and served frontend. API responses use `Cache-Control: no-store`. Error middleware returns JSON without internal details. |
| Scheduling | Weekday calculation uses the calendar date independently of the server time zone. |

Migration `006_hospital_scope_for_operational_records` adds hospital attribution and indexes to OPD queue, leave and waitlist rows. Queue backfill prefers the linked appointment hospital. Leave and waitlist backfill use the doctor's recorded hospital at migration time because older rows have no historical hospital snapshot. Scoped staff cannot access operational records with unattributed hospitals.

## Phase 3 staff OPD dashboard

- The dashboard shows the assigned hospital, active departments and doctors, and daily capacity, slots, check-ins, waiting tokens and completed consultations. The active tab refreshes the queue and schedule every 15 seconds and after actions.
- Staff can register a patient at their hospital or locate an existing local record by exact UID. A walk-in allocates a slot with the existing channel quotas and workload balancing, then checks the patient in and issues a token in the same transaction. Existing appointment-free walk-in tokens still count toward capacity.
- Staff can search the selected date by patient UID or appointment ID and verify the patient, doctor, slot and appointment status. A repeated or simultaneous check-in returns the original token.
- Call-next prioritizes emergency tokens, then priority and arrival order. It selects and updates the token and appointment under one SQLite write transaction. A doctor can have one active consultation per hospital and date.
- A scoped staff member, doctor or administrator can audit a reason for pausing or resuming the queue. Emergency actions record the operator and clinician-determined reason. The delay notification contains queue timing information and omits the emergency patient's identity and reason.

Migration `007_daily_opd_queue_pauses` adds date-specific queue controls. An existing doctor-level pause is carried forward to the hospital date on which the migration runs.

## Phase 4 patient dashboard

- The appointment view shows upcoming visits, history, family members, payment state and the latest exceptional cancellation decision. A booking inside the configured cancellation cutoff routes the patient to a reason form for hospital staff review.
- The booking page supports self and family visits. Exact occupied slots can be joined through the FIFO waitlist. The dashboard displays timed offers, replacement appointment details and rescheduling history. A stale reschedule offer expires when a patient tries to confirm it against a visit that has become ineligible.
- Free and fee-exempt visits remain free. A paid booking can be settled at the hospital. Development and test environments offer a browser sandbox checkout for the owner of an existing online order. Payment history shows status and refunds. Issued receipts can be viewed and downloaded as text.
- Registration offers a mobile verification step when the OTP provider is available. The in-app notification inbox shows unread counts and supports individual and bulk read actions.
- Phase 4 reuses existing tables and introduces no database migration.

## Phase 5 doctor and administrator dashboards

| Area | Implementation |
| --- | --- |
| Daily clinic | Dated appointment lists, status filters, consultation schedule, remaining capacity, recorded duration statistics, and a live OPD queue that refreshes every 15 seconds while visible. Doctors call and complete consultations through the same queue used by staff. Clinician-reported timing changes update estimates and trigger in-app alerts through the existing delay rules. |
| Leave and consent | Planned and unplanned requests remain pending until reviewed by an authorized administrator. Approval identifies and records affected appointments, closes the doctor's availability, runs existing alternative allocation, and notifies patients. Patients confirm or decline offers, and the service revalidates capacity before transferring the appointment. |
| Referrals and instructions | An owned source visit is required. Doctors select an eligible hospital and department and may name a specialist. Patients see referral status, booking options and clinician-authored instructions. Booking enforces the referral channel quota. |
| Operations | Hospital, calendar-date and department filters apply to appointments, booking channels, department workload, queue, waitlist and reschedule counts. Actual average waiting time uses valid check-in and call timestamps. The administrator sees the measurement count and dated doctor utilization. |
| Accounts and resources | Administrators provision and manage staff and doctors within scope. Global administrators can create hospitals and department definitions and move accounts across hospitals. Hospital administrators manage their assigned hospital. Credentials and new-user session tokens are excluded from provisioning responses. Deactivation invalidates existing sessions. |
| Schedule protection | Working days and hours, consultation duration, buffers, breaks, holidays and quotas affect booking availability. Conflicting changes are rejected while affected future appointments remain active. |

Migration `008_clinical_administration` adds account activation, department assignment and session version fields to `users`, adds destination hospital attribution to `referrals`, and creates `doctor_leave_requests` and `doctor_leave_impacts`. It backfills doctor department assignments and reconciles still-open OPD tokens whose linked appointments are already completed. Legacy active leave, appointments, prescriptions and referrals are retained.

### Bugs resolved during Phase 5

- Prescription creation previously marked an appointment complete while leaving the linked OPD token in consultation. Queued prescriptions now keep both records active until shared consultation completion. Migration 008 repairs existing inconsistent records.
- Referral bookings previously checked online capacity. They now check referral capacity and verify that the booked destination matches the referral.
- Existing schedule APIs could accept changes that conflicted with booked visits. Doctor schedules, deactivation and assignment, hospital closures, breaks, holidays and disabled departments now check for affected appointments.
- Login and authorization previously had no persisted deactivation or session revocation. A deactivated clinician or staff member must sign in again after reactivation.

## Release verification

- 49 backend tests and three frontend unit tests passed. The four-role Chromium suite and Vite production build passed.
- A synthetic legacy database upgraded through all eight migrations. Repeat initialization, restored WAL snapshot, integrity and foreign-key checks passed.
- A production-mode loopback rehearsal verified health, frontend serving, strong JWT startup configuration and unavailable mock providers.
- See the [API reference](docs/API_DOCUMENTATION.md), [test commands and results](docs/TESTING.md), and [final release report](FINAL_PROJECT_REPORT.md).
- The scheduling regression suite now covers exact reminder cancellation for overlapping numeric IDs. Queue and appointment no-show paths still differ in penalty and waitlist handling. Review intended policy before changing either.

## Remaining work and operational limits

- The staff desk uses hospital assignment and the existing role model. The application does not independently verify which clinician directed a priority. A patient with an existing account but no record at the assigned hospital must first establish local care, for example by booking a patient appointment there. Cross-hospital patient search is unavailable.
- Alternate appointments are offered subject to availability at confirmation. If no alternatives are found, the affected visit remains visible for staff follow-up. Metrics use recorded events and historical utilization uses the currently configured schedule.
- Production deployment still requires live OTP and messaging providers and payment gateway integration. Legacy online refunds without a provider are recorded as pending for reconciliation.
- Browser verification used desktop and mobile viewports in headless Chrome. Broader browser and deployment validation remain pending. Rate limiting remains local to one process.

## Professional enhancement

The OpenAPI coverage test compares documented methods and paths against registered business routes. Documentation assets and the JSON specification are gated from production. No scheduling, authorization, payment or database business logic changed. See [testing](docs/TESTING.md) for local verification and [container limitations](docs/CONTAINERS.md).
