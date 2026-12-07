// LOCAL DEMO / TEST ONLY — not used in production.
//
// Runs the app on your computer without a Supabase account: an in-memory
// Postgres (PGlite) with the real migration, plus a small stand-in for the
// parts of Supabase's API the app uses (sign-in, tables, functions), and the
// built app itself. Data is lost when you stop it.
//
//   npm run demo       then open http://localhost:8787
//   Sign in: demo@example.com / demo-password
//
// Options: --empty (no fake items), --port 8787
import { createServer } from 'node:http';
import { readFileSync, existsSync, statSync } from 'node:fs';
import { extname, join, normalize } from 'node:path';
import { spawnSync } from 'node:child_process';
import { PGlite } from '@electric-sql/pglite';
import { pg_trgm } from '@electric-sql/pglite/contrib/pg_trgm';
import { pgcrypto } from '@electric-sql/pglite/contrib/pgcrypto';

const args = process.argv.slice(2);
const PORT = Number(args[args.indexOf('--port') + 1]) || 8787;
const EMPTY = args.includes('--empty');
const ROOT = new URL('..', import.meta.url);
const OUT = new URL('../out/', import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, '$1');
const DEMO_USER = { id: '0d0d0d0d-0000-4000-8000-000000000001', email: 'demo@example.com', password: 'demo-password' };

// --build: build the app pointed at this demo server first.
if (args.includes('--build')) {
  console.log('Building the app for the demo…');
  const r = spawnSync('npx next build', {
    shell: true,
    stdio: 'inherit',
    cwd: new URL('..', import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, '$1'),
    env: { ...process.env, NEXT_PUBLIC_SUPABASE_URL: `http://localhost:${PORT}`, NEXT_PUBLIC_SUPABASE_ANON_KEY: 'demo-anon-key' },
  });
  if (r.status !== 0) process.exit(r.status ?? 1);
}

// ---------------- Database ----------------
const db = new PGlite({ extensions: { pg_trgm, pgcrypto } });
await db.exec(`
  create role anon nologin; create role authenticated nologin; create role service_role nologin bypassrls;
  create schema auth;
  create table auth.users (id uuid primary key, email text);
  create function auth.uid() returns uuid language sql stable as
    $$ select nullif(current_setting('request.jwt.claim.sub', true), '')::uuid $$;
  grant usage on schema auth, public to anon, authenticated, service_role;
  grant execute on function auth.uid() to anon, authenticated, service_role;
  insert into auth.users values ('${DEMO_USER.id}', '${DEMO_USER.email}');
`);
for (const file of ['0001_init.sql', '0002_import_validation.sql', '0003_transfer_out_active_shop.sql', '0004_supplier_retry_reply.sql', '0005_create_movement_no_item_edit.sql', '0006_no_nan_prices.sql', '0007_movement_total_limit.sql', '0008_client_ref_one_use.sql', '0009_screen_pin.sql']) await db.exec(readFileSync(new URL(`supabase/migrations/${file}`, ROOT), 'utf8'));
await db.exec(`grant usage on schema extensions to authenticated, service_role;
  grant all on all tables in schema public to service_role;
  grant all on all sequences in schema public to service_role;
  grant execute on all functions in schema public to service_role;`);
const SERVICE_KEY = 'demo-service-key';
if (!EMPTY) {
  await db.exec(readFileSync(new URL('supabase/seed/seed_fake_items.sql', ROOT), 'utf8').replace('CHANGE-ME@example.com', DEMO_USER.email));
}

const procs = new Map();
for (const p of (await db.query(`
  select p.proname, p.proretset, t.typname as rettype, t.typtype,
         coalesce(p.proargnames, '{}') as argnames,
         array(select format_type(x, null) from unnest(p.proargtypes) x) as argtypes
    from pg_proc p join pg_type t on t.oid = p.prorettype
   where p.pronamespace = 'public'::regnamespace`)).rows) {
  procs.set(p.proname, p);
}

// Relationships the app embeds (PostgREST-style "table(cols)").
const REL = {
  movements: { shops: ['one', 'shops', 'shop_id'], movement_lines: ['many', 'movement_lines', 'movement_id'] },
  movement_lines: { items: ['one', 'items', 'item_id'], movements: ['one', 'movements', 'movement_id'] },
};

