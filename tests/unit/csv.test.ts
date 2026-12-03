import { describe, expect, it } from 'vitest';
import Papa from 'papaparse';
import { guessMapping, prepareRows, type FieldKey } from '@/lib/csv';

// Parses text exactly as CsvImport.tsx does for a File (same options). Papa strips nothing else: a BOM stays unless it removes it itself.
function parse(text: string, delimiter?: string) {
  const res = Papa.parse<Record<string, string>>(text, {
    header: true,
    skipEmptyLines: 'greedy',
    transformHeader: (h) => h.trim(),
    ...(delimiter ? { delimiter } : {}),
  });
  const hs = (res.meta.fields ?? []).filter(Boolean);
  return { hs, data: res.data, map: guessMapping(hs) };
}

const EMPTY: Record<FieldKey, string> = { code: '', color: '', description: '', cost_price: '', selling_price: '', qty: '' };
const full = (o: Partial<Record<FieldKey, string>>) => ({ ...EMPTY, ...o });

describe('guessMapping (column guess)', () => {
  it('guesses "Item Code", "Colour", "Qty", "Retail Price"', () => {
    const m = guessMapping(['Item Code', 'Colour', 'Qty', 'Retail Price']);
    expect(m).toEqual({ code: 'Item Code', color: 'Colour', description: '', cost_price: '', selling_price: 'Retail Price', qty: 'Qty' });
  });
  it('guesses a full header row, case-insensitively', () => {
    const m = guessMapping(['SKU', 'COLOR', 'Description', 'Cost Price', 'Selling Price', 'Quantity']);
    expect(m).toEqual({ code: 'SKU', color: 'COLOR', description: 'Description', cost_price: 'Cost Price', selling_price: 'Selling Price', qty: 'Quantity' });
  });
  it.each([['code'], ['Style'], ['Article'], ['Art.'], ['Ref'], ['Item No'], ['Item #'], ['Barcode'], ['Product Code']])('code column "%s"', (h) => {
    expect(guessMapping([h]).code).toBe(h);
  });
  it.each([['Cost'], ['Unit Cost'], ['Buy Price'], ['Purchase Price']])('cost column "%s"', (h) => {
    expect(guessMapping([h]).cost_price).toBe(h);
  });
  it.each([['Price'], ['RRP'], ['Sale Price'], ['Selling']])('selling column "%s"', (h) => {
    expect(guessMapping([h]).selling_price).toBe(h);
  });
  it.each([['Stock'], ['On Hand'], ['Units'], ['Balance'], ['Count']])('quantity column "%s"', (h) => {
    expect(guessMapping([h]).qty).toBe(h);
  });
  it('matches on trimmed header names and returns the original header text', () => {
    expect(guessMapping(['  Qty ']).qty).toBe('  Qty ');
  });
  it('leaves a field empty when no header matches', () => {
    expect(guessMapping(['foo', 'bar'])).toEqual(EMPTY);
  });
  it('current behaviour: the first matching header wins', () => {
    expect(guessMapping(['Code', 'SKU']).code).toBe('Code');
  });
  it('current behaviour: does not guess non-English headers (Arabic)', () => {
    expect(guessMapping(['الكود', 'اللون', 'الكمية'])).toEqual(EMPTY);
  });
});

