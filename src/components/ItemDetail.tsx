'use client';

import Link from 'next/link';
import { useCallback, useEffect, useState } from 'react';
import { deleteItem, getItem, itemMovements, updateItem } from '@/lib/api';
import { formatDate, itemLabel, money, num, parseMoney, round2 } from '@/lib/format';
import type { Item, ItemMovementRow } from '@/lib/types';
import { Icon } from './Icon';
import { Spinner, useConfirm, useToast } from './Feedback';
import { NumberField, TypeBadge } from './Common';

interface Props {
  id: string;
  onChanged?: (item: Item) => void;
  onDeleted?: (id: string) => void;
}

export function ItemDetail({ id, onChanged, onDeleted }: Props) {
  const toast = useToast();
  const confirm = useConfirm();
  const [item, setItem] = useState<Item | null>(null);
  const [loadError, setLoadError] = useState('');
  const [form, setForm] = useState({ code: '', color: '', size: '', description: '', cost: '', selling: '' });
  const [saving, setSaving] = useState(false);
  const [history, setHistory] = useState<ItemMovementRow[]>([]);
  const [histMore, setHistMore] = useState(false);
  const [histLoading, setHistLoading] = useState(false);

  const fill = (it: Item) =>
    setForm({
      code: it.code, color: it.color, size: it.size, description: it.description,
      cost: it.cost_price.toFixed(2), selling: it.selling_price.toFixed(2),
    });

  const loadHistory = useCallback(async (offset: number) => {
    setHistLoading(true);
    try {
      const rows = await itemMovements(id, 30, offset);
      setHistory((h) => (offset === 0 ? rows : [...h, ...rows]));
      setHistMore(rows.length === 30);
    } catch (e) {
      toast.error((e as Error).message);
    } finally {
      setHistLoading(false);
    }
  }, [id, toast]);

  useEffect(() => {
    let alive = true;
    setItem(null);
    setLoadError('');
    getItem(id)
      .then((it) => {
        if (!alive) return;
        if (!it) setLoadError('This item no longer exists.');
        else { setItem(it); fill(it); }
      })
      .catch((e) => alive && setLoadError((e as Error).message));
    loadHistory(0);
    return () => { alive = false; };
  }, [id, loadHistory]);

  if (loadError) return <p className="p-6 text-danger">{loadError}</p>;
  if (!item)
    return (
      <div className="flex justify-center p-10 text-muted">
        <Spinner size={26} />
      </div>
    );

  const cost = parseMoney(form.cost);
  const selling = parseMoney(form.selling);
  const errors = {
    code: !form.code.trim(),
    color: !form.color.trim(),
    cost: !(cost >= 0),
    selling: !(selling >= 0),
  };
  const dirty =
    form.code.trim() !== item.code || form.color.trim() !== item.color || form.size.trim() !== item.size ||
    form.description.trim() !== item.description || round2(cost) !== item.cost_price || round2(selling) !== item.selling_price;
  const valid = !Object.values(errors).some(Boolean);

  async function save() {
    if (!valid || !item) return;
    setSaving(true);
    try {
      const updated = await updateItem(item.id, {
        code: form.code.trim(), color: form.color.trim(), size: form.size.trim(), description: form.description.trim(),
        cost_price: round2(cost), selling_price: round2(selling),
      });
      setItem(updated);
      fill(updated);
      onChanged?.(updated);
      toast.success(`Saved ${itemLabel(updated)}`);
    } catch (e) {
      toast.error((e as Error).message);
    } finally {
      setSaving(false);
    }
  }

  async function remove() {
    if (!item) return;
    const r = await confirm({
      title: `Delete ${itemLabel(item)}?`,
      message: 'This removes the item for good. Items with stock movements in their history cannot be deleted — set their quantity to 0 with an adjustment instead.',
      confirmLabel: 'Delete item',
      danger: true,
    });
    if (!r.ok) return;
    try {
      await deleteItem(item.id);
      toast.success('Item deleted');
      onDeleted?.(item.id);
    } catch (e) {
      toast.error((e as Error).message);
    }
  }

  const set = (k: keyof typeof form) => (e: React.ChangeEvent<HTMLInputElement | HTMLTextAreaElement>) =>
    setForm((f) => ({ ...f, [k]: e.target.value }));

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div className="min-w-0">
          <h2 className="truncate text-[1.6rem] font-bold leading-tight">{itemLabel(item)}</h2>
          {item.description && <p className="mt-0.5 text-muted">{item.description}</p>}
        </div>
        <div className="rounded-2xl bg-accent-soft px-5 py-2 text-right">
          <div className="text-[0.75rem] font-semibold uppercase tracking-wide text-accent">On hand</div>
          <div className="tabular text-3xl font-bold text-accent">{num(item.qty_on_hand)}</div>
        </div>
      </div>

      <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
        <Link href={`/stock-in/?item=${item.id}`} className="btn btn-secondary"><Icon name="in" size={20} />Stock in</Link>
        <Link href={`/transfer/?item=${item.id}`} className="btn btn-secondary"><Icon name="out" size={20} />Transfer</Link>
        <Link href={`/receive/?item=${item.id}`} className="btn btn-secondary"><Icon name="back" size={20} />Receive</Link>
        <Link href={`/adjust/?item=${item.id}`} className="btn btn-secondary"><Icon name="adjust" size={20} />Adjust</Link>
      </div>

      <section className="card p-5">
        <h3 className="mb-4 text-lg font-bold">Details</h3>
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
          <div>
            <label className="label" htmlFor="d-code">Code</label>
            <input id="d-code" className="field" value={form.code} onChange={set('code')} aria-invalid={errors.code || undefined} autoCapitalize="none" />
          </div>
          <div>
            <label className="label" htmlFor="d-color">Color</label>
            <input id="d-color" className="field" value={form.color} onChange={set('color')} aria-invalid={errors.color || undefined} />
          </div>
          <div>
            <label className="label" htmlFor="d-size">Size <span className="font-normal text-muted">(optional)</span></label>
            <input id="d-size" className="field" value={form.size} onChange={set('size')} />
          </div>
          <div className="sm:col-span-3">
            <label className="label" htmlFor="d-desc">Description <span className="font-normal text-muted">(optional)</span></label>
            <input id="d-desc" className="field" value={form.description} onChange={set('description')} />
          </div>
          <div>
            <label className="label" htmlFor="d-cost">Cost price ($)</label>
            <NumberField id="d-cost" decimal value={form.cost} onChange={set('cost')} aria-invalid={errors.cost || undefined} />
          </div>
          <div>
            <label className="label" htmlFor="d-sell">Selling price ($)</label>
            <NumberField id="d-sell" decimal value={form.selling} onChange={set('selling')} aria-invalid={errors.selling || undefined} />
          </div>
          <div className="flex items-end">
            <button className="btn btn-primary w-full" disabled={!dirty || !valid || saving} onClick={save}>
              {saving ? <Spinner /> : 'Save changes'}
            </button>
          </div>
        </div>
        <p className="mt-3 text-sm text-muted">
          Quantity changes only through Stock in, Transfer, Receive or Adjust, so the history always adds up.
        </p>
      </section>

      <section className="card overflow-hidden">
        <h3 className="px-5 pb-2 pt-5 text-lg font-bold">Movement history</h3>
        {history.length === 0 && !histLoading && <p className="px-5 pb-5 text-muted">No movements yet.</p>}
        <ul className="divide-y divide-line">
          {history.map((h) => (
            <li key={h.movement_id}>
              <Link
                href={`/movement/?id=${h.movement_id}`}
                className={`flex min-h-[60px] items-center gap-3 px-5 py-2 hover:bg-surface-2 ${h.voided_at ? 'opacity-55' : ''}`}
              >
                <div className="w-28 shrink-0 text-sm text-muted">{formatDate(h.date)}</div>
                <div className="min-w-0 flex-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <TypeBadge type={h.type} />
                    {h.shop_name && <span className="font-medium">{h.shop_name}</span>}
                    {h.voided_at && <span className="chip bg-danger-soft text-danger">Voided</span>}
                  </div>
                  {h.note && <div className="truncate text-sm text-muted">{h.note}</div>}
                </div>
                <div className="text-right">
                  <div className={`tabular font-bold ${h.voided_at ? 'line-through' : ''}`}>
                    {h.type === 'TRANSFER_OUT' ? '−' : h.quantity > 0 ? '+' : '−'}
                    {num(Math.abs(h.quantity))}
                  </div>
                  <div className="tabular text-xs text-muted">{num(h.qty_before)} → {num(h.qty_after)}</div>
                </div>
                <Icon name="chevronRight" size={18} className="text-muted" />
              </Link>
            </li>
          ))}
        </ul>
        {(histMore || histLoading) && (
          <div className="p-3 text-center">
            <button className="btn btn-ghost" onClick={() => loadHistory(history.length)} disabled={histLoading}>
              {histLoading ? <Spinner /> : 'Show more'}
            </button>
          </div>
        )}
      </section>

      <div className="flex flex-wrap items-center justify-between gap-3 pb-2 text-sm text-muted">
        <span>Cost {money(item.cost_price)} · Selling {money(item.selling_price)} · Updated {formatDate(item.updated_at)}</span>
        <button className="btn btn-sm text-danger" onClick={remove}>
          <Icon name="trash" size={16} /> Delete item
        </button>
      </div>
    </div>
  );
}
