# Testing

## Commands

| What | Command | Notes |
|------|---------|-------|
| SQL | `npm run test:sql` | `scripts/test-sql.mjs` (runner + core checks) and `tests/sql/*.mjs` (one file per area, shared helpers in `harness.mjs`): runs every migration `0001` to `0009` in order (each twice) + seed on in-memory Postgres (PGlite). Prints `N passed, 0 failed, K known findings`; a `KNOWN F-xx` line is a recorded app finding and does not fail the run |
| Types | `npm run lint` | `tsc --noEmit`; also type-checks `tests/` and the configs |
| Unit | `npm run test:unit` (`npx vitest run`) | Vitest, `tests/unit/**/*.test.ts`, pure logic in `src/lib` |
| E2E | `npm run test:e2e` (`npx playwright test`) | Playwright, WebKit "iPad (gen 7)" in portrait and landscape. Starts `node scripts/demo-server.mjs --build --port 8787` (or reuses a running one locally). Another port: `E2E_PORT=8788 npx playwright test` (see below) |
| Build | `npm run build` | static export to `out/` |

Full suite after each task:

```
npm run test:sql && npm run lint && npx vitest run && npx playwright test
```

First-time setup: `npm ci`, then `npx playwright install webkit`.

Screen PIN and A4 note: `tests/sql/pin.mjs` (migration `0009_screen_pin.sql`) (hash, wrong-try lock, lock mode, owner scoping), `tests/unit/pin.test.ts` and `tests/unit/deliveryNote.test.ts` (pure rules), `tests/e2e/pin.spec.ts` and `tests/e2e/print.spec.ts`. The E2E PIN tests answer the PIN calls in the browser (`tests/e2e/helpers/pin.ts`) because a real PIN on the shared demo user would lock the other tests running in parallel; `window.print` is replaced by a recorder and the note is checked with `emulateMedia({ media: 'print' })`.

E2E port: set `E2E_PORT` (default `8787`) to run against a demo server on another port, e.g. two worktrees side by side. It moves both the webServer and baseURL in `playwright.config.ts` and the helpers' direct API calls in `tests/e2e/helpers/db.ts`, which both read it from `tests/e2e/helpers/env.ts`. No file edits or local config needed.

```
E2E_PORT=8788 npx playwright test          # bash
$env:E2E_PORT=8788; npx playwright test    # PowerShell (then: Remove-Item Env:E2E_PORT)
```

Locally a server already listening on that port is reused, so the port must be free or hold a demo server built from the same checkout.

The demo DB is in memory and reset on every server start. E2E tests create their own items with unique codes and read DB state through the demo API with the service key (`apikey: demo-service-key`).

## Baseline (2026-11-30, Windows 11, Node 24.15.0, npm 11.12.1)

| Command | Result |
|---------|--------|
| `npm ci` | ok (npm audit: 1 high, `sharp` dev dependency, pre-existing) |
| `npm run test:sql` | 72 passed, 0 failed |
| `npm run lint` | ok |
| `npm run build` | ok, 10 static routes |
| Vitest / Playwright | added in T0 (vitest 5.1.2, @playwright/test 1.65.1, WebKit 27.2); no tests yet |

After T1: `npm run test:sql` runs 279 checks: 272 passed, 0 failed, 7 known-finding checks (F-01 to F-06, see `docs/TEST-FINDINGS.md`).

After T2: `npx vitest run` runs 161 unit tests in `tests/unit/` (format 54, errors 33, files 11, csv 63): 151 passed, 0 failed, 10 known-failing marked `it.fails` (F-08, F-09, F-10, all fixed since, see `docs/TEST-FINDINGS.md`). Unit: 4 files, 161 tests.

After T3: `npx playwright test` runs 75 E2E tests (login 5, stock list 12, add item 8, transfer out 6, receive back 3, adjust 7, history 13, item screen 10, settings 11) in 2 projects (ipad-portrait, ipad-landscape) = 150 runs: 150 passed, 0 failed, 0 known-failing, about 1m45s (4 workers, including the app build). A second run with `--repeat-each=2` (300 runs) also passed in 3m20s. Specs: `tests/e2e/*.spec.ts`; helpers in `tests/e2e/helpers/` (`db.ts` reads items, movements, lines and shops through the demo API with the service key and arranges data as the demo user; `fixtures.ts` signs the demo user in through local storage and holds the page helpers). Every test creates its own items, shops and colours with unique tokens, so tests do not depend on each other, on order, or on the seeded data.

