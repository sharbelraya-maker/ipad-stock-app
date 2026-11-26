// Runs the migration on an in-memory Postgres (PGlite) with a tiny stand-in for
// Supabase's auth schema, then checks the stock logic and the security rules.
// Usage: npm run test:sql
import { readFileSync } from 'node:fs';
import { PGlite } from '@electric-sql/pglite';
import { pg_trgm } from '@electric-sql/pglite/contrib/pg_trgm';

const db = new PGlite({ extensions: { pg_trgm } });
const USER_A = '11111111-1111-1111-1111-111111111111';
const USER_B = '22222222-2222-2222-2222-222222222222';

let passed = 0;
let failed = 0;
function ok(cond, msg) {
  if (cond) { passed++; console.log('  ok  ', msg); }
  else { failed++; console.log('  FAIL', msg); }
}
async function expectError(fn, includes, msg) {
  try { await fn(); ok(false, `${msg} (no error thrown)`); }
  catch (e) { ok(String(e.message).includes(includes), `${msg} -> "${e.message}"`); }
}

// --- Supabase stand-in ------------------------------------------------------
await db.exec(`
  create role anon nologin; create role authenticated nologin; create role service_role nologin bypassrls;
  create schema auth;
  create table auth.users (id uuid primary key, email text);
  create function auth.uid() returns uuid language sql stable as
    $$ select nullif(current_setting('request.jwt.claim.sub', true), '')::uuid $$;
  grant usage on schema auth to anon, authenticated, service_role;
  grant usage on schema public to anon, authenticated, service_role;
  grant execute on function auth.uid() to anon, authenticated, service_role;
  insert into auth.users values ('${USER_A}', 'a@example.com'), ('${USER_B}', 'b@example.com');
`);

await db.exec(readFileSync(new URL('../supabase/migrations/0001_init.sql', import.meta.url), 'utf8'));
// Migration must be safe to run twice.
await db.exec(readFileSync(new URL('../supabase/migrations/0001_init.sql', import.meta.url), 'utf8'));
await db.exec(`grant usage on schema extensions to authenticated;`);
console.log('Migration ran twice without errors.');

async function as(user, sql, params = []) {
  await db.exec(`reset role; select set_config('request.jwt.claim.sub', '${user ?? ''}', false); set role ${user ? 'authenticated' : 'anon'};`);
  try { return (await db.query(sql, params)).rows; }
  finally { await db.exec('reset role;'); }
}
const one = async (user, sql, params) => (await as(user, sql, params))[0];

// --- Items and opening stock -------------------------------------------------
console.log('\nItems');
const itemA = (await one(USER_A, `select public.create_item('123', 'black', 'Linen shirt', 10.5, 29.99, 20, '2026-11-01') as id`)).id;
const itemB = (await one(USER_A, `select public.create_item('123', 'white', null, 10.5, 29.99, 5) as id`)).id;
const itemC = (await one(USER_A, `select public.create_item('1000', 'navy', null, 4, 9, 0) as id`)).id;
let a = await one(USER_A, `select * from public.items where id = $1`, [itemA]);
ok(a.qty_on_hand === 20, 'starting quantity booked (20)');
ok(Number(a.cost_price) === 10.5, 'cost price stored');
const opening = await as(USER_A, `select * from public.movements where type = 'STOCK_IN'`);
ok(opening.length === 2, 'opening stock created 2 STOCK_IN movements (none for qty 0)');
await expectError(() => as(USER_A, `select public.create_item(' 123 ', 'BLACK', null, 1, 2, 0)`), 'already exists', 'duplicate code+color is refused (case/space-insensitive)');
const sameForOther = await one(USER_B, `select public.create_item('123', 'black', null, 1, 2, 0) as id`);
ok(!!sameForOther.id, 'another user may have the same code (owner-scoped uniqueness)');

