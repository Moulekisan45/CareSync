# Database schema

Migration 009 adds `demo_locations`, `arrival_pass` and `flow_revision`, history indexes, scope invalidation and change triggers. [Relationship diagram](PATIENT_FLOW.md#data-relationships).

The canonical definitions and indexes are in [migrations.js](../backend/db/migrations.js) and [database.js](../backend/db/database.js). Migration IDs 001–008 are recorded in `schema_migrations`. The release adds no migration.

```mermaid
erDiagram
    USERS ||--o{ FAMILY_MEMBERS : manages
    USERS ||--o| DOCTOR_PROFILES : owns
    HOSPITALS ||--o{ DOCTOR_PROFILES : assigns
    HOSPITALS ||--o{ HOSPITAL_DEPARTMENTS : offers
    DEPARTMENTS ||--o{ HOSPITAL_DEPARTMENTS : maps
    USERS ||--o{ APPOINTMENTS : books
    DOCTOR_PROFILES ||--o{ APPOINTMENTS : serves
    HOSPITALS ||--o{ APPOINTMENTS : hosts
    APPOINTMENTS |o--o| OPD_QUEUE : checks_in
    APPOINTMENTS ||--o| PRESCRIPTIONS : receives
    APPOINTMENTS ||--o| PAYMENTS : bills
    PAYMENTS ||--o{ PAYMENT_TRANSACTIONS : records
    APPOINTMENTS ||--o{ CANCELLATION_REQUESTS : receives
    USERS ||--o{ WAITING_LIST : joins
    USERS ||--o{ NOTIFICATIONS : receives
    DOCTOR_PROFILES ||--o{ DOCTOR_LEAVE_REQUESTS : requests
    APPOINTMENTS ||--o{ RESCHEDULE_OFFERS : proposes
```

Some emergency and legacy walk-in entries have no linked appointment. The diagram shows primary relationships. Legacy hospital references can be nullable. Appointment history, leaves and their impacts, referrals, recommendations, audit logs, OTP verifications, holidays, breaks and background jobs use separate tables. After upgrading, check `PRAGMA integrity_check` and `PRAGMA foreign_key_check` on an isolated database. The hospital/date appointment index was selected as a covering index in the release query-plan check.
