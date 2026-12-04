// Database helpers for E2E tests. They talk to the demo server's fake Supabase API (scripts/demo-server.mjs):
//  - reads use the service key (`apikey: demo-service-key` acts as service_role, sees every row);
//  - writes ("arrange" steps, or a second actor) are made as the demo user, through the same
//    functions the app calls (create_item, create_movement, void_movement, ...).
import { randomBytes, randomUUID } from 'node:crypto';
import { expect } from '@playwright/test';
import { BASE_URL } from './env';

export { BASE_URL }; // http://localhost:<E2E_PORT>, the same server as playwright.config.ts
export const DEMO_EMAIL = 'demo@example.com';
export const DEMO_PASSWORD = 'demo-password';
const SERVICE_KEY = 'demo-service-key';
const ANON_KEY = 'demo-anon-key';

/** A short unique lowercase token for item codes, colours, shop names, file names. */
export const uniq = (prefix = 'e2e') => prefix + randomBytes(5).toString('hex');

/** Today's date as YYYY-MM-DD in local time (same as the app's todayISO). */
export function today(): string {
  const d = new Date();
  return new Date(d.getTime() - d.getTimezoneOffset() * 60000).toISOString().slice(0, 10);
}

// ---------------- Session ----------------
let sessionPromise: Promise<Record<string, unknown> & { access_token: string }> | undefined;

/** Signs in as the demo user (once per worker) and returns the session the app would store. */
export function loginSession() {
  sessionPromise ??= (async () => {
    const r = await fetch(`${BASE_URL}/auth/v1/token?grant_type=password`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', apikey: ANON_KEY },
      body: JSON.stringify({ email: DEMO_EMAIL, password: DEMO_PASSWORD }),
    });
    if (!r.ok) throw new Error(`demo login failed: ${r.status} ${await r.text()}`);
    return (await r.json()) as Record<string, unknown> & { access_token: string };
  })();
  return sessionPromise;
}

async function userHeaders() {
  const s = await loginSession();
  return { 'content-type': 'application/json', apikey: ANON_KEY, authorization: `Bearer ${s.access_token}` };
}

/** Calls a database function as the demo user. Throws with the database's message when it refuses. */
export async function rpc<T = unknown>(fn: string, args: Record<string, unknown> = {}): Promise<T> {
  const r = await fetch(`${BASE_URL}/rest/v1/rpc/${fn}`, { method: 'POST', headers: await userHeaders(), body: JSON.stringify(args) });
  const text = await r.text();
  if (!r.ok) throw new Error((text && JSON.parse(text).message) || `rpc ${fn} failed: ${r.status}`);
  return (text ? JSON.parse(text) : null) as T;
}

// ---------------- Reads (service role) ----------------
async function read<T>(table: string, params: Record<string, string>): Promise<T[]> {
  const r = await fetch(`${BASE_URL}/rest/v1/${table}?${new URLSearchParams(params)}`, { headers: { apikey: SERVICE_KEY } });
  if (!r.ok) throw new Error(`read ${table} failed: ${r.status} ${await r.text()}`);
  return (await r.json()) as T[];
}

export interface DbItem {
  id: string;
  code: string;
  color: string;
  description: string;
  cost_price: number;
  selling_price: number;
  qty_on_hand: number;
  updated_at: string;
}

export interface DbMovement {
  id: string;
  number: number;
  type: 'STOCK_IN' | 'TRANSFER_OUT' | 'RECEIVE_BACK' | 'ADJUSTMENT' | 'ITEM_EDIT';
  shop_id: string | null;
  date: string;
  note: string;
  line_count: number;
  total_qty: number;
  voided_at: string | null;
  void_reason: string | null;
  changes: Record<string, { old: string | number; new: string | number }> | null;
}

export interface DbLine {
  id: string;
  item_id: string;
  quantity: number;
  counted_qty: number | null;
  qty_before: number;
  qty_after: number;
  cost_price: number;
  selling_price: number;
  movements: DbMovement;
}

export interface DbShop {
  id: string;
  name: string;
  active: boolean;
}

const MOV_COLS = 'id,number,type,shop_id,date,note,line_count,total_qty,voided_at,void_reason,changes';

export async function dbItem(code: string, color: string): Promise<DbItem | undefined> {
  return (await read<DbItem>('items', { select: '*', code: `eq.${code}`, color: `eq.${color}` }))[0];
}

export async function dbItemById(id: string): Promise<DbItem> {
  const row = (await read<DbItem>('items', { select: '*', id: `eq.${id}` }))[0];
  if (!row) throw new Error(`item ${id} not found in the database`);
  return row;
}

/** Every item whose code starts with the given token. */
export async function dbItemsWithCode(prefix: string): Promise<DbItem[]> {
  return read<DbItem>('items', { select: '*', code: `ilike.${prefix}*`, order: 'code' });
}

/** All lines of one item, oldest first, each with its movement header. */
export async function dbLines(itemId: string): Promise<DbLine[]> {
  return read<DbLine>('movement_lines', {
    select: `id,item_id,quantity,counted_qty,qty_before,qty_after,cost_price,selling_price,movements(${MOV_COLS})`,
    item_id: `eq.${itemId}`,
    order: 'created_at',
  });
}

