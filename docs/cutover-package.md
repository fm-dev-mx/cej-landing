# CEJ cutover package (T1425) — for owner review, NOT executed

Companion to [`cutover-review.md`](cutover-review.md) (gate list) and [`first-increment.md`](first-increment.md) (contract).
This document prepares the cutover. It was written before any Production change; section 0 records what Production looks like now. Nothing here authorizes an operation: each Production operation needs its own specific owner authorization.

Scope: the package was written before the Production catalog was read. It lists the steps, gates and recovery cases, not literal commands. Since every migration is already applied (section 0: 11 at that read, 12 now), the adapted files once planned under `supabase/cutover/<date>-<target>/` are no longer needed; the commands that remain (backup, import, restore) are written against the chosen backup tooling before the owner approves each step.

Status of the package: the schema part (A) is overtaken by events, see section 0. Parts B, C and D still apply to the historical import and to recovery.

## 0. Observed Production state (2026-12-09)

Read with the owner's approval through the Supabase connector, catalog only (migration list and table summary of project `cej-landing-db`); no rows or personal data were read. Row counts are the connector's summary and may be estimates.

- **Schema:** all 11 migrations of `main` are recorded as applied, from `202611140001_recovered_core` to `202611240002_tolerant_import`. Section A (adaptation) no longer gates anything; it stays as the record of what was checked.
- **Migration 12:** `202612120001_accent_insensitive_search` was applied on 2026-12-12, after this read. Paco (the owner) confirmed it in the Production migration list on 2026-12-14, so all 12 migrations of `main` are applied.
- **Re-read 2026-12-15** (catalog only, same connector): 12 migrations, 36 `public` tables with RLS, Postgres 17.6, 1 company, 2 memberships, 2 leads, 0 orders, customers, payments and import rows.
- **Extra tables from the earlier develop schema** exist and are not created by `main`: `vendors`, `assets`, `employees`, `payment_methods`, `expense_categories`, `service_status_legacy_map`. They are kept; nothing in `main` writes them.
- **RLS** is enabled on all 36 `public` tables.
- **Data:** 1 company, 2 memberships, 2 profiles. Orders, customers, quotes, payments, import rows and leads show 0 rows, so the historical workbook has not been promoted to Production orders yet.
- **Application:** PRs 41 to 49 are merged and deployed; the keepalive schedule keeps the project from pausing (PRs 48 and 49).

What remains of the cutover is therefore the historical import and its reconciliation (section B), with a backup before it (checklist item 4) and the recovery cases of section D.

## A. Additive migration plan

### A.1 What exists in `main` (11 migrations, not 6)

The verification log in `first-increment.md` replayed the first six; `main` now carries eleven. All of them were replayed only against an empty synthetic database.

