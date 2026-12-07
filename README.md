# Bulamu Medical Facility OS

Bulamu is an offline-first management system for Ugandan medical facilities. It supports clinics, Health Centre II/III/IV facilities, hospitals, laboratories, imaging centres, pharmacies, mobile units, and community outreach teams.

## Demo Accounts (local development only)

`npm run seed` creates a demo facility with one account for each role (facility admin, doctor, nurse,
pharmacist, front desk) and prints their sign-in details when it finishes. It only runs against a database on
your own machine and refuses to touch a hosted one, so demo accounts never reach the live system.

Live facilities register themselves at bulamu.site and are approved by a Bulamu administrator; production
administrator accounts are provisioned separately and are never documented here. Bulamu is a product of Cruze
Intelligent Systems (U) Ltd.

## Local Development

```bash
npm install
npm run setup:local
npm run dev
```

Services:

- Frontend PWA: `http://localhost:3000`
- Backend API: `http://localhost:4000`
- Health check: `http://localhost:4000/health`

`setup:local` requires a reachable PostgreSQL database through `DATABASE_URL`. On Windows PowerShell, use `npm.cmd` if script execution policy blocks `npm.ps1`.

## Sign-In Requirements

Sign-in requires three things:

- Backend API running on `http://localhost:4000` or the URL configured in `NEXT_PUBLIC_API_URL`
- PostgreSQL available through `DATABASE_URL`
- Seeded access accounts created with `npm run setup:local`

If `/auth/login` fails, check the backend console first. Missing `DATABASE_URL`, unapplied migrations, or unseeded users will prevent authentication.

## Testing

```bash
npm test --workspace=apps/backend    # Vitest against a real, ephemeral Postgres (embedded-postgres - no Docker or system install needed)
npm test --workspace=apps/frontend   # Vitest + Testing Library for logic-bearing pure functions
```

CI (`.github/workflows/ci.yml`) runs type-checking, both test suites, and both production builds on every push.

### Clinical report and update acceptance checks

Before merging to `ras` (which deploys production), require a passing full CI run for the exact commit and inspect a generated sample PDF as well as the desktop and mobile form. Test the client's reported case, not only whether the page renders.

- CBC parameters marked `*` are research results: retain the measured value and unit, with blank flag and reference columns. Never print interface placeholders such as “Not assessed”, “Not recorded” or “No reference” in those columns. A clinical result without a saved interval also keeps those columns blank; it must not be labelled Normal.
- Keep editing guidance outside the clinical result table and printed document. Preserve saved results, custom ranges, draft recovery and verification/amendment permissions. Filling empty template ranges is an explicit staff action followed by clinical review; never backfill verified records silently.
- Exercise reference editing, decimals, save/reopen, correction and amendment, both individual and combined PDFs, research-only results, custom/missing ranges and age/sex variants. Keep regression tests for the supplied examples.
- Facility lab unit defaults apply to new entries only. Keep Total T3 (TT3) distinct from Free T3; never convert measurements or copy a reference interval across units. Require explicit analyser interval selection or entry, and keep saved units and intervals unchanged in tables and PDFs.
- Check printing with a blocked popup, unavailable PDF viewer and failed print dialog. Provide a named PDF download and useful recovery guidance without clearing local work.
- Every deployed build must publish its matching version marker. Signed-in staff see brief, non-blocking update notices; refresh guidance remains in Notifications. Checks run on load, reconnect, return to the app and periodically while visible. Users save work before refreshing; if needed they close and reopen Bulamu while online, retaining site data and unsynced drafts.
- After deployment, confirm the frontend marker, backend release, database connection and relevant live assets. Report any remaining limitation separately from successful checks.
- Before publishing frontend files, the deployment checks that its commit is still the current `ras` commit. Re-running an older workflow must never replace a newer release.
- Keep the Prisma CLI and client on the same version. Security overrides for `@prisma/config` pin patched `effect` and `deepmerge-ts` dependencies while retaining Prisma 6; validate generation, builds, database tests and migrations before changing or removing them.
- Shared chart filters must fit their actual panel width. Check dates, long activity/category values, pinned-only and reset controls at phone, iPad portrait/landscape and desktop widths, with larger text. Use container-sized columns, explicit minimum widths and label spacing; viewport breakpoints alone do not account for sidebars or nested cards.
- A working internet indicator does not establish that Bulamu is reachable. Sign-in must distinguish server errors, rate limits and transport failures, offer a bounded service/database connection check and preserve local work. Only an interrupted sign-in gets one transport retry; never automatically retry clinical writes. Use cancellable request deadlines that work without `AbortSignal.timeout`.
- Sign-in fields stay disabled until hydration can preserve input. Browser storage failures must explain that session storage failed, rather than reporting a network outage; theme and sidebar preferences must not crash sign-in when storage is blocked. Keep drafts and pending work intact.
- Verify saved-page recovery on network stalls and HTTP server errors, validate script/page-data content types before caching, limit update downloads and retain the preceding release for open tabs. Include nursing, imaging, results and notes in the offline shell. Deployment reports must distinguish completed jobs from optional steps that were skipped or unsupported, including SSH cron installation; success alone does not prove an hPanel cron ran.

## Core Capabilities

