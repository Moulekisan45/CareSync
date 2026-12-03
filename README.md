# CareSync

CareSync coordinates appointments and outpatient department (OPD) visits for district and medical college hospitals in India. It gives reception staff and clinicians a shared queue while helping patients find a clinic, book within available capacity and follow changes to their visit.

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
- JWT authentication reloads the current role and hospital assignment. Protected routes enforce hospital scope or ownership. Public queue views omit patient identities.
- Eight SQLite migrations support incremental upgrades. The regression suite checks legacy record preservation, WAL restoration and foreign-key integrity.

React, Vite and Tailwind CSS power the frontend. Express serves the API and built frontend. SQLite runs through Node.js’s `node:sqlite` with WAL enabled. See the [architecture diagrams](docs/ARCHITECTURE.md) and [database schema](docs/DATABASE_SCHEMA.md).

## Run the local demo

Use Node.js 22.14 or a compatible later release. From the repository root in PowerShell:

```powershell
npm.cmd ci --prefix backend
npm.cmd ci --prefix frontend
```

Follow the [synthetic demo guide](docs/DEMO_GUIDE.md) to seed a disposable database and start both services.

## Test

```powershell
npm.cmd test --prefix backend
npm.cmd test --prefix frontend
npm.cmd run build --prefix frontend
npm.cmd run test:browser --prefix frontend
```

The browser suite needs a local Chromium-based browser. See the [test commands and benchmark](docs/TESTING.md).

## Release status

CareSync is ready for academic and portfolio demonstrations with synthetic data. In-app notifications, free consultations and counter payments are implemented. Test OTP, simulated messaging and sandbox checkout use mock providers. Live OTP, SMS, email and payment integrations, operational acceptance and an independent security review remain production requirements.

- [API reference](docs/API_DOCUMENTATION.md) and [deployment guide](docs/DEPLOYMENT.md)
- [Project audit](PROJECT_AUDIT.md), [status](PROJECT_STATUS.md), [changelog](CHANGELOG.md) and [roadmap](ROADMAP.md)
- [Final project report](FINAL_PROJECT_REPORT.md)
