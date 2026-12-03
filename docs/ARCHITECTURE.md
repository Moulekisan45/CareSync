# Architecture and workflows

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

Automatic allocation ranks eligible doctors by active booking count, remaining channel capacity, experience and stable ID. Only doctors with a valid slot and quota are candidates. Explicit bookings use the same validation. Waitlist offers temporarily hold a slot and their expiry is processed by a persistent job. Patients explicitly accept leave-related reschedule offers.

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
