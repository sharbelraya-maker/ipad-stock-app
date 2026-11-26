-- =====================================================================
-- TEST DATA ONLY: creates ~5,000 fake items, 3 shops and some transfers,
-- to check the app stays fast. Run it on a TEST setup, then run
-- clear_all_data.sql before handing the app over.
--
-- 1. Change the email below to the app user's email.
-- 2. Supabase -> SQL Editor -> New query -> paste -> Run.
-- =====================================================================
do $$
declare
  v_email  text    := 'CHANGE-ME@example.com';  -- <-- the app user's email
  v_count  integer := 5000;                     -- number of items
  v_uid    uuid;
  v_open   uuid;
  v_shops  uuid[];
  v_mov    uuid;
  k        integer;
begin
  select id into v_uid from auth.users where lower(email) = lower(v_email);
  if v_uid is null then
    raise exception 'No user with email %. Create the user first (Authentication -> Users).', v_email;
  end if;

  -- Shops
  insert into public.shops (owner_id, name)
  values (v_uid, 'Test Shop Downtown'), (v_uid, 'Test Shop Mall'), (v_uid, 'Test Shop Airport')
  on conflict do nothing;
  select array_agg(id order by name) into v_shops from public.shops where owner_id = v_uid and name like 'Test Shop %';

  -- Items: 10 colors per code, sizes vary by code
  insert into public.items (owner_id, code, color, size, description, cost_price, selling_price)
  select v_uid,
         (10000 + (g - 1) / 10)::text,
         (array['black','white','navy','red','beige','grey','olive','brown','pink','blue'])[((g - 1) % 10) + 1],
         (array['','S','M','L','XL','38','40','42','44','52'])[(((g - 1) / 10) % 10) + 1],
         'Test ' || (array['shirt','dress','jacket','trousers','skirt','coat','blouse','jeans','sweater','scarf'])[(((g - 1) / 10) % 10) + 1],
         round((5 + random() * 40)::numeric, 2),
         0
    from generate_series(1, v_count) g
  on conflict do nothing;
  update public.items set selling_price = round(cost_price * 2.4, 2)
   where owner_id = v_uid and selling_price = 0 and description like 'Test %';

  -- Opening stock: one STOCK_IN movement for everything
  insert into public.movements (owner_id, type, date, note)
  values (v_uid, 'STOCK_IN', current_date - 30, 'TEST opening stock')
  returning id into v_open;

  insert into public.movement_lines (owner_id, movement_id, item_id, quantity, qty_before, qty_after, cost_price, selling_price)
  select v_uid, v_open, i.id, q.qty, 0, q.qty, i.cost_price, i.selling_price
    from public.items i
    cross join lateral (select 1 + floor(random() * 40)::int as qty) q
   where i.owner_id = v_uid and i.description like 'Test %';

  update public.items i set qty_on_hand = l.qty_after
    from public.movement_lines l
   where l.movement_id = v_open and l.item_id = i.id;

  -- 60 transfers of 20 items each (each item is used at most once)
  for k in 0..59 loop
    insert into public.movements (owner_id, type, shop_id, date, note)
    values (v_uid, 'TRANSFER_OUT', v_shops[(k % 3) + 1], current_date - 29 + (k / 2), 'TEST transfer ' || (k + 1))
    returning id into v_mov;

    insert into public.movement_lines (owner_id, movement_id, item_id, quantity, qty_before, qty_after, cost_price, selling_price)
    select v_uid, v_mov, i.id, 1, i.qty_on_hand, i.qty_on_hand - 1, i.cost_price, i.selling_price
      from public.items i
     where i.owner_id = v_uid and i.description like 'Test %' and i.qty_on_hand > 0
     order by i.code_sort, i.color
     offset k * 20 limit 20;

    update public.items i set qty_on_hand = i.qty_on_hand - 1
      from public.movement_lines l
     where l.movement_id = v_mov and l.item_id = i.id;
  end loop;

  -- Fill in the movement totals
  update public.movements m
     set line_count = x.n, total_qty = x.q, total_cost = x.c, total_selling = x.s
    from (select movement_id, count(*) n, sum(quantity) q, sum(quantity * cost_price) c, sum(quantity * selling_price) s
            from public.movement_lines group by movement_id) x
   where x.movement_id = m.id and m.owner_id = v_uid and m.note like 'TEST %';

  analyze public.items;
  analyze public.movements;
  analyze public.movement_lines;

  raise notice 'Done: % items for %', (select count(*) from public.items where owner_id = v_uid), v_email;
end $$;