describe('prepareRows (row validation)', () => {
  it('builds rows from a mapped file: trims, rounds prices to 2 decimals, parses qty', () => {
    const { data, map } = parse('Item Code,Colour,Description,Cost,Retail Price,Qty\n 123 , Black ,Linen shirt,"$1,234.50",$20,5\n');
    const p = prepareRows(data, map, '');
    expect(p.invalid).toEqual([]);
    expect(p.merged).toBe(0);
    expect(p.rows).toEqual([{ code: '123', color: 'Black', description: 'Linen shirt', cost_price: 1234.5, selling_price: 20, qty: 5 }]);
  });
  it('R12: prices are rounded to 2 decimals', () => {
    const r = prepareRows([{ c: 'A', k: 'red', p: '3.456' }], full({ code: 'c', color: 'k', cost_price: 'p' }), '').rows[0];
    expect(r.cost_price).toBe(3.46);
  });
  it('R12 / F-09: a price typed 1.005 is sent as 1.01, as the database rounds it', () => {
    const r = prepareRows([{ c: 'A', k: 'red', p: '1.005', s: '$10.075' }], full({ code: 'c', color: 'k', cost_price: 'p', selling_price: 's' }), '').rows[0];
    expect(r.cost_price).toBe(1.01);
    expect(r.selling_price).toBe(10.08);
  });
  it('missing price and qty columns import as 0', () => {
    const p = prepareRows([{ c: 'A', k: 'red' }], full({ code: 'c', color: 'k' }), '');
    expect(p.rows).toEqual([{ code: 'A', color: 'red', description: '', cost_price: 0, selling_price: 0, qty: 0 }]);
  });
  it('blank price and qty cells import as 0', () => {
    const p = prepareRows([{ c: 'A', k: 'red', cost: '', sell: ' ', q: '' }], full({ code: 'c', color: 'k', cost_price: 'cost', selling_price: 'sell', qty: 'q' }), '');
    expect(p.rows[0]).toMatchObject({ cost_price: 0, selling_price: 0, qty: 0 });
  });

  describe('Color when empty', () => {
    it('is used when the file has no colour column', () => {
      const { data, map } = parse('Code,Qty\nA1,2\n');
      const p = prepareRows(data, map, 'assorted');
      expect(p.rows).toEqual([{ code: 'A1', color: 'assorted', description: '', cost_price: 0, selling_price: 0, qty: 2 }]);
    });
    it('fills only the empty colour cells', () => {
      const { data, map } = parse('Code,Color\nA1,red\nA2,\n');
      const p = prepareRows(data, map, ' assorted ');
      expect(p.rows.map((r) => r.color)).toEqual(['red', 'assorted']);
    });
    it('without it, an empty colour is an invalid row: "no color"', () => {
      const { data, map } = parse('Code,Color\nA1,red\nA2,\n');
      const p = prepareRows(data, map, '');
      expect(p.rows).toHaveLength(1);
      expect(p.invalid).toEqual([{ line: 3, reason: 'no color' }]);
    });
    it('a blank "Color when empty" (spaces) does not count', () => {
      const p = prepareRows([{ c: 'A' }], full({ code: 'c' }), '   ');
      expect(p.invalid).toEqual([{ line: 2, reason: 'no color' }]);
    });
  });

  describe('invalid rows with reasons', () => {
    const map = full({ code: 'c', color: 'k', cost_price: 'cost', selling_price: 'sell', qty: 'q' });
    const row = (o: Record<string, string>) => ({ c: 'A', k: 'red', cost: '1', sell: '2', q: '3', ...o });

    it('no code', () => {
      expect(prepareRows([row({ c: '  ' })], map, '').invalid).toEqual([{ line: 2, reason: 'no code' }]);
    });
    it('no code wins over no color', () => {
      expect(prepareRows([row({ c: '', k: '' })], map, '').invalid).toEqual([{ line: 2, reason: 'no code' }]);
    });
    it('negative cost', () => {
      expect(prepareRows([row({ cost: '-1' })], map, '').invalid).toEqual([{ line: 2, reason: 'cost "-1" is not a price' }]);
    });
    it('text as selling price', () => {
      expect(prepareRows([row({ sell: 'abc' })], map, '').invalid).toEqual([{ line: 2, reason: 'selling price "abc" is not a price' }]);
    });
    it('non-numeric quantity', () => {
      expect(prepareRows([row({ q: 'ten' })], map, '').invalid).toEqual([{ line: 2, reason: 'quantity "ten" is not a number' }]);
    });
    it('current behaviour: scientific notation "1e3" in quantity is invalid', () => {
      expect(prepareRows([row({ q: '1e3' })], map, '').invalid).toEqual([{ line: 2, reason: 'quantity "1e3" is not a number' }]);
    });
    it('line numbers count the header row: data row 1 is line 2', () => {
      const p = prepareRows([row({}), row({ c: '' }), row({ c: 'B' }), row({ q: 'x' })], map, '');
      expect(p.invalid.map((x) => x.line)).toEqual([3, 5]);
      expect(p.rows).toHaveLength(2);
    });
    it('invalid rows do not stop the valid ones', () => {
      const p = prepareRows([row({ c: 'A' }), row({ cost: 'x' }), row({ c: 'B' })], map, '');
      expect(p.rows.map((r) => r.code)).toEqual(['A', 'B']);
      expect(p.invalid).toHaveLength(1);
    });
    it('current behaviour: a negative quantity is not invalid, it becomes 0', () => {
      const p = prepareRows([row({ q: '-5' })], map, '');
      expect(p.invalid).toEqual([]);
      expect(p.rows[0].qty).toBe(0);
    });
    it('current behaviour: a decimal quantity is cut to a whole number', () => {
      expect(prepareRows([row({ q: '4.9' })], map, '').rows[0].qty).toBe(4);
    });
  });

  describe('duplicates', () => {
    const map = full({ code: 'c', color: 'k', qty: 'q', cost_price: 'cost' });
    it('R6: the same code + colour (case and spaces ignored by trim/lower) is merged and quantities add up', () => {
      const p = prepareRows(
        [{ c: 'A1', k: 'Red', q: '2', cost: '5' }, { c: ' a1', k: 'red ', q: '3', cost: '9' }],
        map,
        '',
      );
      expect(p.rows).toHaveLength(1);
      expect(p.merged).toBe(1);
      expect(p.rows[0]).toMatchObject({ code: 'A1', color: 'Red', qty: 5, cost_price: 5 }); // current behaviour: the first row's text and prices win
    });
    it('the same code with another colour is a separate item', () => {
      const p = prepareRows([{ c: 'A1', k: 'red', q: '2' }, { c: 'A1', k: 'blue', q: '3' }], map, '');
      expect(p.rows.map((r) => r.color)).toEqual(['red', 'blue']);
      expect(p.merged).toBe(0);
    });
    it('a row with an invalid quantity is not merged', () => {
      const p = prepareRows([{ c: 'A1', k: 'red', q: '2' }, { c: 'A1', k: 'red', q: 'x' }], map, '');
      expect(p.rows[0].qty).toBe(2);
      expect(p.invalid).toHaveLength(1);
      expect(p.merged).toBe(0);
    });
  });

  // L1, client side: the CSV screen must not send what the database cannot hold (quantity is a 32-bit integer,
  // prices numeric(12,2)). Such rows are listed under "Rows that will be skipped" with a reason. F-08.
  describe('L1: values the database cannot hold', () => {
    const map = full({ code: 'c', color: 'k', qty: 'q', cost_price: 'cost', selling_price: 'sell' });
    it('L1 / F-08: a quantity above 2147483647 is listed as an invalid row, with a reason', () => {
      const p = prepareRows([{ c: 'A', k: 'red', q: '3000000000' }], map, '');
      expect(p.rows).toEqual([]);
      expect(p.invalid).toHaveLength(1);
      expect(p.invalid[0].line).toBe(2);
      expect(p.invalid[0].reason).toMatch(/quantity "3000000000" is too large/);
    });
    it('L1 / F-08: 2147483647 itself is still accepted', () => {
      const p = prepareRows([{ c: 'A', k: 'red', q: '2147483647' }], map, '');
      expect(p.invalid).toEqual([]);
      expect(p.rows[0].qty).toBe(2147483647);
    });
    it('L1 / F-08: merged quantities that add up past 2147483647 skip the row that would overflow', () => {
      const p = prepareRows([{ c: 'A', k: 'red', q: '2000000000' }, { c: 'a', k: 'RED', q: '2000000000' }, { c: 'B', k: 'red', q: '1' }], map, '');
      expect(p.rows.map((r) => [r.code, r.qty])).toEqual([['A', 2000000000], ['B', 1]]);
      expect(p.invalid).toHaveLength(1);
      expect(p.invalid[0].line).toBe(3);
      expect(p.invalid[0].reason).toMatch(/more than 2,147,483,647/);
      expect(p.merged).toBe(0);
    });
    it('L1 / F-08: merged quantities that stay within the limit are still merged', () => {
      const p = prepareRows([{ c: 'A', k: 'red', q: '1000000000' }, { c: 'A', k: 'red', q: '1147483647' }], map, '');
      expect(p.invalid).toEqual([]);
      expect(p.rows[0].qty).toBe(2147483647);
      expect(p.merged).toBe(1);
    });
    it('L1 / F-08: a cost or selling price too large for numeric(12,2) is listed as an invalid row', () => {
      const p = prepareRows([{ c: 'A', k: 'red', cost: '99999999999' }, { c: 'B', k: 'red', sell: '10000000000' }, { c: 'C', k: 'red', cost: '9999999999.995' }], map, '');
      expect(p.rows).toEqual([]);
      expect(p.invalid.map((i) => i.line)).toEqual([2, 3, 4]);
      expect(p.invalid[0].reason).toMatch(/cost "99999999999" is too large/);
      expect(p.invalid[1].reason).toMatch(/selling price "10000000000" is too large/);
    });
    it('L1 / F-09: a price too large to be a finite number is still listed as an invalid row', () => {
      const huge = '9'.repeat(400); // Number(huge) is Infinity
      const p = prepareRows([{ c: 'A', k: 'red', cost: huge }, { c: 'B', k: 'red', sell: huge }, { c: 'C', k: 'red', cost: '1e400' }], map, '');
      expect(p.rows).toEqual([]);
      expect(p.invalid.map((i) => i.line)).toEqual([2, 3, 4]);
      expect(p.invalid[0].reason).toMatch(/^cost .* is too large/);
      expect(p.invalid[1].reason).toMatch(/^selling price .* is too large/);
      expect(p.invalid[2].reason).toMatch(/^cost "1e400" is not a price/);
    });
    it('L1 / F-08: the largest price numeric(12,2) holds is accepted', () => {
      const p = prepareRows([{ c: 'A', k: 'red', cost: '9999999999.99', sell: '9999999999.99' }], map, '');
      expect(p.invalid).toEqual([]);
      expect(p.rows[0].cost_price).toBe(9999999999.99);
    });
  });
});

