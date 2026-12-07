# Troubleshooting

Fixed bugs and their root causes, newest first. Each entry is added by `/fix-bug` for a finding the owner approved in `docs/TEST-FINDINGS.md`.

Entry format: **finding ID: title** · symptom · root cause · fix · files touched · test name.

## F-17: an error toast from the edit screen stayed up on the Review screen
*Fixed on branch `fix/F-17-stale-review-toast`, 2026-12-04.*

- **Symptom:** on Transfer out, Receive back and Adjust count, tapping Review with a bad line ("Only 20 on hand", "Enter the counted quantity", ...) raised a red toast. After fixing the line and tapping Review again, the Review screen opened with the right numbers but the old red toast still at the bottom, for up to 8 s.
- **Root cause:** error toasts stay up for 8 s (`src/components/Feedback.tsx`, `kind === 'error' ? 8000 : 3500`), and `goReview` in `MovementEditor` switched to the Review step without clearing the toasts raised by the earlier failed tap.
- **Fix:** the toast API gets `dismissErrors()`, which removes every error toast on screen (success and info toasts stay). `goReview` calls it right before `setStep('review')`, after the fresh stock has loaded and before the "item(s) no longer exist" error, so that one, which is about the Review itself, still shows. A failed refresh (network error) still leaves the user on the edit screen with its own error toast. No other screen calls `dismissErrors`.
- **Files touched:** `src/components/Feedback.tsx`, `src/components/MovementEditor.tsx`, `tests/e2e/transfer.spec.ts`, `tests/e2e/receive.spec.ts`, `tests/e2e/adjust.spec.ts`, `docs/`.
- **Test:** the stale toast, one test per screen:
  - `tests/e2e/transfer.spec.ts` "F-17: once the line is fixed, Review opens without the old "Only 20 on hand" error toast"
  - `tests/e2e/receive.spec.ts` "F-17: once the quantity is fixed, Review opens without the old "Enter a quantity" error toast"
  - `tests/e2e/adjust.spec.ts` "F-17: once the count is entered, Review opens without the old "Enter the counted quantity" error toast"

  They read the toast count once, without retrying, because a retrying `toHaveCount(0)` (10 s) would outwait the 8 s toast and pass on the bug. Limit: that single read only catches the bug if less than 8 s pass between the first error toast and the check (about 1 to 2 s in practice). Before the fix: 6 of 6 runs failed (3 tests x portrait and landscape, "Expected: 0, Received: 1"). After: all pass.

  The error that belongs on Review: `tests/e2e/transfer.spec.ts` "F-17: the "no longer exist" error raised as Review opens still shows on the Review screen". It loads a saved Transfer out draft (`draft-TRANSFER_OUT` in local storage) with one real line and one line for an item id that is not in the database, taps Review and expects the "1 item(s) no longer exist and were removed from the list." toast on the Review screen. With `dismissErrors()` moved after that `toast.error`, it fails in both orientations (toast not found).

  Full E2E after the fix: 353 passed, 15 skipped (portrait-only checks), 184 tests x 2 = 368 runs.

## F-18: every shop switch in Settings was named only "Active" or "Inactive"
*Fixed on branch `fix/F-18-shop-switch-names`, 2026-12-04.*

- **Symptom:** in Settings, each shop's on/off switch had the accessible name "Active" (or "Inactive"), so a screen-reader user heard a list of identical "Active, switch, on" with no shop.
- **Root cause:** `src/app/settings/page.tsx` passed `label={s.active ? 'Active' : 'Inactive'}` to `Toggle`, whose accessible name comes from that visible text, and `Toggle` had no way to set another name.
- **Fix:** `Toggle` (`src/components/Common.tsx`) takes an optional `ariaLabel`, set as `aria-label` when given. Settings passes `` `${s.name}, active` `` / `` `${s.name}, inactive` ``. The visible text stays "Active" / "Inactive" and `aria-checked` still gives the state. The other `Toggle`s (History "Show voided", CSV import "Update their prices") pass no `ariaLabel` and keep their names.
- **Files touched:** `src/components/Common.tsx`, `src/app/settings/page.tsx`, `tests/e2e/settings.spec.ts`, `docs/`.
- **Test:** `tests/e2e/settings.spec.ts` "F-18: each shop switch is named after its own shop, so a screen reader can tell them apart" (two new shops; exactly one switch per shop name, each in its own row, neither named after the other shop, still named after the shop once turned off). Before: failed in both orientations (no switch named after the shop). After: passes. "add, rename and deactivate a shop; ..." asserted the old name "Inactive"; it now expects `<shop>, inactive` and checks that the visible text is still "Inactive".

