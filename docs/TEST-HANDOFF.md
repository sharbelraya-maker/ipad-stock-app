# Test handoff: ipad-stock-app

Goal: put a safety net under the app before anyone changes it further. That means extending the SQL tests, adding unit tests for the pure logic and end-to-end tests that run the real screens on an iPad-sized WebKit browser, then reporting what's broken. **No bug fixes in this pass.**

Baseline (2026-11-30): `npm run test:sql` gives **72 passed, 0 failed**. There are no unit or E2E tests yet.

---

## 1. Starter prompt for Claude Code

Paste this in Claude Code, opened in `D:\workspace\ipad-stock-app`:

```
Read CLAUDE.md and docs/TEST-HANDOFF.md first. Goal: test coverage + a findings report for this app.
Do NOT fix app bugs; log them in docs/TEST-FINDINGS.md and leave the failing test marked as known-failing.

Plan first (plan mode): confirm the task list in docs/TEST-HANDOFF.md section 3, flag anything unclear,
and ask me before adding dependencies (only vitest and @playwright/test are pre-approved in principle).
Work on a branch `test/coverage`. Flow (agents and skills are in .claude/, listed in CLAUDE.md):
  1. T0 yourself: install, baseline, add vitest + @playwright/test after my OK.
  2. test-writer agent for T1, T2, T3, T4, T5: one task at a time. After each task run the full suite
       npm run test:sql && npm run lint && npx vitest run && npx playwright test
     update the status table in section 3, and commit `test(Tn): ...`.
  3. /review (the reviewer agent) on the branch.
  4. Fix every CRITICAL/MAJOR the reviewer finds in the tests (coverage gaps, UI-only asserts,
     order-dependent E2E, incomplete findings), then re-run the suite and /review once more.
  5. T6: CI workflow, docs/TEST-FINDINGS.md complete, PR to Sharbel with findings by severity.
App bugs go to docs/TEST-FINDINGS.md only, with the failing test marked known-failing.
/fix-bug waits for my approval of specific finding IDs, after the PR.

Constraints:
- Business rules are in CLAUDE.md; every rule needs at least one test that would catch it breaking.
- SQL tests: extend scripts/test-sql.mjs in its ok()/expectError() style (split by area into tests/sql/ if it passes ~600 lines).
- E2E: Playwright against `node scripts/demo-server.mjs --build --port 8787` (webServer in playwright.config.ts),
  WebKit with the "iPad (gen 7)" device, portrait and landscape projects. In-memory DB: tests use unique item codes.
- Start with the "Leads to verify" in section 2: write a test for each and tell me which ones are real.
- Finish with docs/TEST-FINDINGS.md (severity, steps, expected, actual, suggested fix) and a PR. Don't push to main.
```

---

## 2. Leads to verify (from a quick probe on 2026-11-30)

| # | Lead | How it showed up | Likely severity |
|---|------|------------------|-----------------|
| L1 | **CSV import, partial import:** the UI sends rows in batches of 500, one RPC per batch. A DB-level error in batch N leaves batches 1..N-1 committed. | `import_items` with a 3-billion qty → raw `out of range for type integer`; a negative price → raw check-constraint message. The UI pre-checks negatives; check whether `parseQty` lets huge numbers through | MAJOR |
| L2 | **Add item, misleading toast on retry:** if Save fails on the network but the server saved it, the same `clientRef` is kept. If the user edits the quantity and saves again, the server returns the first save (`repeated: true`), but the toast shows the form's new qty. | Code read: `src/app/add/page.tsx` ~L114–122 | MAJOR (silent wrong stock) |
| L3 | **Deactivated shops** are hidden only in the UI; `create_movement` doesn't check `shops.active`. | Code read: migration `create_movement` | MINOR |
| L4 | **Dates:** any date is accepted, including the future (a 2030 movement saved fine). | Probe | MINOR (confirm the intended rule with the owner) |
| L5 | **`client_ref` is shared across functions:** a ref used by `create_movement` makes `receive_from_supplier` return "repeated" with an unrelated movement and save nothing. Only a risk if the client reuses refs. | Probe | NIT |
| L6 | **Raw Postgres messages** reach the user in some paths (constraint/overflow). Check `toAppError` in `src/lib/errors.ts` for unmapped codes. | Probe | MINOR |

Already confirmed working by the probe: voiding an ADJUSTMENT restores stock; the same new item twice in one import batch (add mode) sums correctly; integrity stays clean.

---

## 3. Task list

Status: `[ ]` todo · `[~]` in progress · `[x]` done

| # | Task | Status |
|---|------|--------|
| T0 | Setup + baseline | [x] |
| T1 | SQL: rule coverage gaps + leads L1, L3, L4, L5 | [ ] |
| T2 | Unit tests (Vitest) for `src/lib` + CSV validation | [ ] |
| T3 | E2E smoke flows (Playwright, iPad WebKit) | [ ] |
| T4 | E2E resilience: offline, drafts, double-submit (L2) | [ ] |
| T5 | iPad UX checks | [ ] |
| T6 | CI + findings report + PR | [ ] |

### T0. Setup + baseline
- Run `npm ci` natively on Windows (an earlier install from a VM was interrupted, so `node_modules/.bin` is missing). Then run `npm run test:sql`, `npm run lint` and `npm run build`.
- Add `vitest` and `@playwright/test` (after approval), plus scripts `test:unit` and `test:e2e`, then `npx playwright install webkit`.
- **Accept:** all three existing commands pass; `docs/TESTING.md` records the baseline numbers and the commands.
- Depends on: none

