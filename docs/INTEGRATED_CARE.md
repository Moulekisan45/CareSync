# CareSync 3.0 | Integrated outpatient demo

This development branch extends [2.0](PATIENT_FLOW.md) with pharmacy, laboratory, patient records and return visits. Use synthetic records only. No automated diagnosis, treatment selection, test interpretation or clinical ranking. See [verification](INTEGRATED_CARE_VERIFICATION.md), [API](../backend/docs/openapi.json) and [technical interview notes](CARE_INTERVIEW.md).

## Start from a fresh PowerShell session

Use Node 22.14 and run from the repository root. Never point this branch at the original database. Server initialization runs migrations automatically. Keep the database path in the same PowerShell session.

```powershell
$ErrorActionPreference = 'Stop'
npm.cmd ci --prefix backend
if ($LASTEXITCODE) { throw 'Backend install failed' }
npm.cmd ci --prefix frontend
if ($LASTEXITCODE) { throw 'Frontend install failed' }
npm.cmd run build --prefix frontend
if ($LASTEXITCODE) { throw 'Build failed' }
$env:NODE_ENV = 'development'
$env:CARESYNC_DB_PATH = Join-Path $env:TEMP ("care3-" + [guid]::NewGuid() + ".db")
node backend/scripts/care-demo.cjs
if ($LASTEXITCODE) { throw 'Demo setup failed' }
node -e "require('./backend/server').createApp({dbPath:process.env.CARESYNC_DB_PATH,startJobs:true}).listen(5000,'127.0.0.1')"
```

