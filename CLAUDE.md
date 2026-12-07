# CLAUDE.md: ipad-stock-app

## Purpose
A single-user iPad stock app for a clothing business's main warehouse: supplier deliveries in, transfers out to shops, returns back, counts, item edits, history with void. Static Next.js export on Netlify + Supabase (free plans).

## Stack and layout
- Next.js 16 (App Router, `output: 'export'`, all client components), React 19, TypeScript, Tailwind 4, supabase-js, PapaParse
- `src/app/*` screens · `src/components/*` (MovementEditor is shared by transfer/receive/adjust) · `src/lib/api.ts` is the only place that calls the database
- `supabase/migrations/0001_init.sql`: tables, RLS, and every write function · `supabase/seed/*`
- `scripts/test-sql.mjs`: SQL tests on in-memory Postgres (PGlite) · `scripts/demo-server.mjs`: the whole app + PGlite + a fake Supabase API on http://localhost:8787 (demo@example.com / demo-password)

## Key entities
- `items`: one row per code + colour (no sizes). `qty_on_hand` is a cache of the movement history
- `shops`: destinations only; their own stock is not tracked
- `movements` (header) + `movement_lines` (qty before/after, price snapshots). Types: STOCK_IN, TRANSFER_OUT, RECEIVE_BACK, ADJUSTMENT, ITEM_EDIT
- `backup_log`: app and GitHub backups
- `app_settings` (0004): per-owner screen PIN (bcrypt hash, no table grants; only `pin_settings`/`verify_pin`/`set_pin`/`set_pin_lock`) guarding Transfer out, Receive back and Add item (`PinGate`). TRANSFER_OUT prints an A4 note (`DeliveryNote`, selling prices only)

## Business rules that must never break
1. Stock changes only through the SECURITY DEFINER functions (`create_movement`, `void_movement`, `receive_from_supplier`, `create_item`, `import_items`). The `authenticated` role can't insert, update or delete items or movements directly.
2. For every item, `qty_on_hand` = the sum of non-voided lines (TRANSFER_OUT counts negative). `stock_integrity_issues()` always returns 0 rows.
3. `qty_on_hand` is never below 0. A transfer out beyond stock is refused, and so is a void that would go negative.
4. A movement is all-or-nothing: every line saves or none does.
5. The same `client_ref` saves once; a resend returns the first result.
6. An item is unique per owner on trimmed, case-insensitive code + colour.
7. TRANSFER_OUT and RECEIVE_BACK need a shop belonging to the user; other types have none.
8. ITEM_EDIT needs a reason, logs old → new in `changes`, never moves stock and can't be voided.
9. Lines snapshot cost and selling price at the time of the movement.
10. ADJUSTMENT lines store the difference; unchanged items are skipped and an all-unchanged count is refused.
11. RLS: a user sees only their own rows (`owner_id = auth.uid()`); anon can do nothing.
12. Money is `numeric(12,2)` in USD, never floats in SQL.

## Testing
- `npm run test:sql`: must stay green (72 checks at baseline, 2026-11-30)
- `npm run lint` (tsc) and `npm run build` must pass
- Unit tests: Vitest in `tests/unit/` · E2E: Playwright in `tests/e2e/` against `scripts/demo-server.mjs` (WebKit, iPad viewport)
- The demo DB is in memory and reset on each start; E2E tests create their own items with unique codes and never depend on test order

## Do
- Write tests from the rules above and from README behaviour; a test that fails because the app is wrong stays failing (mark it `test.fail`/`todo` with a link to the finding) and gets logged in `docs/TEST-FINDINGS.md`
- Keep the `ok()`/`expectError()` style in SQL tests
- Small refactors only to make pure logic testable (e.g. extract CSV row validation into `src/lib/`), with no behaviour change

## Don't
- Don't fix app bugs while writing tests; report them and wait for approval
- Don't edit `0001_init.sql`; any schema change is a new `0002_*.sql`
- Don't add dependencies other than `vitest` and `@playwright/test` without asking
- Don't read `.env*` files other than `.env.example`; don't touch the live Supabase project
- Don't push to `main`; work on a branch and open a PR to the owner (Sharbel)

## Claude Code setup (`.claude/`)
- **Agents:** `test-writer` writes tests from the rules above and `docs/TEST-HANDOFF.md`. It owns `tests/` and `scripts/test-sql.mjs`, never fixes app code, and logs known failures in `docs/TEST-FINDINGS.md`. `reviewer` is read-only and returns a CRITICAL/MAJOR/NIT verdict on rule coverage, DB-state assertions, E2E independence, no slipped-in app fixes, and complete findings (L1–L6).
- **Skills:** `/review` runs the reviewer. `/fix-bug <finding ID>` follows evidence → failing test → minimal fix → all suites green → `docs/TROUBLESHOOTING.md` entry, and only runs for findings the owner approved.
- **Hooks:** before any edit, `0001_init.sql` and `.env*` (except `.env.example`) are blocked. On stop, `npm run lint && npm run test:sql` run when code changed. `settings.json` also denies reading `.env*` and pushing to `main`.
