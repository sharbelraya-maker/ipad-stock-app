-- 0007: a movement whose lines add up past 2,147,483,647 pieces is refused in plain words (finding F-12, docs/TEST-FINDINGS.md).
-- Before: every line could be valid and the total still overflowed movements.total_qty with a raw "integer out of range".
-- Only create_movement changes: the body is the one from 0005, the running total is a bigint and both totals are checked.
-- import_items calls create_movement, so a CSV batch gets the same message. The column type stays integer.
-- Safe to run twice (create or replace keeps the grants). Changes no table and no stock.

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
    select id into v_id from public.movements where owner_id = v_uid and client_ref = p_client_ref;
    if found then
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

  insert into public.movements (owner_id, type, shop_id, date, note, client_ref)
  values (v_uid, p_type, p_shop_id, coalesce(p_date, current_date), btrim(coalesce(p_note, '')), p_client_ref)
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
