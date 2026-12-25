# CareSync 2.0 verification

Branch `feature/intelligent-patient-flow` from clean master `18f4b86a05184a4f14510f26c42e8f7ea580406c`. Local verification is separate from [hosted CI](https://github.com/Moulekisan45/CareSync/actions/workflows/ci.yml). [Design, algorithms, complexity and PowerShell startup](PATIENT_FLOW.md).

## Reproduction

Use Node 22.14, local Chrome/Chromium, clean npm installs and a built frontend as in the demo guide. Run from the project root.

```powershell
$env:NODE_ENV = 'test'
$env:CARESYNC_DB_PATH = ':memory:'
npm.cmd test --prefix backend
npm.cmd test --prefix frontend
npm.cmd run build --prefix frontend
npm.cmd run test:browser --prefix frontend
npm.cmd audit --prefix backend
npm.cmd audit --prefix frontend
node backend/scripts/scheduling-benchmark.cjs
node backend/scripts/flow-benchmark.cjs
node backend/scripts/wait-evaluation.cjs
```

Optionally set CARESYNC_CHROME_PATH to the browser executable, CARESYNC_AXE_PATH to a local axe.min.js and CARESYNC_FLOW_SHOTS to an empty output directory before browser tests. To repeat the pixel test, install jsqr@1.4.0 under a disposable npm prefix outside the checkout, then point CARESYNC_JSQR_PATH at its node_modules/jsqr/dist/jsQR.js. This extra decoder is only a test tool. The default CI browser command now runs both scripts. The separate baseline directory accessibility sweep used a local capture harness. These checks do not establish hosted CI or Docker execution.

## Results

- Backend 49 → 64 passing, frontend 3 → 5 passing. OpenAPI 79 → 88 paths and 92 → 102 operations. Swagger Parser and registered-route checks passed. The initial audit flagged Axios 1.21.1 ([moderate advisory](https://github.com/advisories/GHSA-26pv-57r2-4g6r)). The application uses /api, outside the slash-only scenario. The compatible 1.22.0 lockfile update drops proxy-from-env. Clean npm ci and repeat audits reported zero known vulnerabilities in both projects. Only new application dependency is qrcode.react 4.2.0 (ISC, patient dialog chunk). Camera and location policy changed from blocked to same-origin with browser permission. Microphone remains disabled.
- Existing browser suite passed registration, mock OTP, negative sign-in, family booking, sandbox checkout, receipt, cancellation, waitlist acceptance, staff queue and walk-in, doctor handoff, referral, prescription, leave, consent, administration and network recovery. The invalid sign-in and blocked Hub request were intentional.
- New journey uses synthetic JWT fixtures and a test clock set to 10 AM IST. It follows specialty → comparison after location denial → existing booking → temporary code → staff verification → queue estimate → call → paired display → bilingual speech events → completion → updated remaining wait and patient prescription history. Tested permission denial, manual entry and simulated camera detection with track shutdown. The browser rendered the real QR SVG. A separate jsQR decoder read its pixels in memory and the result matched the issued value. Camera and speech are simulated. No Tamil voice appeared in the local Windows voice lists. Physical capture, printer output and audible pronunciation remain unverified.
- Expanded directory retained 110 doctors, 10 hospitals and 14 specialties. The local directory sweep found 110 unique doctor links across ten pages. Six widths (320/390/768/1024/1440/1920) covered 84 directory, patient and public states plus 48 enhanced states including Tamil suggestions and 1920×1080 kiosk checks. No automated violations or horizontal overflow detected in the final sweeps. Keyboard Space, Escape, dialog focus and trigger restoration passed. The QR screenshot state uses a redacted graphic. All 17 flow screenshots were checked with jsQR and none decoded. This check does not prove the absence of every possible secret. Fixed 320px Tamil fee badge overflow, low-contrast display headings and stale visit actions after check-in. No claim of complete WCAG conformance, touch-device or assistive technology validation.
- Transactional regression includes 60 four-lane QR races, two mixed manual/QR races and both sequential retry orders. One creation per visit, no duplicate numbers. Tested scope, rollback, replacement, cancellation, inactive owner, expiry, time changes, payment, replay, two departments and rooms, inactive department access, JWT expiry, stream shutdown, queue ordering after priority changes and stream cleanup. Booking benchmark verifies one creation plus three conflicts per race, 60 measured races, no duplicate bookings.
- Fresh and legacy SQLite tests include online backup and restoration. A separate private disposable copy upgraded from eight migrations to nine. A second initialization preserved counts in six business tables. Integrity returned ok and foreign-key checks were empty. Original database, WAL and SHM are excluded from the release.
- Physical lines counted across JS, JSX, CJS, MJS, CSS, SQL and HTML including blanks and comments. Backend excluding scripts and tests 8,446 → 8,884. Frontend src and index.html 4,133 → 4,575. Production total 12,579 → 13,459. Tests 2,974 → 3,590. Backend scripts 334 → 621. Other build configuration 56 unchanged. Total counted lines 15,943 → 17,726. Markdown, JSON, screenshots and generated dependencies excluded.
- Vite entry JS 310.76/101.47 → 317.98/103.22 kB raw/gzip. CSS 34.13/7.65 → 35.43/7.93. QR 18.39/7.03, kiosk 7.13/3.03, pairing 2.22/1.07, directory 13.62/4.54, stream 0.98/0.63. Patient 22.78/6.81, staff 21.15/6.60, doctor 17.33/5.21, administrator 32.06/7.59. These are build artifacts, not browser timing measurements.

## Wait accuracy

**The demo uses each doctor's configured duration.** Queue status, current elapsed time, clinician-directed priority, known delays, breaks, buffers and hours still affect the projection. Earlier historical selection is retained only in offline research code and explicit regression comparisons. There is no user-facing switch.

Run `node backend/scripts/wait-evaluation.cjs --validation-only` and then `node backend/scripts/wait-evaluation.cjs`. The original flow benchmark still reproduces the old SQL model and baseline. The comparison script measures duration selection and projection without database I/O.

### Diagnosis

The original sequence repeats 10, 11, 12, 8, 9, 16, 20, 12 minutes with six minutes added from index 36. The first 36 observations average 12.03 minutes (median 11, range 8–20), the next 24 average 18.25 (median 17.5, range 14–26). All are within the 2–120 minute filter. The 28-day / 60-completion history spans the entire 60-hour experiment. The doctor's historical median at indices 36, 42 and 59 was 11, 12 and 14. The sudden sustained shift outran the long history. Relative to configured duration, median MAE was lower before the shift (8.639 versus 10.028) but higher after it (20.917 versus 11.708). The net difference is 2.85 minutes, 26.64% of 10.70. Multiplication by queue depth amplifies stale durations.

The SQL harness writes the completed duration after each prediction. Its synthetic timestamps precede the next forecast. It predicts summed service minutes, ignoring the synthetic hourly gaps. It does not simulate an active patient, interruptions, breaks, priority or buffers in this original comparison. Thus those cannot explain this gap. First five predictions use configuration, then sufficient doctor history always exists. Department fallback cannot explain it either. The original configured range was ±45% versus ±30% with history. That affects coverage, not point error.

### Protocol

Use the same 68 durations, 60 forecast origins, one to six patients ahead. Train on 0–23, then update with completed observations only. Score validation origins 24–41, dropping the three whose multi-visit targets reach index 42. Freeze parameters before scoring 42–59 with outcomes through index 64. Each validation or test input is a strict prefix. Regression tests perturb the tail to check invariance. Rolling targets overlap, so errors are dependent. This is a retrospective split of a previously reported fixture, not prospective clinical validation.

Minimize validation MAE within each grid. Trim 10 or 20 percent at each end, EWMA alpha 0.1/0.25/0.5, recent doctor window 5/10/20, hybrid prior strength k=5/15/30/60. Hybrid is (sum of observations + k × configured minutes) / (n+k), with configured-only fallback below five samples. At five observations and k=30 history weighs 14.3%. Arithmetic mean and median use all eligible doctor observations. Department mean pools the same hospital department, which has only one doctor in the original fixture. An additional deterministic three-clinician check uses centers 12, 15 and 18 with uniform integer jitter ±5, seed 20261225, same splits and frozen parameters. This separate check does not change the original measurements.

The hybrid was the validation MAE challenger, although its P90 was 21 versus 16 for configuration. Its held-out MAE was worse, so retain configuration. The recent-ten mean and EWMA adapted better after the shift, but both lost on validation. They merit independent future evaluation. Do not promote a model by selecting the best test score.

| Method | Validation MAE | Held MAE | Median AE | RMSE | P90 AE | Coverage | Width | All 60 MAE | Compute µs median/p95 |
|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|
| Configured |9.80|11.78|9.50|14.61|22|94.44%|48.00|10.70|0.401/0.649|
| Mean |10.13|15.06|13.50|18.27|29|83.33%|44.67|11.23|0.508/0.661|
| Median |11.87|20.33|19.50|23.80|37|61.11%|40.33|13.55|7.212/7.866|
| Trim 10% |10.53|16.39|15.00|19.58|30|83.33%|43.67|12.00|6.415/7.116|
| EWMA 0.1 |10.40|7.61|5.00|9.76|17|100%|53.78|8.70|0.536/0.649|
| Doctor last 10 |10.33|6.83|5.50|8.30|14|100%|57.78|8.43|0.434/0.600|
| Department |10.13|15.06|13.50|18.27|29|83.33%|44.67|11.23|0.489/0.746|
| Hybrid k=30 |8.87|13.50|11.50|16.55|26|88.89%|46.11|10.60|0.437/0.683|

Times and errors are minutes unless marked. Median AE through width describe the 18 held-out targets. Every method uses the same ±45% projection rule, minimum five minutes, rounded and bounded. Wider intervals can raise coverage. The original SQL median covered 35/60 with its narrower rule, versus 45/60 with the common margin. Configured covered 58/60. These are heuristic ranges. CPU costs are microseconds per forecast averaged over batches of 1,800, five warmups and 30 trials. Configuration costs O(1), means, EWMA and hybrid O(n), recent window O(w), and sorting O(n log n) with O(n) copied data. Shared queue ordering and break costs are described in the design guide.

| MAE in minutes | Cold (5) | Busy (9) | Break (18) | Interruption (18) | Three doctors (54) |
|---|---:|---:|---:|---:|---:|
| Configured |8.60|17.89|10.89|32.67|8.89|
| Mean |8.60|22.78|13.83|37.22|4.00|
| Median |8.60|29.56|18.06|43.94|4.32|
| Trimmed |8.60|24.44|14.89|38.94|4.04|
| EWMA |8.60|10.67|6.89|24.06|4.65|
| Doctor last 10 |8.60|8.33|6.11|19.06|5.33|
| Department |8.60|22.78|13.83|37.22|8.93|
| Hybrid |8.60|20.44|12.50|35.33|5.19|

Busy means four to six ahead. Additional stress cases use the same held-out origins. A 10:30–10:45 break and 10:40 delay floor prevent starts before 10:45. A separate case includes an active consultation three minutes in and an unannounced extra priority visit. The prediction cannot know that future insertion. Actual service order is never changed by this experiment. No guarantee of real-world accuracy.

## Local measurements

Windows x64, Intel i7-13700HX, Node 22.14.0. Each cell is median / nearest-rank p95 wall time in milliseconds. Five warmups, 30 timed operations per case. The unchanged scheduling harness uses SQLite memory, five doctors with zero occupied slots or 30 doctors with 38/42 slots occupied each. Allocation is a service measurement. Booking races measure all four responses together.

| Operation | Stable small | Branch small | Stable busy | Branch busy |
|---|---:|---:|---:|---:|
| Search |5.571/12.707|5.172/12.719|16.841/25.728|15.660/25.643|
| Availability |3.716/6.401|3.209/4.523|3.255/3.985|3.965/5.720|
| Allocation |2.451/3.197|2.388/3.586|18.464/25.985|18.271/27.335|
| Analytics |6.693/10.574|6.955/9.538|17.995/26.001|17.067/19.312|
| Queue |4.779/6.889|4.928/5.572|4.265/4.883|4.687/5.976|
| Booking |7.284/8.875|7.563/9.265|6.808/9.776|7.434/8.676|
| Booking race |20.808/23.465|21.350/30.925|20.332/22.524|21.259/24.903|

Fresh installs from the stable base and feature source ran on the same host and fixture date (2026-12-28). Latencies moved both ways. In particular the small race tail and busy availability increased. This single paired local run cannot establish causation or production capacity. The 60 measured booking races on each revision produced one success each, excluding warmups.

| Additional measurement | Median / p95 ms |
|---|---:|
| Directory with 110 doctors |62.702/70.974|
| General Medicine ranking across demo directory |18.551/26.679|
| Issue arrival pass |6.436/9.886|
| Single check-in |8.005/10.833|
| Four concurrent scans |25.257/28.573|
| Estimate with ten ahead |0.421/0.618|
| Read 105-person queue |1.858/2.314|
| Revision to four streams |1006.366/1013.382|

The original 2.0 checkout measured 0.821/0.974 ms for estimation on this fixture. The default no longer queries historical durations. These features have no corresponding 1.0 endpoint.

The directory and ranking use services over disposable file-backed SQLite, date 2035-01-01. Other new cases use in-memory fixtures. Issue and confirmation include local HTTP. Two displays and two patient readers wait for all four deliveries, two warmups and ten timed updates just after the prior tick. This measures polling cadence, not random-arrival latency. Peak process RSS 146,156 KiB. Zero connections remained after cancellation. All asserted outcomes matched, including expected duplicate responses. No external load, network shaping or production concurrency model.

### Why delivery takes about a second

The browser keeps a server-sent event stream open. In backend/services/flowStream.js the server checks committed SQLite revisions immediately and then every 1,000 ms per connection. A separate 30-second refresh repairs stale snapshots. Neither the client nor the benchmark sends a new HTTP request per tick. Several writes between checks can appear as one new snapshot.

The benchmark changes a row just after all four readers received their previous event and waits for the slowest reader. After two warmups it measures ten changes, usually almost a full tick each. A disposable timing probe delayed each write by 500 ms before starting the timer and measured 497.644 ms median and 510.744 ms p95. The change in latency supports timer phase as the dominant factor. This is a real freshness limit, not a measurement of raw network or query time. No polling interval or priority rule was changed.

## Synthetic captures

| State | Desktop | Mobile |
|---|---|---|
| Reasons and suggested clinic | [1440](screenshots/flow/suggestions-1440.png) | [390](screenshots/flow/suggestions-390.png) |
| Arrival dialog with QR removed | [1440](screenshots/flow/arrival-1440.png) | [390](screenshots/flow/arrival-390.png) |
| Staff verification | [1440](screenshots/flow/scanner-1440.png) | [390](screenshots/flow/scanner-390.png) |
| Live waiting estimate | [1440](screenshots/flow/waiting-1440.png) | [390](screenshots/flow/waiting-390.png) |
| Tamil patient dashboard | [1440](screenshots/flow/patient-ta-1440.png) | [390](screenshots/flow/patient-ta-390.png) |
| Waiting-room screen | [1440](screenshots/flow/display-1440.png) | [390](screenshots/flow/display-390.png) |
| Tamil audio controls | [1440](screenshots/flow/tamil-1440.png) | [390](screenshots/flow/tamil-390.png) |
| Tamil suggestions | [1440](screenshots/flow/suggestions-ta-1440.png) | [390](screenshots/flow/suggestions-ta-390.png) |

[Waiting-room display at 1920×1080](screenshots/flow/display-1920.png)

The browser harness interrupts open streams, simulates a transport outage, checks the offline message, then verifies recovery with the correct current number and no repeated speech. Live revocation returns the display to pairing without an extra denied request. The controls bound repeated speech requests to the most recent call, including manual repeats.

## Release boundaries

The shared migration, API router, queue, arrival and display tests travel together. Hospital ranking follows with the complete browser journey and feature-branch CI. Documentation and synthetic captures are separate.

The review covers changed paths, added source, lockfile changes, synthetic fixtures and QR decoding of the captures. Pattern checks cannot prove an absence of secrets. Demo creation refuses production mode and existing paths. Never use a demo database or its sample accounts in a production environment.

## File inventory

- `.github/workflows/ci.yml`

Changed and new files relative to the branch point.

- `CHANGELOG.md`
- `FINAL_PROJECT_REPORT.md`
- `PROJECT_AUDIT.md`
- `PROJECT_STATUS.md`
- `README.md`
- `ROADMAP.md`
- `backend/db/migrations.js`
- `backend/docs/openapi.json`
- `backend/middleware/auth.js`
- `backend/routes/doctors.js`
- `backend/routes/flow.js`
- `backend/routes/queue.js`
- `backend/scripts/expand-demo-directory.cjs`
- `backend/scripts/flow-benchmark.cjs`
- `backend/scripts/flow-demo.cjs`
- `backend/scripts/wait-evaluation.cjs`
- `backend/server.js`
- `backend/services/arrivalPass.js`
- `backend/services/directory.js`
- `backend/services/flowStream.js`
- `backend/services/hospitalSuggestions.js`
- `backend/services/opdQueueService.js`
- `backend/services/waitEstimate.js`
- `backend/services/wallDisplay.js`
- `backend/tests/flow.test.js`
- `backend/tests/helpers/flowFixture.js`
- `backend/tests/release.test.js`
- `backend/tests/suggestions.test.js`
- `backend/tests/waitEstimate.test.js`
- `docs/API_DOCUMENTATION.md`
- `docs/ARCHITECTURE.md`
- `docs/DATABASE_SCHEMA.md`
- `docs/DEMO_GUIDE.md`
- `docs/DOCTOR_DIRECTORY.md`
- `docs/FLOW_VERIFICATION.md`
- `docs/PATIENT_FLOW.md`
- `docs/PORTFOLIO_DEMO.md`
- `docs/TESTING.md`
- `docs/screenshots/flow/arrival-1440.png`
- `docs/screenshots/flow/arrival-390.png`
- `docs/screenshots/flow/display-1440.png`
- `docs/screenshots/flow/display-390.png`
- `docs/screenshots/flow/patient-ta-1440.png`
- `docs/screenshots/flow/patient-ta-390.png`
- `docs/screenshots/flow/scanner-1440.png`
- `docs/screenshots/flow/scanner-390.png`
- `docs/screenshots/flow/suggestions-1440.png`
- `docs/screenshots/flow/suggestions-390.png`
- `docs/screenshots/flow/tamil-1440.png`
- `docs/screenshots/flow/tamil-390.png`
- `docs/screenshots/flow/waiting-1440.png`
- `docs/screenshots/flow/waiting-390.png`
- `frontend/nginx.conf`
- `frontend/package-lock.json`
- `frontend/package.json`
- `frontend/src/App.jsx`
- `frontend/src/components/ArrivalCode.jsx`
- `frontend/src/components/DisplaySetup.jsx`
- `frontend/src/components/PatientQueue.jsx`
- `frontend/src/components/ScanArrival.jsx`
- `frontend/src/components/Suggestions.jsx`
- `frontend/src/interface.css`
- `frontend/src/pages/AdminDashboard.jsx`
- `frontend/src/pages/BookAppointment.jsx`
- `frontend/src/pages/DoctorDashboard.jsx`
- `frontend/src/pages/DoctorsList.jsx`
- `frontend/src/pages/PatientDashboard.jsx`
- `frontend/src/pages/QueueDisplay.jsx`
- `frontend/src/pages/StaffOpdDashboard.jsx`
- `frontend/src/utils/announcements.js`
- `frontend/src/utils/flowStream.js`
- `frontend/src/utils/patientText.js`
- `frontend/tests/announcements.test.js`
- `frontend/tests/flow-browser.cjs`
- `docs/screenshots/flow/suggestions-ta-390.png`
- `docs/screenshots/flow/suggestions-ta-1440.png`
- `docs/screenshots/flow/display-1920.png`