| #   | File                                         | Kind                                                                                           | Safe on an existing target as-is?                                                                                                                                                                                                                                  |
| --- | -------------------------------------------- | ---------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| 1   | `202611140001_recovered_core.sql`            | Baseline: 8 enums, 17 tables, 3 functions, 2 triggers (recovered from develop)                 | **No.** Plain `CREATE TYPE` / `CREATE TABLE` fail if the object exists. Must become a diff against the observed schema.                                                                                                                                            |
| 2   | `202611140002_company_workflows.sql`         | Multi-company model, RLS, quotes/revisions, orders columns, `cej_command`                      | **No.** Alters `orders` (`user_id` DROP NOT NULL, `DROP CONSTRAINT valid_scheduling_slots`, new unique constraints and FKs that fail on existing duplicate/orphan rows), enables RLS on `profiles`/`service_slots`, creates the `slot_read` policy `using (true)`. |
| 3   | `202611140003_import_and_reporting.sql`      | Unique `orders(company_id, external_ref)`, `cej_promote_import`, `cej_summary`, destinations   | **No.** Unique index fails if existing imports repeat a reference per company.                                                                                                                                                                                     |
| 4   | `202611140004_audit_and_guards.sql`          | Membership history, profile-on-signup trigger on `auth.users`, composite FKs                   | **No.** Adds a trigger on `auth.users` and FKs that validate existing rows. Check for an existing signup trigger first.                                                                                                                                            |
| 5   | `202611140005_read_models.sql`               | `cej_search_orders`, `followup_queue` view                                                     | Yes once 1–4 are adapted (functions/views only).                                                                                                                                                                                                                   |
| 6   | `202611140006_public_requests.sql`           | `company_websites`, `cej_capture_web_request`, unique lead event per company                   | Mostly. The unique index on `leads(company_id, fb_event_id)` needs a duplicate check.                                                                                                                                                                              |
| 7   | `202611160001_import_vat_and_name_match.sql` | `unaccent`, `cej_name_key`, new `cej_promote_import`                                           | Yes (`create or replace`, extension in `extensions` schema; confirm the extension is allowed).                                                                                                                                                                     |
| 8   | `202611190001_order_search_privacy.sql`      | `create or replace cej_search_orders`                                                          | Yes.                                                                                                                                                                                                                                                               |
| 9   | `202611190002_order_search_any_folio.sql`    | `create or replace cej_search_orders`                                                          | Yes.                                                                                                                                                                                                                                                               |
| 10  | `202611240001_order_history_windows.sql`     | New column on `order_status_history`, two triggers                                             | Yes once 1–2 are adapted.                                                                                                                                                                                                                                          |
| 11  | `202611240002_tolerant_import.sql`           | `orders.pending_issues`, drops `order_import_log_pkey`, new unique index, new promote function | **Review.** Dropping the primary key of `order_import_log` is not additive. Replace with: add the unique index first, verify, then decide on the key change as a separate owner-approved step.                                                                     |

Only items 5, 7, 8, 9 are directly re-runnable. Items 1–4, 6, 10, 11 need an adaptation that depends on the real schema.

Historical analysis: this table predates section 0. Production already records all 11 migrations as applied, so the "No" answers above no longer gate anything.

### A.2 Adaptation rules (apply once the real schema is known)

1. One adapted migration per source file, same order, so history stays comparable. Never edit the originals in `main`; add `supabase/cutover/<date>-<target>/NN_*.sql` (to be created) after the inventory.
2. Types: replace `CREATE TYPE` with a guarded `DO` block; for an enum that exists with fewer/more values, add values only (`ALTER TYPE ... ADD VALUE IF NOT EXISTS`); never rename or drop.
3. Tables that already exist (probable: `profiles`, `leads`, `customers`, `orders`, `order_payments`, `order_import_log`, `price_config`, `service_slots`, `expenses`, `payroll`, `legacy_*`, `products`): `ALTER TABLE ... ADD COLUMN IF NOT EXISTS` only, with nullable columns or safe defaults. Canonical customer/order/payment/import masters are kept.
4. New constraints and unique indexes: create `NOT VALID` / build concurrently, run a duplicate/orphan query first and record the count, validate in a separate step. Rows that violate stay quarantined, never auto-fixed.
5. Ownership: rows with no company stay with `company_id` null and unassigned. Ownership is never inferred from an auth user (decision in point 2 of «Evidence required» in `cutover-review.md`).
6. RLS: enabling RLS on a table that has live readers is a behavior change. Before enabling, list current policies and every reader (public site, scripts); order the change so the public lead path keeps working (`cej_capture_web_request`).
7. `auth.users` trigger (item 4): check for an existing trigger on `auth.users` and for the `profiles` role column semantics before creating it. Metadata-based roles must not be reintroduced.
8. Item 11: do not drop `order_import_log_pkey` on the target in the first pass.
9. Every adapted step has a rollback note ("reversible by drop of new objects" vs "irreversible; needs restore") — see section D.

### A.3 Actual-target differences — see section 0

Historical (written before access existed): the catalog was read on 2026-12-09 and section 0 records the result. The per-object table "source object → exists / differs / missing" was not produced, because every migration is already applied; only the six extra tables listed in section 0 differ from `main`.

Original plan: Cannot be produced without read-only access to the Production database (section F, blocker B1). When access exists, the inventory must be catalog-only and must not read personal data. Queries to run (read-only, results go outside the repo):

