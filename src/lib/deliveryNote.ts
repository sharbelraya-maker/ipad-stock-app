// A4 transfer note: the rows and totals printed for a TRANSFER_OUT (pure, unit-tested in
// tests/unit/deliveryNote.test.ts). Prices are the selling prices saved with the movement.
import type { MovementDetail } from './types';

export interface NoteRow {
  n: number;
  code: string;
  color: string;
  description: string;
  qty: number;
  price: number;
  value: number;
}

const cents = (n: number) => Math.round(Number(n) * 100);

/** Lines sorted like the movement screen (code, then color, numbers in order), with values in exact cents. */
export function noteRows(m: Pick<MovementDetail, 'movement_lines'>): { rows: NoteRow[]; pieces: number; total: number } {
  const sorted = [...m.movement_lines].sort((a, b) =>
    `${a.items?.code ?? ''} - ${a.items?.color ?? ''}`.localeCompare(`${b.items?.code ?? ''} - ${b.items?.color ?? ''}`, undefined, { numeric: true }),
  );
  let pieces = 0;
  let totalCents = 0;
  const rows = sorted.map((l, i) => {
    const qty = Number(l.quantity);
    const valueCents = qty * cents(l.selling_price);
    pieces += qty;
    totalCents += valueCents;
    return {
      n: i + 1,
      code: l.items?.code ?? '(deleted item)',
      color: l.items?.color ?? '',
      description: l.items?.description ?? '',
      qty,
      price: cents(l.selling_price) / 100,
      value: valueCents / 100,
    };
  });
  return { rows, pieces, total: totalCents / 100 };
}

/** Document title while printing: iPad uses it as the PDF file name ("Save to Files"). */
export function noteTitle(m: Pick<MovementDetail, 'number' | 'date' | 'shops'>): string {
  const shop = (m.shops?.name ?? '').replace(/[\\/:*?"<>|]+/g, ' ').replace(/\s+/g, ' ').trim();
  return ['Transfer', m.number, shop, m.date].filter((x) => x !== '' && x !== undefined && x !== null).join(' - ');
}
