'use client';

import { useCallback, useEffect, useState } from 'react';
import {
  addShop, allItems, allMovementLines, allRows, integrityIssues, lastBackups, listShops, recordBackup, updateShop,
} from '@/lib/api';
import { daysSince, formatDateTime, num } from '@/lib/format';
import { saveFile, stamp, toCSV } from '@/lib/files';
import { MOVEMENT_LABELS, type Shop } from '@/lib/types';
import { supabase } from '@/lib/supabase';
import { useSession } from '@/components/AuthGate';
import { PageHeader } from '@/components/AppShell';
import { Toggle } from '@/components/Common';
import { CsvImport } from '@/components/CsvImport';
import { PinSettingsCard } from '@/components/PinSettingsCard';
import { Icon } from '@/components/Icon';
import { Spinner, useConfirm, useToast } from '@/components/Feedback';

export default function SettingsPage() {
  return (
    <>
      <PageHeader title="Settings" />
      <div className="space-y-5">
        <ShopsCard />
        <PinSettingsCard />
        <BackupCard />
        <section className="card p-5 sm:p-6">
          <h2 className="text-xl font-bold">Import items from CSV</h2>
          <p className="mb-4 mt-1 text-muted">Bring in your current stock from a POS export. You can check everything before it is saved.</p>
          <CsvImport />
        </section>
        <HealthCard />
        <AccountCard />
      </div>
    </>
  );
}

