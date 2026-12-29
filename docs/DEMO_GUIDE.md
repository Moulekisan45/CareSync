# Synthetic demo

## CareSync 3.0 development branch

[Integrated care demo and architecture](INTEGRATED_CARE.md) · [Current verification and limits](INTEGRATED_CARE_VERIFICATION.md) · [Technical walkthrough](CARE_INTERVIEW.md)

The new branch adds pharmacy, laboratory, consent and follow-up workflows with two additive migrations and synthetic fixtures. See the integrated guide for role-specific steps and diagrams.

Earlier sections below retain their release-specific context.

For the expanded demo use the [fresh-database patient-flow command](PATIENT_FLOW.md#five-minute-demonstration). The older setup below remains available.

From the CareSync repository root in PowerShell, run these commands in the backend terminal.

```powershell
npm.cmd ci --prefix backend
$env:NODE_ENV = 'development'
$env:PORT = '5000'
$env:CARESYNC_DB_PATH = Join-Path ([IO.Path]::GetTempPath()) ('caresync-demo-' + [guid]::NewGuid().ToString('N') + '.db')
npm.cmd run seed --prefix backend
if ($LASTEXITCODE -ne 0) { throw 'Synthetic seed failed' }
npm.cmd start --prefix backend
```

In a second terminal at the repository root:

```powershell
npm.cmd ci --prefix frontend
npm.cmd run dev --prefix frontend
```

Open the Vite URL shown in the terminal. Synthetic accounts use `password123`.

| Role | Email |
| --- | --- |
| Patient | `rahul@email.com` |
| Doctor | `ananya@email.com` |
| District hospital staff | `staff@hospital.gov.in` |
| Medical college staff | `staff.gmc@hospital.gov.in` |
| Administrator | `admin@hospital.gov.in` |

Book a synthetic appointment, check in at the assigned hospital, call the token and record consultation completion. Show the patient's notification or prescription. Separately, use a doctor leave request and administrator review to demonstrate that a patient must accept a replacement slot. The seeded upcoming dates follow the clinic's current IST calendar. Use the synthetic credentials only with the disposable demo database.
