import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import Papa from 'papaparse';
import { loadLocal, newId, removeLocal, saveLocal, stamp, toCSV } from '@/lib/files';

describe('toCSV', () => {
  it('joins rows with CRLF and cells with commas', () => {
    expect(toCSV(['a', 'b'], [[1, 2], [3, 4]])).toBe('a,b\r\n1,2\r\n3,4');
  });
  it('quotes cells with commas, quotes and newlines, doubling the quotes', () => {
    expect(toCSV(['x'], [['a,b'], ['say "hi"'], ['l1\nl2']])).toBe('x\r\n"a,b"\r\n"say ""hi"""\r\n"l1\nl2"');
  });
  it('quotes cells with leading or trailing spaces', () => {
    expect(toCSV(['x'], [[' pad']])).toBe('x\r\n" pad"');
  });
  it('writes null and undefined as empty cells and keeps 0', () => {
    expect(toCSV(['a', 'b', 'c'], [[null, undefined, 0]])).toBe('a,b,c\r\n,,0');
  });
  it('round trip: papaparse reads back what toCSV wrote (Arabic, accents, commas, quotes)', () => {
    const rows = [['ق١٢٣', 'أسود', 'a,b "q"'], ['Café', 'crème', 'x']];
    const parsed = Papa.parse<string[]>(toCSV(['code', 'color', 'note'], rows), { skipEmptyLines: true }).data;
    expect(parsed).toEqual([['code', 'color', 'note'], ...rows]);
  });
});

describe('stamp', () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });
  afterEach(() => vi.useRealTimers());
  it('is YYYY-MM-DD_HHMM in local time, zero padded', () => {
    vi.setSystemTime(new Date(2026, 0, 5, 7, 3)); // local time
    expect(stamp()).toBe('2026-01-05_0703');
  });
});

describe('newId', () => {
  it('returns a UUID v4 and a new one each time', () => {
    const a = newId();
    expect(a).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);
    expect(newId()).not.toBe(a);
  });
  it('fallback without crypto.randomUUID still makes a UUID v4', () => {
    vi.stubGlobal('crypto', {});
    try {
      expect(newId()).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);
    } finally {
      vi.unstubAllGlobals();
    }
  });
});

describe('local storage helpers', () => {
  afterEach(() => vi.unstubAllGlobals());
  function fakeStorage(throwing = false) {
    const m = new Map<string, string>();
    const guard = () => { if (throwing) throw new Error('denied'); };
    return {
      getItem: (k: string) => { guard(); return m.get(k) ?? null; },
      setItem: (k: string, v: string) => { guard(); m.set(k, v); },
      removeItem: (k: string) => { guard(); m.delete(k); },
    };
  }
  it('saves, loads and removes JSON', () => {
    vi.stubGlobal('localStorage', fakeStorage());
    saveLocal('k', { a: [1, 2] });
    expect(loadLocal('k')).toEqual({ a: [1, 2] });
    removeLocal('k');
    expect(loadLocal('k')).toBeNull();
  });
  it('loadLocal returns null for broken JSON', () => {
    const s = fakeStorage();
    s.setItem('k', '{nope');
    vi.stubGlobal('localStorage', s);
    expect(loadLocal('k')).toBeNull();
  });
  it('never throws when storage is blocked (private mode, full)', () => {
    vi.stubGlobal('localStorage', fakeStorage(true));
    expect(() => saveLocal('k', 1)).not.toThrow();
    expect(() => removeLocal('k')).not.toThrow();
    expect(loadLocal('k')).toBeNull();
  });
});
