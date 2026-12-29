# Laboratory management

An order is a set of lab_items sharing a server-generated group UUID. Each item references a visit and a local active test. The current state is derived per item. Equal states form a single group status. Different states are shown as mixed progress. Queries filter by authorized hospital, appointment number, department, category, date and state.

```mermaid
sequenceDiagram
 Doctor->>API: Request catalog tests against an attended visit
 API->>SQLite: Write grouped items and audit events
 Technician->>API: Record collection
 API-->>Technician: Random sample UUID
 Technician->>API: Match sample to item and record progress
 Technician->>API: Submit structured text
```

```mermaid
stateDiagram-v2
 requested --> scheduled
 requested --> collected
 scheduled --> collected
 requested --> cancelled
 scheduled --> cancelled
 collected --> rejected
 processing --> rejected
 rejected --> cancelled
 rejected --> collected
 collected --> processing
 processing --> submitted
 submitted --> processing
 submitted --> verified
 verified --> processing
 verified --> released
 released --> submitted
```

```mermaid
sequenceDiagram
 Technician->>API: Submit version
 Reviewer->>API: Review current version
 alt Correction required
  Reviewer->>API: Return with reason
  Technician->>API: Submit new version
 else Accepted
  Reviewer->>API: Verify
  Reviewer->>API: Release
  API->>SQLite: Publish metadata and queue private notice
  Patient->>API: Request latest released text
 end
```

Only a hospital laboratory account with explicit verification authority other than the author may approve, return or release. The API checks the current version and prior state. A new sample is required after rejection. The printable sample code carries no patient identity. The service stores clinician-provided reference text without interpreting it. No clinical test procedure is provided.

Reports always support authorized plain text. The lab can attach a small synthetic static PDF with a submitted version. A strict ASCII basename ending in .pdf, application/pdf MIME, canonical base64, PDF 1.x header, page, catalog, trailer, cross-reference offset and EOF are checked. Known active features, filters, encrypted files, escaped names and incremental updates are rejected. This deliberately excludes many normal PDFs. Signature and structural checks are neither a full parser nor a malware scanner.

CARESYNC_PDF_BYTES can lower the 61,440 byte cap. JSON request limits also apply. Bytes, server UUID and SHA-256 live in report_files in the same protected SQLite transaction as the immutable version. The order connects it to the test, hospital and individual appointment. No public path or client filename is stored. Failed writes roll back together. Missing or damaged content fails closed. The current unrelated-to-author verifier must have the hospital assignment and verification flag. Review and patient downloads require fresh authorization and record successful access events. PDF responses are attachments with no-store, nosniff and sandbox headers. Prior releases remain available until the next verified release supersedes them.

Result text is limited to 8,000 characters. Each correction requires a reason and appends a new version. Earlier releases remain in storage. Previously released results remain authoritative until superseded. The latest released version is available to authorized users. A production retention or malware-scanning service has not been implemented.