After T4: `resilience.spec.ts` adds 13 E2E tests (offline 3, drafts 3, double tap 3, L2 2, lookup keeps typed values 2), so `npx playwright test` runs 88 tests x 2 projects = 176 runs. 1 test per project is known-failing (`test.fail`, F-02 / L2). The new spec on its own with `--repeat-each=3` (78 runs) passed. It uses `test.use({ serviceWorkers: 'block' })`: `page.route` cannot intercept requests of a page controlled by `public/sw.js` (the demo server is same-origin, so the worker is active there). Full suite after T4: test:sql 272 passed, 0 failed, 7 known; lint ok; vitest 151 passed, 10 expected fail; Playwright 176 passed (including the 2 expected failures) in about 2m.

After T5: `ux.spec.ts` adds 91 E2E tests (15 screen states x 6 checks, plus 1 self-test that injects a bad element to prove each collector flags it), so `npx playwright test` runs 179 tests x 2 projects = 358 runs. The 15 states: stock list, item sheet, Add item, Transfer out (empty, with a line and the shop list open, item picker results open), Receive back (empty, with a line), Adjust (empty, with a line), History (list, Type list open), Item, Movement, Settings. The 6 checks: tap targets at least 48 px (0.5 px tolerance), numeric or decimal `inputmode` on qty and price inputs, no horizontal scroll (portrait only: 15 skips in landscape), no native `<select>`, accessible names on buttons, links and inputs (computed in the page, no axe), dark mode (loads, no console errors, darker background than light). One finding: F-11 (tap targets under 48 px on 6 states: `test.fail`, 6 expected failures per project; every other check passes on every screen; fixed 2026-12-02, so the 6 are ordinary checks now). Full suite after T5: test:sql 272 passed, 0 failed, 7 known; lint ok; vitest 151 passed, 10 expected fail; Playwright 343 passed + 15 skipped (landscape horizontal scroll) = 358 runs, 3.0m (which include 2 x (1 L2 + 6 F-11) = 14 expected failures). `ux.spec` with `--repeat-each=2` (364 runs): 334 passed, 30 skipped, 0 failed. Tests that sign in use `serviceWorkers: 'block'`.
## Rule → check

Each business rule in CLAUDE.md and the checks that would catch it breaking. Check names are the start of the text printed by `npm run test:sql`; filter with `npm run test:sql | grep "R5:"`. Checks that record a known finding start with `KNOWN F-xx` in the output (see `docs/TEST-FINDINGS.md`).

