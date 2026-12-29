# Five-minute portfolio walkthrough

## CareSync 3.0 development branch

[Integrated care demo and architecture](INTEGRATED_CARE.md) · [Current verification and limits](INTEGRATED_CARE_VERIFICATION.md) · [Technical walkthrough](CARE_INTERVIEW.md)

The new branch adds pharmacy, laboratory, consent and follow-up workflows with two additive migrations and synthetic fixtures. See the integrated guide for role-specific steps and diagrams.

Earlier sections below retain their release-specific context.

For the 2.0 feature branch use the [five-minute patient-flow walkthrough](PATIENT_FLOW.md#five-minute-demonstration) and [synthetic captures](FLOW_VERIFICATION.md).

Prepare the disposable synthetic demo database using the [demo guide](DEMO_GUIDE.md). Open the application in a local browser and use separate browser profiles for each role if useful. No real patient records are required.

| Time | Demonstration |
| --- | --- |
| 0:00–0:45 | Introduce shared OPD capacity across online, walk-in and referral booking. Show the landing page and doctor filters. |
| 0:45–1:40 | Sign in as the patient. Choose a clinic and a free appointment, then show family profiles, booking confirmation, token status and notifications. |
| 1:40–2:35 | Sign in as staff. Select the same hospital and clinic, check in the patient, show the issued token and call the next patient. Show queue controls. |
| 2:35–3:25 | Sign in as the assigned doctor. Show the consultation queue and complete a synthetic encounter. Demonstrate prescription visibility and delay notifications using synthetic inputs. |
| 3:25–4:15 | Sign in as administrator. Show actual analytics, hospital scope, schedules, quotas and leave review. Explain consent-based rescheduling. |
| 4:15–5:00 | Show the [architecture](ARCHITECTURE.md), local Swagger UI and tests. Explain atomic SQLite writes, workload balancing, FIFO waitlists and hospital isolation. State the mock integration and clinical validation limitations. |

## Screenshots

Captured from disposable synthetic fixtures in local Chromium. The images depict real application states and illustrative demo accounts.

| View | Image |
| --- | --- |
| Home | [Landing page](screenshots/landing.jpg) |
| Search | [Doctor search](screenshots/doctor-search.jpg) |
| Booking | [Appointment booking](screenshots/booking.jpg) |
| Patient | [Patient dashboard](screenshots/patient.jpg) |
| Staff | [Staff OPD dashboard](screenshots/staff.jpg) |
| Doctor | [Doctor dashboard](screenshots/doctor.jpg) |
| Administrator | [Administrator dashboard](screenshots/admin.jpg) |
| Mobile | [Patient dashboard at 390 px](screenshots/patient-mobile.jpg) |
| API | [Swagger UI](screenshots/swagger.jpg) |

The demo uses mock OTP, payment sandbox and simulated messaging. No video recording was generated.
