'use client';

import Link from 'next/link';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { filterOptions, lastBackups, searchItems, stockTotals, type ItemQuery } from '@/lib/api';
import { daysSince, itemLabel, money, num } from '@/lib/format';
import type { FilterOptions, Item, ItemSort, StockTotals } from '@/lib/types';
import { PageHeader } from '@/components/AppShell';
import { Select } from '@/components/Select';
import { Empty, Stat } from '@/components/Common';
import { Icon } from '@/components/Icon';
import { Spinner } from '@/components/Feedback';
import { ItemDetail } from '@/components/ItemDetail';

const PAGE = 60;
const STATE_KEY = 'stock-list-state';

const SORTS: { value: ItemSort; label: string }[] = [
  { value: 'code', label: 'Code (A–Z)' },
  { value: 'qty_desc', label: 'Quantity (most first)' },
  { value: 'qty_asc', label: 'Quantity (least first)' },
  { value: 'updated', label: 'Last updated' },
];

function loadState(): ItemQuery {
  try {
    return JSON.parse(sessionStorage.getItem(STATE_KEY) || '{}');
  } catch {
    return {};
  }
}

export default function StockPage() {
  const [query, setQuery] = useState<ItemQuery>({ search: '', color: null, size: null, sort: 'code' });
  const [searchText, setSearchText] = useState('');
  const [items, setItems] = useState<Item[]>([]);
  const [hasMore, setHasMore] = useState(true);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [totals, setTotals] = useState<StockTotals | null>(null);
  const [opts, setOpts] = useState<FilterOptions>({ colors: [], sizes: [], has_no_size: false });
  const [openId, setOpenId] = useState<string | null>(null);
  const [backupAge, setBackupAge] = useState<number | null | undefined>(undefined);
  const reqId = useRef(0);
  const sentinel = useRef<HTMLDivElement>(null);
  const restored = useRef(false);

  // Restore the last search/filters when coming back to this screen.
  useEffect(() => {
    const s = loadState();
    setQuery((q) => ({ ...q, ...s }));
    setSearchText(s.search ?? '');
    restored.current = true;
  }, []);

  useEffect(() => {
    if (restored.current) sessionStorage.setItem(STATE_KEY, JSON.stringify(query));
  }, [query]);

  // Debounce typing.
  useEffect(() => {
    const t = setTimeout(() => setQuery((q) => (q.search === searchText ? q : { ...q, search: searchText })), 220);
    return () => clearTimeout(t);
  }, [searchText]);

  const loadPage = useCallback(
    async (offset: number) => {
      const my = offset === 0 ? ++reqId.current : reqId.current;
      setLoading(true);
      try {
        const rows = await searchItems(query, PAGE, offset);
        if (my !== reqId.current) return;
        setItems((prev) => (offset === 0 ? rows : [...prev, ...rows]));
        setHasMore(rows.length === PAGE);
        setError('');
      } catch (e) {
        if (my === reqId.current) setError((e as Error).message);
      } finally {
        if (my === reqId.current) setLoading(false);
      }
    },
    [query],
  );

  const refreshTotals = useCallback(() => {
    stockTotals(query).then(setTotals).catch(() => {});
  }, [query]);

  useEffect(() => {
    loadPage(0);
    refreshTotals();
  }, [loadPage, refreshTotals]);

  useEffect(() => {
    filterOptions().then(setOpts).catch(() => {});
    lastBackups()
      .then((b) => {
        const latest = [b.app, b.github].filter(Boolean).sort().pop() ?? null;
        setBackupAge(daysSince(latest));
      })
      .catch(() => {});
  }, []);

  // Infinite scroll
  useEffect(() => {
    const el = sentinel.current;
    if (!el) return;
    const io = new IntersectionObserver(
      (entries) => {
        if (entries[0].isIntersecting && hasMore && !loading && !error) loadPage(items.length);
      },
      { rootMargin: '600px' },
    );
    io.observe(el);
    return () => io.disconnect();
  }, [hasMore, loading, error, items.length, loadPage]);

  const colorOptions = useMemo(() => [{ value: '', label: 'All colors' }, ...opts.colors.map((c) => ({ value: c, label: c }))], [opts]);
  const sizeOptions = useMemo(
    () => [
      { value: '', label: 'All sizes' },
      ...(opts.has_no_size ? [{ value: '__none__', label: 'No size' }] : []),
      ...opts.sizes.map((s) => ({ value: s, label: s })),
    ],
    [opts],
  );

  const filtered = Boolean(query.search?.trim() || query.color || query.size);

  return (
    <>
      <PageHeader
        title="Stock"
        subtitle="Main stock"
        actions={
          <Link href="/add/" className="btn btn-primary">
            <Icon name="plus" size={20} /> Add item
          </Link>
        }
      />

      {backupAge !== undefined && (backupAge === null || backupAge > 7) && (
        <Link
          href="/settings/#backup"
          className="mb-4 flex items-center gap-3 rounded-2xl border border-warn/30 bg-warn-soft px-4 py-3 text-warn"
        >
          <Icon name="shield" size={22} className="shrink-0" />
          <span className="flex-1 font-medium">
            {backupAge === null ? 'No backup made yet.' : `Last backup was ${backupAge} days ago.`} Tap to export a backup.
          </span>
          <Icon name="chevronRight" size={18} />
        </Link>
      )}

      <div className="mb-4 grid grid-cols-2 gap-2 lg:grid-cols-4">
        <Stat label={filtered ? 'Items found' : 'Items'} value={totals ? num(totals.item_count) : '—'} />
        <Stat label="Total pieces" value={totals ? num(totals.total_pieces) : '—'} tone="accent" />
        <Stat label="Cost value" value={totals ? money(totals.total_cost) : '—'} />
        <Stat label="Selling value" value={totals ? money(totals.total_selling) : '—'} />
      </div>

      <div className="mb-4 grid grid-cols-1 gap-2 lg:grid-cols-[1fr_auto_auto_auto]">
        <div className="relative">
          <Icon name="search" size={20} className="pointer-events-none absolute left-4 top-1/2 -translate-y-1/2 text-muted" />
          <input
            type="search"
            className="field no-native-clear !pl-12 !pr-12"
            placeholder="Search code, color, size, description"
            aria-label="Search stock"
            value={searchText}
            onChange={(e) => setSearchText(e.target.value)}
            autoComplete="off"
            autoCorrect="off"
            autoCapitalize="none"
            spellCheck={false}
            enterKeyHint="search"
          />
          {searchText && (
            <button
              className="absolute right-2 top-1/2 flex h-10 w-10 -translate-y-1/2 items-center justify-center rounded-lg text-muted"
              onClick={() => setSearchText('')}
              aria-label="Clear search"
            >
              <Icon name="x" size={20} />
            </button>
          )}
        </div>
        <div className="grid grid-cols-3 gap-2 lg:contents">
          <Select
            className="min-w-0 lg:w-44"
            value={query.color ?? ''}
            onChange={(v) => setQuery((q) => ({ ...q, color: v || null }))}
            options={colorOptions}
            placeholder="All colors"
            searchable
          />
          <Select
            className="min-w-0 lg:w-40"
            value={query.size ?? ''}
            onChange={(v) => setQuery((q) => ({ ...q, size: v || null }))}
            options={sizeOptions}
            placeholder="All sizes"
            searchable
          />
          <Select
            className="min-w-0 lg:w-56"
            value={query.sort ?? 'code'}
            onChange={(v) => setQuery((q) => ({ ...q, sort: v as ItemSort }))}
            options={SORTS}
          />
        </div>
      </div>

      <div className="card overflow-hidden">
        <div className="grid grid-cols-[1fr_64px_88px] gap-3 border-b border-line bg-surface-2 px-4 py-2.5 text-[0.75rem] font-semibold uppercase tracking-wide text-muted sm:grid-cols-[1fr_110px_120px_120px] sm:px-5">
          <span>Item</span>
          <span className="text-right">On hand</span>
          <span className="hidden text-right sm:block">Cost</span>
          <span className="text-right">Selling</span>
        </div>
        {error && (
          <div className="flex items-center justify-between gap-3 bg-danger-soft px-5 py-4 text-danger">
            <span className="font-medium">{error}</span>
            <button className="btn btn-sm btn-secondary" onClick={() => loadPage(items.length ? items.length : 0)}>Retry</button>
          </div>
        )}
        {!loading && !error && items.length === 0 && (
          filtered ? (
            <Empty icon="search" title="Nothing matches">Try fewer words, or clear the filters.</Empty>
          ) : (
            <Empty title="No items yet">
              Add items one by one, or import your current stock from a CSV file in Settings.
            </Empty>
          )
        )}
        <ul>
          {items.map((it) => (
            <li key={it.id} className="row-cv border-b border-line last:border-b-0">
              <button
                onClick={() => setOpenId(it.id)}
                className="grid min-h-[64px] w-full grid-cols-[1fr_64px_88px] items-center gap-3 px-4 py-2 text-left hover:bg-surface-2 active:bg-accent-soft sm:grid-cols-[1fr_110px_120px_120px] sm:px-5"
              >
                <span className="min-w-0">
                  <span className="block truncate text-[1.05rem] font-semibold">{itemLabel(it)}</span>
                  {it.description && <span className="block truncate text-sm text-muted">{it.description}</span>}
                </span>
                <span className={`tabular text-right text-lg font-bold ${it.qty_on_hand === 0 ? 'text-danger' : ''}`}>{num(it.qty_on_hand)}</span>
                <span className="tabular hidden text-right text-ink-2 sm:block">{money(it.cost_price)}</span>
                <span className="tabular text-right">{money(it.selling_price)}</span>
              </button>
            </li>
          ))}
        </ul>
        <div ref={sentinel} />
        {loading && (
          <div className="flex justify-center py-6 text-muted">
            <Spinner size={24} />
          </div>
        )}
      </div>

      {openId && (
        <ItemSheet onClose={() => setOpenId(null)}>
          <ItemDetail
            id={openId}
            onChanged={(u) => {
              setItems((list) => list.map((x) => (x.id === u.id ? u : x)));
              refreshTotals();
            }}
            onDeleted={(delId) => {
              setItems((list) => list.filter((x) => x.id !== delId));
              setOpenId(null);
              refreshTotals();
            }}
          />
        </ItemSheet>
      )}
    </>
  );
}

function ItemSheet({ children, onClose }: { children: React.ReactNode; onClose: () => void }) {
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && onClose();
    window.addEventListener('keydown', onKey);
    const prev = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    return () => {
      window.removeEventListener('keydown', onKey);
      document.body.style.overflow = prev;
    };
  }, [onClose]);

  return (
    <div className="animate-fade fixed inset-0 z-50 flex justify-end bg-black/35" onClick={onClose}>
      <div
        role="dialog"
        aria-modal="true"
        aria-label="Item"
        className="animate-sheet h-full w-full max-w-[760px] overflow-y-auto overscroll-contain bg-bg shadow-pop"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="sticky top-0 z-10 flex items-center justify-between border-b border-line bg-bg/95 px-4 pb-2 pt-[max(8px,env(safe-area-inset-top))] backdrop-blur sm:px-6">
          <button className="btn btn-ghost -ml-3" onClick={onClose}>
            <Icon name="chevronLeft" size={22} /> Stock
          </button>
        </div>
        <div className="px-4 py-5 sm:px-6">{children}</div>
      </div>
    </div>
  );
}
