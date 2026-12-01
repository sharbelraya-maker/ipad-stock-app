# Troubleshooting

Fixed bugs and their root causes, newest first. Each entry is added by `/fix-bug` for a finding the owner approved in `docs/TEST-FINDINGS.md`.

Entry format: **finding ID: title** · symptom · root cause · fix · files touched · test name.

**F-02: Add item shows the retry's quantity after a resend** (fixed 2026-12-01, branch `fix/F-02-supplier-retry-reply`)
- Symptom: the first save of a supplier delivery reaches the database (4 pcs) but the answer is lost. The owner changes the quantity to 9 and saves again. Nothing is saved twice (rule 5), but the toast said "Added 9 pcs to X (now 9)" and Saved just now showed "+9 · now 9" while 4 were in stock.
- Root cause: in `receive_from_supplier` the "same client_ref" branch returned `qty_after = qty_before + p_qty` (the NEW quantity) and `created = false`, and the Add item screen printed the quantity from the form. The reply described the retry, not the saved movement.
- Fix: new migration `0002_supplier_retry_reply.sql` (same function, same signature). A resend now reads quantity, `qty_before`, `qty_after` from the saved movement line, and `created` from whether the item was inserted in that same transaction (`items.created_at = movements.created_at`). Both replies also carry `quantity`, and a resend also names the saved item (`item_code`, `item_color`) in case the retry carried a corrected code or colour. On a resend the screen shows the saved item, quantity and stock: "Already saved: 4 pcs for X (now 4)"; on a first save it keeps showing the form's quantity, so a site deployed before `0002` ran never shows "0 pcs". `scripts/test-sql.mjs` and `scripts/demo-server.mjs` now run every migration in file order. The README setup step says to run later migration files too. Existing databases must run `0002` once.
- Files: `supabase/migrations/0002_supplier_retry_reply.sql`, `src/lib/api.ts`, `src/app/add/page.tsx`, `scripts/test-sql.mjs`, `scripts/demo-server.mjs`, `README.md`.
- Tests: `tests/sql/idempotency.mjs` "L2 (DB side): the "repeated" reply describes the saved delivery" (was KNOWN F-02); `tests/e2e/resilience.spec.ts` "L2: after a retry the screen shows the stock that was really saved" (was `test.fail`). The E2E "L2 current behaviour: the retry shows the NEW quantity (9)..." recorded the bug and was removed.

