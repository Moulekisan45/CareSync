# CareSync roadmap

## CareSync 3.0 development branch

Remaining work includes container persistence checks, hosted CI, human accessibility review, broader operational localization and independent review of file security. [Requirements matrix](docs/CARE_TRACEABILITY.md)

[Integrated care demo and architecture](docs/INTEGRATED_CARE.md) · [Current verification and limits](docs/INTEGRATED_CARE_VERIFICATION.md) · [Technical walkthrough](docs/CARE_INTERVIEW.md)

Track hosted verification by commit in GitHub Actions. Continue with the limitations listed in the requirements matrix before considering broader use.

Earlier sections below retain their release-specific context.

## 2.0 demonstration

Implemented the [patient flow features](docs/PATIENT_FLOW.md). Pending work includes external estimator validation, device-level camera and Tamil voice verification, a shared display session store for multiple instances and independent privacy and accessibility reviews.

## Doctor directory demonstration

- [x] Add an opt-in synthetic expansion with 110 doctors across 10 hospitals.
- [x] Search by name, formal specialty, care description, hospital, department, location and date.
- [x] Provide paginated result cards and translated directory controls for English and Tamil patients.
- [ ] Consider verified qualification and language fields if a future schema change is approved.

| Phase | Status | Scope |
| --- | --- | --- |
| 1. Critical fixes | Complete | Registration, dashboard navigation, IST dates, utilization and prescription authorization |
| 2. Security hardening | Complete | Hospital and record authorization, leave privacy, production JWT and payment controls, HTTP protections and regression tests |
| 3. Staff OPD dashboard | Complete | Walk-in registration, check-in, token handling, call-next, completion, emergency priority and pause/resume |
| 4. Patient dashboard | Complete | Family bookings, FIFO waitlist, exceptional cancellation, rescheduling, optional test OTP, counter and sandbox payments, receipts and notifications |
| 5. Doctor and administrator dashboards | Complete | Daily clinic, OPD completion, reviewed leave, patient consent, referrals, provisioning, hospital analytics, schedules and resource controls |
| 6. Finalization | Release verified | Broader browser and device testing, reliability checks, deployment rehearsal and release documentation |

The verified release is ready for academic and portfolio demonstration with synthetic data. Production OTP, messaging and payment integration, larger installations, full browser coverage and an independent security review remain future work.

## Optional professional enhancement

- [x] CI workflow, local API documentation, screenshots and portfolio walkthrough.
- [x] Compose configuration and persistent volume instructions.
- [ ] Execute Docker images and volume recovery on a Docker-enabled host.
- Track [hosted CI runs](https://github.com/Moulekisan45/CareSync/actions/workflows/ci.yml) for each published revision.