// ---------------- Mini PostgREST ----------------
const ident = (s) => {
  if (!/^[a-z_][a-z0-9_]*$/i.test(s)) throw Object.assign(new Error(`bad identifier ${s}`), { code: 'PGRST100' });
  return `"${s}"`;
};

function parseSelect(s) {
  const out = [];
  let i = 0;
  function list() {
    const items = [];
    let name = '';
    while (i < s.length) {
      const c = s[i];
      if (c === '(') { i++; items.push({ name: name.trim(), children: list() }); name = ''; }
      else if (c === ')') { i++; break; }
      else if (c === ',') { i++; if (name.trim()) items.push({ name: name.trim() }); name = ''; }
      else { name += c; i++; }
    }
    if (name.trim()) items.push({ name: name.trim() });
    return items;
  }
  out.push(...list());
  return out;
}

let aliasN = 0;
function jsonFor(table, alias, fields) {
  const parts = [];
  let star = false;
  for (const f of fields) {
    if (f.children) {
      const rel = REL[table]?.[f.name];
      if (!rel) throw Object.assign(new Error(`no relationship ${table}.${f.name}`), { code: 'PGRST200' });
      const [kind, target, fk] = rel;
      const a = `t${++aliasN}`;
      const inner = jsonFor(target, a, f.children);
      parts.push(kind === 'one'
        ? `'${f.name}', (select ${inner} from public.${ident(target)} ${a} where ${a}.id = ${alias}.${ident(fk)})`
        : `'${f.name}', coalesce((select jsonb_agg(${inner}) from public.${ident(target)} ${a} where ${a}.${ident(fk)} = ${alias}.id), '[]'::jsonb)`);
    } else if (f.name === '*') star = true;
    else parts.push(`'${f.name}', ${alias}.${ident(f.name)}`);
  }
  const obj = parts.length ? `jsonb_build_object(${parts.join(', ')})` : `'{}'::jsonb`;
  return star ? `(to_jsonb(${alias}) || ${obj})` : obj;
}

function whereFrom(params, alias, values) {
  const conds = [];
  for (const [k, v] of params) {
    if (['select', 'order', 'limit', 'offset', 'columns', 'on_conflict'].includes(k)) continue;
    const m = /^(eq|neq|ilike|like|in|gt|gte|lt|lte|is)\.(.*)$/s.exec(v);
    if (!m) continue;
    const [, op, raw] = m;
    const col = `${alias}.${ident(k)}`;
    if (op === 'in') {
      const list = raw.replace(/^\(|\)$/g, '').split(',').map((x) => x.replace(/^"|"$/g, ''));
      values.push(list);
      conds.push(`${col}::text = any($${values.length}::text[])`);
    } else if (op === 'is') {
      conds.push(`${col} is ${raw === 'null' ? 'null' : raw === 'true' ? 'true' : 'false'}`);
    } else {
      values.push(op === 'ilike' || op === 'like' ? raw.replace(/\*/g, '%') : raw);
      const sqlOp = { eq: '=', neq: '<>', ilike: 'ilike', like: 'like', gt: '>', gte: '>=', lt: '<', lte: '<=' }[op];
      conds.push(`${col}::text ${sqlOp} $${values.length}`);
    }
  }
  return conds.length ? ` where ${conds.join(' and ')}` : '';
}

function orderFrom(params, alias) {
  const o = params.get('order');
  if (!o) return '';
  return ' order by ' + o.split(',').map((p) => {
    const [col, dir, nulls] = p.split('.');
    return `${alias}.${ident(col)} ${dir === 'desc' ? 'desc' : 'asc'}${nulls === 'nullslast' ? ' nulls last' : nulls === 'nullsfirst' ? ' nulls first' : ''}`;
  }).join(', ');
}

function userFromAuth(req) {
  if (req.headers.apikey === SERVICE_KEY) return 'service_role';
  const h = req.headers.authorization || '';
  const token = h.replace(/^Bearer\s+/i, '');
  try {
    const payload = JSON.parse(Buffer.from(token.split('.')[1], 'base64url').toString());
    return payload.sub && payload.role === 'authenticated' ? payload.sub : null;
  } catch {
    return null;
  }
}

async function asUser(sub, fn) {
  return db.transaction(async (tx) => {
    const role = sub === 'service_role' ? 'service_role' : sub ? 'authenticated' : 'anon';
    await tx.query(`select set_config('request.jwt.claim.sub', $1, true)`, [role === 'authenticated' ? sub : '']);
    await tx.exec(`set local role ${role}`);
    return fn(tx);
  });
}