- Schema: `information_schema.columns`, `pg_constraint`, `pg_indexes`, `pg_type`/`pg_enum` for `public`, and `pg_proc` names/signatures in `public`.
- Security: `pg_policies`, `pg_class.relrowsecurity` per table, triggers on `public.*` and `auth.users`, grants to `anon`/`authenticated`.
- Counts only: `count(*)` per table; `count(*)` of duplicate `(company/external_ref)`, orphan FKs and null owners; no row content, names, phones or amounts.
- Migration history table and deployed `main` revision.

Deliverable: a table "source object → exists / differs / missing → adapted step" appended to this file (without data).

## B. Source/staging reconciliation (import)

Board state (T1421, read 2026-12-08): the workbook `Registro CEJ Captura (1).xlsx` was read in a local rehearsal (1,379 promoted, VAT included (8% historic rate of the workbook, not the 16% freight rate) reconciles to the cent, idempotent, rollback equal to the base). 217 rows remain in review pending a corrected workbook; the owner paused T1421 on 2026-11-18 because the tolerant import (T1545, done) accepts missing or erroneous data. The workbook is not in the repo, and no control totals may be inferred from another workbook. Prepared now:

1. Record file SHA-256, source version, sheets (including hidden sheets/rows and formulas) and per-sheet mapping.
2. Counts to reconcile, per batch: source rows → staged → rejected → promoted → pending-issue; duplicates by stable content hash; original volumes and original totals (sum in source vs sum in `orders`, with unknown totals left unknown — no balancing entries).
3. Check existing imported references (`external_ref`) before promoting; conflicts leave the existing order untouched and the row staged.
4. Idempotency proof: import the same source twice and in a different row order; counts and totals must be identical; an old source must not overwrite a newer operator capture.
5. Historic sales are not repriced with today's tariffs.
6. Evidence stays outside public artifacts; only aggregate counts may be written back to the repo.

## C. Owner-review go / no-go checklist

Each item is "GO" only with evidence attached by the person named. Any "NO-GO" blocks the Production step it gates.