function ShopsCard() {
  const toast = useToast();
  const [shops, setShops] = useState<Shop[] | null>(null);
  const [name, setName] = useState('');
  const [busy, setBusy] = useState(false);
  const [editing, setEditing] = useState<{ id: string; name: string } | null>(null);

  const load = useCallback(() => listShops().then(setShops).catch((e) => toast.error((e as Error).message)), [toast]);
  useEffect(() => { load(); }, [load]);

  async function add(e: React.FormEvent) {
    e.preventDefault();
    if (!name.trim()) return;
    setBusy(true);
    try {
      await addShop(name);
      setName('');
      toast.success('Shop added');
      load();
    } catch (err) {
      toast.error((err as Error).message);
    } finally {
      setBusy(false);
    }
  }

  async function rename() {
    if (!editing || !editing.name.trim()) return;
    try {
      await updateShop(editing.id, { name: editing.name.trim() });
      setEditing(null);
      toast.success('Shop renamed');
      load();
    } catch (err) {
      toast.error((err as Error).message);
    }
  }

  async function setActive(s: Shop, active: boolean) {
    setShops((list) => list?.map((x) => (x.id === s.id ? { ...x, active } : x)) ?? null);
    try {
      await updateShop(s.id, { active });
      toast.success(active ? `${s.name} is active` : `${s.name} deactivated — hidden from new transfers`);
    } catch (err) {
      toast.error((err as Error).message);
      load();
    }
  }

  return (
    <section className="card p-5 sm:p-6">
      <h2 className="text-xl font-bold">Shops</h2>
      <p className="mb-4 mt-1 text-muted">Shops you send stock to and receive it back from. Deactivated shops stay in the history.</p>
      <form onSubmit={add} className="mb-4 flex gap-2">
        <input className="field" placeholder="New shop name" value={name} onChange={(e) => setName(e.target.value)} aria-label="New shop name" enterKeyHint="done" />
        <button className="btn btn-primary shrink-0" disabled={busy || !name.trim()}>
          <Icon name="plus" size={20} /> Add
        </button>
      </form>
      {shops === null ? (
        <Spinner className="text-muted" />
      ) : shops.length === 0 ? (
        <p className="text-muted">No shops yet.</p>
      ) : (
        <ul className="divide-y divide-line rounded-2xl border border-line">
          {shops.map((s) => (
            <li key={s.id} className="flex min-h-[64px] items-center gap-3 px-4 py-2">
              {editing?.id === s.id ? (
                <form className="flex flex-1 gap-2" onSubmit={(e) => { e.preventDefault(); rename(); }}>
                  <input className="field" autoFocus value={editing.name} onChange={(e) => setEditing({ ...editing, name: e.target.value })} aria-label="Shop name" />
                  <button className="btn btn-primary btn-sm !min-h-[52px]">Save</button>
                  <button type="button" className="btn btn-secondary btn-sm !min-h-[52px]" onClick={() => setEditing(null)}>Cancel</button>
                </form>
              ) : (
                <>
                  <Icon name="store" size={22} className={s.active ? 'text-accent' : 'text-muted'} />
                  <span className={`flex-1 truncate text-[1.05rem] font-semibold ${s.active ? '' : 'text-muted line-through'}`}>{s.name}</span>
                  <button className="btn btn-ghost btn-sm !min-h-[48px]" onClick={() => setEditing({ id: s.id, name: s.name })}>
                    <Icon name="edit" size={16} /> Rename
                  </button>
                  <div className="w-36">
                    <Toggle checked={s.active} onChange={(v) => setActive(s, v)} label={s.active ? 'Active' : 'Inactive'} ariaLabel={`${s.name}, ${s.active ? 'active' : 'inactive'}`} />
                  </div>
                </>
              )}
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

function BackupCard() {
  const toast = useToast();
  const [last, setLast] = useState<{ app: string | null; github: string | null } | null>(null);
  const [busy, setBusy] = useState<string | null>(null);

  const load = useCallback(() => lastBackups().then(setLast).catch(() => {}), []);
  useEffect(() => { load(); }, [load]);

  async function done(result: string) {
    if (result === 'cancelled') return;
    try {
      await recordBackup();
    } catch { /* not critical */ }
    toast.success('Backup file ready');
    load();
  }

  async function exportStock() {
    setBusy('stock');
    try {
      const items = await allItems();
      const csv = toCSV(
        ['code', 'color', 'description', 'cost_price', 'selling_price', 'qty_on_hand', 'cost_value', 'selling_value', 'updated_at'],
        items.map((i) => [i.code, i.color, i.description, i.cost_price.toFixed(2), i.selling_price.toFixed(2), i.qty_on_hand,
          (i.qty_on_hand * i.cost_price).toFixed(2), (i.qty_on_hand * i.selling_price).toFixed(2), i.updated_at]),
      );
      await done(await saveFile(csv, `stock_${stamp()}.csv`, 'text/csv'));
    } catch (e) {
      toast.error((e as Error).message);
    } finally {
      setBusy(null);
    }
  }

  async function exportMovements() {
    setBusy('movements');
    try {
      const lines = await allMovementLines();
      lines.sort((a, b) => (a.movements?.number ?? 0) - (b.movements?.number ?? 0));
      const csv = toCSV(
        ['movement_no', 'date', 'type', 'shop', 'note', 'voided', 'code', 'color', 'quantity', 'counted_qty', 'qty_before', 'qty_after', 'cost_price', 'selling_price'],
        lines.map((l) => [l.movements?.number, l.movements?.date, l.movements ? MOVEMENT_LABELS[l.movements.type] : '', l.movements?.shops?.name ?? '',
          l.movements?.note ?? '', l.movements?.voided_at ? 'yes' : '', l.items?.code, l.items?.color, l.quantity, l.counted_qty ?? '',
          l.qty_before, l.qty_after, Number(l.cost_price).toFixed(2), Number(l.selling_price).toFixed(2)]),
      );
      await done(await saveFile(csv, `movements_${stamp()}.csv`, 'text/csv'));
    } catch (e) {
      toast.error((e as Error).message);
    } finally {
      setBusy(null);
    }
  }

  async function exportFull() {
    setBusy('full');
    try {
      const [shops, items, movements, movement_lines] = await Promise.all([
        allRows('shops'), allRows('items'), allRows('movements'), allRows('movement_lines'),
      ]);
      const json = JSON.stringify({ exported_at: new Date().toISOString(), version: 1, shops, items, movements, movement_lines });
      await done(await saveFile(json, `stock-backup_${stamp()}.json`, 'application/json'));
    } catch (e) {
      toast.error((e as Error).message);
    } finally {
      setBusy(null);
    }
  }

  const latest = last ? [last.app, last.github].filter(Boolean).sort().pop() ?? null : undefined;
  const age = latest === undefined ? undefined : daysSince(latest);

  return (
    <section id="backup" className="card scroll-mt-4 p-5 sm:p-6">
      <h2 className="text-xl font-bold">Backup &amp; export</h2>
      <div className={`mt-3 rounded-2xl px-4 py-3 ${age === undefined ? 'bg-surface-2' : age === null || age > 7 ? 'bg-warn-soft text-warn' : 'bg-ok-soft text-ok'}`}>
        <p className="font-semibold">
          {age === undefined ? 'Checking…' : age === null ? 'No backup yet' : `Last backup: ${age === 0 ? 'today' : `${age} day${age === 1 ? '' : 's'} ago`}`}
          {age !== undefined && (age === null || age > 7) && ' — please export a backup now.'}
        </p>
        {last && (
          <p className="mt-0.5 text-sm opacity-90">
            From this app: {last.app ? formatDateTime(last.app) : 'never'} · Automatic weekly (GitHub): {last.github ? formatDateTime(last.github) : 'not yet'}
          </p>
        )}
      </div>
      <div className="mt-4 grid grid-cols-1 gap-3 lg:grid-cols-3">
        <ExportButton label="Stock list" sub="CSV — opens in Excel / Numbers" busy={busy === 'stock'} disabled={!!busy} onClick={exportStock} />
        <ExportButton label="All movements" sub="CSV — one row per line" busy={busy === 'movements'} disabled={!!busy} onClick={exportMovements} />
        <ExportButton label="Full backup" sub="JSON — can be restored" busy={busy === 'full'} disabled={!!busy} onClick={exportFull} />
      </div>
      <p className="mt-3 text-sm text-muted">On iPad, choose “Save to Files” (or send it to yourself by email) when the share sheet opens.</p>
    </section>
  );
}

function ExportButton({ label, sub, busy, disabled, onClick }: { label: string; sub: string; busy: boolean; disabled: boolean; onClick: () => void }) {
  return (
    <button onClick={onClick} disabled={disabled} className="flex min-h-[72px] items-center gap-3 rounded-2xl border border-line-strong bg-surface px-4 text-left transition-colors hover:bg-surface-2 disabled:opacity-50">
      <span className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl bg-accent-soft text-accent">
        {busy ? <Spinner /> : <Icon name="download" size={22} />}
      </span>
      <span>
        <span className="block font-semibold">{label}</span>
        <span className="block text-sm text-muted">{sub}</span>
      </span>
    </button>
  );
}

function HealthCard() {
  const toast = useToast();
  const [busy, setBusy] = useState(false);
  const [issues, setIssues] = useState<Awaited<ReturnType<typeof integrityIssues>> | null>(null);

  async function check() {
    setBusy(true);
    try {
      const r = await integrityIssues();
      setIssues(r);
      if (!r.length) toast.success('All quantities match their history');
    } catch (e) {
      toast.error((e as Error).message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className="card p-5 sm:p-6">
      <h2 className="text-xl font-bold">Stock check</h2>
      <p className="mb-4 mt-1 text-muted">Confirms every item’s quantity on hand equals the sum of its movements.</p>
      <button className="btn btn-secondary" onClick={check} disabled={busy}>
        {busy ? <Spinner /> : <Icon name="shield" size={20} />} Run check
      </button>
      {issues && issues.length > 0 && (
        <ul className="mt-4 space-y-1 rounded-2xl bg-danger-soft p-4 text-danger">
          {issues.map((i) => (
            <li key={i.item_id}>{i.label}: {num(i.qty_on_hand)} on hand, history says {num(i.qty_from_movements)}</li>
          ))}
        </ul>
      )}
      {issues && issues.length === 0 && <p className="mt-3 font-medium text-ok">All good.</p>}
    </section>
  );
}

function AccountCard() {
  const session = useSession();
  const confirm = useConfirm();
  return (
    <section className="card flex flex-wrap items-center justify-between gap-3 p-5 sm:p-6">
      <div>
        <h2 className="text-xl font-bold">Account</h2>
        <p className="mt-1 text-muted">Signed in as {session?.user.email}</p>
      </div>
      <button
        className="btn btn-secondary"
        onClick={async () => {
          const r = await confirm({ title: 'Sign out?', message: 'You will need your email and password to sign in again.', confirmLabel: 'Sign out' });
          if (r.ok) await supabase.auth.signOut();
        }}
      >
        <Icon name="logout" size={20} /> Sign out
      </button>
    </section>
  );
}

