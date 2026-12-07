import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { changesSummary, daysSince, describeChanges, formatDate, formatDateTime, itemLabel, money, num, parseMoney, parseQty, round2, todayISO } from '@/lib/format';

describe('parseMoney', () => {
  it.each([
    ['1,234.50', 1234.5],
    ['$12', 12],
    ['$ 1,000', 1000],
    [' 12 ', 12],
    ['0', 0],
    ['.5', 0.5],
    ['12,50', 12.5], // decimal comma
    ['1,234', 1234], // thousands separator, not a decimal comma
    [7, 7],
  ])('R12: parses %j as %j', (input, expected) => {
    expect(parseMoney(input)).toBe(expected);
  });

  it.each([[''], ['   '], ['abc'], ['12abc'], ['1.2.3'], [null], [undefined]])('R12: %j is not a number (NaN)', (input) => {
    expect(parseMoney(input)).toBeNaN();
  });

  it('keeps the sign so callers can refuse negative prices: "-1" -> -1', () => {
    expect(parseMoney('-1')).toBe(-1);
  });

  it('current behaviour: scientific notation "1e3" is not accepted (NaN)', () => {
    expect(parseMoney('1e3')).toBeNaN();
  });

  it('current behaviour: a huge number is passed through unchanged', () => {
    expect(parseMoney('99999999999')).toBe(99999999999);
  });
});

describe('parseQty', () => {
  it.each([
    ['5', 5],
    ['1,234', 1234],
    ['7.9', 7], // current behaviour: truncates toward zero
    ['-3', -3],
    ['', NaN],
    ['abc', NaN],
    ['1e3', NaN], // current behaviour
  ])('parses %j as %j', (input, expected) => {
    expect(parseQty(input)).toBe(expected);
  });

  // L1 (client side): the DB column is a 32-bit integer; 3,000,000,000 overflows it and import_items answers with raw
  // Postgres text. The client should refuse a quantity the database cannot hold. F-08.
  it('L1 / F-08: a quantity above the 32-bit integer limit is refused (NaN) before it reaches the database', () => {
    expect(parseQty('3000000000')).toBeNaN();
    expect(parseQty('2147483648')).toBeNaN();
    expect(parseQty('2147483647')).toBe(2147483647);
  });
});

describe('round2', () => {
  it.each([
    [1.234, 1.23],
    [1.236, 1.24],
    [0, 0],
    [12, 12],
    [0.1 + 0.2, 0.3],
    [1.5, 1.5],
  ])('R12: round2(%j) = %j', (input, expected) => {
    expect(round2(input)).toBe(expected);
  });

  // Rule 12 and the SQL checks ("prices are rounded as decimals") round half up: 1.005 -> 1.01.
  // Rounding the binary float gave 1.00, because 1.005 * 100 is 100.49999... F-09.
  it('R12 / F-09: round2(1.005) = 1.01 like the database', () => {
    expect(round2(1.005)).toBe(1.01);
  });
  it.each([
    [2.675, 2.68],
    [8.345, 8.35],
    [0.615, 0.62],
    [1.255, 1.26],
    [10.075, 10.08],
    [9999999999.99, 9999999999.99],
    [0, 0],
  ])('R12 / F-09: round2(%j) = %j like the database', (input, expected) => {
    expect(round2(input)).toBe(expected);
  });
  it('F-09: numbers JavaScript writes with an exponent: 1e-7 gives 0, 1e21 is unchanged', () => {
    expect(round2(1e-7)).toBe(0);
    expect(round2(1e21)).toBe(1e21);
  });
  it('F-09: NaN and Infinity are returned as is', () => {
    expect(round2(NaN)).toBeNaN();
    expect(round2(Infinity)).toBe(Infinity);
  });
});

describe('money / num', () => {
  it('R12: money shows USD with 2 decimals and thousands separators', () => {
    expect(money(0)).toBe('$0.00');
    expect(money(1234.5)).toBe('$1,234.50');
    expect(money('12')).toBe('$12.00');
    expect(money(1234567.891)).toBe('$1,234,567.89');
  });
  it('money treats null and undefined as $0.00', () => {
    expect(money(null)).toBe('$0.00');
    expect(money(undefined)).toBe('$0.00');
  });
  it('R12: money takes the numeric(12,2) string the API returns', () => {
    expect(money('999999999.99')).toBe('$999,999,999.99');
  });
  it('num groups thousands and treats null/undefined as 0', () => {
    expect(num(1234567)).toBe('1,234,567');
    expect(num('42')).toBe('42');
    expect(num(null)).toBe('0');
    expect(num(undefined)).toBe('0');
  });
  it('current behaviour: money of a negative number is "-$5.00"', () => {
    expect(money(-5)).toBe('-$5.00');
  });
});

describe('itemLabel', () => {
  it('is "code - color"', () => {
    expect(itemLabel({ code: '123', color: 'black' })).toBe('123 - black');
  });
  it('shows "(deleted item)" when the item is gone', () => {
    expect(itemLabel(null)).toBe('(deleted item)');
    expect(itemLabel(undefined)).toBe('(deleted item)');
  });
  it('keeps Arabic and accented text', () => {
    expect(itemLabel({ code: 'ق١٢٣', color: 'أسود' })).toBe('ق١٢٣ - أسود');
    expect(itemLabel({ code: 'Café', color: 'crème' })).toBe('Café - crème');
  });
});