| #   | Criterion                                                                                                                                                                                                                                                                                                    | Evidence                                      | Who                      | State today                                                                                                                                                            |
| --- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | --------------------------------------------- | ------------------------ | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 1   | Read-only inventory of the real target completed; A.3 table filled                                                                                                                                                                                                                                           | Inventory report (no personal data)           | Agent + owner access     | Done 2026-12-09 (section 0)                                                                                                                                            |
| 2   | Adapted additive migrations reviewed (A.2 rules), duplicates/orphans counts recorded                                                                                                                                                                                                                         | Reviewed diff + counts                        | Agent, reviewed by owner | Overtaken: all applied as-is (section 0)                                                                                                                               |
| 3   | Rehearsal of the exact adapted steps on a separately authorized test target, with a restore rehearsal                                                                                                                                                                                                        | Captured diff, migration history, restore log | Agent + owner (target)   | GO for the import rehearsal only (owner, 2026-12-14, B6): local, not hosted; restoring a backup is still gated by item 4                                               |
| 4   | Backup of the approved target taken and restoration verified; storage and retention chosen by the owner (no `.backups` access by agents)                                                                                                                                                                     | Owner confirmation                            | Owner                    | NO-GO until Paco (the owner) takes the backup and confirms it; commands in [`importacion-historica.md`](importacion-historica.md), step 1                              |
| 5   | Correct workbook inspected; reconciliation (section B) matches                                                                                                                                                                                                                                               | Aggregate counts and totals                   | Agent + owner            | GO (rehearsal only), 217 rows known pending (B2); the Production reconciliation is still to be done, after the import                                                  |
| 6   | Company profile, terms, validity, tariffs version and Samalayuca tax treatment reviewed; public hostname owner confirmed and bound only after checking existing requests                                                                                                                                     | Owner capture in Production                   | Owner                    | Data confirmed (T1422); capture pending at cutover (B3)                                                                                                                |
| 7   | Memberships provisioned through the controlled server workflow; first owner bootstrapped by the approved admin procedure; second tenant, unknown user, viewer, operator, last-owner and browser/RPC denial checked                                                                                           | Test log                                      | Agent + owner            | Partial: 1 company and 2 memberships exist; denial checks not recorded                                                                                                 |
| 8   | Operator timing: search 15 s, known capture 90 s, reschedule 30 s at 360 px and desktop with keyboard                                                                                                                                                                                                        | Measured times by an operator                 | Operator (T1424)         | Accepted for the import only (2026-12-14, B4); repeat before operators use the panel                                                                                   |
| 9   | `pnpm lint`, `pnpm typecheck`, `pnpm test`, `pnpm test:integration` green on the exact revision; baseline lint failures resolved or their handling agreed                                                                                                                                                    | CI + local log                                | Agent                    | Re-run at release time; main was lint-green at 45126b2 (#34)                                                                                                           |
| 10  | Independent review of the head, especially service-role boundaries, source ownership, immutable revision authorization and marketing exclusion                                                                                                                                                               | Review record                                 | Reviewer                 | Pending                                                                                                                                                                |
| 11  | Marketing stays **disabled** through application cutover; Meta destination, eligible data and authorized test receipt are verified separately and are not a prerequisite for the disabled channel                                                                                                            | Config evidence                               | Owner                    | Disabled by default                                                                                                                                                    |
| 12  | Exact revision and migration/import manifest recorded, including the previously approved application revision (commit SHA and deployment ID) that recovery R1 redeploys, written down before the cutover starts; the three approvals (schema, import, application publication) granted separately in writing | Owner's three separate authorizations         | Owner                    | NO-GO until Paco (the owner) grants the three approvals; manifest in section G, evidence and wording in [`importacion-historica.md`](importacion-historica.md), step 3 |

Not a go/no-go item: Meta test event while the channel is disabled.

## D. Recovery steps

Decide by one question first: **did any new operational write occur after the application cutover?** Check `orders`, `order_payments`, `quotes`/`quote_revisions`, `leads` and `followups` for rows created after the cutover timestamp.

| Case                                                                | Steps                                                                                                                                                                                                                                                                                                                       | Owner approval  |
| ------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------- |
| R1. Application defect, no new writes                               | 1. Redeploy the previously approved application revision (SHA and deployment ID recorded in checklist item 12) through the owner-controlled process. 2. Do **not** run any down migration; additive objects stay unused. 3. Run the post-recovery checks.                                                                   | Yes (deploy)    |
| R2. Defect after new writes                                         | 1. Stop affected mutations (read-only mode for that module). 2. Export the new facts (orders, payments, confirmations) outside the repo. 3. Reconcile them against the last consistent snapshot. 4. Only then restore or replay; a blind restore loses orders and payments and is not a rollback.                           | Yes (restore)   |
| R3. A migration step fails midway                                   | Each adapted step runs in a transaction where PostgreSQL allows; on failure stop at the failed step, keep the log, do not retry blindly. Steps that cannot be transactional (`CREATE INDEX CONCURRENTLY`, `ADD VALUE`) are listed in the adapted file with their manual undo. Restore from backup only if data was altered. | Yes             |
| R4. Import conflict                                                 | Existing order untouched; row stays staged with provenance for review. Re-importing is not a way to update later operator capture.                                                                                                                                                                                          | Yes             |
| R5. Meta transport failure                                          | Sale stays intact. Disable dispatch, diagnose, retry the same stable fact/event ID. Never create a replacement sale to repair marketing.                                                                                                                                                                                    | Yes (re-enable) |
| R6. Public lead capture breaks (e.g. after RLS or hostname binding) | Revert the hostname binding / policy change only (keep data); the public path returns to legacy unassigned capture.                                                                                                                                                                                                         | Yes             |

Post-recovery checks (record outcomes and residual differences before reopening writes): company isolation (two tenants), accepted revision totals, payment summaries, agenda versions, public lead and WhatsApp preparation, counts versus the pre-cutover snapshot.

Responsibilities: backup and restore belong to the owner (protected storage and retention chosen by the owner); agents never access `.backups/`.

## E. Reconciliation with the reference plan

The T00–T11 plan is dropped by owner decision of 2026-11-19. Order of precedence: (1) the owner's seven decisions of 2026-11-14 (listed in `first-increment.md`), (2) `first-increment.md`, (3) this package. Historical T00–T11 identifiers are not board task numbers and are not mapped here. Known divergence: none to record, because the plan is no longer a source.

## F. Blockers (exact)

| ID  | Blocker                                                                                                                                                                                                                                                                                                                                                                                                                     | What unblocks it                                                                                              | Affects                        |
| --- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------- | ------------------------------ |
| B1  | Resolved 2026-12-09: the catalog was read through the Supabase connector with the owner's approval (section 0)                                                                                                                                                                                                                                                                                                              | —                                                                                                             | —                              |
| B2  | Resolved: the owner chose (2026-11-18) not to wait for the 217 workbook rows in review, the tolerant import accepts them, and T1421 is closed. The panel VAT breakdown was already in `main` since PR 23 (checked in T1841)                                                                                                                                                                                                 | —                                                                                                             | Section B, C5                  |
| B3  | Business data were confirmed by the owner on 2026-11-18 and loaded by T1422 (done; Samalayuca freight includes VAT at 16%). What remains is capturing the profile in the Production panel and checking public phone and WhatsApp, which only the owner may do                                                                                                                                                               | Owner follows `commercial-profile.md` at cutover, now that the schema exists in Production                    | C6                             |
| B4  | Resolved for the import (owner, 2026-12-14). T1424 rehearsal of 2026-12-12 (local, 360 px, the owner as operator): search 15.6 s (target 15), known capture 43.7 s (target 90) but with a wrong order total, reschedule 33.7 s (target 30). The defects were handled in T1898; the times were not measured again and the keyboard pass was not done                                                                         | Does not gate the import. Before operators use the panel: repeat the session with keyboard and measured times | C8                             |
| B5  | Resolved: the four tasks T1425 waits on are done, T1424 included                                                                                                                                                                                                                                                                                                                                                            | —                                                                                                             | Whole package (final revision) |
| B6  | Resolved (owner, 2026-12-14): the local rehearsal of T1421 is accepted as the import rehearsal (1,379 rows promoted, VAT matched to the cent, idempotent, rollback equal to the base). It did not exercise a hosted Supabase target                                                                                                                                                                                         | —                                                                                                             | C3                             |
| B7  | Resolved 2026-12-14: nothing could run the import. The panel stages a workbook with only the basic columns (no sheet dates, cancelled, extras, VAT or grouping rules) and promotes one row per click, the rules rehearsed in T1421 were not saved in the repo, and there was no reconciliation report and no undo. `scripts/import-history.mjs` now does all four, rehearsed on a separate empty local database (section G) | —                                                                                                             | Sections B and D, C5, C12      |

The rescued branch `claude/T1421-import-rules` is superseded: `main` already carries its importer rules (included VAT, name match, migration `202611160001`) and later changes from T1545. The panel VAT breakdown was not lost either: it is in `main` since PR 23 (checked in T1841).

## G. Import manifest (checklist item 12)

Written 2026-12-14 for the import only. Nothing here was run against Production. The owner's steps, in Spanish, are in [`importacion-historica.md`](importacion-historica.md).

| What                                                     | Value                                                                                                                   |
| -------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------- |
| Revision to run                                          | commit `037cf596969331e3f806b2d66c937104bfc9cf22` (PR 61, merged 2026-12-15), pending Paco's (the owner's) approval     |
| Application deployed when this was written (recovery R1) | commit `db498eb21bf49296b0da7e8135d9ef7132c761fd`, Vercel deployment `dpl_2H64J8auSuzMf9zTKDfXw8X66p27` (2026-12-14)    |
| Schema                                                   | 12 migrations, the last one `202612120001_accent_insensitive_search`                                                    |
| Source file                                              | `Registro CEJ Captura (1).xlsx`, 1,069,602 bytes, modified 2026-11-13; version chosen by Paco (the owner) on 2026-12-14 |
| File SHA-256                                             | `f6505f0a65de87320740bba19732952a6a1444117ec6902b395211d4a05cd33d`                                                      |
| Importer fingerprint (`import_rows.file_hash`)           | `61d23f3833aff09fcb4fa105c35a744af368bca75e9d12c4b65ee776e669a7a2`                                                      |
| Reviewed mapping                                         | [`scripts/imports/registro-cej-captura-2026-11-13.json`](../scripts/imports/registro-cej-captura-2026-11-13.json)       |

