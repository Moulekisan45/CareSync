# Architecture and workflows

## CareSync 3.0 development branch

[Integrated care demo and architecture](INTEGRATED_CARE.md) · [Current verification and limits](INTEGRATED_CARE_VERIFICATION.md) · [Technical walkthrough](CARE_INTERVIEW.md)

The new branch adds pharmacy, laboratory, consent and follow-up workflows with two additive migrations and synthetic fixtures. See the integrated guide for role-specific steps and diagrams.

Earlier sections below retain their release-specific context.

See the [patient-flow diagrams and algorithms](PATIENT_FLOW.md) for scheduling reuse, queue revision streams, digest-bound check-in and paired displays.

District hospitals need to balance walk-ins, online bookings and referrals while communicating about queues and changes. CareSync assigns work using existing daily schedules and quotas, keeps appointments and queue state consistent, and gives each role a scoped workspace.

```mermaid
flowchart LR
    A[Patient, staff, clinician or administrator] --> B[React web app]
    B -->|JSON and JWT| C[Express routes and authorization]
    C --> D[Booking, OPD and clinical services]
    D --> E[(SQLite WAL database)]
    E --> F[Persistent job processor]
    F --> D
    D --> G[In-app inbox and optional sandbox providers]
```

## Booking and waitlist

```mermaid
flowchart TD
    A[Select hospital, department, doctor and date] --> B[Validate identity, schedule, capacity and channel quota]
    B --> C{Slot available}
    C -->|Yes| D[Reserve slot and initialize payment in one write transaction]
    C -->|No| E[Join eligible slot waitlist]
    E --> F[Vacancy offers slot to oldest waiting entry]
    F --> G{Patient accepts before expiry}
    G -->|Yes| D
    G -->|Reject or expire| F
```

Automatic allocation ranks eligible doctors by active booking count, remaining channel capacity, experience and stable ID. Allocation reuses the working window and break data already read for capacity, then scans each eligible doctor's slots until it finds the first bookable one. Only doctors with a valid slot and quota are candidates. Explicit bookings use the same validation. Waitlist offers temporarily hold a slot and their expiry is processed by a persistent job. Patients explicitly accept leave-related reschedule offers. Cancelling a visit completes its 24-hour and 2-hour reminder jobs by exact appointment key.

## OPD

```mermaid
flowchart LR
    A[Booking or walk-in] --> B[Check in and issue token]
    B --> C[Waiting]
    C -->|Call next| D[Consulting]
    C -->|Authorized no-show| E[No-show]
    D --> F[Completed]
```

Manual emergency priority comes from the clinical workflow. Routine queue pause leaves emergency calls eligible. Emergency tokens take precedence, followed by descending priority and arrival order. Queue reads exposed to patients omit other patients' identities.

SQLite uses foreign keys, WAL, a busy timeout and `BEGIN IMMEDIATE`. Booking conflict checks, walk-in creation and token issuance, and call-next transitions operate inside write transactions. Unique active-slot and token indexes complement service checks. Keep one service instance per database.

## Runtime boundaries

React loads protected pages on demand after the role guard. Shared dashboard actions handle refresh and feedback. Patient queue data uses a separate privacy-filtered API. Public doctor responses expose scheduling profile identifiers and omit private contacts and account identifiers. Authenticated routes continue to enforce ownership and hospital scope. Express remains a modular monolith with one SQLite connection per process. The scheduling utility iterates aligned slots lazily while capacity and allocation share doctor hours and breaks. Writes still recheck constraints inside the booking transaction.
