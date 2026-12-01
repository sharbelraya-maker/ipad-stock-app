// Search: wildcard and escape characters are literal; limit/offset clamping on every paged function.
import { db, USER_A as A, ok, as, one, mkItem, mkShop } from './harness.mjs';

const codes = (rows) => rows.map((r) => r.code).sort().join(',');

export async function run() {
  console.log('\nSearch (literal _ \\ %, quotes, limit/offset clamping)');
  await mkItem(A, 'SRCH_1', 'red');
  await mkItem(A, 'SRCHX1', 'red');
  await mkItem(A, 'SB\\1', 'red');
  await mkItem(A, 'SB1', 'red');
  await mkItem(A, '50%OFF', 'red');
  await mkItem(A, "O'BRIEN", 'red', 0, 1, 2, 'Say "hi"; drop table items');

  const s = (text, ...rest) => as(A, `select code from public.search_items($1${rest.length ? ', ' + rest.join(', ') : ''})`, [text]);
  ok(codes(await s('srch_1')) === 'SRCH_1', 'underscore is literal: "srch_1" finds only SRCH_1, not SRCHX1');
  ok(codes(await s('srch_')) === 'SRCH_1', 'underscore is literal: "srch_" finds only SRCH_1');
  ok(codes(await s('srchx')) === 'SRCHX1', '"srchx" finds only SRCHX1');
  ok(codes(await s('_')) === 'SRCH_1', 'a lone "_" matches only text that contains an underscore (not every item)');
  ok(codes(await s('sb\\1')) === 'SB\\1', 'backslash is literal: "sb\\1" finds only SB\\1');
  ok(codes(await s('sb\\')) === 'SB\\1', 'a trailing backslash does not break the query and finds SB\\1');
  ok(codes(await s('\\')) === 'SB\\1', 'a lone backslash matches only text that contains a backslash');
  ok(codes(await s('sb1')) === 'SB1', '"sb1" does not match the backslash item');
  ok(codes(await s('50%')) === '50%OFF', 'percent is literal: "50%" finds the item with a % in its code');
  ok((await s('%')).length === 1, 'a lone "%" matches only items containing a percent sign');
  ok(codes(await s("o'brien")) === "O'BRIEN", 'a single quote in the search text is handled');
  ok(codes(await s(`"hi"; drop table items`)) === "O'BRIEN", 'quotes and SQL in the search text are only text');
  ok((await s("' or '1'='1")).length === 0, 'an injection-style search text matches nothing');
  ok((await one(A, `select count(*)::int as n from public.items`)).n > 0, 'the items table is still there after the injection-style searches');
  const bySort = (await as(A, `select code from public.search_items('srch', null, $1)`, ['code; drop table items'])).map((r) => r.code);
  const byCode = (await as(A, `select code from public.search_items('srch', null, 'code')`)).map((r) => r.code);
  ok(bySort.length === 2 && bySort.join() === byCode.join(), 'an unknown sort value is ignored (falls back to code order: same rows, same order as sort "code")');
  ok((await one(A, `select count(*)::int as n from public.items`)).n > 0, 'the items table is still there after the unknown sort value');
  ok((await s('   ')).length > 5, 'a blank search returns everything');
  ok((await as(A, `select code from public.search_items('srch', 'RED')`)).length === 2, 'colour filter is case-insensitive and combines with search');
  ok((await as(A, `select code from public.search_items(null, 'red; drop table items')`)).length === 0, 'a colour filter with SQL in it is only text');

  // --- search_items limit/offset ---
  await db.exec(`insert into public.items (owner_id, code, color, description, cost_price, selling_price, qty_on_hand)
    select '${A}', 'CLAMP-' || lpad(g::text, 4, '0'), 'red', '', 0, 0, 0 from generate_series(1, 600) g;`);
  const lim = async (limit, offset) => (await as(A, `select code from public.search_items('clamp-', null, 'code', $1, $2)`, [limit, offset]));
  ok((await lim(10, 0)).length === 10, 'limit 10 returns 10 rows');
  ok((await lim(0, 0)).length === 1, 'limit 0 is clamped up to 1 row');
  ok((await lim(-5, 0)).length === 1, 'a negative limit is clamped up to 1 row');
  ok((await lim(10000, 0)).length === 500, 'limit 10000 is clamped down to 500 rows');
  ok((await lim(null, 0)).length === 60, 'a null limit uses the default (60)');
  const first = (await lim(5, 0)).map((r) => r.code).join();
  ok((await lim(5, -50)).map((r) => r.code).join() === first, 'a negative offset is treated as 0 (same first page)');
  ok((await lim(5, null)).map((r) => r.code).join() === first, 'a null offset is treated as 0');
  ok((await lim(10, 595)).length === 5, 'a page that runs off the end returns the rest (offset 595 of 600 -> 5)');
  ok((await lim(10, 5000)).length === 0, 'an offset past the end returns no rows (and no error)');
  const p1 = (await lim(500, 0)).map((r) => r.code);
  const p2 = (await lim(500, 500)).map((r) => r.code);
  ok(p1.length === 500 && p2.length === 100 && new Set([...p1, ...p2]).size === 600, 'two pages (500 + 100) cover all 600 items with no overlap');
  await db.exec(`delete from public.items where code like 'CLAMP-%'`);

  // --- list_movements / item_movements limit/offset ---
  const shop = await mkShop(A, 'ClampShop');
  const it = await mkItem(A, 'CLAMP-ITEM', 'red');
  await db.exec(`
    with m as (insert into public.movements (owner_id, type, date, note)
                 select '${A}', 'STOCK_IN', date '2020-01-01' + g, 'bulk' from generate_series(1, 250) g returning id)
    insert into public.movement_lines (owner_id, movement_id, item_id, quantity, qty_before, qty_after, cost_price, selling_price)
      select '${A}', id, '${it}', 1, 0, 1, 0, 0 from m;`);
  const lm = (limit, offset, extra = '') => as(A, `select id from public.list_movements(p_item_id => '${it}', p_limit => $1, p_offset => $2${extra})`, [limit, offset]);
  ok((await lm(0, 0)).length === 1, 'list_movements: limit 0 is clamped up to 1');
  ok((await lm(10000, 0)).length === 200, 'list_movements: limit 10000 is clamped down to 200');
  ok((await lm(null, 0)).length === 50, 'list_movements: a null limit uses the default (50)');
  ok((await lm(5, -9)).map((r) => r.id).join() === (await lm(5, 0)).map((r) => r.id).join(), 'list_movements: a negative offset is treated as 0');
  ok((await lm(200, 200)).length === 50, 'list_movements: page 2 of 250 holds the remaining 50');
  const im = (limit, offset) => as(A, `select movement_id from public.item_movements('${it}', $1, $2)`, [limit, offset]);
  ok((await im(0, 0)).length === 1, 'item_movements: limit 0 is clamped up to 1');
  ok((await im(10000, 0)).length === 200, 'item_movements: limit 10000 is clamped down to 200');
  ok((await im(5, -9)).map((r) => r.movement_id).join() === (await im(5, 0)).map((r) => r.movement_id).join(), 'item_movements: a negative offset is treated as 0');
  await db.exec(`delete from public.movements where note = 'bulk'`);
  const bulkLeft = Number((await db.query(`select count(*)::int as n from public.movements where note = 'bulk'`)).rows[0].n);
  ok((await as(A, `select * from public.item_movements('${it}')`)).length === 0 && bulkLeft === 0, 'cleanup: the bulk movements (and their lines) are gone');
}
