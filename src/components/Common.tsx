'use client';

import { forwardRef, useRef, type InputHTMLAttributes, type ReactNode } from 'react';
import type { MovementType } from '@/lib/types';
import { MOVEMENT_LABELS } from '@/lib/types';
import { Icon } from './Icon';

const TYPE_STYLE: Record<MovementType, string> = {
  STOCK_IN: 'text-in bg-[color-mix(in_srgb,var(--in)_12%,transparent)]',
  TRANSFER_OUT: 'text-out bg-[color-mix(in_srgb,var(--out)_12%,transparent)]',
  RECEIVE_BACK: 'text-back bg-[color-mix(in_srgb,var(--back)_12%,transparent)]',
  ADJUSTMENT: 'text-adj bg-[color-mix(in_srgb,var(--adj)_12%,transparent)]',
  ITEM_EDIT: 'text-ink-2 bg-surface-2 border border-line',
};

export function TypeBadge({ type }: { type: MovementType }) {
  return <span className={`chip ${TYPE_STYLE[type]}`}>{MOVEMENT_LABELS[type]}</span>;
}

/** Number field that opens the numeric keypad on iPad. */
export const NumberField = forwardRef<HTMLInputElement, InputHTMLAttributes<HTMLInputElement> & { decimal?: boolean }>(
  function NumberField({ decimal, className = '', ...rest }, ref) {
    return (
      <input
        ref={ref}
        type="text"
        inputMode={decimal ? 'decimal' : 'numeric'}
        pattern={decimal ? '[0-9]*[.,]?[0-9]*' : '[0-9]*'}
        autoComplete="off"
        enterKeyHint="next"
        className={`field tabular ${className}`}
        {...rest}
      />
    );
  },
);

/** Big +/- stepper around a quantity field. */
export function QtyStepper({
  value, onChange, min = 0, invalid, ariaLabel, emptyAs = 0, placeholder,
}: {
  value: string; onChange: (v: string) => void; min?: number; invalid?: boolean; ariaLabel: string;
  /** What − / + count from when the field is empty (e.g. the stock on hand for a count). */
  emptyAs?: number;
  placeholder?: string;
}) {
  const n = value.trim() === '' ? emptyAs : parseInt(value, 10) || 0;
  // Safari/WebKit clears a focus-time select() on the mouseup of the same tap, which leaves the
  // cursor inside the number (typing 13 into "12" gives "1132"). Keep the selection for that tap.
  const justFocused = useRef(false);
  return (
    <div className="flex items-center gap-1.5">
      <button
        type="button"
        className="btn btn-secondary !min-h-[48px] !w-12 !px-0"
        onClick={() => onChange(String(Math.max(min, n - 1)))}
        aria-label={`Decrease ${ariaLabel}`}
      >
        <Icon name="minus" size={20} />
      </button>
      <NumberField
        value={value}
        onChange={(e) => onChange(e.target.value.replace(/[^0-9]/g, ''))}
        onFocus={(e) => { justFocused.current = true; e.target.select(); }}
        onMouseUp={(e) => { if (justFocused.current) e.preventDefault(); justFocused.current = false; }}
        onBlur={() => { justFocused.current = false; }}
        placeholder={placeholder}
        className="!min-h-[48px] !w-20 text-center text-lg font-semibold"
        aria-label={ariaLabel}
        aria-invalid={invalid || undefined}
      />
      <button
        type="button"
        className="btn btn-secondary !min-h-[48px] !w-12 !px-0"
        onClick={() => onChange(String(n + 1))}
        aria-label={`Increase ${ariaLabel}`}
      >
        <Icon name="plus" size={20} />
      </button>
    </div>
  );
}

export function Empty({ icon = 'stock', title, children }: { icon?: Parameters<typeof Icon>[0]['name']; title: string; children?: ReactNode }) {
  return (
    <div className="flex flex-col items-center justify-center px-6 py-16 text-center">
      <div className="mb-4 flex h-14 w-14 items-center justify-center rounded-2xl bg-surface-2 text-muted">
        <Icon name={icon} size={28} />
      </div>
      <p className="text-lg font-semibold">{title}</p>
      {children && <div className="mt-1 max-w-md text-muted">{children}</div>}
    </div>
  );
}

export function Stat({ label, value, tone }: { label: string; value: ReactNode; tone?: 'accent' }) {
  return (
    <div className="min-w-0 flex-1 rounded-2xl border border-line bg-surface px-4 py-3">
      <div className="text-[0.78rem] font-semibold uppercase tracking-wide text-muted">{label}</div>
      <div className={`tabular mt-0.5 truncate text-[1.35rem] font-bold ${tone === 'accent' ? 'text-accent' : ''}`}>{value}</div>
    </div>
  );
}

export function Segmented<T extends string>({
  value, onChange, options, ariaLabel,
}: { value: T; onChange: (v: T) => void; options: { value: T; label: string }[]; ariaLabel: string }) {
  return (
    <div role="radiogroup" aria-label={ariaLabel} className="inline-flex rounded-xl border border-line-strong bg-surface-2 p-1">
      {options.map((o) => (
        <button
          key={o.value}
          type="button"
          role="radio"
          aria-checked={value === o.value}
          onClick={() => onChange(o.value)}
          className={`min-h-[48px] rounded-lg px-4 text-[0.95rem] font-semibold transition-colors ${
            value === o.value ? 'bg-surface text-ink shadow-card' : 'text-muted'
          }`}
        >
          {o.label}
        </button>
      ))}
    </div>
  );
}

/**
 * On/off switch. When given, `ariaLabel` replaces the whole accessible name: neither the visible
 * `label` nor the `hint` is read any more, so put everything a screen reader needs in it
 * (e.g. which row the switch controls).
 */
export function Toggle({
  checked, onChange, label, hint, ariaLabel,
}: { checked: boolean; onChange: (v: boolean) => void; label: string; hint?: string; ariaLabel?: string }) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      aria-label={ariaLabel}
      onClick={() => onChange(!checked)}
      className="flex min-h-[52px] w-full items-center justify-between gap-4 text-left"
    >
      <span>
        <span className="block font-semibold">{label}</span>
        {hint && <span className="block text-sm text-muted">{hint}</span>}
      </span>
      <span className={`relative h-8 w-14 shrink-0 rounded-full transition-colors ${checked ? 'bg-accent' : 'bg-line-strong'}`}>
        <span className={`absolute top-1 h-6 w-6 rounded-full bg-white shadow transition-all ${checked ? 'left-7' : 'left-1'}`} />
      </span>
    </button>
  );
}
