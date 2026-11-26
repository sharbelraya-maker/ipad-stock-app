'use client';

import { useEffect, useId, useRef, useState } from 'react';
import { searchItems } from '@/lib/api';
import { itemLabel, money, num } from '@/lib/format';
import type { Item } from '@/lib/types';
import { Icon } from './Icon';
import { Spinner } from './Feedback';

interface Props {
  onPick: (item: Item) => void;
  placeholder?: string;
  /** Items already in the list get a "added" mark. */
  addedIds?: Set<string>;
  autoFocus?: boolean;
  label?: string;
}

/**
 * Type a code (or color, size…) and pick the exact item from the matches.
 * Shows quantity on hand next to each match.
 */
export function ItemPicker({ onPick, placeholder = 'Type a code, e.g. 123', addedIds, autoFocus, label }: Props) {
  const id = useId();
  const inputRef = useRef<HTMLInputElement>(null);
  const boxRef = useRef<HTMLDivElement>(null);
  const [q, setQ] = useState('');
  const [results, setResults] = useState<Item[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState(0);
  const reqId = useRef(0);

  useEffect(() => {
    const term = q.trim();
    if (!term) {
      setResults([]);
      setLoading(false);
      return;
    }
    const my = ++reqId.current;
    setLoading(true);
    const t = setTimeout(async () => {
      try {
        const rows = await searchItems({ search: term, sort: 'code' }, 30);
        if (my !== reqId.current) return;
        setResults(rows);
        setError('');
        setActive(0);
      } catch (e) {
        if (my === reqId.current) setError((e as Error).message);
      } finally {
        if (my === reqId.current) setLoading(false);
      }
    }, 180);
    return () => clearTimeout(t);
  }, [q]);

  useEffect(() => {
    const onDown = (e: PointerEvent) => {
      if (!boxRef.current?.contains(e.target as Node)) setOpen(false);
    };
    document.addEventListener('pointerdown', onDown);
    return () => document.removeEventListener('pointerdown', onDown);
  }, []);

  const pick = (it: Item) => {
    onPick(it);
    setQ('');
    setResults([]);
    setOpen(false);
    inputRef.current?.focus();
  };

  const onKey = (e: React.KeyboardEvent) => {
    if (e.key === 'ArrowDown') { e.preventDefault(); setOpen(true); setActive((a) => Math.min(a + 1, results.length - 1)); }
    else if (e.key === 'ArrowUp') { e.preventDefault(); setActive((a) => Math.max(a - 1, 0)); }
    else if (e.key === 'Enter') { e.preventDefault(); if (results[active]) pick(results[active]); }
    else if (e.key === 'Escape') setOpen(false);
  };

  const showList = open && q.trim().length > 0;

  return (
    <div ref={boxRef} className="relative">
      {label && <label className="label" htmlFor={id}>{label}</label>}
      <div className="relative">
        <Icon name="search" size={20} className="pointer-events-none absolute left-4 top-1/2 -translate-y-1/2 text-muted" />
        <input
          ref={inputRef}
          id={id}
          className="field !pl-12 !pr-12"
          type="search"
          role="combobox"
          aria-expanded={showList}
          aria-controls={`${id}-list`}
          aria-autocomplete="list"
          autoComplete="off"
          autoCorrect="off"
          autoCapitalize="none"
          spellCheck={false}
          enterKeyHint="search"
          placeholder={placeholder}
          value={q}
          autoFocus={autoFocus}
          onChange={(e) => { setQ(e.target.value); setOpen(true); }}
          onFocus={() => setOpen(true)}
          onKeyDown={onKey}
        />
        {loading && <Spinner size={18} className="absolute right-4 top-1/2 -translate-y-1/2 text-muted" />}
      </div>
      {showList && (
        <div
          id={`${id}-list`}
          role="listbox"
          className="animate-pop absolute inset-x-0 top-full z-50 mt-2 max-h-[min(420px,55vh)] overflow-y-auto overscroll-contain rounded-2xl border border-line bg-surface p-1.5 shadow-pop"
        >
          {error && <div className="px-3 py-3 text-danger">{error}</div>}
          {!error && !loading && results.length === 0 && (
            <div className="px-3 py-3 text-muted">No item matches “{q.trim()}”. Add it first on the Add item screen.</div>
          )}
          {results.map((it, i) => {
            const added = addedIds?.has(it.id);
            return (
              <div
                key={it.id}
                role="option"
                aria-selected={i === active}
                onPointerEnter={() => setActive(i)}
                onClick={() => pick(it)}
                className={`flex min-h-[56px] cursor-pointer items-center gap-3 rounded-xl px-3 ${i === active ? 'bg-accent-soft' : ''}`}
              >
                <div className="min-w-0 flex-1">
                  <div className="truncate text-[1.05rem] font-semibold">{itemLabel(it)}</div>
                  {it.description && <div className="truncate text-sm text-muted">{it.description}</div>}
                </div>
                {added && <span className="chip bg-accent-soft text-accent">In list</span>}
                <div className="text-right">
                  <div className={`tabular font-bold ${it.qty_on_hand === 0 ? 'text-danger' : ''}`}>{num(it.qty_on_hand)} on hand</div>
                  <div className="tabular text-sm text-muted">{money(it.selling_price)}</div>
                </div>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}
