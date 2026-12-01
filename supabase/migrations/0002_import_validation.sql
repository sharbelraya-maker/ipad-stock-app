-- =====================================================================
-- 0002: import_items checks every row and answers in plain words (F-01)
-- Run this once in Supabase: SQL Editor -> New query -> paste -> Run.
-- Safe to run again. Needs 0001_init.sql first. Changes no table and no stock.
--
-- Before: a row the database could not hold (negative price, quantity above
-- 2,147,483,647, a fraction, a price above 9,999,999,999.99, text instead of a
-- number) made Postgres fail with raw text such as `numeric field overflow`.
-- Now import_items reads the numbers as text, checks them, and raises a short
-- message naming the item ("Quantity for 123 - black is too large ..."). The
-- batch is still all-or-nothing, and the rules for valid rows are unchanged:
-- blank (null) prices and quantity import as 0, a negative quantity becomes 0,
-- prices are rounded to 2 decimals as numeric.
-- =====================================================================

create or replace function public.import_items(
  p_rows          jsonb,
  p_existing      text default 'skip',
  p_update_prices boolean default false,
  p_note          text default 'CSV import',
  p_date          date default null
) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  c_number   constant text := '^[+-]?([0-9]+(\.[0-9]*)?|\.[0-9]+)$';
  c_max_qty  constant numeric := 2147483647;
  c_max_pr   constant numeric := 9999999999.99;
  v_uid      uuid := auth.uid();
  v_row      record;
  v_label    text;
  v_cost     numeric;
  v_sell     numeric;
  v_qty_n    numeric;
  v_qty      integer;
  v_item_id  uuid;
  v_lines    jsonb := '[]'::jsonb;
  v_created  integer := 0;
  v_updated  integer := 0;
  v_skipped  integer := 0;
  v_mov      uuid;
begin
  if v_uid is null then
    raise exception 'You are not signed in.' using errcode = '42501';
  end if;
  if p_existing not in ('skip', 'add') then
    raise exception 'Unknown option for existing items.' using errcode = '22023';
  end if;

  for v_row in
    select btrim(coalesce(r.code, ''))        as code,
           btrim(coalesce(r.color, ''))       as color,
           btrim(coalesce(r.description, '')) as description,
           btrim(r.cost_price)    as cost_raw,
           btrim(r.selling_price) as sell_raw,
           btrim(r.qty)           as qty_raw
      from jsonb_to_recordset(p_rows) as r(code text, color text, description text,
                                            cost_price text, selling_price text, qty text)
  loop
    if v_row.code = '' or v_row.color = '' then
      v_skipped := v_skipped + 1;
      continue;
    end if;
    v_label := public.item_label(v_row.code, v_row.color);

    -- cost price: missing (null) = 0
    v_cost := 0;
    if v_row.cost_raw is not null then
      if v_row.cost_raw !~ c_number or length(v_row.cost_raw) > 40 then
        raise exception 'Cost price for % must be a number.', v_label using errcode = '22023';
      end if;
      v_cost := round(v_row.cost_raw::numeric, 2);
      if v_cost < 0 then
        raise exception 'Cost price for % cannot be negative.', v_label using errcode = '22023';
      end if;
      if v_cost > c_max_pr then
        raise exception 'Cost price for % is too large (the most is 9,999,999,999.99).', v_label using errcode = '22023';
      end if;
    end if;

    -- selling price: missing (null) = 0
    v_sell := 0;
    if v_row.sell_raw is not null then
      if v_row.sell_raw !~ c_number or length(v_row.sell_raw) > 40 then
        raise exception 'Selling price for % must be a number.', v_label using errcode = '22023';
      end if;
      v_sell := round(v_row.sell_raw::numeric, 2);
      if v_sell < 0 then
        raise exception 'Selling price for % cannot be negative.', v_label using errcode = '22023';
      end if;
      if v_sell > c_max_pr then
        raise exception 'Selling price for % is too large (the most is 9,999,999,999.99).', v_label using errcode = '22023';
      end if;
    end if;

    -- quantity: missing (null) = 0, a negative quantity = 0 (an import never takes stock out)
    v_qty := 0;
    if v_row.qty_raw is not null then
      if v_row.qty_raw !~ c_number or length(v_row.qty_raw) > 40 then
        raise exception 'Quantity for % must be a number.', v_label using errcode = '22023';
      end if;
      v_qty_n := v_row.qty_raw::numeric;
      if v_qty_n <> trunc(v_qty_n) then
        raise exception 'Quantity for % must be a whole number.', v_label using errcode = '22023';
      end if;
      v_qty_n := greatest(v_qty_n, 0);
      if v_qty_n > c_max_qty then
        raise exception 'Quantity for % is too large (the most is 2,147,483,647).', v_label using errcode = '22023';
      end if;
      v_qty := v_qty_n::integer;
    end if;

    select id into v_item_id from public.items
     where owner_id = v_uid and lower(code) = lower(v_row.code)
       and lower(color) = lower(v_row.color);

    if v_item_id is null then
      insert into public.items (owner_id, code, color, description, cost_price, selling_price)
      values (v_uid, v_row.code, v_row.color, v_row.description, v_cost, v_sell)
      returning id into v_item_id;
      v_created := v_created + 1;
      if v_qty > 0 then
        v_lines := v_lines || jsonb_build_object('item_id', v_item_id, 'quantity', v_qty);
      end if;
    elsif p_existing = 'skip' and not p_update_prices then
      v_skipped := v_skipped + 1;
    else
      if p_update_prices then
        update public.items set cost_price = v_cost, selling_price = v_sell,
               description = case when v_row.description <> '' then v_row.description else description end
         where id = v_item_id;
      end if;
      if p_existing = 'add' and v_qty > 0 then
        v_lines := v_lines || jsonb_build_object('item_id', v_item_id, 'quantity', v_qty);
      end if;
      v_updated := v_updated + 1;
    end if;
  end loop;

  if jsonb_array_length(v_lines) > 0 then
    v_mov := public.create_movement('STOCK_IN', null, coalesce(p_date, current_date), coalesce(p_note, 'CSV import'), v_lines);
  end if;

  return jsonb_build_object('created', v_created, 'updated', v_updated, 'skipped', v_skipped, 'movement_id', v_mov);
end $$;

revoke all on function public.import_items(jsonb, text, boolean, text, date) from public, anon;
grant execute on function public.import_items(jsonb, text, boolean, text, date) to authenticated;