## F-09: round2 rounded 1.005 to 1.00, the database to 1.01
*Fixed on branch `fix/F-09-round2`, 2026-12-02.*

- **Symptom:** a price typed with a third decimal of 5 could be one cent lower than the database's own rounding: 1.005 was sent as 1.00, 1.255 as 1.25, 10.075 as 10.07.
- **Root cause:** `round2` did `Math.round(n * 100) / 100`, and `1.005 * 100` is 100.49999999999999 in floats.
- **Fix:** `round2` (`src/lib/format.ts`) moves the decimal point in the number's decimal string (`1.005` -> `"1.005e2"`), rounds that, and divides by 100. The exponent is split off first, because `"1e-7e2"` is not a number. NaN, Infinity and whole numbers are returned as they are: `prepareRows` compares `round2(cost) > MAX_PRICE`, so Infinity must stay Infinity for a huge price to be listed as too large, and 1e21 must not drift. Same signature; CSV import, Add item and Item details all get it.
- **Not covered:** prices already saved one cent low are not corrected. A negative half (-1.005) still rounds up to -1.00 (the database gives -1.01); every screen refuses a negative price.
- **Files touched:** `src/lib/format.ts`, `tests/unit/format.test.ts`, `tests/unit/csv.test.ts`, `docs/`.
- **Test:** `tests/unit/format.test.ts` "R12 / F-09: ..." and "F-09: ...", `tests/unit/csv.test.ts` "R12 / F-09: ..." and "L1 / F-09: ...". Before: 5 failed (1.005, 1.255, 10.075, 1e21, the CSV price). After: all pass.

## F-11: some tap targets were smaller than 48 px
*Fixed on branch `fix/F-11-tap-targets`, 2026-12-02.*

- **Symptom:** "Clear search" on the stock list (42.5 x 42.5), the "Filter options" box in a long dropdown (44 high), the Adjust "Count (quantity)" / "Item details" toggle (44 high) and every shop's "Rename" in Settings (40 high) were under the 48 px the README promises.
- **Root cause:** each had its own smaller height: `h-10 w-10`, `min-h-[44px]` twice, and `.btn-sm` (40 px).
- **Fix:** 48 px on those four only. Clear search is `h-12 w-12` (51 px, the html font is 17 px) at `right-1`, with the input's right padding raised from `!pr-12` to `!pr-14` so text stops before it. Rename gets `!min-h-[48px]`; the shared `.btn-sm` is unchanged. `Segmented` is also used in the CSV import preview, so that toggle is 48 px too.
- **Not covered (outside the finding, unchanged):** the `btn-sm` Retry buttons (`src/app/history/page.tsx:121`, `src/app/page.tsx:208`), the offline banner button (`src/components/AppShell.tsx:132`), the 40 px button at `src/app/history/page.tsx:98`, the 44 px saved-item link (`src/app/add/page.tsx:238`), the toast "Dismiss" button (`src/components/Feedback.tsx:70`, about 26 px), the item link on an item-edit movement (`src/app/movement/page.tsx:83`), and `Select` size `sm` (44 px, unused). Sizes read from the code. No tap-target check opens these states.
- **Files touched:** `src/app/page.tsx`, `src/app/settings/page.tsx`, `src/components/Common.tsx`, `src/components/Select.tsx`, `tests/e2e/ux.spec.ts`, `docs/`.
- **Test:** `tests/e2e/ux.spec.ts` "UX: interactive elements are at least 48x48 px". Before: 12 failures (6 screens x portrait and landscape). After: 30 of 30 pass (15 screens). The shop-list screen now creates more than 10 shops and waits for the filter box: the box only shows with more than 10 options, so on a fresh database the check could pass without measuring it.

