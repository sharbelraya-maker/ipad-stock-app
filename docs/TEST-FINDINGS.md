# Test findings

Found by the test pass of 2026-11-30 / 12-01 (branch `test/coverage`, tasks T1–T5 in `docs/TEST-HANDOFF.md`). **Fixed findings are marked Fixed with their branch (F-01, F-02, F-03, F-04, F-06, F-07, F-08, F-09, F-10, F-11, F-12, F-13, F-17, F-18); everything else is still open.** Each open finding has a test marked as known: `KNOWN F-xx` in `npm run test:sql`, `it.fails` in Vitest, `test.fail` in Playwright. These don't fail the suite and flip to an "unexpected pass" once the app is corrected. Severity: CRITICAL, MAJOR, MINOR, NIT. Fix only finding IDs the owner has approved, with `/fix-bug <ID>`.

## Summary by severity

| Severity | Findings |
|----------|----------|
| CRITICAL | none |
| MAJOR | none open. F-02 (L2) is **Fixed** (branch `fix/F-02-supplier-retry-reply`, migration `0004_supplier_retry_reply.sql`) |
| MINOR | ~~F-01 (L1/L6) raw Postgres errors from `import_items`~~ **Fixed** · ~~F-03 (L3) transfers to a deactivated shop accepted~~ **Fixed** · F-05 (L4) any date accepted (owner decision) · ~~F-06 `create_movement` accepts ITEM_EDIT~~ **Fixed** · ~~F-08 (L1) CSV sends quantities/prices the DB can't hold~~ **Fixed** · ~~F-09 `round2(1.005)` ≠ DB rounding~~ **Fixed** · ~~F-10 (L6) `toAppError` shows raw Postgres text~~ **Fixed** · ~~F-11 tap targets under 48 px~~ **Fixed** · ~~F-12 a movement over 2,147,483,647 pieces overflows `total_qty`~~ **Fixed** · ~~F-13 `NaN` prices are stored~~ **Fixed** · F-14 a movement worth over 999,999,999,999.99 overflows `total_cost` / `total_selling` · F-15 (candidate) Add item: typed text or a tap on Save is sometimes lost · F-16 (candidate) stock list: search text typed right after the page opens is sometimes wiped |
| NIT | ~~F-04 (L5) `client_ref` reused across functions~~ **Fixed** · ~~F-07 `npm audit` high in dev-only `sharp`~~ **Fixed** · ~~F-17 an error toast from the edit screen stays up on Review after the problem is fixed~~ **Fixed** · ~~F-18 Settings: every shop's switch is named only "Active" / "Inactive", not the shop~~ **Fixed** · F-19 Settings: every shop's Rename button is named only "Rename", not the shop |

## Leads

| Lead | Status | Finding | Notes |
|------|--------|---------|-------|
| L1 CSV partial import / raw errors | confirmed (DB and client side), MINOR; raw text and client limits **fixed** (F-01, F-08), partial import by batch stays by design | F-01, F-08 | The RPC is atomic per call: one bad row rolls the whole batch back (asserted with counts). Batches 1..N-1 staying saved is confirmed by E2E (T4 fix round, see below) and the UI does tell the user: the error toast says "Parts already imported are saved" and how to resume, and the green "Imported: N new items" line shows what was saved. What was wrong: raw Postgres text reached the user (fixed, F-01 / F-10). E2E `tests/e2e/settings.spec.ts` "L1: a failing batch 2 rolls back that batch only; the 500 rows of batch 1 stay saved and the toast says so in plain words": 503-row CSV in "Add quantity" mode where batch 2 holds a row that pushes an existing item (2,000,000,000 on hand) past the integer limit (the original trigger, a 3000000000 quantity, is now caught by the preview, F-08) -> partial commit confirmed: all 500 batch-1 items exist with stock 1, none of the 3 batch-2 items exist (the valid rows of that batch rolled back with the bad one), the toast reads "A number is too large..." with no raw text. Severity stays MINOR: no wrong stock, the owner is told, and resuming with "Skip existing" is possible; but the file is half imported. Client side (T2): `parseQty` and the CSV row validation let a huge number through; fixed, see F-08 |
| L2 Add item toast on retry | confirmed, MAJOR (silent wrong stock on screen), **Fixed** in `fix/F-02-supplier-retry-reply` | F-02 | E2E (T4): after a save whose answer is lost, changing the qty 4 -> 9 and saving again shows "Added 9 pcs to X (now 9)" in the toast and "+9 · now 9" in Saved just now, while the database holds 4 (one movement, the item screen says 4). Rule 5 itself holds: nothing is saved twice |
| L3 Deactivated shops | confirmed, MINOR, fixed | F-03 | TRANSFER_OUT refused (0003); RECEIVE_BACK still allowed |
| L4 Dates | confirmed, MINOR (owner decision) | F-05 | |
| L5 `client_ref` across functions | confirmed, NIT, **fixed** | F-04 | Refused by 0008 |
| L6 Raw Postgres messages | confirmed, MINOR; **fixed** | F-01, F-10 | Was: `toAppError` passed 23514 through as raw text and showed any other unmapped error (22003 overflow, 22P02, unknown) as is. Now fixed: `tests/unit/errors.test.ts` "L6 / F-10: no raw Postgres text for ..." (6 cases) and the E2E toast check in the L1 test. Network, 23505 (items, shops), 23503 and sign-out were mapped properly before and still are |