| Rule | Checks |
|------|--------|
| 1 Stock changes only through functions | R1: qty_on_hand cannot be edited directly; R1: movements cannot be inserted directly; R1: items cannot be inserted without the create function; R1: items cannot be deleted; R1: movement lines cannot be inserted/updated/deleted directly; R1: movements cannot be updated/deleted directly; R1/R11: restore_finish is not callable by authenticated users; E2E: every stock change in the E2E specs goes through the UI (transfer.spec, receive.spec, adjust.spec, add-item.spec, history.spec) and reads the result back from the database |
| 2 qty_on_hand = sum of non-voided lines | R2: integrity check: qty_on_hand matches history; R2: integrity clean after voiding a STOCK_IN / RECEIVE_BACK / TRANSFER_OUT / downward and upward ADJUSTMENT; R2: integrity clean after 80 random operations; R2: seeded stock matches its movement history; R2 negative check (`tests/sql/rules.mjs`): drift made as superuser is reported by `stock_integrity_issues()` as exactly that item ("R2: stock_integrity_issues() reports exactly the drifted item"), user B sees nothing ("R2/R11: user B's integrity check does not show user A's drifted item", which also gives the security.mjs R11 check its meaning) and restoring the quantity makes it clean again; E2E: `expectConsistent` (qty_on_hand = sum of non-voided lines) after every stock-changing E2E test; settings.spec "Run check says All good." and `stock_integrity_issues` empty after a CSV import |
| 3 Never below 0 | R3: over-transfer blocked with item name; R3: void that would make stock negative is blocked; R3: voiding an upward ADJUSTMENT is blocked when it would make stock negative; R3: the items table has a check constraint: qty_on_hand >= 0; R3: a transfer of exactly the stock on hand is allowed; R3: a negative counted quantity is refused; unit: R3: P0001 (not enough stock) shows the app's message (errors.test.ts); current behaviour: a negative CSV quantity becomes 0; E2E: transfer.spec "more than on hand is refused on screen, Review is blocked and nothing changes" / "stock that drops while the list is open is caught on the Review screen" / "transferring exactly what is on hand is allowed and leaves 0"; history.spec "a void that would make stock negative is refused and nothing changes" |
| 4 All-or-nothing | R4: failed transfer changed nothing (all-or-nothing); R4: a void with one impossible line is refused (+ the other line not reversed); R4: the whole batch rolled back (import with one bad row); R4: refused movements leave no header or line rows; R4 / F-12: the refused movements changed no stock and saved nothing; R4 / F-12: the refused count changed no stock / saved no movement; E2E: history.spec "a void that would make stock negative is refused for a count too (all-or-nothing)"; adjust.spec "items whose count equals the stock are skipped..." (one saved movement, one line) |
| 5 client_ref saves once | E2E (resilience.spec): "R5: the server saved but the answer was lost; pressing Confirm again does not save a second time"; "a double tap on Confirm transfer saves once"; "a double tap on Apply adjustment saves once"; "Enter pressed twice while a delivery is being saved (Add item) saves once"; E2E "L2: after a retry the screen shows the stock that was really saved" (a retry saves nothing new); R5: same entry sent twice is saved once (4 -> 5, not 6); R5: same delivery sent twice is saved once; R5: edit_item with the same client_ref returns the first edit and logs it once; R5: create_movement resent with a different qty returns the first one; R5/R11: a client_ref is scoped to its owner; L5 / F-04 (fixed, 0008): ... (12 refusals, every direction, other type, pre-0008 rows); R5 / F-04: resends of a delivery, a transfer and an item edit saved before 0008 still return the first save; R5 / F-04: a delivery with a client_ref holds one advisory lock until it commits |
| 6 Unique code + colour | R6: duplicate code+color is refused (case/space-insensitive); R6: another user may have the same code; R6: edit to an existing code + color refused; R6: the unique index refuses code+colour duplicates; R6: existing item matched case/space-insensitively; R6: the same item twice in a batch is one item; unit: R6: 23505 on items maps to a readable message; R6: the same code + colour in a CSV is merged (csv.test.ts); E2E: add-item.spec "the item is matched case-insensitively and ignoring spaces around the code" (no second item is created); settings.spec CSV preview merges the same code + colour |
| 7 Shop rules per type | R7: transfer needs a shop; R7: stock in has no shop; R7: can't use another user's shop; R7: RECEIVE_BACK needs a shop; R7: ADJUSTMENT has no shop; R7: the table refuses a TRANSFER_OUT without a shop / an ADJUSTMENT that has a shop; E2E: transfer.spec / receive.spec "a shop is required: Review is refused with Pick a shop and nothing is saved"; settings.spec "...a deactivated shop is not offered in Transfer out"; F-03 / L3 (fixed, 0003): transfer out to a deactivated shop is refused with a readable message / the refused transfer changed no stock and saved no movement / after the shop is reactivated a transfer out works again; L3: RECEIVE_BACK from a deactivated shop stays allowed |
| 8 ITEM_EDIT | R8: Item details edit saved; R8: edit logged in History with old -> new; R8: editing details does not change stock; R8: edit with no change refused; R8: edit needs a reason; R8: item edits cannot be voided; R8: an ITEM_EDIT line stores quantity 0 and the same qty before and after; R8 / F-06 (fixed, 0005): create_movement refuses type ITEM_EDIT; R4 / F-06: the refused ITEM_EDIT left no movement; unit: R8: shows old and new for a text field / formats prices as money (format.test.ts); E2E: adjust.spec "an item edit is logged in History as Item edited with old -> new, and stock is unchanged" (reason required, line quantity 0, no void button), "code and colour can be corrected" |
| 9 Price snapshots | R9: movement cost/selling totals use price snapshot; R9: void after a price change keeps the line snapshot prices; R9: a new movement snapshots the new prices; R9: older lines keep the old cost; E2E: add-item.spec "a new item is created..." and transfer.spec "stock drops after Confirm" assert the cost and selling snapshot on the saved line |
| 10 ADJUSTMENT differences | R10: unchanged item skipped; lines store the difference; R10: adjustment with no difference refused; R10: an ADJUSTMENT line stores counted qty, qty before/after and the difference; R10: the same item twice in a count is refused; R10: voiding an ADJUSTMENT that lowered / raised stock; E2E: adjust.spec "a count applies the difference, needs a reason...", "a count above the stock adds the difference", "items whose count equals the stock are skipped; a count with no difference at all is refused" |
| 11 RLS | R11: user B cannot see user A items; R11: anonymous visitors cannot read items; R11: a user can't insert a backup_log row with source 'github'; R11: a user can read the GitHub backup rows / can't see other users' backup rows; R11: item_movements / list_movements return nothing for another user's item; R11: a direct update of shops.owner_id is refused; R11: user B cannot edit/move/void user A's item or movement; E2E: login.spec (signed-out visitor sees only the sign-in form; wrong password / wrong email refused, no session stored) |
| 12 Money numeric(12,2) | R12: items and movement_lines prices are numeric(12,2); R12: totals are exact decimals, not floats; R12: prices are rounded as decimals; R12: prices are rounded to 2 decimals as numeric (import); R12 / F-13 (fixed, 0006): ... refuses a NaN price (6 checks), R12 / F-13: no item holds a NaN price, R4 / F-13: the refused NaN prices changed no stock or price and saved no item or movement; unit: R12: parses "1,234.50" / "$12" / decimal comma, R12: ... is not a number (NaN), R12: round2(...), R12: money shows USD with 2 decimals, R12: money takes the numeric(12,2) string, R12: prices are rounded to 2 decimals (CSV), R12 / F-09 (fixed): round2(1.005) = 1.01 like the database (8 half-cent and limit cases), F-09: exponent form / NaN and Infinity, R12 / F-09: a price typed 1.005 is sent as 1.01 (CSV), L1 / F-09: a price too large to be a finite number is listed as an invalid row (CSV); E2E: add-item.spec and adjust.spec compare prices as fixed decimals (`toFixed(2)`) in the database; money on screen is checked as USD with 2 decimals |

