// import_items: atomic batch, overflow, blank prices, p_update_prices, raw error texts (lead L1).
import { USER_A as A, ok, expectError, known, errorOf, as, one, mkItem, qtyOf, integrityClean, countRows } from './harness.mjs';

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
  ok(e1 !== null && e1.includes('check constraint'), `R4: a negative price makes the DB refuse the batch -> "${e1}"`);
  ok(await countRows('items') === items0 && await countRows('movements') === mov0 && await countRows('movement_lines') === lines0,
    'R4: the whole batch rolled back: no items, movements or lines were added');
  ok((await as(A, `select * from public.items where code like 'IMP-%'`)).length === 0, 'R4: the good rows before the bad one were not kept');
  known('F-01', e1 !== null && !e1.includes('violates check constraint'),
    'L1: import_items refuses a negative price with a readable message (actual: raw Postgres text, see above)');

  // Overflow quantity
  const e2 = await errorOf(() => imp([{ code: 'IMP-OVF', color: 'red', qty: 3000000000 }]));
  ok(e2 !== null && e2.includes('out of range'), `L1: a 3-billion qty is refused by the DB -> "${e2}"`);
  ok((await as(A, `select * from public.items where code = 'IMP-OVF'`)).length === 0, 'L1: ...and nothing was created');
  known('F-01', e2 !== null && !e2.includes('out of range for type integer'),
    'L1: import_items refuses an overflow qty with a readable message (actual: raw Postgres text, see above)');
  const e2b = await errorOf(() => imp([{ code: 'IMP-DEC', color: 'red', qty: 1.5 }]));
  ok(e2b !== null && e2b.includes('integer'), `current behaviour: a fractional qty (1.5) is refused with raw text -> "${e2b}"`);
  const e2c = await errorOf(() => imp([{ code: 'IMP-HUGE', color: 'red', cost_price: 99999999999 }]));
  ok(e2c !== null && e2c.includes('overflow'), `current behaviour: a price beyond numeric(12,2) is refused with raw text -> "${e2c}"`);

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
  ok(e4 !== null && e4.includes('invalid input syntax'), `current behaviour: empty STRINGS (not null) for prices are refused with raw text -> "${e4}"`);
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