Open [CareSync](http://127.0.0.1:5000) and [Swagger](http://127.0.0.1:5000/api/docs). Use separate browser profiles or sign out between roles. Use the synthetic seed password shown in the terminal. Keep all files local. Stop with Ctrl+C.

| Workspace | Synthetic login | Path |
|---|---|---|
| Patient | rahul@email.com | /patient/care |
| Reception | staff.gmc@hospital.gov.in | /staff/opd |
| Doctor | ananya@email.com | /doctor/care |
| Pharmacy | pharmacy1@example.invalid | /pharmacist/dashboard |
| Lab entry | lab1@example.invalid | /laboratory/dashboard |
| Lab reviewer | review1@example.invalid | /laboratory/dashboard |
| Admin | admin@hospital.gov.in | /admin/care |

## PDF fixture

Generate a small synthetic file in the repository root session. Use this optional attachment when submitting a result in processing. The separate reviewer downloads it via Review PDF, verifies and releases. The patient can download both formats after release. Never upload a real document.

```powershell
node -e "const f=require('./backend/tests/helpers/pdf')();require('fs').writeFileSync(require('path').join(require('os').tmpdir(),f.name),Buffer.from(f.data,'base64'),{flag:'wx'})"
```

This writes synthetic.pdf under the OS temporary directory and refuses to overwrite an existing file. See [matrix](CARE_TRACEABILITY.md) and [release evidence](INTEGRATED_CARE_VERIFICATION.md).

## Three-minute demonstration

1. Open My care as the patient. Compare the collection quantities, test states and return plans. Download the current released text report.
2. In pharmacy choose Demo M3. Request one piece, inspect the lot and confirm. Try an unavailable quantity for M2. Check stock history and expiring lots.
3. In the lab open the submitted test as the reviewer. Verify and then release it. Return to the patient timeline to see the new report.
4. Open Return visits and choose a free appointment during the clinician's window. Confirm explicitly. Show the operations counts for the same hospital in the admin workspace.

## Technical walkthrough

Use the [2.0 booking and QR steps](PATIENT_FLOW.md#five-minute-demonstration) for a new individual appointment. Reception checks the private code and calls the visitor. Use the doctor's visit and patient IDs, and look up the medicine and test IDs under Care orders. During consultation, use Write prescription and select Send an item to pharmacy. Keep the original text and explicitly record the catalog item, count and instructions. No historical text is parsed. In Care orders submit the visit ID and comma-separated test IDs. Create a dated return plan for the attended visit.

In laboratory use the visit filter, register a sample, start processing and submit fictional text. For a rejected sample register a fresh label. A separate verifier may send a report back for correction or verify and release it. Dispensing can proceed independently. A patient can grant one category to a doctor profile ID at the same hospital and revoke it. In the doctor's Medical records enter the patient ID. Revocation removes grant-based access but does not revoke the treating clinician's own records or retract earlier downloads.

For transfer, the sending pharmacy selects a lot and destination hospital ID. Sign into the corresponding receiving pharmacy (numbered by seed order) to approve. Dispatch at source, then acknowledge receipt with the matching local medicine ID. Reconcile both ledgers. Dispatched stock stays in transit if receipt cannot complete. No automated substitute or redirection is attempted.

## Architecture

```mermaid
flowchart LR
 Web[React role workspaces] --> Auth[Express JWT and hospital checks]
 Auth --> Existing[Booking, queue and prescriptions]
 Auth --> Care[Care routes and services]
 Existing --> DB[(SQLite WAL)]
 Care --> DB
 DB --> Jobs[Persistent jobs]
 Jobs --> Inbox[In-app updates]
 DB --> Stream[Existing scoped SSE]
 Stream --> Web
```

```mermaid
erDiagram
 USERS ||--o| CARE_STAFF : permissions
 HOSPITALS ||--o{ CARE_CATALOG : scopes
 APPOINTMENTS ||--o| PRESCRIPTIONS : produces
 PRESCRIPTIONS ||--o{ RX_ITEMS : contains
 CARE_CATALOG ||--o{ RX_ITEMS : specifies
 CARE_CATALOG ||--o{ BATCHES : identifies
 RX_ITEMS ||--o{ FILLS : fulfills
 FILLS ||--o{ MOVEMENTS : allocates
 BATCHES ||--o{ MOVEMENTS : reconciles
 BATCHES ||--o{ TRANSFERS : sends
 APPOINTMENTS ||--o{ LAB_ITEMS : requests
 CARE_CATALOG ||--o{ LAB_ITEMS : defines
 LAB_ITEMS ||--o{ SAMPLES : tracks
 LAB_ITEMS ||--o{ REPORTS : versions
 REPORTS ||--o| REPORT_FILES : stores
 PRESCRIPTIONS ||--o{ PRESCRIPTION_AMENDMENTS : corrects
 USERS ||--o{ PRESCRIPTION_AMENDMENTS : authors
 USERS ||--o{ GRANTS : authorizes
 DOCTOR_PROFILES ||--o{ GRANTS : receives
 APPOINTMENTS ||--o{ PLANS : originates
 PLANS o|--o| APPOINTMENTS : books
 USERS ||--o{ CARE_EVENTS : audits
 USERS ||--o{ CARE_REQUESTS : deduplicates
```

```mermaid
flowchart LR
 Patient --> Timeline
 Reception --> Queue
 Doctor --> Orders
 Pharmacist --> Dispensing
 Laboratory --> Reports
 Administrator --> Operations
 Orders --> Reports
 Orders --> Dispensing
 Patient --> Booking
 Doctor --> Plans
 Plans --> Booking
```

```mermaid
flowchart TD
 Search --> Booking --> QR --> Reception --> Queue --> Consultation
 Consultation --> Prescription --> Collection --> Timeline
 Consultation --> Laboratory --> Verification --> Release --> Timeline
 Consultation --> Plan --> ConsentToBook --> ReturnVisit --> Timeline
```

Use [pharmacy](PHARMACY_MANAGEMENT.md), [laboratory](LABORATORY_MANAGEMENT.md), [records](MEDICAL_RECORDS.md) and [follow-up](FOLLOW_UP_CARE.md) for the individual controls and state diagrams.
