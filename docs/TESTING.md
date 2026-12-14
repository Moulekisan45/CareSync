# Testing and performance

Release validation used Node 22.14.0, headless Chromium, and temporary SQLite databases on 14 December 2026. All live API calls used loopback and synthetic data.

```powershell
npm.cmd ci --prefix backend
npm.cmd ci --prefix frontend
npm.cmd test --prefix backend
npm.cmd test --prefix frontend
npm.cmd run build --prefix frontend
npm.cmd run test:browser --prefix frontend
node --test backend/tests/security.test.js
node --test backend/tests/scheduling.test.js
node --test backend/tests/release.test.js
node backend/scripts/scheduling-benchmark.cjs
```

The browser runner uses Chrome, Edge or Chromium with a disposable profile. Set `CARESYNC_CHROME_PATH` to its executable if autodetection fails. It requires permission to launch the browser and connect to loopback DevTools.

| Check | Result |
| --- | --- |
| Backend, including security and release regressions | 46 passed, 0 failed |
| Dedicated security and scheduling reruns | 11/11 and 5/5, both included in the backend total |
| Frontend unit suite | 3 passed, 0 failed |
| Chromium journey runner | Passed across patient, staff, doctor, scoped administrator and global administrator |
| Console and network | The rejected login produced the expected HTTP 401 and an inline error. A deliberately blocked queue request recovered on retry. |
| Responsive | Patient, doctor, staff and administrator dashboards checked for horizontal overflow at 320, 390, 768, 1024, 1440 and 1920 px. |
| Database | Four-table legacy upgrade through migration 008, linked records preserved, second initialization, foreign-key and integrity checks passed. Synthetic WAL snapshot restored into a separate file. |
| Production | Startup with generated JWT, built SPA and health endpoint passed. Demo credentials absent from built JavaScript. |
| Build | 129 modules. Initial JS 257.87 kB (86.73 gzip), CSS 33.67 kB (7.56 gzip). All JS chunks total 378.01 kB (122.73 gzip). |

The backend suites cover additional paths including concurrent quota and booking operations, repeat payment callbacks, waitlist holds and expiry, job recovery, walk-ins and cross-hospital restrictions. The final Chromium journey verified family registration and booking, sandbox payment and receipt download, waitlisting and acceptance after another patient cancelled, and staff walk-in intake through doctor completion. It checked skip-link keyboard focus, the main landmark, login and registration labels, minimum primary control contrast, cancellation focus and inline sign-in errors. Screen-reader testing, complete keyboard traversal, browser waitlist expiry, browser emergency workflows, physical devices and other browser engines remain outside this run.

The standalone release suite also runs in the default backend command and uses disposable SQLite files. The browser suite requires the built frontend and local loopback access.

## Scheduling benchmark

Run `node backend/scripts/scheduling-benchmark.cjs` from the project root with Node 22.14.0 and installed backend dependencies. Each scenario initializes a new in-memory SQLite database, disables the test rate limiter and background runner, and listens on loopback. The script verifies booking outcomes, database integrity and foreign keys. The older `benchmark.cjs` remains a separate disk-based smoke benchmark.

The final verification run used Node 22.14.0. On Windows x64, Intel i7-13700HX, each doctor worked 09:00–17:00 with a one-hour break and 42 ten-minute slots. The small schedule had five doctors with no visits. The busy schedule had 30 doctors with 38 visits each (1,140 total). Each operation used five warm-ups followed by 30 trials. The median averages the middle two samples. p95 is the 29th sorted sample. Units are milliseconds.

| Operation | Small median / p95 | Busy median / p95 |
| --- | ---: | ---: |
| Filtered doctor search | 6.021 / 11.593 | 17.658 / 25.768 |
| Availability | 3.934 / 4.916 | 4.447 / 5.189 |
| Auto-allocation | 3.114 / 4.243 | 21.626 / 27.474 |
| Appointment booking | 8.589 / 10.185 | 7.764 / 9.653 |
| Queue pause/resume | 5.530 / 6.999 | 4.907 / 6.174 |
| Administrator analytics | 7.755 / 9.564 | 19.216 / 22.617 |
| Four concurrent bookings | 23.690 / 28.939 | 21.773 / 31.602 |

Auto-allocation measures the service directly. All other operations include HTTP and JSON processing. Reads target the populated day. Writes use fresh dates in the same database to keep slots comparable. Each concurrent sample measures the whole batch and requires one 201 and three 409 responses. All 60 measured races admitted exactly one booking each, with zero duplicate successes. These timings describe local synthetic workloads. The historical Phase 2.1 comparison measured a 20.57% reduction in median automatic allocation latency under a different trial design. The scheduling refactor also matched the previous implementation in all 1,080 synthetic equivalence comparisons. Neither historical exercise is a count from the current automated suite.

## Browser measurements

A supplemental local Chromium run captured 18 states at six widths (108 screenshots), including prescription entry, leave, account creation, schedule, resources, consent, OTP, family, payment, waitlist, walk-in, loading, login, sign-in error, booking, stale queue and both notification language choices. No positive page overflow or missing visible input labels were detected. Tamil coverage was limited to the language control and confirmation. Keyboard checks included the skip link, cancellation focus, and Escape and focus restoration in the account dialog.

Two fresh login captures recorded load events at 917 and 1,236 ms, LCP at 1,060 and 1,388 ms and zero observed layout shift before interaction. Six appointment-to-family transitions took 20–34 ms using browser automation. The instrumented journey recorded 417 requests, one expected login rejection and one deliberately blocked queue request. Supplemental timings and captures used a temporary local harness outside the repository. These samples cannot establish field performance or full WCAG compliance. Physical devices, assistive technology and other engines remain unverified.
