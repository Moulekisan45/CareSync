# Testing and performance

## CareSync 3.0 development branch

[Integrated care demo and architecture](INTEGRATED_CARE.md) · [Current verification and limits](INTEGRATED_CARE_VERIFICATION.md) · [Technical walkthrough](CARE_INTERVIEW.md)

Run npm ci in backend and frontend, then npm test in each. From the root run npm run build --prefix frontend followed by npm run test:browser --prefix frontend. Set CARESYNC_AXE_PATH for axe, CARESYNC_JSQR_PATH for jsQR and CARE_SHOTS to a disposable output directory for synthetic care captures.

Earlier sections below retain their release-specific context.

Run the [current verification commands](FLOW_VERIFICATION.md) with a built frontend. The existing browser command now includes the synthetic patient-flow journey. Historical measurements below apply to prior releases.

## Fictional doctor directory verification

Run `node --test backend/tests/demoDirectory.test.js` and `npm.cmd run test:browser --prefix frontend` after building. The directory regression uses a new temporary SQLite database, expands it twice and checks 10 hospitals, 110 doctors, 14 specialties, search combinations, public response privacy, appointment availability and booking. The existing backend suite contains the hospital-scoped authorization checks. The updated four-role browser journey passed with the changed patient-facing waiting-list wording.

The directory screenshot run used disposable synthetic fixtures and Chromium. It checked six widths, 320, 390, 768, 1024, 1440 and 1920 pixels, for overflow and automated axe-core violations. These checks do not establish complete WCAG compliance. [Screenshots and setup](DOCTOR_DIRECTORY.md).

The directory release passed 49 backend tests, three frontend tests, the production build and four-role browser regression. A separate local Chromium and axe-core check covered 84 page/width combinations (English directory and 13 Tamil views at six widths). It found no horizontal overflow or automated violations. The browser found 110 distinct booking links across ten pages. The extra accessibility harness runs outside the default suites.

Vite reported 310.76 kB entry JavaScript (101.47 gzip), 34.13 kB CSS (7.65 gzip) and 9.87 kB directory JavaScript (3.16 gzip). Both npm audits reported zero known vulnerabilities during verification.

On Node 22.14.0 and a disposable file-backed SQLite demo, five warm-ups and 30 timed local requests per query gave these median / p95 times in milliseconds, including JSON decoding. The date was 2026-12-24. The full list measured 70.65 / 91.32, Cardiology 6.05 / 11.50 and 09:00 availability 190.13 / 208.32. Exact time checks inspect individual schedules. The separate in-memory scheduling benchmark passed 60 four-way races with one successful booking each. These local observations do not predict production load.

## Earlier release checks

The 19 December 2026 release check used Node 22.14.0, headless Chromium and temporary SQLite databases. All live API calls used loopback and synthetic data.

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
| Backend, including security and release regressions | 48 passed, 0 failed |
| Dedicated security and scheduling reruns | 11/11 and 5/5, both included in the backend total |
| Frontend unit suite | 3 passed, 0 failed |
| Chromium journey runner | Passed across patient, staff, doctor, scoped administrator and global administrator |
| Console and network | The rejected login produced the expected HTTP 401 and an inline error. A deliberately blocked queue request recovered on retry. |
| Responsive | Patient, doctor, staff and administrator dashboards checked for horizontal overflow at 320, 390, 768, 1024, 1440 and 1920 px. |
| Database | Four-table legacy upgrade through migration 008, linked records preserved, second initialization, foreign-key and integrity checks passed. Synthetic WAL snapshot restored into a separate file. |
| Production | Startup with generated JWT, built SPA and health endpoint passed. Demo credentials absent from built JavaScript. |
| Build | 134 modules. Initial JS 276.61 kB (93.60 gzip), CSS 33.65 kB (7.55 gzip). |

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

## Professional enhancement verification

Node 22.14.0 on Windows x64: both lockfile installations succeeded; backend 48/48, frontend 3/3, dedicated scheduling/security 16/16. OpenAPI 3.0.3 validation passed (79 distinct paths, 92 methods), and both Compose and workflow YAML parsed. The regular test and build commands above are also the CI steps; no hosted CI run was performed.

