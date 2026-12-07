'use client';

import Link from 'next/link';
import { Suspense, useEffect, useRef, useState } from 'react';
import { useSearchParams } from 'next/navigation';
import { findItem, receiveFromSupplier } from '@/lib/api';
import { itemLabel, money, num, parseMoney, parseQty, round2, todayISO } from '@/lib/format';
import { newId } from '@/lib/files';
import type { Item } from '@/lib/types';
import { PageHeader } from '@/components/AppShell';
import { NumberField } from '@/components/Common';
import { Icon } from '@/components/Icon';
import { Spinner, useToast } from '@/components/Feedback';
import { PinGate } from '@/components/PinGate';

const EMPTY = { code: '', color: '', description: '', cost: '', selling: '', qty: '', note: '' };
type Form = typeof EMPTY;

/**
 * Supplier delivery. A new code + color creates the item; an existing one gets
 * the pieces added to its stock, and the prices entered here replace the old ones.
 */
function AddItemInner() {
  const toast = useToast();
  const params = useSearchParams();
  const [f, setF] = useState<Form>(EMPTY);
  const [date, setDate] = useState(todayISO());
  const [touched, setTouched] = useState(false);
  const [saving, setSaving] = useState(false);
  const [existing, setExisting] = useState<Item | null>(null);
  const [checking, setChecking] = useState(false);
  const [recent, setRecent] = useState<{ id: string; label: string; qty: number; after: number }[]>([]);
  const clientRef = useRef(newId());
  const edited = useRef({ description: false, cost: false, selling: false }); // typed by hand
  const prefilled = useRef(false);
  const codeRef = useRef<HTMLInputElement>(null);
  const colorRef = useRef<HTMLInputElement>(null);
  const qtyRef = useRef<HTMLInputElement>(null);
  const checkId = useRef(0);

  // Opened from an item ("Supplier delivery" button): fill code and color.
  useEffect(() => {
    const code = params.get('code');
    const color = params.get('color');
    if (code || color) {
      setF((x) => ({ ...x, code: code ?? '', color: color ?? '' }));
      setTimeout(() => qtyRef.current?.focus(), 300);
    }
  }, [params]);

  // Look up code + color: existing item → show its stock and fill in its current prices.
  useEffect(() => {
    const code = f.code.trim();
    const color = f.color.trim();
    const my = ++checkId.current;
    if (!code || !color) {
      setExisting(null);
      return;
    }
    setChecking(true);
    const t = setTimeout(() => {
      findItem(code, color)
        .then((it) => {
          if (my !== checkId.current) return;
          setExisting(it);
          setF((x) => {
            const next = { ...x };
            if (it) {
              if (!edited.current.cost) next.cost = it.cost_price.toFixed(2);
              if (!edited.current.selling) next.selling = it.selling_price.toFixed(2);
              if (!edited.current.description) next.description = it.description;
              prefilled.current = true;
            } else if (prefilled.current) {
              if (!edited.current.cost) next.cost = '';
              if (!edited.current.selling) next.selling = '';
              if (!edited.current.description) next.description = '';
              prefilled.current = false;
            }
            return next;
          });
        })
        .catch(() => {})
        .finally(() => my === checkId.current && setChecking(false));
    }, 300);
    return () => clearTimeout(t);
  }, [f.code, f.color]);

  const cost = f.cost.trim() === '' ? 0 : parseMoney(f.cost);
  const selling = f.selling.trim() === '' ? 0 : parseMoney(f.selling);
  const qty = f.qty.trim() === '' ? NaN : parseQty(f.qty);
  const errors = {
    code: !f.code.trim() ? 'Code is required' : '',
    color: !f.color.trim() ? 'Color is required' : '',
    cost: !(cost >= 0) ? 'Enter a price like 12.50' : '',
    selling: !(selling >= 0) ? 'Enter a price like 29.99' : '',
    qty: !(qty >= 1) ? 'Enter how many arrived (1 or more)' : '',
  };
  const valid = !Object.values(errors).some(Boolean);
  const err = (k: keyof typeof errors) => (touched && errors[k] ? errors[k] : '');

  const set = (k: keyof Form) => (e: React.ChangeEvent<HTMLInputElement>) => {
    if (k === 'cost' || k === 'selling' || k === 'description') edited.current[k] = true;
    const v = e.target.value;
    setF((x) => ({ ...x, [k]: v }));
  };

  async function save(another: boolean) {
    setTouched(true);
    if (!valid) {
      toast.error(Object.values(errors).find(Boolean) as string);
      return;
    }
    setSaving(true);
    try {
      const r = await receiveFromSupplier({
        code: f.code.trim(), color: f.color.trim(), description: f.description.trim(),
        cost_price: round2(cost), selling_price: round2(selling), qty, note: f.note.trim(), date, clientRef: clientRef.current,
      });
      // A resend (lost answer, then Save again) returns the FIRST save: show its item, quantity and stock, not the form's.
      // Otherwise use the item's saved name (e.g. "001 - test" even if typed as "TEST") and the form's quantity.
      const saved = r.repeated ? (r.quantity ?? qty) : qty;
      const label = itemLabel(
        r.repeated && r.item_code ? { code: r.item_code, color: r.item_color ?? '' }
          : !r.created && existing ? existing : { code: f.code.trim(), color: f.color.trim() },
      );
      toast.success(
        r.repeated
          ? `Already saved: ${num(saved)} pcs for ${label} (now ${num(r.qty_after)})`
          : r.created ? `New item ${label}: ${num(saved)} pcs in stock` : `Added ${num(saved)} pcs to ${label} (now ${num(r.qty_after)})`,
      );
      setRecent((list) => [{ id: r.item_id, label, qty: saved, after: r.qty_after }, ...list].slice(0, 12));
      clientRef.current = newId();
      setTouched(false);
      setExisting(null);
      prefilled.current = false;
      if (another) {
        // Next color of the same code: keep code, description, prices, note.
        setF((x) => ({ ...EMPTY, code: x.code, description: x.description, cost: x.cost, selling: x.selling, note: x.note }));
        edited.current = { description: true, cost: true, selling: true };
        setTimeout(() => colorRef.current?.focus(), 0);
      } else {
        setF(EMPTY);
        edited.current = { description: false, cost: false, selling: false };
        setTimeout(() => codeRef.current?.focus(), 0);
      }
    } catch (e) {
      // The entry stays on screen; trying again can't save it twice.
      toast.error((e as Error).message);
    } finally {
      setSaving(false);
    }
  }

  const ready = f.code.trim() && f.color.trim() && !checking;
  const costChanged = existing && f.cost.trim() !== '' && round2(cost) !== existing.cost_price;
  const sellChanged = existing && f.selling.trim() !== '' && round2(selling) !== existing.selling_price;

  return (
    <>
      <PageHeader title="Add item" subtitle="Items received from a supplier: new items, or more of an existing one" />
      <div className="grid gap-5 lg:grid-cols-[1fr_300px]">
        <form className="card p-5 sm:p-6" onSubmit={(e) => { e.preventDefault(); save(true); }} noValidate>
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
            <Field label="Code" error={err('code')} htmlFor="a-code">
              <input id="a-code" ref={codeRef} className="field" value={f.code} onChange={set('code')} autoFocus={!params.get('code')} autoCapitalize="none" autoCorrect="off" enterKeyHint="next" aria-invalid={!!err('code') || undefined} />
            </Field>
            <Field label="Color" error={err('color')} htmlFor="a-color">
              <input id="a-color" ref={colorRef} className="field" value={f.color} onChange={set('color')} autoCorrect="off" enterKeyHint="next" aria-invalid={!!err('color') || undefined} />
            </Field>
            <Field label="Description" optional htmlFor="a-desc">
              <input id="a-desc" className="field" value={f.description} onChange={set('description')} enterKeyHint="next" />
            </Field>
            <Field label="Cost price ($)" error={err('cost')} htmlFor="a-cost">
              <NumberField id="a-cost" decimal placeholder="0.00" value={f.cost} onChange={set('cost')} onFocus={(e) => e.target.select()} aria-invalid={!!err('cost') || undefined} />
            </Field>
            <Field label="Selling price ($)" error={err('selling')} htmlFor="a-sell">
              <NumberField id="a-sell" decimal placeholder="0.00" value={f.selling} onChange={set('selling')} onFocus={(e) => e.target.select()} aria-invalid={!!err('selling') || undefined} />
            </Field>
            <Field label="Quantity received" error={err('qty')} htmlFor="a-qty">
              <NumberField id="a-qty" ref={qtyRef} placeholder="0" value={f.qty} onChange={set('qty')} enterKeyHint="done" aria-invalid={!!err('qty') || undefined} />
            </Field>
            <div className="sm:col-span-2">
              <Field label="Supplier / invoice" optional htmlFor="a-note">
                <input id="a-note" className="field" value={f.note} placeholder="e.g. ABC Textiles, invoice 1043" onChange={set('note')} enterKeyHint="done" />
              </Field>
            </div>
            <Field label="Date" htmlFor="a-date">
              <input id="a-date" type="date" className="field" value={date} onChange={(e) => setDate(e.target.value || todayISO())} />
            </Field>
          </div>

          {ready && (
            <div className={`mt-5 rounded-2xl border p-4 ${existing ? 'border-accent/25 bg-accent-soft' : 'border-ok/25 bg-ok-soft'}`} aria-live="polite">
              {existing ? (
                <>
                  <p className="font-semibold text-accent">{itemLabel(existing)} is already in stock</p>
                  <p className="tabular mt-1 text-lg">
                    In stock now <b>{num(existing.qty_on_hand)}</b>
                    {qty >= 1 && <> → after saving <b>{num(existing.qty_on_hand + qty)}</b></>}
                  </p>
                  {(costChanged || sellChanged) && (
                    <p className="mt-1 text-sm font-semibold text-warn">
                      New price{costChanged && sellChanged ? 's' : ''}:{' '}
                      {costChanged && <>cost {money(existing.cost_price)} → {money(cost)}</>}
                      {costChanged && sellChanged && ' · '}
                      {sellChanged && <>selling {money(existing.selling_price)} → {money(selling)}</>}
                      {' '}(replaces the old price)
                    </p>
                  )}
                </>
              ) : (
                <>
                  <p className="font-semibold text-ok">New item: {itemLabel({ code: f.code.trim(), color: f.color.trim() })}</p>
                  <p className="tabular mt-1 text-lg">{qty >= 1 ? <>Starts with <b>{num(qty)}</b> pcs</> : 'Enter how many arrived'}</p>
                </>
              )}
            </div>
          )}

          <div className="mt-6 flex flex-wrap justify-end gap-3">
            <button type="button" className="btn btn-secondary" disabled={saving} onClick={() => save(false)}>
              Save
            </button>
            <button type="submit" className="btn btn-primary" disabled={saving}>
              {saving ? <Spinner /> : <><Icon name="plus" size={20} /> Save &amp; add another</>}
            </button>
          </div>
          <p className="mt-3 text-right text-sm text-muted">“Save &amp; add another” keeps the code, description, prices and supplier for the next color.</p>
        </form>

        <aside className="card h-fit p-5">
          <h2 className="mb-3 font-bold">Saved just now</h2>
          {recent.length === 0 ? (
            <p className="text-sm text-muted">Items you save will show here.</p>
          ) : (
            <ul className="space-y-1">
              {recent.map((r, i) => (
                <li key={`${r.id}-${i}`}>
                  <Link href={`/item/?id=${r.id}`} className="flex min-h-[44px] items-center justify-between gap-2 rounded-xl px-2 hover:bg-surface-2">
                    <span className="truncate font-medium">{r.label}</span>
                    <span className="tabular whitespace-nowrap text-sm text-muted">+{num(r.qty)} · now {num(r.after)}</span>
                  </Link>
                </li>
              ))}
            </ul>
          )}
        </aside>
      </div>
    </>
  );
}

export default function AddItemPage() {
  return (
    <PinGate screen="Add item">
      <Suspense>
        <AddItemInner />
      </Suspense>
    </PinGate>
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
