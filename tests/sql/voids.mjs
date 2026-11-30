// Voids: every movement type that can be voided, in both directions, with the integrity check after each.
import { USER_A as A, ok, expectError, as, one, mkItem, mkShop, move, voidMove, qtyOf, integrityClean } from './harness.mjs';

export async function run() {
  console.log('\nVoids (all movement types)');
  const shop = await mkShop(A, 'VoidShop');

  // STOCK_IN (supplier delivery)
  const it = await mkItem(A, 'VOID-SI', 'red', 10, 5, 12);
  const sup = (await one(A, `select public.receive_from_supplier('VOID-SI', 'red', '', 5, 12, 5) as r`)).r;
  ok(await qtyOf(A, it) === 15, 'void setup: delivery of 5 on top of 10 gives 15');
  await voidMove(A, sup.movement_id, 'wrong invoice');
  ok(await qtyOf(A, it) === 10, 'R2: voiding a supplier delivery (STOCK_IN) takes the 5 back off (15 -> 10)');
  const supMov = await one(A, `select voided_at, void_reason from public.movements where id = $1`, [sup.movement_id]);
  ok(supMov.voided_at !== null && supMov.void_reason === 'wrong invoice', 'void keeps the movement, marks it voided and stores the reason');
  ok(await integrityClean(A), 'R2: integrity clean after voiding a STOCK_IN');
  ok((await as(A, `select * from public.list_movements(p_item_id => $1, p_include_voided => false)`, [it])).length === 1
     && (await as(A, `select * from public.list_movements(p_item_id => $1)`, [it])).length === 2, 'History: voided movement is hidden by the filter and listed otherwise');
  const noReason = await move(A, 'STOCK_IN', null, null, '', [{ item_id: it, quantity: 1 }]);
  await voidMove(A, noReason, '   ');
  ok((await one(A, `select void_reason from public.movements where id = $1`, [noReason])).void_reason === null, 'a blank void reason is stored as null');

  // RECEIVE_BACK
  const rb = await move(A, 'TRANSFER_OUT', shop.id, null, '', [{ item_id: it, quantity: 4 }]);
  const rb2 = await move(A, 'RECEIVE_BACK', shop.id, null, '', [{ item_id: it, quantity: 3 }]);
  ok(await qtyOf(A, it) === 9, 'void setup: 10 - 4 + 3 = 9');
  await voidMove(A, rb2);
  ok(await qtyOf(A, it) === 6, 'R2: voiding RECEIVE_BACK takes the pieces back off (9 -> 6)');
  ok(await integrityClean(A), 'R2: integrity clean after voiding a RECEIVE_BACK');
  await voidMove(A, rb);
  ok(await qtyOf(A, it) === 10, 'R2: voiding TRANSFER_OUT puts the pieces back (6 -> 10)');
  ok(await integrityClean(A), 'R2: integrity clean after voiding a TRANSFER_OUT');

  // A RECEIVE_BACK that has already been shipped out again cannot be voided (stock would go negative)
  const it2 = await mkItem(A, 'VOID-RB', 'blue', 2);
  const back = await move(A, 'RECEIVE_BACK', shop.id, null, '', [{ item_id: it2, quantity: 3 }]);
  await move(A, 'TRANSFER_OUT', shop.id, null, '', [{ item_id: it2, quantity: 5 }]);
  await expectError(() => voidMove(A, back), 'below zero', 'R3: void of a RECEIVE_BACK is blocked when the stock has gone out again');
  ok(await qtyOf(A, it2) === 0 && await integrityClean(A), 'R3: blocked void changed nothing');

  // ADJUSTMENT, both directions
  const it3 = await mkItem(A, 'VOID-ADJ', 'green', 10);
  const down = await move(A, 'ADJUSTMENT', null, null, 'count', [{ item_id: it3, counted_qty: 7 }]);
  ok(await qtyOf(A, it3) === 7, 'void setup: count 7 (difference -3)');
  await voidMove(A, down);
  ok(await qtyOf(A, it3) === 10, 'R10: voiding an ADJUSTMENT that lowered stock restores it (7 -> 10)');
  ok(await integrityClean(A), 'R2: integrity clean after voiding a downward ADJUSTMENT');
  const up = await move(A, 'ADJUSTMENT', null, null, 'count', [{ item_id: it3, counted_qty: 15 }]);
  ok(await qtyOf(A, it3) === 15, 'void setup: count 15 (difference +5)');
  await voidMove(A, up);
  ok(await qtyOf(A, it3) === 10, 'R10: voiding an ADJUSTMENT that raised stock reverses it (15 -> 10)');
  ok(await integrityClean(A), 'R2: integrity clean after voiding an upward ADJUSTMENT');
  const up2 = await move(A, 'ADJUSTMENT', null, null, 'count', [{ item_id: it3, counted_qty: 15 }]);
  await move(A, 'TRANSFER_OUT', shop.id, null, '', [{ item_id: it3, quantity: 12 }]);
  await expectError(() => voidMove(A, up2), 'below zero', 'R3: voiding an upward ADJUSTMENT is blocked when it would make stock negative');
  ok(await qtyOf(A, it3) === 3 && await integrityClean(A), 'R3: blocked ADJUSTMENT void changed nothing (3 on hand)');

  // All-or-nothing across lines
  const p = await mkItem(A, 'VOID-P', 'x', 5);
  const q = await mkItem(A, 'VOID-Q', 'x', 5);
  const in2 = await move(A, 'STOCK_IN', null, null, '', [{ item_id: p, quantity: 3 }, { item_id: q, quantity: 3 }]);
  await move(A, 'TRANSFER_OUT', shop.id, null, '', [{ item_id: q, quantity: 8 }]);
  await expectError(() => voidMove(A, in2), 'Cannot void', 'R4: a void with one impossible line is refused');
  ok(await qtyOf(A, p) === 8 && await qtyOf(A, q) === 0, 'R4: ...and the other line was not reversed either (all-or-nothing)');
  ok((await one(A, `select voided_at from public.movements where id = $1`, [in2])).voided_at === null, 'R4: the movement is not marked voided');
  ok(await integrityClean(A), 'R2: integrity clean after the refused void');

  // Snapshot prices survive a later price change
  const sp = await mkItem(A, 'VOID-SNAP', 'x', 10, 10, 20);
  const tr = await move(A, 'TRANSFER_OUT', shop.id, null, '', [{ item_id: sp, quantity: 2 }]);
  const before = await one(A, `select total_cost, total_selling from public.movements where id = $1`, [tr]);
  await one(A, `select public.edit_item($1, 'VOID-SNAP', 'x', '', 12, 25, 'new price list')`, [sp]);
  await voidMove(A, tr);
  const line = await one(A, `select cost_price, selling_price from public.movement_lines where movement_id = $1`, [tr]);
  ok(line.cost_price === '10.00' && line.selling_price === '20.00', 'R9: void after a price change keeps the line snapshot prices (10.00 / 20.00)');
  const after = await one(A, `select total_cost, total_selling from public.movements where id = $1`, [tr]);
  ok(after.total_cost === before.total_cost && after.total_selling === before.total_selling && after.total_cost === '20.00', 'R9: movement totals unchanged by the void');
  const cur = await one(A, `select cost_price, selling_price, qty_on_hand from public.items where id = $1`, [sp]);
  ok(cur.cost_price === '12.00' && cur.selling_price === '25.00' && cur.qty_on_hand === 10, 'R9: the item keeps its new prices; stock restored to 10');
  const hist = (await as(A, `select cost_price, selling_price from public.item_movements($1) where type = 'TRANSFER_OUT'`, [sp]))[0];
  ok(hist.cost_price === '10.00' && hist.selling_price === '20.00', 'R9: item history still shows the snapshot prices');
  ok(await integrityClean(A), 'R2: integrity clean after the price-change void');
}
