// Shops: deactivated shops (lead L3), renames in History.
import { USER_A as A, ok, expectError, known, as, one, mkItem, mkShop, move, qtyOf, integrityClean } from './harness.mjs';

export async function run() {
  console.log('\nShops (deactivated shop - lead L3, rename shows in History)');
  const shop = await mkShop(A, 'ShopOne');
  const it = await mkItem(A, 'SHOP-1', 'red', 20);
  const before = await move(A, 'TRANSFER_OUT', shop.id, null, 'first', [{ item_id: it, quantity: 2 }]);

  // Rename shows everywhere
  await as(A, `update public.shops set name = '  Renamed Shop ' where id = $1`, [shop.id]);
  ok((await one(A, `select name from public.shops where id = $1`, [shop.id])).name === 'Renamed Shop', 'a shop rename is trimmed');
  const hist = await as(A, `select shop_name from public.list_movements(p_shop_id => $1)`, [shop.id]);
  ok(hist.length === 1 && hist[0].shop_name === 'Renamed Shop', 'a shop rename shows on old movements in History (list_movements)');
  const ih = await as(A, `select shop_name from public.item_movements($1) where type = 'TRANSFER_OUT'`, [it]);
  ok(ih.length === 1 && ih[0].shop_name === 'Renamed Shop', 'a shop rename shows in the item history (item_movements)');
  const other = await mkShop(A, 'ShopTwo');
  await expectError(() => as(A, `update public.shops set name = 'renamed SHOP' where id = $1`, [other.id]), 'duplicate', 'R6-style: renaming a shop to an existing name (any case) is refused');
  await expectError(() => as(A, `update public.shops set name = '   ' where id = $1`, [other.id]), 'violates check', 'a blank shop name is refused');

  // L3: deactivated shop
  await as(A, `update public.shops set active = false where id = $1`, [other.id]);
  ok((await one(A, `select active from public.shops where id = $1`, [other.id])).active === false, 'L3 setup: shop deactivated');
  let out = null;
  let outErr = null;
  try { out = await move(A, 'TRANSFER_OUT', other.id, null, '', [{ item_id: it, quantity: 3 }]); } catch (e) { outErr = e.message; }
  ok(out !== null && await qtyOf(A, it) === 15, 'L3 current behaviour: a transfer OUT to a deactivated shop is accepted by the database (20 - 2 - 3 = 15)');
  known('F-03', outErr !== null && await qtyOf(A, it) === 18, 'L3: transfer out to a deactivated shop is refused (actual: only the UI hides deactivated shops)');
  let back = null;
  try { back = await move(A, 'RECEIVE_BACK', other.id, null, '', [{ item_id: it, quantity: 1 }]); } catch (e) { back = null; }
  ok(back !== null, 'L3 current behaviour: a RECEIVE_BACK from a deactivated shop is accepted too');
  ok((await as(A, `select * from public.list_movements(p_shop_id => $1)`, [other.id])).length === 2, 'History still lists movements of a deactivated shop');
  await as(A, `update public.shops set active = true where id = $1`, [other.id]);
  ok(before !== null && await integrityClean(A), 'R2: integrity clean after the shop checks');
}