// --- Supplier delivery (Add item screen) --------------------------------------
console.log('\nSupplier delivery');
let sup = (await one(USER_B, `select public.receive_from_supplier('001', 'test', 'Test top', 5, 12, 10, null, '2026-11-20') as r`)).r;
ok(sup.created === true && sup.qty_before === 0 && sup.qty_after === 10, `new item created with 10 pcs (${JSON.stringify({ c: sup.created, b: sup.qty_before, a: sup.qty_after })})`);
const supMov = await one(USER_B, `select note, type from public.movements where id = $1`, [sup.movement_id]);
ok(supMov.type === 'STOCK_IN' && supMov.note === 'Supplier delivery', 'booked as a stock-in with note "Supplier delivery"');
const supRef = 'bbbbbbbb-0000-0000-0000-000000000001';
sup = (await one(USER_B, `select public.receive_from_supplier(' 001 ', 'TEST', '', 6.5, 14, 4, 'Invoice 77', null, $1) as r`, [supRef])).r;
let supItem = await one(USER_B, `select * from public.items where id = $1`, [sup.item_id]);
ok(sup.created === false && sup.qty_before === 10 && supItem.qty_on_hand === 14, 'existing item: 10 + 4 = 14 (matched case/space-insensitively)');
ok(supItem.cost_price === '6.50' && supItem.selling_price === '14.00' && supItem.description === 'Test top', 'new prices replace the old ones; blank description keeps the old one');
const supLine = await one(USER_B, `select cost_price from public.movement_lines where movement_id = $1`, [sup.movement_id]);
ok(supLine.cost_price === '6.50', 'the delivery is recorded at the new cost');
const supAgain = (await one(USER_B, `select public.receive_from_supplier('001', 'test', '', 6.5, 14, 4, 'Invoice 77', null, $1) as r`, [supRef])).r;
ok(supAgain.repeated === true && (await one(USER_B, `select qty_on_hand from public.items where id = $1`, [sup.item_id])).qty_on_hand === 14, 'same delivery sent twice is saved once');
await expectError(() => as(USER_B, `select public.receive_from_supplier('002', 'red', '', 1, 2, 0)`), 'quantity received', 'quantity 0 is refused');
await expectError(() => as(null, `select public.receive_from_supplier('002', 'red', '', 1, 2, 1)`), 'permission denied', 'anonymous visitors cannot record deliveries');

// --- Security ---------------------------------------------------------------
console.log('\nSecurity');
ok((await as(USER_B, `select * from public.items where id = $1`, [itemA])).length === 0, 'user B cannot see user A items');
await expectError(() => as(null, `select * from public.items`), 'permission denied', 'anonymous visitors cannot read items');
await expectError(() => as(USER_A, `update public.items set qty_on_hand = 999 where id = $1`, [itemA]), 'permission denied', 'qty_on_hand cannot be edited directly');
await expectError(() => as(USER_A, `insert into public.movements (type, note) values ('STOCK_IN', 'x')`), 'permission denied', 'movements cannot be inserted directly');
await expectError(() => as(USER_A, `insert into public.items (code, color) values ('9', 'red')`), 'permission denied', 'items cannot be inserted without the create function');
await expectError(() => as(USER_A, `update public.items set selling_price = 31 where id = $1`, [itemA]), 'permission denied', 'item details cannot be edited directly (only through Adjust > Item details)');
await expectError(() => as(USER_A, `delete from public.items where id = $1`, [itemA]), 'permission denied', 'items cannot be deleted');
const editId = (await one(USER_A, `select public.edit_item($1, '123', 'black', 'Linen shirt long sleeve', 10.5, 31, 'New price list') as id`, [itemA])).id;
ok((await one(USER_A, `select selling_price from public.items where id = $1`, [itemA])).selling_price === '31.00', 'Item details edit saved');
const editMov = await one(USER_A, `select type, note, changes, line_count from public.movements where id = $1`, [editId]);
ok(editMov.type === 'ITEM_EDIT' && editMov.note === 'New price list' && Object.keys(editMov.changes).join(',') === 'description,selling_price'
   && Number(editMov.changes.selling_price.old) === 29.99 && Number(editMov.changes.selling_price.new) === 31, `edit logged in History with old -> new: ${JSON.stringify(editMov.changes)}`);
ok((await one(USER_A, `select qty_on_hand from public.items where id = $1`, [itemA])).qty_on_hand === 20, 'editing details does not change stock');
await expectError(() => as(USER_A, `select public.edit_item($1, '123', 'black', 'Linen shirt long sleeve', 10.5, 31, 'again')`, [itemA]), 'Nothing changed', 'edit with no change refused');
await expectError(() => as(USER_A, `select public.edit_item($1, '123', 'white', '', 10.5, 31, 'oops')`, [itemA]), 'already exists', 'edit to an existing code + color refused');
await expectError(() => as(USER_A, `select public.edit_item($1, '123', 'black', '', 10.5, 32, '')`, [itemA]), 'reason', 'edit needs a reason');
await expectError(() => as(USER_A, `select public.void_movement($1)`, [editId]), "can't be voided", 'item edits cannot be voided');
await expectError(() => as(USER_B, `select public.void_movement($1)`, [opening[0].id]), 'not found', "user B cannot void user A's movement");
await expectError(() => as(null, `select public.create_movement('STOCK_IN', null, null, '', '[]')`), 'permission denied', 'anonymous visitors cannot call stock functions');

