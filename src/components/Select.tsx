'use client';

import { useCallback, useEffect, useId, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { Icon } from './Icon';

export interface SelectOption {
  value: string;
  label: string;
  hint?: string;
}

interface Props {
  value: string | null;
  onChange: (value: string) => void;
  options: SelectOption[];
  placeholder?: string;
  label?: string;
  /** Show a filter box at the top of the list (on by default for long lists). */
  searchable?: boolean;
  disabled?: boolean;
  className?: string;
  size?: 'md' | 'sm';
  invalid?: boolean;
  id?: string;
}

/**
 * Custom-styled dropdown (no native <select>), touch friendly, works with keyboard
 * and screen readers (listbox pattern). The list is rendered in a portal so it is
 * never clipped by cards or dialogs.
 */
export function Select({
  value, onChange, options, placeholder = 'Choose…', label, searchable, disabled, className = '', size = 'md', invalid, id,
}: Props) {
  const autoId = useId();
  const triggerId = id ?? `sel-${autoId}`;
  const listId = `${triggerId}-list`;
  const triggerRef = useRef<HTMLButtonElement>(null);
  const listRef = useRef<HTMLDivElement>(null);
  const [open, setOpen] = useState(false);
  const [filter, setFilter] = useState('');
  const [active, setActive] = useState(0);
  const [pos, setPos] = useState<{ left: number; width: number; top?: number; bottom?: number; maxH: number }>({ left: 0, width: 0, maxH: 320 });

  const showSearch = searchable ?? options.length > 10;
  const selected = options.find((o) => o.value === value) ?? null;
  const shown = useMemo(() => {
    const f = filter.trim().toLowerCase();
    return f ? options.filter((o) => o.label.toLowerCase().includes(f) || o.hint?.toLowerCase().includes(f)) : options;
  }, [filter, options]);

  const place = useCallback(() => {
    const r = triggerRef.current?.getBoundingClientRect();
    if (!r) return;
    const vh = window.innerHeight;
    const below = vh - r.bottom - 12;
    const above = r.top - 12;
    const width = Math.max(r.width, 220);
    const left = Math.min(r.left, window.innerWidth - width - 8);
    if (below >= 240 || below >= above) setPos({ left, width, top: r.bottom + 6, maxH: Math.min(360, below) });
    else setPos({ left, width, bottom: vh - r.top + 6, maxH: Math.min(360, above) });
  }, []);

  const openList = () => {
    if (disabled) return;
    setFilter('');
    const i = options.findIndex((o) => o.value === value);
    setActive(i >= 0 ? i : 0);
    place();
    setOpen(true);
  };
  const close = (refocus = true) => {
    setOpen(false);
    if (refocus) triggerRef.current?.focus();
  };
  const choose = (o: SelectOption) => {
    onChange(o.value);
    close();
  };

  useLayoutEffect(() => {
    if (!open) return;
    const onDown = (e: PointerEvent) => {
      const t = e.target as Node;
      if (!listRef.current?.contains(t) && !triggerRef.current?.contains(t)) close(false);
    };
    const onScroll = (e: Event) => {
      if (listRef.current?.contains(e.target as Node)) return;
      place();
    };
    document.addEventListener('pointerdown', onDown);
    window.addEventListener('scroll', onScroll, true);
    window.addEventListener('resize', place);
    return () => {
      document.removeEventListener('pointerdown', onDown);
      window.removeEventListener('scroll', onScroll, true);
      window.removeEventListener('resize', place);
    };
  }, [open, place]);

  useEffect(() => {
    if (!open) return;
    listRef.current?.querySelector<HTMLElement>(`[data-index="${active}"]`)?.scrollIntoView({ block: 'nearest' });
  }, [active, open]);

  useEffect(() => setActive(0), [filter]);

  const onKey = (e: React.KeyboardEvent) => {
    if (!open) {
      if (['ArrowDown', 'ArrowUp', 'Enter', ' '].includes(e.key)) {
        e.preventDefault();
        openList();
      }
      return;
    }
    if (e.key === 'ArrowDown') { e.preventDefault(); setActive((a) => Math.min(a + 1, shown.length - 1)); }
    else if (e.key === 'ArrowUp') { e.preventDefault(); setActive((a) => Math.max(a - 1, 0)); }
    else if (e.key === 'Enter') { e.preventDefault(); if (shown[active]) choose(shown[active]); }
    else if (e.key === 'Escape' || e.key === 'Tab') { e.preventDefault(); close(); }
  };

  const h = size === 'sm' ? 'min-h-[44px] text-[0.95rem]' : 'min-h-[52px]';

  return (
    <div className={className}>
      {label && <label className="label" htmlFor={triggerId}>{label}</label>}
      <button
        ref={triggerRef}
        id={triggerId}
        type="button"
        role="combobox"
        aria-haspopup="listbox"
        aria-expanded={open}
        aria-controls={listId}
        aria-invalid={invalid || undefined}
        disabled={disabled}
        onClick={() => (open ? close() : openList())}
        onKeyDown={onKey}
        className={`field flex w-full items-center justify-between gap-2 text-left ${h} ${disabled ? 'opacity-50' : ''} ${open ? '!border-accent' : ''}`}
      >
        <span className={`truncate ${selected ? '' : 'text-muted'}`}>{selected ? selected.label : placeholder}</span>
        <Icon name="chevronDown" size={20} className={`shrink-0 text-muted transition-transform ${open ? 'rotate-180' : ''}`} />
      </button>
      {open &&
        createPortal(
          <div
            ref={listRef}
            className="animate-pop fixed z-[100] flex flex-col overflow-hidden rounded-2xl border border-line bg-surface shadow-pop"
            style={{ left: pos.left, width: pos.width, top: pos.top, bottom: pos.bottom, maxHeight: pos.maxH }}
            onKeyDown={onKey}
          >
            {showSearch && (
              <div className="border-b border-line p-2">
                <input
                  className="field !min-h-[48px]"
                  placeholder="Type to filter…"
                  value={filter}
                  onChange={(e) => setFilter(e.target.value)}
                  aria-label="Filter options"
                  autoFocus={!('ontouchstart' in window)}
                />
              </div>
            )}
            <div role="listbox" id={listId} aria-labelledby={triggerId} className="overflow-y-auto overscroll-contain p-1.5">
              {shown.length === 0 && <div className="px-3 py-3 text-muted">No matches</div>}
              {shown.map((o, i) => {
                const isSel = o.value === value;
                return (
                  <div
                    key={o.value}
                    role="option"
                    aria-selected={isSel}
                    data-index={i}
                    onPointerEnter={() => setActive(i)}
                    onClick={() => choose(o)}
                    className={`flex min-h-[48px] cursor-pointer items-center gap-3 rounded-xl px-3 ${
                      i === active ? 'bg-accent-soft' : ''
                    }`}
                  >
                    <span className="flex-1 truncate">
                      <span className={isSel ? 'font-semibold text-accent' : ''}>{o.label}</span>
                      {o.hint && <span className="ml-2 text-sm text-muted">{o.hint}</span>}
                    </span>
                    {isSel && <Icon name="check" size={18} className="text-accent" />}
                  </div>
                );
              })}
            </div>
          </div>,
          document.body,
        )}
    </div>
  );
}
