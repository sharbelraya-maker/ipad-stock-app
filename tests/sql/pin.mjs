// Screen PIN (migration 0009): hashed storage, wrong-try lock, lock mode, owner scoping.
import { db, USER_A as A, USER_B as B, ok, expectError, as, one } from './harness.mjs';

const verify = async (user, pin) => (await one(user, `select public.verify_pin($1) as r`, [pin])).r;
const setPin = async (user, current, next) => (await one(user, `select public.set_pin($1, $2) as r`, [current, next])).r;
const setLock = async (user, current, mode, minutes) =>
  (await one(user, `select public.set_pin_lock($1, $2, $3) as r`, [current, mode, minutes])).r;
const settings = async (user) => (await one(user, `select public.pin_settings() as r`)).r;
const unlockNow = (user) => db.query(`update public.app_settings set pin_locked_until = now() - interval '1 second' where owner_id = $1`, [user]);

export async function run() {
  console.log('\nScreen PIN (Transfer out, Receive back, Add item)');

  let s = await settings(A);
  ok(s.has_pin === false && s.lock_mode === 'every_time' && s.idle_minutes === 5, `no PIN by default; asks every time (${JSON.stringify(s)})`);
  ok((await verify(A, '0000')).ok === true, 'with no PIN set, any entry unlocks (screens stay open)');

  await expectError(() => setPin(A, null, '12a4'), '4 to 8 digits', 'a PIN with a letter is refused');
  await expectError(() => setPin(A, null, '123'), '4 to 8 digits', 'a 3-digit PIN is refused');
  await expectError(() => setPin(A, null, '123456789'), '4 to 8 digits', 'a 9-digit PIN is refused');
  ok((await setPin(A, null, '2468')).ok === true, 'first PIN set without a current PIN');

  const row = (await db.query(`select pin_hash from public.app_settings where owner_id = $1`, [A])).rows[0];
  ok(row.pin_hash && row.pin_hash !== '2468' && row.pin_hash.startsWith('$2'), 'the PIN is stored as a bcrypt hash, never as plain text');
  await expectError(() => as(A, `select pin_hash from public.app_settings`), 'permission denied', 'the signed-in user cannot read the PIN hash table directly');
  await expectError(() => as(A, `update public.app_settings set pin_hash = null`), 'permission denied', 'the PIN cannot be removed by writing the table directly');
  await expectError(() => as(A, `select public._pin_check($1, '2468')`, [A]), 'permission denied', 'the internal check function cannot be called by the app');
  await expectError(() => as(null, `select public.verify_pin('2468')`), 'permission denied', 'anonymous visitors cannot check a PIN');
  await expectError(() => as(null, `select public.pin_settings()`), 'permission denied', 'anonymous visitors cannot read PIN settings');

  s = await settings(A);
  ok(s.has_pin === true && !('pin_hash' in s), 'pin_settings says a PIN is set and never returns the hash');
  ok((await verify(A, '2468')).ok === true, 'the right PIN unlocks');
  ok((await settings(B)).has_pin === false, "R11: user B is not affected by user A's PIN");
  ok((await verify(B, '1111')).ok === true, "R11: user B's screens stay open (no PIN of their own)");

  // Wrong tries and the 5-minute lock
  let r = await verify(A, '1111');
  ok(r.ok === false && r.attempts_left === 4, `a wrong PIN is refused, 4 tries left (${JSON.stringify(r)})`);
  ok((await verify(A, '2468')).ok === true, 'the right PIN resets the wrong-try count');
  for (let i = 0; i < 4; i++) await verify(A, '0000');
  r = await verify(A, '0000');
  ok(r.ok === false && r.locked_seconds === 300, `5 wrong PINs in a row lock the PIN for 5 minutes (${JSON.stringify(r)})`);
  r = await verify(A, '2468');
  ok(r.ok === false && r.locked_seconds > 0, 'while locked, even the right PIN is refused');
  r = await setPin(A, '2468', '1357');
  ok(r.ok === false && r.locked_seconds > 0, 'while locked, the PIN cannot be changed either');
  await unlockNow(A);
  ok((await verify(A, '2468')).ok === true, 'after the lock time the right PIN works again');

  // Change and remove need the current PIN
  r = await setPin(A, '9999', '1357');
  ok(r.ok === false && r.attempts_left === 4, 'changing the PIN with a wrong current PIN is refused (and counted)');
  r = await setPin(A, null, '');
  ok(r.ok === false, 'removing the PIN without the current PIN is refused');
  ok((await settings(A)).has_pin === true && (await verify(A, '2468')).ok === true, 'the refused change left the old PIN in place');
  ok((await setPin(A, '2468', '1357')).ok === true && (await verify(A, '1357')).ok === true, 'the PIN is changed with the current PIN');
  ok((await verify(A, '2468')).ok === false, 'the old PIN no longer works');

  // Lock mode
  await expectError(() => setLock(A, '1357', 'sometimes', 5), 'every time', 'an unknown lock mode is refused');
  await expectError(() => setLock(A, '1357', 'idle', 0), 'between 1 and 240', '0 minutes is refused');
  await expectError(() => setLock(A, '1357', 'idle', 241), 'between 1 and 240', '241 minutes is refused');
  r = await setLock(A, '0000', 'idle', 10);
  ok(r.ok === false && (await settings(A)).lock_mode === 'every_time', 'changing the lock mode with a wrong PIN is refused');
  ok((await setLock(A, '1357', 'idle', 10)).ok === true, 'lock mode changed with the PIN');
  s = await settings(A);
  ok(s.lock_mode === 'idle' && s.idle_minutes === 10, `lock mode saved: idle, 10 minutes (${JSON.stringify(s)})`);

  // Removing the PIN keeps the lock mode
  ok((await setPin(A, '1357', null)).ok === true, 'the PIN is removed with the current PIN');
  s = await settings(A);
  ok(s.has_pin === false && s.lock_mode === 'idle', 'with the PIN removed the screens are open again; the lock mode is kept');
}
