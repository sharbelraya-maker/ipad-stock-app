import type { ChangeField, Item, ItemChanges } from './types';

const usd = new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD', minimumFractionDigits: 2, maximumFractionDigits: 2 });
const int = new Intl.NumberFormat('en-US');

export const money = (n: number | string | null | undefined) => usd.format(Number(n ?? 0));
export const num = (n: number | string | null | undefined) => int.format(Number(n ?? 0));

export function itemLabel(i: Pick<Item, 'code' | 'color'> | null | undefined): string {
  if (!i) return '(deleted item)';
  return `${i.code} - ${i.color}`;
}

/** Today's date in the iPad's own timezone, as YYYY-MM-DD. */
export function todayISO(): string {
  const d = new Date();
  const off = d.getTimezoneOffset();
  return new Date(d.getTime() - off * 60000).toISOString().slice(0, 10);
}

export function formatDate(iso: string | null | undefined): string {
  if (!iso) return '';
  const [y, m, d] = iso.slice(0, 10).split('-').map(Number);
  return new Date(y, m - 1, d).toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' });
}

export function formatDateTime(iso: string | null | undefined): string {
  if (!iso) return '';
  return new Date(iso).toLocaleString('en-US', { month: 'short', day: 'numeric', year: 'numeric', hour: 'numeric', minute: '2-digit' });
}

export function daysSince(iso: string | null | undefined): number | null {
  if (!iso) return null;
  return Math.floor((Date.now() - new Date(iso).getTime()) / 86400000);
}

/** Parses "$1,234.50", "1234,5", " 12 " etc. Returns NaN when it isn't a number. */
export function parseMoney(v: unknown): number {
  if (typeof v === 'number') return v;
  let s = String(v ?? '').trim().replace(/[$\s]/g, '');
  if (s === '') return NaN;
  if (/^-?\d+,\d{1,2}$/.test(s)) s = s.replace(',', '.'); // "12,50" written with a comma
  s = s.replace(/,/g, '');
  return /^-?\d*\.?\d+$/.test(s) ? Number(s) : NaN;
}

/** The largest quantity the database holds (a 32-bit integer) and the largest price (numeric(12,2)). */
export const MAX_QTY = 2147483647;
export const MAX_PRICE = 9999999999.99;

/** Whole pieces; NaN when it isn't a number or is more than the database can hold (MAX_QTY). */
export function parseQty(v: unknown): number {
  const n = parseMoney(v);
  return Number.isFinite(n) && Math.trunc(n) <= MAX_QTY ? Math.trunc(n) : NaN;
}

/** Rounds to 2 decimals on the decimal string, as the database's numeric(12,2) does for prices >= 0 (1.005 -> 1.01; n * 100 gives 100.49999...). */
export function round2(n: number): number {
  if (!Number.isFinite(n) || Number.isInteger(n)) return n;
  const [digits, exp = '0'] = String(n).split('e'); // String(1e-7) is "1e-7"
  return Math.round(Number(`${digits}e${Number(exp) + 2}`)) / 100;
}

const FIELD_LABELS: Record<ChangeField, string> = {
  code: 'Code',
  color: 'Color',
  description: 'Description',
  cost_price: 'Cost',
  selling_price: 'Selling',
};

/** ["Cost $5.00 → $6.00", "Color blck → black"] for an "Item edited" entry. */
export function describeChanges(c: ItemChanges | null | undefined): { field: string; from: string; to: string }[] {
  if (!c) return [];
  return (Object.keys(FIELD_LABELS) as ChangeField[])
    .filter((k) => c[k])
    .map((k) => {
      const isMoney = k === 'cost_price' || k === 'selling_price';
      const show = (v: string | number) => (isMoney ? money(v) : String(v) || '(empty)');
      return { field: FIELD_LABELS[k], from: show(c[k]!.old), to: show(c[k]!.new) };
    });
}

export function changesSummary(c: ItemChanges | null | undefined): string {
  return describeChanges(c).map((x) => `${x.field} ${x.from} → ${x.to}`).join(' · ');
}