// --- Shops ------------------------------------------------------------------
console.log('\nShops');
const shop = (await one(USER_A, `insert into public.shops (name) values ('  Downtown ') returning *`));
ok(shop.name === 'Downtown', 'shop created and trimmed');
const shopB = (await one(USER_B, `insert into public.shops (name) values ('B shop') returning *`));
await expectError(() => as(USER_A, `insert into public.shops (name) values ('downtown')`), 'duplicate', 'duplicate shop name refused');

// --- Transfers --------------------------------------------------------------
console.log('\nTransfer out / receive back');
const t1 = (await one(USER_A, `select public.create_movement('TRANSFER_OUT', $1, '2026-11-10', 'weekly', $2::jsonb) as id`,
  [shop.id, JSON.stringify([{ item_id: itemA, quantity: 3 }, { item_id: itemB, quantity: 2 }, { item_id: itemA, quantity: 1 }])])).id;
a = await one(USER_A, `select qty_on_hand from public.items where id = $1`, [itemA]);
ok(a.qty_on_hand === 16, 'transfer out lowered stock 20 -> 16 (duplicate lines merged)');
const t1m = await one(USER_A, `select * from public.movements where id = $1`, [t1]);
ok(t1m.line_count === 2 && t1m.total_qty === 6, 'movement totals: 2 lines, 6 pieces');
ok(Number(t1m.total_cost) === 63 && Number(t1m.total_selling) === 31 * 4 + 29.99 * 2, 'movement cost/selling totals use price snapshot');
await expectError(() => as(USER_A, `select public.create_movement('TRANSFER_OUT', $1, null, '', $2::jsonb)`,
  [shop.id, JSON.stringify([{ item_id: itemB, quantity: 1 }, { item_id: itemC, quantity: 1 }])]), 'Not enough stock for 1000 - navy', 'over-transfer blocked with item name');
ok((await one(USER_A, `select qty_on_hand from public.items where id = $1`, [itemB])).qty_on_hand === 3, 'failed transfer changed nothing (all-or-nothing)');
await expectError(() => as(USER_A, `select public.create_movement('TRANSFER_OUT', null, null, '', $1::jsonb)`, [JSON.stringify([{ item_id: itemA, quantity: 1 }])]), 'Pick a shop', 'transfer needs a shop');
await expectError(() => as(USER_A, `select public.create_movement('TRANSFER_OUT', $1, null, '', $2::jsonb)`, [shopB.id, JSON.stringify([{ item_id: itemA, quantity: 1 }])]), 'Shop not found', "can't use another user's shop");
await expectError(() => as(USER_A, `select public.create_movement('STOCK_IN', $1, null, '', $2::jsonb)`, [shop.id, JSON.stringify([{ item_id: itemA, quantity: 1 }])]), 'has no shop', 'stock in has no shop');
await expectError(() => as(USER_A, `select public.create_movement('STOCK_IN', null, null, '', $1::jsonb)`, [JSON.stringify([{ item_id: itemA, quantity: 0 }])]), 'more than 0', 'zero quantity refused');
await expectError(() => as(USER_A, `select public.create_movement('STOCK_IN', null, null, '', $1::jsonb)`, [JSON.stringify([{ item_id: sameForOther.id, quantity: 1 }])]), 'no longer exists', "can't move another user's item");
await as(USER_A, `select public.create_movement('RECEIVE_BACK', $1, '2026-11-12', '', $2::jsonb)`, [shop.id, JSON.stringify([{ item_id: itemB, quantity: 1 }])]);
ok((await one(USER_A, `select qty_on_hand from public.items where id = $1`, [itemB])).qty_on_hand === 4, 'receive back raised stock 3 -> 4');
const ref = 'aaaaaaaa-0000-0000-0000-000000000001';
const r1 = (await one(USER_A, `select public.create_movement('RECEIVE_BACK', $1, null, '', $2::jsonb, $3) as id`, [shop.id, JSON.stringify([{ item_id: itemB, quantity: 1 }]), ref])).id;
const r2 = (await one(USER_A, `select public.create_movement('RECEIVE_BACK', $1, null, '', $2::jsonb, $3) as id`, [shop.id, JSON.stringify([{ item_id: itemB, quantity: 1 }]), ref])).id;
ok(r1 === r2 && (await one(USER_A, `select qty_on_hand from public.items where id = $1`, [itemB])).qty_on_hand === 5, 'same entry sent twice is saved once (4 -> 5, not 6)');
await as(USER_A, `select public.void_movement($1)`, [r1]);

