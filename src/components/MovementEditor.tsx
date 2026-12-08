'use client';

import Link from 'next/link';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useSearchParams } from 'next/navigation';
import { createMovement, getItem, getItemsByIds, getMovement, listShops } from '@/lib/api';
import { formatDate, itemLabel, money, num, todayISO } from '@/lib/format';
import { loadLocal, newId, removeLocal, saveLocal } from '@/lib/files';
import type { EditorType, Item, MovementDetail, Shop } from '@/lib/types';
import { PageHeader } from './AppShell';
import { Select } from './Select';
import { ItemPicker } from './ItemPicker';
import { Empty, QtyStepper } from './Common';
import { Icon } from './Icon';
import { Spinner, useConfirm, useToast } from './Feedback';
import { DeliveryNote, printNote } from './DeliveryNote';

interface Line {
  item: Item;
  qty: string; // pieces moved, or the counted quantity for an adjustment
}

interface Draft {
  clientRef: string;
  shopId: string | null;
  date: string;
  note: string;
  lines: Line[];
}

const COPY: Record<EditorType, { title: string; subtitle: string; confirm: string; done: string; qtyLabel: string }> = {
  TRANSFER_OUT: { title: 'Transfer out', subtitle: 'Send items from the main stock to a shop. Stock goes down.', confirm: 'Confirm transfer', done: 'Transfer saved', qtyLabel: 'Qty to send' },
  RECEIVE_BACK: { title: 'Receive back', subtitle: 'Items coming back from a shop. Stock goes up.', confirm: 'Confirm receive', done: 'Receive saved', qtyLabel: 'Qty received' },
  STOCK_IN: { title: 'Stock in', subtitle: 'New delivery into the main stock. Stock goes up.', confirm: 'Confirm stock in', done: 'Stock in saved', qtyLabel: 'Qty in' },
  ADJUSTMENT: { title: 'Adjust', subtitle: 'Set what you counted with − / + or type it; the difference is applied.', confirm: 'Apply adjustment', done: 'Adjustment saved', qtyLabel: 'Counted' },
};

const blankDraft = (): Draft => ({ clientRef: newId(), shopId: null, date: todayISO(), note: '', lines: [] });