After the review fixes (reviewer: CHANGES REQUIRED, items 1-11): full suite: test:sql 295 passed, 0 failed, 9 known (was 272 / 7: the new R2 drift check adds 4, the random walk now checks each refusal reason, and F-04 has 2 more known checks for the reverse and edit_item directions); lint ok; vitest 156 passed, 10 expected fail (166 tests, 5 new for formatDateTime); Playwright 186 tests x 2 projects = 372 runs: 356 passed + 15 skipped (landscape horizontal scroll) in the first run, with 1 flaky failure (add-item "Save & add another", landscape; passes 64/64 with --repeat-each=4 on its own, not related to these changes); the runs include 2 x (1 L2 + 6 F-11) = 14 expected failures. New E2E tests: settings.spec "L1: a bad row in batch 2 rolls back that batch only..." (503-row CSV, partial commit confirmed; since the F-01/F-08/F-10 fix it is named "L1: a failing batch 2 rolls back that batch only...") and 6 ux.spec "UX: current behaviour (F-11): the undersized controls are exactly the known ones" (one per F-11 screen; removed with the F-11 fix). No E2E drift test: the E2E stock check ("All good.") runs in parallel workers on one shared database, so drifting an item there would make the other clean checks flaky; the negative check lives in SQL.
Changed specs (adjust, item, settings, ux) with `--repeat-each=2` (504 runs): 473 passed, 30 skipped, 1 failed: a WebKit worker crash on Windows ("worker process exited unexpectedly", code 3221226505) in adjust "a count applies the difference..."; `adjust.spec` alone with `--repeat-each=4` (56 runs) passed. The ux "no native select" failure and the add-item failure seen in earlier runs also did not repeat; all three are environment flakes under 4 parallel WebKit workers, not assertion failures of the tests.

