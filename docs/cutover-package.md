# CEJ cutover package (T1425) — for owner review, NOT executed

Companion to [`cutover-review.md`](cutover-review.md) (gate list) and [`first-increment.md`](first-increment.md) (contract).
This document prepares the cutover. **No migration, import, deploy, DNS change or marketing event has been run against Production.** Nothing here authorizes one: each Production operation needs its own specific owner authorization.

Status of the package: parts A, C, D and E are ready to review. Part B and the "actual-target differences" in section A.3 are **blocked** until the read-only access to the Production database exists (see section F).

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

### A.2 Adaptation rules (apply once the real schema is known)

1. One adapted migration per source file, same order, so history stays comparable. Never edit the originals in `main`; add `supabase/cutover/<date>-<target>/NN_*.sql` after the inventory.
2. Types: replace `CREATE TYPE` with a guarded `DO` block; for an enum that exists with fewer/more values, add values only (`ALTER TYPE ... ADD VALUE IF NOT EXISTS`); never rename or drop.
3. Tables that already exist (probable: `profiles`, `leads`, `customers`, `orders`, `order_payments`, `order_import_log`, `price_config`, `service_slots`, `expenses`, `payroll`, `legacy_*`, `products`): `ALTER TABLE ... ADD COLUMN IF NOT EXISTS` only, with nullable columns or safe defaults. Canonical customer/order/payment/import masters are kept.
4. New constraints and unique indexes: create `NOT VALID` / build concurrently, run a duplicate/orphan query first and record the count, validate in a separate step. Rows that violate stay quarantined, never auto-fixed.
5. Ownership: rows with no company stay with `company_id` null and unassigned. Ownership is never inferred from an auth user (decision in `cutover-review.md` §2).
6. RLS: enabling RLS on a table that has live readers is a behavior change. Before enabling, list current policies and every reader (public site, scripts); order the change so the public lead path keeps working (`cej_capture_web_request`).
7. `auth.users` trigger (item 4): check for an existing trigger on `auth.users` and for the `profiles` role column semantics before creating it. Metadata-based roles must not be reintroduced.
8. Item 11: do not drop `order_import_log_pkey` on the target in the first pass.
9. Every adapted step has a rollback note ("reversible by drop of new objects" vs "irreversible; needs restore") — see section D.

### A.3 Actual-target differences — BLOCKED

Cannot be produced without read-only access to the Production database (section F, blocker B1). When access exists, the inventory must be catalog-only and must not read personal data. Queries to run (read-only, results go outside the repo):

- Schema: `information_schema.columns`, `pg_constraint`, `pg_indexes`, `pg_type`/`pg_enum` for `public`, and `pg_proc` names/signatures in `public`.
- Security: `pg_policies`, `pg_class.relrowsecurity` per table, triggers on `public.*` and `auth.users`, grants to `anon`/`authenticated`.
- Counts only: `count(*)` per table; `count(*)` of duplicate `(company/external_ref)`, orphan FKs and null owners; no row content, names, phones or amounts.
- Migration history table and deployed `main` revision.

Deliverable: a table "source object → exists / differs / missing → adapted step" appended to this file (without data).

## B. Source/staging reconciliation (import)

Board state (T1421, read 2026-12-08): the workbook `Registro CEJ Captura (1).xlsx` was read in a local rehearsal (1,379 promoted, VAT 8% included reconciles to the cent, idempotent, rollback equal to the base). 217 rows remain in review pending a corrected workbook; the owner paused T1421 on 2026-11-18 because the tolerant import (T1545, done) accepts missing or erroneous data. The workbook is not in the repo, and no control totals may be inferred from another workbook. Prepared now:

1. Record file SHA-256, source version, sheets (including hidden sheets/rows and formulas) and per-sheet mapping.
2. Counts to reconcile, per batch: source rows → staged → rejected → promoted → pending-issue; duplicates by stable content hash; original volumes and original totals (sum in source vs sum in `orders`, with unknown totals left unknown — no balancing entries).
3. Check existing imported references (`external_ref`) before promoting; conflicts leave the existing order untouched and the row staged.
4. Idempotency proof: import the same source twice and in a different row order; counts and totals must be identical; an old source must not overwrite a newer operator capture.
5. Historic sales are not repriced with today's tariffs.
6. Evidence stays outside public artifacts; only aggregate counts may be written back to the repo.

## C. Owner-review go / no-go checklist

Each item is "GO" only with evidence attached by the person named. Any "NO-GO" blocks the Production step it gates.

