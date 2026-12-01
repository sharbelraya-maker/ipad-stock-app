// Column guessing and row validation for the CSV import (moved out of CsvImport.tsx so it can be unit-tested; F-08 added the limits the database can hold).
import type { ImportRow } from './api';
import { MAX_PRICE, MAX_QTY, parseMoney, parseQty, round2 } from './format';

export type FieldKey = 'code' | 'color' | 'description' | 'cost_price' | 'selling_price' | 'qty';

export const FIELDS: { key: FieldKey; label: string; required?: boolean; guess: RegExp }[] = [
  { key: 'code', label: 'Code', required: true, guess: /^(code|item ?code|sku|style|article|art\.?|ref|reference|item ?no|item ?#|barcode|product ?code)$/i },
  { key: 'color', label: 'Color', required: true, guess: /^(colou?r|colou?r ?name|shade)$/i },
  { key: 'description', label: 'Description', guess: /^(desc|description|name|item ?name|product|product ?name|title)$/i },
  { key: 'cost_price', label: 'Cost price', guess: /^(cost|cost ?price|unit ?cost|buy ?price|purchase ?price)$/i },
  { key: 'selling_price', label: 'Selling price', guess: /^(price|sell|selling|selling ?price|retail|retail ?price|sale ?price|rrp)$/i },
  { key: 'qty', label: 'Quantity', guess: /^(qty|quantity|stock|on ?hand|qty ?on ?hand|count|units|balance)$/i },
];

export interface Prepared {
  rows: ImportRow[];
  invalid: { line: number; reason: string }[];
  merged: number;
}

/** Picks the file column for each field from the header names ('' when none matches). */
export function guessMapping(hs: string[]): Record<FieldKey, string> {
  const guess = {} as Record<FieldKey, string>;
  for (const f of FIELDS) guess[f.key] = hs.find((h) => f.guess.test(h.trim())) ?? '';
  return guess;
}

/** Validates the parsed rows with the chosen column mapping; merges duplicate code + colour rows. */
export function prepareRows(data: Record<string, string>[], map: Record<FieldKey, string>, defaultColor: string): Prepared {
  const out = new Map<string, ImportRow>();
  const invalid: Prepared['invalid'] = [];
  let merged = 0;
  data.forEach((r, i) => {
    const get = (k: FieldKey) => (map[k] ? String(r[map[k]] ?? '').trim() : '');
    const line = i + 2; // +1 for header, +1 for 1-based
    const code = get('code');
    const color = get('color') || defaultColor.trim();
    if (!code) return invalid.push({ line, reason: 'no code' });
    if (!color) return invalid.push({ line, reason: 'no color' });
    const cost = get('cost_price') === '' ? 0 : parseMoney(get('cost_price'));
    const sell = get('selling_price') === '' ? 0 : parseMoney(get('selling_price'));
    const qtyRaw = get('qty') === '' ? 0 : parseMoney(get('qty'));
    const qty = parseQty(qtyRaw); // NaN when not a number or above MAX_QTY
    if (!(cost >= 0)) return invalid.push({ line, reason: `cost "${get('cost_price')}" is not a price` });
    if (!(sell >= 0)) return invalid.push({ line, reason: `selling price "${get('selling_price')}" is not a price` });
    // What the database cannot hold is listed here with a reason instead of failing a whole batch (F-08).
    if (round2(cost) > MAX_PRICE) return invalid.push({ line, reason: `cost "${get('cost_price')}" is too large (the most is 9,999,999,999.99)` });
    if (round2(sell) > MAX_PRICE) return invalid.push({ line, reason: `selling price "${get('selling_price')}" is too large (the most is 9,999,999,999.99)` });
    if (Math.trunc(qtyRaw) > MAX_QTY) return invalid.push({ line, reason: `quantity "${get('qty')}" is too large (the most is 2,147,483,647)` });
    if (Number.isNaN(qty)) return invalid.push({ line, reason: `quantity "${get('qty')}" is not a number` });
    const row: ImportRow = { code, color, description: get('description'), cost_price: round2(cost), selling_price: round2(sell), qty: Math.max(0, qty) };
    const key = `${code}\u0000${color}`.toLowerCase();
    const prev = out.get(key);
    if (prev) {
      if (prev.qty + row.qty > MAX_QTY) return invalid.push({ line, reason: `adds up to more than 2,147,483,647 pieces with the earlier rows for ${code} - ${color}` });
      prev.qty += row.qty; merged++;
    } else out.set(key, row);
  });
  return { rows: [...out.values()], invalid, merged };
}
