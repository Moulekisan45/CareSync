# CareSync

[![CareSync CI](https://github.com/Moulekisan45/CareSync/actions/workflows/ci.yml/badge.svg?branch=master)](https://github.com/Moulekisan45/CareSync/actions/workflows/ci.yml)

![CareSync landing page](docs/screenshots/landing.jpg)

[View dashboard screenshots and the five-minute demo](docs/PORTFOLIO_DEMO.md)

CareSync coordinates appointments and outpatient department (OPD) visits for district and medical college hospitals in India. It gives reception staff and clinicians a shared queue while helping patients find a clinic, book within available capacity and follow changes to their visit.

CareSync is an academic and portfolio demonstration using synthetic records and mock integrations. Clinical deployment has not been validated. For a reproducible setup, see the [synthetic demo guide](docs/DEMO_GUIDE.md).

## Problem and approach

A hospital needs to admit walk-ins and honor online and referral bookings within the same clinic schedule. CareSync applies the same capacity rules across these channels and connects booking, check-in, consultation and follow-up.

## Workspaces

| Role | What the workspace supports |
| --- | --- |
| Patient | Find hospitals and doctors, book for yourself or family, manage cancellations, respond to waitlist and reschedule offers, and view notifications, prescriptions, referrals and receipts. |
| Staff | Register and check in walk-ins, issue tokens, manage the assigned hospital queue and record clinician-directed emergency priority. |
| Doctor | View schedules and workload, call patients, complete consultations, report delays, prescribe, refer and request leave. |
| Administrator | Manage resources, staffing, schedules and quotas, review leave, and monitor scoped operational analytics. |

## Technical highlights

- Automatic allocation ranks eligible doctors by lowest workload, remaining channel capacity, experience and stable ID.
- SQLite write transactions and a unique active-slot index prevent double-booking. Walk-in booking and token issuance share a transaction.
- Online, walk-in and referral bookings share OPD capacity subject to configured quotas. Clinician-directed emergencies have priority, with audited queue controls.
- The FIFO waitlist offers a timed hold to the oldest eligible entry. Persistent jobs handle expiry and advance the list.
- JWT authentication reloads the current role and hospital assignment. Protected routes enforce hospital scope or ownership. Public queue views omit patient identities. Public doctor listings and profiles omit private contact, account and authentication fields.
- Appointment cancellation uses exact reminder keys for both reminder intervals, so it leaves other appointments' reminders intact.
- Eight SQLite migrations support incremental upgrades. The regression suite checks legacy record preservation, WAL restoration and foreign-key integrity.

React, Vite and Tailwind CSS power the frontend. Express serves the API and built frontend. SQLite runs through Node.js’s `node:sqlite` with WAL enabled. Protected dashboards load on demand after the role guard. See the [architecture diagrams](docs/ARCHITECTURE.md) and [database schema](docs/DATABASE_SCHEMA.md).

## Run the local demo

Use Node.js 22.14 or a compatible later release. From the repository root in PowerShell, run the following to start **110 fictional doctors at 10 demo hospitals**. A new temporary database keeps the demo separate from `backend/db/caresync.db`.

```powershell
npm.cmd ci --prefix backend
if ($LASTEXITCODE) { throw 'Backend install failed' }
npm.cmd ci --prefix frontend
if ($LASTEXITCODE) { throw 'Frontend install failed' }
npm.cmd run build --prefix frontend
if ($LASTEXITCODE) { throw 'Build failed' }
$env:NODE_ENV = 'development'
$env:CARESYNC_DB_PATH = Join-Path ([IO.Path]::GetTempPath()) ('caresync-directory-' + [guid]::NewGuid().ToString('N') + '.db')
npm.cmd run seed --prefix backend
if ($LASTEXITCODE) { throw 'Seed failed' }
node backend/scripts/expand-demo-directory.cjs
if ($LASTEXITCODE) { throw 'Expansion failed' }
node -e "require('./backend/server').createApp({dbPath:process.env.CARESYNC_DB_PATH,startJobs:true}).listen(5000,'127.0.0.1')"
```

Open [Find a Doctor](http://127.0.0.1:5000/doctors). Express serves the built interface and API together. See the [directory guide](docs/DOCTOR_DIRECTORY.md) for filters, language options and distribution, and the [demo guide](docs/DEMO_GUIDE.md) for synthetic accounts. Stop with Ctrl+C.

## Test

```powershell
npm.cmd test --prefix backend
npm.cmd test --prefix frontend
npm.cmd run build --prefix frontend
npm.cmd run test:browser --prefix frontend
```

The browser suite needs a local Chromium-based browser. The backend suite includes registered OpenAPI route coverage and documentation environment checks. See the [testing guide](docs/TESTING.md) for verified results.

Run the local benchmark with `node backend/scripts/scheduling-benchmark.cjs`. It uses disposable in-memory SQLite workloads and reports median and p95 timings. See the [testing guide](docs/TESTING.md) for the workload and results.

## Local containers and interactive API

Follow the [Docker Compose guide](docs/CONTAINERS.md) for a loopback-only demo with persistent SQLite storage. During development, explore the 92 business API operations at http://localhost:5000/api/docs and download the [OpenAPI specification](backend/docs/openapi.json). The interactive documentation is disabled in production.

## Release status

CareSync is ready for academic and portfolio demonstrations with synthetic data. In-app notifications, free consultations and counter payments are implemented. Test OTP, simulated messaging and sandbox checkout use mock providers. Live OTP, SMS, email and payment integrations, operational acceptance and an independent security review remain production requirements.

- [API reference](docs/API_DOCUMENTATION.md) and [deployment guide](docs/DEPLOYMENT.md)
- [Project audit](PROJECT_AUDIT.md), [status](PROJECT_STATUS.md), [changelog](CHANGELOG.md) and [roadmap](ROADMAP.md)
- [Final project report](FINAL_PROJECT_REPORT.md)

## Frontend design

[Design system, workflow inventory and audit findings](docs/FRONTEND_DESIGN.md)