- Facility authorization from the admin Facility Management console
- Facility type selection during public access request and internal authorization
- Role-based access for SUPER_ADMIN, ADMIN, DOCTOR, PHARMACIST, NURSE, and STAFF (patients are records, not accounts - no patient login)
- Patient registry with demographics, geography, consent capture, appointment booking, consultations, prescriptions, lab tests, invoices, and inventory
- Reproductive-health tracking (cycle history, family planning, pregnancy status) for female patients, feeding directly into HMIS reporting
- Inter-facility referrals (`/referrals`) and a facility hierarchy (district/sub-county/parish)
- Community health worker household-visit capture (`/chw-visit`) for Community Outreach / Mobile Unit facilities, fully offline
- Installable PWA with service worker, app-shell caching (every page and its scripts, so pages never opened before still work offline), IndexedDB local records, offline mutation queue, and sync status badge; a step-by-step install guide for Android, iPhone/iPad and computers is on the Help page and public at `/install`
- Private personal notes and dated reminders for facility staff and Patient Portal users, with due reminders surfaced in their navigation and removed under the documented retention policy
- Sign-in lasts a 12-hour shift, or 30 days with "Keep me signed in"; changing or resetting a password ends every session on every device, and an ended session goes straight back to sign-in (never while offline, so field work isn't interrupted)
- Timestamp-based deterministic sync conflict resolution with tombstone deletes and a Sync Activity panel (audit log + conflict log)
- Offline uploads use dependency-ordered batches of at most 25 operations or 256 KiB, scoped to the signed-in facility. Reconnect and return-to-app events retry promptly; pending uploads retry without repeatedly downloading the facility. Unacknowledged operations remain queued, with actionable sign-in, storage, dependency and server guidance. Never clear site data to resolve pending work: confirm upload completion first. Acknowledgement and cached-record updates commit together, and downloads cannot overwrite queued local edits.
- Personal chart pins and filters are available for nursing patients and medication charts, patient clinical history, admission continuation notes, analytics, finance and reports. Pins persist on the current device per staff member and facility; they are display preferences, not clinical priorities. Clinical lists support category, activity and inclusive East Africa date filtering, with recent/oldest/activity sorting. Dashboard graphs retain their existing reporting-period controls and totals. System Health email and document actions remain directly accessible outside chart filters.
- HMIS 105 outpatient reporting across 7 sections (attendance by age/gender cohort, epidemic surveillance, essential medicines, family planning, maternal health, other services, referrals)
- FHIR R4 export (Patient, Encounter, Observation resources) and a configurable DHIS2 `dataValueSets` push for interoperability work
- Password reset flow and an audit log for patient/reproductive-health/user/invoice writes
- Self-service facility registration (`/auth/register`) with a private admin approval queue - the internal admin role is never selectable in any form and has no public entry point
- 2-week free trial per approved facility, then a monthly subscription billed through Pesapal (`/billing`); a lapsed subscription blocks new writes but never blocks reading existing records. Paying early adds the 30 days after what is left, admins are reminded 3 days before and on the day, the operator is emailed when a trial or paid month ends unpaid, and the app refuses new saves with a clear message (rather than queueing them on the device) until the facility renews
- Two kinds of billing, kept apart:
  - **Subscriptions (Bulamu's own billing):** facilities pay Cruze through Pesapal. A payment is only applied after Pesapal confirms the exact amount and currency; it is applied once however often Pesapal notifies; the admin's return from Pesapal is confirmed on the spot; reversals are recorded and the operator is told. Each receipt states the period it paid for and the Pesapal reference.
  - **Patient invoices (the facility's own bills):** a fee entered with a consultation (offline too) becomes the facility's invoice to the patient. The facility collects the money - Bulamu only keeps the record, and the invoice says so. Admins and doctors mark invoices paid (once) or add a fee later; admins cancel an unpaid one.
- Every generated document (invoice, prescription, referral letter, discharge summary, financial report, subscription and free-trial receipts) carries the Bulamu letterhead and, on every page, a footer with a QR code to bulamu.site, who produced the copy (name and role), when (Kampala time) and the page number. Facility documents show the facility's own logo (uploaded under Facility) and are signed with the responsible clinician's name and role; receipts are issued by Cruze to the facility. The operator's Demos page can email one of every document, stamped SAMPLE, to the operator inbox.
- Branded legal pages: [Terms of Service](/legal/terms), [Privacy Policy](/legal/privacy), [Refund Policy](/legal/refund-policy)

## Research PDF Alignment

The implementation is kept in sync with `Uganda Rural Health System Research.pdf` around these extracted anchors:

- National aggregation and surveillance: DHIS2
- Facility-level EMR interoperability: OpenMRS, Bahmni, UgandaEMR
- Frontline and community health data capture
- Facility hierarchy and service distribution
- HMIS reporting burden
- Offline-first and local-first architecture
- Deterministic conflict resolution and sync queues
- Edge facility deployment for deep-rural facilities
- Structured training, governance, security, privacy, and clinician feedback loops

## Documentation

- Two-week evaluation playbook: [EVALUATION_PLAYBOOK.md](./EVALUATION_PLAYBOOK.md)
- Research alignment: [RESEARCH_ALIGNMENT.md](./RESEARCH_ALIGNMENT.md)
- Deployment guide: [DEPLOYMENT.md](./DEPLOYMENT.md)
