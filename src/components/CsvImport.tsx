'use client';

import Papa from 'papaparse';
import { useMemo, useRef, useState } from 'react';
import { importItems, type ImportRow } from '@/lib/api';
import { itemLabel, money, num, parseMoney, parseQty, round2, todayISO } from '@/lib/format';
import { Select } from './Select';
import { Segmented, Toggle } from './Common';
import { Icon } from './Icon';
import { Spinner, useConfirm, useToast } from './Feedback';

type FieldKey = 'code' | 'color' | 'size' | 'description' | 'cost_price' | 'selling_price' | 'qty';

const FIELDS: { key: FieldKey; label: string; required?: boolean; guess: RegExp }[] = [
  { key: 'code', label: 'Code', required: true, guess: /^(code|item ?code|sku|style|article|art\.?|ref|reference|item ?no|item ?#|barcode|product ?code)$/i },
  { key: 'color', label: 'Color', required: true, guess: /^(colou?r|colou?r ?name|shade)$/i },
  { key: 'size', label: 'Size', guess: /^(size|sz)$/i },
  { key: 'description', label: 'Description', guess: /^(desc|description|name|item ?name|product|product ?name|title)$/i },
  { key: 'cost_price', label: 'Cost price', guess: /^(cost|cost ?price|unit ?cost|buy ?price|purchase ?price)$/i },
  { key: 'selling_price', label: 'Selling price', guess: /^(price|sell|selling|selling ?price|retail|retail ?price|sale ?price|rrp)$/i },
  { key: 'qty', label: 'Quantity', guess: /^(qty|quantity|stock|on ?hand|qty ?on ?hand|count|units|balance)$/i },
];

interface Prepared {
  rows: ImportRow[];
  invalid: { line: number; reason: string }[];
  merged: number;
}

export function CsvImport() {
  const toast = useToast();
  const confirm = useConfirm();
  const fileRef = useRef<HTMLInputElement>(null);
  const [fileName, setFileName] = useState('');
  const [headers, setHeaders] = useState<string[]>([]);
  const [data, setData] = useState<Record<string, string>[]>([]);
  const [map, setMap] = useState<Record<FieldKey, string>>({ code: '', color: '', size: '', description: '', cost_price: '', selling_price: '', qty: '' });
  const [defaultColor, setDefaultColor] = useState('');
  const [existing, setExisting] = useState<'skip' | 'add'>('skip');
  const [updatePrices, setUpdatePrices] = useState(false);
  const [progress, setProgress] = useState<{ done: number; total: number } | null>(null);
  const [result, setResult] = useState<{ created: number; updated: number; skipped: number } | null>(null);

  function onFile(file: File) {
    setResult(null);
    Papa.parse<Record<string, string>>(file, {
      header: true,
      skipEmptyLines: 'greedy',
      transformHeader: (h) => h.trim(),
      complete: (res) => {
        const hs = (res.meta.fields ?? []).filter(Boolean);
        if (!hs.length || !res.data.length) {
          toast.error('This file has no rows, or no header row.');
          return;
        }
        setFileName(file.name);
        setHeaders(hs);
        setData(res.data);
        const guess = {} as Record<FieldKey, string>;
        for (const f of FIELDS) guess[f.key] = hs.find((h) => f.guess.test(h.trim())) ?? '';
        setMap(guess);
      },
      error: (err) => toast.error(`Could not read the file: ${err.message}`),
    });
  }

  const prepared: Prepared = useMemo(() => {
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
      const qty = get('qty') === '' ? 0 : parseQty(get('qty'));
      if (!(cost >= 0)) return invalid.push({ line, reason: `cost "${get('cost_price')}" is not a price` });
      if (!(sell >= 0)) return invalid.push({ line, reason: `selling price "${get('selling_price')}" is not a price` });
      if (Number.isNaN(qty)) return invalid.push({ line, reason: `quantity "${get('qty')}" is not a number` });
      const row: ImportRow = { code, color, size: get('size'), description: get('description'), cost_price: round2(cost), selling_price: round2(sell), qty: Math.max(0, qty) };
      const key = `${code}\u0000${color}\u0000${row.size}`.toLowerCase();
      const prev = out.get(key);
      if (prev) { prev.qty += row.qty; merged++; }
      else out.set(key, row);
    });
    return { rows: [...out.values()], invalid, merged };
  }, [data, map, defaultColor]);

  const pieces = prepared.rows.reduce((s, r) => s + r.qty, 0);
  const ready = map.code && (map.color || defaultColor.trim()) && prepared.rows.length > 0;

  async function runImport() {
    const r = await confirm({
      title: `Import ${num(prepared.rows.length)} items?`,
      message: (
        <>
          {num(pieces)} pieces in total. Existing items will be {existing === 'skip' ? 'left as they are' : 'given the extra quantity'}
          {updatePrices ? ', and their prices updated from the file' : ''}. Quantities are booked as “Stock in” movements dated today.
        </>
      ),
      confirmLabel: 'Import',
    });
    if (!r.ok) return;
    const batches: ImportRow[][] = [];
    for (let i = 0; i < prepared.rows.length; i += 500) batches.push(prepared.rows.slice(i, i + 500));
    const sum = { created: 0, updated: 0, skipped: 0 };
    setProgress({ done: 0, total: batches.length });
    try {
      for (let b = 0; b < batches.length; b++) {
        const res = await importItems(batches[b], existing, updatePrices, `CSV import: ${fileName}${batches.length > 1 ? ` (part ${b + 1}/${batches.length})` : ''}`, todayISO());
        sum.created += res.created;
        sum.updated += res.updated;
        sum.skipped += res.skipped;
        setProgress({ done: b + 1, total: batches.length });
      }
      setResult(sum);
      toast.success(`Import finished: ${num(sum.created)} new items`);
      setData([]);
      setHeaders([]);
    } catch (e) {
      setResult(sum);
      toast.error(`${(e as Error).message} — Parts already imported are saved. To continue, import the same file again with “Skip existing” so nothing is counted twice.`);
    } finally {
      setProgress(null);
      if (fileRef.current) fileRef.current.value = '';
    }
  }

  const headerOptions = [{ value: '', label: '(not in file)' }, ...headers.map((h) => ({ value: h, label: h }))];

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center gap-3">
        <input ref={fileRef} type="file" accept=".csv,text/csv" className="hidden" onChange={(e) => e.target.files?.[0] && onFile(e.target.files[0])} />
        <button className="btn btn-secondary" onClick={() => fileRef.current?.click()} disabled={!!progress}>
          <Icon name="upload" size={20} /> {fileName && headers.length ? 'Choose another file' : 'Choose CSV file'}
        </button>
        {fileName && headers.length > 0 && <span className="text-muted">{fileName} · {num(data.length)} rows</span>}
      </div>

      {result && (
        <div className="rounded-2xl bg-ok-soft px-4 py-3 font-medium text-ok">
          Imported: {num(result.created)} new items, {num(result.updated)} existing updated, {num(result.skipped)} skipped.
        </div>
      )}

      {headers.length > 0 && (
        <>
          <div>
            <h3 className="mb-1 font-bold">1. Match the columns</h3>
            <p className="mb-3 text-sm text-muted">Pick which column in your file holds each field.</p>
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4">
              {FIELDS.map((f) => (
                <Select
                  key={f.key}
                  label={`${f.label}${f.required ? ' *' : ''}`}
                  value={map[f.key]}
                  onChange={(v) => setMap((m) => ({ ...m, [f.key]: v }))}
                  options={headerOptions}
                  invalid={f.key === 'code' && !map.code}
                />
              ))}
              <div>
                <label className="label" htmlFor="imp-color">Color when empty</label>
                <input id="imp-color" className="field" placeholder="e.g. assorted" value={defaultColor} onChange={(e) => setDefaultColor(e.target.value)} />
              </div>
            </div>
          </div>

          <div>
            <h3 className="mb-3 font-bold">2. Items that already exist</h3>
            <div className="flex flex-wrap items-center gap-6">
              <Segmented
                ariaLabel="Existing items"
                value={existing}
                onChange={setExisting}
                options={[{ value: 'skip', label: 'Skip existing' }, { value: 'add', label: 'Add quantity' }]}
              />
              <div className="w-72">
                <Toggle checked={updatePrices} onChange={setUpdatePrices} label="Update their prices" hint="Use the prices from the file" />
              </div>
            </div>
          </div>

          <div>
            <h3 className="mb-1 font-bold">3. Preview</h3>
            <p className="mb-3 text-sm text-muted">
              {num(prepared.rows.length)} items ready · {num(pieces)} pieces
              {prepared.merged > 0 && ` · ${num(prepared.merged)} duplicate rows merged (quantities added up)`}
              {prepared.invalid.length > 0 && ` · ${num(prepared.invalid.length)} rows will be skipped`}
            </p>
            {prepared.invalid.length > 0 && (
              <details className="mb-3 rounded-xl bg-warn-soft px-4 py-2 text-sm text-warn">
                <summary className="cursor-pointer py-1 font-semibold">Rows that will be skipped</summary>
                <ul className="max-h-40 overflow-y-auto pb-2">
                  {prepared.invalid.slice(0, 200).map((x) => <li key={x.line}>Row {x.line}: {x.reason}</li>)}
                </ul>
              </details>
            )}
            <div className="overflow-hidden rounded-2xl border border-line">
              <div className="max-h-[360px] overflow-auto">
                <table className="w-full text-left text-[0.95rem]">
                  <thead className="sticky top-0 bg-surface-2 text-[0.75rem] uppercase tracking-wide text-muted">
                    <tr>
                      <th className="px-4 py-2">Item</th>
                      <th className="px-4 py-2">Description</th>
                      <th className="px-4 py-2 text-right">Cost</th>
                      <th className="px-4 py-2 text-right">Selling</th>
                      <th className="px-4 py-2 text-right">Qty</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-line">
                    {prepared.rows.slice(0, 50).map((r, i) => (
                      <tr key={i}>
                        <td className="px-4 py-2 font-semibold">{itemLabel(r)}</td>
                        <td className="max-w-[240px] truncate px-4 py-2 text-muted">{r.description}</td>
                        <td className="tabular px-4 py-2 text-right">{money(r.cost_price)}</td>
                        <td className="tabular px-4 py-2 text-right">{money(r.selling_price)}</td>
                        <td className="tabular px-4 py-2 text-right font-semibold">{num(r.qty)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
              {prepared.rows.length > 50 && <div className="border-t border-line px-4 py-2 text-sm text-muted">Showing the first 50 of {num(prepared.rows.length)}.</div>}
            </div>
          </div>

          <div className="flex items-center justify-end gap-4">
            {progress && (
              <div className="flex flex-1 items-center gap-3">
                <div className="h-2.5 flex-1 overflow-hidden rounded-full bg-surface-2">
                  <div className="h-full bg-accent transition-all" style={{ width: `${(progress.done / progress.total) * 100}%` }} />
                </div>
                <span className="tabular text-sm text-muted">{progress.done}/{progress.total}</span>
              </div>
            )}
            <button className="btn btn-primary" disabled={!ready || !!progress} onClick={runImport}>
              {progress ? <Spinner /> : <><Icon name="upload" size={20} /> Import {num(prepared.rows.length)} items</>}
            </button>
          </div>
        </>
      )}
    </div>
  );
}
