import { describe, expect, it } from 'vitest';
import { noteRows, noteTitle } from '@/lib/deliveryNote';
import type { MovementLine } from '@/lib/types';

const line = (code: string, color: string, quantity: number, selling_price: number, description = ''): MovementLine => ({
  id: `${code}-${color}`, item_id: `${code}-${color}`, quantity, counted_qty: null, qty_before: 10, qty_after: 10 - quantity,
  cost_price: 1, selling_price, items: { code, color, description },
});

describe('noteRows', () => {
  it('sorts lines by code then color, numbers in order (10 after 9)', () => {
    const { rows } = noteRows({ movement_lines: [line('10', 'red', 1, 5), line('9', 'red', 1, 5), line('9', 'black', 1, 5)] });
    expect(rows.map((r) => `${r.n}:${r.code}-${r.color}`)).toEqual(['1:9-black', '2:9-red', '3:10-red']);
  });

  it('R9/R12: uses the saved selling price and adds up in exact cents', () => {
    const { rows, pieces, total } = noteRows({ movement_lines: [line('A', 'x', 3, 0.1), line('B', 'y', 7, 29.99, 'Linen shirt')] });
    expect(rows[0]).toMatchObject({ qty: 3, price: 0.1, value: 0.3 });
    expect(rows[1]).toMatchObject({ qty: 7, price: 29.99, value: 209.93, description: 'Linen shirt' });
    expect(pieces).toBe(10);
    expect(total).toBe(210.23);
  });

  it('accepts prices as strings (numeric columns arrive as text)', () => {
    const l = { ...line('A', 'x', 2, 0), selling_price: '12.50' as unknown as number };
    expect(noteRows({ movement_lines: [l] }).total).toBe(25);
  });

  it('a deleted item still prints', () => {
    const l = { ...line('A', 'x', 1, 1), items: null };
    expect(noteRows({ movement_lines: [l] }).rows[0].code).toBe('(deleted item)');
  });
});

describe('noteTitle', () => {
  it('names the PDF after the transfer, shop and date', () => {
    expect(noteTitle({ number: 42, date: '2026-12-07', shops: { name: 'Downtown' } })).toBe('Transfer - 42 - Downtown - 2026-12-07');
  });
  it('drops characters a file name cannot hold', () => {
    expect(noteTitle({ number: 7, date: '2026-12-07', shops: { name: 'A/B: "Mall"' } })).toBe('Transfer - 7 - A B Mall - 2026-12-07');
  });
});