### T1. SQL coverage gaps
Add cases for:
- **Voids:**
  - a void of a supplier delivery (STOCK_IN), RECEIVE_BACK and an ADJUSTMENT in both directions; the integrity check is clean after each
  - a void after a price change keeps the line's snapshot prices
- **Import:**
  - one bad row in a batch → the whole batch rolls back (assert counts), and the error text is recorded
  - overflow qty
  - blank prices → 0
  - `p_update_prices` with `skip`
- **Idempotency:**
  - `edit_item` with a repeated `client_ref`
  - L5: a ref reused across functions (document the current behaviour)
- **Security:**
  - `backup_log`: a user can't insert `source='github'`, can read `owner_id is null` rows, and can't see other users' rows
  - `item_movements` and `list_movements` return nothing for another user's item
  - `restore_finish` isn't callable by `authenticated`
  - direct `update shops set owner_id` is refused
- **Shops:** a transfer to a deactivated shop (L3); a shop rename shows in History.
- **Dates:** a future date and a far-past date (L4); assert current behaviour and flag it.
- **Search:** `_` and `\` treated literally; limit and offset clamping (limit 0, limit 10000, negative offset).

**Accept:** every CLAUDE.md rule (1–12) has at least one named check, listed rule → check name in `docs/TESTING.md`; the suite is green apart from checks marked as known findings.
Depends on: T0

### T2. Unit tests (Vitest)
- **`src/lib/format.ts`:**
  - `parseMoney`/`parseQty` with "1,234.50", "$12", "", "abc", "-1", "1e3", and a huge number (L1)
  - `round2` half cases (1.005, 2.675)
  - `money`, `num`, `itemLabel`, `daysSince`, `describeChanges`/`changesSummary`
- **`src/lib/errors.ts`:** `toAppError` for network failure, a PG check violation, unique violation (23505), P0001 and an unknown error, to make sure no raw SQL text reaches the user (L6).
- **CSV:** extract the row-validation and column-guess logic from `CsvImport.tsx` into `src/lib/csv.ts` (pure, with no behaviour change), then test:
  - header guessing ("Item Code", "Colour", "Qty", "Retail Price")
  - "Color when empty"
  - invalid rows with reasons
  - BOM and `;`-separated files
  - Arabic or accented text
- **Accept:** all pure functions in `src/lib` covered; the extraction is behaviour-identical (the T3 import E2E still passes).
- Depends on: T0

### T3. E2E smoke flows
Use the iPad (gen 7) WebKit project with the seeded demo DB. One spec per screen:
- **Login:** good and bad password.
- **Stock list:**
  - search by code, by "123 - black" and by description
  - colour filter, each sort, infinite scroll past 60 items
  - totals update with the filter
- **Add item:**
  - a new item
  - an existing item shows "In stock now X → after saving Y" and its prices are prefilled
  - new prices replace the old ones
  - "Save & add another" keeps the code, prices and note
- **Transfer out:**
  - a shop is required
  - over-stock is blocked on review
  - stock drops after confirm
- **Receive back:** stock rises.
- **Adjust:**
  - Count applies the difference; a reason is required
  - Item details edit shows "Item edited" old → new in History, and stock is unchanged
- **History:**
  - filters work
  - void restores stock
  - voiding twice is refused
  - a void that would go negative is refused
- **Item screen:** history and action buttons.
- **Settings:**
  - add, rename and deactivate a shop; a deactivated shop isn't offered in Transfer
  - CSV import preview with skipped rows, and counts match after import
  - Stock check shows "All good"
  - each export downloads a file

**Accept:** all flows pass in portrait and landscape; each spec asserts the on-screen stock number **and** the DB state through the demo API.
Depends on: T0 (T2 for the import spec)

### T4. E2E resilience
- **Offline:** abort requests to :8787 with `page.route`. The red "Can't reach the database" banner shows, the typed entry stays, and after restoring the connection Confirm saves once.
- **Drafts:** a half-filled transfer, receive or count survives a reload.
- **Double tap on Confirm:** saved once.
- **L2:** make the first save "fail" (fulfil it on the server, then abort the response to the browser), change the qty, save again, and compare the toast, the on-screen stock and the DB qty.

**Accept:** each case asserts the movement count in the DB; L2 confirmed or ruled out with evidence.
Depends on: T3

### T5. iPad UX checks
Run these automatically on every screen:
- interactive elements are at least 48×48 px
- qty and price inputs have `inputmode` numeric or decimal
- no horizontal scroll in portrait
- no native `<select>` (the README says all dropdowns are custom)
- dark mode renders (`colorScheme: 'dark'`)
- a basic accessibility pass: buttons and inputs have accessible names

**Accept:** one spec loops over all routes; violations are listed in findings, not fixed.
Depends on: T3

### T6. CI + findings + PR
- **CI:** `.github/workflows/test.yml` runs on pull requests: `npm ci`, test:sql, lint, vitest and build. Playwright only on `workflow_dispatch`, to save the free 2,000 Actions minutes per month.
- **Findings:** `docs/TEST-FINDINGS.md`, each with ID, severity (CRITICAL/MAJOR/MINOR/NIT), steps, expected, actual, suggested fix and the test name; every lead L1–L6 marked confirmed or ruled out.
- **PR:** open it against `main`, with a summary of the coverage added and findings by severity.

**Accept:** CI is green on the PR (known findings excluded); the findings file is complete.
Depends on: T1–T5
