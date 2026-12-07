-- 0004: a PIN that guards the Transfer out, Receive back and Add item screens.
--
-- The PIN is a screen lock on top of the sign-in: it stops someone who picks up the
-- signed-in iPad from moving stock. It does not change any stock rule.
--  * The PIN is stored only as a bcrypt hash (pgcrypto). The table has no grants for
--    `authenticated` or `anon`: the hash never leaves the database. Everything goes
--    through the SECURITY DEFINER functions below.
--  * 5 wrong PINs in a row lock the PIN for 5 minutes (also for set/remove/lock changes).
--  * Lock mode: 'every_time' (ask each time a guarded screen is opened) or 'idle'
--    (stay unlocked until pin_idle_minutes without use). The app applies the mode.
--  * Forgotten PIN: in the Supabase SQL Editor run
--      update public.app_settings set pin_hash = null;
--
-- Safe to run twice.

create extension if not exists pgcrypto with schema extensions;

create table if not exists public.app_settings (
  owner_id            uuid primary key default auth.uid() references auth.users (id) on delete cascade,
  pin_hash            text,
  pin_lock_mode       text not null default 'every_time' check (pin_lock_mode in ('every_time', 'idle')),
  pin_idle_minutes    integer not null default 5 check (pin_idle_minutes between 1 and 240),
  pin_failed_attempts integer not null default 0 check (pin_failed_attempts >= 0),
  pin_locked_until    timestamptz,
  updated_at          timestamptz not null default now()
);

alter table public.app_settings enable row level security;
drop policy if exists app_settings_owner on public.app_settings;
create policy app_settings_owner on public.app_settings for all to authenticated
  using (owner_id = (select auth.uid())) with check (owner_id = (select auth.uid()));
revoke all on public.app_settings from anon, authenticated;

-- ---------------------------------------------------------------------
-- _pin_check (internal): checks p_pin for the signed-in user and counts wrong tries.
-- Returns {"ok": true} | {"ok": false, "attempts_left": n} | {"ok": false, "locked_seconds": n}.
-- A user with no PIN always gets {"ok": true}.
-- It returns instead of raising, so the wrong-try counter is saved.
-- ---------------------------------------------------------------------
create or replace function public._pin_check(p_uid uuid, p_pin text)
returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_row public.app_settings;
  v_max constant integer := 5;
begin
  insert into public.app_settings (owner_id) values (p_uid) on conflict (owner_id) do nothing;
  select * into v_row from public.app_settings where owner_id = p_uid for update;

  if v_row.pin_hash is null then
    return jsonb_build_object('ok', true);
  end if;

  if v_row.pin_locked_until is not null and v_row.pin_locked_until > now() then
    return jsonb_build_object('ok', false,
      'locked_seconds', ceil(extract(epoch from v_row.pin_locked_until - now()))::integer);
  end if;

  if p_pin is not null and extensions.crypt(p_pin, v_row.pin_hash) = v_row.pin_hash then
    update public.app_settings set pin_failed_attempts = 0, pin_locked_until = null where owner_id = p_uid;
    return jsonb_build_object('ok', true);
  end if;

  if v_row.pin_failed_attempts + 1 >= v_max then
    update public.app_settings
       set pin_failed_attempts = 0, pin_locked_until = now() + interval '5 minutes'
     where owner_id = p_uid;
    return jsonb_build_object('ok', false, 'locked_seconds', 300);
  end if;

  update public.app_settings set pin_failed_attempts = v_row.pin_failed_attempts + 1 where owner_id = p_uid;
  return jsonb_build_object('ok', false, 'attempts_left', v_max - v_row.pin_failed_attempts - 1);
end;
$$;

-- ---------------------------------------------------------------------
-- pin_settings: what the app needs to know (never the hash).
-- ---------------------------------------------------------------------
create or replace function public.pin_settings()
returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare
  v_uid uuid := auth.uid();
  v_row public.app_settings;
