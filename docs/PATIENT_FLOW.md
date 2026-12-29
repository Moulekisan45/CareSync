# CareSync 2.0 | Patient flow

## CareSync 3.0 development branch

[Integrated care demo and architecture](INTEGRATED_CARE.md) · [Current verification and limits](INTEGRATED_CARE_VERIFICATION.md) · [Technical walkthrough](CARE_INTERVIEW.md)

The original queue ordering and wait projection remain in place. Integrated care begins with an attended individual appointment and preserves the original check-in and consultation paths.

Earlier sections below retain their release-specific context.

Academic demo with synthetic records. Waiting ranges are advisory. Suggestions describe operational fit, never diagnosis, clinical urgency or provider quality. Human clinicians continue to control emergency priority.

## Five-minute demonstration

From the repository root in PowerShell with Node 22.14 and npm, use a fresh database every time. The following runs one local Express process serving the built React client. Keep the demo on a trusted laptop.

```powershell
# Run from the repository root.
npm.cmd ci --prefix backend
npm.cmd ci --prefix frontend
npm.cmd run build --prefix frontend
$env:NODE_ENV = 'development'
$env:PORT = '5000'
$env:CARESYNC_DB_PATH = Join-Path $env:TEMP ("flow-" + [guid]::NewGuid() + ".db")
node backend/scripts/flow-demo.cjs
if ($LASTEXITCODE -ne 0) { throw 'Demo creation failed' }
node -e "require('./backend/server').createApp({dbPath:process.env.CARESYNC_DB_PATH,startJobs:true}).listen(5000,'127.0.0.1')"
```

Open http://127.0.0.1:5000 in separate browser profiles. Use the synthetic password printed by the seed. Existing paths are refused. The demo extends the 110-doctor directory with seven historical consultations, a current consultation, two waiting visitors and a confirmed visit. The queue is staged even outside operating hours, when estimates can be unavailable.

1. Patient (rahul@email.com) → Find Doctors → choose General Medicine and an open date → Find the right hospital for your visit. Compare times and fees. Use a future weekday if necessary. View a proposed visit without submitting a duplicate booking.
2. Open today's 11:30 AM cardiology visit in Appointments. Generate the private arrival code. The manual code is under the QR image.
3. Reception (staff.gmc@hospital.gov.in) → select Cardiology and Ananya → Waiting-room display → choose a room. Enter the pairing code on a separate **signed-out** browser at /queue-display. Enable audio and test the available voices.
4. Use Scan appointment QR code on the staff screen. Verify hospital and time, confirm arrival, compare the patient's number and position with the display.
5. Doctor (ananya@email.com) → complete the current synthetic consultation. Staff → Call next. Compare the current number, speech and new position. Revoke the display when finished. Outside the clinic window use the deterministic browser test below for the full open-clinic journey.

## Architecture

```mermaid
flowchart LR
  Patient -->|JWT| Express
  Desk -->|JWT| Express
  Doctor -->|JWT| Express
  Express --> Scheduling --> SQLite
  Express --> CheckIn --> SQLite
  SQLite --> Revisions --> Streams
  Streams -->|own snapshot| Patient
  Streams -->|invalidate| Desk
  Streams -->|invalidate| Doctor
  Streams -->|paired projection| Kiosk --> LocalVoice
```

## Estimate and service order

```mermaid
flowchart LR
  LiveQueue --> OrderedPosition --> ClinicWindow
  ClinicWindow -->|paused or unavailable| Status
  ClinicWindow -->|open| ConfiguredDuration --> RemainingWork --> Breaks --> Range
```

