'use client';

import Link from 'next/link';
import { useEffect, useRef, useState } from 'react';
import { createItem, findItem } from '@/lib/api';
import { itemLabel, money, num, parseMoney, round2 } from '@/lib/format';
import type { Item } from '@/lib/types';
import { PageHeader } from '@/components/AppShell';
import { NumberField } from '@/components/Common';
import { Icon } from '@/components/Icon';
import { Spinner, useToast } from '@/components/Feedback';

const EMPTY = { code: '', color: '', size: '', description: '', cost: '', selling: '' };

export default function AddItemPage() {
  const toast = useToast();
  const [f, setF] = useState(EMPTY);
  const [touched, setTouched] = useState(false);
  const [saving, setSaving] = useState(false);
  const [existing, setExisting] = useState<Item | null>(null);
  const [recent, setRecent] = useState<{ id: string; label: string }[]>([]);
  const codeRef = useRef<HTMLInputElement>(null);
  const colorRef = useRef<HTMLInputElement>(null);
  const checkId = useRef(0);

  // Warn as soon as code + color (+ size) match an existing item.
  useEffect(() => {
    setExisting(null);
    if (!f.code.trim() || !f.color.trim()) return;
    const my = ++checkId.current;
    const t = setTimeout(() => {
      findItem(f.code, f.color, f.size)
        .then((it) => my === checkId.current && setExisting(it))
        .catch(() => {});
    }, 300);
    return () => clearTimeout(t);
  }, [f.code, f.color, f.size]);

  const cost = f.cost.trim() === '' ? 0 : parseMoney(f.cost);
  const selling = f.selling.trim() === '' ? 0 : parseMoney(f.selling);
  const errors = {
    code: !f.code.trim() ? 'Code is required' : '',
    color: !f.color.trim() ? 'Color is required' : '',
    cost: !(cost >= 0) ? 'Enter a price like 12.50' : '',
    selling: !(selling >= 0) ? 'Enter a price like 29.99' : '',
  };
  const valid = !Object.values(errors).some(Boolean);

  const set = (k: keyof typeof EMPTY) => (e: React.ChangeEvent<HTMLInputElement>) => setF((x) => ({ ...x, [k]: e.target.value }));

  async function save(another: boolean) {
    setTouched(true);
    if (!valid || existing) return;
    setSaving(true);
    try {
      // New items always start at 0 pieces. Pieces are added with Stock in.
      const id = await createItem({
        code: f.code.trim(), color: f.color.trim(), size: f.size.trim(), description: f.description.trim(),
        cost_price: round2(cost), selling_price: round2(selling), qty: 0,
      });
      const label = itemLabel({ code: f.code.trim(), color: f.color.trim(), size: f.size.trim() });
      toast.success(`Added ${label} (0 in stock)`);
      setRecent((r) => [{ id, label }, ...r].slice(0, 12));
      setTouched(false);
      if (another) {
        // Keep code, description and prices: next color of the same code.
        setF((x) => ({ ...EMPTY, code: x.code, description: x.description, cost: x.cost, selling: x.selling }));
        setTimeout(() => colorRef.current?.focus(), 0);
      } else {
        setF(EMPTY);
        setTimeout(() => codeRef.current?.focus(), 0);
      }
    } catch (e) {
      toast.error((e as Error).message);
    } finally {
      setSaving(false);
    }
  }

  const err = (k: keyof typeof errors) => (touched && errors[k] ? errors[k] : '');
  const stockInAll = `/stock-in/?items=${recent.map((r) => r.id).join(',')}`;

  return (
    <>
      <PageHeader title="Add item" subtitle="New code, color or size in the main stock" />
      <div className="grid gap-5 lg:grid-cols-[1fr_300px]">
        <form
          className="card p-5 sm:p-6"
          onSubmit={(e) => { e.preventDefault(); save(true); }}
          noValidate
        >
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
            <Field label="Code" error={err('code')} htmlFor="a-code">
              <input id="a-code" ref={codeRef} className="field" value={f.code} onChange={set('code')} autoFocus autoCapitalize="none" autoCorrect="off" enterKeyHint="next" aria-invalid={!!err('code') || undefined} />
            </Field>
            <Field label="Color" error={err('color')} htmlFor="a-color">
              <input id="a-color" ref={colorRef} className="field" value={f.color} onChange={set('color')} autoCorrect="off" enterKeyHint="next" aria-invalid={!!err('color') || undefined} />
            </Field>
            <Field label="Size" optional htmlFor="a-size">
              <input id="a-size" className="field" value={f.size} onChange={set('size')} autoCorrect="off" autoCapitalize="characters" enterKeyHint="next" />
            </Field>
            <div className="sm:col-span-3">
              <Field label="Description" optional htmlFor="a-desc">
                <input id="a-desc" className="field" value={f.description} onChange={set('description')} enterKeyHint="next" />
              </Field>
            </div>
            <Field label="Cost price ($)" error={err('cost')} htmlFor="a-cost">
              <NumberField id="a-cost" decimal placeholder="0.00" value={f.cost} onChange={set('cost')} aria-invalid={!!err('cost') || undefined} />
            </Field>
            <Field label="Selling price ($)" error={err('selling')} htmlFor="a-sell">
              <NumberField id="a-sell" decimal placeholder="0.00" value={f.selling} onChange={set('selling')} enterKeyHint="done" aria-invalid={!!err('selling') || undefined} />
            </Field>
            <div className="flex items-end">
              <p className="flex w-full items-center gap-2 rounded-xl bg-surface-2 px-3 py-2 text-sm text-muted">
                <Icon name="in" size={18} className="shrink-0" />
                Starts at 0 pieces. Add pieces with Stock in.
              </p>
            </div>
          </div>

          {existing && (
            <div role="alert" className="mt-5 rounded-2xl border border-warn/30 bg-warn-soft p-4">
              <div className="flex items-start gap-3 text-warn">
                <Icon name="alert" size={22} className="mt-0.5 shrink-0" />
                <div className="flex-1">
                  <p className="font-semibold">{itemLabel(existing)} already exists</p>
                  <p className="text-sm">
                    {num(existing.qty_on_hand)} in stock · cost {money(existing.cost_price)} · selling {money(existing.selling_price)}
                  </p>
                  <p className="mt-1 text-sm">To add more pieces of it, use Stock in. The app adds them to the {num(existing.qty_on_hand)} already in stock.</p>
                </div>
              </div>
              <div className="mt-3 flex flex-wrap gap-2">
                <Link href={`/stock-in/?item=${existing.id}`} className="btn btn-primary">
                  <Icon name="in" size={20} /> Stock in this item
                </Link>
                <Link href={`/item/?id=${existing.id}`} className="btn btn-secondary">Open item</Link>
              </div>
            </div>
          )}

          <div className="mt-6 flex flex-wrap justify-end gap-3">
            <button type="button" className="btn btn-secondary" disabled={saving || !!existing} onClick={() => save(false)}>
              Save
            </button>
            <button type="submit" className="btn btn-primary" disabled={saving || !!existing}>
              {saving ? <Spinner /> : <><Icon name="plus" size={20} /> Save &amp; add another</>}
            </button>
          </div>
          <p className="mt-3 text-right text-sm text-muted">“Save &amp; add another” keeps the code, description and prices for the next color.</p>
        </form>

        <aside className="card h-fit p-5">
          <h2 className="mb-3 font-bold">Added just now</h2>
          {recent.length === 0 ? (
            <p className="text-sm text-muted">Items you add will show here.</p>
          ) : (
            <>
              <ul className="space-y-1">
                {recent.map((r) => (
                  <li key={r.id}>
                    <Link href={`/item/?id=${r.id}`} className="flex min-h-[44px] items-center justify-between gap-2 rounded-xl px-2 hover:bg-surface-2">
                      <span className="truncate font-medium">{r.label}</span>
                      <span className="tabular text-sm text-muted">0</span>
                    </Link>
                  </li>
                ))}
              </ul>
              <Link href={stockInAll} className="btn btn-secondary mt-3 w-full">
                <Icon name="in" size={20} /> Stock in {recent.length === 1 ? 'this item' : `these ${recent.length}`}
              </Link>
            </>
          )}
        </aside>
      </div>
    </>
  );
}

function Field({ label, optional, error, htmlFor, children }: { label: string; optional?: boolean; error?: string; htmlFor: string; children: React.ReactNode }) {
  return (
    <div>
      <label className="label" htmlFor={htmlFor}>
        {label} {optional && <span className="font-normal text-muted">(optional)</span>}
      </label>
      {children}
      {error && <p className="mt-1 text-sm font-medium text-danger">{error}</p>}
    </div>
  );
}
