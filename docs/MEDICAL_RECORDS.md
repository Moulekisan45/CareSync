# Patient records

The timeline is a bounded UNION ALL of appointments, prescription text, fills, laboratory requests, released reports, referrals and plans. It returns source IDs and the related appointment, hospital and timestamp. Date filters use IST. The time shown for a visit is the record creation time. Clinical content is stored as originally entered. There is no second patient registry or document mirror.

```mermaid
flowchart TD
 JWT --> Role{Current role}
 Role -->|Patient| Owner{Self and individual visit?}
 Role -->|Doctor| Scope{Current assigned hospital and active profile?}
 Role -->|Other| Deny
 Scope -->|Yes| Relation{Own attended visit or active category grant?}
 Scope -->|No| Deny
 Owner -->|Yes| Audit
 Relation -->|Yes| Audit
 Relation -->|No| Deny
 Owner -->|No| Deny
 Audit --> Page[Return bounded rows or authorized released report]
```

```mermaid
stateDiagram-v2
 [*] --> Active : patient selects doctor and category
 Active --> Expired : end of selected IST day
 Active --> Revoked : owner revokes
```

A grant includes the patient's records in the chosen category within the recipient hospital, including later records until expiry. A grant is not required for a doctor's own attended visits. Doctor access without a relationship or grant returns an empty timeline. Downloads independently recheck permission. Revocation blocks new grant-based reads, including after reconnect, but cannot recall downloaded files. Old family appointment functionality is unchanged. Booking authority does not confer dependent timeline, document or plan privileges. This release has no caregiver delegation or emergency bypass.

Page size is 25 with one lookahead row. Timestamp, category and ID give deterministic ordering. For M matching rows sorting may take O(M log M) time and O(M) SQLite temporary storage. Pagination bounds returned data, not database work. Deep offsets and concurrent inserts can affect paging. Activity events contain operator, action, reference and time. A trigger blocks SQL update and delete on care_events. Hospital admins see scoped metadata only. Access logs are not protected against a database owner. SQLite files are not encrypted by this release. No ABDM or legal consent compliance is asserted.

## Integrated care verification

The treating doctor submits appointment, current version (original is 1), reason and correction. A unique next version records the author and database timestamp. The patient and doctor see the original plus newest-first amendments. The timeline projects the latest correction. Unfilled lines are cancelled atomically. Prior fills and the movement ledger remain unchanged. No replacement quantity is inferred. Legacy family appointment prescription history remains available to the booking account, without access to dependent timelines or reports. Staff and admin prescription listings return only visit ID, date and hospital. Consultation records are projections of source data, not a separate editable summary.
