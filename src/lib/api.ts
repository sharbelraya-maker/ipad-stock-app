import { supabase } from './supabase';
import { run } from './errors';
import type { PinLockMode, PinResult, PinSettings } from './pin';
import type {
  FilterOptions, Item, ItemMovementRow, ItemSort, MovementDetail, MovementListRow, MovementType, Shop, StockTotals,
} from './types';

const ITEM_COLS = 'id, code, color, description, cost_price, selling_price, qty_on_hand, created_at, updated_at';

function normItem(r: Record<string, unknown>): Item {
  return {
    id: r.id as string,
    code: r.code as string,
    color: r.color as string,
    description: (r.description as string) ?? '',
    cost_price: Number(r.cost_price),
    selling_price: Number(r.selling_price),
    qty_on_hand: Number(r.qty_on_hand),
    created_at: r.created_at as string,
    updated_at: r.updated_at as string,
  };
}

/** Escapes % and _ so ilike works as a case-insensitive "equals". */
const exact = (s: string) => s.replace(/[\\%_]/g, (c) => '\\' + c);

// ---------------- Items ----------------
export interface ItemQuery {
  search?: string;
  color?: string | null;
  sort?: ItemSort;
}

export async function searchItems(q: ItemQuery, limit = 60, offset = 0): Promise<Item[]> {
  const rows = await run(
    supabase.rpc('search_items', {
      p_search: q.search?.trim() || null,
      p_color: q.color || null,
      p_sort: q.sort ?? 'code',
      p_limit: limit,
      p_offset: offset,
    }),
  );
  return ((rows as Record<string, unknown>[]) ?? []).map(normItem);
}

export async function stockTotals(q: ItemQuery): Promise<StockTotals> {
  const rows = (await run(
    supabase.rpc('stock_totals', { p_search: q.search?.trim() || null, p_color: q.color || null }),
  )) as Record<string, unknown>[];
  const r = rows?.[0] ?? {};
  return {
    item_count: Number(r.item_count ?? 0),
    total_pieces: Number(r.total_pieces ?? 0),
    total_cost: Number(r.total_cost ?? 0),
    total_selling: Number(r.total_selling ?? 0),
  };
}

export async function filterOptions(): Promise<FilterOptions> {
  const r = (await run(supabase.rpc('item_filter_options'))) as FilterOptions | null;
  return r ?? { colors: [] };
}

export async function getItem(id: string): Promise<Item | null> {
  const r = await run(supabase.from('items').select(ITEM_COLS).eq('id', id).maybeSingle());
  return r ? normItem(r as Record<string, unknown>) : null;
}

export async function getItemsByIds(ids: string[]): Promise<Item[]> {
  if (!ids.length) return [];
  const out: Item[] = [];
  for (let i = 0; i < ids.length; i += 200) {
    const rows = await run(supabase.from('items').select(ITEM_COLS).in('id', ids.slice(i, i + 200)));
    out.push(...((rows as Record<string, unknown>[]) ?? []).map(normItem));
  }
  return out;
}

export async function findItem(code: string, color: string): Promise<Item | null> {
  const r = await run(
    supabase
      .from('items')
      .select(ITEM_COLS)
      .ilike('code', exact(code.trim()))
      .ilike('color', exact(color.trim()))
      .limit(1),
  );
  const rows = (r as Record<string, unknown>[]) ?? [];
  return rows.length ? normItem(rows[0]) : null;
}

export interface NewItem {
  code: string;
  color: string;
  description: string;
  cost_price: number;
  selling_price: number;
  qty: number;
  date?: string;
}

export async function createItem(i: NewItem): Promise<string> {
  return (await run(
    supabase.rpc('create_item', {
      p_code: i.code,
      p_color: i.color,
      p_description: i.description,
      p_cost: i.cost_price,
      p_selling: i.selling_price,
      p_qty: i.qty,
      p_date: i.date ?? null,
    }),
  )) as string;
}

export interface SupplierDelivery {
  code: string;
  color: string;
  description: string;
  cost_price: number;
  selling_price: number;
  qty: number;
  note: string;
  date: string;
  clientRef: string;
}