begin
  if v_uid is null then
    raise exception 'You are not signed in.' using errcode = '42501';
  end if;
  select * into v_row from public.app_settings where owner_id = v_uid;
  return jsonb_build_object(
    'has_pin',      coalesce(v_row.pin_hash is not null, false),
    'lock_mode',    coalesce(v_row.pin_lock_mode, 'every_time'),
    'idle_minutes', coalesce(v_row.pin_idle_minutes, 5)
  );
end;
$$;

-- ---------------------------------------------------------------------
-- verify_pin: unlock a guarded screen.
-- ---------------------------------------------------------------------
create or replace function public.verify_pin(p_pin text)
returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_uid uuid := auth.uid();
begin
  if v_uid is null then
    raise exception 'You are not signed in.' using errcode = '42501';
  end if;
  return public._pin_check(v_uid, p_pin);
end;
$$;

-- ---------------------------------------------------------------------
-- set_pin: set, change or remove (p_new null or '') the PIN.
-- When a PIN is already set, p_current must be right (wrong tries count).
-- ---------------------------------------------------------------------
create or replace function public.set_pin(p_current text, p_new text)
returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_uid   uuid := auth.uid();
  v_check jsonb;
  v_new   text := nullif(btrim(coalesce(p_new, '')), '');
begin
  if v_uid is null then
    raise exception 'You are not signed in.' using errcode = '42501';
  end if;
  if v_new is not null and v_new !~ '^[0-9]{4,8}$' then
    raise exception 'The PIN must be 4 to 8 digits.' using errcode = 'P0001';
  end if;

  v_check := public._pin_check(v_uid, p_current);
  if not (v_check ->> 'ok')::boolean then
    return v_check;
  end if;

  update public.app_settings
     set pin_hash = case when v_new is null then null else extensions.crypt(v_new, extensions.gen_salt('bf', 8)) end,
         pin_failed_attempts = 0,
         pin_locked_until = null,
         updated_at = now()
   where owner_id = v_uid;
  return jsonb_build_object('ok', true);
end;
$$;

-- ---------------------------------------------------------------------
-- set_pin_lock: choose when the PIN is asked again.
-- p_mode 'every_time' | 'idle'; p_idle_minutes 1–240 (kept for 'every_time').
-- ---------------------------------------------------------------------
create or replace function public.set_pin_lock(p_current text, p_mode text, p_idle_minutes integer)
returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_uid   uuid := auth.uid();
  v_check jsonb;
begin
  if v_uid is null then
    raise exception 'You are not signed in.' using errcode = '42501';
  end if;
  if p_mode is null or p_mode not in ('every_time', 'idle') then
    raise exception 'Choose when the PIN is asked: every time, or after some minutes without use.' using errcode = 'P0001';
  end if;
  if p_idle_minutes is null or p_idle_minutes < 1 or p_idle_minutes > 240 then
    raise exception 'Minutes without use must be between 1 and 240.' using errcode = 'P0001';
  end if;

  v_check := public._pin_check(v_uid, p_current);
  if not (v_check ->> 'ok')::boolean then
    return v_check;
  end if;

  update public.app_settings
     set pin_lock_mode = p_mode, pin_idle_minutes = p_idle_minutes, updated_at = now()
   where owner_id = v_uid;
  return jsonb_build_object('ok', true);
end;
$$;

revoke all on function public._pin_check(uuid, text) from public, anon, authenticated;
revoke all on function public.pin_settings() from public, anon;
revoke all on function public.verify_pin(text) from public, anon;
revoke all on function public.set_pin(text, text) from public, anon;
revoke all on function public.set_pin_lock(text, text, integer) from public, anon;
grant execute on function public.pin_settings() to authenticated;
grant execute on function public.verify_pin(text) to authenticated;
grant execute on function public.set_pin(text, text) to authenticated;
grant execute on function public.set_pin_lock(text, text, integer) to authenticated;
