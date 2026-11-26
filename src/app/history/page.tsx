'use client';

import Link from 'next/link';
import { Suspense, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useSearchParams } from 'next/navigation';
import { getItem, listMovements, listShops, type MovementQuery } from '@/lib/api';
import { changesSummary, formatDate, itemLabel, money, num } from '@/lib/format';
import type { Item, MovementListRow, MovementType, Shop } from '@/lib/types';
import { MOVEMENT_LABELS } from '@/lib/types';
import { PageHeader } from '@/components/AppShell';
import { Select } from '@/components/Select';
import { ItemPicker } from '@/components/ItemPicker';
import { Empty, Toggle, TypeBadge } from '@/components/Common';
import { Icon } from '@/components/Icon';
import { Spinner } from '@/components/Feedback';

const PAGE = 50;
const TYPE_OPTIONS = [
  { value: '', label: 'All types' },
  ...(Object.keys(MOVEMENT_LABELS) as MovementType[]).map((t) => ({ value: t, label: MOVEMENT_LABELS[t] })),
];

function HistoryInner() {
  const params = useSearchParams();
  const [q, setQ] = useState<MovementQuery>({ includeVoided: true });
  const [item, setItem] = useState<Item | null>(null);
  const [shops, setShops] = useState<Shop[]>([]);
  const [rows, setRows] = useState<MovementListRow[]>([]);
  const [hasMore, setHasMore] = useState(true);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const reqId = useRef(0);
  const sentinel = useRef<HTMLDivElement>(null);

  useEffect(() => {
    listShops().then(setShops).catch(() => {});
    const itemId = params.get('item');
    if (itemId) getItem(itemId).then((it) => { if (it) { setItem(it); setQ((x) => ({ ...x, itemId: it.id })); } }).catch(() => {});
  }, [params]);

  const load = useCallback(
    async (offset: number) => {
      const my = offset === 0 ? ++reqId.current : reqId.current;
      setLoading(true);
      try {
        const r = await listMovements(q, PAGE, offset);
        if (my !== reqId.current) return;
        setRows((prev) => (offset === 0 ? r : [...prev, ...r]));
        setHasMore(r.length === PAGE);
        setError('');
      } catch (e) {
        if (my === reqId.current) setError((e as Error).message);
      } finally {
        if (my === reqId.current) setLoading(false);
      }
    },
    [q],
  );

  useEffect(() => { load(0); }, [load]);

  useEffect(() => {
    const el = sentinel.current;
    if (!el) return;
    const io = new IntersectionObserver((e) => {
      if (e[0].isIntersecting && hasMore && !loading && !error) load(rows.length);
    }, { rootMargin: '500px' });
    io.observe(el);
    return () => io.disconnect();
  }, [hasMore, loading, error, rows.length, load]);

  const shopOptions = useMemo(() => [{ value: '', label: 'All shops' }, ...shops.map((s) => ({ value: s.id, label: s.name, hint: s.active ? undefined : 'inactive' }))], [shops]);
  const anyFilter = Boolean(q.type || q.shopId || q.from || q.to || q.itemId || !q.includeVoided);

  return (
    <>
      <PageHeader title="History" subtitle="Every stock movement, newest first" />

      <div className="card mb-4 space-y-3 p-4 sm:p-5">
        <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
          <Select label="Type" value={q.type ?? ''} onChange={(v) => setQ((x) => ({ ...x, type: (v || null) as MovementType | null }))} options={TYPE_OPTIONS} />
          <Select label="Shop" value={q.shopId ?? ''} onChange={(v) => setQ((x) => ({ ...x, shopId: v || null }))} options={shopOptions} />
          <div>
            <label className="label" htmlFor="h-from">From</label>
            <input id="h-from" type="date" className="field" value={q.from ?? ''} onChange={(e) => setQ((x) => ({ ...x, from: e.target.value || null }))} />
          </div>
          <div>
            <label className="label" htmlFor="h-to">To</label>
            <input id="h-to" type="date" className="field" value={q.to ?? ''} onChange={(e) => setQ((x) => ({ ...x, to: e.target.value || null }))} />
          </div>
        </div>
        <div className="grid grid-cols-1 items-end gap-3 md:grid-cols-[1fr_auto]">
          {item ? (
            <div>
              <span className="label">Item</span>
              <div className="field flex items-center justify-between">
                <span className="truncate font-semibold">{itemLabel(item)}</span>
                <button className="-mr-2 flex h-10 w-10 items-center justify-center rounded-lg text-muted" aria-label="Clear item filter" onClick={() => { setItem(null); setQ((x) => ({ ...x, itemId: null })); }}>
                  <Icon name="x" size={20} />
                </button>
              </div>
            </div>
          ) : (
            <ItemPicker label="Item" placeholder="Filter by item (type a code)" onPick={(it) => { setItem(it); setQ((x) => ({ ...x, itemId: it.id })); }} />
          )}
          <div className="flex items-center gap-4 md:pb-0.5">
            <div className="w-56">
              <Toggle checked={q.includeVoided ?? true} onChange={(v) => setQ((x) => ({ ...x, includeVoided: v }))} label="Show voided" />
            </div>
            {anyFilter && (
              <button className="btn btn-ghost" onClick={() => { setItem(null); setQ({ includeVoided: true }); }}>Reset</button>
            )}
          </div>
        </div>
      </div>

      <div className="card overflow-hidden">
        {error && (
          <div className="flex items-center justify-between gap-3 bg-danger-soft px-5 py-4 text-danger">
            <span className="font-medium">{error}</span>
            <button className="btn btn-sm btn-secondary" onClick={() => load(rows.length)}>Retry</button>
          </div>
        )}
        {!loading && !error && rows.length === 0 && (
          <Empty icon="history" title={anyFilter ? 'No movements match' : 'No movements yet'}>
            {anyFilter ? 'Try other filters.' : 'Supplier deliveries, transfers, receipts, counts and item edits will appear here.'}
          </Empty>
        )}
        <ul className="divide-y divide-line">
          {rows.map((m) => (
            <li key={m.id} className="row-cv">
              <Link href={`/movement/?id=${m.id}`} className={`flex min-h-[68px] items-center gap-4 px-4 py-2.5 hover:bg-surface-2 sm:px-5 ${m.voided_at ? 'opacity-55' : ''}`}>
                <div className="w-[92px] shrink-0">
                  <div className="font-semibold">{formatDate(m.date).replace(/, \d{4}$/, '')}</div>
                  <div className="text-xs text-muted">#{m.number} · {m.date.slice(0, 4)}</div>
                </div>
                <div className="min-w-0 flex-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <TypeBadge type={m.type} />
                    {m.shop_name && <span className="font-semibold">{m.shop_name}</span>}
                    {m.item_label && <span className="font-semibold">{m.item_label}</span>}
                    {m.voided_at && <span className="chip bg-danger-soft text-danger">Voided</span>}
                  </div>
                  {m.type === 'ITEM_EDIT' && <div className="mt-0.5 truncate text-sm font-medium text-ink-2">{changesSummary(m.changes)}</div>}
                  {m.note && <div className="mt-0.5 truncate text-sm text-muted">{m.note}</div>}
                </div>
                {m.type === 'ITEM_EDIT' ? (
                  <div className="text-right text-sm text-muted">details only<br />no stock change</div>
                ) : (
                  <div className="text-right">
                    <div className={`tabular font-bold ${m.voided_at ? 'line-through' : ''}`}>
                      {m.type === 'ADJUSTMENT' && m.total_qty > 0 ? '+' : ''}{num(m.total_qty)} pcs
                    </div>
                    <div className="tabular text-sm text-muted">{num(m.line_count)} {m.line_count === 1 ? 'line' : 'lines'} · {money(m.total_selling)}</div>
                  </div>
                )}
                <Icon name="chevronRight" size={18} className="shrink-0 text-muted" />
              </Link>
            </li>
          ))}
        </ul>
        <div ref={sentinel} />
        {loading && <div className="flex justify-center py-6 text-muted"><Spinner size={24} /></div>}
      </div>
    </>
  );
}

export default function HistoryPage() {
  return (
    <Suspense>
      <HistoryInner />
    </Suspense>
  );
}