export async function dbMovement(id: string): Promise<DbMovement> {
  const row = (await read<DbMovement>('movements', { select: MOV_COLS, id: `eq.${id}` }))[0];
  if (!row) throw new Error(`movement ${id} not found in the database`);
  return row;
}

export async function dbMovementsOfShop(shopId: string): Promise<DbMovement[]> {
  return read<DbMovement>('movements', { select: MOV_COLS, shop_id: `eq.${shopId}`, order: 'number' });
}

/** Lines of a whole movement (all items). */
export async function dbMovementLines(movementId: string): Promise<DbLine[]> {
  return read<DbLine>('movement_lines', {
    select: `id,item_id,quantity,counted_qty,qty_before,qty_after,cost_price,selling_price,movements(${MOV_COLS})`,
    movement_id: `eq.${movementId}`,
  });
}

export async function dbShop(name: string): Promise<DbShop | undefined> {
  return (await read<DbShop>('shops', { select: 'id,name,active', name: `eq.${name}` }))[0];
}

export async function dbBackupCount(): Promise<number> {
  return (await read<{ id: string }>('backup_log', { select: 'id', source: 'eq.app' })).length;
}

/** What qty_on_hand must be according to the history (rule 2): non-voided lines, TRANSFER_OUT negative. */
export function stockFromHistory(lines: DbLine[]): number {
  return lines
    .filter((l) => !l.movements.voided_at)
    .reduce((s, l) => s + (l.movements.type === 'TRANSFER_OUT' ? -l.quantity : l.quantity), 0);
}

/** Rules 2 and 3 for one item: the stored quantity equals its history and is never negative. */
export async function expectConsistent(itemId: string) {
  const [item, lines] = await Promise.all([dbItemById(itemId), dbLines(itemId)]);
  expect(item.qty_on_hand, 'qty_on_hand is never negative').toBeGreaterThanOrEqual(0);
  expect(item.qty_on_hand, 'qty_on_hand equals the sum of non-voided lines').toBe(stockFromHistory(lines));
}

/** The app's own stock check (stock_integrity_issues), run as the demo user. */
export async function dbIntegrityIssues() {
  return rpc<unknown[]>('stock_integrity_issues');
}

// ---------------- Arrange (as the demo user) ----------------
export interface TItem {
  id: string;
  code: string;
  color: string;
  /** "code - color", as the app shows it */
  label: string;
}

export const labelOf = (code: string, color: string) => `${code} - ${color}`;

/** Creates an item (with an opening quantity booked as a stock-in) through create_item. */
export async function createItem(o: { code?: string; color?: string; qty?: number; cost?: number; selling?: number; description?: string } = {}): Promise<TItem> {
  const code = o.code ?? uniq();
  const color = o.color ?? 'black';
  const id = await rpc<string>('create_item', {
    p_code: code,
    p_color: color,
    p_description: o.description ?? '',
    p_cost: o.cost ?? 10,
    p_selling: o.selling ?? 25,
    p_qty: o.qty ?? 10,
    p_date: null,
  });
  return { id, code, color, label: labelOf(code, color) };
}

/** Creates a shop the way the Settings screen does and returns its id and name. */
export async function createShop(name = uniq('shop')): Promise<DbShop> {
  const r = await fetch(`${BASE_URL}/rest/v1/shops`, {
    method: 'POST',
    headers: { ...(await userHeaders()), prefer: 'return=representation' },
    body: JSON.stringify({ name }),
  });
  if (!r.ok) throw new Error(`create shop failed: ${r.status} ${await r.text()}`);
  return ((await r.json()) as DbShop[])[0];
}

type LineIn = { item: TItem | string; qty?: number; counted?: number };
const idOf = (i: TItem | string) => (typeof i === 'string' ? i : i.id);

async function createMovementApi(type: string, shopId: string | null, lines: LineIn[], o: { date?: string; note?: string } = {}): Promise<string> {
  return rpc<string>('create_movement', {
    p_type: type,
    p_shop_id: shopId,
    p_date: o.date ?? today(),
    p_note: o.note ?? '',
    p_lines: lines.map((l) => (l.counted !== undefined ? { item_id: idOf(l.item), counted_qty: l.counted } : { item_id: idOf(l.item), quantity: l.qty })),
    p_client_ref: randomUUID(),
  });
}

export const apiTransferOut = (shopId: string, lines: LineIn[], o?: { date?: string; note?: string }) => createMovementApi('TRANSFER_OUT', shopId, lines, o);
export const apiReceiveBack = (shopId: string, lines: LineIn[], o?: { date?: string; note?: string }) => createMovementApi('RECEIVE_BACK', shopId, lines, o);
export const apiCount = (lines: LineIn[], o?: { date?: string; note?: string }) => createMovementApi('ADJUSTMENT', null, lines, { note: 'e2e count', ...o });
export const apiVoid = (movementId: string, reason = 'e2e') => rpc('void_movement', { p_id: movementId, p_reason: reason });