The supplemental local axe-core scan evaluated 69 page/viewport states on Chromium, covering landing, login, registration, doctor search, booking, the four dashboards, Hospital Hub (English and Tamil selection), account dialog and Swagger. Six widths were used for application pages (320, 390, 768, 1024, 1440, 1920 px); the account dialog was checked at two widths and Swagger at 1440 px. The repeated scan found zero automated violations, no page overflow and no browser errors. Swagger method contrast, nested interactive links, server selector and target sizes were corrected. This limited automated check does not establish WCAG compliance.

### Repeat scheduling benchmark

Same in-memory workloads, 5 warm-ups and 30 measured trials on Intel i7-13700HX. Milliseconds, median / p95. Tests and other verification were running on the machine, so timings are descriptive.

| Operation | Small | Busy |
| --- | ---: | ---: |
| Search | 8.797 / 15.744 | 23.475 / 39.097 |
| Availability | 5.925 / 7.511 | 5.684 / 7.049 |
| Allocation | 4.666 / 5.537 | 26.809 / 34.563 |
| Booking | 12.910 / 15.098 | 9.696 / 11.224 |
| Queue pause/resume | 8.389 / 10.676 | 6.138 / 6.981 |
| Analytics | 11.612 / 13.635 | 25.198 / 28.855 |
| Four concurrent bookings | 32.214 / 37.854 | 27.101 / 33.746 |

All 60 measured races and 10 warm-up races admitted one booking each and rejected the other three. Both workloads passed integrity and foreign-key checks.

### Dependency security findings

The professional enhancement audit is superseded by the security remediation verification below.

The four-role browser regression passed after a production-mode rebuild, including registration, family checkout and receipt, waitlist acceptance, walk-in handoff, prescription history and simulated network failure recovery. The initial JS stayed at 257.87 kB (86.73 kB gzip), CSS at 33.67 kB (7.56 kB gzip), with no frontend source changes. CI deliberately leaves NODE_ENV unset globally so the Vite production build uses production mode.

## Security remediation verification

Separate npm audits after clean installation reported zero known backend and frontend vulnerabilities. The previous entries below are resolved. npm previously counted two affected backend packages and four frontend packages, including dependent packages.

