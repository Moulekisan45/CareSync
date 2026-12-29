# API reference

## CareSync 3.0 development branch

[Integrated care demo and architecture](INTEGRATED_CARE.md) · [Current verification and limits](INTEGRATED_CARE_VERIFICATION.md) · [Technical walkthrough](CARE_INTERVIEW.md)

The updated [OpenAPI file](../backend/docs/openapi.json) describes 108 paths and 122 operations. Use a bearer token and a fresh Idempotency-Key for each new POST under /api/care. For retries reuse the same key and identical JSON. The server owns the hospital and role checks. Read results are capped at 25 rows for list and timeline. GET /api/care/report returns the latest released plain text version. Use format=pdf for a released attachment. POST /api/care/advance accepts a restricted pdf object on submission. GET /api/care/review requires an independent verifier. POST /api/care/amend records a treating doctor correction. See [security and limits](LABORATORY_MANAGEMENT.md).

Earlier sections below retain their release-specific context.

## Live patient flow

The 88 paths include 10 operations under `/flow`. Patients use `/suggestions` and `/passes/{id}`. Reception and administrators use `/scan` and `/displays` with scoped management by doctor and session. `/live/{doctor}` takes a bearer header and, for patients, their own `appointment_id`. `/screen` and `/screen/events` require a `Display` authorization header instead of a JWT. See [event behavior and limits](PATIENT_FLOW.md).

Doctor search accepts optional `specialization` text for name, specialty or plain-language care description, `specialty` for a formal specialty, `district` for a hospital location, `available_time` for an actual open time, plus `hospital_id`, `department_id` and `date`. The filters can be combined.

The [OpenAPI 3.0.3 specification](../backend/docs/openapi.json) covers all 102 business API operations. Local Swagger UI is available at http://localhost:5000/api/docs in development and testing. Use Try it out with the disposable synthetic database, and Authorize with a short-lived token from the local login response for protected operations. Authorization and hospital scope remain enforced by the API. The UI and JSON are disabled in production and can be disabled in development with `CARESYNC_ENABLE_API_DOCS=false`. Examples are synthetic; contextual response objects may vary by role and workflow.

All paths are under `/api`. Protected APIs accept `Authorization: Bearer <JWT>`. Authorization evaluates the current account role and assigned hospital. Patient records are scoped to the patient or an eligible operator. Scope and role may further restrict a collection or operation. Error bodies contain `error`.

| Area | Methods and paths | Access |
| --- | --- | --- |
| Health | `GET /health` | Public |
| Auth | `POST /auth/register`, `POST /auth/login`, `GET /auth/registration-options`, `POST /auth/otp/{request,verify}` | Public, rate-limited where applicable |
| Profile | `GET /auth/me`, `PATCH /auth/language`, `GET/POST /auth/family` | Signed-in owner |
| Directory | `GET /hospitals`, `GET /hospitals/:id[/departments]`, `GET /departments`, `POST /departments/guidance`, `GET /doctors[/:id]`, `GET /doctors/:id/slots?date=YYYY-MM-DD` | Public |
| Hospital management | `POST /hospitals`, `PATCH /hospitals/:id`, `POST /hospitals/:id/departments` | Global administrator, scoped administrator or staff according to operation |
| Scheduling | `POST /doctors/:id/breaks`, `DELETE /doctors/:id/breaks/:breakId`, `POST /doctors/:id/recalculate-delays` | Authorized clinician or operator |
| Appointments | `GET/POST /appointments`, `GET /appointments/:id/history`, `DELETE /appointments/:id`, `POST /appointments/:id/exceptional-cancel` | Scoped by role and record |
| Consultation | `PATCH /appointments/:id/status`, `POST /appointments/:id/{start,end,no-show}` | Start and end require a doctor. Other actions require a scoped clinician or operator. |
| Staff desk | `GET /queue/{patients,appointments}`, `POST /queue/walk-in` | Scoped staff/admin |
| OPD | `POST /queue/{check-in,emergency,pause,resume,call-next}`, `PATCH /queue/:id/{priority,status}`, `GET /queue/doctor/:doctorId`, `GET /queue/live/:doctorId` | Role and hospital checks, public live view anonymized |
| Waitlist | `GET/POST /waitlist`, `POST /waitlist/:id/respond` | Patient owner |
| Leave | `GET/POST /leaves`, `GET /leave-requests`, `PATCH /leave-requests/:id`, `GET /leave-requests/:id/appointments` | Scoped doctor/staff/admin by operation |
| Reschedule | `GET /reschedules`, `POST /reschedules/:offerId/respond` | Patient owner; explicit response |
| Clinical | `GET/POST /prescriptions`, `GET/POST /recommendations`, `GET/POST /referrals`, `GET /referrals/:id/history`, `POST /referrals/:id/book` | Scope/ownership, clinician-only record creation |
| Payments | `GET /payments[/options]`, `GET /payments/:id/receipt`, `POST /payments/:id/{sandbox-checkout,confirm-offline}`, `POST /payments/{confirm-online,webhook}` | Owner/scoped counter officer/authenticated sandbox callback |
| Notifications | `GET /notifications`, `PATCH /notifications/:id/read`, `PATCH /notifications/read-all` | Signed-in owner |
| Admin | `GET/POST /admin/users`, `PATCH /admin/users/:id`, `POST /admin/doctors`, `PATCH /admin/doctors/:id/schedule`, `POST /admin/staff/register-patient` | Scoped admin or staff where relevant |
| Admin resources | `POST /admin/departments`, `PATCH /admin/departments/:id`, `GET/POST /admin/holidays`, `DELETE /admin/holidays/:id` | Operation-specific catalog rights |
| Admin operations | `GET /admin/cancellation-requests`, `PATCH /admin/cancellation-requests/:id`, `POST /admin/patients/:id/override-restriction`, `GET/PUT /admin/settings`, `GET /admin/{analytics,audit-logs}`, `POST /admin/jobs/run` | Scoped or global administrator, staff for permitted operations |

Use ISO calendar dates in IST for appointment and queue dates. Appointment creation accepts doctor and slot or hospital and department for automatic allocation. Walk-in admission returns its appointment and token. Check-in retries return the existing token. When capacity or an atomic reservation is unavailable, expect HTTP 409. Rate limiting returns HTTP 429 and `Retry-After` in seconds.
