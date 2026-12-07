// Rule-level checks that the area files above don't cover: table constraints, snapshots, money, ITEM_EDIT via create_movement,
// and a deterministic random walk that keeps the integrity check honest.
import { db, USER_A as A, USER_B as B, ok, expectError, errorOf, as, one, mkItem, mkShop, move, voidMove, qtyOf, integrityClean, integrityRows, countRows } from './harness.mjs';

export async function run() {
  console.log('\nRules (constraints, snapshots, money, ITEM_EDIT, random walk)');
  const shop = await mkShop(A, 'RuleShop');
  const it = await mkItem(A, 'RULE-1', 'red', 10, 0.1, 0.2);

  // R3: the table itself refuses negative stock; exact stock-out is allowed
  const neg = await errorOf(() => db.exec(`update public.items set qty_on_hand = -1 where id = '${it}'`));
  ok(neg !== null && neg.includes('items_qty_on_hand_check'), 'R3: the items table has a check constraint: qty_on_hand >= 0');
  await expectError(() => move(A, 'TRANSFER_OUT', shop.id, null, '', [{ item_id: it, quantity: 11 }]), 'Not enough stock', 'R3: a transfer of 11 from 10 is refused');
  await move(A, 'TRANSFER_OUT', shop.id, null, '', [{ item_id: it, quantity: 10 }]);
  ok(await qtyOf(A, it) === 0, 'R3: a transfer of exactly the stock on hand is allowed (10 -> 0)');
  await expectError(() => move(A, 'TRANSFER_OUT', shop.id, null, '', [{ item_id: it, quantity: 1 }]), 'Not enough stock', 'R3: nothing can be transferred out of an item with 0 stock');
  await expectError(() => move(A, 'ADJUSTMENT', null, null, '', [{ item_id: it, counted_qty: -1 }]), 'must be 0 or more', 'R3: a negative counted quantity is refused');
  await move(A, 'STOCK_IN', null, null, '', [{ item_id: it, quantity: 10 }]);
  await expectError(() => move(A, 'TRANSFER_OUT', shop.id, null, '', [{ item_id: it, quantity: 4 }, { item_id: it, quantity: 7 }]), 'Not enough stock', 'R3: duplicate lines are summed before the stock check (4 + 7 > 10)');

  // R4: a bad second line leaves no trace
  const mov0 = await countRows('movements');
  const lines0 = await countRows('movement_lines');
  const ghost = '99999999-9999-9999-9999-999999999999';
  await expectError(() => move(A, 'STOCK_IN', null, null, '', [{ item_id: it, quantity: 1 }, { item_id: ghost, quantity: 1 }]), 'no longer exists', 'R4: a line for a missing item is refused');
  const refusedMov = await countRows('movements');
  await move(A, 'STOCK_IN', null, null, '', [{ item_id: it, quantity: 1 }, { item_id: it, quantity: 0 }]);   // duplicate lines merge: 1 + 0 = 1
  ok(refusedMov === mov0 && await countRows('movements') === mov0 + 1 && await countRows('movement_lines') === lines0 + 1, 'R4: the refused movement left no header or line rows; the merged one saved one line');
  ok(await qtyOf(A, it) === 11 && await integrityClean(A), 'R4: stock only moved for the one saved movement (10 + 1)');
  await expectError(() => move(A, 'ADJUSTMENT', null, null, '', [{ item_id: it, counted_qty: 5 }, { item_id: it, counted_qty: 6 }]), 'listed twice', 'R10: the same item twice in a count is refused');
  await expectError(() => move(A, 'ADJUSTMENT', null, null, '', [{ item_id: it }]), 'must be 0 or more', 'R10: a count line without a counted quantity is refused');
  await expectError(() => move(A, 'STOCK_IN', null, null, '', []), 'at least one line', 'an empty movement is refused');

  // R6: the unique index itself
  const dupErr = await errorOf(() => db.exec(`insert into public.items (owner_id, code, color) values ('${A}', ' rule-1 ', 'RED')`));
  ok(dupErr !== null && dupErr.includes('items_unique_code_color'), 'R6: the unique index refuses code+colour duplicates even when trimmed and differently cased');
  ok((await errorOf(() => db.exec(`insert into public.items (owner_id, code, color) values ('${A}', '   ', 'red')`))) !== null, 'R6: a blank code is refused by the table');

  // R7: shop rule at table level and per type
  const noShop = await errorOf(() => db.exec(`insert into public.movements (owner_id, type) values ('${A}', 'TRANSFER_OUT')`));
  ok(noShop !== null && noShop.includes('movements_shop_rule'), 'R7: the table refuses a TRANSFER_OUT without a shop');
  const withShop = await errorOf(() => db.exec(`insert into public.movements (owner_id, type, shop_id) values ('${A}', 'ADJUSTMENT', '${shop.id}')`));
  ok(withShop !== null && withShop.includes('movements_shop_rule'), 'R7: the table refuses an ADJUSTMENT that has a shop');
  await expectError(() => move(A, 'RECEIVE_BACK', null, null, '', [{ item_id: it, quantity: 1 }]), 'Pick a shop', 'R7: RECEIVE_BACK needs a shop');
  await expectError(() => move(A, 'ADJUSTMENT', shop.id, null, '', [{ item_id: it, counted_qty: 1 }]), 'has no shop', 'R7: ADJUSTMENT has no shop');

  // R8: item edits
  const ed = (await one(A, `select public.edit_item($1, 'RULE-1B', 'Red', '', 0.1, 0.2, 'fix code') as id`, [it])).id;
  const edLine = await one(A, `select quantity, qty_before, qty_after, counted_qty from public.movement_lines where movement_id = $1`, [ed]);
  ok(edLine.quantity === 0 && edLine.qty_before === edLine.qty_after && edLine.qty_after === 11, 'R8: an ITEM_EDIT line stores quantity 0 and the same qty before and after');
  const ch = (await one(A, `select changes from public.movements where id = $1`, [ed])).changes;
  ok(Object.keys(ch).sort().join() === 'code,color' && ch.code.old === 'RULE-1' && ch.code.new === 'RULE-1B' && ch.color.old === 'red' && ch.color.new === 'Red', `R8: changes lists only what changed, old -> new (${JSON.stringify(ch)})`);
  await expectError(() => as(A, `select public.edit_item($1, 'RULE-1B', 'Red', '', 0.1, 0.2, '   ')`, [it]), 'reason', 'R8: a blank reason is refused');
  const viaMove = await errorOf(() => move(A, 'ITEM_EDIT', null, null, 'sneaky', [{ item_id: it, quantity: 5 }]));
  const stockAfter = await qtyOf(A, it);
  ok(viaMove !== null && viaMove.includes('An item edit cannot be saved as a stock movement') && stockAfter === 11,
    `R8 / F-06: create_movement refuses type ITEM_EDIT with a readable message and moves no stock (actual: ${viaMove === null ? `accepted, stock moved 11 -> ${stockAfter}` : viaMove})`);
  ok(await countRows('movements', `note = 'sneaky'`) === 0, 'R4 / F-06: the refused ITEM_EDIT left no movement');

  // R9: snapshots follow the price at the time of each movement
  await one(A, `select public.edit_item($1, 'RULE-1B', 'Red', '', 3, 7, 'reprice')`, [it]);
  const m2 = await move(A, 'TRANSFER_OUT', shop.id, null, '', [{ item_id: it, quantity: 2 }]);
  const l2 = await one(A, `select cost_price, selling_price from public.movement_lines where movement_id = $1`, [m2]);
  ok(l2.cost_price === '3.00' && l2.selling_price === '7.00', 'R9: a new movement snapshots the new prices');
  const adjId = await move(A, 'ADJUSTMENT', null, null, '', [{ item_id: it, counted_qty: 5 }]);
  const la = await one(A, `select cost_price, selling_price, counted_qty, quantity, qty_before, qty_after from public.movement_lines where movement_id = $1`, [adjId]);
  ok(la.cost_price === '3.00' && la.selling_price === '7.00' && la.counted_qty === 5 && la.qty_before === 9 && la.qty_after === 5 && la.quantity === -4,
    'R10: an ADJUSTMENT line stores counted qty, qty before/after and the difference (-4), with price snapshots');
  const oldLines = await as(A, `select distinct cost_price from public.movement_lines where item_id = $1 and quantity <> 0 order by 1`, [it]);
  ok(oldLines.map((r) => r.cost_price).join() === '0.10,3.00', 'R9: older lines keep the old cost (0.10) next to the new one (3.00)');

  // R12: money is numeric(12,2), exact
  const cols = await as(A, `select table_name, column_name, data_type, numeric_precision, numeric_scale from information_schema.columns
                             where table_schema = 'public' and column_name in ('cost_price', 'selling_price') order by 1, 2`);
  ok(cols.length === 4 && cols.every((c) => c.data_type === 'numeric' && c.numeric_precision === 12 && c.numeric_scale === 2), 'R12: items and movement_lines prices are numeric(12,2)');
  const money = await mkItem(A, 'RULE-MONEY', 'red', 3, 0.1, 19.99);
  const mm = await move(A, 'TRANSFER_OUT', shop.id, null, '', [{ item_id: money, quantity: 3 }]);
  const totals = await one(A, `select total_cost, total_selling from public.movements where id = $1`, [mm]);
  ok(totals.total_cost === '0.30' && totals.total_selling === '59.97', `R12: totals are exact decimals, not floats (3 x 0.10 = ${totals.total_cost}, 3 x 19.99 = ${totals.total_selling})`);
  const rounded = await mkItem(A, 'RULE-ROUND', 'red', 0, 1.005, 2.675);
  const rr = await one(A, `select cost_price, selling_price from public.items where id = $1`, [rounded]);
  ok(rr.cost_price === '1.01' && rr.selling_price === '2.68', 'R12: prices are rounded as decimals (1.005 -> 1.01, 2.675 -> 2.68), not through floats');

  // F-13: 'NaN' is a valid Postgres numeric and NaN >= 0 is true, so the price check constraint alone lets it through.
  const nan = await mkItem(A, 'RULE-NAN', 'red', 4, 5, 9);
  const nanMovs = await countRows('movements');
  const nanCalls = {
    'create_item (cost)': `select public.create_item('RULE-NAN-NEW', 'red', '', 'NaN', 9, 1)`,
    'create_item (selling)': `select public.create_item('RULE-NAN-NEW', 'red', '', 5, 'NaN', 1)`,
    'receive_from_supplier (cost)': `select public.receive_from_supplier('RULE-NAN', 'red', '', 'NaN', 9, 2)`,
    'receive_from_supplier (selling, new item)': `select public.receive_from_supplier('RULE-NAN-NEW', 'red', '', 5, 'NaN', 2)`,
    'edit_item (cost)': `select public.edit_item('${nan}', 'RULE-NAN', 'red', '', 'NaN', 9, 'why')`,
    'edit_item (selling)': `select public.edit_item('${nan}', 'RULE-NAN', 'red', '', 5, 'NaN', 'why')`,
  };
  for (const [name, sql] of Object.entries(nanCalls)) await expectError(() => as(A, sql), 'Prices must be numbers.', `R12 / F-13: ${name} refuses a NaN price`);
  const nanRow = await one(A, `select qty_on_hand, cost_price, selling_price from public.items where id = $1`, [nan]);
  ok(nanRow.qty_on_hand === 4 && nanRow.cost_price === '5.00' && nanRow.selling_price === '9.00' && await countRows('items', `code = 'RULE-NAN-NEW'`) === 0 && await countRows('movements') === nanMovs,
    'R4 / F-13: the refused NaN prices changed no stock or price and saved no item or movement');
  ok(await countRows('items', `cost_price = 'NaN' or selling_price = 'NaN'`) === 0, 'R12 / F-13: no item holds a NaN price');

  // R2/R3/R4: a deterministic random walk over all movement types and voids
  let seed = 12345;
  const rnd = (n) => { seed = (seed * 1103515245 + 12345) & 0x7fffffff; return seed % n; };
  const pool = [];
  for (let i = 0; i < 5; i++) pool.push(await mkItem(A, `WALK-${i}`, 'red', 5 + i, 1, 2));
  const made = [];
  let refused = 0;
  for (let step = 0; step < 80; step++) {
    const kind = rnd(5);
    const lines = [];
    for (let k = 0; k <= rnd(3); k++) lines.push(pool[rnd(pool.length)]);
    try {
      if (kind === 0) made.push(await move(A, 'STOCK_IN', null, null, '', lines.map((id) => ({ item_id: id, quantity: 1 + rnd(6) }))));
      else if (kind === 1) made.push(await move(A, 'TRANSFER_OUT', shop.id, null, '', lines.map((id) => ({ item_id: id, quantity: 1 + rnd(6) }))));
      else if (kind === 2) made.push(await move(A, 'RECEIVE_BACK', shop.id, null, '', lines.map((id) => ({ item_id: id, quantity: 1 + rnd(4) }))));
      else if (kind === 3) made.push(await move(A, 'ADJUSTMENT', null, null, '', [...new Set(lines)].map((id) => ({ item_id: id, counted_qty: rnd(12) }))));
      else if (made.length) await voidMove(A, made[rnd(made.length)]);
    } catch (e) {
      // only the refusals the rules call for may happen here; any other error fails the run
      const expected = ['Not enough stock', 'Nothing to save', 'Cannot void', 'is already voided'].some((m) => e.message.includes(m));
      ok(expected, `R3/R4: step ${step} was refused for an expected reason (${e.message})`);
      refused++;
    }
  }
  const walk = await as(A, `select code, qty_on_hand from public.items where code like 'WALK-%'`);
  ok(walk.every((r) => r.qty_on_hand >= 0), 'R3: after 80 random operations no walk item is below 0');
  ok(await integrityClean(A), `R2: integrity clean after 80 random operations (${refused} were refused, ${made.length} saved)`);
  ok(refused > 0 && made.length > 20, 'the random walk exercised both saved and refused operations');

  // R2 negative check: stock_integrity_issues() must DETECT drift, otherwise every "integrity clean" check above proves nothing.
  const drift = await mkItem(A, 'RULE-DRIFT', 'red', 7);
  const bystander = await mkItem(A, 'RULE-NODRIFT', 'red', 3);
  ok(await integrityClean(A), 'R2 negative check setup: integrity is clean before the drift');
  await db.exec(`update public.items set qty_on_hand = 99 where id = '${drift}'`); // as superuser, bypassing the functions
  const found = await integrityRows(A);
  ok(found.length === 1 && found[0].item_id === drift && found[0].qty_on_hand === 99 && Number(found[0].qty_from_movements) === 7,
    `R2: stock_integrity_issues() reports exactly the drifted item (cache 99, movements say 7): ${JSON.stringify(found)}`);
  ok((await integrityRows(B)).length === 0 && await integrityClean(B), "R2/R11: user B's integrity check does not show user A's drifted item");
  await db.exec(`update public.items set qty_on_hand = 7 where id = '${drift}'`);
  ok(await integrityClean(A) && await qtyOf(A, bystander) === 3, 'R2: restoring the drifted quantity makes integrity clean again');
}