function makeJwt(sub) {
  const b = (o) => Buffer.from(JSON.stringify(o)).toString('base64url');
  const now = Math.floor(Date.now() / 1000);
  return `${b({ alg: 'HS256', typ: 'JWT' })}.${b({ sub, role: 'authenticated', aud: 'authenticated', email: DEMO_USER.email, iat: now, exp: now + 3600 })}.demo`;
}

function session() {
  const now = Math.floor(Date.now() / 1000);
  return {
    access_token: makeJwt(DEMO_USER.id), token_type: 'bearer', expires_in: 3600, expires_at: now + 3600, refresh_token: 'demo-refresh',
    user: { id: DEMO_USER.id, aud: 'authenticated', role: 'authenticated', email: DEMO_USER.email, app_metadata: {}, user_metadata: {}, created_at: new Date().toISOString() },
  };
}

async function body(req) {
  const chunks = [];
  for await (const c of req) chunks.push(c);
  const s = Buffer.concat(chunks).toString();
  return s ? JSON.parse(s) : null;
}

function send(res, status, data, extra = {}) {
  res.writeHead(status, { 'Content-Type': 'application/json', ...extra });
  res.end(data === undefined ? '' : JSON.stringify(data));
}

async function handleRest(req, res, url) {
  const sub = userFromAuth(req);
  const parts = url.pathname.replace(/^\/rest\/v1\//, '').split('/');
  const wantsObject = (req.headers.accept || '').includes('vnd.pgrst.object');
  const params = url.searchParams;

  // Functions
  if (parts[0] === 'rpc') {
    const p = procs.get(parts[1]);
    if (!p) return send(res, 404, { code: 'PGRST202', message: `function ${parts[1]} not found` });
    const input = (await body(req)) ?? {};
    const values = [];
    const named = Object.entries(input).map(([k, v]) => {
      const idx = p.argnames.indexOf(k);
      const type = p.argtypes[idx] ?? 'text';
      values.push(v !== null && typeof v === 'object' ? JSON.stringify(v) : v);
      return `${ident(k)} => $${values.length}::${type}`;
    });
    const call = `public.${ident(parts[1])}(${named.join(', ')})`;
    if (p.rettype === 'void') {
      await asUser(sub, (tx) => tx.query(`select ${call}`, values));
      return send(res, 200, null);
    }
    const rows = await asUser(sub, async (tx) =>
      p.proretset || p.typtype === 'c'
        ? (await tx.query(`select to_jsonb(r) as j from ${call} r`, values)).rows.map((r) => r.j)
        : (await tx.query(`select to_jsonb(${call}) as j`, values)).rows.map((r) => r.j));
    if (p.proretset || p.typtype === 'c') return send(res, 200, rows);
    return send(res, 200, rows[0] ?? null);
  }

  // Tables
  const table = parts[0];
  const values = [];
  const alias = 't0';
  const sel = params.get('select') || '*';
  const json = jsonFor(table, alias, parseSelect(sel));

  if (req.method === 'GET') {
    let sql = `select ${json} as j from public.${ident(table)} ${alias}${whereFrom(params, alias, values)}${orderFrom(params, alias)}`;
    if (params.get('limit')) sql += ` limit ${Number(params.get('limit'))}`;
    if (params.get('offset')) sql += ` offset ${Number(params.get('offset'))}`;
    const rows = (await asUser(sub, (tx) => tx.query(sql, values))).rows.map((r) => r.j);
    if (wantsObject) {
      if (rows.length !== 1) return send(res, 406, { code: 'PGRST116', message: 'JSON object requested, multiple (or no) rows returned', details: `The result contains ${rows.length} rows` });
      return send(res, 200, rows[0]);
    }
    return send(res, 200, rows);
  }

  const returning = (req.headers.prefer || '').includes('return=representation');
  if (req.method === 'POST') {
    const input = await body(req);
    const list = Array.isArray(input) ? input : [input];
    const out = await asUser(sub, async (tx) => {
      const res2 = [];
      for (const row of list) {
        const cols = Object.keys(row);
        const vals = cols.map((c) => row[c]);
        const r = await tx.query(
          `with ins as (insert into public.${ident(table)} (${cols.map(ident).join(', ')}) values (${cols.map((_, i) => `$${i + 1}`).join(', ')}) returning *)
           select ${json.replaceAll(`${alias}.`, 'ins.').replaceAll(`(${alias})`, '(ins)')} as j from ins`, vals);
        res2.push(...r.rows.map((x) => x.j));
      }
      return res2;
    });
    if (!returning) return send(res, 201, undefined);
    return send(res, 201, wantsObject ? out[0] : out);
  }

  if (req.method === 'PATCH') {
    const patch = await body(req);
    const cols = Object.keys(patch);
    cols.forEach((c) => values.push(patch[c]));
    const set = cols.map((c, i) => `${ident(c)} = $${i + 1}`).join(', ');
    const where = whereFrom(params, alias, values);
    const rows = (await asUser(sub, (tx) => tx.query(
      `with upd as (update public.${ident(table)} ${alias} set ${set}${where} returning ${alias}.*)
       select ${json.replaceAll(`${alias}.`, 'upd.').replaceAll(`(${alias})`, '(upd)')} as j from upd`, values))).rows.map((r) => r.j);
    if (!returning) return send(res, 204, undefined);
    return send(res, 200, wantsObject ? rows[0] : rows);
  }

  if (req.method === 'DELETE') {
    const where = whereFrom(params, alias, values);
    await asUser(sub, (tx) => tx.query(`delete from public.${ident(table)} ${alias}${where}`, values));
    return send(res, 204, undefined);
  }
  return send(res, 405, { message: 'method not allowed' });
}

const MIME = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.css': 'text/css', '.json': 'application/json', '.webmanifest': 'application/manifest+json', '.png': 'image/png', '.ico': 'image/x-icon', '.svg': 'image/svg+xml', '.txt': 'text/plain', '.woff2': 'font/woff2' };

function serveStatic(res, pathname) {
  let p = normalize(join(OUT, decodeURIComponent(pathname)));
  if (!p.startsWith(normalize(OUT))) return send(res, 403, { message: 'forbidden' });
  if (existsSync(p) && statSync(p).isDirectory()) p = join(p, 'index.html');
  if (!existsSync(p)) p = join(OUT, '404.html');
  res.writeHead(existsSync(p) ? 200 : 404, { 'Content-Type': MIME[extname(p)] || 'application/octet-stream', 'Cache-Control': 'no-cache' });
  res.end(existsSync(p) ? readFileSync(p) : 'Not found');
}

createServer(async (req, res) => {
  const url = new URL(req.url, `http://localhost:${PORT}`);
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Headers', '*');
  res.setHeader('Access-Control-Allow-Methods', 'GET, POST, PATCH, DELETE, OPTIONS');
  if (req.method === 'OPTIONS') return send(res, 204, undefined);
  try {
    if (url.pathname.startsWith('/auth/v1/token')) {
      const b = await body(req);
      if (url.searchParams.get('grant_type') === 'password' && (b?.email !== DEMO_USER.email || b?.password !== DEMO_USER.password)) {
        return send(res, 400, { error: 'invalid_grant', error_description: 'Invalid login credentials', code: 'invalid_credentials', msg: 'Invalid login credentials' });
      }
      return send(res, 200, session());
    }
    if (url.pathname.startsWith('/auth/v1/admin/users')) {
      if (req.headers.apikey !== SERVICE_KEY) return send(res, 401, { message: 'service key required' });
      return send(res, 200, { users: [{ id: DEMO_USER.id, email: DEMO_USER.email }] });
    }
    if (url.pathname.startsWith('/auth/v1/logout')) return send(res, 204, undefined);
    if (url.pathname.startsWith('/auth/v1/user')) return send(res, 200, session().user);
    if (url.pathname.startsWith('/rest/v1/')) return await handleRest(req, res, url);
    return serveStatic(res, url.pathname);
  } catch (e) {
    const status = e.code === '42501' ? 403 : e.code === 'PGRST100' || e.code === 'PGRST200' ? 400 : 400;
    send(res, status, { code: e.code ?? 'XX000', message: e.message, details: e.detail ?? null, hint: e.hint ?? null });
  }
}).listen(PORT, () => {
  console.log(`Demo running: http://localhost:${PORT}  (sign in: ${DEMO_USER.email} / ${DEMO_USER.password})`);
  console.log(EMPTY ? 'Empty database.' : 'Loaded 5,000 fake items.');
});