## Findings

### F-01 (L1, L6): import_items returns raw Postgres errors
- **Status: Fixed** on branch `fix/F-01-F-10-F-08-import-errors` (see `docs/TROUBLESHOOTING.md`). The text below is the original report (steps, expected, actual); the tests named under it are the current ones and now pass as normal tests.
- Severity: MINOR
- Steps: call `import_items` with a row whose `cost_price` or `selling_price` is negative, whose `qty` is 3000000000 or 1.5, whose price is 99999999999, or whose price/qty is an empty string `""` (not null).
- Expected: a readable message for the user, like the other functions give ("Prices cannot be negative.", "Quantity for ... must be more than 0.").
- Actual: `new row for relation "items" violates check constraint "items_cost_price_check"`, `value "3000000000" is out of range for type integer`, `invalid input syntax for type integer: "1.5"`, `numeric field overflow`, `invalid input syntax for type numeric: ""`. The whole batch is rolled back (good), but a user importing 1,200 rows sees the raw text and the earlier 500-row batches are already saved (the toast explains how to resume with "Skip existing").
- Suggested fix: validate in `import_items` (negative price, qty limit, non-integers) and raise a message naming the row's code and colour, or return the bad rows instead of failing. Also map unknown PG errors in `toAppError`.
- E2E evidence of the partial commit (L1): `tests/e2e/settings.spec.ts` "L1: a failing batch 2 rolls back that batch only; the 500 rows of batch 1 stay saved and the toast says so in plain words" (passes: batch 1 saved, batch 2 not, a plain-words toast and the result line tell the user).
- Tests (now normal checks): `tests/sql/import.mjs` "R4/F-01: a negative price refuses the batch with a readable message naming the item", "L1/F-01: a 3-billion qty is refused with a readable message naming the item", and the checks for a fractional qty, too-large cost or selling price, negative selling price, text price or qty and empty strings. Atomicity: "R4: the whole batch rolled back" and "R4/F-01: none of the refused rows was saved".