describe('dates with a fake clock', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-12-01T12:00:00Z'));
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it('daysSince counts whole days', () => {
    expect(daysSince('2026-12-01T12:00:00Z')).toBe(0);
    expect(daysSince('2026-11-30T12:00:00Z')).toBe(1);
    expect(daysSince('2026-11-30T12:00:01Z')).toBe(0);
    expect(daysSince('2026-11-01T12:00:00Z')).toBe(30);
  });
  it('daysSince is null without a date', () => {
    expect(daysSince(null)).toBeNull();
    expect(daysSince(undefined)).toBeNull();
    expect(daysSince('')).toBeNull();
  });
  it('current behaviour: daysSince of a future date is negative (floor)', () => {
    expect(daysSince('2026-12-03T12:00:00Z')).toBe(-2);
  });
  it('todayISO is a YYYY-MM-DD string for the faked day', () => {
    expect(todayISO()).toMatch(/^\d{4}-\d{2}-\d{2}$/);
    expect(['2026-11-30', '2026-12-01', '2026-12-02']).toContain(todayISO()); // the exact day depends on the machine timezone
  });
  it('formatDate formats a date-only string without a timezone shift', () => {
    expect(formatDate('2026-12-01')).toBe('Dec 1, 2026');
    expect(formatDate('2026-12-01T23:59:59Z')).toBe('Dec 1, 2026');
    expect(formatDate(null)).toBe('');
  });
  // formatDateTime shows the viewer's local time. Inputs WITHOUT a zone suffix are read as local time, so these results do
  // not depend on the machine's timezone; the Z input is compared with the same instant built from local parts.
  it('formatDateTime shows month, day, year and a 12-hour time with AM/PM', () => {
    expect(formatDateTime('2026-11-30T14:05:00')).toBe('Nov 30, 2026, 2:05 PM');
    expect(formatDateTime('2026-12-01T09:07:00')).toBe('Dec 1, 2026, 9:07 AM');
  });
  it('formatDateTime at midnight and noon: 12:00 AM and 12:00 PM, minutes always two digits', () => {
    expect(formatDateTime('2026-12-01T00:00:00')).toBe('Dec 1, 2026, 12:00 AM');
    expect(formatDateTime('2026-12-01T12:00:00')).toBe('Dec 1, 2026, 12:00 PM');
    expect(formatDateTime('2026-12-01T23:59:00')).toBe('Dec 1, 2026, 11:59 PM');
  });
  it('formatDateTime converts a UTC instant to local time (same instant as the local-parts date)', () => {
    const d = new Date('2026-12-01T12:00:00Z'); // the same instant, read through the machine's own getters
    const months = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
    const expected = `${months[d.getMonth()]} ${d.getDate()}, ${d.getFullYear()}, ${d.getHours() % 12 || 12}:${String(d.getMinutes()).padStart(2, '0')} ${d.getHours() < 12 ? 'AM' : 'PM'}`;
    expect(formatDateTime('2026-12-01T12:00:00Z')).toBe(expected);
  });
  it('formatDateTime does not depend on the faked "now": it formats the given instant', () => {
    expect(formatDateTime('2020-02-29T18:30:00')).toBe('Feb 29, 2020, 6:30 PM');
  });
  it('formatDateTime is empty without a value', () => {
    expect(formatDateTime(null)).toBe('');
    expect(formatDateTime(undefined)).toBe('');
    expect(formatDateTime('')).toBe('');
  });
});

describe('describeChanges / changesSummary (rule 8: old -> new)', () => {
  it('returns nothing without changes', () => {
    expect(describeChanges(null)).toEqual([]);
    expect(describeChanges(undefined)).toEqual([]);
    expect(describeChanges({})).toEqual([]);
    expect(changesSummary(null)).toBe('');
  });
  it('R8: shows old and new for a text field', () => {
    expect(describeChanges({ color: { old: 'blck', new: 'black' } })).toEqual([{ field: 'Color', from: 'blck', to: 'black' }]);
  });
  it('R8/R12: formats prices as money', () => {
    expect(describeChanges({ cost_price: { old: 5, new: '6' } })).toEqual([{ field: 'Cost', from: '$5.00', to: '$6.00' }]);
    expect(changesSummary({ selling_price: { old: 10, new: 12.5 } })).toBe('Selling $10.00 → $12.50');
  });
  it('shows an empty old description as "(empty)"', () => {
    expect(describeChanges({ description: { old: '', new: 'Linen shirt' } })).toEqual([{ field: 'Description', from: '(empty)', to: 'Linen shirt' }]);
  });
  it('lists fields in a fixed order and joins them with " · "', () => {
    const s = changesSummary({
      selling_price: { old: 10, new: 11 },
      code: { old: 'A1', new: 'A2' },
      cost_price: { old: 5, new: 6 },
    });
    expect(s).toBe('Code A1 → A2 · Cost $5.00 → $6.00 · Selling $10.00 → $11.00');
  });
});