## Final state (end of the test pass, 2026-12-01)

| Suite | Result |
|-------|--------|
| `npm run test:sql` | 341 passed, 0 failed, 2 known findings (F-05, F-14) after the F-04 fix (328 / 0 / 5 after the F-12 fix, 319 / 0 / 5 after F-13, 311 / 0 / 5 after F-06, 311 / 0 / 6 before it; baseline 72; 305 / 0 / 8 after the F-01/F-08/F-10 fix, 307 / 0 / 7 after the F-03 fix on top, 311 / 0 / 6 after the F-02 fix on top) |
| `npm run lint` | ok |
| `npx vitest run` | 175 tests: 175 passed, no expected fail left after the F-09 fix (165 tests: 164 passed, 1 expected fail before it) |
| `npx playwright test` | 184 tests x 2 projects (iPad portrait + landscape) = 368 runs after the F-17 fix: 353 passed, 15 skipped (4 new F-17 tests in transfer, receive and adjust); 180 tests x 2 projects = 360 runs after the F-11 fix: 345 passed (no expected failures left), 15 skipped (horizontal-scroll check in landscape), on WebKit (second run; see Flake watch); 186 tests and 357 passed (incl. 12 expected F-11 failures) before it |
| `npm run build` | ok |

After the fix of F-01, F-08 and F-10 (`fix/F-01-F-10-F-08-import-errors`): test:sql 305 passed, 0 failed, 8 known (F-01 closed, new F-12; +10 checks for readable import errors); lint ok; vitest 165 tests: 164 passed, 1 expected fail (F-09 only); Playwright 187 tests x 2 projects = 374 runs: 359 passed (incl. the 14 expected failures for F-02 and F-11) + 15 skipped, run on Chromium with the iPad viewports because WebKit was not installed in that container (run it once on WebKit before merging); build ok. New E2E: settings.spec "F-08: a quantity above 2147483647 and a price above 9999999999.99 are listed as skipped rows; the other rows import"; the L1 test now fails batch 2 with "Add quantity" onto an item near the limit.

CI: `.github/workflows/test.yml` runs SQL, types, unit and build on every pull request; Playwright runs only from "Run workflow" (`workflow_dispatch`).

Flake watch: under 4 local WebKit workers on Windows, three one-off failures were seen and didn't repeat on reruns: add-item "Save & add another" (landscape), ux "no native select" on the item sheet, and one WebKit worker crash. If one recurs in CI, open the trace from the uploaded `playwright-report` artifact before changing the test.

Seen on 2026-12-02 (F-06 branch, four full runs while a game was using the CPU, one different failure in each; 357 passed / 0 failed once it was closed):
- add-item "required fields: nothing is saved without a quantity of at least 1": the second Save shows no toast. Also fails on unchanged `main` (4 of 120). With a wait for the "New item: ..." panel before Save: 60 of 60 passed. Likely cause, not proven: the item lookup finishes during the click and moves the button. If so, a real tap on Save can be lost too.
- add-item "a new item is created ...": the typed supplier note was saved as "Supplier delivery" (once; 20 of 20 alone). See F-15 in `docs/TEST-FINDINGS.md`.
- add-item "Save & add another ..." (F-04 branch, machine idle): the typed quantity was empty when Save was tapped; no request was sent. See F-15.
- ux "dark mode" on the item sheet (portrait): the click on the stock list item timed out, in two full runs, the second with the machine idle (F-12 branch), so it is NOT load. Passed 12 of 12 and 120 + 120 runs of the dark mode checks alone, and 240 on `main`. Cause unknown; the trace was not kept.
- ux "interactive elements are at least 48x48 px" on the item sheet (F-11 branch, first full run, portrait): the same step failed (click on the stock list item, 60 s). Trace: the search text was typed 300 ms after the page loaded, the box was empty afterwards, and both `search_items` requests carried an empty search. Likely cause, not proven: on mount the stock page restores the last search in an effect (`setSearchText(s.search ?? '')`, `src/app/page.tsx`), and text typed just before that effect runs is wiped. This would also explain the dark mode failures above. Not part of F-11; not fixed. See F-16 in `docs/TEST-FINDINGS.md`.
- settings CSV import ("Can't reach the database"; 30 of 30 alone): most likely the load.