describe('files as the component reads them', () => {
  it('a ";"-separated file: papaparse auto-detects the delimiter, columns are guessed and "9,50" is read as 9.50', () => {
    const { hs, data, map } = parse('Code;Colour;Qty;Price\nA1;red;3;9,50\nA2;blue;4;10\n');
    expect(hs).toEqual(['Code', 'Colour', 'Qty', 'Price']);
    expect(map).toMatchObject({ code: 'Code', color: 'Colour', qty: 'Qty', selling_price: 'Price' });
    const p = prepareRows(data, map, '');
    expect(p.invalid).toEqual([]);
    expect(p.rows.map((r) => [r.code, r.color, r.qty, r.selling_price])).toEqual([['A1', 'red', 3, 9.5], ['A2', 'blue', 4, 10]]);
  });
  it('a file with a BOM: the first header is still recognised', () => {
    const { hs, map } = parse('﻿Code,Color,Qty\nA1,red,3\n');
    expect(hs[0]).toBe('Code');
    expect(map.code).toBe('Code');
  });
  it('a BOM written by this app (toCSV + saveFile) reads back: round trip of an export', () => {
    const { data, map } = parse('﻿code,color,qty\r\nA1,red,3\r\n');
    expect(prepareRows(data, map, '').rows).toEqual([{ code: 'A1', color: 'red', description: '', cost_price: 0, selling_price: 0, qty: 3 }]);
  });
  it('CRLF line endings and blank lines in between', () => {
    const { data, map } = parse('Code,Color,Qty\r\nA1,red,3\r\n\r\n,,\r\nA2,blue,1\r\n');
    const p = prepareRows(data, map, '');
    expect(p.rows.map((r) => r.code)).toEqual(['A1', 'A2']);
    expect(p.invalid).toEqual([]); // skipEmptyLines "greedy" drops blank and all-empty rows
  });
  it('Arabic and accented text survives', () => {
    const { data, map } = parse('Code,Color,Description,Qty\nق١٢٣,أسود,قميص كتان,5\nCafé-é,crème,Chemise à col,2\n');
    const p = prepareRows(data, map, '');
    expect(p.invalid).toEqual([]);
    expect(p.rows[1]).toEqual({ code: 'Café-é', color: 'crème', description: 'Chemise à col', cost_price: 0, selling_price: 0, qty: 2 });
    expect(p.rows[0]).toMatchObject({ code: 'ق١٢٣', color: 'أسود', description: 'قميص كتان', qty: 5 });
  });
  it('current behaviour: Arabic-Indic digits in a quantity ("٥") are not numbers: the row is invalid', () => {
    const { data, map } = parse('Code,Color,Qty\nA1,red,٥\n');
    expect(prepareRows(data, map, '').invalid).toEqual([{ line: 2, reason: 'quantity "٥" is not a number' }]);
  });
  it('quoted cells with commas and quotes', () => {
    const { data, map } = parse('Code,Color,Description\nA1,red,"Shirt, ""slim"" fit"\n');
    expect(prepareRows(data, map, '').rows[0].description).toBe('Shirt, "slim" fit');
  });
  it('a header-only file has no rows to prepare', () => {
    const { hs, data, map } = parse('Code,Color,Qty\n');
    expect(hs).toHaveLength(3);
    expect(data).toEqual([]);
    expect(prepareRows(data, map, '')).toEqual({ rows: [], invalid: [], merged: 0 });
  });
  it('the mapping can be changed: an unmapped required column makes every row invalid', () => {
    const { data } = parse('Code,Color\nA1,red\n');
    expect(prepareRows(data, EMPTY, '').invalid).toEqual([{ line: 2, reason: 'no code' }]);
  });
});
