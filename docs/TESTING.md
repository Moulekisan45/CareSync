# Testing and performance

Release validation used Node 22.14.0, Chromium-based Edge, and temporary SQLite databases on 3 December 2026. All live API calls used loopback and synthetic data.

```powershell
npm.cmd ci --prefix backend
npm.cmd ci --prefix frontend
npm.cmd test --prefix backend
npm.cmd test --prefix frontend
npm.cmd run build --prefix frontend
npm.cmd run test:browser --prefix frontend
node --test backend/tests/release.test.js
node backend/scripts/benchmark.cjs
```

The browser runner uses Chrome, Edge or Chromium with a disposable profile. Set `CARESYNC_CHROME_PATH` to its executable if autodetection fails. It requires permission to launch the browser and connect to loopback DevTools.

| Check | Result |
| --- | --- |
| Backend, including security and release regressions | 39 passed, 0 failed |
| Frontend unit suite | 3 passed, 0 failed |
| Edge journey runner | Passed across patient, staff, doctor, scoped administrator and global administrator |
| Console and network | No unexpected failures. The rejected login produced the expected HTTP 401 and an inline error. |
| Responsive | Patient, doctor, staff and administrator dashboards checked for horizontal overflow at 320, 390, 768 and 1440 px. |
| Database | Four-table legacy upgrade through migration 008, linked records preserved, second initialization, foreign-key and integrity checks passed. Synthetic WAL snapshot restored into a separate file. |
| Production | Startup with generated JWT, built SPA and health endpoint passed. Demo credentials absent from built JavaScript. |
| Build | 118 modules, 356.90 kB JavaScript and 25.25 kB CSS. Gzip sizes 105.73 kB and 5.01 kB. |

The backend suites cover additional paths including concurrent quota and booking operations, repeat payment callbacks, waitlist holds and expiry, job recovery, walk-ins and cross-hospital restrictions. The final Edge journey verified family registration and booking, sandbox payment and receipt download, waitlisting and acceptance after another patient cancelled, and staff walk-in intake through doctor completion. It checked skip-link keyboard focus, the main landmark, login and registration labels, minimum primary control contrast, cancellation focus and inline sign-in errors. Screen-reader testing, complete keyboard traversal, browser waitlist expiry, browser check-in and emergency workflows, physical devices and other browser engines remain outside this run.

The standalone release suite also runs in the default backend command and uses disposable SQLite files. The browser suite requires the built frontend and local loopback access.

## Local benchmark

Final staged release run on Windows x64 with 24 logical CPUs, Node v22.14.0, SQLite WAL, 44 users, 34 appointments, 6 doctors and 2 hospitals. HTTP timings include JSON parsing. Doctor search had a five-request warmup. The indexed read uses a local prepared statement.

| Operation | Samples | Median ms | p95 ms |
| --- | ---: | ---: | ---: |
| Filtered doctor search | 40 | 5.327 | 9.211 |
| Appointment booking | 30 | 18.110 | 24.626 |
| Queue pause/resume | 40 | 8.061 | 9.313 |
| Administrator analytics | 40 | 10.695 | 15.676 |
| Indexed appointment read | 1000 | 0.011 | 0.018 |

Two simultaneous requests for one slot produced HTTP 201 in 19.816 ms and HTTP 409 in 25.329 ms. SQLite selected the covering index idx_appointments_hosp_date. Measurements describe one small synthetic run on loopback.