SQL: `created` in the F-02 check "resend for an existing item says created false" once came back true (1 run in about 20). PGlite's `now()` moves in milliseconds (1,866 of 2,000 consecutive pairs were equal), so the item and the delivery can share a `created_at`. Real Postgres has microseconds. The test now pauses 5 ms.

### After the F-02 fix (branch `fix/F-02-supplier-retry-reply`, 2026-12-01, merged with main: F-01/F-08/F-10 and F-03 fixes)

| Suite | Result |
|-------|--------|
| `npm run test:sql` | 311 passed, 0 failed, 6 known findings (main was 307 / 0 / 7; F-02 is now 4 ordinary checks, no longer known; runs `0001` to `0004`, each twice) |
| `npm run lint` | ok |
| `npx vitest run` | 165 tests: 164 passed, 1 expected fail (F-09) |
| `npx playwright test` | 186 tests x 2 projects = 372 runs (main had 187: the "L2 current behaviour" test that recorded the bug was removed). Run on **Chromium with the iPad viewports** (WebKit is not installed in the cloud container): 357 passed (incl. the 12 expected F-11 failures), 15 skipped, 0 failed. In the first run `stock.spec` "quantity sorts also order the unfiltered seeded list" failed once (portrait); it passed 3/3 with `--repeat-each=3` on its own and in a second full run: the same Chromium flake seen before this fix, recheck on WebKit |
| `npm run build` | ok |

### Fix stack of 2026-12-02 (Windows, WebKit, 4 workers, machine idle)

| Branch | `test:sql` | Vitest | Playwright | lint, build |
|--------|------------|--------|------------|-------------|
| `fix/F-06-item-edit-type` | 311 passed, 0 failed, 5 known | 164 passed, 1 expected fail | 357 passed (incl. 12 expected F-11 failures), 15 skipped, 0 failed | ok |
| `fix/F-13-nan-prices` | 319 passed, 0 failed, 5 known | 164 passed, 1 expected fail | 357 passed (incl. 12 expected F-11 failures), 15 skipped, 0 failed | ok |
| `fix/F-12-movement-total` | 328 passed, 0 failed, 5 known (F-14 added) | 164 passed, 1 expected fail | 357 passed (incl. 12 expected F-11 failures), 15 skipped, 0 failed (second run; see Flake watch) | ok |
| `fix/F-04-client-ref-reuse` | 341 passed, 0 failed, 2 known (F-05, F-14) | 164 passed, 1 expected fail | 357 passed (incl. 12 expected F-11 failures), 15 skipped, 0 failed (third run; see Flake watch) | ok |
| `fix/F-11-tap-targets` | 341 passed, 0 failed, 2 known (F-05, F-14) | 164 passed, 1 expected fail | 345 passed (no expected failures left; 180 tests x 2 = 360 runs), 15 skipped, 0 failed (second run; see Flake watch) | ok |
| `fix/F-09-round2` | 341 passed, 0 failed, 2 known (F-05, F-14) | 175 passed, no expected fail left | 345 passed (180 tests x 2 = 360 runs), 15 skipped, 0 failed (first run) | ok |
| `fix/F-18-shop-switch-names` (2026-12-04) | 341 passed, 0 failed, 2 known (F-05, F-14) | 175 passed | 347 passed (181 tests x 2 = 362 runs; +1 F-18 test), 15 skipped, 0 failed (first run, 3.0m; demo server on port 8789) | ok |
| `fix/F-17-stale-review-toast` (2026-12-04) | 341 passed, 0 failed, 2 known (F-05, F-14) | 175 passed | 353 passed (184 tests x 2 = 368 runs; 4 new F-17 tests), 15 skipped, 0 failed (first run) | ok |
