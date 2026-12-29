# Integrated care interview notes

**Why keep a modular monolith?** Existing Express routes, synchronous SQLite transactions and persistent jobs already cover these workflows. A local demo benefits from one process and straightforward rollback. This does not establish multi-node scalability.

**How is a pharmacy identity different from reception?** The base users table keeps its original role check. The unique care_staff row gives staff an effective specialty. Authentication reloads the assignment, active flag and session version. Reception privileges are denied to these specialists. Verification is a separate laboratory flag. Changing it invalidates prior sessions.

**What stops duplicate stock deductions?** A write starts with BEGIN IMMEDIATE. A per-actor request key and fingerprint replay a receipt for the same payload. The service checks current stock and remaining quantity again, then compares the complete proposal including the previous filled count. A ledger insert updates the batch. A later failure rolls back the entire write. Application SQL is parameterized. A database administrator with raw file access remains outside this threat model.

**Why FEFO?** Earliest eligible expiry with ID as tie-break avoids choosing a newer eligible lot first. Indexed iteration stops when enough units have been proposed. It never chooses a different catalog item. See the [algorithm](PHARMACY_MANAGEMENT.md).

**How do you handle a stale laboratory form?** Recheck the old state, current sample identifier and report version. Verify that the author is different from the reviewer. Record the transition and issue a new version rather than editing a released result. Text stays available and an optional synthetic PDF is stored with the version in SQLite. A failed transaction cannot leave an orphan on disk. The digest detects corruption, without authenticating the uploader or proving safety.

**How do consents work?** An owner grants one doctor one category for that hospital through an inclusive expiry date. Separate record and download queries check active relationships or a valid grant, excluding dependent visits. Access checks and reads share a transaction. An earlier lawful download cannot be recalled.

**What happens after a crash?** The care transaction durably queues notices with unique keys. Existing job recovery returns interrupted jobs to pending. Duplicate delivery attempts use the notifications unique key. Failed jobs have a retry limit. No external transport is required.

**How is performance measured?** The synthetic harness uses five warmups, 30 timed trials and nearest-rank p95 for most operations. Service measurements exclude browser and network latency. A transaction that touches K FEFO lots writes K ledger rows. Indexed report versions are sought by item and version. Timeline response size is bounded, but sorting all matches can cost O(M log M). Grouped inventory counts can scan all lots. Check the measured data and limits in [verification](INTEGRATED_CARE_VERIFICATION.md).

**Which claims would require more evidence?** Hardware scanning, speech intelligibility, real-world wait prediction, regulated consent, reliable clinical document storage, formal accessibility and hospital-scale load testing all require separate validation.