## F-04: a client_ref used by one function swallowed a different call in another
*Fixed on branch `fix/F-04-client-ref-reuse` (lead L5), 2026-12-02.*

- **Symptom:** a ref used by `create_movement` made `receive_from_supplier` return "repeated" with an unrelated movement and save nothing, and the same in the other directions. Only a risk if the client reuses a ref; the app makes a fresh one per form.
- **Root cause:** each function looks up `client_ref` alone and treats any match as its own resend.
- **Fix:** new migration `0008_client_ref_one_use.sql`: a new column `movements.made_by` records which function saved the entry, and a match from another function (or another type) raises "This entry was already used for a different save. Start a new entry and try again." (22023). The type alone is not enough, because a plain STOCK_IN and a supplier delivery share it. A row from before 0008 has `made_by` null and is checked by type only. A resend of the same function still returns the first save, including with corrected values (rule 5, F-02). `receive_from_supplier` now also takes an advisory lock on the ref, so a resend that overlaps the first save waits and gets the "repeated" answer; without the lock the new check would have refused it (found by the reviewer; checked by the lock being held, because PGlite has one connection and cannot run two calls at once).
- **Not covered:** a resend for a different item in the same function is still answered with the first save, as before (F-02 relies on it when the code was corrected).
- **Files touched:** `supabase/migrations/0008_client_ref_one_use.sql` (new), `scripts/test-sql.mjs`, `scripts/demo-server.mjs`, `tests/sql/idempotency.mjs`, `README.md`, `docs/`.
- **Test:** `npm run test:sql`, `tests/sql/idempotency.mjs` "L5 / F-04: ...". Before: the 6 refusals written first FAIL (the calls returned without error). After: all 12 pass.
- **Live database:** run `0008_client_ref_one_use.sql` once in the SQL Editor (not done from here). It adds one empty column. A backup made after it restores only into a database that has it.

## F-12: a movement adding up past 2,147,483,647 pieces failed with raw text
*Fixed on branch `fix/F-12-movement-total`, 2026-12-02.*

- **Symptom:** a CSV batch or movement whose lines are each valid but add up past 2,147,483,647 pieces failed with `integer out of range` (since F-10 the app showed "A number is too large. Check the quantities and prices and try again."). Nothing was saved.
- **Root cause:** the running total in `create_movement` and `movements.total_qty` are 32-bit integers, and so is the merged quantity when the same item is listed twice.
- **Fix:** new migration `0007_movement_total_limit.sql`: the running total is a `bigint`, and the merged quantity and the total are checked, with "The total of this movement is too large (the most is 2,147,483,647 pieces)." (22023). The column type is unchanged. One item's own stock going past the limit still gives the older "A number is too large" message.
- **Files touched:** `supabase/migrations/0007_movement_total_limit.sql` (new), `scripts/test-sql.mjs`, `scripts/demo-server.mjs`, `tests/sql/import.mjs`, `README.md`, `docs/`.
- **Test:** `npm run test:sql`, `tests/sql/import.mjs` "F-12: ..." and "R4 / F-12: ...". Before: raw `integer out of range`. After: the message above.
- **Live database:** run `0007_movement_total_limit.sql` once in the SQL Editor (not done from here).

## F-13: a price of `NaN` was stored
*Fixed on branch `fix/F-13-nan-prices`, 2026-12-02.*

