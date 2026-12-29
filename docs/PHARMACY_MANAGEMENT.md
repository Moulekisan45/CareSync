# Pharmacy management

Hospital administrators create local medicine entries with form, strength, inventory unit and optional generic name. They control active status, low-stock threshold and warning days. Staff specialization is stored separately from the reception role, reloaded from SQLite on every authenticated request. No stock or medication is selected from symptoms.

## Dispensing

A doctor submits explicit items with a new prescription for an individual visit in consultation or completed. Legacy free text remains unchanged and is never converted automatically. Each item references the prescription, which identifies the visit, clinician and patient. The API supports multiple distinct medicines. The clinical form offers one optional item. Check the catalog ID carefully against the named entry before saving.

The pharmacy uses appointment and line IDs without patient names or diagnosis. Open quantities are ordered minus filled. Outstanding items can be cancelled by the treating doctor without deleting prior fills. The patient can see recent collections and the hospital address. The hospital address does not identify an exact counter.

```mermaid
sequenceDiagram
 Doctor->>API: Finalize prescription and explicit items
 API->>SQLite: Save prescription, items and notice job
 Pharmacist->>API: Preview quantity
 API-->>Pharmacist: Ordered lot list and quantity
 Pharmacist->>API: Confirm proposal with unique request key
 API->>SQLite: BEGIN IMMEDIATE, validate, fill, ledger, notice and receipt
 SQLite-->>API: Commit or roll back
 API-->>Pharmacist: Remaining amount
```

```mermaid
flowchart TD
 Start --> Check{Assigned pharmacy and open line?}
 Check -->|No| Reject
 Check -->|Yes| Seek[Active medicine, available positive stock, expiry after today IST]
 Seek --> Next[Take earliest expiry then lowest batch ID]
 Next --> Enough{Enough?}
 Enough -->|No more lots| Reject
 Enough -->|Need another lot| Next
 Enough -->|Yes| Preview
 Preview --> Confirm[Recompute and compare before writing]
```

The partial batch_fefo index covers medicine, status, expiry and ID for positive stock. EXPLAIN QUERY PLAN with 1,000 and 10,000 lots showed SEARCH batches USING INDEX batch_fefo (medicine=? AND status=? AND expires>?) with no temporary sort. Hospital is validated separately via catalog ownership and active hospital primary-key lookups. The index excludes empty lots and its equality prefix plus expiry range exclude held and expired lots. ID orders ties. For B lots and S index entries visited the cursor costs O(log B + S). With this plan S is normally K proposed lots or all eligible lots on shortfall. No exact internal scan count was available. Stock and lot require table lookups on a non-covering index, so a conservative cold B-tree bound is O(log B + S log B), plus O(K) proposal space and indexed movement writes on confirmation. Reassess if filters or the query plan change. Insufficient stock may require scanning every eligible lot. Each ledger entry updates one batch via a database trigger. The quantity CHECK, guarded update of filled, unique movement relationships and transaction protect against negative stock and overfill. Preview is not a reservation. Partial fulfillment requires a specific smaller request. Adjustments require a reason. Stock alerts are calculated on read so repeated refreshes do not send duplicate notifications.

## Transfer

```mermaid
stateDiagram-v2
 [*] --> requested
 requested --> approved
 requested --> rejected
 requested --> cancelled
 approved --> cancelled
 approved --> dispatched
 dispatched --> received
```

Destination approval does not reserve stock. Source dispatch checks available stock and removes it. Receipt checks matching catalog attributes and lot expiry. Only the destination can acknowledge it. An ineligible dispatched lot remains in transit for manual reconciliation. No automated reversal, real logistics or substitution. The demo has no release-from-quarantine workflow.

See [API definitions](../backend/docs/openapi.json) and [verification](INTEGRATED_CARE_VERIFICATION.md).
