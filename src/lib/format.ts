import type { Item } from './types';

const usd = new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD', minimumFractionDigits: 2, maximumFractionDigits: 2 });
const int = new Intl.NumberFormat('en-US');

export const money = (n: number | string | null | undefined) => usd.format(Number(n ?? 0));
export const num = (n: number | string | null | undefined) => int.format(Number(n ?? 0));

export function itemLabel(i: Pick<Item, 'code' | 'color' | 'size'> | null | undefined): string {
  if (!i) return '(deleted item)';
  return i.size ? `${i.code} - ${i.color} - ${i.size}` : `${i.code} - ${i.color}`;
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

export function parseQty(v: unknown): number {
  const n = parseMoney(v);
  return Number.isFinite(n) ? Math.trunc(n) : NaN;
}

export function round2(n: number): number {
  return Math.round(n * 100) / 100;
}