- **Symptom:** `create_item`, `receive_from_supplier` and `edit_item` accepted `'NaN'` as a cost or selling price from a direct API call. Not reachable from the app's screens.
- **Root cause:** `'NaN'::numeric` is valid in Postgres, and NaN counts as larger than every number, so neither `< 0` in the functions nor `>= 0` on the table catches it.
- **Fix:** new migration `0006_no_nan_prices.sql`: the three functions raise "Prices must be numbers." (22023). `import_items` already refused it (0002).
- **Files touched:** `supabase/migrations/0006_no_nan_prices.sql` (new), `scripts/test-sql.mjs`, `scripts/demo-server.mjs`, `tests/sql/rules.mjs`, `README.md`, `docs/`.
- **Test:** `npm run test:sql`, `tests/sql/rules.mjs` "R12 / F-13: ..." and "R4 / F-13: ...". The finding had no test; these were added first and failed (the calls were accepted).
- **Live database:** run `0006_no_nan_prices.sql` once in the SQL Editor (not done from here). It does not correct NaN prices that may already be saved.

## F-06: create_movement accepted type ITEM_EDIT and moved stock
*Fixed on branch `fix/F-06-item-edit-type`, 2026-12-02.*

- **Symptom:** a signed-in user calling `create_movement('ITEM_EDIT', ...)` directly saved an ITEM_EDIT that added stock and could not be voided (rule 8). Not reachable from the app's screens.
- **Root cause:** `create_movement` takes any `movement_type`; only the shop rule looked at the type, so ITEM_EDIT fell into the "stock in" branch.
- **Fix:** new migration `0005_create_movement_no_item_edit.sql` replaces `create_movement` (body identical to 0003) and raises "An item edit cannot be saved as a stock movement." (22023) for ITEM_EDIT. `edit_item` writes its own rows and is unchanged.
- **Files touched:** `supabase/migrations/0005_create_movement_no_item_edit.sql` (new), `scripts/test-sql.mjs`, `scripts/demo-server.mjs`, `tests/sql/rules.mjs`, `README.md`, `docs/`.
- **Test:** `npm run test:sql`, `tests/sql/rules.mjs`: "R8 / F-06: create_movement refuses type ITEM_EDIT ..." and "R4 / F-06: the refused ITEM_EDIT left no movement". Before: accepted, stock 11 -> 16. After: refused, stock 11, no movement.
- **Live database:** run `0005_create_movement_no_item_edit.sql` once in the SQL Editor (not done from here). It does not look for ITEM_EDIT entries with stock that may already have been saved this way.

## F-07: `npm audit` reported 1 high in the `sharp` dev dependency
*Fixed on branch `fix/F-07-sharp-audit`, 2026-12-02.*

- Symptom: `npm install` / `npm audit` reported 1 high severity vulnerability (`sharp` 0.34.5: libvips, libheif and librsvg advisories).
- Root cause: `sharp` was pinned to 0.34.5 in `devDependencies`. Only `npm run icons` uses it, on the app's own SVG, so the live app was never exposed. Next.js brought its own copy (0.35.5), which the audit did not flag.
- Fix: pinned `sharp` to 0.35.6 (not `npm audit fix --force`). Next.js now shares that copy. 0.35.6 needs Node 20.9 or newer; Netlify and CI use 22. The icons were regenerated and their pixels are the same, so the files in `public/icons/` are unchanged.
- Files: `package.json`, `package-lock.json`, `docs/TEST-FINDINGS.md`, `docs/TROUBLESHOOTING.md`.
- Test: no app test (tooling). `npm audit`: 1 high -> 0.

## F-02: Add item showed the retry's quantity after a resend
*Fixed on branch `fix/F-02-supplier-retry-reply` (lead L2), 2026-12-01.*