export function MovementEditor({ type, tabs }: { type: EditorType; tabs?: React.ReactNode }) {
  const toast = useToast();
  const confirm = useConfirm();
  const params = useSearchParams();
  const copy = COPY[type];
  const needsShop = type === 'TRANSFER_OUT' || type === 'RECEIVE_BACK';
  const isAdj = type === 'ADJUSTMENT';
  const draftKey = `draft-${type}`;

  const [draft, setDraft] = useState<Draft>(blankDraft);
  const [loaded, setLoaded] = useState(false);
  const [shops, setShops] = useState<Shop[] | null>(null);
  const [step, setStep] = useState<'edit' | 'review' | 'done'>('edit');
  const [refreshing, setRefreshing] = useState(false);
  const [saving, setSaving] = useState(false);
  const [touched, setTouched] = useState(false);
  const [saved, setSaved] = useState<{ id: string; lines: number; pieces: number; shop: string | null } | null>(null);
  const [flashId, setFlashId] = useState<string | null>(null);
  const [note, setNote] = useState<MovementDetail | null>(null); // saved transfer, for the A4 note
  const [noteBusy, setNoteBusy] = useState(false);
  const handledParam = useRef(false);

  // Restore an unfinished entry (survives reloads, closing the app, losing connection).
  useEffect(() => {
    const d = loadLocal<Draft>(draftKey);
    if (d && Array.isArray(d.lines)) setDraft({ ...blankDraft(), ...d });
    setLoaded(true);
  }, [draftKey]);

  useEffect(() => {
    if (!loaded) return;
    if (draft.lines.length || draft.note || draft.shopId) saveLocal(draftKey, draft);
    else removeLocal(draftKey);
  }, [draft, loaded, draftKey]);

  useEffect(() => {
    if (needsShop) listShops().then(setShops).catch((e) => toast.error((e as Error).message));
  }, [needsShop, toast]);

  const addItem = useCallback(
    (it: Item) => {
      setDraft((d) => {
        const i = d.lines.findIndex((l) => l.item.id === it.id);
        if (i >= 0) {
          if (isAdj) return d;
          const lines = [...d.lines];
          lines[i] = { ...lines[i], qty: String((parseInt(lines[i].qty || '0', 10) || 0) + 1) };
          return { ...d, lines };
        }
        // A count starts at the stock on hand, so − / + fix small differences in one tap.
        return { ...d, lines: [{ item: it, qty: isAdj ? String(it.qty_on_hand) : '1' }, ...d.lines] };
      });
      setFlashId(it.id);
      setTimeout(() => setFlashId((f) => (f === it.id ? null : f)), 900);
    },
    [isAdj],
  );

  // Opened from an item ("Transfer" button on the item screen) or from Add item
  // (?items=a,b,c): add those items to the list.
  useEffect(() => {
    if (!loaded || handledParam.current) return;
    handledParam.current = true;
    const id = params.get('item');
    if (id) getItem(id).then((it) => it && addItem(it)).catch(() => {});
    const ids = (params.get('items') ?? '').split(',').filter(Boolean).slice(0, 200);
    if (ids.length) {
      getItemsByIds(ids)
        .then((items) => {
          const byId = new Map(items.map((i) => [i.id, i]));
          // Same order as the "Added just now" list (newest on top).
          [...ids].reverse().forEach((x) => { const it = byId.get(x); if (it) addItem(it); });
        })
        .catch(() => {});
    }
  }, [loaded, params, addItem]);

  const setLine = (id: string, qty: string) =>
    setDraft((d) => ({ ...d, lines: d.lines.map((l) => (l.item.id === id ? { ...l, qty } : l)) }));
  const removeLine = (id: string) => setDraft((d) => ({ ...d, lines: d.lines.filter((l) => l.item.id !== id) }));

  // Per-line numbers
  const rows = useMemo(
    () =>
      draft.lines.map((l) => {
        const entered = l.qty.trim() === '' ? NaN : parseInt(l.qty, 10);
        const onHand = l.item.qty_on_hand;
        let change = 0;
        let problem = '';
        if (isAdj) {
          if (Number.isNaN(entered)) problem = 'Enter the counted quantity';
          else change = entered - onHand;
        } else {
          if (Number.isNaN(entered) || entered <= 0) problem = 'Enter a quantity';
          else {
            change = type === 'TRANSFER_OUT' ? -entered : entered;
            if (type === 'TRANSFER_OUT' && entered > onHand) problem = `Only ${num(onHand)} on hand`;
          }
        }
        const moved = isAdj ? change : Number.isNaN(entered) ? 0 : entered;
        return { ...l, entered, onHand, change, after: onHand + change, problem, moved };
      }),
    [draft.lines, isAdj, type],
  );

  const totals = useMemo(() => {
    const active = rows.filter((r) => !r.problem && (!isAdj || r.change !== 0));
    return {
      lines: active.length,
      pieces: active.reduce((s, r) => s + r.moved, 0),
      cost: active.reduce((s, r) => s + r.moved * r.item.cost_price, 0),
      selling: active.reduce((s, r) => s + r.moved * r.item.selling_price, 0),
    };
  }, [rows, isAdj]);

  const problems = rows.filter((r) => r.problem);
  const headerProblem =
    needsShop && !draft.shopId ? 'Pick a shop' : isAdj && !draft.note.trim() ? 'Enter a reason' : !draft.date ? 'Pick a date' : '';
  const canReview = rows.length > 0 && problems.length === 0 && !headerProblem && totals.lines > 0;

  async function goReview() {
    setTouched(true);
    if (!canReview) {
      toast.error(headerProblem || problems[0]?.problem || (rows.length === 0 ? 'Add at least one item' : 'No differences to apply'));
      return;
    }
    // Refresh quantities on hand so the review shows today's real numbers.
    setRefreshing(true);
    try {
      const fresh = await getItemsByIds(draft.lines.map((l) => l.item.id));
      const byId = new Map(fresh.map((i) => [i.id, i]));
      const missing = draft.lines.filter((l) => !byId.has(l.item.id));
      setDraft((d) => ({
        ...d,
        lines: d.lines.filter((l) => byId.has(l.item.id)).map((l) => ({ ...l, item: byId.get(l.item.id)! })),
      }));
      // Errors raised by earlier Review taps on the edit screen no longer apply (F-17).
      toast.dismissErrors();
      if (missing.length) toast.error(`${missing.length} item(s) no longer exist and were removed from the list.`);
      setStep('review');
      window.scrollTo({ top: 0 });
    } catch (e) {
      toast.error((e as Error).message);
    } finally {
      setRefreshing(false);
    }
  }

  async function submit() {
    if (!canReview) return;
    setSaving(true);
    try {
      const lines = rows
        .filter((r) => !isAdj || r.change !== 0)
        .map((r) => (isAdj ? { item_id: r.item.id, counted_qty: r.entered } : { item_id: r.item.id, quantity: r.entered }));
      const id = await createMovement({
        type, shopId: needsShop ? draft.shopId : null, date: draft.date, note: draft.note, lines, clientRef: draft.clientRef,
      });
      setSaved({ id, lines: totals.lines, pieces: totals.pieces, shop: shops?.find((s) => s.id === draft.shopId)?.name ?? null });
      setNote(null);
      if (type === 'TRANSFER_OUT') loadNote(id);
      toast.success(copy.done);
      removeLocal(draftKey);
      setDraft(blankDraft());
      setTouched(false);
      setStep('done');
      window.scrollTo({ top: 0 });
    } catch (e) {
      // The entry stays on screen (and in the saved draft) so nothing is lost.
      toast.error((e as Error).message);
    } finally {
      setSaving(false);
    }
  }

  /** Loads the saved transfer as stored (number, price snapshots) for the A4 note. */
  async function loadNote(id: string) {
    setNoteBusy(true);
    try {
      const m = await getMovement(id);
      setNote(m);
      return m;
    } catch (e) {
      toast.error((e as Error).message);
      return null;
    } finally {
      setNoteBusy(false);
    }
  }

  async function printSaved() {
    if (!saved) return;
    const m = note ?? (await loadNote(saved.id));
    if (m) printNote(m);
  }

  async function clearAll() {
    const r = await confirm({ title: 'Clear this list?', message: 'All lines on this screen will be removed. Nothing is saved.', confirmLabel: 'Clear list', danger: true });
    if (r.ok) {
      setDraft(blankDraft());
      setTouched(false);
    }
  }

  const activeShops = (shops ?? []).filter((s) => s.active || s.id === draft.shopId);
  const shopName = shops?.find((s) => s.id === draft.shopId)?.name;
  const addedIds = useMemo(() => new Set(draft.lines.map((l) => l.item.id)), [draft.lines]);

  if (!loaded) return null;

  // ---------------- Done ----------------
  if (step === 'done' && saved) {
    return (
      <>
        <PageHeader title={copy.title} />
        <div className="card mx-auto max-w-xl p-8 text-center">
          <div className="mx-auto mb-4 flex h-16 w-16 items-center justify-center rounded-full bg-ok-soft text-ok">
            <Icon name="check" size={34} strokeWidth={2.5} />
          </div>
          <h2 className="text-2xl font-bold">{copy.done}</h2>
          <p className="mt-2 text-ink-2">
            {num(saved.lines)} {saved.lines === 1 ? 'line' : 'lines'} · {isAdj ? `${saved.pieces > 0 ? '+' : ''}${num(saved.pieces)} pcs net` : `${num(saved.pieces)} pcs`}
            {saved.shop ? ` · ${saved.shop}` : ''}
          </p>
          <div className="mt-6 flex flex-wrap justify-center gap-3">
            <Link href={`/movement/?id=${saved.id}`} className="btn btn-secondary">View in history</Link>
            {type === 'TRANSFER_OUT' && (
              <button className="btn btn-secondary" onClick={printSaved} disabled={noteBusy}>
                {noteBusy ? <Spinner /> : <><Icon name="printer" size={20} /> Print A4</>}
              </button>
            )}
            <button className="btn btn-primary" onClick={() => { setSaved(null); setNote(null); setStep('edit'); }}>
              <Icon name="plus" size={20} /> New {copy.title.toLowerCase()}
            </button>
          </div>
          {type === 'TRANSFER_OUT' && <p className="mt-4 text-sm text-muted">Print the A4 transfer note to send with the goods (or save it as a PDF).</p>}
        </div>
        {note && <DeliveryNote m={note} />}
      </>
    );
  }

  // ---------------- Review ----------------
  if (step === 'review') {
    return (
      <>
        <PageHeader title={`Review: ${copy.title.toLowerCase()}`} subtitle="Check the lines, then confirm." />
        <div className="card mb-4 grid grid-cols-2 gap-4 p-5 sm:grid-cols-[1.3fr_1.3fr_1.5fr_0.6fr]">
          {needsShop && <Info label="Shop" value={shopName ?? '—'} />}
          <Info label="Date" value={formatDate(draft.date)} />
          <Info label={isAdj ? 'Reason' : 'Note'} value={draft.note || '—'} />
          <Info label="Lines" value={num(totals.lines)} />
        </div>
        <div className="card mb-4 overflow-hidden">
          <div className="grid grid-cols-[1fr_56px_64px_64px] gap-3 border-b border-line bg-surface-2 px-5 py-2.5 text-[0.75rem] font-semibold uppercase tracking-wide text-muted sm:grid-cols-[1fr_64px_72px_72px_100px]">
            <span>Item</span>
            <span className="text-right">{isAdj ? 'Change' : 'Qty'}</span>
            <span className="text-right">Before</span>
            <span className="text-right">After</span>
            <span className="hidden text-right sm:block">Value</span>
          </div>
          <ul className="divide-y divide-line">
            {rows.filter((r) => !isAdj || r.change !== 0).map((r) => (
              <li key={r.item.id} className={`grid min-h-[56px] grid-cols-[1fr_56px_64px_64px] items-center gap-3 px-5 py-2 sm:grid-cols-[1fr_64px_72px_72px_100px] ${r.problem ? 'bg-danger-soft' : ''}`}>
                <span className="min-w-0">
                  <span className="block truncate font-semibold">{itemLabel(r.item)}</span>
                  {r.problem && <span className="block text-sm font-medium text-danger">{r.problem}</span>}
                </span>
                <span className="tabular text-right text-lg font-bold">{isAdj && r.change > 0 ? '+' : ''}{num(isAdj ? r.change : r.entered)}</span>
                <span className="tabular text-right text-muted">{num(r.onHand)}</span>
                <span className="tabular text-right font-semibold">{num(r.after)}</span>
                <span className="tabular hidden text-right text-ink-2 sm:block">{money(r.moved * r.item.selling_price)}</span>
              </li>
            ))}
          </ul>
        </div>
        <Totals totals={totals} isAdj={isAdj} />
        <div className="mt-5 flex flex-wrap justify-end gap-3">
          <button className="btn btn-secondary" onClick={() => setStep('edit')} disabled={saving}>
            <Icon name="chevronLeft" size={20} /> Back to edit
          </button>
          <button className="btn btn-primary min-w-[220px]" onClick={submit} disabled={saving || !canReview}>
            {saving ? <Spinner /> : <><Icon name="check" size={20} /> {copy.confirm}</>}
          </button>
        </div>
        {!canReview && <p className="mt-3 text-right font-medium text-danger">Stock changed since you started — fix the lines marked in red.</p>}
      </>
    );
  }

  // ---------------- Edit ----------------
  return (
    <>
      <PageHeader
        title={copy.title}
        subtitle={copy.subtitle}
        actions={draft.lines.length > 0 ? <button className="btn btn-secondary" onClick={clearAll}><Icon name="trash" size={18} /> Clear</button> : undefined}
      />
      {tabs}

      <div className={`card mb-4 grid grid-cols-1 gap-4 p-5 ${needsShop ? 'sm:grid-cols-[1.2fr_0.8fr_1.5fr]' : 'sm:grid-cols-[0.8fr_2fr]'}`}>
        {needsShop && (
          <div>
            {shops && shops.length === 0 ? (
              <>
                <span className="label">Shop</span>
                <Link href="/settings/" className="btn btn-secondary w-full">Add a shop in Settings</Link>
              </>
            ) : (
              <Select
                label={type === 'RECEIVE_BACK' ? 'From shop' : 'To shop'}
                value={draft.shopId}
                onChange={(v) => setDraft((d) => ({ ...d, shopId: v }))}
                options={activeShops.map((s) => ({ value: s.id, label: s.name, hint: s.active ? undefined : 'inactive' }))}
                placeholder={shops ? 'Choose a shop' : 'Loading…'}
                invalid={touched && !draft.shopId}
              />
            )}
          </div>
        )}
        <div>
          <label className="label" htmlFor="m-date">Date</label>
          <input id="m-date" type="date" className="field" value={draft.date} onChange={(e) => setDraft((d) => ({ ...d, date: e.target.value }))} />
        </div>
        <div>
          <label className="label" htmlFor="m-note">
            {isAdj ? 'Reason' : 'Note'} {!isAdj && <span className="font-normal text-muted">(optional)</span>}
          </label>
          <input
            id="m-note"
            className="field"
            value={draft.note}
            placeholder={isAdj ? 'e.g. Stock count, damaged, found' : type === 'STOCK_IN' ? 'e.g. Supplier, invoice number' : ''}
            onChange={(e) => setDraft((d) => ({ ...d, note: e.target.value }))}
            aria-invalid={(touched && isAdj && !draft.note.trim()) || undefined}
          />
        </div>
      </div>

      <div className="card mb-4 p-5">
        <ItemPicker label="Add item" onPick={addItem} addedIds={addedIds} autoFocus={draft.lines.length === 0} />
      </div>

      <div className="card mb-4 overflow-hidden">
        {rows.length === 0 ? (
          <Empty icon={type === 'TRANSFER_OUT' ? 'out' : type === 'RECEIVE_BACK' ? 'back' : type === 'STOCK_IN' ? 'in' : 'adjust'} title="No items yet">
            Type a code above and tap the right color.
          </Empty>
        ) : (
          <ul className="divide-y divide-line">
            {rows.map((r) => (
              <li
                key={r.item.id}
                className={`flex flex-wrap items-center gap-x-4 gap-y-2 px-4 py-3 transition-colors sm:px-5 ${flashId === r.item.id ? 'bg-accent-soft' : ''} ${touched && r.problem ? 'bg-danger-soft' : ''}`}
              >
                <div className="min-w-[180px] flex-1">
                  <div className="truncate text-[1.05rem] font-semibold">{itemLabel(r.item)}</div>
                  <div className="text-sm text-muted">
                    <span className={r.onHand === 0 ? 'font-semibold text-danger' : ''}>{num(r.onHand)} on hand</span>
                    {' · '}
                    {money(r.item.selling_price)}
                  </div>
                </div>
                <div className="flex items-center gap-3">
                  {isAdj ? (
                    <div className="flex items-center gap-3">
                      <QtyStepper
                        value={r.qty}
                        onChange={(v) => setLine(r.item.id, v)}
                        min={0}
                        emptyAs={r.onHand}
                        placeholder={String(r.onHand)}
                        invalid={touched && !!r.problem}
                        ariaLabel={`Counted quantity for ${itemLabel(r.item)}`}
                      />
                      <div className="tabular w-24 text-right leading-tight">
                        {Number.isNaN(r.entered) ? (
                          <span className="text-sm font-semibold text-muted">Type the count</span>
                        ) : (
                          <>
                            <div className={`font-bold ${r.change > 0 ? 'text-in' : r.change < 0 ? 'text-out' : 'text-muted'}`}>
                              {r.change === 0 ? 'no change' : `${r.change > 0 ? '+' : ''}${num(r.change)}`}
                            </div>
                            <div className="text-sm text-muted">{num(r.onHand)} → {num(r.after)}</div>
                          </>
                        )}
                      </div>
                    </div>
                  ) : (
                    <QtyStepper value={r.qty} onChange={(v) => setLine(r.item.id, v)} min={1} invalid={!!r.problem} ariaLabel={`quantity for ${itemLabel(r.item)}`} />
                  )}
                  <button
                    className="flex h-12 w-12 items-center justify-center rounded-xl text-muted hover:bg-surface-2 hover:text-danger"
                    onClick={() => removeLine(r.item.id)}
                    aria-label={`Remove ${itemLabel(r.item)}`}
                  >
                    <Icon name="x" size={22} />
                  </button>
                </div>
                {r.problem && (touched || r.problem.startsWith('Only')) && (
                  <div className="flex w-full items-center gap-2 text-sm font-semibold text-danger">
                    <Icon name="alert" size={16} /> {r.problem}
                  </div>
                )}
              </li>
            ))}
          </ul>
        )}
      </div>

      {rows.length > 0 && (
        <div className="sticky bottom-[76px] z-20 min-[700px]:bottom-4">
          <div className="card flex flex-wrap items-center justify-between gap-3 p-3 pl-5 shadow-pop">
            <div className="tabular text-[0.95rem] text-ink-2">
              <b className="text-ink">{num(totals.lines)}</b> {totals.lines === 1 ? 'line' : 'lines'} · <b className="text-ink">{isAdj && totals.pieces > 0 ? '+' : ''}{num(totals.pieces)}</b> pcs ·{' '}
              cost {money(totals.cost)} · selling {money(totals.selling)}
            </div>
            <button className="btn btn-primary min-w-[160px]" onClick={goReview} disabled={refreshing}>
              {refreshing ? <Spinner /> : <>Review <Icon name="chevronRight" size={20} /></>}
            </button>
          </div>
        </div>
      )}
    </>
  );
}

