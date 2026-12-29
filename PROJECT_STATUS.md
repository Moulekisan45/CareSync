# CareSync project status

## CareSync 3.0 development branch

Local verification passed 81 backend and 5 frontend tests, the production build and the six-role browser scenarios. The API has 108 paths and 122 operations. [Requirements matrix](docs/CARE_TRACEABILITY.md)

[Integrated care demo and architecture](docs/INTEGRATED_CARE.md) · [Current verification and limits](docs/INTEGRATED_CARE_VERIFICATION.md) · [Technical walkthrough](docs/CARE_INTERVIEW.md)

Implemented on feature/integrated-hospital-care for synthetic demonstrations only. Use the [live CI history](https://github.com/Moulekisan45/CareSync/actions) to check individual commits. No clinical validation is claimed.

Earlier sections below retain their release-specific context.

## CareSync 2.0 feature branch

Five patient-flow features are available for synthetic demonstration. See [current checks and limitations](docs/FLOW_VERIFICATION.md). Earlier milestones follow.

The optional fictional doctor directory expansion provides 110 doctors at 10 demo hospitals on a fresh synthetic database. It preserves the original database and requires an explicit command. The Find a Doctor page now has combined filters, a result count, pagination and plain-language specialty descriptions. [Setup and distribution](docs/DOCTOR_DIRECTORY.md).

Release verification covers all six development phases. Four role-specific workspaces share the Express API and SQLite data model.

- **Verified baseline.** The isolated release snapshot passed 49 backend tests, three frontend unit tests, the four-role Chromium suite and the production build. Isolated migration, WAL recovery and integrity checks passed.
- **Scheduling.** Slot generation and capacity share working-hour and break calculations. Exact reminder keys protect other appointments when one visit is cancelled.
- **Demo scope.** Use a disposable database and synthetic accounts. Browser coverage includes patient booking, staff intake and doctor handoff, clinical workflows and administrator operations.
- **Production scope.** Real OTP, SMS, email and online payments, deployment-specific security review, recovery drills and operational acceptance remain pending.

See the [final report](FINAL_PROJECT_REPORT.md) and [roadmap](ROADMAP.md).

## Professional enhancement

CI configuration and local container definitions have been added, together with development-only interactive OpenAPI documentation covering all 92 business API operations. See the [container guide](docs/CONTAINERS.md), [portfolio demo](docs/PORTFOLIO_DEMO.md) and [testing guide](docs/TESTING.md). See the [workflow runs](https://github.com/Moulekisan45/CareSync/actions/workflows/ci.yml) for hosted results. Docker execution remains unverified.
