-- 0008: a client_ref used by one function is refused by another (finding F-04, docs/TEST-FINDINGS.md).
-- Before: the second call found the first movement, reported success ("repeated") and saved nothing.
-- movements.made_by records which function saved the entry. The type alone is not enough: a plain STOCK_IN and a supplier
-- delivery have the same type. Rows saved before this file have made_by null and are checked by type only.
-- create_movement is the body from 0007, receive_from_supplier and edit_item the ones from 0006, each plus the check; receive_from_supplier also locks the ref.
-- Resends of the same function still return the first save (rule 5). Safe to run twice; it changes no stock.

alter table public.movements add column if not exists made_by text;

create or replace function public.create_movement(
  p_type    public.movement_type,
  p_shop_id uuid,
  p_date    date,
  p_note    text,
  p_lines   jsonb,
  p_client_ref uuid default null
) returns uuid
language plpgsql security definer set search_path = '' as $$
declare
  c_max_qty    constant bigint := 2147483647;  -- movements.total_qty is an integer
  v_uid        uuid := auth.uid();
  v_id         uuid;
  v_line       record;
  v_item       record;
  v_qty        integer;
  v_effect     integer;
  v_after      integer;
  v_count      integer := 0;
  v_total_qty  bigint := 0;
  v_total_cost numeric := 0;
  v_total_sell numeric := 0;
  v_shop_active boolean;
  v_prev_type  public.movement_type;
  v_prev_by    text;
