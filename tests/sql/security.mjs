// Security: backup_log rules, cross-user reads through the list functions, restore_finish, direct writes.
import { db, USER_A as A, USER_B as B, ok, expectError, as, one, mkItem, mkShop, move, qtyOf } from './harness.mjs';

export async function run() {
  console.log('\nSecurity (RLS, grants, cross-user access)');

  // --- backup_log -------------------------------------------------------------
  await as(A, `insert into public.backup_log (source) values ('app')`);
  await as(B, `insert into public.backup_log (source) values ('app')`);
  await expectError(() => as(A, `insert into public.backup_log (source) values ('github')`), 'row-level security', "R11: a user can't insert a backup_log row with source 'github'");
  await expectError(() => as(A, `insert into public.backup_log (source) values ('other')`), 'violates', 'backup_log source must be app or github');
  await expectError(() => as(A, `insert into public.backup_log (owner_id, source) values ('${B}', 'app')`), 'permission denied', "R11: a user can't write backup_log rows for someone else (owner_id is not insertable)");
  await expectError(() => as(A, `insert into public.backup_log (owner_id, source) values (null, 'github')`), 'permission denied', "R11: a user can't insert a null-owner (GitHub) backup row");
  await expectError(() => as(A, `update public.backup_log set source = 'app'`), 'permission denied', 'R11: backup_log rows cannot be updated');
  await expectError(() => as(A, `delete from public.backup_log`), 'permission denied', 'R11: backup_log rows cannot be deleted');
  await expectError(() => as(null, `select * from public.backup_log`), 'permission denied', 'R11: anonymous visitors cannot read backup_log');
  await db.exec(`insert into public.backup_log (owner_id, source) values (null, 'github')`);   // what the weekly GitHub backup does (service role)
  const logA = await as(A, `select owner_id, source from public.backup_log`);
  ok(logA.some((r) => r.owner_id === null && r.source === 'github'), 'R11: a user can read the GitHub (owner_id is null) backup rows');
  ok(logA.some((r) => r.owner_id === A && r.source === 'app'), 'R11: a user can read their own app backup rows');
  ok(logA.every((r) => r.owner_id === A || r.owner_id === null), "R11: a user can't see other users' backup rows");
  const logB = await as(B, `select owner_id from public.backup_log`);
  ok(logB.every((r) => r.owner_id === B || r.owner_id === null) && logB.some((r) => r.owner_id === B), "R11: user B sees only their own and the shared rows");

  // --- Another user's item through the list functions ----------------------------
  const secShop = await mkShop(A, 'SecShop');
  const secItem = await mkItem(A, 'SEC-1', 'red', 10, 4, 9);
  const secMove = await move(A, 'TRANSFER_OUT', secShop.id, null, '', [{ item_id: secItem, quantity: 2 }]);
  ok((await as(A, `select * from public.item_movements($1)`, [secItem])).length === 2, 'security setup: the owner sees both movements of the item');
  ok((await as(B, `select * from public.item_movements($1)`, [secItem])).length === 0, "R11: item_movements returns nothing for another user's item");
  ok((await as(B, `select * from public.list_movements(p_item_id => $1)`, [secItem])).length === 0, "R11: list_movements filtered by another user's item returns nothing");
  ok((await as(B, `select * from public.list_movements(p_shop_id => $1)`, [secShop.id])).length === 0, "R11: list_movements filtered by another user's shop returns nothing");
  ok((await as(B, `select * from public.list_movements(p_limit => 200)`)).every((r) => r.id !== secMove), "R11: list_movements never lists another user's movement");
  ok((await as(B, `select * from public.search_items('SEC-1')`)).length === 0, "R11: search_items never returns another user's item");
  ok((await as(B, `select * from public.movement_lines where item_id = $1`, [secItem])).length === 0, "R11: another user's movement lines are invisible");
  ok((await as(B, `select * from public.shops where id = $1`, [secShop.id])).length === 0, "R11: another user's shops are invisible");
  ok(Number((await one(B, `select item_count from public.stock_totals('SEC-1')`)).item_count) === 0, "R11: stock_totals ignores another user's items");
  ok((await as(B, `select * from public.stock_integrity_issues()`)).length === 0, "R11: stock_integrity_issues only looks at the caller's own rows");
  await expectError(() => as(B, `select public.edit_item($1, 'SEC-1', 'red', 'hacked', 1, 1, 'x')`, [secItem]), 'Item not found', "R11: user B cannot edit user A's item");
  await expectError(() => as(B, `select public.create_movement('STOCK_IN', null, null, '', $1::jsonb)`, [JSON.stringify([{ item_id: secItem, quantity: 5 }])]), 'no longer exists', "R11: user B cannot move user A's item");
  const bDelivery = (await one(B, `select public.receive_from_supplier('SEC-1', 'red', '', 1, 2, 3) as r`)).r;
  ok(bDelivery.created === true && bDelivery.item_id !== secItem && await qtyOf(A, secItem) === 8, "R11: user B delivering code SEC-1 creates B's own item and does not touch A's stock");

  // --- restore_finish is for the service role only -------------------------------
  await expectError(() => as(A, `select public.restore_finish()`), 'permission denied', 'R1/R11: restore_finish is not callable by authenticated users');
  await expectError(() => as(null, `select public.restore_finish()`), 'permission denied', 'R1/R11: restore_finish is not callable by anonymous visitors');
  let svc = null;
  try { await db.exec(`set role service_role; select public.restore_finish(); reset role;`); } catch (e) { svc = e.message; await db.exec('reset role;'); }
  ok(svc === null, `restore_finish is callable by service_role${svc ? ' -> ' + svc : ''}`);

  // --- Direct writes ------------------------------------------------------------
  await expectError(() => as(A, `update public.shops set owner_id = '${B}' where id = $1`, [secShop.id]), 'permission denied', 'R11: a direct update of shops.owner_id is refused (column grant)');
  await expectError(() => as(A, `insert into public.shops (owner_id, name) values ('${B}', 'planted')`), 'permission denied', "R11: a shop cannot be created for another owner");
  await expectError(() => as(A, `delete from public.shops where id = $1`, [secShop.id]), 'permission denied', 'shops cannot be deleted (history keeps pointing at them)');
  await expectError(() => as(null, `select * from public.shops`), 'permission denied', 'R11: anonymous visitors cannot read shops');
  const hijack = await as(B, `update public.shops set name = 'hijacked' where id = $1 returning id`, [secShop.id]);
  ok(hijack.length === 0 && (await one(A, `select name from public.shops where id = $1`, [secShop.id])).name === 'SecShop', "R11: user B cannot rename user A's shop (RLS hides the row)");
  const own = await as(A, `update public.shops set name = 'SecShop2', active = true where id = $1 returning name`, [secShop.id]);
  ok(own.length === 1 && own[0].name === 'SecShop2', 'a user can rename their own shop');
  await expectError(() => as(A, `update public.movements set note = 'x' where id = $1`, [secMove]), 'permission denied', 'R1: movements cannot be updated directly');
  await expectError(() => as(A, `delete from public.movements where id = $1`, [secMove]), 'permission denied', 'R1: movements cannot be deleted directly');
  await expectError(() => as(A, `insert into public.movement_lines (movement_id, item_id, quantity, qty_before, qty_after, cost_price, selling_price) values ($1, $2, 1, 0, 1, 0, 0)`, [secMove, secItem]), 'permission denied', 'R1: movement lines cannot be inserted directly');
  await expectError(() => as(A, `update public.movement_lines set quantity = 99 where movement_id = $1`, [secMove]), 'permission denied', 'R1: movement lines cannot be updated directly');
  await expectError(() => as(A, `delete from public.movement_lines where movement_id = $1`, [secMove]), 'permission denied', 'R1: movement lines cannot be deleted directly');
  await expectError(() => as(null, `select public.void_movement($1)`, [secMove]), 'permission denied', 'R11: anonymous visitors cannot void');
  await expectError(() => as(null, `select * from public.search_items('x')`), 'permission denied', 'R11: anonymous visitors cannot search');
  await expectError(() => as(null, `select * from public.list_movements()`), 'permission denied', 'R11: anonymous visitors cannot read history');
  await expectError(() => as(null, `select public.edit_item($1, 'a', 'b', '', 1, 1, 'x')`, [secItem]), 'permission denied', 'R11: anonymous visitors cannot edit items');
}
