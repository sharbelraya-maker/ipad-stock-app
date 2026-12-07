-- 0004: F-02. receive_from_supplier answers a resend with what was SAVED.
--
-- Before: a resend with the same client_ref saved nothing (rule 5 held) but the reply said
-- qty_after = qty_before + the NEW quantity and created = false, so a retry after a lost
-- answer (quantity corrected 4 -> 9) told the screen "now 9" while 4 were in stock.
-- Now: the reply of a resend is built from the saved movement line: its quantity, qty_before,
-- qty_after, and whether that first call created the item. Both replies also carry `quantity`
-- (pieces actually booked) so the screen never has to guess it from the form.
--
-- Safe to run twice (create or replace). Same signature, so existing grants stay; they are restated below.

create or replace function public.receive_from_supplier(
  p_code        text,
  p_color       text,
  p_description text,
  p_cost        numeric,
  p_selling     numeric,
  p_qty         integer,
  p_note        text default null,
  p_date        date default null,
  p_client_ref  uuid default null
) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_uid     uuid := auth.uid();
  v_item    record;
  v_item_id uuid;
  v_created boolean := false;
  v_mov     uuid;
  v_before  integer;
  v_after   integer;
  v_saved   integer;
  v_first_created boolean;
  v_code    text;
  v_color   text;
begin
  if v_uid is null then
    raise exception 'You are not signed in.' using errcode = '42501';
  end if;
  if coalesce(btrim(p_code), '') = '' then
    raise exception 'Code is required.' using errcode = '22023';
  end if;
  if coalesce(btrim(p_color), '') = '' then
    raise exception 'Color is required.' using errcode = '22023';
  end if;
  if p_qty is null or p_qty < 1 then
    raise exception 'Enter the quantity received (1 or more).' using errcode = '22023';
  end if;
  if coalesce(p_cost, 0) < 0 or coalesce(p_selling, 0) < 0 then
    raise exception 'Prices cannot be negative.' using errcode = '22023';
  end if;

  -- Same entry sent twice on a bad connection: return what was saved the first time.
  -- The item was created by that first call exactly when it was inserted in the same
  -- transaction as the movement (same now()). This relies on both created_at columns defaulting to
  -- now(); if either default ever becomes clock_timestamp(), change this (test: "F-02: resend for an
  -- existing item ... created false" in tests/sql/idempotency.mjs).
  -- item_code / item_color name the SAVED item: the resend may carry a corrected code or color.
  if p_client_ref is not null then
    select m.id, l.item_id, l.quantity, l.qty_before, l.qty_after, (i.created_at = m.created_at), i.code, i.color
      into v_mov, v_item_id, v_saved, v_before, v_after, v_first_created, v_code, v_color
      from public.movements m
      join public.movement_lines l on l.movement_id = m.id
      join public.items i on i.id = l.item_id
     where m.owner_id = v_uid and m.client_ref = p_client_ref
     limit 1;
    if v_mov is not null then
      return jsonb_build_object('item_id', v_item_id, 'movement_id', v_mov, 'created', v_first_created,
                                'item_code', v_code, 'item_color', v_color, 'quantity', v_saved, 'qty_before', v_before, 'qty_after', v_after,
                                'repeated', true);
    end if;
  end if;

  select id, qty_on_hand into v_item
    from public.items
   where owner_id = v_uid and lower(code) = lower(btrim(p_code)) and lower(color) = lower(btrim(p_color))
   for update;

  if not found then
    insert into public.items (owner_id, code, color, description, cost_price, selling_price)
    values (v_uid, p_code, p_color, coalesce(p_description, ''), round(coalesce(p_cost, 0), 2), round(coalesce(p_selling, 0), 2))
    returning id, qty_on_hand into v_item;
    v_created := true;
  else
    update public.items
       set cost_price    = round(coalesce(p_cost, 0), 2),
           selling_price = round(coalesce(p_selling, 0), 2),
           description   = case when coalesce(btrim(p_description), '') <> '' then p_description else description end
     where id = v_item.id;
  end if;

  v_before := v_item.qty_on_hand;
  v_mov := public.create_movement('STOCK_IN', null, coalesce(p_date, current_date),
             coalesce(nullif(btrim(coalesce(p_note, '')), ''), 'Supplier delivery'),
             jsonb_build_array(jsonb_build_object('item_id', v_item.id, 'quantity', p_qty)),
             p_client_ref);

  return jsonb_build_object('item_id', v_item.id, 'movement_id', v_mov, 'created', v_created,
                            'quantity', p_qty, 'qty_before', v_before, 'qty_after', v_before + p_qty,
                            'repeated', false);
end $$;

revoke all on function public.receive_from_supplier(text, text, text, numeric, numeric, integer, text, date, uuid) from public, anon;
grant execute on function public.receive_from_supplier(text, text, text, numeric, numeric, integer, text, date, uuid) to authenticated;
