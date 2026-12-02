// import_items: atomic batch, overflow, blank prices, p_update_prices, raw error texts (lead L1).
import { USER_A as A, ok, expectError, known, isAppRefusal, errorOf, as, one, mkItem, move, qtyOf, integrityClean, countRows } from './harness.mjs';

// Raw Postgres wording that must never reach the user (F-01 / L6).
const RAW = /violates|check constraint|out of range|overflow|invalid input syntax|relation "|SQLSTATE|public\./i;

const imp = (rows, existing = 'skip', updatePrices = false) =>
  one(A, `select public.import_items($1::jsonb, $2, $3) as r`, [JSON.stringify(rows), existing, updatePrices]).then((x) => x.r);

export async function run() {
  console.log('\nImport (batch atomicity, overflow, blanks, price update) - lead L1');

  // One bad row rolls back the whole batch
  const items0 = await countRows('items');
  const mov0 = await countRows('movements');
  const lines0 = await countRows('movement_lines');
  const bad = [
    { code: 'IMP-G1', color: 'red', cost_price: 3, selling_price: 8, qty: 4 },
    { code: 'IMP-G2', color: 'red', cost_price: 3, selling_price: 8, qty: 5 },
    { code: 'IMP-BAD', color: 'red', cost_price: -1, selling_price: 8, qty: 1 },
  ];
  const e1 = await errorOf(() => imp(bad));
  ok(e1 !== null && e1.includes('IMP-BAD - red') && e1.includes('negative') && !RAW.test(e1), `R4/F-01: a negative price refuses the batch with a readable message naming the item -> "${e1}"`);
  ok(await countRows('items') === items0 && await countRows('movements') === mov0 && await countRows('movement_lines') === lines0,
    'R4: the whole batch rolled back: no items, movements or lines were added');
  ok((await as(A, `select * from public.items where code like 'IMP-%'`)).length === 0, 'R4: the good rows before the bad one were not kept');

  // Overflow quantity
  const e2 = await errorOf(() => imp([{ code: 'IMP-OVF', color: 'red', qty: 3000000000 }]));
  ok(e2 !== null && e2.includes('IMP-OVF - red') && e2.includes('too large') && !RAW.test(e2), `L1/F-01: a 3-billion qty is refused with a readable message naming the item -> "${e2}"`);
  ok((await as(A, `select * from public.items where code = 'IMP-OVF'`)).length === 0, 'L1: ...and nothing was created');
  const e2b = await errorOf(() => imp([{ code: 'IMP-DEC', color: 'red', qty: 1.5 }]));
  ok(e2b !== null && e2b.includes('IMP-DEC - red') && e2b.includes('whole number') && !RAW.test(e2b), `F-01: a fractional qty (1.5) is refused with a readable message -> "${e2b}"`);
  const e2c = await errorOf(() => imp([{ code: 'IMP-HUGE', color: 'red', cost_price: 99999999999 }]));
  ok(e2c !== null && e2c.includes('IMP-HUGE - red') && e2c.includes('too large') && !RAW.test(e2c), `F-01: a cost price beyond numeric(12,2) is refused with a readable message -> "${e2c}"`);
  const e2d = await errorOf(() => imp([{ code: 'IMP-HUGE', color: 'red', selling_price: 99999999999 }]));
  ok(e2d !== null && e2d.includes('Selling price') && e2d.includes('too large') && !RAW.test(e2d), `F-01: a selling price beyond numeric(12,2) is refused with a readable message -> "${e2d}"`);
  const e2e = await errorOf(() => imp([{ code: 'IMP-NEGS', color: 'red', selling_price: -0.5 }]));
  ok(e2e !== null && e2e.includes('IMP-NEGS - red') && e2e.includes('Selling price') && e2e.includes('negative') && !RAW.test(e2e), `F-01: a negative selling price is refused with a readable message -> "${e2e}"`);
  const e2f = await errorOf(() => imp([{ code: 'IMP-TXT', color: 'red', cost_price: 'abc' }]));
  ok(e2f !== null && e2f.includes('IMP-TXT - red') && e2f.includes('must be a number') && !RAW.test(e2f), `F-01: a text price is refused with a readable message -> "${e2f}"`);
  const e2g = await errorOf(() => imp([{ code: 'IMP-TXTQ', color: 'red', qty: 'many' }]));
  ok(e2g !== null && e2g.includes('IMP-TXTQ - red') && e2g.includes('Quantity') && !RAW.test(e2g), `F-01: a text qty is refused with a readable message -> "${e2g}"`);
  ok((await as(A, `select * from public.items where code in ('IMP-DEC','IMP-HUGE','IMP-NEGS','IMP-TXT','IMP-TXTQ')`)).length === 0, 'R4/F-01: none of the refused rows was saved');
  const okOdd = await imp([{ code: 'IMP-WHOLE', color: 'red', qty: 5.0, cost_price: '2.50' }]);
  ok(okOdd.created === 1 && (await one(A, `select qty_on_hand, cost_price from public.items where code = 'IMP-WHOLE'`)).qty_on_hand === 5, 'F-01: a whole qty written 5.0 and a price sent as the text "2.50" still import');
  const okMaxPrice = await imp([{ code: 'IMP-MAXP', color: 'red', cost_price: 9999999999.99, selling_price: 9999999999.99 }]);
  ok(okMaxPrice.created === 1, 'F-01: the largest price numeric(12,2) holds (9999999999.99) is accepted');

  // F-12: movements.total_qty is an integer, so a movement whose quantities add up past 2147483647 is refused in plain words. Each row is valid.
  const e2h = await errorOf(() => imp([{ code: 'IMP-SUM1', color: 'red', qty: 2147483647 }, { code: 'IMP-SUM2', color: 'red', qty: 5 }]));
  ok(isAppRefusal(e2h) && !RAW.test(e2h) && e2h.includes('too large'), `F-12: a batch whose rows add up past 2147483647 pieces is refused with a readable message -> "${e2h}"`);
  ok((await as(A, `select * from public.items where code like 'IMP-SUM%'`)).length === 0, 'F-12: ...and the whole batch rolled back');
  const big = 2147483647;
  const sumA = await mkItem(A, 'SUM-A', 'red', 0);
  const sumB = await mkItem(A, 'SUM-B', 'red', 0);
  const sumMovs = await countRows('movements');
  const tooMuch = {
    'two items': [{ item_id: sumA, quantity: big }, { item_id: sumB, quantity: 1 }],
    'the same item twice': [{ item_id: sumA, quantity: big }, { item_id: sumA, quantity: 1 }],
  };
  for (const [name, lines] of Object.entries(tooMuch)) {
    await expectError(() => move(A, 'STOCK_IN', null, null, '', lines), 'too large (the most is 2,147,483,647 pieces)', `F-12: create_movement refuses a total above the limit (${name})`);
  }
  ok(await qtyOf(A, sumA) === 0 && await qtyOf(A, sumB) === 0 && await countRows('movements') === sumMovs, 'R4 / F-12: the refused movements changed no stock and saved nothing');
  const full = await move(A, 'STOCK_IN', null, null, '', [{ item_id: sumA, quantity: big - 1 }, { item_id: sumB, quantity: 1 }]);
  const fullHead = await one(A, `select total_qty, line_count from public.movements where id = $1`, [full]);
  ok(fullHead.total_qty === big && fullHead.line_count === 2, 'F-12: the header of a total of exactly 2147483647 stores that total and 2 lines');
  ok(await qtyOf(A, sumA) === big - 1 && await qtyOf(A, sumB) === 1 && await integrityClean(A), 'F-12: a total of exactly 2147483647 pieces is still saved');
  await move(A, 'STOCK_IN', null, null, '', [{ item_id: sumB, quantity: big - 1 }]);
  const cntMovs = await countRows('movements');
  await expectError(() => move(A, 'ADJUSTMENT', null, null, '', [{ item_id: sumA, counted_qty: 0 }, { item_id: sumB, counted_qty: 0 }]), 'too large (the most is 2,147,483,647 pieces)', 'F-12: a count that takes out more than the limit in total is refused too');
  ok(await qtyOf(A, sumA) === big - 1 && await qtyOf(A, sumB) === big && await integrityClean(A), 'R4 / F-12: the refused count changed no stock');
  ok(await countRows('movements') === cntMovs, 'R4 / F-12: the refused count saved no movement');

  // F-14: movements.total_cost / total_selling are numeric(14,2), so a movement worth 1,000,000,000,000.00 or more overflows them.
  const pricey = await mkItem(A, 'VALUE-BIG', 'red', 0, 9999999999.99, 1);
  const e14 = await errorOf(() => move(A, 'STOCK_IN', null, null, '', [{ item_id: pricey, quantity: 200 }]));
  ok(e14 !== null && await qtyOf(A, pricey) === 0, `F-14 current behaviour: a movement worth 2 trillion is refused and changes no stock -> "${e14}"`);
  known('F-14', isAppRefusal(e14) && !RAW.test(e14), 'F-14: a movement whose value is past 999,999,999,999.99 is refused with a readable message (actual: raw "numeric field overflow")');

  // Stock total overflow when adding
  const near = await mkItem(A, 'IMP-NEAR', 'red', 2000000000);
  const e3 = await errorOf(() => imp([{ code: 'IMP-NEAR', color: 'red', qty: 2000000000 }], 'add'));
  ok(e3 !== null, `adding past the integer limit is refused -> "${e3}"`);
  ok(await qtyOf(A, near) === 2000000000 && await integrityClean(A), 'R3: the failed add changed nothing and integrity is clean');
  const mid = await imp([{ code: 'IMP-MAX', color: 'red', qty: 2147483647 }]);
  ok(mid.created === 1, 'qty 2147483647 (the integer maximum) is accepted for a new item');

  // Blank prices -> 0, negative qty -> 0
  const r = await imp([
    { code: 'IMP-BLANK', color: 'red', qty: 3 },
    { code: 'IMP-NULL', color: 'red', cost_price: null, selling_price: null, qty: null },
    { code: 'IMP-NEGQ', color: 'red', cost_price: 1, selling_price: 2, qty: -5 },
  ]);
  ok(r.created === 3, 'three items created');
  const blank = await one(A, `select cost_price, selling_price, qty_on_hand, description from public.items where code = 'IMP-BLANK'`);
  ok(blank.cost_price === '0.00' && blank.selling_price === '0.00' && blank.qty_on_hand === 3 && blank.description === '', 'blank (missing) prices import as 0.00 and keep the quantity');
  const nul = await one(A, `select cost_price, selling_price, qty_on_hand from public.items where code = 'IMP-NULL'`);
  ok(nul.cost_price === '0.00' && nul.selling_price === '0.00' && nul.qty_on_hand === 0, 'null prices and qty import as 0');
  const negq = await one(A, `select qty_on_hand from public.items where code = 'IMP-NEGQ'`);
  ok(negq.qty_on_hand === 0, 'a negative qty imports as 0 (no stock-out through import)');
  const e4 = await errorOf(() => imp([{ code: 'IMP-STR', color: 'red', cost_price: '', selling_price: '', qty: '' }]));
  ok(e4 !== null && e4.includes('IMP-STR - red') && e4.includes('must be a number') && !RAW.test(e4), `F-01: empty STRINGS (not null) for prices are refused with a readable message -> "${e4}"`);
  const e4b = await errorOf(() => imp([{ code: 'IMP-STRQ', color: 'red', qty: '' }]));
  ok(e4b !== null && e4b.includes('IMP-STRQ - red') && e4b.includes('Quantity') && !RAW.test(e4b), `F-01: an empty STRING qty is refused with a readable message -> "${e4b}"`);
  const rnd = await imp([{ code: 'IMP-RND', color: 'red', cost_price: 10.005, selling_price: 0.125 }]);
  const rr = await one(A, `select cost_price, selling_price from public.items where code = 'IMP-RND'`);
  ok(rnd.created === 1 && rr.cost_price === '10.01' && rr.selling_price === '0.13', 'R12: prices are rounded to 2 decimals as numeric (10.005 -> 10.01, 0.125 -> 0.13)');
  await expectError(() => imp([{ code: 'X', color: 'y' }], 'merge'), 'Unknown option', 'unknown existing-items option is refused');
  await expectError(() => as(null, `select public.import_items('[]'::jsonb)`), 'permission denied', 'R11: anonymous visitors cannot import');

  // p_update_prices with 'skip'
  const ex = await mkItem(A, 'IMP-SKIP', 'red', 5, 10, 20, 'Old description');
  let u = await imp([{ code: ' imp-skip ', color: 'RED', description: '', cost_price: 11, selling_price: 25, qty: 100 }], 'skip', false);
  ok(u.skipped === 1 && u.updated === 0 && u.created === 0 && u.movement_id === null, 'skip + no price update: the existing item is skipped, no movement');
  u = await imp([{ code: ' imp-skip ', color: 'RED', description: '', cost_price: 11, selling_price: 25, qty: 100 }], 'skip', true);
  const after = await one(A, `select cost_price, selling_price, qty_on_hand, description from public.items where id = $1`, [ex]);
  ok(u.updated === 1 && u.skipped === 0 && u.movement_id === null, 'skip + update prices: counted as updated, no stock movement');
  ok(after.cost_price === '11.00' && after.selling_price === '25.00' && after.qty_on_hand === 5, 'skip + update prices: prices replaced, quantity NOT added (stays 5)');
  ok(after.description === 'Old description', 'a blank description in the file keeps the existing one');
  u = await imp([{ code: 'IMP-SKIP', color: 'red', description: 'New description', cost_price: 12, selling_price: 26, qty: 1 }], 'skip', true);
  ok((await one(A, `select description from public.items where id = $1`, [ex])).description === 'New description', 'a non-blank description in the file replaces the old one');
  u = await imp([{ code: 'IMP-SKIP', color: 'red', cost_price: 13, selling_price: 27, qty: 7 }], 'add', true);
  ok(u.updated === 1 && await qtyOf(A, ex) === 12, 'add + update prices: quantity added (5 + 7 = 12)');
  ok(await integrityClean(A), 'R2: integrity clean after the import checks');

  // Same new item twice in one batch
  const dup = await imp([{ code: 'IMP-DUP', color: 'red', qty: 2 }, { code: 'imp-dup', color: 'RED', qty: 3 }], 'add');
  ok(dup.created === 1 && dup.updated === 1, 'R6: the same item twice in a batch (different case) is one item');
  const dupItem = await one(A, `select id, qty_on_hand from public.items where lower(code) = 'imp-dup'`);
  ok(dupItem.qty_on_hand === 5, 'R6: ...and the quantities add up (2 + 3)');
  const dup2 = await imp([{ code: 'IMP-DUP2', color: 'red', qty: 2 }, { code: 'imp-dup2', color: 'RED', qty: 3 }], 'skip');
  ok(dup2.created === 1 && dup2.skipped === 1 && (await one(A, `select qty_on_hand from public.items where code = 'IMP-DUP2'`)).qty_on_hand === 2, 'R6: skip mode: the second copy is skipped');
}
