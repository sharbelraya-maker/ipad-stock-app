// Restores a backup into an EMPTY database (for example a brand-new Supabase project).
//
//   node scripts/restore.mjs <backup> --owner-email you@example.com
//
// <backup> is either the "Full backup" JSON file exported from the app's Settings,
// or a weekly backup folder from GitHub (the one that contains items.json etc.).
// The user with --owner-email must already exist (Supabase -> Authentication -> Users).
import { existsSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { readAll, rest } from './supabase-rest.mjs';

const args = process.argv.slice(2);
const emailIdx = args.indexOf('--owner-email');
const email = emailIdx >= 0 ? args[emailIdx + 1] : null;
const src = args.find((a, i) => !a.startsWith('--') && i !== emailIdx + 1);
if (!src || !email) {
  console.error('Usage: node scripts/restore.mjs <backup.json | backup-folder> --owner-email you@example.com');
  process.exit(1);
}

let data;
if (statSync(src).isDirectory()) {
  data = {};
  for (const t of ['shops', 'items', 'movements', 'movement_lines']) {
    const f = join(src, `${t}.json`);
    if (!existsSync(f)) throw new Error(`Missing ${f}`);
    data[t] = JSON.parse(readFileSync(f, 'utf8'));
  }
} else {
  data = JSON.parse(readFileSync(src, 'utf8').replace(/^﻿/, ''));
}

// Find the owner (the person who signs in to the app).
let ownerId = null;
for (let page = 1; !ownerId; page++) {
  const res = await rest(`/auth/v1/admin/users?page=${page}&per_page=100`);
  const users = res.users ?? [];
  ownerId = users.find((u) => (u.email || '').toLowerCase() === email.toLowerCase())?.id ?? null;
  if (users.length < 100) break;
}
if (!ownerId) {
  console.error(`No user with email ${email}. Create it first in Supabase -> Authentication -> Users.`);
  process.exit(1);
}

// Safety: only restore into an empty database.
for (const t of ['items', 'movements', 'shops']) {
  const rows = await rest(`/rest/v1/${t}?select=id&limit=1`);
  if (rows.length) {
    console.error(`The table "${t}" is not empty. Restore only works into an empty database (see README).`);
    process.exit(1);
  }
}

const GENERATED = { items: ['search_text', 'code_sort'] };
async function insert(table, rows) {
  const clean = rows.map((r) => {
    const c = { ...r, owner_id: ownerId };
    for (const g of GENERATED[table] ?? []) delete c[g];
    return c;
  });
  for (let i = 0; i < clean.length; i += 500) {
    await rest(`/rest/v1/${table}`, { method: 'POST', body: clean.slice(i, i + 500), extraHeaders: { Prefer: 'return=minimal' } });
  }
  console.log(`${table}: ${clean.length} rows restored`);
}

await insert('shops', data.shops ?? []);
await insert('items', data.items ?? []);
await insert('movements', data.movements ?? []);
await insert('movement_lines', data.movement_lines ?? []);
await rest('/rest/v1/rpc/restore_finish', { method: 'POST', body: {} });

const items = await readAll('items');
console.log(`Done. ${items.length} items in the database. Open the app and run Settings -> Stock check.`);
