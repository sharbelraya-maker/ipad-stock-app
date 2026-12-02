// client_ref: repeated sends, and a ref reused across functions (lead L5).
import { USER_A as A, USER_B as B, ok, known, one, mkItem, mkShop, qtyOf, integrityClean, countRows, errorOf, isAppRefusal } from './harness.mjs';

export async function run() {
  console.log('\nIdempotency (client_ref) - lead L5');
  const it = await mkItem(A, 'IDEM-1', 'red', 10, 5, 12);
  const shop = await mkShop(A, 'IdemShop');

  // edit_item repeated
  const ref1 = 'cccccccc-0000-0000-0000-000000000001';
  const e1 = (await one(A, `select public.edit_item($1, 'IDEM-1', 'red', 'Edited', 5, 15, 'price list', null, $2) as id`, [it, ref1])).id;
  const edits0 = await countRows('movements', `type = 'ITEM_EDIT'`);
  const e2 = (await one(A, `select public.edit_item($1, 'IDEM-1', 'red', 'Edited', 5, 15, 'price list', null, $2) as id`, [it, ref1])).id;
  ok(e1 === e2 && await countRows('movements', `type = 'ITEM_EDIT'`) === edits0, 'R5: edit_item with the same client_ref returns the first edit and logs it once');
  const e3 = (await one(A, `select public.edit_item($1, 'IDEM-1', 'red', 'Edited again', 5, 99, 'other', null, $2) as id`, [it, ref1])).id;
  ok(e3 === e1 && (await one(A, `select selling_price from public.items where id = $1`, [it])).selling_price === '15.00', 'R5: a resend with different values returns the first result and applies nothing');
  ok(await qtyOf(A, it) === 10, 'R8: edits never move stock');

  // create_movement repeated with a different quantity
  const ref2 = 'cccccccc-0000-0000-0000-000000000002';
  const m1 = (await one(A, `select public.create_movement('TRANSFER_OUT', $1, null, '', $2::jsonb, $3) as id`, [shop.id, JSON.stringify([{ item_id: it, quantity: 2 }]), ref2])).id;
  const m2 = (await one(A, `select public.create_movement('TRANSFER_OUT', $1, null, '', $2::jsonb, $3) as id`, [shop.id, JSON.stringify([{ item_id: it, quantity: 5 }]), ref2])).id;
  ok(m1 === m2 && await qtyOf(A, it) === 8, 'R5: create_movement resent with a different qty returns the first one and moves nothing more (10 - 2 = 8)');
  // a ref belongs to its owner: another user may use the same value
  const itB = await mkItem(B, 'IDEM-B', 'red', 5);
  const mb = (await one(B, `select public.create_movement('STOCK_IN', null, null, '', $1::jsonb, $2) as id`, [JSON.stringify([{ item_id: itB, quantity: 1 }]), ref2])).id;
  ok(mb !== m1 && await qtyOf(B, itB) === 6, 'R5/R11: a client_ref is scoped to its owner (user B can use the same value)');

  // L5: one ref across functions
  const ref3 = 'cccccccc-0000-0000-0000-000000000003';
  const base = (await one(A, `select public.create_movement('STOCK_IN', null, null, 'plain', $1::jsonb, $2) as id`, [JSON.stringify([{ item_id: it, quantity: 1 }]), ref3])).id;
  const other = await mkItem(A, 'IDEM-OTHER', 'red', 0);
  const movs0 = await countRows('movements');
  // errorOf: when F-04 is fixed (a clear error, or a real save) the run reports it instead of crashing
  let sup = null;
  const supErr = await errorOf(async () => { sup = (await one(A, `select public.receive_from_supplier('IDEM-OTHER', 'red', '', 1, 2, 7, null, null, $1) as r`, [ref3])).r; });
  const swallowed = sup !== null && sup.repeated === true;
  if (swallowed) ok(sup.movement_id === base && sup.item_id === it,
    'L5 current behaviour: receive_from_supplier with a ref already used by create_movement reports "repeated" and returns THAT unrelated movement');
  if (swallowed) ok(await qtyOf(A, other) === 0 && await countRows('movements') === movs0, 'L5 current behaviour: ...and saves nothing (IDEM-OTHER stays at 0 pieces)');
  known('F-04', !swallowed && sup !== null ? sup.repeated === false && await qtyOf(A, other) === 7 : isAppRefusal(supErr),
    'L5: a ref used by another movement does not swallow a different delivery (actual: silently saved nothing)');
  // reverse direction: ref first used by a supplier delivery, then create_movement
  const ref4 = 'cccccccc-0000-0000-0000-000000000004';
  const s1 = (await one(A, `select public.receive_from_supplier('IDEM-1', 'red', '', 5, 15, 3, null, null, $1) as r`, [ref4])).r;
  let cm = null;
  const cmErr = await errorOf(async () => { cm = (await one(A, `select public.create_movement('RECEIVE_BACK', $1, null, '', $2::jsonb, $3) as id`, [shop.id, JSON.stringify([{ item_id: other, quantity: 4 }]), ref4])).id; });
  known('F-04', cm === null ? isAppRefusal(cmErr) : cm !== s1.movement_id, 'L5: a ref used by a supplier delivery does not swallow a RECEIVE_BACK (reverse direction)');
  if (cm !== null) ok(cm === s1.movement_id && await qtyOf(A, other) === 0, 'L5 current behaviour: create_movement with a ref used by a supplier delivery returns the delivery and saves nothing');
  // ref across edit_item
  const ref5 = 'cccccccc-0000-0000-0000-000000000005';
  const ed = (await one(A, `select public.edit_item($1, 'IDEM-OTHER', 'red', 'Edit via ref', 1, 2, 'why', null, $2) as id`, [other, ref5])).id;
  let cm2 = null;
  const cm2Err = await errorOf(async () => { cm2 = (await one(A, `select public.create_movement('STOCK_IN', null, null, '', $1::jsonb, $2) as id`, [JSON.stringify([{ item_id: other, quantity: 4 }]), ref5])).id; });
  known('F-04', cm2 === null ? isAppRefusal(cm2Err) : cm2 !== ed, 'L5: a ref used by edit_item does not swallow a STOCK_IN');
  if (cm2 !== null) ok(cm2 === ed && await qtyOf(A, other) === 0, 'L5 current behaviour: create_movement with a ref used by edit_item returns the ITEM_EDIT and saves nothing');

  // supplier resend with a different qty: the reply must describe what was SAVED (DB side of lead L2)
  const ref6 = 'cccccccc-0000-0000-0000-000000000006';
  const first = (await one(A, `select public.receive_from_supplier('IDEM-SUP', 'red', '', 1, 2, 4, null, null, $1) as r`, [ref6])).r;
  const again = (await one(A, `select public.receive_from_supplier('IDEM-SUP', 'red', '', 1, 2, 9, null, null, $1) as r`, [ref6])).r;
  const supItem = await one(A, `select qty_on_hand from public.items where code = 'IDEM-SUP'`);
  ok(first.qty_after === 4 && again.repeated === true && supItem.qty_on_hand === 4, 'R5: a supplier delivery resent with a different qty saves once (4 pieces on hand, not 13)');
  ok(again.qty_after === 4 && again.created === true,
    `L2 (DB side): the "repeated" reply describes the saved delivery (qty_after 4, created true); actual qty_after=${again.qty_after}, created=${again.created}`);
  ok(again.quantity === 4 && again.qty_before === 0 && again.item_code === 'IDEM-SUP' && again.item_color === 'red',
    `F-02: the repeated reply carries the saved line (quantity 4, qty_before 0, item IDEM-SUP red); actual ${JSON.stringify(again)}`);
  // a resend for an item that already existed: created must be false, numbers from the saved line (10 -> 13, not +9)
  await mkItem(A, 'IDEM-EX', 'blue', 10, 5, 12);
  await new Promise((r) => setTimeout(r, 5)); // PGlite's now() has millisecond steps: without a pause the item and the delivery can get the same created_at, which receive_from_supplier reads as 'created by this call'
  const ref7 = 'cccccccc-0000-0000-0000-000000000007';
  const exFirst = (await one(A, `select public.receive_from_supplier('IDEM-EX', 'blue', '', 5, 12, 3, null, null, $1) as r`, [ref7])).r;
  const exAgain = (await one(A, `select public.receive_from_supplier('IDEM-EX', 'blue', '', 5, 12, 9, null, null, $1) as r`, [ref7])).r;
  ok(exFirst.created === false && exAgain.repeated === true && exAgain.created === false && exAgain.quantity === 3 && exAgain.qty_before === 10 && exAgain.qty_after === 13,
    `F-02: resend for an existing item says created false, quantity 3, 10 -> 13; actual ${JSON.stringify(exAgain)}`);
  // the resend carries a corrected code: the reply still names the item that was really saved
  const exFixed = (await one(A, `select public.receive_from_supplier('IDEM-EX-TYPO', 'blue', '', 5, 12, 3, null, null, $1) as r`, [ref7])).r;
  ok(exFixed.repeated === true && exFixed.item_code === 'IDEM-EX' && exFixed.item_color === 'blue' && await one(A, `select 1 as x from public.items where code = 'IDEM-EX-TYPO'`) === undefined,
    `F-02: resend with a changed code names the saved item (IDEM-EX) and creates no new item; actual ${JSON.stringify(exFixed)}`);
  ok(await integrityClean(A) && await integrityClean(B), 'R2: integrity clean after all the idempotency checks');
}
