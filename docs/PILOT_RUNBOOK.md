# CalMed assisted-pilot runbook

Start with one reachable polyclinic and synthetic data. A functioning demo, an operational export and passing code tests are not proof of production security, clinical validity, bank reconciliation or recovered backups. Record the evidence for each pilot before using real patient data.

## Deployment and configuration

1. Take a full database and report-storage backup before upgrading an existing installation. Never run the demo seed against a clinic database: it deliberately resets data and now requires `RESET_DEMO_DATABASE=true`; production seeding is rejected. Seeding also refuses the shared `healthcare_saas` database; only explicitly disposable database names ending in `_demo` or `_test` are accepted.
2. Install dependencies, run `npm run db:generate`, then `npx prisma migrate deploy` against the intended database. Review the three new migrations first. Do not point test-fixture scripts at a clinic database.
3. Set a private, random `AUTH_SECRET` of at least 32 characters. The known development secret is rejected in production, as are the seeded demo passwords. Use HTTPS, private staff accounts, separate clinic accounts and an appropriate private PostgreSQL/report-storage deployment.
4. Run `npm run build` and `npm start`. Login helpers are development-only. Next.js 16 uses `src/proxy.ts`; API handlers enforce role and clinic access independently.
5. Set `SALES_ADMIN_EMAIL` to the account authorized to review website pilot enquiries. Only that matching administrator sees enquiries in the overview. Requests are saved; no automatic email is sent. Agree who reviews them and how contact details are retained/deleted.
6. `PRIVATE_REPORT_HOSTS` is a comma-separated list of exact approved HTTPS report-storage hostnames. Without it, private patient downloads fail closed. Set the storage bucket itself to private; this application cannot revoke an already-public storage URL. Report files must be backed up separately from database rows.
7. Clinical AI is off by default. Only enable `ENABLE_CLINICAL_AI=true` after reviewing provider/data-sharing and clinical policies. Set `GEMINI_API_KEY`, a currently supported `GEMINI_MODEL` and `AI_REQUESTS_PER_CLINIC_MONTH` (default 500). Each external request requires explicit clinician confirmation. Without a provider only a draft note template is available; no exhaustive interaction check, diagnosis or treatment validation is claimed. Delete expired `RequestLimit` rows under your retention routine.

## Private administrator account

To use a production build, configure a private administrator instead of the rejected demo password. In PowerShell, supply an existing clinic ID (the disposable seed uses `clinic-001`):

```powershell
$env:CLINIC_ID = 'clinic-001'
$env:ADMIN_EMAIL = 'your-private-admin@example.com'
$env:ADMIN_PASSWORD = Read-Host 'Private admin password (12+ characters)' -MaskInput
npm run admin:bootstrap
Remove-Item Env:ADMIN_PASSWORD
```

The CLI refuses to reuse an email from a different clinic or non-administrator role, never prints the password, and records the operation. When replacing a password on an existing administrator, rotate `AUTH_SECRET` and restart to invalidate earlier sessions. Create individual doctor accounts from the administrator’s Doctors page. The disposable seed credentials are for development only.

## One complete rehearsal

- Administrator: save clinic details, consultation fee and default split. Refresh to verify persistence. Add doctor accounts with private passwords; configure fees and splits. Existing doctor-specific splits do not change when the default changes.
- Pharmacist: receive a medicine/batch with correct prices, whole-number stock and a future expiry. Confirm persistence after refresh. Quarantine a test batch and verify that it disappears from dispensable stock. Quarantine is not physical disposal or accounting write-off.
- Reception: register a synthetic patient with an actual supplied date of birth, select a doctor and check in. Verify the consultation invoice uses that doctor’s configured fee or the clinic default.
- Doctor: create and review a prescription. Complete dose/frequency/duration, then finalize/send to pharmacy. Finalized prescriptions cannot be silently edited; corrections require a new prescription. No text-only substitution note changes the medicine actually dispensed.
- Pharmacist: dispense. Check first-expiry valid stock, item fulfillment, stock movements and a medicine invoice. Insufficient/expired/recalled stock must fail without partial stock changes. Verify tax classification separately; the application does not infer drug taxes or add a blanket medical GST percentage.
- Reception: verify the external cash/card/UPI receipt before recording it. The app does not initiate bank or UPI payments. Record an outstanding balance once; retrying the same request ID must not duplicate it. No checkout discount/tax recalculation is performed. Invoice adjustments/refunds and tax rules require a separate reviewed process.
- Administrator: calculate a nonoverlapping payout period. Compare consultation-only, fully paid revenue, proportional discounts and the configured split against the receipts. Tax is excluded. Approve, then record an external payout reference only after payment was made. This ledger is not an automated bank transfer.
- Reception/patient: verify identity using the clinic’s procedure, issue a 15-minute one-use access code, open records, then sign out. Reusing the code must fail. Issuing another code revokes earlier grants/sessions. Anyone holding a code is a bearer; give it only to the verified patient, never put it in public messages or shared screenshots.
- Export/recovery: download the admin operational JSON export and check counts and record links. It excludes passwords, session tokens and report-file bytes. It is not a full disaster-recovery archive.