begin
  if v_uid is null then
    raise exception 'You are not signed in.' using errcode = '42501';
  end if;
  -- ITEM_EDIT entries are made by edit_item only: they never move stock (rule 8).
  if p_type = 'ITEM_EDIT' then
    raise exception 'An item edit cannot be saved as a stock movement.' using errcode = '22023';
  end if;
  if p_lines is null or jsonb_typeof(p_lines) <> 'array' or jsonb_array_length(p_lines) = 0 then
    raise exception 'Add at least one line.' using errcode = '22023';
  end if;

  -- Same entry sent again (e.g. the first reply was lost on a bad connection): return the saved one.
  if p_client_ref is not null then
    select id, type, made_by into v_id, v_prev_type, v_prev_by
      from public.movements where owner_id = v_uid and client_ref = p_client_ref;
    if found then
      -- F-04: the ref belongs to another kind of entry, so this is not a resend
      if v_prev_type is distinct from p_type or v_prev_by <> 'create_movement' then
        raise exception 'This entry was already used for a different save. Start a new entry and try again.' using errcode = '22023';
      end if;
      return v_id;
    end if;
  end if;

  if p_type in ('TRANSFER_OUT', 'RECEIVE_BACK') then
    if p_shop_id is null then
      raise exception 'Pick a shop.' using errcode = '22023';
    end if;
    select active into v_shop_active from public.shops where id = p_shop_id and owner_id = v_uid;
    if not found then
      raise exception 'Shop not found.' using errcode = '22023';
    end if;
    if p_type = 'TRANSFER_OUT' and not v_shop_active then
      raise exception 'This shop is deactivated. Reactivate it in Settings or pick another shop.' using errcode = '22023';
    end if;
  elsif p_shop_id is not null then
    raise exception 'This kind of movement has no shop.' using errcode = '22023';
  end if;

  insert into public.movements (owner_id, type, shop_id, date, note, client_ref, made_by)
  values (v_uid, p_type, p_shop_id, coalesce(p_date, current_date), btrim(coalesce(p_note, '')), p_client_ref, 'create_movement')
  returning id into v_id;

  -- Lock every item in this movement (in id order, so two saves can't deadlock).
  perform 1 from public.items
   where owner_id = v_uid
     and id in (select (e ->> 'item_id')::uuid from jsonb_array_elements(p_lines) e)
   order by id
   for update;

  for v_line in
    select (e ->> 'item_id')::uuid                       as item_id,
           sum(nullif(e ->> 'quantity', '')::integer)    as quantity,
           max(nullif(e ->> 'counted_qty', '')::integer) as counted_qty,
           count(*)                                      as n
      from jsonb_array_elements(p_lines) e
     group by 1
     order by 1
  loop
    select id, code, color, qty_on_hand, cost_price, selling_price
      into v_item
      from public.items
     where id = v_line.item_id and owner_id = v_uid;
    if not found then
      raise exception 'An item in this list no longer exists. Refresh and try again.' using errcode = '22023';
    end if;

    if p_type = 'ADJUSTMENT' then
      if v_line.n > 1 then
        raise exception '% is listed twice.', public.item_label(v_item.code, v_item.color) using errcode = '22023';
      end if;
      if v_line.counted_qty is null or v_line.counted_qty < 0 then
        raise exception 'Counted quantity for % must be 0 or more.', public.item_label(v_item.code, v_item.color) using errcode = '22023';
      end if;
      v_effect := v_line.counted_qty - v_item.qty_on_hand;
      v_qty    := v_effect;
      continue when v_effect = 0;   -- count matches: nothing to change
    else
      if v_line.quantity is null or v_line.quantity <= 0 then
        raise exception 'Quantity for % must be more than 0.', public.item_label(v_item.code, v_item.color) using errcode = '22023';
      end if;
      if v_line.quantity > c_max_qty then   -- the same item listed more than once
        raise exception 'The total of this movement is too large (the most is 2,147,483,647 pieces).' using errcode = '22023';
      end if;
      v_qty    := v_line.quantity;
      v_effect := case when p_type = 'TRANSFER_OUT' then -v_qty else v_qty end;
    end if;

    v_after := v_item.qty_on_hand + v_effect;
    if v_after < 0 then
      raise exception 'Not enough stock for %: % on hand, % requested.',
        public.item_label(v_item.code, v_item.color), v_item.qty_on_hand, v_qty
        using errcode = 'P0001';
    end if;

    insert into public.movement_lines
      (owner_id, movement_id, item_id, quantity, counted_qty, qty_before, qty_after, cost_price, selling_price)
    values
      (v_uid, v_id, v_item.id, v_qty,
       case when p_type = 'ADJUSTMENT' then v_line.counted_qty end,
       v_item.qty_on_hand, v_after, v_item.cost_price, v_item.selling_price);

    update public.items set qty_on_hand = v_after where id = v_item.id;

    v_count      := v_count + 1;
    v_total_qty  := v_total_qty + v_qty;
    v_total_cost := v_total_cost + v_qty * v_item.cost_price;
    v_total_sell := v_total_sell + v_qty * v_item.selling_price;
  end loop;

  if v_count = 0 then
    raise exception 'Nothing to save: every counted quantity matches the stock on hand.' using errcode = '22023';
  end if;

  if abs(v_total_qty) > c_max_qty then
    raise exception 'The total of this movement is too large (the most is 2,147,483,647 pieces).' using errcode = '22023';
  end if;

  update public.movements
     set line_count = v_count, total_qty = v_total_qty, total_cost = v_total_cost, total_selling = v_total_sell
   where id = v_id;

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
    -- One call per ref at a time. Without this, a resend that overlaps the first save (still uncommitted) misses it here,
    -- waits on the item lock, and create_movement below would then refuse it as "a different save" (rule 5).
    perform pg_advisory_xact_lock(hashtextextended(v_uid::text || p_client_ref::text, 0));
    -- F-04: the ref belongs to another kind of entry, so this is not a resend
    if exists (select 1 from public.movements
                where owner_id = v_uid and client_ref = p_client_ref
                  and (type <> 'STOCK_IN' or made_by <> 'receive_from_supplier')) then
      raise exception 'This entry was already used for a different save. Start a new entry and try again.' using errcode = '22023';
    end if;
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
  update public.movements set made_by = 'receive_from_supplier' where id = v_mov;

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
      -- F-04: the ref belongs to another kind of entry, so this is not a resend
      if exists (select 1 from public.movements where id = v_id and (type <> 'ITEM_EDIT' or made_by <> 'edit_item')) then
        raise exception 'This entry was already used for a different save. Start a new entry and try again.' using errcode = '22023';
      end if;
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

  insert into public.movements (owner_id, type, date, note, client_ref, changes, line_count, made_by)
  values (v_uid, 'ITEM_EDIT', coalesce(p_date, current_date), btrim(p_reason), p_client_ref, v_changes, 1, 'edit_item')
  returning id into v_id;

  insert into public.movement_lines (owner_id, movement_id, item_id, quantity, qty_before, qty_after, cost_price, selling_price)
  values (v_uid, v_id, p_item_id, 0, v_old.qty_on_hand, v_old.qty_on_hand, v_cost, v_sell);

  return v_id;
end $$;
