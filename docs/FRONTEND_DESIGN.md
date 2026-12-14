# CareSync frontend design and verification

CareSync demonstrates government hospital appointment booking and outpatient queue operations with synthetic fixtures. It is intended for academic and portfolio use.

## Interaction patterns

| Pattern | Implementation |
| --- | --- |
| Application and role navigation | `Navbar` uses active route links and a native modal for mobile navigation and account details. `Workspace` provides collapsible role-specific views. |
| Controls and focus | `btn-primary`, `btn-secondary`, `btn-danger`, `input-field` and `field-label` style native controls. Visible focus is shared in `index.css`. |
| Dialogs | `ConfirmDialog` uses native modal focus containment, Escape and focus return to a connected trigger. Used for navigation, account creation and department disabling. |
| Loading and feedback | `LoadingPanel` is an announced skeleton. `DashboardMessage` announces errors and uses the existing toast library for actions that succeed. |
| Metrics and status | `DashboardStats`, `StatusBadge`, native progress and meter elements pair numeric or written values with visual encodings. |
| Responsive data views | Appointment and dashboard content uses cards, semantic lists, filter grids and wrapping action groups. Filtering stays local where the API already returns the full authorized collection. |

Palette includes `#096B63`, `#143C46`, `#102A43`, `#F4F7F8`, `#FFFFFF` and `#B45309`. Use visible labels, native date/time controls, and an announced error with an actionable retry when recovery is possible. Match the surrounding interaction for inline confirmation and return focus to its trigger.

## Workflow inventory

- Public and authentication cover the landing directory, hospital and specialty selection, login, password visibility, registration and development OTP.
- The patient workspace covers appointment and family booking, upcoming and past appointments, cancellation, live queue, waitlist and rescheduling, notifications, prescriptions, referrals and receipts.
- Staff use OPD intake, walk-ins, check-in, queue controls, clinician-assigned priority and the scoped Hospital Hub settings.
- Doctors use the daily clinic, consultation state, prescriptions, referrals, delay reporting and leave.
- Administrators use analytics, leave review, hospital and department management, account filters and provisioning, schedules, breaks and holidays.
- Hospital Hub provides hospital information, queue, notification language and department guidance. It links to the authoritative admin and patient pages for management and responses.

## Defect investigation

| Reported symptom | Investigation |
| --- | --- |
| Family selection threw while reading `value` | The first audit matched an exact option label that also contained family information. Selecting the correct option passed. |
| Doctor handoff reported check-in required | The audit step depended on the previous failed family selection. The browser regression now follows one family visit through check-in, token creation, doctor completion and patient prescription history. |
| Cancellation reported a long object reference chain | The audit harness tried to serialize a DOM element by value over DevTools. The cancellation and focus checks passed using serializable predicates. |
| Walk-in timed out waiting for “Called token” | The application’s success message began “Now calling token”. Issuance, call-next and completion passed with the correct assertions. |
| Simulated network failure threw Axios error | Hospital Hub did not catch the queue request rejection. The page now reports failure, marks prior data as stale and clears the error after a successful retry. |
| Public directory exposure | Public doctor list and detail queries now omit email, phone and account ID. A backend regression checks the two responses. Profile ID, availability and scheduling fields remain available. |

## Verification commands

Run these from the repository root with the backend and frontend dependencies installed.

```powershell
npm.cmd test --prefix backend
npm.cmd test --prefix frontend
npm.cmd run build --prefix frontend
npm.cmd run test:browser --prefix frontend
```

The browser suite creates its own SQLite database and browser profile. The visual audit used Edge and axe-core, with six widths from 320 to 1920 pixels. Automated rule checks are partial. Keyboard and dialog checks supplement them. Full assistive-technology, physical-device and multi-browser verification remain separate.



## Verification history

The latest release snapshot passed 46 backend tests, three frontend unit tests, the production build and the four-role Chromium suite. Protected routes load on demand. The initial JavaScript entry fell from 373.85 to 257.87 kB, a 31.02% reduction, and measured 86.73 kB gzip. See the [testing guide](TESTING.md) for the bundled totals and verification scope.

Earlier design audits recorded these results.

- Baseline passed 39 backend tests, three frontend unit tests, the production build and the existing Edge role suite.
- Stabilization passed 40 backend tests and three frontend unit tests. The added security test checks the public doctor list and detail responses.
- The browser suite verified the family visit across patient, staff and doctor sessions, with a single token and a visible prescription. It also verified Hospital Hub recovery after a deliberately blocked queue request.
- Edge checked 31 views at six viewport widths. The screenshot set includes 93 captures at 390, 768 and 1440 pixels. Axe-core ran 62 scans and returned zero confirmed violations in the selected rule set. Some checks still require manual review.
- The isolated production-mode smoke verified weak JWT rejection, disabled mock OTP and checkout, health and SPA routes, SQLite integrity and foreign keys.
- White on teal measures 6.37:1. White on dark navigation measures 11.90:1. Primary text on the page background measures 13.60:1. Warning text on white measures 5.02:1.

The audit includes synthetic appointments, and some fixture state differs between the earlier live screenshots and the fresh final captures.