// --- Adjustment -------------------------------------------------------------
console.log('\nAdjustment');
const adj = (await one(USER_A, `select public.create_movement('ADJUSTMENT', null, null, 'count', $1::jsonb) as id`,
  [JSON.stringify([{ item_id: itemA, counted_qty: 14 }, { item_id: itemB, counted_qty: 4 }, { item_id: itemC, counted_qty: 2 }])])).id;
ok((await one(USER_A, `select qty_on_hand from public.items where id = $1`, [itemA])).qty_on_hand === 14, 'count 14 applied (diff -2)');
ok((await one(USER_A, `select qty_on_hand from public.items where id = $1`, [itemC])).qty_on_hand === 2, 'count 2 applied (diff +2)');
const adjLines = await as(USER_A, `select * from public.movement_lines where movement_id = $1 order by quantity`, [adj]);
ok(adjLines.length === 2 && adjLines[0].quantity === -2 && adjLines[1].quantity === 2, 'unchanged item skipped; lines store the difference');
await expectError(() => as(USER_A, `select public.create_movement('ADJUSTMENT', null, null, '', $1::jsonb)`, [JSON.stringify([{ item_id: itemB, counted_qty: 4 }])]), 'Nothing to save', 'adjustment with no difference refused');

// --- Void ------------------------------------------------------------------
console.log('\nVoid');
await as(USER_A, `select public.void_movement($1, 'typo')`, [t1]);
ok((await one(USER_A, `select qty_on_hand from public.items where id = $1`, [itemA])).qty_on_hand === 18, 'voiding the transfer put 4 back (14 -> 18)');
await expectError(() => as(USER_A, `select public.void_movement($1)`, [t1]), 'already voided', 'cannot void twice');
// Opening stock of item B was 5; now 4+2 = 6 on hand. Transfer 6 out then try to void the opening stock.
await as(USER_A, `select public.create_movement('TRANSFER_OUT', $1, null, '', $2::jsonb)`, [shop.id, JSON.stringify([{ item_id: itemB, quantity: 6 }])]);
const openingB = (await one(USER_A, `select m.id from public.movements m join public.movement_lines l on l.movement_id = m.id where l.item_id = $1 and m.type = 'STOCK_IN'`, [itemB])).id;
await expectError(() => as(USER_A, `select public.void_movement($1)`, [openingB]), 'below zero', 'void that would make stock negative is blocked');
ok((await as(USER_A, `select * from public.stock_integrity_issues()`)).length === 0, 'integrity check: qty_on_hand matches history');

// --- Search ---------------------------------------------------------------
console.log('\nSearch');
let rows = await as(USER_A, `select code, color from public.search_items('123')`);
ok(rows.length === 2 && rows.every((r) => r.code === '123'), 'search "123" finds both colors');
rows = await as(USER_A, `select code from public.search_items('123 - black')`);
ok(rows.length === 1, 'search "123 - black" finds one');
rows = await as(USER_A, `select code from public.search_items('LINEN')`);
ok(rows.length === 1, 'search in description, case-insensitive');
rows = await as(USER_A, `select code from public.search_items('100%')`);
ok(rows.length === 0, 'wildcard characters are treated literally');
rows = await as(USER_A, `select code from public.search_items(null, null, 'code')`);
ok(rows.map((r) => r.code).join(',') === '123,123,1000', 'code sort is numeric-aware (123 before 1000)');
rows = await as(USER_A, `select code from public.search_items(null, 'NAVY')`);
ok(rows.length === 1, 'color filter');
const tot = await one(USER_A, `select * from public.stock_totals()`);
ok(Number(tot.total_pieces) === 18 + 0 + 2, `totals: ${tot.total_pieces} pieces, $${tot.total_cost} cost, $${tot.total_selling} selling`);
const opts = await one(USER_A, `select public.item_filter_options() as o`);
ok(opts.o.colors.length === 3 && opts.o.sizes === undefined, 'filter options (colors only)');
rows = await as(USER_A, `select * from public.list_movements(p_type => 'TRANSFER_OUT', p_include_voided => false)`);
ok(rows.length === 1 && rows[0].shop_name === 'Downtown', 'history filter by type, voided hidden');
rows = await as(USER_A, `select * from public.item_movements($1)`, [itemA]);
ok(rows.length === 4 && rows.some((r) => r.type === 'ITEM_EDIT'), 'item history lists its movements, including the details edit');

