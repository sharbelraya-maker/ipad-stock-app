// Shared helpers for the SQL tests: the in-memory database, the ok()/expectError()/known() checks
// and small helpers to act as a given user. Imported by scripts/test-sql.mjs and every tests/sql/*.mjs area file.
import { PGlite } from '@electric-sql/pglite';
import { pg_trgm } from '@electric-sql/pglite/contrib/pg_trgm';
import { pgcrypto } from '@electric-sql/pglite/contrib/pgcrypto';

export const db = new PGlite({ extensions: { pg_trgm, pgcrypto } });
export const USER_A = '11111111-1111-1111-1111-111111111111';
export const USER_B = '22222222-2222-2222-2222-222222222222';

const stats = { passed: 0, failed: 0, known: 0 };
export const counts = () => ({ ...stats });

export function ok(cond, msg) {
  if (cond) { stats.passed++; console.log('  ok  ', msg); }
  else { stats.failed++; console.log('  FAIL', msg); }
}

export async function expectError(fn, includes, msg) {
  try { await fn(); ok(false, `${msg} (no error thrown)`); }
  catch (e) { ok(String(e.message).includes(includes), `${msg} -> "${e.message}"`); }
}

// Returns the error message, or null when fn() succeeds.
export async function errorOf(fn) {
  try { await fn(); return null; } catch (e) { return String(e.message); }
}

// True when an errorOf() message is a real refusal by the app, not a mistake in the test's own SQL.
// Used by known() checks whose "fixed" state is "the call is refused", so a broken test can't pass as a fix.
export const isAppRefusal = (err) =>
  err !== null && !/syntax error|does not exist|invalid input syntax|cannot cast|is ambiguous/i.test(err);

// A known finding (see docs/TEST-FINDINGS.md). `cond` is the CORRECT behaviour.
// While the app is wrong it prints KNOWN and is counted separately, so the suite stays green.
// Once the app is fixed it counts as a pass and tells you to close the finding.
export function known(id, cond, msg) {
  if (cond) { stats.passed++; console.log(`  ok   ${msg}  [${id} now behaves as expected: close it in docs/TEST-FINDINGS.md]`); }
  else { stats.known++; console.log(`  KNOWN ${id}: ${msg}`); }
}

export async function as(user, sql, params = []) {
  await db.exec(`reset role; select set_config('request.jwt.claim.sub', '${user ?? ''}', false); set role ${user ? 'authenticated' : 'anon'};`);
  try { return (await db.query(sql, params)).rows; }
  finally { await db.exec('reset role;'); }
}
export const one = async (user, sql, params) => (await as(user, sql, params))[0];

export const getItem = (user, id) => one(user, `select * from public.items where id = $1`, [id]);
export const qtyOf = async (user, id) => (await getItem(user, id)).qty_on_hand;
export const integrityRows = (user) => as(user, `select * from public.stock_integrity_issues()`);
export const integrityClean = async (user) => (await integrityRows(user)).length === 0;

// create_item as `user`; returns the new item id.
export async function mkItem(user, code, color, qty = 0, cost = 10, sell = 20, desc = null) {
  return (await one(user, `select public.create_item($1, $2, $3, $4, $5, $6) as id`, [code, color, desc, cost, sell, qty])).id;
}
export async function mkShop(user, name) {
  return (await one(user, `insert into public.shops (name) values ($1) returning *`, [name]));
}
export const move = async (user, type, shopId, date, note, lines, ref = null) =>
  (await one(user, `select public.create_movement($1, $2, $3, $4, $5::jsonb, $6) as id`, [type, shopId, date, note, JSON.stringify(lines), ref])).id;
export const voidMove = (user, id, reason = null) => one(user, `select public.void_movement($1, $2)`, [id, reason]);
export const countRows = async (table, where = 'true') => (await db.query(`select count(*)::int as n from public.${table} where ${where}`)).rows[0].n;
