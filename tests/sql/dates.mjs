// Movement dates (lead L4): any date is accepted, including the future and the far past.
import { USER_A as A, ok, known, as, one, mkItem, mkShop, move, qtyOf, integrityClean, errorOf, isAppRefusal } from './harness.mjs';

const iso = (d) => (d instanceof Date ? d.toISOString().slice(0, 10) : String(d));

export async function run() {
  console.log('\nDates (future and far-past - lead L4)');
  const shop = await mkShop(A, 'DateShop');
  const it = await mkItem(A, 'DATE-1', 'red', 50);
  const today = iso((await one(A, `select current_date as d`)).d);

  const dNull = await move(A, 'STOCK_IN', null, null, '', [{ item_id: it, quantity: 1 }]);
  ok(iso((await one(A, `select date from public.movements where id = $1`, [dNull])).date) === today, 'no date given: the movement is dated today');

  // Wrapped so that a fixed app reports "now behaves as expected" (known) instead of crashing the run.
  let future = null; let past = null;
  const futureErr = await errorOf(async () => { future = await move(A, 'TRANSFER_OUT', shop.id, '2099-12-31', 'future', [{ item_id: it, quantity: 2 }]); });
  const pastErr = await errorOf(async () => { past = await move(A, 'RECEIVE_BACK', shop.id, '1900-01-01', 'far past', [{ item_id: it, quantity: 3 }]); });
  known('F-05', isAppRefusal(futureErr) && isAppRefusal(pastErr),
    'L4: a future or implausibly old movement date is refused (actual: accepted; the intended rule is for the owner to decide)');
  // Every check below needs the 2099 and 1900 movements (including the History sort/filter ones), so once the app
  // refuses those dates they no longer apply; the F-05 known() above then reports the fix.
  if (future === null || past === null) return;
  const futureRow = await one(A, `select date from public.movements where id = $1`, [future]);
  const pastRow = await one(A, `select date from public.movements where id = $1`, [past]);
  ok(iso(futureRow.date) === '2099-12-31', 'L4 current behaviour: a movement dated 2099-12-31 (future) is accepted');
  ok(iso(pastRow.date) === '1900-01-01', 'L4 current behaviour: a movement dated 1900-01-01 (far past) is accepted');
  ok(await qtyOf(A, it) === 50 + 1 - 2 + 3 && await integrityClean(A), 'dates do not affect stock: both movements applied (50 + 1 - 2 + 3 = 52)');

  // The other date-taking functions behave the same
  const sup = (await one(A, `select public.receive_from_supplier('DATE-1', 'red', '', 1, 2, 1, null, '2050-01-01') as r`)).r;
  ok(iso((await one(A, `select date from public.movements where id = $1`, [sup.movement_id])).date) === '2050-01-01', 'L4 current behaviour: receive_from_supplier accepts a future date');
  const ed = (await one(A, `select public.edit_item($1, 'DATE-1', 'red', 'dated edit', 1, 2, 'why', '1950-05-05') as id`, [it])).id;
  ok(iso((await one(A, `select date from public.movements where id = $1`, [ed])).date) === '1950-05-05', 'L4 current behaviour: edit_item accepts a far-past date');

  // History ordering and filters with such dates
  const list = await as(A, `select id, date from public.list_movements(p_item_id => $1)`, [it]);
  ok(iso(list[0].date) === '2099-12-31' && iso(list[list.length - 1].date) === '1900-01-01', 'History sorts by date: the 2099 movement is first and the 1900 movement last');
  ok((await as(A, `select * from public.list_movements(p_item_id => $1, p_from => '2099-01-01')`, [it])).length === 1, 'History filter "from" is inclusive and finds the 2099 movement');
  ok((await as(A, `select * from public.list_movements(p_item_id => $1, p_to => '1900-01-01')`, [it])).length === 1, 'History filter "to" is inclusive and finds the 1900 movement');
  ok((await as(A, `select * from public.list_movements(p_item_id => $1, p_from => '2000-01-01', p_to => '2000-12-31')`, [it])).length === 0, 'History filter for a range with no movements is empty');
}