Expected result. The tool stops before writing if the file does not give these numbers, and ends with an error if the database does not:

| Count                                  | Expected                                |
| -------------------------------------- | --------------------------------------- |
| Rows read and staged                   | 1,598                                   |
| Promoted to orders                     | 1,456 (20 of them with a pending field) |
| Kept in review                         | 142                                     |
| Customers created on an empty database | 712                                     |
| Orders in force                        | 1,341, 1 of them without a total        |
| Cancelled services                     | 115                                     |

This repository is public, so the amounts are not written here: the profile pins them with a digest (`amountsDigest`) and the tool prints them on the owner's screen.

### Rehearsal (2026-12-14, separate empty local Supabase, Postgres 17)

| Check                                                   | Result                                                                                                                                                  |
| ------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Import                                                  | The counts above; total, volume, date and reference equal on all 1,456 orders                                                                           |
| Repeat the import                                       | Adds nothing; every `public` table has the same checksum                                                                                                |
| Process killed after 591 orders                         | The second run promoted the other 865 and reconciled                                                                                                    |
| Undo                                                    | Removes 1,598 rows, 1,456 orders and 712 customers; every `public` table equals the one before the import, also when other customers and orders existed |
| Undo after a change                                     | Refused for: payment, edited total, raised version, status history, edited customer, new project, new order for an imported customer                    |
| Other workbook, other host, agent terminal, no terminal | Refused before writing                                                                                                                                  |
| `pg_dump` with the documented options                   | Completed against the rehearsal database                                                                                                                |
| Restoring that dump                                     | **Not rehearsed.** Item 4 stays NO-GO until the owner's own restore works                                                                               |