### F-02 (L2, DB side): the "repeated" reply of receive_from_supplier describes the retry, not the saved delivery
- Status: **Fixed** on branch `fix/F-02-supplier-retry-reply` (migration `0004_supplier_retry_reply.sql`, Add item screen); see `docs/TROUBLESHOOTING.md`. The tests below are now normal tests (the "current behaviour" E2E that recorded the wrong text was removed).
- Severity: MAJOR (a wrong number reaches the user on screen; stock itself stays right)
- Steps: `receive_from_supplier('X', 'red', ..., 4 pieces, ref)` saves 4 (qty_after 4). Send it again with the same ref and 9 pieces.
- Expected: `repeated: true` with the saved result: `qty_after = 4`, `created = true` (the first call created the item).
- Actual: `repeated: true` but `qty_after = qty_before + 9 = 9` and `created = false`. Stock on hand stays 4 (rule 5 holds).
- E2E evidence (T4, L2 confirmed): the first Save is held so the server saves it (qty 4) and the browser gets no answer: red "Can't reach the database" toast, the entry stays. The owner changes the quantity to 9 and saves again with the same `clientRef`. The server returns `repeated: true` with `qty_after = 0 + 9`. The toast reads "Added 9 pcs to <code> - black (now 9)" and Saved just now shows "+9 · now 9". Database: qty_on_hand 4, one STOCK_IN line (4, before 0, after 4); the item screen shows On hand 4. So the owner is told 9 are in stock when 4 are.
- Suggested fix (app and DB): on a repeat, return the saved line's quantity, qty_after and `created` from the first call; the screen should show those, or say "already saved: 4 pcs", instead of the form's quantity.
- Test (now ordinary checks, no longer known): `tests/sql/idempotency.mjs` "L2 (DB side): the \"repeated\" reply describes the saved delivery", "F-02: the repeated reply carries the saved line", "F-02: resend for an existing item says created false ...", "F-02: resend with a changed code names the saved item ...". E2E: `tests/e2e/resilience.spec.ts` "L2: after a retry the screen shows the stock that was really saved" (toast "Already saved: 4 pcs ... (now 4)", list "+4 · now 4", one line 4/0/4, item screen 4). The old "L2 current behaviour" E2E was removed; its database assertions moved into the test above.

### F-03 (L3): transfers to a deactivated shop are accepted
- **Status: Fixed** on branch `fix/F-03-inactive-shop-transfer` (migration `0003_transfer_out_active_shop.sql`; see `docs/TROUBLESHOOTING.md`). TRANSFER_OUT to a deactivated shop is refused; RECEIVE_BACK stays allowed, owner to confirm. The text below is the original finding.
- Severity: MINOR
- Steps: deactivate a shop (`update shops set active = false`), then `create_movement('TRANSFER_OUT', shop, ...)` or `RECEIVE_BACK`.
- Expected: new transfers to a deactivated shop are refused.
- Actual: both are saved and stock changes. Only the UI hides deactivated shops, so a stale open screen can still send to one.
- Suggested fix: in `create_movement`, require `shops.active` for TRANSFER_OUT (new migration `0002_*.sql`). Ask the owner whether RECEIVE_BACK from an inactive shop must stay allowed.
- Test: `tests/sql/shops.mjs` "F-03 / L3: ..." (3 normal checks now; they were KNOWN F-03 before the fix).

### F-04 (L5): a client_ref used by one function swallows a different call in another
- **Status: Fixed** on branch `fix/F-04-client-ref-reuse` (migration `0008_client_ref_one_use.sql`; see `docs/TROUBLESHOOTING.md`). The text below is the original report.
- Severity: NIT (only if the client reuses a ref across screens)
- Steps: `create_movement(..., ref)`, then `receive_from_supplier(..., ref)` for a different item. Also `receive_from_supplier` then `create_movement`, and `edit_item` then `create_movement`, with the same ref.
- Expected: the second call does not report success for something it didn't save.
- Actual: the second call returns the first movement (`repeated: true`) and saves nothing; no error is shown.
- Note (after F-02): the `receive_from_supplier` repeat reply is now built from the first saved line, so with a ref used by `create_movement` (several lines) it describes an arbitrary line of that movement (`limit 1`, no order), and with a ref used by `edit_item` it says quantity 0.
- Suggested fix: on a repeat, check that type and item match the request, otherwise raise an error. The client makes a fresh ref per form, so this is low risk today.
- Tests (now normal): `tests/sql/idempotency.mjs` "L5 / F-04: ..." (12 refusals: every direction between `create_movement`, `receive_from_supplier` and `edit_item`, another type of the same function, and rows saved before 0008; none saved anything) and "R5 / F-04: ..." (resends of rows saved before 0008, and the lock an overlapping resend waits on). The "current behaviour" checks were removed.