- Symptom: the first save of a supplier delivery reaches the database (4 pcs) but the answer is lost. The owner changes the quantity to 9 and saves again. Nothing is saved twice (rule 5), but the toast said "Added 9 pcs to X (now 9)" and Saved just now showed "+9 · now 9" while 4 were in stock.
- Root cause: in `receive_from_supplier` the "same client_ref" branch returned `qty_after = qty_before + p_qty` (the NEW quantity) and `created = false`, and the Add item screen printed the quantity from the form. The reply described the retry, not the saved movement.
- Fix: new migration `0004_supplier_retry_reply.sql` (same function, same signature). A resend now reads quantity, `qty_before`, `qty_after` from the saved movement line, and `created` from whether the item was inserted in that same transaction (`items.created_at = movements.created_at`). Both replies also carry `quantity`, and a resend also names the saved item (`item_code`, `item_color`) in case the retry carried a corrected code or colour. On a resend the screen shows the saved item, quantity and stock: "Already saved: 4 pcs for X (now 4)"; on a first save it keeps showing the form's quantity, so a site deployed before `0004` ran never shows "0 pcs". `scripts/test-sql.mjs` (twice) and `scripts/demo-server.mjs` load `0004` after `0003`. The README setup has a step for `0004`. Existing databases must run `0004` once.
- Files: `supabase/migrations/0004_supplier_retry_reply.sql`, `src/lib/api.ts`, `src/app/add/page.tsx`, `scripts/test-sql.mjs`, `scripts/demo-server.mjs`, `README.md`.
- Tests: `tests/sql/idempotency.mjs` "L2 (DB side): the "repeated" reply describes the saved delivery" (was KNOWN F-02), plus new checks "F-02: the repeated reply carries the saved line", "F-02: resend for an existing item says created false, quantity 3, 10 -> 13" and "F-02: resend with a changed code names the saved item"; `tests/e2e/resilience.spec.ts` "L2: after a retry the screen shows the stock that was really saved" (was `test.fail`). The E2E "L2 current behaviour: the retry shows the NEW quantity (9)..." recorded the bug and was removed.
- Live database: run `0004_supplier_retry_reply.sql` once in the Supabase SQL Editor (safe to run twice, changes no table or stock).

## F-03: transfers to a deactivated shop were accepted
*Fixed on branch `fix/F-03-inactive-shop-transfer` (lead L3).*

- **Symptom:** after a shop was deactivated, `create_movement('TRANSFER_OUT', <that shop>, ...)` saved the movement and took stock out. Only the UI hid deactivated shops, so a screen that was already open could still send to one.
- **Root cause:** `create_movement` only checked that the shop exists and belongs to the user (`perform 1 from public.shops where id = ... and owner_id = ...`), never `shops.active`.
- **Fix:** new migration `0003_transfer_out_active_shop.sql` replaces `create_movement` (body identical to 0001) and, for `TRANSFER_OUT` only, raises "This shop is deactivated. Reactivate it in Settings or pick another shop." (errcode 22023, so the app already shows it as is). `RECEIVE_BACK` from a deactivated shop stays allowed (open question for the owner, see the finding). Migration 0003 is applied by `scripts/test-sql.mjs` (twice) and `scripts/demo-server.mjs`.
- **Files touched:** `supabase/migrations/0003_transfer_out_active_shop.sql` (new), `scripts/test-sql.mjs`, `scripts/demo-server.mjs`, `tests/sql/shops.mjs`, `README.md`, `docs/TESTING.md`, `docs/TEST-FINDINGS.md`, `docs/TROUBLESHOOTING.md`.
- **Test:** `npm run test:sql`, `tests/sql/shops.mjs`: "F-03 / L3: transfer out to a deactivated shop is refused with a readable message", "...the refused transfer changed no stock and saved no movement", "...after the shop is reactivated, a transfer out to it works again". Before: `KNOWN F-03`, and as normal checks the first two FAIL (no error, stock 20 - 2 - 3 = 15). After: all pass.
- **Live database:** run `0003_transfer_out_active_shop.sql` once in the Supabase SQL Editor (not done from here).

## F-01 + F-08 + F-10: a bad CSV row or database error showed raw Postgres text
*Fixed on branch `fix/F-01-F-10-F-08-import-errors`. The finding IDs are the same bug seen from three layers (lead L1 / L6).*

