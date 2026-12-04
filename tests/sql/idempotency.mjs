// client_ref: repeated sends, and a ref reused across functions (lead L5).
import { USER_A as A, USER_B as B, db, ok, one, mkItem, mkShop, qtyOf, integrityClean, countRows, errorOf } from './harness.mjs';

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

  // L5 / F-04: one ref across functions. The second call is refused with a readable message and saves nothing.
  const REUSED = 'already used for a different save';
  const ref3 = 'cccccccc-0000-0000-0000-000000000003';
  await one(A, `select public.create_movement('STOCK_IN', null, null, 'plain', $1::jsonb, $2) as id`, [JSON.stringify([{ item_id: it, quantity: 1 }]), ref3]);
  const other = await mkItem(A, 'IDEM-OTHER', 'red', 0);
  const movs0 = await countRows('movements');
  const supErr = await errorOf(() => one(A, `select public.receive_from_supplier('IDEM-OTHER', 'red', '', 1, 2, 7, null, null, $1) as r`, [ref3]));
  ok(supErr !== null && supErr.includes(REUSED), `L5 / F-04: a ref used by another movement does not swallow a different delivery -> "${supErr}"`);
  ok(await qtyOf(A, other) === 0 && await countRows('movements') === movs0, 'L5 / F-04: ...and the refused delivery saved nothing (IDEM-OTHER stays at 0 pieces)');
  // reverse direction: ref first used by a supplier delivery, then create_movement
  const ref4 = 'cccccccc-0000-0000-0000-000000000004';
  const s1 = (await one(A, `select public.receive_from_supplier('IDEM-1', 'red', '', 5, 15, 3, null, null, $1) as r`, [ref4])).r;
  const afterS1 = await countRows('movements');
  const rbErr = await errorOf(() => one(A, `select public.create_movement('RECEIVE_BACK', $1, null, '', $2::jsonb, $3) as id`, [shop.id, JSON.stringify([{ item_id: other, quantity: 4 }]), ref4]));
  ok(rbErr !== null && rbErr.includes(REUSED), `L5 / F-04: a ref used by a supplier delivery does not swallow a RECEIVE_BACK (reverse direction) -> "${rbErr}"`);
  // the same STOCK_IN type made by another function: the type alone can't tell them apart
  const siErr = await errorOf(() => one(A, `select public.create_movement('STOCK_IN', null, null, '', $1::jsonb, $2) as id`, [JSON.stringify([{ item_id: other, quantity: 4 }]), ref4]));
  ok(siErr !== null && siErr.includes(REUSED), `L5 / F-04: a ref used by a supplier delivery does not swallow a STOCK_IN either (reverse direction, same type) -> "${siErr}"`);
  // ref across edit_item, both ways
  const ref5 = 'cccccccc-0000-0000-0000-000000000005';
  const ed5 = (await one(A, `select public.edit_item($1, 'IDEM-OTHER', 'red', 'Edit via ref', 1, 2, 'why', null, $2) as id`, [other, ref5])).id;
  const edErr = await errorOf(() => one(A, `select public.create_movement('STOCK_IN', null, null, '', $1::jsonb, $2) as id`, [JSON.stringify([{ item_id: other, quantity: 4 }]), ref5]));
  ok(edErr !== null && edErr.includes(REUSED), `L5 / F-04: a ref used by edit_item does not swallow a STOCK_IN -> "${edErr}"`);
  const ed2Err = await errorOf(() => one(A, `select public.edit_item($1, 'IDEM-OTHER', 'red', 'Other edit', 1, 2, 'why', null, $2) as id`, [other, ref4]));
  ok(ed2Err !== null && ed2Err.includes(REUSED), `L5 / F-04: a ref used by a supplier delivery does not swallow an item edit -> "${ed2Err}"`);
  const rcvErr = await errorOf(() => one(A, `select public.receive_from_supplier('IDEM-OTHER', 'red', '', 1, 2, 7, null, null, $1) as r`, [ref5]));
  ok(rcvErr !== null && rcvErr.includes(REUSED), `L5 / F-04: a ref used by edit_item does not swallow a delivery -> "${rcvErr}"`);
  ok(await qtyOf(A, other) === 0 && (await one(A, `select description from public.items where id = $1`, [other])).description === 'Edit via ref' && await countRows('movements') === afterS1 + 1,
    'L5 / F-04: none of the refused calls moved stock, changed the item or saved a movement');
  // create_movement then edit_item (the direction not covered above), and one create_movement type then another
  const ref8 = 'cccccccc-0000-0000-0000-000000000008';
  const t8 = (await one(A, `select public.create_movement('TRANSFER_OUT', $1, null, '', $2::jsonb, $3) as id`, [shop.id, JSON.stringify([{ item_id: it, quantity: 1 }]), ref8])).id;
  const before8 = { movs: await countRows('movements'), it: await qtyOf(A, it), other: await qtyOf(A, other) };
  const refused = async (name, sql, params) => {
    const err = await errorOf(() => one(A, sql, params));
    ok(err !== null && err.includes(REUSED), `L5 / F-04: ${name} -> "${err}"`);
  };
  await refused('a ref used by create_movement does not swallow an item edit', `select public.edit_item($1, 'IDEM-OTHER', 'red', 'Third edit', 1, 2, 'why', null, $2) as id`, [other, ref8]);
  await refused('a ref used by a TRANSFER_OUT does not swallow a RECEIVE_BACK (same function, other type)', `select public.create_movement('RECEIVE_BACK', $1, null, '', $2::jsonb, $3) as id`, [shop.id, JSON.stringify([{ item_id: other, quantity: 4 }]), ref8]);
  await refused('a ref used by create_movement with no type at all is refused', `select public.create_movement(null, null, null, '', $1::jsonb, $2) as id`, [JSON.stringify([{ item_id: other, quantity: 4 }]), ref8]);
  // rows saved before 0008 have made_by null: the type still tells different entries apart, and resends still work
  await db.exec(`update public.movements set made_by = null where client_ref in ('${ref4}', '${ref5}', '${ref8}')`);
  await refused('a delivery saved before 0008: its ref does not swallow a RECEIVE_BACK', `select public.create_movement('RECEIVE_BACK', $1, null, '', $2::jsonb, $3) as id`, [shop.id, JSON.stringify([{ item_id: other, quantity: 4 }]), ref4]);
  await refused('a delivery saved before 0008: its ref does not swallow an item edit', `select public.edit_item($1, 'IDEM-OTHER', 'red', 'Fourth edit', 1, 2, 'why', null, $2) as id`, [other, ref4]);
  await refused('an item edit saved before 0008: its ref does not swallow a delivery', `select public.receive_from_supplier('IDEM-OTHER', 'red', '', 1, 2, 7, null, null, $1) as r`, [ref5]);
  const lDel = (await one(A, `select public.receive_from_supplier('IDEM-1', 'red', '', 5, 15, 3, null, null, $1) as r`, [ref4])).r;
  const lMov = (await one(A, `select public.create_movement('TRANSFER_OUT', $1, null, '', $2::jsonb, $3) as id`, [shop.id, JSON.stringify([{ item_id: it, quantity: 1 }]), ref8])).id;
  const lEd = (await one(A, `select public.edit_item($1, 'IDEM-OTHER', 'red', 'Edit via ref', 1, 2, 'why', null, $2) as id`, [other, ref5])).id;
  ok(lDel.repeated === true && lDel.movement_id === s1.movement_id && lMov === t8 && lEd === ed5,
    'R5 / F-04: resends of a delivery, a transfer and an item edit saved before 0008 still return the first save');
  ok(await countRows('movements') === before8.movs && await qtyOf(A, it) === before8.it && await qtyOf(A, other) === before8.other && (await one(A, `select description from public.items where id = $1`, [other])).description === 'Edit via ref',
    'R5 / F-04: ...and neither those resends nor the refusals above saved a movement, moved stock or changed the item');
  // An overlapping resend can't run here (PGlite has one connection): check that a delivery holds a lock on its ref until it commits.
  await db.exec(`begin; select set_config('request.jwt.claim.sub', '${A}', true); set local role authenticated; select public.receive_from_supplier('IDEM-LOCK', 'red', '', 1, 2, 1, null, null, 'cccccccc-0000-0000-0000-000000000009'); reset role;`);
  const locks = (await db.query(`select count(*)::int as n from pg_locks where locktype = 'advisory' and objsubid = 1
    and (classid::bigint << 32 | objid::bigint) = hashtextextended('${A}' || 'cccccccc-0000-0000-0000-000000000009', 0)`)).rows[0].n;
  await db.exec('rollback;');
  ok(locks === 1 && await countRows('items', `code = 'IDEM-LOCK'`) === 0, 'R5 / F-04: a delivery with a client_ref holds one advisory lock until it commits, so an overlapping resend waits for it');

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
