'use client';

import { useCallback, useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import { getPinSettings, verifyPin } from '@/lib/api';
import { PIN_MAX, PIN_MIN, pinRefusal, pinState, stillUnlocked, type PinSettings } from '@/lib/pin';
import { Icon } from './Icon';
import { Spinner } from './Feedback';

/**
 * Asks for the screen PIN (set in Settings) before showing a guarded screen:
 * Transfer out, Receive back and Add item. With no PIN set, the screen opens as before.
 * Lock modes: "every_time" asks on every visit (and when the app comes back from the
 * background); "idle" stays unlocked across these screens until N minutes without use.
 * A screen that locks while open keeps what was typed (it is hidden, not cleared).
 */
export function PinGate({ screen, children }: { screen: string; children: ReactNode }) {
  const [settings, setSettings] = useState<PinSettings | null>(pinState.settings());
  const [loadError, setLoadError] = useState('');
  const [unlocked, setUnlocked] = useState(false);
  const [everUnlocked, setEverUnlocked] = useState(false);
  const decided = useRef(false);

  const load = useCallback(async () => {
    setLoadError('');
    try {
      const s = await getPinSettings();
      pinState.setSettings(s);
      setSettings(s);
    } catch (e) {
      if (!pinState.settings()) setLoadError((e as Error).message);
    }
  }, []);

  // Always re-read the settings (they may have changed in Settings or on another device).
  useEffect(() => { load(); }, [load]);

  // Decide once on entering the screen; later settings refreshes don't re-lock an open screen.
  useEffect(() => {
    if (!settings || decided.current) return;
    decided.current = true;
    if (!settings.has_pin) {
      setUnlocked(true);
      setEverUnlocked(true);
      return;
    }
    if (settings.lock_mode === 'every_time') pinState.lock();
    const open = stillUnlocked(settings, pinState.unlockedAt(), pinState.lastActivity(), Date.now());
    if (open) {
      pinState.touch();
      setUnlocked(true);
      setEverUnlocked(true);
    }
  }, [settings]);

  // A PIN turned off elsewhere opens the screen.
  useEffect(() => {
    if (settings && !settings.has_pin) {
      setUnlocked(true);
      setEverUnlocked(true);
    }
  }, [settings]);

  // While unlocked: count use, lock after idle time, lock when the app goes to the background (every_time).
  useEffect(() => {
    if (!settings?.has_pin || !unlocked) return;
    const lockNow = () => {
      pinState.lock();
      setUnlocked(false);
    };
    const check = () => {
      if (!stillUnlocked(settings, pinState.unlockedAt(), pinState.lastActivity(), Date.now())) lockNow();
    };
    const onUse = () => pinState.touch();
    const onVisibility = () => {
      if (document.visibilityState === 'hidden') {
        if (settings.lock_mode === 'every_time') lockNow();
      } else check();
    };
    const t = setInterval(check, 10_000);
    window.addEventListener('pointerdown', onUse, true);
    window.addEventListener('keydown', onUse, true);
    document.addEventListener('visibilitychange', onVisibility);
    return () => {
      clearInterval(t);
      window.removeEventListener('pointerdown', onUse, true);
      window.removeEventListener('keydown', onUse, true);
      document.removeEventListener('visibilitychange', onVisibility);
    };
  }, [settings, unlocked]);

  // Leaving the screen in "every time" mode locks it for the next visit.
  useEffect(() => () => {
    if (pinState.settings()?.lock_mode === 'every_time') pinState.lock();
  }, []);

  if (!settings) {
    if (loadError) {
      return (
        <div className="card mx-auto mt-10 max-w-md p-8 text-center">
          <Icon name="lock" size={30} className="mx-auto text-muted" />
          <p className="mt-3 font-medium text-danger">{loadError}</p>
          <button className="btn btn-secondary mt-5" onClick={load}><Icon name="refresh" size={18} /> Try again</button>
        </div>
      );
    }
    return <div className="flex justify-center p-10 text-muted"><Spinner size={26} /></div>;
  }

  // The children stay in the same wrapper whether locked or not, so a screen that locks
  // while open keeps what was typed (hidden, not unmounted).
  return (
    <>
      {!unlocked && (
        <PinPad
          screen={screen}
          onUnlock={() => {
            pinState.unlock();
            setUnlocked(true);
            setEverUnlocked(true);
          }}
        />
      )}
      {everUnlocked && (
        <div className={unlocked ? 'contents' : 'hidden'} aria-hidden={!unlocked || undefined}>
          {children}
        </div>
      )}
    </>
  );
}

const KEYS = ['1', '2', '3', '4', '5', '6', '7', '8', '9', 'clear', '0', 'back'] as const;

function PinPad({ screen, onUnlock }: { screen: string; onUnlock: () => void }) {
  const [pin, setPinState] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  // The latest digits, so a fast Enter on a hardware keyboard never submits a stale PIN.
  const pinRef = useRef('');
  const setPin = (next: string | ((p: string) => string)) => {
    pinRef.current = typeof next === 'function' ? next(pinRef.current) : next;
    setPinState(pinRef.current);
  };

  const submit = useCallback(
    async (value: string) => {
      if (busy) return;
      if (value.length < PIN_MIN) {
        setError(`Enter at least ${PIN_MIN} digits.`);
        return;
      }
      setBusy(true);
      setError('');
      try {
        const r = await verifyPin(value);
        if (r.ok) onUnlock();
        else {
          setError(pinRefusal(r));
          setPin('');
        }
      } catch (e) {
        setError((e as Error).message);
      } finally {
        setBusy(false);
      }
    },
    [busy, onUnlock],
  );

  const press = useCallback(
    (k: string) => {
      if (busy) return;
      setError('');
      if (k === 'clear') setPin('');
      else if (k === 'back') setPin((p) => p.slice(0, -1));
      else setPin((p) => (p.length < PIN_MAX ? p + k : p));
    },
    [busy],
  );

  // A hardware keyboard works too: digits, Backspace, Enter, Escape.
  // Layout effect: listening before the pad is drawn, so no key is lost.
  useLayoutEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.metaKey || e.ctrlKey || e.altKey) return;
      if (/^[0-9]$/.test(e.key)) press(e.key);
      else if (e.key === 'Backspace') press('back');
      else if (e.key === 'Escape') press('clear');
      else if (e.key === 'Enter') submit(pinRef.current);
      else return;
      e.preventDefault();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [press, submit]);

  const dots = Math.max(PIN_MIN, pin.length);

  return (
    <div className="mx-auto mt-4 max-w-sm" role="dialog" aria-labelledby="pin-title" aria-describedby="pin-help">
      <div className="card p-6 text-center sm:p-8">
        <div className="mx-auto mb-3 flex h-14 w-14 items-center justify-center rounded-2xl bg-accent-soft text-accent">
          <Icon name="lock" size={28} />
        </div>
        <h1 id="pin-title" className="text-2xl font-bold">{screen}</h1>
        <p id="pin-help" className="mt-1 text-muted">Enter the PIN to open this screen</p>

        <div className="my-6 flex justify-center gap-3" aria-live="polite" aria-label={`${pin.length} digits entered`} data-testid="pin-dots">
          {Array.from({ length: dots }, (_, i) => (
            <span
              key={i}
              className={`h-4 w-4 rounded-full border-2 ${i < pin.length ? 'border-accent bg-accent' : 'border-line-strong'}`}
            />
          ))}
        </div>

        <p role="alert" className="min-h-[1.5rem] text-sm font-semibold text-danger">{error}</p>

        <div className="mt-3 grid grid-cols-3 gap-3">
          {KEYS.map((k) => (
            <button
              key={k}
              type="button"
              className={`flex h-16 items-center justify-center rounded-2xl text-2xl font-semibold active:scale-95 disabled:opacity-50 ${
                k === 'clear' || k === 'back' ? 'text-base text-ink-2 hover:bg-surface-2' : 'border border-line bg-surface-2 hover:bg-accent-soft'
              }`}
              onClick={() => press(k)}
              disabled={busy}
              aria-label={k === 'back' ? 'Delete last digit' : k === 'clear' ? 'Clear' : k}
            >
              {k === 'back' ? <Icon name="delete" size={24} /> : k === 'clear' ? 'Clear' : k}
            </button>
          ))}
        </div>

        <button type="button" className="btn btn-primary mt-5 w-full" onClick={() => submit(pin)} disabled={busy || pin.length < PIN_MIN}>
          {busy ? <Spinner /> : <>Unlock</>}
        </button>
      </div>
      <p className="mt-3 text-center text-sm text-muted">Forgot the PIN? The owner can reset it (README, “Screen PIN”).</p>
    </div>
  );
}
