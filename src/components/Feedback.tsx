'use client';

import { createContext, useCallback, useContext, useEffect, useRef, useState, type ReactNode } from 'react';
import { Icon } from './Icon';

// ---------------- Toasts ----------------
type ToastKind = 'success' | 'error' | 'info';
interface Toast { id: number; kind: ToastKind; message: string }

interface ToastApi {
  success: (m: string) => void;
  error: (m: string) => void;
  info: (m: string) => void;
  /** Removes every error toast on screen (success and info toasts stay). */
  dismissErrors: () => void;
}

const ToastCtx = createContext<ToastApi | null>(null);

// ---------------- Confirm dialog ----------------
interface ConfirmOptions {
  title: string;
  message?: ReactNode;
  confirmLabel?: string;
  cancelLabel?: string;
  danger?: boolean;
  input?: { label: string; placeholder?: string };
}
type ConfirmResult = { ok: boolean; value: string };
const ConfirmCtx = createContext<((o: ConfirmOptions) => Promise<ConfirmResult>) | null>(null);

export function FeedbackProvider({ children }: { children: ReactNode }) {
  const [toasts, setToasts] = useState<Toast[]>([]);
  const nextId = useRef(1);

  const push = useCallback((kind: ToastKind, message: string) => {
    const id = nextId.current++;
    setToasts((t) => [...t.slice(-3), { id, kind, message }]);
    setTimeout(() => setToasts((t) => t.filter((x) => x.id !== id)), kind === 'error' ? 8000 : 3500);
  }, []);

  const api = useRef<ToastApi>({
    success: (m) => push('success', m),
    error: (m) => push('error', m),
    info: (m) => push('info', m),
    dismissErrors: () => setToasts((t) => t.filter((x) => x.kind !== 'error')),
  }).current;

  const [dialog, setDialog] = useState<(ConfirmOptions & { resolve: (r: ConfirmResult) => void }) | null>(null);
  const confirm = useCallback(
    (o: ConfirmOptions) => new Promise<ConfirmResult>((resolve) => setDialog({ ...o, resolve })),
    [],
  );

  return (
    <ToastCtx.Provider value={api}>
      <ConfirmCtx.Provider value={confirm}>
        {children}
        <div
          className="pointer-events-none fixed inset-x-0 bottom-0 z-[80] flex flex-col items-center gap-2 p-4 safe-bottom"
          aria-live="polite"
        >
          {toasts.map((t) => (
            <div
              key={t.id}
              role={t.kind === 'error' ? 'alert' : 'status'}
              className={`animate-toast pointer-events-auto flex max-w-xl items-start gap-3 rounded-2xl px-4 py-3 text-[0.95rem] font-medium shadow-pop ${
                t.kind === 'error' ? 'bg-danger text-white' : t.kind === 'success' ? 'bg-ink text-bg' : 'bg-surface text-ink border border-line'
              }`}
            >
              <Icon name={t.kind === 'error' ? 'alert' : 'check'} size={20} className="mt-0.5 shrink-0" />
              <span className="flex-1">{t.message}</span>
              <button
                className="-mr-1 -mt-0.5 rounded-lg p-1 opacity-80 hover:opacity-100"
                onClick={() => setToasts((all) => all.filter((x) => x.id !== t.id))}
                aria-label="Dismiss"
              >
                <Icon name="x" size={18} />
              </button>
            </div>
          ))}
        </div>
        {dialog && (
          <ConfirmDialog
            {...dialog}
            onClose={(r) => {
              dialog.resolve(r);
              setDialog(null);
            }}
          />
        )}
      </ConfirmCtx.Provider>
    </ToastCtx.Provider>
  );
}

function ConfirmDialog(props: ConfirmOptions & { onClose: (r: ConfirmResult) => void }) {
  const [value, setValue] = useState('');
  const confirmRef = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    if (!props.input) confirmRef.current?.focus();
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && props.onClose({ ok: false, value: '' });
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [props]);

  return (
    <div className="animate-fade fixed inset-0 z-[90] flex items-center justify-center bg-black/40 p-4" onClick={() => props.onClose({ ok: false, value: '' })}>
      <div
        role="alertdialog"
        aria-modal="true"
        aria-labelledby="confirm-title"
        className="card animate-pop w-full max-w-md p-6"
        onClick={(e) => e.stopPropagation()}
      >
        <h2 id="confirm-title" className="text-xl font-bold">{props.title}</h2>
        {props.message && <div className="mt-2 text-ink-2">{props.message}</div>}
        {props.input && (
          <div className="mt-4">
            <label className="label" htmlFor="confirm-input">{props.input.label}</label>
            <input
              id="confirm-input"
              className="field"
              autoFocus
              placeholder={props.input.placeholder}
              value={value}
              onChange={(e) => setValue(e.target.value)}
            />
          </div>
        )}
        <div className="mt-6 flex justify-end gap-3">
          <button className="btn btn-secondary" onClick={() => props.onClose({ ok: false, value: '' })}>
            {props.cancelLabel ?? 'Cancel'}
          </button>
          <button
            ref={confirmRef}
            className={`btn ${props.danger ? 'btn-danger' : 'btn-primary'}`}
            onClick={() => props.onClose({ ok: true, value })}
          >
            {props.confirmLabel ?? 'Confirm'}
          </button>
        </div>
      </div>
    </div>
  );
}

export function useToast(): ToastApi {
  const c = useContext(ToastCtx);
  if (!c) throw new Error('useToast outside FeedbackProvider');
  return c;
}

export function useConfirm() {
  const c = useContext(ConfirmCtx);
  if (!c) throw new Error('useConfirm outside FeedbackProvider');
  return c;
}

export function Spinner({ size = 20, className = '' }: { size?: number; className?: string }) {
  return (
    <svg className={`animate-spin ${className}`} width={size} height={size} viewBox="0 0 24 24" fill="none" aria-hidden="true">
      <circle cx="12" cy="12" r="9" stroke="currentColor" strokeOpacity="0.2" strokeWidth="3" />
      <path d="M21 12a9 9 0 0 0-9-9" stroke="currentColor" strokeWidth="3" strokeLinecap="round" />
    </svg>
  );
}