Second rehearsal, 2026-12-15, at `037cf59`, on another empty local Supabase (Postgres 17.11) since removed:

| Check                        | Result                                                                                                                                                   |
| ---------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Dry run, then import         | 1,598 staged, 1,456 promoted, 142 in review, 712 customers; 0 differences in total, volume, date or reference; both amount totals equal before and after |
| Repeat the import            | 0 rows staged, 0 promoted, 1,456 already there                                                                                                           |
| Undo                         | Dry run changed nothing; `--apply` removed 1,598 rows, 1,456 orders and 712 customers, leaving 0; a second undo was refused                              |
| Backup and restore           | **Not run**: the agent's environment blocked it. Never rehearsed, so item 4 stays NO-GO                                                                  |
| Connection with enforced SSL | **Not rehearsed.** Production enforces it since 2026-12-15; the guide sets `PGSSLMODE=require` and the undo forces it                                    |

Reasons of the 142 rows in review (a row can have several): date unparseable 130, conflicting lines 9, missing reference 8, missing customer 8, merged into another line 5, extra without its main line 3, invalid amount 2, empty formula 1, aggregate row 1.

Difference from T1421 (1,379 promoted): no row was lost and 77 were gained. 57 have a stored total of 0 (55 of them cancelled) that the former Excel reader took for an empty formula; 20 have only a pending field and are accepted since the tolerant import (T1545). The rehearsal database of T1421 was not touched.

Known limits, for the owner to accept or change before approving:

- **Cancelled services become ordinary orders.** `cej_promote_import` ignores the source status, so the 115 cancelled services enter as `draft` and `pending` like the rest; only `pricing_snapshot_json.original_values.source_status` says `cancelled`. T1421 did the same.
- **130 of the 142 rows in review have no order date** in the workbook.
- **Later orders are not included.** The live workbook already has 66 references after this file's, with its columns shifted; it needs its own mapping and rehearsal.

Undo: `pnpm import:history undo` removes this import and nothing else in one transaction, and refuses if anything changed afterwards. After new operational writes, case R2 applies.
