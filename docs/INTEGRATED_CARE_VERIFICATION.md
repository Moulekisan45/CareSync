# CareSync 3.0 development verification

Branch feature/integrated-hospital-care, based on 813f774. Synthetic academic demo only. See [GitHub Actions](https://github.com/Moulekisan45/CareSync/actions) for hosted results by commit. Docker execution remains unverified. The 2.0 published results are separate. Follow the [launch guide](INTEGRATED_CARE.md) and [testing commands](TESTING.md).

[Traceability matrix](CARE_TRACEABILITY.md) covers the original 97 numbered subsections and unnumbered phases 12 and 15. Final verification uses the destination repository and separate staged exports, fresh dependency installs, synthetic databases and a production frontend build. No original database is opened by the test harness. Physical camera, voice, printer, hosted CI and Docker are outside these results.

## Coverage

| Check | 2.0 baseline | 3.0 local |
|---|---:|---:|
| Backend Node tests |64|81|
| Frontend Node tests |5|5|
| Skipped |0|0|
| API paths / methods |88 / 102|108 / 122|
| Backend source |8884|9550|
| Frontend source |4575|4808|
| Production source |13459|14358|
| Tests |3590|4242|
| Backend scripts |621|811|
| Other configuration |56|56|
| Counted physical lines |17726|19467|
| Initial JS kB raw / gzip |317.98 / 103.22|322.97 / 104.33|

Physical counts include blanks and comments in JS, JSX, CJS, MJS, SQL, CSS and HTML, excluding dependencies, generated outputs, Markdown and JSON. The lazy Care chunk was 19.68 / 6.78 kB and entry CSS was 36.05 / 8.03 kB. npm ci and npm audit succeeded on both projects. Zero known vulnerabilities reported. No new runtime dependencies. npm printed install-script policy warnings for existing packages. Swagger Parser validated the JSON and the automated route comparison passed.

The original four-table upgrade test checks all eleven migrations and preserves the linked prescription. A new test forces invalid SQL during 010 and 011, verifies rollback of schema and marker, then retries. A separate synthetic 2.0 upgrade preserved 110 doctor profiles with integrity ok and no foreign-key violations. Fresh integrated demo counts were 10 hospitals, 110 doctors, 150 local medicine entries, 600 batches, 40 local tests, 30 specialist accounts, three prescription lines, four lab items, two report versions across two items and three plans. Three original SHA-256 inputs were monitored separately. No original SQLite files were used as fixtures.

## Concurrency and failure handling

All race categories use synthetic local HTTP requests in one Node process with SQLite. They test API contention and transaction boundaries, not multi-host operation.

| Category | Batches | Verified outcome |
|---|---:|---|
| Appointment booking |60|One HTTP 201 and three 409 responses per batch|
| QR check-in |60|One queue row per visit, separate mixed/manual replay cases|
| Same prescription line |60|One successful dispense|
| Limited stock between lines |60|One consumes the last unit|
| Destination receipt |60|One successful receipt|
| Release same version |60|One effective release|
| Same plan, different appointment times |60|One linked booking, second insert rolled back|
| Consent revocation and read |60|Either serial order allowed, subsequent read always empty|

Additional targeted cases in documents.test.js are separate from the 480 batches.

| Contenders | Observed invariant |
|---|---|
| Amendment vs dispensing | Original text and past fills preserved, remaining line cancelled, ledger balanced |
| Adjustment vs dispensing | Both valid deductions recorded against sufficient stock |
| Correction vs release | Replacement accepted only after release, duplicate submission conflicts |
| Expiry vs access | Fixture expires grant between dispatch and authorization, no rows returned |
| Plan cancellation vs booking | One transition succeeds, no orphan booking |
| Reminder execution vs appointment cancellation | A committed notice can precede cancellation. Cancelling first suppresses delivery |

PDF tests cover static synthetic content, signature, extension, MIME, traversal, malformed names, size, unauthorized and foreign staff, pre-release and replacement access, digest-backed retrieval, missing bytes and forced transaction rollback. The [laboratory guide](LABORATORY_MANAGEMENT.md) describes the restricted format. All care writes pass through role checks and a transaction. Request keys guard repeated mutations. Fixed query templates and bound values limit injection risk. React text rendering and attachment-only downloads avoid interpreting clinical content as markup. Legacy prescription lists for admins and reception now omit clinical fields. No claim of comprehensive security testing.

No negative stock, ledger mismatches or duplicate successful operations observed in these batches. Fault injection on the second FEFO deduction rolled back the first. Tests also cover rejected and replaced samples, independent verifier permissions, stale versions, notification recovery, family exclusion, analytics isolation, cross-patient downloads and explicit replays. The race test runs in its own Node test file to avoid sharing rate-limit buckets with the next fixture. Production limits stay enabled.

## Reproduction and timings

```powershell
node backend/scripts/scheduling-benchmark.cjs
node backend/scripts/flow-benchmark.cjs
node backend/scripts/care-benchmark.cjs
```

Local Windows x64, Node 22.14.0, Core i7-13700HX. Values below are median / p95 milliseconds. Five warmups and 30 trials except streams with two warmups and ten changes. The directory fixture uses a temporary database. The scheduling fixture uses in-memory SQLite with 42 slots per doctor, 5 doctors with no occupancy or 30 with 38 occupied each. Historical paired results below predate migration 011. The paired runs used the same Dec 31 fixture date. Host timing varied substantially between runs. The initial Dec 30 baseline had 5.469 ms busy booking median versus 12.268 ms on the same stable code in the later paired run. Results are descriptive, not production capacity or causal speedup claims.

| Scheduling | Stable small | 3.0 small | Stable busy | 3.0 busy |
|---|---:|---:|---:|---:|
|search|11.854 / 25.498|9.63 / 17.932|29.909 / 47.915|28.975 / 42.896|
|availability|6.731 / 8.198|6.142 / 12.598|6.165 / 7.039|6.111 / 9.849|
|allocation|5.228 / 7.129|4.794 / 7.878|34.491 / 47.908|35.303 / 48.779|
|analytics|14.658 / 17.178|12.446 / 16.315|32.246 / 38.476|31.484 / 39.778|
|queue|9.955 / 12.767|8.755 / 11.348|7.696 / 9.622|7.909 / 13.308|
|booking|13.937 / 17.681|13.067 / 16.897|12.268 / 14.514|11.875 / 13.598|
|race|40.8 / 50.743|38.225 / 45.219|36.15 / 42.914|36.986 / 44.68|

| Flow | Stable | 3.0 paired | 3.0 standalone retry |
|---|---:|---:|---:|
|directory110|126.402 / 145.645|139.303 / 166.405|86.884 / 105.246|
|ranking|36.494 / 50.758|42.957 / 52.501|24.895 / 32.265|
|issue|12.844 / 20.568|12.1 / 17.821|7.578 / 14.352|
|confirm|16.427 / 18.66|15.504 / 23.101|9.689 / 12.36|
|four-way|52.166 / 62.351|51.598 / 60.653|35.783 / 43.494|
|estimate|0.732 / 1.001|0.848 / 1.496|0.601 / 0.779|
|queue105|3.943 / 4.69|3.743 / 5.573|2.908 / 4.726|
|four streams|1004.573 / 1024.49|timeout|1006.395 / 1012.844|

One paired 3.0 run hit the unchanged 30-second stream abort deadline. Both the first standalone run (1003.835 / 1025.427 ms) and standalone retry finished with zero streams remaining. The timeout cause is unconfirmed. The one-second server revision poll is unchanged. The ranking median varied across runs and the paired p95 increased on several operations. These measurements do not establish a persistent algorithm regression.

## Final serial measurements

Nine current runs completed with no timeout. Runs 1–3 collected latency and memory, 4–6 also monitored the event loop. Earlier runs could overlap installs or browser checks. Runs 7–9 used identical fixtures sequentially without other test suites. Each run includes two warmups and ten changes, waiting for all four readers on each change. Nearest-rank p95 equals the maximum for ten samples.

| Run | Median ms | p95 ms | Max ms | Max loop delay ms | Peak RSS KiB | Streams left |
|---|---:|---:|---:|---:|---:|---:|
|1|1003.949|1019.124|1019.124|unmeasured|133264|0|
|2|1008.05|1045.204|1045.204|unmeasured|132020|0|
|3|1008.128|1029.358|1029.358|unmeasured|148492|0|
|4|1000.342|1015.114|1015.114|37.847|148904|0|
|5|1000.674|1008.237|1008.237|31.85|147824|0|
|6|1001.31|1004.652|1004.652|27.263|155828|0|
|7|1001.246|1015.708|1015.708|26.575|148244|0|
|8|1005.982|1013.479|1013.479|44.827|129776|0|
|9|1003.9|1014.316|1014.316|35.389|147220|0|

The 30-second abort signal spans stream setup and all twelve updates. Normal delivery takes roughly one one-second poll per update. There is no per-update deadline reset. Synchronous DB work, host stalls or a missed change could consume this budget. No evidence isolates the prior timeout to any one cause. Revision checks can coalesce mutations. Tokens are rechecked on ticks, idle streams refresh, and close removes timers. Regression checks cover rollback, scope loss, token expiry, browser reconnect with snapshot, and shutdown. No long-duration soak, independent network or resource-exhaustion test. The production polling interval was unchanged.

Current scheduling data uses the same sizes with a new relative date. Earlier paired results remain above for context. All assertions passed. Each row below records the actual median and p95 for the workload.

```text
{"doctors":5,"occupied":0,"dateStr":"2027-01-01","search":{"medianMs":6.953,"p95Ms":15.666},"availability":{"medianMs":4.41,"p95Ms":9.71},"allocation":{"medianMs":3.342,"p95Ms":6.09},"analytics":{"medianMs":8.833,"p95Ms":12.424},"queue":{"medianMs":5.785,"p95Ms":8.575},"booking":{"medianMs":9.671,"p95Ms":16.674},"race":{"medianMs":25.985,"p95Ms":31.402}}
{"doctors":30,"occupied":38,"dateStr":"2027-01-01","search":{"medianMs":23.011,"p95Ms":39.861},"availability":{"medianMs":5.399,"p95Ms":6.799},"allocation":{"medianMs":28.672,"p95Ms":35.308},"analytics":{"medianMs":24.247,"p95Ms":35.319},"queue":{"medianMs":6.482,"p95Ms":8.681},"booking":{"medianMs":11.622,"p95Ms":14.286},"race":{"medianMs":29.887,"p95Ms":36.974}}
```

Flow trial 9 uses the same workload definitions. Columns after the sample count give median and p95 milliseconds.

```text
directory110 max 117.001 n median p95 30 85.426 106.114
ranking max 50.638 n median p95 30 27.056 35.209
issue max 20.912 n median p95 30 9.342 13.502
confirm max 14.216 n median p95 30 12.083 13.841
four-way max 70.387 n median p95 30 38.537 70.039
estimate max 1.644 n median p95 30 0.724 1.205
queue105 max 4.191 n median p95 30 2.878 3.803
four streams max 1014.316 n median p95 10 1003.9 1014.316
```

Integrated service timings exclude HTTP transport and browser rendering except where explicitly marked HTTP. The inventory cases use 100 and 1,000 medicines with ten lots each. The stock ledger includes their receipts. FEFO and fill consume 15 units over two lots. Timelines use offset 25 for histories above 25 visits. The mixed workflow grows across trials. Report text is generated in memory. PDF upload times include validation and storage of a 603 byte fixture inside a transaction. They exclude network transfer. The signed PDF download uses loopback HTTP. The benchmark completed without assertion failures. The transfer timer includes four separate commits. The dispense race uses two HTTP requests and verifies one success and one conflict. The signed report download includes token creation and reading the body. The pending search in this fixture returns no matches. Job throughput is one drain of a mixed due queue, not sustained throughput. Alert calculations are part of inventory analytics and were not timed separately. The demo refused an existing path and production mode. A local startup with background jobs returned HTTP 200 for the frontend, health, Swagger and specification.

```text
v22.14.0 win32 13th Gen Intel(R) Core(TM) i7-13700HX
due jobs 245 elapsed ms 125.12 jobs/s 1958.2
catalog 100 1.723 2.393
batches 100 3.551 4.447
movements 100 2.579 3.438
analytics 100 3.764 4.836
catalog 1000 7.523 9.208
batches 1000 27.918 30.262
movements 1000 19.082 38.002
analytics 1000 27.679 32.766
FEFO 1.355 1.580
fill 1.999 2.386
order 0.536 0.981
sample 0.391 0.701
process 0.348 0.732
PDF upload transaction 1.180 1.349
verify 1.128 1.342
release 1.117 1.616
report text 0.387 0.622
plan and reminders 1.393 1.617
plans 0.772 1.023
timeline 2.349 3.038
consent 0.798 1.153
HTTP dispense pair 19.212 30.782
prescription page 1.279 2.313
pending search 0.805 1.306
report listing 1.162 1.662
HTTP text download 7.554 9.172
HTTP PDF download 8.847 12.890
transfer four steps 3.328 5.281
follow booking 5.277 7.064
reminder cancellation 0.100 0.267
timeline page filter 0.985 1.315
visits 10 0.402 0.622
visits 100 0.986 1.330
visits 1000 3.421 4.922
Peak RSS KiB 195392
```

## Release rerun in the destination repository

Clean installs and both npm audits succeeded. No known advisories were reported. Swagger Parser accepted the specification. Local Node suites passed with zero skips. The initial test-mode build raised a React image attribute warning. The corrected lowercase attribute and production build passed browser checks. A new regression reproduces a reassigned doctor seeing a prior hospital prescription. The first fix rejected a valid legacy doctor whose hospital exists only on the profile. The final guard requires an active profile matching the appointment hospital and any populated account hospital. Reads and writes are tested after reassignment.

Below are the final local benchmark results, with the same sample definitions as above. The directory, QR and stream harness was attempted once for this destination rerun and completed successfully. The earlier nine runs and the prior paired timeout are retained above. The cause of that timeout remains unknown. The scripts ran serially, with other verification work possible on the same host. All assertions passed. No unexpected benchmark errors occurred. Expected conflicts are checked separately. RSS is process peak in KiB. The scheduling harness does not measure RSS.

```text
{"doctors":5,"occupied":0,"dateStr":"2027-01-01","search":{"medianMs":7.754,"p95Ms":17.091},"availability":{"medianMs":4.653,"p95Ms":5.502},"allocation":{"medianMs":1.991,"p95Ms":4.456},"analytics":{"medianMs":8.153,"p95Ms":10.441},"queue":{"medianMs":5.916,"p95Ms":10.167},"booking":{"medianMs":9.3,"p95Ms":19.956},"race":{"medianMs":29.17,"p95Ms":35.614}}
{"doctors":30,"occupied":38,"dateStr":"2027-01-01","search":{"medianMs":17.644,"p95Ms":27.663},"availability":{"medianMs":3.779,"p95Ms":5.164},"allocation":{"medianMs":19.581,"p95Ms":28.928},"analytics":{"medianMs":18.279,"p95Ms":33.064},"queue":{"medianMs":6.121,"p95Ms":8.467},"booking":{"medianMs":8.304,"p95Ms":10.079},"race":{"medianMs":23.684,"p95Ms":29.066}}
directory110 max 119.782 n median p95 30 74.719 99.014
ranking max 40.594 n median p95 30 22.314 30.253
issue max 18.345 n median p95 30 7.904 11.735
confirm max 12.647 n median p95 30 10.517 12.63
four-way max 78.925 n median p95 30 37.848 73.336
estimate max 0.855 n median p95 30 0.392 0.649
queue105 max 7.609 n median p95 30 3.103 4.519
four streams max 1055.351 n median p95 10 1004.961 1055.351
stream interval max event loop delay ms 57.639
peak RSS KiB 136928 streams remaining 0
due jobs 245 elapsed ms 56.16 jobs/s 4362.3
catalog 100 1.588 2.455
batches 100 2.944 6.309
movements 100 2.614 3.899
analytics 100 3.730 5.005
catalog 1000 7.480 13.570
batches 1000 25.063 34.352
movements 1000 19.001 24.417
analytics 1000 26.601 32.869
FEFO 1.129 1.393
fill 1.619 2.839
order 0.357 0.585
sample 0.280 0.769
process 0.317 0.642
PDF upload transaction 0.970 2.230
verify 0.914 1.448
release 1.006 1.369
report text 0.302 0.619
plan and reminders 1.198 1.783
plans 0.622 1.057
timeline 1.851 3.455
consent 0.661 0.922
HTTP dispense pair 16.026 24.870
prescription page 1.016 1.456
pending search 0.707 1.761
report listing 0.963 1.458
HTTP text download 6.540 9.522
HTTP PDF download 6.626 9.274
transfer four steps 2.886 4.635
follow booking 3.947 5.083
reminder cancellation 0.077 0.176
timeline page filter 0.803 1.229
visits 10 0.255 0.674
visits 100 0.653 1.064
visits 1000 2.616 4.274
Peak RSS KiB 188528
```

## Limitations and review

- Clinical staff author all content. No diagnostic or prescribing automation. Emergency ordering and scheduling policy were retained.
- The sample ID is printable. No barcode hardware, live clinical processing, external document store, malware scanning, encryption at rest or independent security certification was tested. Synthetic messages and payments use the existing mocks.
- Specialists have independent views. Administrative counts use stored records. Inventory alerts are calculated on demand, without outbound alert scheduling. Active recall during transit needs manual reconciliation. A standalone discrepancy ticket queue and automated return logistics are outside this implementation.
- Clinical forms use explicit identifiers. No fuzzy matching, silent substitutes or alternate follow-up clinicians. Richer selectors, guided reconciliation and deeper usability testing remain desirable.
- Patient navigation and workflow statuses support Tamil. The session language switch covers pharmacy, lab, record sharing, follow-up and operations labels. Some metadata, event names, browser-native controls and dynamic errors remain English. Clinical content is preserved. No physical camera, audio quality, printer, touch-device, full keyboard or screen reader certification.
- Original appointment and family features are retained. New medical history and follow-up permissions exclude dependents. Historical record categories are not a comprehensive longitudinal EHR. Grants are category-based and last through the selected day. No emergency access.
- Audit and movement histories are protected at application and trigger level. Direct file access and deployment security require independent controls. Pattern and screenshot review cannot establish absence of every secret.
- No multi-process stress test, independent hospital field study, production validation, external integrations or container validation.

## Release changesets

1. Migration, specialty permissions, account provisioning and access tests.
2. Care services, router, prescription and booking integration, jobs, OpenAPI and backend tests. Keep these together because the router imports every module and tests exercise shared transactions.
3. Role workspaces, language updates, synthetic seed, browser tests and CI trigger.
4. Reproducible service benchmark, documentation and synthetic captures.

Keep code and its corresponding tests together. Review exported snapshots before any future commit.

## Browser evidence

The [next feature run](https://github.com/Moulekisan45/CareSync/actions/runs/52524583613) passed. Its [PR run](https://github.com/Moulekisan45/CareSync/actions/runs/52524593257) exceeded the five-second DevTools navigation deadline. Only Page.navigate now has a separate 30-second transport budget. Protocol navigation errors fail immediately. URL, document readiness, network and application assertions remain required.

The [corrected branch check](https://github.com/Moulekisan45/CareSync/actions/runs/52523473436) passed. A concurrent [PR check](https://github.com/Moulekisan45/CareSync/actions/runs/52523544555) recorded HTTP 401 for the appointment list during the simulated day change. The journey now asserts the booked card has loaded and unloads polling dashboards before advancing the clock. The zero unexpected errors assertion remains in force.

The [first feature run](https://github.com/Moulekisan45/CareSync/actions/runs/52522179489) detected Tamil laboratory page overflow at 320 and 390 pixels. Wider letter spacing reproduced heading overflow at 320 locally. The care section now wraps long words. Both widths pass the new stress assertion, separate from the existing six-width scans.

The four-role suite, enhanced QR journey and integrated care suite passed locally on a built frontend. The flow test uses synthetic signed sessions, a controlled clock, real QR pixel decoding and mocked speech and camera. The care suite uses form login, actual HTTP requests, dispensing confirmation, inventory search, sample registration, review and release, consent grant/revoke, confirmed follow-up booking and operational analytics. The flow test logs in the patient, searches and books, decodes the arrival QR, confirms reception and observes the waiting estimate and public display. Call-next starts consultation. The doctor submits a prescription, test and dated plan before completion. The lab collects, processes and attaches a synthetic PDF. A distinct verifier verifies and releases. The browser compares downloaded bytes, confirms the FEFO proposal, checks remaining inventory and collection history, then reads the notice and books the return. After advancing the synthetic clock one day and refreshing signed test sessions, reception checks in the returning patient and the doctor finishes the visit. Assertions verify plan completion, obsolete job retirement, both timeline entries, foreign keys and integrity in one database. The initial test selected a button for a navigation link. The corrected selector passed. A Windows profile lock also required waiting for Chrome exit and retrying cleanup. The first reminder test used a numeric binding against a text reference. Binding the stored text identifier preserved the exact count assertion. Interrupted runs were excluded.

At 320, 390, 768, 1024, 1440 and 1920 CSS pixels, the standalone directory harness covered 84 states, the flow harness 60 and the new suite 126. No automated violations or horizontal overflow were reported in the final sweeps. The local directory harness is separate from CI. The new checks include Tamil timeline and plan views. These checks do not establish WCAG conformance. The current CI browser script does not install optional axe or jsQR tools. A Windows cache lock on an earlier run required increasing cleanup retries. A preview-state bug was corrected so the confirmation remains open for pharmacist review.

| Synthetic screen | Desktop | Mobile |
|---|---|---|
|analytics|[1440](screenshots/care/analytics-1440.png)|[390](screenshots/care/analytics-390.png)|
|batches|[1440](screenshots/care/batches-1440.png)|[390](screenshots/care/batches-390.png)|
|booking|[1440](screenshots/care/booking-1440.png)|[390](screenshots/care/booking-390.png)|
|consent|[1440](screenshots/care/consent-1440.png)|[390](screenshots/care/consent-390.png)|
|dispense|[1440](screenshots/care/dispense-1440.png)|[390](screenshots/care/dispense-390.png)|
|follow|[1440](screenshots/care/follow-1440.png)|[390](screenshots/care/follow-390.png)|
|inventory|[1440](screenshots/care/inventory-1440.png)|[390](screenshots/care/inventory-390.png)|
|lab|[1440](screenshots/care/lab-1440.png)|[390](screenshots/care/lab-390.png)|
|order|[1440](screenshots/care/order-1440.png)|[390](screenshots/care/order-390.png)|
|partial|[1440](screenshots/care/partial-1440.png)|[390](screenshots/care/partial-390.png)|
|pharmacy|[1440](screenshots/care/pharmacy-1440.png)|[390](screenshots/care/pharmacy-390.png)|
|records-ta|[1440](screenshots/care/records-ta-1440.png)|[390](screenshots/care/records-ta-390.png)|
|reports|[1440](screenshots/care/reports-1440.png)|[390](screenshots/care/reports-390.png)|
|return-ta|[1440](screenshots/care/return-ta-1440.png)|[390](screenshots/care/return-ta-390.png)|
|sample|[1440](screenshots/care/sample-1440.png)|[390](screenshots/care/sample-390.png)|
|timeline|[1440](screenshots/care/timeline-1440.png)|[390](screenshots/care/timeline-390.png)|
|transfer|[1440](screenshots/care/transfer-1440.png)|[390](screenshots/care/transfer-390.png)|
|verify|[1440](screenshots/care/verify-1440.png)|[390](screenshots/care/verify-390.png)|
|amend|[1440](screenshots/care/amend-1440.png)|[390](screenshots/care/amend-390.png)|
|lab-ta|[1440](screenshots/care/lab-ta-1440.png)|[390](screenshots/care/lab-ta-390.png)|
|pharmacy-ta|[1440](screenshots/care/pharmacy-ta-1440.png)|[390](screenshots/care/pharmacy-ta-390.png)|
|pdf-entry|[1440](screenshots/care/pdf-entry-1440.png)|[390](screenshots/care/pdf-entry-390.png)|
|verify-document|[1440](screenshots/care/verify-document-1440.png)|[390](screenshots/care/verify-document-390.png)|

## File inventory

- .gitignore
- .github/workflows/ci.yml
- CHANGELOG.md
- FINAL_PROJECT_REPORT.md
- PROJECT_AUDIT.md
- PROJECT_STATUS.md
- README.md
- ROADMAP.md
- backend/db/care.sql
- backend/db/documents.sql
- backend/db/migrations.js
- backend/docs/openapi.json
- backend/middleware/auth.js
- backend/routes/admin.js
- backend/routes/auth.js
- backend/routes/care.js
- backend/routes/prescriptions.js
- backend/scripts/care-benchmark.cjs
- backend/scripts/care-demo.cjs
- backend/scripts/flow-benchmark.cjs
- backend/server.js
- backend/services/appointmentBookingService.js
- backend/services/careCore.js
- backend/services/careQueries.js
- backend/services/documents.js
- backend/services/followCare.js
- backend/services/jobHandlers.js
- backend/services/laboratory.js
- backend/services/leaveService.js
- backend/services/medicalRecords.js
- backend/services/notificationService.js
- backend/services/notificationTemplates.js
- backend/services/pharmacy.js
- backend/services/registrationService.js
- backend/tests/careAccess.test.js
- backend/tests/careRaces.test.js
- backend/tests/documents.test.js
- backend/tests/helpers/care.js
- backend/tests/helpers/pdf.js
- backend/tests/integrated.test.js
- backend/tests/release.test.js
- compose.yaml
- docs/API_DOCUMENTATION.md
- docs/ARCHITECTURE.md
- docs/CARE_INTERVIEW.md
- docs/CARE_TRACEABILITY.md
- docs/CONTAINERS.md
- docs/DATABASE_SCHEMA.md
- docs/DEMO_GUIDE.md
- docs/FOLLOW_UP_CARE.md
- docs/INTEGRATED_CARE.md
- docs/INTEGRATED_CARE_VERIFICATION.md
- docs/LABORATORY_MANAGEMENT.md
- docs/MEDICAL_RECORDS.md
- docs/PATIENT_FLOW.md
- docs/PHARMACY_MANAGEMENT.md
- docs/PORTFOLIO_DEMO.md
- docs/TESTING.md
- docs/screenshots/care/amend-1440.png
- docs/screenshots/care/amend-390.png
- docs/screenshots/care/analytics-1440.png
- docs/screenshots/care/analytics-390.png
- docs/screenshots/care/batches-1440.png
- docs/screenshots/care/batches-390.png
- docs/screenshots/care/booking-1440.png
- docs/screenshots/care/booking-390.png
- docs/screenshots/care/consent-1440.png
- docs/screenshots/care/consent-390.png
- docs/screenshots/care/dispense-1440.png
- docs/screenshots/care/dispense-390.png
- docs/screenshots/care/follow-1440.png
- docs/screenshots/care/follow-390.png
- docs/screenshots/care/inventory-1440.png
- docs/screenshots/care/inventory-390.png
- docs/screenshots/care/lab-1440.png
- docs/screenshots/care/lab-390.png
- docs/screenshots/care/lab-ta-1440.png
- docs/screenshots/care/lab-ta-390.png
- docs/screenshots/care/order-1440.png
- docs/screenshots/care/order-390.png
- docs/screenshots/care/partial-1440.png
- docs/screenshots/care/partial-390.png
- docs/screenshots/care/pdf-entry-1440.png
- docs/screenshots/care/pdf-entry-390.png
- docs/screenshots/care/pharmacy-1440.png
- docs/screenshots/care/pharmacy-390.png
- docs/screenshots/care/pharmacy-ta-1440.png
- docs/screenshots/care/pharmacy-ta-390.png
- docs/screenshots/care/records-ta-1440.png
- docs/screenshots/care/records-ta-390.png
- docs/screenshots/care/reports-1440.png
- docs/screenshots/care/reports-390.png
- docs/screenshots/care/return-ta-1440.png
- docs/screenshots/care/return-ta-390.png
- docs/screenshots/care/sample-1440.png
- docs/screenshots/care/sample-390.png
- docs/screenshots/care/timeline-1440.png
- docs/screenshots/care/timeline-390.png
- docs/screenshots/care/transfer-1440.png
- docs/screenshots/care/transfer-390.png
- docs/screenshots/care/verify-1440.png
- docs/screenshots/care/verify-390.png
- docs/screenshots/care/verify-document-1440.png
- docs/screenshots/care/verify-document-390.png
- frontend/package.json
- frontend/src/App.jsx
- frontend/src/components/Navbar.jsx
- frontend/src/context/AuthContext.jsx
- frontend/src/pages/BookAppointment.jsx
- frontend/src/pages/Care.jsx
- frontend/src/pages/DoctorClinicalForms.jsx
- frontend/src/pages/DoctorDashboard.jsx
- frontend/src/pages/Home.jsx
- frontend/src/pages/Prescriptions.jsx
- frontend/src/pages/careTamil.js
- frontend/src/utils/patientText.js
- frontend/tests/care-browser.cjs
- frontend/tests/chrome.cjs
- frontend/tests/flow-browser.cjs
- frontend/tests/phase5-browser.cjs
- frontend/tests/returnJourney.cjs
