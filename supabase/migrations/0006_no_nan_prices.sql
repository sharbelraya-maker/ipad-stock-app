-- 0006: a price of NaN is refused (finding F-13, docs/TEST-FINDINGS.md).
-- Before: 'NaN' is a valid Postgres numeric and NaN >= 0 is true, so a signed-in user calling the API directly could store it.
-- create_item and edit_item are the bodies from 0001, receive_from_supplier the one from 0004, each plus the NaN check.
-- import_items already refuses it (0002). Safe to run twice (create or replace keeps the grants).
-- Changes no table and no stock; it does not correct NaN prices saved earlier.

create or replace function public.create_item(
  p_code        text,
  p_color       text,
  p_description text,
  p_cost        numeric,
  p_selling     numeric,
  p_qty         integer,
  p_date        date default null
) returns uuid
language plpgsql security definer set search_path = '' as $$
declare
  v_uid uuid := auth.uid();
  v_id  uuid;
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
  -- NaN passes "< 0" and the table's ">= 0" check, so it is refused by name.
  if p_cost = 'NaN' or p_selling = 'NaN' then
    raise exception 'Prices must be numbers.' using errcode = '22023';
  end if;
  if coalesce(p_cost, 0) < 0 or coalesce(p_selling, 0) < 0 or coalesce(p_qty, 0) < 0 then
    raise exception 'Prices and quantity cannot be negative.' using errcode = '22023';
  end if;

  begin
    insert into public.items (owner_id, code, color, description, cost_price, selling_price)
    values (v_uid, p_code, p_color, coalesce(p_description, ''),
            round(coalesce(p_cost, 0), 2), round(coalesce(p_selling, 0), 2))
    returning id into v_id;
  exception when unique_violation then
    raise exception 'This item already exists: %.', public.item_label(btrim(p_code), btrim(p_color))
      using errcode = '23505';
  end;

  if coalesce(p_qty, 0) > 0 then
    perform public.create_movement('STOCK_IN', null, coalesce(p_date, current_date), 'Opening stock',
      jsonb_build_array(jsonb_build_object('item_id', v_id, 'quantity', p_qty)));
  end if;

  return v_id;
end $$;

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
  -- NaN passes "< 0" and the table's ">= 0" check, so it is refused by name.
  if p_cost = 'NaN' or p_selling = 'NaN' then
    raise exception 'Prices must be numbers.' using errcode = '22023';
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

create or replace function public.edit_item(
  p_item_id     uuid,
  p_code        text,
  p_color       text,
  p_description text,
  p_cost        numeric,
  p_selling     numeric,
  p_reason      text,
  p_date        date default null,
  p_client_ref  uuid default null
) returns uuid
language plpgsql security definer set search_path = '' as $$
declare
  v_uid     uuid := auth.uid();
  v_old     record;
  v_id      uuid;
  v_changes jsonb := '{}'::jsonb;
  v_code    text := btrim(coalesce(p_code, ''));
  v_color   text := btrim(coalesce(p_color, ''));
  v_desc    text := btrim(coalesce(p_description, ''));
  v_cost    numeric := round(coalesce(p_cost, 0), 2);
  v_sell    numeric := round(coalesce(p_selling, 0), 2);
begin
  if v_uid is null then
    raise exception 'You are not signed in.' using errcode = '42501';
  end if;
  if coalesce(btrim(p_reason), '') = '' then
    raise exception 'Enter a reason for the change.' using errcode = '22023';
  end if;
  if v_code = '' then
    raise exception 'Code is required.' using errcode = '22023';
  end if;
  if v_color = '' then
    raise exception 'Color is required.' using errcode = '22023';
  end if;
  -- NaN passes "< 0" and the table's ">= 0" check, so it is refused by name.
  if p_cost = 'NaN' or p_selling = 'NaN' then
    raise exception 'Prices must be numbers.' using errcode = '22023';
  end if;
  if v_cost < 0 or v_sell < 0 then
    raise exception 'Prices cannot be negative.' using errcode = '22023';
  end if;

  if p_client_ref is not null then
    select id into v_id from public.movements where owner_id = v_uid and client_ref = p_client_ref;
    if found then
      return v_id;
    end if;
  end if;

  select * into v_old from public.items where id = p_item_id and owner_id = v_uid for update;
  if not found then
    raise exception 'Item not found.' using errcode = '22023';
  end if;

  if v_code <> v_old.code then
    v_changes := v_changes || jsonb_build_object('code', jsonb_build_object('old', v_old.code, 'new', v_code));
  end if;
  if v_color <> v_old.color then
    v_changes := v_changes || jsonb_build_object('color', jsonb_build_object('old', v_old.color, 'new', v_color));
  end if;
  if v_desc <> v_old.description then
    v_changes := v_changes || jsonb_build_object('description', jsonb_build_object('old', v_old.description, 'new', v_desc));
  end if;
  if v_cost <> v_old.cost_price then
    v_changes := v_changes || jsonb_build_object('cost_price', jsonb_build_object('old', v_old.cost_price, 'new', v_cost));
  end if;
  if v_sell <> v_old.selling_price then
    v_changes := v_changes || jsonb_build_object('selling_price', jsonb_build_object('old', v_old.selling_price, 'new', v_sell));
  end if;
  if v_changes = '{}'::jsonb then
    raise exception 'Nothing changed.' using errcode = '22023';
  end if;

  begin
    update public.items
       set code = v_code, color = v_color, description = v_desc, cost_price = v_cost, selling_price = v_sell
     where id = p_item_id;
  exception when unique_violation then
    raise exception '% already exists. Choose another code or color.', public.item_label(v_code, v_color)
      using errcode = '23505';
  end;

  insert into public.movements (owner_id, type, date, note, client_ref, changes, line_count)
  values (v_uid, 'ITEM_EDIT', coalesce(p_date, current_date), btrim(p_reason), p_client_ref, v_changes, 1)
  returning id into v_id;

  insert into public.movement_lines (owner_id, movement_id, item_id, quantity, qty_before, qty_after, cost_price, selling_price)
  values (v_uid, v_id, p_item_id, 0, v_old.qty_on_hand, v_old.qty_on_hand, v_cost, v_sell);

  return v_id;
end $$;
