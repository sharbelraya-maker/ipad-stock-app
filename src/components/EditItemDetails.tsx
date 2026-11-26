'use client';

import Link from 'next/link';
import { useEffect, useRef, useState, type ReactNode } from 'react';
import { useSearchParams } from 'next/navigation';
import { editItem, getItem } from '@/lib/api';
import { itemLabel, money, num, parseMoney, round2, todayISO } from '@/lib/format';
import { newId } from '@/lib/files';
import type { Item } from '@/lib/types';
import { PageHeader } from './AppShell';
import { ItemPicker } from './ItemPicker';
import { NumberField } from './Common';
import { Icon } from './Icon';
import { Spinner, useToast } from './Feedback';

const fromItem = (it: Item) => ({
  code: it.code,
  color: it.color,
  description: it.description,
  cost: it.cost_price.toFixed(2),
  selling: it.selling_price.toFixed(2),
});

/** Adjust > Item details: fix code, color, description or prices, with a reason. Logged in History. */
export function EditItemDetails({ tabs }: { tabs: ReactNode }) {
  const toast = useToast();
  const params = useSearchParams();
  const [item, setItem] = useState<Item | null>(null);
  const [f, setF] = useState({ code: '', color: '', description: '', cost: '', selling: '' });
  const [reason, setReason] = useState('');
  const [touched, setTouched] = useState(false);
  const [saving, setSaving] = useState(false);
  const [lastSaved, setLastSaved] = useState<{ id: string; label: string } | null>(null);
  const clientRef = useRef(newId());

  const choose = (it: Item | null) => {
    setItem(it);
    setLastSaved(null);
    setTouched(false);
    setReason('');
    clientRef.current = newId();
    if (it) setF(fromItem(it));
  };

  // Opened from an item ("Edit details" button).
  useEffect(() => {
    const id = params.get('item');
    if (id) getItem(id).then((it) => it && choose(it)).catch(() => {});
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [params]);

  const cost = parseMoney(f.cost);
  const selling = parseMoney(f.selling);
  const errors = {
    code: !f.code.trim() ? 'Code is required' : '',
    color: !f.color.trim() ? 'Color is required' : '',
    cost: !(cost >= 0) ? 'Enter a price like 12.50' : '',
    selling: !(selling >= 0) ? 'Enter a price like 29.99' : '',
    reason: !reason.trim() ? 'Enter a reason for the change' : '',
  };
  const err = (k: keyof typeof errors) => (touched && errors[k] ? errors[k] : '');

  const changes = item
    ? [
        f.code.trim() !== item.code && { field: 'Code', from: item.code, to: f.code.trim() },
        f.color.trim() !== item.color && { field: 'Color', from: item.color, to: f.color.trim() },
        f.description.trim() !== item.description && { field: 'Description', from: item.description || '(empty)', to: f.description.trim() || '(empty)' },
        cost >= 0 && round2(cost) !== item.cost_price && { field: 'Cost', from: money(item.cost_price), to: money(cost) },
        selling >= 0 && round2(selling) !== item.selling_price && { field: 'Selling', from: money(item.selling_price), to: money(selling) },
      ].filter(Boolean) as { field: string; from: string; to: string }[]
    : [];

  async function save() {
    setTouched(true);
    if (!item) return;
    const first = Object.values(errors).find(Boolean);
    if (first) return toast.error(first);
    if (!changes.length) return toast.error('Nothing changed.');
    setSaving(true);
    try {
      const movementId = await editItem({
        itemId: item.id, code: f.code.trim(), color: f.color.trim(), description: f.description.trim(),
        cost_price: round2(cost), selling_price: round2(selling), reason: reason.trim(), date: todayISO(), clientRef: clientRef.current,
      });
      const fresh = await getItem(item.id);
      toast.success(`Saved changes to ${itemLabel(fresh ?? item)}`);
      if (fresh) {
        setItem(fresh);
        setF(fromItem(fresh));
      }
      setReason('');
      setTouched(false);
      setLastSaved({ id: movementId, label: itemLabel(fresh ?? item) });
      clientRef.current = newId();
    } catch (e) {
      toast.error((e as Error).message); // entry stays on screen
    } finally {
      setSaving(false);
    }
  }

  const set = (k: keyof typeof f) => (e: React.ChangeEvent<HTMLInputElement>) => {
    const v = e.target.value;
    setF((x) => ({ ...x, [k]: v }));
  };

  return (
    <>
      <PageHeader title="Adjust" subtitle="Fix an item's code, color, description or prices. Every change is kept in History." />
      {tabs}

      {!item ? (
        <div className="card p-5">
          <ItemPicker label="Choose the item to fix" onPick={choose} autoFocus />
        </div>
      ) : (
        <>
          <div className="card mb-4 flex flex-wrap items-center justify-between gap-3 p-5">
            <div>
              <div className="text-[0.75rem] font-semibold uppercase tracking-wide text-muted">Editing</div>
              <div className="text-xl font-bold">{itemLabel(item)}</div>
              <div className="text-sm text-muted">{num(item.qty_on_hand)} on hand · stock is not changed here (use Count for that)</div>
            </div>
            <button className="btn btn-secondary" onClick={() => choose(null)}>Choose another item</button>
          </div>

          <div className="card p-5 sm:p-6">
            <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
              <Field label="Code" htmlFor="e-code" error={err('code')}>
                <input id="e-code" className="field" value={f.code} onChange={set('code')} autoCapitalize="none" autoCorrect="off" aria-invalid={!!err('code') || undefined} />
              </Field>
              <Field label="Color" htmlFor="e-color" error={err('color')}>
                <input id="e-color" className="field" value={f.color} onChange={set('color')} autoCorrect="off" aria-invalid={!!err('color') || undefined} />
              </Field>
              <Field label="Description" htmlFor="e-desc" optional>
                <input id="e-desc" className="field" value={f.description} onChange={set('description')} />
              </Field>
              <Field label="Cost price ($)" htmlFor="e-cost" error={err('cost')}>
                <NumberField id="e-cost" decimal value={f.cost} onChange={set('cost')} onFocus={(e) => e.target.select()} aria-invalid={!!err('cost') || undefined} />
              </Field>
              <Field label="Selling price ($)" htmlFor="e-sell" error={err('selling')}>
                <NumberField id="e-sell" decimal value={f.selling} onChange={set('selling')} onFocus={(e) => e.target.select()} aria-invalid={!!err('selling') || undefined} />
              </Field>
              <Field label="Reason" htmlFor="e-reason" error={err('reason')}>
                <input id="e-reason" className="field" value={reason} placeholder="e.g. Typo in color, new price list" onChange={(e) => setReason(e.target.value)} aria-invalid={!!err('reason') || undefined} />
              </Field>
            </div>

            <div className="mt-5 rounded-2xl border border-line bg-surface-2 p-4" aria-live="polite">
              {changes.length === 0 ? (
                <p className="text-muted">No changes yet. Edit a field above.</p>
              ) : (
                <>
                  <p className="mb-1 font-semibold">Changes to save</p>
                  <ul className="space-y-0.5">
                    {changes.map((c) => (
                      <li key={c.field} className="tabular">
                        <span className="text-muted">{c.field}:</span> {c.from} <Icon name="chevronRight" size={14} className="inline align-[-2px] text-muted" /> <b>{c.to}</b>
                      </li>
                    ))}
                  </ul>
                </>
              )}
            </div>

            <div className="mt-6 flex flex-wrap items-center justify-end gap-3">
              {lastSaved && (
                <Link href={`/movement/?id=${lastSaved.id}`} className="btn btn-ghost">View the saved change in History</Link>
              )}
              <button className="btn btn-primary min-w-[180px]" onClick={save} disabled={saving || changes.length === 0}>
                {saving ? <Spinner /> : <><Icon name="check" size={20} /> Save changes</>}
              </button>
            </div>
          </div>
        </>
      )}
    </>
  );
}

function Field({ label, optional, error, htmlFor, children }: { label: string; optional?: boolean; error?: string; htmlFor: string; children: ReactNode }) {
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