function Info({ label, value }: { label: string; value: string }) {
  return (
    <div className="min-w-0">
      <div className="text-[0.75rem] font-semibold uppercase tracking-wide text-muted">{label}</div>
      <div className="line-clamp-2 break-words text-lg font-semibold leading-snug">{value}</div>
    </div>
  );
}

function Totals({ totals, isAdj }: { totals: { lines: number; pieces: number; cost: number; selling: number }; isAdj: boolean }) {
  return (
    <div className="grid grid-cols-3 gap-2">
      <div className="rounded-2xl border border-line bg-surface px-4 py-3">
        <div className="text-[0.75rem] font-semibold uppercase tracking-wide text-muted">{isAdj ? 'Net pieces' : 'Pieces'}</div>
        <div className="tabular text-2xl font-bold text-accent">{isAdj && totals.pieces > 0 ? '+' : ''}{num(totals.pieces)}</div>
      </div>
      <div className="rounded-2xl border border-line bg-surface px-4 py-3">
        <div className="text-[0.75rem] font-semibold uppercase tracking-wide text-muted">Cost value</div>
        <div className="tabular text-2xl font-bold">{money(totals.cost)}</div>
      </div>
      <div className="rounded-2xl border border-line bg-surface px-4 py-3">
        <div className="text-[0.75rem] font-semibold uppercase tracking-wide text-muted">Selling value</div>
        <div className="tabular text-2xl font-bold">{money(totals.selling)}</div>
      </div>
    </div>
  );
}