## Full database backup and restore test

For the existing `jarvis-postgres` container and its `healthcare_saas` database, a backup-and-restore drill can run without installing host client tools:

```powershell
./scripts/docker-backup.ps1 -Verify
```

It writes only into this project's ignored `backups/` folder, restores to a new temporary database and compares patient/medicine/invoice/user counts before removing that temporary database. Run during a quiet period; live writes can cause count mismatches. It never restores over the source database.

For other deployments, install PostgreSQL client tools matching the database major version and make `pg_dump`, `createdb`, `pg_restore`, `psql` and `dropdb` available on PATH, or set `PG_BIN` to their directory. Use the environment file matching the deployed app:

```powershell
node --env-file=.env.local scripts/database-backup.mjs backups/clinic-2026-11-14.dump --verify
```

The script creates a custom-format archive and SHA-256 manifest, refuses to overwrite an existing archive, restores into a new randomly named database, checks critical tables, then drops only that temporary database. The database account needs permission to create/drop the temporary database for verification. It never restores over the source database. If verification fails, keep the archive and inspect the error; do not mark recovery as passed. A backup without `--verify` is not a proven restore.

Store encrypted copies outside the application host, restrict access, set retention and rehearse an entire clinic recovery including private report files, credentials and deployment configuration. Agree actual recovery time/data-loss objectives and support hours before a live pilot; no uptime or recovery guarantee is implied by the code. Scheduling and off-site storage must be configured by the operator; no scheduled backup was silently created.

## Downtime

When the connection fails, stop attempting digital dispensing or collections. Use the clinic’s approved downtime register and clinical escalation procedure. After recovery, refresh and reconcile patient, prescription, batch and payment references before entering outstanding work. The UI warns when the browser reports offline; this is not an offline synchronization feature or a detector of every server outage.

## Advanced IPD limits

IPD remains an advanced module requiring separate clinical and financial acceptance testing. Viewing a bill is read-only. Room rent is explicitly accrued; manual/source charges are recorded separately, and payments use the main billing desk. Automatic guessed charges or marking OPD invoices paid merely to transfer them into IPD were removed. Review migrated/legacy IPD balances before continuing. MAR rejects expired/unavailable stock and repeat administration; its stock-unit/dose conversion still requires clinic-specific verification. TPA screens record status; no live insurer integration is claimed.

## Commercial acceptance

Suggested pilot criteria, not industry benchmarks: three of five pilots convert to paid, four remain weekly active after 60 days, reception/doctor/pharmacy can complete the visit without founder intervention, receipts and stock reconcile, and support time fits the price. Record baseline task times, failures, support minutes, first-year setup cost and exit/export experience. Obtain permission before using any real clinic reference; the earlier simulated buyer quotes are not testimonials. Do not rerun or edit that panel simply to manufacture a higher buy rate.

Proposed pricing: Starter INR 1,999/month or 19,990/year plus 4,999 setup; Core INR 3,999/month or 39,990/year plus 9,999 setup. Core pilot 3,999 for 30 days with no setup during evaluation; setup is due on continuation and the pilot can be credited against the annual subscription if continued within 30 days. Define support/storage limits and complex migration costs in writing. Customer-hosted perpetual licensing, optional maintenance and hosting responsibilities require a reviewed license/deployment agreement before sale. No subscription gateway, automatic charges or source-code transfer is implied.

## Checks

```powershell
npm test
npx tsc --noEmit
npm run build
node scripts/review-integration.mjs
```

Keep the existing clinic database on standby. For routine verification, run `npm test` and `npm run test:integration` after building the app. The integration runner creates a fresh, randomly named Prisma development database, applies the existing migrations to it, loads synthetic fixtures, and removes that test database on exit. It refuses to run when any test port is already occupied. The test database uses available local ports and the test app listens on loopback port 3141. The runner needs Prisma’s development subcommand, network access for its first installation, and Node SQLite support. Set `RUN_BROWSER_SMOKE=true` to include headless Chrome checks and screenshots. The existing clinic database and its records are preserved.

Video rooms use a fresh random identifier for each consultation-page load and require an active doctor from the patient’s clinic. Refreshing creates a new room: share the new patient link and verify participants before discussing care. The shared video link goes to the video provider, not the protected doctor console. No authentication secret is included.

Docker ownership: the duplicate CalMed container, volume and network were removed at the owner’s request. The project reuses `jarvis-postgres` and the existing `healthcare_saas` database. Do not remove Jarvis, its `postgres_data` volume or its images. `docker-compose.yml` intentionally defines no additional services. Backup helpers default to Jarvis and use only newly named temporary databases during restore checks.