/** Add item screen: creates the item if new (or updates its prices) and adds the pieces to stock. */
export async function receiveFromSupplier(d: SupplierDelivery) {
  return (await run(
    supabase.rpc('receive_from_supplier', {
      p_code: d.code,
      p_color: d.color,
      p_description: d.description,
      p_cost: d.cost_price,
      p_selling: d.selling_price,
      p_qty: d.qty,
      p_note: d.note,
      p_date: d.date,
      p_client_ref: d.clientRef,
    }),
  )) as { item_id: string; movement_id: string; created: boolean; quantity: number; qty_before: number; qty_after: number; repeated: boolean; item_code?: string; item_color?: string };
}

export interface ItemEdit {
  itemId: string;
  code: string;
  color: string;
  description: string;
  cost_price: number;
  selling_price: number;
  reason: string;
  date: string;
  clientRef: string;
}

/** Adjust > Item details: saves the new details and logs an "Item edited" entry in History. */
export async function editItem(e: ItemEdit): Promise<string> {
  return (await run(
    supabase.rpc('edit_item', {
      p_item_id: e.itemId,
      p_code: e.code,
      p_color: e.color,
      p_description: e.description,
      p_cost: e.cost_price,
      p_selling: e.selling_price,
      p_reason: e.reason,
      p_date: e.date,
      p_client_ref: e.clientRef,
    }),
  )) as string;
}

export async function itemMovements(itemId: string, limit = 50, offset = 0): Promise<ItemMovementRow[]> {
  return ((await run(supabase.rpc('item_movements', { p_item_id: itemId, p_limit: limit, p_offset: offset }))) ??
    []) as ItemMovementRow[];
}

/** Reads every item (1,000 per request) — used for exports. */
export async function allItems(onProgress?: (n: number) => void): Promise<Item[]> {
  const out: Item[] = [];
  for (let from = 0; ; from += 1000) {
    const rows = (await run(
      supabase.from('items').select(ITEM_COLS).order('code').order('color').order('id').range(from, from + 999),
    )) as Record<string, unknown>[];
    out.push(...rows.map(normItem));
    onProgress?.(out.length);
    if (rows.length < 1000) return out;
  }
}

// ---------------- Movements ----------------
export interface MovementLineInput {
  item_id: string;
  quantity?: number;
  counted_qty?: number;
}

export async function createMovement(args: {
  type: MovementType;
  shopId: string | null;
  date: string;
  note: string;
  lines: MovementLineInput[];
  clientRef: string;
}): Promise<string> {
  return (await run(
    supabase.rpc('create_movement', {
      p_type: args.type,
      p_shop_id: args.shopId,
      p_date: args.date,
      p_note: args.note,
      p_lines: args.lines,
      p_client_ref: args.clientRef,
    }),
  )) as string;
}

export async function voidMovement(id: string, reason: string): Promise<void> {
  await run(supabase.rpc('void_movement', { p_id: id, p_reason: reason }));
}

export interface MovementQuery {
  type?: MovementType | null;
  shopId?: string | null;
  from?: string | null;
  to?: string | null;
  itemId?: string | null;
  includeVoided?: boolean;
}

export async function listMovements(q: MovementQuery, limit = 50, offset = 0): Promise<MovementListRow[]> {
  return ((await run(
    supabase.rpc('list_movements', {
      p_type: q.type || null,
      p_shop_id: q.shopId || null,
      p_from: q.from || null,
      p_to: q.to || null,
      p_item_id: q.itemId || null,
      p_include_voided: q.includeVoided ?? true,
      p_limit: limit,
      p_offset: offset,
    }),
  )) ?? []) as MovementListRow[];
}

export async function getMovement(id: string): Promise<MovementDetail | null> {
  const r = await run(
    supabase
      .from('movements')
      .select(
        'id, number, type, shop_id, date, note, line_count, total_qty, total_cost, total_selling, voided_at, void_reason, created_at, changes, shops(name), movement_lines(id, item_id, quantity, counted_qty, qty_before, qty_after, cost_price, selling_price, items(code, color, description))',
      )
      .eq('id', id)
      .maybeSingle(),
  );
  return (r as unknown as MovementDetail) ?? null;
}