The queue uses the existing call-next ordering (clinician priority, score descending, then queue insertion ID). Cancelled and inactive links are excluded. The estimate is separate from appointment time. It needs a waiting number and an open clinic. Use the selected doctor’s configured consultation duration. The [chronological comparison](FLOW_VERIFICATION.md#wait-accuracy) explains this choice. Historical medians are available to offline experiments only. Reject invalid active timestamps or active durations over three hours.

Add active remainder (minimum three minutes if active), expected service and buffers for those ahead, and merged break interruptions. Use a known delayed appointment time as a lower bound on start. Display IST. The heuristic half-width is 45% of work, minimum five minutes. Project both bounds through breaks and cap at close. If the delay floor falls inside a break, start no earlier than its end. Keep at least five minutes of upper uncertainty unless closing intervenes. Suppress predictions past closing or during pauses. These are not calibrated confidence intervals. Constant-time duration lookup from the existing profile, O(b log b) break merging, O(q log q) worst-case database ordering and O(q + b) application space for q waiting and b breaks. No independent triage or learned model.

## Live updates

```mermaid
sequenceDiagram
  participant API
  participant SQLite
  participant Stream
  participant Browser
  API->>SQLite: Update queue and revision in one transaction
  SQLite-->>API: Commit or rollback
  Stream->>SQLite: Check committed clinic revision and scope
  Stream-->>Browser: Snapshot or changed projection
  Browser->>API: Refetch authorized details if needed
```

Authenticated fetch supports Authorization headers without putting tokens in URLs. A per-doctor/day SQLite revision is updated by triggers for queue, appointment status, delays and pauses. A rolled-back transaction leaves no new revision. Each authorized connection checks scope and revision once per second. Revision reads are indexed, even when unchanged. Only changed states and periodic 30-second refreshes reconstruct snapshots. Heartbeats and a 25-second client watchdog detect stalls. Reconnect with capped exponential delay and a fresh snapshot. Staff and clinician APIs remain authoritative with existing periodic fallback. Patient polling resumes during interruption. Patient access ends on visit completion. No history replay. Fast successive mutations can coalesce, so extremely brief calls may be missed. Maximum 128 clients, eight per principal, constant connection state per stream. No multi-instance session sharing or guarantee of exactly-once speech.

## QR security

```mermaid
sequenceDiagram
  Patient->>API: Request code for owned confirmed visit
  API->>SQLite: Replace digest and bound visit details
  API-->>Patient: Random code and expiry
  Desk->>API: Preview with authorized account
  Desk->>API: Confirm
  API->>SQLite: BEGIN IMMEDIATE, validate, reuse check-in, record use
  SQLite-->>API: Commit
  API-->>Desk: New or existing number
```

Generate 32 random bytes with Node crypto, encode as base64url, persist only SHA-256. Replacement or revocation invalidates the previous code. Expiry is 15 minutes or visit-day end, whichever comes first. Scan only on the appointment date in India. The existing desk policy does not impose a narrower arrival interval. Confirm hospital, assignment, visit binding, status and online payment. One indexed pass per visit. Single-use effect with idempotent retries while valid. Manual and QR check-in share the same transaction body. Cancellations and moves invalidate the pass. Never log or publish the code. Camera access uses local BarcodeDetector with a manual alternative. Use loopback or HTTPS. Printing creates a private, time-limited physical copy.

## Public display and announcements

One session selects one assigned doctor, hospital, department and a numeric room label. Pair different screens for separate rooms. Only authorized staff and administrators can pair or revoke. A disabled hospital-department assignment invalidates display access. Display codes are random, digest-indexed in process memory and expire at eight hours or midnight IST. Reload requires pairing again. Display access cannot substitute for a JWT. Use a dedicated signed-out profile. Only approved labels, times, current number, limited recent and upcoming numbers and a call fingerprint are shown. No reason, name, appointment, medical or payment data. The existing general queue endpoint is separate.

Enable audio deliberately. Browser speech synthesis uses only local Tamil and English voices, Tamil first in bilingual mode. Missing voices are signalled and the visible number remains authoritative. New calls replace obsolete speech. Duplicate and older revisions, refreshes and reconnect snapshots do not trigger speech. Repeat, test, mute, volume and language are available. No cloud audio service.

## Hospital recommendations

```mermaid
flowchart LR
  Filters --> EligibleDoctors --> OnlineAvailability
  OnlineAvailability --> Hospitals --> Normalize --> Rank --> Booking
  Booking -->|revalidate| Scheduling
```

Filter by exact directory specialty and aliases, district address, day, optional exact time, free-only preference and optional maximum straight-line distance. Use active profiles, existing schedules, holds, breaks, holidays and remaining online quota. Exclude elapsed starts for today. Group by hospital. Sum eligible online openings capped per doctor. Represent a hospital by its earliest doctor, lower profile ID on ties. Only today's current queue is estimated. Future waits stay unknown. Location is optional, rounded to two decimals by the client and sent in a POST body. Haversine uses fictional coordinates and a 6,371 km radius. No routing or traffic estimate. Denial leaves district filtering available.

For each factor scale known values to [0,1] using min–max, reversed for earlier, shorter and nearer. Equal known values score one. Missing values earn no credit and are never interpreted as instant service or zero distance. Weights default to 35/25/25/15 for time, wait, distance and capacity. Optional API weights are finite 0–100 with a positive sum. Multiplying all by the same constant preserves ordering. A selected sort takes precedence, followed by weighted score, earlier start and lower hospital ID. Example with two hospitals and no distance data: A offers 09:00, 30 minutes waiting and two openings, B offers 10:00, 10 minutes and four openings. A earns 35 and B earns 40. Earliest-first places A first. Each card shows the underlying facts. A suggestion holds no slot. The booking route reloads the actual schedule and the existing transaction decides availability.

For D matching doctors and H eligible hospitals, cost is the sum of D schedule evaluations plus slot scans, up to H current estimates and O(H log H) sorting. Storage is O(D + H + largest schedule + location table) outside database operations. Individual schedules still use existing database queries. No persistent patient location index.

## Data relationships

```mermaid
erDiagram
  HOSPITALS ||--o| DEMO_LOCATIONS : maps
  HOSPITALS ||--o{ DOCTOR_PROFILES : assigns
  DOCTOR_PROFILES ||--o{ FLOW_REVISION : tracks
  DOCTOR_PROFILES ||--o{ APPOINTMENTS : schedules
  USERS ||--o{ APPOINTMENTS : owns
  APPOINTMENTS ||--o| ARRIVAL_PASS : binds
  APPOINTMENTS o|--o| OPD_QUEUE : admits
```

Migration 009 adds the three tables above, history indexes and transactional triggers. No existing business table is dropped. No new service infrastructure. See [measurements and limitations](FLOW_VERIFICATION.md).