### F-05 (L4): any movement date is accepted
- Severity: MINOR (needs the owner's decision on the intended rule)
- Steps: `create_movement(..., '2099-12-31', ...)` and `'1900-01-01'`; same through `receive_from_supplier` and `edit_item`.
- Expected: unknown; README and CLAUDE.md state no date rule. A future or very old date is most likely a typo.
- Actual: all accepted and stock applies. History sorts by that date, so a 2099 movement stays on top of History.
- Suggested fix: decide the rule with the owner (for example not after today, not before 2000) and enforce it in the functions, or only warn in the UI.
- Test: `tests/sql/dates.mjs` "L4 current behaviour: ..." (asserts today's behaviour) and "L4: a future or implausibly old movement date is refused" (KNOWN F-05; the expectation is a proposal).

### F-06: create_movement accepts type ITEM_EDIT and moves stock
- **Status: Fixed** on branch `fix/F-06-item-edit-type` (migration `0005_create_movement_no_item_edit.sql`; see `docs/TROUBLESHOOTING.md`). The text below is the original report.
- Severity: MINOR (not reachable from the UI; needs a signed-in user calling the API directly)
- Steps: as a signed-in user, `select create_movement('ITEM_EDIT', null, null, 'x', '[{"item_id": "<id>", "quantity": 5}]')`.
- Expected: refused. Rule 8: ITEM_EDIT never moves stock and can't be voided; only `edit_item` makes one.
- Actual: saved as an ITEM_EDIT movement that adds 5 pieces (treated like a stock-in). `void_movement` refuses it, so that stock can only be corrected with another movement. `stock_integrity_issues()` stays clean because it counts the line.
- Suggested fix: in `create_movement` allow only the four stock types, in a `0002_*.sql`.
- Tests (now normal): `tests/sql/rules.mjs` "R8 / F-06: create_movement refuses type ITEM_EDIT with a readable message and moves no stock" and "R4 / F-06: the refused ITEM_EDIT left no movement".

### F-07: `npm audit` reports 1 high in the `sharp` dev dependency
- **Status: Fixed** on branch `fix/F-07-sharp-audit` (see `docs/TROUBLESHOOTING.md`). The text below is the original report.
- Severity: NIT
- Steps: `npm audit` (sharp 0.34.5; libvips, libheif and librsvg advisories; the fix is sharp 0.35.6, a breaking change).
- Check of the "dev only" claim: `sharp` is in `devDependencies` and is imported only by `scripts/make-icons.mjs` (`npm run icons`), which renders the app's own SVG to PNG icons. Nothing in `src/` imports it, it isn't in the static export, and no untrusted images go through it. No runtime exposure.
- Expected: a clean audit. Actual: 1 high (pre-existing, recorded in T0).
- Suggested fix: bump `sharp` when convenient and re-run `npm run icons`, or accept it. Not worth a dependency change during the test pass.
- Test: out of test scope (tooling / `npm audit`).

### F-08 (L1, client side): the CSV import sends quantities and prices the database cannot hold
- **Status: Fixed** on branch `fix/F-01-F-10-F-08-import-errors` (see `docs/TROUBLESHOOTING.md`). The text below is the original report (steps, expected, actual); the tests named under it are the current ones and now pass as normal tests.
- Severity: MINOR (same effect as F-01; the owner sees raw text and earlier 500-row batches stay saved)
- Steps: import a CSV with a quantity of 3000000000 (or two rows of 2000000000 for the same code + colour, which are merged to 4000000000), or a price of 99999999999.
- Expected: the row is listed under "Rows that will be skipped" with a reason, like a negative price is.
- Actual: `parseQty("3000000000")` returns 3000000000 and `prepareRows` accepts it as a valid row; merging adds quantities with no limit; prices are not range-checked. `import_items` then fails with a raw out-of-range message (F-01) and rolls back that batch.
- Suggested fix: in `src/lib/csv.ts` mark a row invalid when qty (also after merging) is above 2147483647 or a price is above 9999999999.99. Optionally also cap in `parseQty`.
- Tests (now normal): `tests/unit/format.test.ts` "L1 / F-08: a quantity above the 32-bit integer limit is refused ..." and the six `tests/unit/csv.test.ts` "L1 / F-08: ..." tests. End to end: `tests/e2e/settings.spec.ts` "F-08: a quantity above 2147483647 and a price above 9999999999.99 are listed as skipped rows; the other rows import".

### F-09: round2 rounds 1.005 to 1.00, the database to 1.01
- **Status: Fixed** on branch `fix/F-09-round2` (see `docs/TROUBLESHOOTING.md`). The text below is the original report.
- Severity: MINOR (one cent on a CSV price typed with 3 decimals)
- Steps: `round2(1.005)`. The CSV import rounds prices with it before sending them.
- Expected: 1.01, as the database rounds (rule 12; the SQL checks assert prices are rounded as decimals).
- Actual: 1 (the float 1.005 is 1.00499999...). 2.675 happens to give 2.68, so only some half cases are off.
- Suggested fix: round on the decimal string, or send the raw value and let `numeric(12,2)` round it.
- Tests (now normal): `tests/unit/format.test.ts` "R12 / F-09: round2(...) = ... like the database" and the two "F-09: ..." tests (exponent form, NaN and Infinity); `tests/unit/csv.test.ts` "R12 / F-09: a price typed 1.005 is sent as 1.01 ..." and "L1 / F-09: a price too large to be a finite number ...".

### F-10 (L6): toAppError shows raw Postgres text for unmapped errors
- **Status: Fixed** on branch `fix/F-01-F-10-F-08-import-errors` (see `docs/TROUBLESHOOTING.md`). The text below is the original report (steps, expected, actual); the tests named under it are the current ones and now pass as normal tests.
- Severity: MINOR
- Steps: pass `toAppError` an error with code 23514 (`new row for relation "items" violates check constraint...`), 22003 (`value "3000000000" is out of range for type integer`, `numeric field overflow`), 22P02 (`invalid input syntax for type numeric: ""`) or an unknown code. Also an error object with no `message`.
- Expected: a readable sentence, never table, constraint or type names.
- Actual: the message is shown as is (23514 is passed through on purpose, for messages the app raises itself, but the same code is used by table check constraints). An object without a message shows "[object Object]" instead of "Something went wrong.".
- Suggested fix: map 23514, 22003 and 22P02 to readable text; show the original message only for the app's own codes (P0001, 22023, 42501, 23505 "already exists"); fall back to "Something went wrong." when there is no string message.
- Tests (now normal): `tests/unit/errors.test.ts` "L6 / F-10: an error object without a message shows "Something went wrong."" and "L6 / F-10: no raw Postgres text for ..." (6 cases), plus a check that Supabase auth errors keep their message.

### F-11: some tap targets are smaller than 48 px
- **Status: Fixed** on branch `fix/F-11-tap-targets` (see `docs/TROUBLESHOOTING.md`). The text below is the original report.
- Severity: MINOR (all are reachable and usable; they are just small for a finger on an iPad)
- Steps: open each screen below in iPad portrait or landscape and measure the control (the T5 check uses 48 px, with 0.5 px tolerance).
- Expected: every interactive element is at least 48 x 48 CSS px.
- Actual (same in both orientations):
  - Stock list (/) and the item sheet after typing a search: `button.absolute.right-2` "Clear search" is 42.5 x 42.5.
  - Transfer out, with the shop list open: the dropdown's search box `input.field.!min-h-[44px]` "Filter options" is 44 high.
  - Adjust (empty and with a line): the two toggle buttons `button.min-h-[44px].rounded-lg` "Count (quantity)" (154.6 x 44) and "Item details" (119.8 x 44).
  - Settings: every shop's `button.btn.btn-ghost` "Rename" is 107.8 x 40 (one per shop).
- Suggested fix: raise these to `min-h-[48px]` (and the Clear search button to 48 x 48, adding padding around the icon); `.btn` elsewhere already meets 48.
- Test (now normal): `tests/e2e/ux.spec.ts` "UX: interactive elements are at least 48x48 px" for those 6 screens. The 6 "UX: current behaviour (F-11)" tests that pinned the known offenders were removed with the fix.
- Not covered by the finding or the fix (no tap-target check opens these states): see "Not covered" in the F-11 entry of `docs/TROUBLESHOOTING.md`.

### F-12: a movement whose lines add up past 2,147,483,647 pieces fails with `integer out of range`
- **Status: Fixed** on branch `fix/F-12-movement-total` (migration `0007_movement_total_limit.sql`; see `docs/TROUBLESHOOTING.md`). The text below is the original report.
- Severity: MINOR (needs more than two billion pieces in one movement or one 500-row CSV batch; found while testing the F-08 fix)
- Steps: `import_items` with two valid rows, quantity 2147483647 and quantity 5 (also reachable with `create_movement`).
- Expected: refused with a readable message, or saved.
- Actual: `integer out of range`, caused by `movements.total_qty integer` (and `v_total_qty integer` in `create_movement`). Each line is valid and every single item is within its limit, so the CSV preview cannot flag it. Since F-10 the owner sees "A number is too large. Check the quantities and prices and try again." instead of raw text; the whole batch rolls back (all-or-nothing holds).
- Suggested fix: make `total_qty` and the running total `bigint` in a `0003_*.sql`, or refuse such a movement with a readable message. Ask the owner whether this can ever happen in practice.
- Tests (now normal): `tests/sql/import.mjs` "F-12: a batch whose rows add up past 2147483647 pieces is refused with a readable message", plus `create_movement` with two items, the same item twice, a count (ADJUSTMENT), and a total of exactly 2147483647, which is still saved.

### F-13 (found by the reviewer of the F-01/F-08/F-10 fix): a price of `NaN` is stored
- **Status: Fixed** on branch `fix/F-13-nan-prices` (migration `0006_no_nan_prices.sql`; see `docs/TROUBLESHOOTING.md`). The text below is the original report.
- Severity: MINOR (needs a signed-in user calling the API directly; not reachable from the UI)
- Steps: `select public.create_item('NAN1', 'red', '', 'NaN', 'NaN', 1, null)` (also `receive_from_supplier`, `edit_item`).
- Expected: refused, like a negative price (rule 12: money is exact decimals).
- Actual: Postgres accepts `'NaN'::numeric` and the `price >= 0` check lets it through, so NaN prices are stored. `import_items` now refuses it (0002 only accepts digits), the other functions do not.
- Suggested fix: refuse `NaN` in each write function (or add `check (cost_price = cost_price)` style constraints) in a `0003_*.sql`.
- Tests: `tests/sql/rules.mjs` "R12 / F-13: ... refuses a NaN price" (6 checks: both prices in each of the 3 functions), "R4 / F-13: the refused NaN prices changed no stock or price and saved no item or movement" and "R12 / F-13: no item holds a NaN price".

### F-14 (found by the reviewer of the F-12 fix): a movement worth 1,000,000,000,000.00 or more fails with `numeric field overflow`
- Severity: MINOR (needs a movement worth a trillion dollars; found by reading, then reproduced)
- Steps: an item with cost 9999999999.99, then `create_movement('STOCK_IN', ...)` with quantity 200.
- Expected: refused with a readable message, or saved.
- Actual: `numeric field overflow`, because `movements.total_cost` and `total_selling` are `numeric(14,2)`. The app shows "A number is too large. Check the quantities and prices and try again." (F-10). Nothing is saved (all-or-nothing holds).
- Suggested fix: check the running totals in `create_movement` as F-12 does for the quantity, in a new migration.
- Test: `tests/sql/import.mjs` "F-14: a movement whose value is past 999,999,999,999.99 is refused with a readable message" (KNOWN F-14).

### F-15 (candidate): Add item sometimes loses typed text, or a tap on Save
- Severity: to be decided (no wrong stock seen: an empty quantity is refused; a lost note is saved as "Supplier delivery"). The cause is not proven, and it may be a test-tool effect.
- Steps (seen in full Playwright runs, WebKit, iPad portrait, 2026-12-02): fill the Add item form quickly and press Save.
- Expected: every typed value is kept and one tap saves.
- Actual, three different symptoms:
  - `add-item.spec.ts` "Save & add another ...": the quantity "3" was typed and the box was empty when Save was tapped, so the form showed "Enter how many arrived (1 or more)". The trace has no `receive_from_supplier` request, so the database was not involved. Seen once.
  - `add-item.spec.ts` "a new item is created ...": the typed supplier note was saved as "Supplier delivery". Seen once.
  - `add-item.spec.ts` "required fields ...": the second Save shows no error toast. Also on unchanged `main` (4 of 120 runs). With a wait for the "New item: ..." panel before Save: 60 of 60 passed.
- Likely link, not proven: all three happen around the moment the code + colour lookup (`findItem`, 300 ms after typing) finishes and the form re-renders (`src/app/add/page.tsx`).
- Suggested next step: reproduce by hand on an iPad and by slowing the lookup in a test, then decide.
- Test: none yet that fails every time.

### F-16 (candidate): search text typed right after the stock list opens is sometimes wiped
- Severity: to be decided (no stock is touched; the owner sees the full list and an empty box). The cause is not proven, and only a test typed fast enough so far.
- Steps (seen once in a full Playwright run, WebKit, iPad portrait, 2026-12-02): open the stock list and type in the search box at once (about 0.3 s after load).
- Expected: the typed text stays and the list is filtered.
- Actual: the box ends up empty, the full list shows, and both `search_items` requests carry no search text (trace). The test then waited 60 s for an item that was not on the first page.
- Likely cause, not proven: the stock page restores the last search in an effect on mount (`setSearchText(s.search ?? '')`, `src/app/page.tsx`), which overwrites text typed just before it runs.
- Suggested next step: reproduce with a test that types before the effect runs, then decide.
- Test: none yet that fails every time. See Flake watch in `docs/TESTING.md`.

### F-17: an error toast from the edit screen stays up on the Review screen after the problem is fixed
- **Status: Fixed** on branch `fix/F-17-stale-review-toast` (see `docs/TROUBLESHOOTING.md`). The text below is the original report. Tests (normal tests): `tests/e2e/transfer.spec.ts` "F-17: once the line is fixed, Review opens without the old "Only 20 on hand" error toast", `tests/e2e/receive.spec.ts` "F-17: once the quantity is fixed, Review opens without the old "Enter a quantity" error toast", `tests/e2e/adjust.spec.ts` "F-17: once the count is entered, Review opens without the old "Enter the counted quantity" error toast", and `tests/e2e/transfer.spec.ts` "F-17: the "no longer exist" error raised as Review opens still shows on the Review screen" (the error that belongs on Review is not dismissed).
- Severity: NIT (nothing wrong is saved; the Review screen itself shows the right numbers, but the red toast beside it says the opposite for a few seconds)
- Found: hands-on walkthrough of `main` (a23fddb) on the demo, iPad portrait 768 x 1024, 2026-12-04.
- Steps (Transfer out): pick a shop, add an item with 20 on hand, type 25, tap Review. The row turns red with "Only 20 on hand" and an error toast shows the same text. Change the quantity to 5 and tap Review at once.
- Expected: the Review screen opens with no error, since the movement is now valid.
- Actual: the Review screen (20 → 15, Confirm transfer enabled) opens with the red toast "Only 20 on hand" still at the bottom. Same on Adjust: tap Review with an empty count ("Enter the counted quantity"), type 16, tap Review: the review of -1 opens under the old "Enter the counted quantity" toast. It goes away by itself after 8 s or when dismissed.
- Cause: error toasts stay up for 8 s (`src/components/Feedback.tsx:37`, `kind === 'error' ? 8000 : 3500`), and `MovementEditor` moves to the Review step (`src/components/MovementEditor.tsx:173`, `setStep('review')`) without clearing the toasts raised by the earlier failed Review tap (`:159`). Every screen built on MovementEditor is affected (Transfer out, Receive back, Adjust count).
- Suggested fix: clear (or replace) the editor's error toasts when the Review step opens, e.g. a `toast.dismissErrors()` in `Feedback.tsx` called before `setStep('review')`.
- Test: none yet. A Playwright check would trigger the error, fix the line, open Review and assert no error toast (`role="status"` with the error text) is visible.

### F-18: in Settings, every shop's Active switch is named only "Active" or "Inactive"
- **Status: Fixed** on branch `fix/F-18-shop-switch-names` (see `docs/TROUBLESHOOTING.md`). The text below is the original report; the test is now `tests/e2e/settings.spec.ts` "F-18: each shop switch is named after its own shop, so a screen reader can tell them apart".
- Severity: NIT (accessibility only: the switches work and the shop name is next to each one on screen)
- Found: hands-on walkthrough of `main` (a23fddb), 2026-12-04, reading the accessibility tree of Settings.
- Steps: open Settings with several shops and read the switches with VoiceOver (or any accessibility tree).
- Expected: each switch says which shop it turns on or off, e.g. "Test Shop Mall, active".
- Actual: every switch has the accessible name "Active" (or "Inactive"), taken from its visible text, so a screen-reader user hears a list of identical "Active, switch, on" with no shop. The T5 accessible-name check passes because the name is not empty; it does not check that names are distinct.
- Cause: `src/app/settings/page.tsx:118` passes `label={s.active ? 'Active' : 'Inactive'}` to `Toggle` (`src/components/Common.tsx:117`), which has no way to set an `aria-label`.
- Suggested fix: give `Toggle` an optional `ariaLabel` and pass `` `${s.name}, active` `` from Settings (the visible text can stay "Active").
- Test: none yet. A `ux.spec.ts` check could assert that the switches in the Settings shop list have distinct accessible names that contain the shop name.

### F-19 (found by the reviewer of the F-18 fix): in Settings, every shop's Rename button is named only "Rename"
- Severity: NIT (accessibility only: the buttons work and the shop name is next to each one on screen)
- Found: review of `fix/F-18-shop-switch-names`, 2026-12-04, reading `src/app/settings/page.tsx`.
- Steps: open Settings with several shops and read the Rename buttons with VoiceOver (or any accessibility tree).
- Expected: each Rename button says which shop it renames, e.g. "Rename Test Shop Mall".
- Actual: every button has the accessible name "Rename", taken from its visible text, so a screen-reader user hears a list of identical "Rename, button" with no shop. Same kind of problem as F-18; the T5 accessible-name check passes because the name is not empty.
- Cause: `src/app/settings/page.tsx:114-115`: the button holds only the edit icon and the text "Rename", with no `aria-label`.
- Suggested fix: add `` aria-label={`Rename ${s.name}`} `` to that button (the visible text can stay "Rename"). Tests that find it inside the shop row by `{ name: 'Rename' }` still match, since that is a substring match.
- Test: none yet. A `settings.spec.ts` check could create two shops and assert that each Rename button's accessible name contains its own shop's name and not the other's.

## Checked and fine (no finding)
- UX (T5), no finding on any of the 15 screen states (every route plus the item sheet, the open shop and Type lists, the item picker results and screens with lines): qty and price inputs have inputmode numeric or decimal; no horizontal scroll in portrait; no native `<select>`; every button, link and input has an accessible name (not always a distinct one, see F-19); dark mode loads with no console errors and a darker background than light mode. The checks are proven by a self-test that injects a bad element for each check.
- Voids of STOCK_IN, RECEIVE_BACK, TRANSFER_OUT and ADJUSTMENT (both directions) restore stock and leave integrity clean; a void after a price change keeps the snapshot prices.
- `import_items`: blank or null prices import as 0.00; a negative qty becomes 0; `skip` with `p_update_prices` updates prices and not stock; duplicates in one batch merge.
- `edit_item` repeated with the same ref logs once. Backup log rules, RLS, column grants (`shops.owner_id`) and `restore_finish` (service role only) hold.
- `_`, `%`, `\` and quotes in search text are literal; limits and offsets are clamped (search 1..500, history 1..200, offset at least 0).

- Unit (T2): `parseMoney` ("1,234.50", "$12", decimal comma, "-1" kept negative, "1e3" refused), `todayISO`/`daysSince`/`formatDate`, `describeChanges`/`changesSummary`, `toCSV`, `newId`, local-storage helpers; `toAppError` maps network, 23505 (items, shops), 23503, sign-out, P0001 and 22023 correctly; CSV column guessing, validation reasons and line numbers, "Color when empty", merging, BOM, ";" and CRLF files, Arabic and accented text.
- E2E (T3), no finding: login (good and bad password), stock list (search by code, "code - colour" and description; colour filter; every sort; infinite scroll past 60; totals follow the filter), Add item (new, existing with "In stock now X → after saving Y" and prefilled prices, prices replaced, "Save & add another"), Transfer out and Receive back (shop required, over-stock blocked on Review, also when stock drops while the list is open), Adjust (count difference, reason required, item edit logged old → new with stock unchanged), History (filters, void restores stock, double void refused, void into negative refused), Item screen, Settings (shops, CSV import counts, Stock check, three exports). All pass in portrait and landscape; each stock change is checked on screen and in the database.
