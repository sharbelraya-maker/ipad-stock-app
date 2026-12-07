'use client';

import Link from 'next/link';
import { Suspense, useCallback, useEffect, useState } from 'react';
import { useSearchParams } from 'next/navigation';
import { getMovement, voidMovement } from '@/lib/api';
import { describeChanges, formatDate, formatDateTime, itemLabel, money, num } from '@/lib/format';
import type { MovementDetail } from '@/lib/types';
import { MOVEMENT_LABELS } from '@/lib/types';
import { TypeBadge } from '@/components/Common';
import { Icon } from '@/components/Icon';
import { Spinner, useConfirm, useToast } from '@/components/Feedback';
import { DeliveryNote, printNote } from '@/components/DeliveryNote';

function MovementInner() {
  const id = useSearchParams().get('id');
  const toast = useToast();
  const confirm = useConfirm();
  const [m, setM] = useState<MovementDetail | null>(null);
  const [error, setError] = useState('');
  const [voiding, setVoiding] = useState(false);

  const load = useCallback(async () => {
    if (!id) return;
    try {
      const r = await getMovement(id);
      if (!r) setError('Movement not found.');
      else {
        r.movement_lines.sort((a, b) => itemLabel(a.items).localeCompare(itemLabel(b.items), undefined, { numeric: true }));
        setM(r);
      }
    } catch (e) {
      setError((e as Error).message);
    }
  }, [id]);

  useEffect(() => { load(); }, [load]);

  async function doVoid() {
    if (!m) return;
    const effect =
      m.type === 'TRANSFER_OUT' ? `${num(m.total_qty)} pcs go back into the main stock.`
      : m.type === 'ADJUSTMENT' ? 'The quantity differences are reversed.'
      : `${num(m.total_qty)} pcs are taken out of the main stock again.`;
    const r = await confirm({
      title: `Void ${MOVEMENT_LABELS[m.type].toLowerCase()} #${m.number}?`,
      message: <>The stock effect is reversed: {effect} The movement stays in History, marked “Voided”. This cannot be undone.</>,
      confirmLabel: 'Void movement',
      danger: true,
      input: { label: 'Reason (optional)', placeholder: 'e.g. Entered twice' },
    });
    if (!r.ok) return;
    setVoiding(true);
    try {
      await voidMovement(m.id, r.value);
      toast.success(`Movement #${m.number} voided — stock reversed`);
      await load();
    } catch (e) {
      toast.error((e as Error).message);
    } finally {
      setVoiding(false);
    }
  }

  if (!id) return <p className="text-muted">No movement selected.</p>;
  if (error) return <p className="text-danger">{error}</p>;
  if (!m) return <div className="flex justify-center p-10 text-muted"><Spinner size={26} /></div>;

  const isAdj = m.type === 'ADJUSTMENT';

  if (m.type === 'ITEM_EDIT') {
    const line = m.movement_lines[0];
    const rows = describeChanges(m.changes);
    return (
      <>
        <header className="mb-5">
          <h1 className="text-[1.75rem] font-bold leading-tight">Item edited #{m.number}</h1>
          <p className="mt-1 text-muted">{formatDate(m.date)} · details only, stock was not changed</p>
        </header>
        <div className="card mb-4 grid grid-cols-1 gap-4 p-5 sm:grid-cols-2">
          <div>
            <div className="label !mb-0.5">Item</div>
            {line ? (
              <Link href={`/item/?id=${line.item_id}`} className="text-lg font-semibold text-accent">{itemLabel(line.items)}</Link>
            ) : '—'}
          </div>
          <div><div className="label !mb-0.5">Reason</div><div className="font-semibold">{m.note || '—'}</div></div>
        </div>
        <div className="card overflow-hidden">
          <div className="grid grid-cols-[110px_1fr_1fr] gap-3 border-b border-line bg-surface-2 px-5 py-2.5 text-[0.75rem] font-semibold uppercase tracking-wide text-muted">
            <span>Field</span><span>Before</span><span>After</span>
          </div>
          <ul className="divide-y divide-line">
            {rows.map((r) => (
              <li key={r.field} className="grid min-h-[52px] grid-cols-[110px_1fr_1fr] items-center gap-3 px-5 py-2">
                <span className="text-muted">{r.field}</span>
                <span className="tabular min-w-0 break-words text-ink-2 line-through decoration-1">{r.from}</span>
                <span className="tabular min-w-0 break-words font-semibold">{r.to}</span>
              </li>
            ))}
          </ul>
        </div>
        <p className="mt-4 text-sm text-muted">Saved {formatDateTime(m.created_at)}. To undo it, make another change in Adjust → Item details.</p>
      </>
    );
  }

  return (
    <>
      <header className="mb-5 flex flex-wrap items-start justify-between gap-3">
        <div>
          <div className="flex flex-wrap items-center gap-2">
            <h1 className="text-[1.75rem] font-bold leading-tight">{MOVEMENT_LABELS[m.type]} #{m.number}</h1>
            {m.voided_at && <span className="chip bg-danger-soft text-danger">Voided</span>}
          </div>
          <p className="mt-1 text-muted">{formatDate(m.date)}{m.shops?.name ? ` · ${m.shops.name}` : ''}</p>
        </div>
        {!m.voided_at && (
          <div className="flex flex-wrap gap-2">
            {m.type === 'TRANSFER_OUT' && (
              <button className="btn btn-secondary" onClick={() => printNote(m)}>
                <Icon name="printer" size={20} /> Print A4
              </button>
            )}
            <button className="btn btn-secondary text-danger" onClick={doVoid} disabled={voiding}>
              {voiding ? <Spinner /> : <><Icon name="trash" size={18} /> Void movement</>}
            </button>
          </div>
        )}
      </header>
      {m.type === 'TRANSFER_OUT' && !m.voided_at && <DeliveryNote m={m} />}

      {m.voided_at && (
        <div className="mb-4 rounded-2xl border border-danger/25 bg-danger-soft px-4 py-3 text-danger">
          Voided on {formatDateTime(m.voided_at)}{m.void_reason ? ` — ${m.void_reason}` : ''}. Its stock effect was reversed.
        </div>
      )}

      <div className="card mb-4 grid grid-cols-2 gap-4 p-5 sm:grid-cols-4">
        <div><div className="label !mb-0.5">Type</div><TypeBadge type={m.type} /></div>
        <div><div className="label !mb-0.5">Shop</div><div className="font-semibold">{m.shops?.name ?? '—'}</div></div>
        <div className="col-span-2"><div className="label !mb-0.5">{isAdj ? 'Reason' : 'Note'}</div><div className="font-semibold">{m.note || '—'}</div></div>
      </div>

      <div className="card mb-4 overflow-hidden">
        <div className="grid grid-cols-[1fr_64px_100px_96px] gap-3 border-b border-line bg-surface-2 px-5 py-2.5 text-[0.75rem] font-semibold uppercase tracking-wide text-muted lg:grid-cols-[1fr_80px_110px_100px_100px_110px]">
          <span>Item</span>
          <span className="text-right">{isAdj ? 'Change' : 'Qty'}</span>
          <span className="text-right">{isAdj ? 'Counted' : 'Stock after'}</span>
          <span className="hidden text-right lg:block">Cost</span>
          <span className="hidden text-right lg:block">Selling</span>
          <span className="text-right">Value</span>
        </div>
        <ul className="divide-y divide-line">
          {m.movement_lines.map((l) => (
            <li key={l.id}>
              <Link href={`/item/?id=${l.item_id}`} className="grid min-h-[56px] grid-cols-[1fr_64px_100px_96px] items-center gap-3 px-5 py-2 hover:bg-surface-2 lg:grid-cols-[1fr_80px_110px_100px_100px_110px]">
                <span className="min-w-0 truncate font-semibold">{itemLabel(l.items)}</span>
                <span className="tabular text-right text-lg font-bold">{isAdj && l.quantity > 0 ? '+' : ''}{num(l.quantity)}</span>
                <span className="tabular text-right text-ink-2">{isAdj ? num(l.counted_qty) : `${num(l.qty_before)} → ${num(l.qty_after)}`}</span>
                <span className="tabular hidden text-right text-ink-2 lg:block">{money(l.cost_price)}</span>
                <span className="tabular hidden text-right text-ink-2 lg:block">{money(l.selling_price)}</span>
                <span className="tabular text-right">{money(l.quantity * l.selling_price)}</span>
              </Link>
            </li>
          ))}
        </ul>
      </div>

      <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
        <Box label="Lines" value={num(m.line_count)} />
        <Box label={isAdj ? 'Net pieces' : 'Pieces'} value={`${isAdj && m.total_qty > 0 ? '+' : ''}${num(m.total_qty)}`} accent />
        <Box label="Cost value" value={money(m.total_cost)} />
        <Box label="Selling value" value={money(m.total_selling)} />
      </div>
      <p className="mt-4 text-sm text-muted">Saved {formatDateTime(m.created_at)}. Prices are as they were at that time.</p>
    </>
  );
}

function Box({ label, value, accent }: { label: string; value: string; accent?: boolean }) {
  return (
    <div className="rounded-2xl border border-line bg-surface px-4 py-3">
      <div className="text-[0.75rem] font-semibold uppercase tracking-wide text-muted">{label}</div>
      <div className={`tabular text-xl font-bold ${accent ? 'text-accent' : ''}`}>{value}</div>
    </div>
  );
}

export default function MovementPage() {
  return (
    <>
      <Link href="/history/" className="btn btn-ghost -ml-3 mb-2">
        <Icon name="chevronLeft" size={22} /> History
      </Link>
      <Suspense>
        <MovementInner />
      </Suspense>
    </>
  );
}