// --- Import ---------------------------------------------------------------
console.log('\nImport');
let res = await one(USER_A, `select public.import_items($1::jsonb, 'skip', false) as r`, [JSON.stringify([
  { code: '555', color: 'red', cost_price: 3, selling_price: 8, qty: 7 },
  { code: '123', color: 'black', qty: 50 },
  { code: '', color: 'red', qty: 1 },
])]);
ok(res.r.created === 1 && res.r.skipped === 2, `import skip mode: ${JSON.stringify(res.r)}`);
res = await one(USER_A, `select public.import_items($1::jsonb, 'add', true) as r`, [JSON.stringify([{ code: '123', color: 'Black', cost_price: 11, selling_price: 32, qty: 2 }])]);
a = await one(USER_A, `select * from public.items where id = $1`, [itemA]);
ok(a.qty_on_hand === 20 && a.cost_price === '11.00', 'import add mode added quantity and updated prices');
ok((await as(USER_A, `select * from public.stock_integrity_issues()`)).length === 0, 'integrity check still clean');

// --- Performance with 10,000 items -----------------------------------------
console.log('\nPerformance (10,000 items)');
await db.exec(`
  insert into public.items (owner_id, code, color, description, cost_price, selling_price, qty_on_hand)
  select '${USER_A}', (2000 + (g - 1) / 10)::text,
         (array['black','white','navy','red','beige','grey','olive','brown','pink','blue'])[((g - 1) % 10) + 1],
         'item ' || g, 5, 12, 0
    from generate_series(1, 10000) g;
  analyze public.items;`);
let t = performance.now();
rows = await as(USER_A, `select * from public.search_items('25 black', null, 'code', 60, 0)`);
ok(rows.length > 0, `search over 10k items: ${rows.length} rows in ${(performance.now() - t).toFixed(0)} ms`);
t = performance.now();
await as(USER_A, `select * from public.stock_totals()`);
ok(true, `totals over 10k items in ${(performance.now() - t).toFixed(0)} ms`);
t = performance.now();
rows = await as(USER_A, `select * from public.search_items(null, null, 'code', 60, 9000)`);
ok(rows.length === 60, `deep page (offset 9000) in ${(performance.now() - t).toFixed(0)} ms`);

// --- Seed and clear scripts --------------------------------------------------
console.log('\nSeed / clear scripts');
await db.exec(`truncate public.movement_lines, public.movements, public.items, public.shops restart identity;`);
t = performance.now();
await db.exec(readFileSync(new URL('../supabase/seed/seed_fake_items.sql', import.meta.url), 'utf8').replace('CHANGE-ME@example.com', 'a@example.com'));
const seeded = await one(USER_A, `select count(*)::int as n from public.items`);
ok(seeded.n === 5000, `seed created ${seeded.n} items in ${((performance.now() - t) / 1000).toFixed(1)} s`);
ok((await as(USER_A, `select * from public.stock_integrity_issues()`)).length === 0, 'seeded stock matches its movement history');
const hist = await one(USER_A, `select count(*)::int as n from public.list_movements(p_limit => 200)`);
ok(hist.n === 61, `seed created ${hist.n} movements (1 opening + 60 transfers)`);
t = performance.now();
rows = await as(USER_A, `select * from public.search_items('10042', null, 'code', 60, 0)`);
ok(rows.length === 10, `search "10042" on seeded data: ${rows.length} rows in ${(performance.now() - t).toFixed(0)} ms`);
await db.exec(readFileSync(new URL('../supabase/seed/clear_all_data.sql', import.meta.url), 'utf8'));
ok((await one(USER_A, `select count(*)::int as n from public.items`)).n === 0, 'clear script removed everything');

console.log(`\n${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