/** Every movement line with its header — used for the movements CSV export. */
export async function allMovementLines(onProgress?: (n: number) => void) {
  type Row = {
    quantity: number; counted_qty: number | null; qty_before: number; qty_after: number;
    cost_price: number; selling_price: number;
    movements: { number: number; type: MovementType; date: string; note: string; voided_at: string | null; shops: { name: string } | null } | null;
    items: { code: string; color: string } | null;
  };
  const out: Row[] = [];
  for (let from = 0; ; from += 1000) {
    const rows = (await run(
      supabase
        .from('movement_lines')
        .select('id, quantity, counted_qty, qty_before, qty_after, cost_price, selling_price, movements(number, type, date, note, voided_at, shops(name)), items(code, color)')
        .order('created_at')
        .order('id')
        .range(from, from + 999),
    )) as unknown as Row[];
    out.push(...rows);
    onProgress?.(out.length);
    if (rows.length < 1000) return out;
  }
}

/** Raw rows of one table, 1,000 at a time — used for the full JSON backup. */
export async function allRows(table: 'shops' | 'items' | 'movements' | 'movement_lines'): Promise<Record<string, unknown>[]> {
  const out: Record<string, unknown>[] = [];
  for (let from = 0; ; from += 1000) {
    const rows = (await run(supabase.from(table).select('*').order('id').range(from, from + 999))) as Record<string, unknown>[];
    out.push(...rows);
    if (rows.length < 1000) return out;
  }
}

// ---------------- Shops ----------------
export async function listShops(): Promise<Shop[]> {
  return ((await run(supabase.from('shops').select('id, name, active, created_at').order('name'))) ?? []) as Shop[];
}

export async function addShop(name: string): Promise<Shop> {
  return (await run(supabase.from('shops').insert({ name: name.trim() }).select('id, name, active, created_at').single())) as Shop;
}

export async function updateShop(id: string, patch: Partial<Pick<Shop, 'name' | 'active'>>): Promise<void> {
  await run(supabase.from('shops').update(patch).eq('id', id));
}

// ---------------- Import ----------------
export interface ImportRow {
  code: string;
  color: string;
  description: string;
  cost_price: number;
  selling_price: number;
  qty: number;
}

export async function importItems(rows: ImportRow[], existing: 'skip' | 'add', updatePrices: boolean, note: string, date: string) {
  return (await run(
    supabase.rpc('import_items', { p_rows: rows, p_existing: existing, p_update_prices: updatePrices, p_note: note, p_date: date }),
  )) as { created: number; updated: number; skipped: number; movement_id: string | null };
}

// ---------------- Backups & health ----------------
export async function recordBackup(): Promise<void> {
  await run(supabase.from('backup_log').insert({ source: 'app' }));
}

export async function lastBackups(): Promise<{ app: string | null; github: string | null }> {
  const rows = ((await run(
    supabase.from('backup_log').select('source, created_at').order('created_at', { ascending: false }).limit(20),
  )) ?? []) as { source: 'app' | 'github'; created_at: string }[];
  return {
    app: rows.find((r) => r.source === 'app')?.created_at ?? null,
    github: rows.find((r) => r.source === 'github')?.created_at ?? null,
  };
}

export async function integrityIssues() {
  return ((await run(supabase.rpc('stock_integrity_issues'))) ?? []) as {
    item_id: string; label: string; qty_on_hand: number; qty_from_movements: number;
  }[];
}

/** Small real query used to check the database is reachable. */
export async function ping(): Promise<void> {
  await run(supabase.from('shops').select('id').limit(1));
}

// ---------------- Screen PIN (migration 0009) ----------------
export async function getPinSettings(): Promise<PinSettings> {
  const r = (await run(supabase.rpc('pin_settings'))) as PinSettings | null;
  return {
    has_pin: !!r?.has_pin,
    lock_mode: r?.lock_mode === 'idle' ? 'idle' : 'every_time',
    idle_minutes: Number(r?.idle_minutes) || 5,
  };
}

export async function verifyPin(pin: string): Promise<PinResult> {
  return (await run(supabase.rpc('verify_pin', { p_pin: pin }))) as PinResult;
}

/** Set, change or remove (next = '') the PIN. `current` is needed once a PIN is set. */
export async function setPin(current: string, next: string): Promise<PinResult> {
  return (await run(supabase.rpc('set_pin', { p_current: current || null, p_new: next || null }))) as PinResult;
}

export async function setPinLock(current: string, mode: PinLockMode, idleMinutes: number): Promise<PinResult> {
  return (await run(
    supabase.rpc('set_pin_lock', { p_current: current || null, p_mode: mode, p_idle_minutes: idleMinutes }),
  )) as PinResult;
}
