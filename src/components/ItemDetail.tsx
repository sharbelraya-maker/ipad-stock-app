'use client';

import Link from 'next/link';
import { useCallback, useEffect, useState } from 'react';
import { getItem, itemMovements } from '@/lib/api';
import { changesSummary, formatDate, itemLabel, money, num } from '@/lib/format';
import type { Item, ItemMovementRow } from '@/lib/types';
import { Icon } from './Icon';
import { Spinner, useToast } from './Feedback';
import { TypeBadge } from './Common';

/**
 * Item screen: view only. Changes happen on their own screens:
 * Add item (supplier delivery), Transfer, Receive, Adjust > Count and Adjust > Item details.
 */
export function ItemDetail({ id }: { id: string }) {
  const toast = useToast();
  const [item, setItem] = useState<Item | null>(null);
  const [loadError, setLoadError] = useState('');
  const [history, setHistory] = useState<ItemMovementRow[]>([]);
  const [histMore, setHistMore] = useState(false);
  const [histLoading, setHistLoading] = useState(false);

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
        else setItem(it);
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

  const q = `code=${encodeURIComponent(item.code)}&color=${encodeURIComponent(item.color)}`;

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

      <div className="grid grid-cols-3 gap-2 sm:grid-cols-5">
        <Link href={`/add/?${q}`} className="btn btn-secondary !px-2"><Icon name="in" size={20} />Delivery</Link>
        <Link href={`/transfer/?item=${item.id}`} className="btn btn-secondary !px-2"><Icon name="out" size={20} />Transfer</Link>
        <Link href={`/receive/?item=${item.id}`} className="btn btn-secondary !px-2"><Icon name="back" size={20} />Receive</Link>
        <Link href={`/adjust/?item=${item.id}`} className="btn btn-secondary !px-2"><Icon name="adjust" size={20} />Count</Link>
        <Link href={`/adjust/?tab=details&item=${item.id}`} className="btn btn-secondary !px-2"><Icon name="edit" size={20} />Edit details</Link>
      </div>

      <section className="card p-5">
        <h3 className="mb-4 text-lg font-bold">Details</h3>
        <dl className="grid grid-cols-2 gap-x-6 gap-y-4 sm:grid-cols-3">
          <Detail label="Code" value={item.code} />
          <Detail label="Color" value={item.color} />
          <Detail label="Description" value={item.description || '—'} />
          <Detail label="Cost price" value={money(item.cost_price)} />
          <Detail label="Selling price" value={money(item.selling_price)} />
          <Detail label="Stock value (cost)" value={money(item.qty_on_hand * item.cost_price)} />
        </dl>
        <p className="mt-4 text-sm text-muted">
          To fix the code, color, description or prices use <b>Edit details</b> (Adjust → Item details); every change is kept in History.
          Quantity changes only through Add item, Transfer, Receive and Count.
        </p>
      </section>

      <section className="card overflow-hidden">
        <h3 className="px-5 pb-2 pt-5 text-lg font-bold">History</h3>
        {history.length === 0 && !histLoading && <p className="px-5 pb-5 text-muted">No history yet.</p>}
        <ul className="divide-y divide-line">
          {history.map((h) => {
            const isEdit = h.type === 'ITEM_EDIT';
            return (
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
                    {isEdit && <div className="truncate text-sm font-medium text-ink-2">{changesSummary(h.changes)}</div>}
                    {h.note && <div className="truncate text-sm text-muted">{h.note}</div>}
                  </div>
                  {isEdit ? (
                    <div className="text-right text-sm text-muted">details</div>
                  ) : (
                    <div className="text-right">
                      <div className={`tabular font-bold ${h.voided_at ? 'line-through' : ''}`}>
                        {h.type === 'TRANSFER_OUT' ? '−' : h.quantity > 0 ? '+' : '−'}
                        {num(Math.abs(h.quantity))}
                      </div>
                      <div className="tabular text-xs text-muted">{num(h.qty_before)} → {num(h.qty_after)}</div>
                    </div>
                  )}
                  <Icon name="chevronRight" size={18} className="text-muted" />
                </Link>
              </li>
            );
          })}
        </ul>
        {(histMore || histLoading) && (
          <div className="p-3 text-center">
            <button className="btn btn-ghost" onClick={() => loadHistory(history.length)} disabled={histLoading}>
              {histLoading ? <Spinner /> : 'Show more'}
            </button>
          </div>
        )}
      </section>

      <p className="pb-2 text-sm text-muted">Added {formatDate(item.created_at)} · Last change {formatDate(item.updated_at)}</p>
    </div>
  );
}

function Detail({ label, value }: { label: string; value: string }) {
  return (
    <div className="min-w-0">
      <dt className="text-[0.78rem] font-semibold uppercase tracking-wide text-muted">{label}</dt>
      <dd className="tabular mt-0.5 truncate text-[1.1rem] font-semibold">{value}</dd>
    </div>
  );
}