| #   | Criterion                                                                                                                                                                                                          | Evidence                                      | Who                      | State today                                                  |
| --- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | --------------------------------------------- | ------------------------ | ------------------------------------------------------------ |
| 1   | Read-only inventory of the real target completed; A.3 table filled                                                                                                                                                 | Inventory report (no personal data)           | Agent + owner access     | NO-GO (B1)                                                   |
| 2   | Adapted additive migrations reviewed (A.2 rules), duplicates/orphans counts recorded                                                                                                                               | Reviewed diff + counts                        | Agent, reviewed by owner | NO-GO                                                        |
| 3   | Rehearsal of the exact adapted steps on a separately authorized test target, with a restore rehearsal                                                                                                              | Captured diff, migration history, restore log | Agent + owner (target)   | NO-GO                                                        |
| 4   | Backup of the approved target taken and restoration verified; storage and retention chosen by the owner (no `.backups` access by agents)                                                                           | Owner confirmation                            | Owner                    | NO-GO                                                        |
| 5   | Correct workbook inspected; reconciliation (section B) matches                                                                                                                                                     | Aggregate counts and totals                   | Agent + owner            | NO-GO (B2)                                                   |
| 6   | Company profile, terms, validity, tariffs version and Samalayuca tax treatment reviewed; public hostname owner confirmed and bound only after checking existing requests                                           | Owner capture in Production                   | Owner                    | Data confirmed (T1422); capture pending at cutover (B3)      |
| 7   | Memberships provisioned through the controlled server workflow; first owner bootstrapped by the approved admin procedure; second tenant, unknown user, viewer, operator, last-owner and browser/RPC denial checked | Test log                                      | Agent + owner            | NO-GO                                                        |
| 8   | Operator timing: search 15 s, known capture 90 s, reschedule 30 s at 360 px and desktop with keyboard                                                                                                              | Measured times by an operator                 | Operator (T1424)         | NO-GO (B4)                                                   |
| 9   | `pnpm lint`, `pnpm typecheck`, `pnpm test`, `pnpm test:integration` green on the exact revision; baseline lint failures resolved or their handling agreed                                                          | CI + local log                                | Agent                    | Re-run at release time; main was lint-green at 45126b2 (#34) |
| 10  | Independent review of the head, especially service-role boundaries, source ownership, immutable revision authorization and marketing exclusion                                                                     | Review record                                 | Reviewer                 | Pending                                                      |
| 11  | Marketing stays **disabled** through application cutover; Meta destination, eligible data and authorized test receipt are verified separately and are not a prerequisite for the disabled channel                  | Config evidence                               | Owner                    | Disabled by default                                          |
| 12  | Exact revision and migration/import manifest recorded; the three approvals (schema, import, application publication) granted separately in writing                                                                 | Owner's three separate authorizations         | Owner                    | NO-GO                                                        |

Not a go/no-go item: Meta test event while the channel is disabled.

## D. Recovery steps

Decide by one question first: **did any new operational write occur after the application cutover?** Check `orders`, `order_payments`, `quotes`/`quote_revisions`, `leads` and `followups` for rows created after the cutover timestamp.

| Case                                                                | Steps                                                                                                                                                                                                                                                                                                                       | Owner approval  |
| ------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------- |
| R1. Application defect, no new writes                               | 1. Redeploy the previously approved application revision through the owner-controlled process. 2. Do **not** run any down migration; additive objects stay unused. 3. Run the post-recovery checks.                                                                                                                         | Yes (deploy)    |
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

| ID  | Blocker                                                                                                                                       | What unblocks it                                                                                                             | Affects                        |
| --- | --------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------- | ------------------------------ |
| B1  | Read-only access to the Production database (schema, policies, import and count inventory, no personal data) does not exist                   | Owner creates it; the coordinator sends the steps only after T1420, T1421, T1422 and T1424 close. T1420 and T1422 are done; T1421 (paused) and T1424 are open. Not requested before then. | A.3, C1–C3, C7                 |
| B2  | T1421: 217 workbook rows still in review; the owner already chose (2026-11-18) not to wait for them because the tolerant import accepts them. The panel VAT breakdown was lost and must be redone | Close T1421 with the 217 rows as known pending issues; redo the VAT breakdown in its own task | Section B, C5                  |
| B3  | Business data were confirmed by the owner on 2026-11-18 and loaded by T1422 (done; Samalayuca freight includes VAT). What remains is capturing the profile in the Production panel and checking public phone and WhatsApp, which only the owner may do | Owner follows `commercial-profile.md` at cutover, after the schema exists in Production                                     | C6                             |
| B4  | T1424 (operator validation) is open and not paused; it has no real operator session yet, so timings are not measured                           | Run the session with an operator at 360 px and keyboard (the 2026-11-19 findings were addressed by T1547 to T1550, all done) | C8                             |
| B5  | Of the four tasks T1425 waits on, only `cej-validar-operador` (T1424) is still open; `cej-revisar-incremento-local`, `cej-validar-datos-comerciales` and `cej-importacion-tolerante` are done | Close T1424, then revisit this package against the outcomes                                                                  | Whole package (final revision) |
| B6  | No authorized test target for the rehearsal                                                                                                   | Owner designates a test target                                                                                               | C3                             |

The rescued branch `claude/T1421-import-rules` is superseded: `main` already carries its importer rules (included VAT, name match, migration `202611160001`) and later changes from T1545. Only the panel VAT breakdown, which was never committed, has to be redone.