- **Symptom:** importing a CSV with a negative or huge price, or a quantity like 3000000000, failed a whole 500-row batch with text such as `value "3000000000" is out of range for type integer` or `numeric field overflow`. Earlier batches stayed saved. Other unmapped errors showed the same way on any screen, and an error object with no message showed `[object Object]`.
- **Root cause (three places):**
  1. F-08, `src/lib/csv.ts` / `src/lib/format.ts`: the CSV check and `parseQty` had no upper limit, and merged duplicate rows added up without one, so rows the database cannot hold looked valid in the preview.
  2. F-01, `import_items` in `0001_init.sql`: it read the numbers straight into typed columns (`integer`, `numeric`), so Postgres rejected bad values with its own wording before any app check ran, and the table check constraints did the rest.
  3. F-10, `src/lib/errors.ts` `toAppError`: it passed `23514` through (no app code raises it, only table constraints do) and showed the message of every unmapped error as is.
- **Fix:**
  1. `parseQty` returns NaN above 2,147,483,647 (`MAX_QTY`); `prepareRows` lists a row with a price above 9,999,999,999.99 (`MAX_PRICE`) or a quantity above the limit under "Rows that will be skipped" with a reason, and skips a duplicate row whose merged total would pass the limit.
  2. New migration `supabase/migrations/0002_import_validation.sql` replaces `import_items`: it reads the numbers as text, checks each row and raises a plain `22023` message naming the item ("Quantity for 123 - black is too large (the most is 2,147,483,647)."). Blank prices and quantity still import as 0, a negative quantity still becomes 0, the batch is still all-or-nothing, and nothing else in the function changed.
  3. `toAppError` maps `23514`, `22003` and `22P02` to readable sentences, shows an app message only for its own codes (`P0001`, `22023`, plus the existing `23505` "already exists" and sign-in cases) and Supabase auth errors, and otherwise says "Something went wrong." (the original is logged with `console.warn`).
- **Files touched:** `supabase/migrations/0002_import_validation.sql` (new), `src/lib/errors.ts`, `src/lib/format.ts`, `src/lib/csv.ts`, `scripts/test-sql.mjs` and `scripts/demo-server.mjs` (load `0002` after `0001`), `README.md`, tests below.
- **Tests (before -> after):**
  - SQL `tests/sql/import.mjs`: "R4/F-01: a negative price refuses the batch with a readable message naming the item", "L1/F-01: a 3-billion qty is refused ...", plus fractional, text, empty-string, too-large cost and selling price, negative selling price (FAIL: raw Postgres text -> ok). Valid edge cases added: qty written `5.0`, price as text `"2.50"`, the largest price 9999999999.99.
  - Vitest `tests/unit/errors.test.ts` "L6 / F-10: ..." (6 `it.fails` -> 9 passing; the "current behaviour" tests that asserted raw text were removed), `tests/unit/csv.test.ts` "L1 / F-08: ..." (2 `it.fails` -> 6 passing), `tests/unit/format.test.ts` "L1 / F-08: a quantity above the 32-bit integer limit is refused ..." (`it.fails` -> passing).
  - Playwright `tests/e2e/settings.spec.ts`: new "F-08: a quantity above 2147483647 and a price above 9999999999.99 are listed as skipped rows; the other rows import"; the L1 batch-rollback test now fails batch 2 with "Add quantity" onto an item near the limit (the 3000000000 row it used before is now caught by the preview) and checks the toast says "A number is too large" with no raw text.
- **Side effect to know:** `parseQty` is also used by Add item, so a quantity above 2,147,483,647 there now fails the form check ("Enter how many arrived (1 or more)") instead of reaching the database. The text is not exact for that case; a clearer message is a small follow-up if you want it.
- **Left as is (0002):** only direct API calls can see these differences from `0001` — a number with a tab/newline around it, an exponent like `1e-50` and `5.` are not read the same as before. The app sends none of them.
- **Live database:** run `0002_import_validation.sql` once in the Supabase SQL Editor (safe to run again, changes no table or stock). Until then the app still works but a bad CSV row shows the generic "A value is not allowed..." / "A number is too large..." sentence instead of naming the row.
- **Not fixed at the time, found on the way (fixed later, see F-12):** F-12 (a movement whose lines add up past 2,147,483,647 pieces overflows `movements.total_qty`), logged in `docs/TEST-FINDINGS.md`.