| Package | Advisory | Severity | Previous exposure |
| --- | --- | --- | --- |
| minimatch | [GHSA-g3hv-75wg-m249](https://github.com/advisories/GHSA-g3hv-75wg-m249) | moderate | minimatch has potential denial of service via globparts amplification |
| minimatch | [GHSA-c859-jr93-m5j4](https://github.com/advisories/GHSA-c859-jr93-m5j4) | moderate | minimatch: minimatch.escape() output matches more or less than the literal input |
| esbuild | [GHSA-67mh-4wv8-2f99](https://github.com/advisories/GHSA-67mh-4wv8-2f99) | moderate | esbuild enables any website to send any requests to the development server and read the response |
| react-router | [GHSA-wrjc-x8rr-h8h6](https://github.com/advisories/GHSA-wrjc-x8rr-h8h6) | moderate | React Router: Open redirect via backslash in <Link> and useNavigate (CVE-2025-68470 bypass) |
| react-router | [GHSA-337j-9hxr-rhxg](https://github.com/advisories/GHSA-337j-9hxr-rhxg) | moderate | React Router: Arbitrary Constructor Injection via deserializeErrors() in React Router SSR Hydration |
| react-router | [GHSA-7m2v-44vx-v55w](https://github.com/advisories/GHSA-7m2v-44vx-v55w) | moderate | React Router: Open redirect via tab character in redirect() paths — bypass of the CVE-2026-53669 / CVE-2026-40181 normalization |
| react-router | [GHSA-x8j4-g9rr-8j87](https://github.com/advisories/GHSA-x8j4-g9rr-8j87) | high | React Router: Polynomial-time ReDoS in matchPath and matchRoutes trailing-slash handling |
| vite | [GHSA-4w7w-66w2-5vf9](https://github.com/advisories/GHSA-4w7w-66w2-5vf9) | moderate | Vite Vulnerable to Path Traversal in Optimized Deps `.map` Handling |
| vite | [GHSA-v6wh-96g9-6wx3](https://github.com/advisories/GHSA-v6wh-96g9-6wx3) | moderate | launch-editor: NTLMv2 hash disclosure via UNC path handling on Windows |
| vite | [GHSA-698v-4r3x-3vcv](https://github.com/advisories/GHSA-698v-4r3x-3vcv) | moderate | launch-editor: escapeCmdArgs() omits % escaping on Windows |
| vite | [GHSA-r825-w8mm-5pxw](https://github.com/advisories/GHSA-r825-w8mm-5pxw) | moderate | launch-editor: Editor CLI flag misinterpretation causing arbitrary command execution for some editors |
| vite | [GHSA-587h-7wmj-h5pm](https://github.com/advisories/GHSA-587h-7wmj-h5pm) | high | launch-editor: `fs.existsSync()` existence check can be bypassed on Windows |
| vite | [GHSA-9jrq-w75r-8gcw](https://github.com/advisories/GHSA-9jrq-w75r-8gcw) | low | Vite: Cross origin script execution through Vite custom middleware |
| vite | [GHSA-rq7h-c2jc-7f22](https://github.com/advisories/GHSA-rq7h-c2jc-7f22) | moderate | Vite: Files outside `server.fs.allow` could be served when project paths match system paths on non-Windows machine |
| vite | [GHSA-fx2h-pf6j-xcff](https://github.com/advisories/GHSA-fx2h-pf6j-xcff) | moderate | vite: `server.fs.deny` bypass on Windows alternate paths |
| vite | [GHSA-p4f5-76q4-ffq7](https://github.com/advisories/GHSA-p4f5-76q4-ffq7) | critical | Vite: Network-exposed development server permits remote code execution |

Vite 5.4.21 → 6.4.6 and esbuild 0.21.5 → 0.25.12 address development tooling findings. Vite uses its default localhost binding; the container serves built assets with Nginx. React Router DOM and its transitive router 6.30.6 → 7.18.8 address routing advisories in the browser bundle. CareSync uses client-side routing; SSR hydration is unused. Route matching is reachable, and successful exploitation of redirect advisories was not established. React 18 and the existing Tailwind/PostCSS setup passed the build and browser suites. The backend development watcher now uses built-in Node watch mode, eliminating nodemon 3.1.14 and its transitive minimatch 10.2.6. Neither participated in API request handling.

After the router upgrade, competing sign-in redirects sent a doctor to the home page. Centralizing the authenticated destination restored dashboard navigation. Full backend 48/48, frontend 3/3, dedicated security/scheduling/OpenAPI 18/18, four-role Chromium regression passed. Both historical weak JWT literals were rejected by production initialization. OpenAPI validated with 79 paths and 92 operations. Corrected the health response example. Accessibility regression covered 69 states with zero detected violations, overflow or browser exceptions. Initial JS 276.61 kB (93.60 gzip), previously 257.87 (86.73 gzip); CSS 33.65 kB (7.55 gzip). CI-equivalent commands passed locally. See [GitHub Actions](https://github.com/Moulekisan45/CareSync/actions/workflows/ci.yml) for hosted results. Docker execution remains unverified.

### Controlled benchmark

Same machine, Node 22.14.0, in-memory SQLite, five warm-ups and 30 trials per workload. No other verification process ran concurrently. Median / p95 milliseconds. Previous measurements above ran concurrently with verification. Both integrity checks passed and 60/60 four-contender races produced one success each.

| Operation | Small | Busy |
| --- | ---: | ---: |
| search | 3.352 / 6.91 | 12.554 / 15.907 |
| availability | 2.278 / 3.102 | 2.296 / 3.566 |
| allocation | 1.076 / 2.489 | 8.82 / 16.244 |
| booking | 4.437 / 7.372 | 4.172 / 6.53 |
| queue | 2.315 / 4.569 | 3.429 / 4.4 |
| analytics | 4.116 / 7.153 | 9.498 / 16.796 |
| race | 14.545 / 24.738 | 13.819 / 19.335 |

## Integrated care verification

See the [3.0 evidence](INTEGRATED_CARE_VERIFICATION.md) for the current totals. Run npm.cmd test --prefix backend and npm.cmd test --prefix frontend, then npm.cmd run build --prefix frontend and npm.cmd run test:browser --prefix frontend. For optional local scans set CARESYNC_AXE_PATH to axe.min.js and CARESYNC_JSQR_PATH to jsQR.js. Chrome and the built frontend are required. The extended directory checks use a separate local harness.
