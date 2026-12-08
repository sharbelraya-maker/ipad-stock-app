'use client';

import { useCallback, useEffect, useState } from 'react';
import { getPinSettings, setPin, setPinLock } from '@/lib/api';
import { IDLE_CHOICES, PIN_MAX, PIN_MIN, isValidPin, pinRefusal, pinState, type PinLockMode, type PinResult, type PinSettings } from '@/lib/pin';
import { Icon } from './Icon';
import { Spinner, useConfirm, useToast } from './Feedback';

const digits = (v: string) => v.replace(/[^0-9]/g, '').slice(0, PIN_MAX);

/** Settings → Screen PIN: set / change / remove the PIN and choose when it is asked. */
export function PinSettingsCard() {
  const toast = useToast();
  const confirm = useConfirm();
  const [s, setS] = useState<PinSettings | null>(null);
  const [current, setCurrent] = useState('');
  const [next, setNext] = useState('');
  const [again, setAgain] = useState('');
  const [mode, setMode] = useState<PinLockMode>('every_time');
  const [minutes, setMinutes] = useState(5);
  const [busy, setBusy] = useState<'pin' | 'remove' | 'lock' | null>(null);
  const [error, setError] = useState('');

  const load = useCallback(async () => {
    try {
      const r = await getPinSettings();
      pinState.setSettings(r);
      setS(r);
      setMode(r.lock_mode);
      setMinutes(r.idle_minutes);
    } catch (e) {
      toast.error((e as Error).message);
    }
  }, [toast]);
  useEffect(() => { load(); }, [load]);

  const needCurrent = !!s?.has_pin;

  /** Runs a PIN change; returns true when the database accepted it. */
  async function apply(kind: 'pin' | 'remove' | 'lock', call: () => Promise<PinResult>, done: string) {
    setError('');
    if (needCurrent && !current) {
      setError('Enter the current PIN first.');
      return false;
    }
    setBusy(kind);
    try {
      const r = await call();
      if (!r.ok) {
        setError(pinRefusal(r).replace('Wrong PIN', 'Wrong current PIN'));
        return false;
      }
      toast.success(done);
      setCurrent('');
      setNext('');
      setAgain('');
      if (kind !== 'lock') pinState.lock(); // a new or removed PIN: ask again from scratch
      await load();
      return true;
    } catch (e) {
      setError((e as Error).message);
      return false;
    } finally {
      setBusy(null);
    }
  }

  async function savePin(e: React.FormEvent) {
    e.preventDefault();
    if (!isValidPin(next)) return setError(`The new PIN must be ${PIN_MIN} to ${PIN_MAX} digits.`);
    if (next !== again) return setError('The two new PINs are not the same.');
    await apply('pin', () => setPin(current, next), needCurrent ? 'PIN changed' : 'PIN set — Transfer out, Receive back and Add item now ask for it');
  }

  async function removePin() {
    if (!current) return setError('Enter the current PIN first.');
    const r = await confirm({
      title: 'Remove the PIN?',
      message: 'Transfer out, Receive back and Add item will open without a PIN.',
      confirmLabel: 'Remove PIN',
      danger: true,
    });
    if (r.ok) await apply('remove', () => setPin(current, ''), 'PIN removed');
  }

  async function saveLock() {
    await apply('lock', () => setPinLock(current, mode, minutes), mode === 'every_time' ? 'The PIN is asked every time' : `The PIN is asked after ${minutes} min without use`);
  }

  const lockChanged = !!s && (mode !== s.lock_mode || (mode === 'idle' && minutes !== s.idle_minutes));

  return (
    <section id="pin" className="card scroll-mt-4 p-5 sm:p-6">
      <h2 className="text-xl font-bold">Screen PIN</h2>
      <p className="mt-1 text-muted">Asks for a PIN before Transfer out, Receive back and Add item open.</p>

      {!s ? (
        <Spinner className="mt-4 text-muted" />
      ) : (
        <>
          <div className={`mt-3 flex items-center gap-2 rounded-2xl px-4 py-3 font-semibold ${s.has_pin ? 'bg-ok-soft text-ok' : 'bg-surface-2 text-ink-2'}`} data-testid="pin-status">
            <Icon name="lock" size={20} />
            {s.has_pin
              ? `PIN is on — asked ${s.lock_mode === 'every_time' ? 'every time one of these screens is opened' : `after ${s.idle_minutes} min without use`}`
              : 'No PIN — these screens open without one'}
          </div>

          <form onSubmit={savePin} className="mt-4 grid grid-cols-1 gap-4 sm:grid-cols-3" noValidate>
            {needCurrent && (
              <PinField id="pin-current" label="Current PIN" value={current} onChange={setCurrent} hint="Needed for any change below" />
            )}
            <PinField id="pin-new" label={needCurrent ? 'New PIN' : 'PIN'} value={next} onChange={setNext} hint={`${PIN_MIN} to ${PIN_MAX} digits`} />
            <PinField id="pin-again" label={needCurrent ? 'New PIN again' : 'PIN again'} value={again} onChange={setAgain} />
            <div className="flex flex-wrap gap-3 sm:col-span-3">
              <button className="btn btn-primary" disabled={!!busy || !next || !again}>
                {busy === 'pin' ? <Spinner /> : <><Icon name="lock" size={20} /> {needCurrent ? 'Change PIN' : 'Set PIN'}</>}
              </button>
              {needCurrent && (
                <button type="button" className="btn btn-secondary text-danger" onClick={removePin} disabled={!!busy}>
                  {busy === 'remove' ? <Spinner /> : <><Icon name="trash" size={18} /> Remove PIN</>}
                </button>
              )}
            </div>
          </form>

          <div className="mt-6 border-t border-line pt-5">
            <h3 className="font-bold">When to ask for the PIN</h3>
            <div className="mt-3 flex flex-wrap items-center gap-3">
              <div role="radiogroup" aria-label="When to ask for the PIN" className="inline-flex rounded-2xl border border-line-strong bg-surface-2 p-1">
                {([['every_time', 'Every time'], ['idle', 'After time without use']] as const).map(([v, label]) => (
                  <button
                    key={v}
                    type="button"
                    role="radio"
                    aria-checked={mode === v}
                    onClick={() => setMode(v)}
                    className={`min-h-[52px] rounded-xl px-4 font-semibold transition-colors ${mode === v ? 'bg-surface text-ink shadow-card' : 'text-muted'}`}
                  >
                    {label}
                  </button>
                ))}
              </div>
              {mode === 'idle' && (
                <label className="flex items-center gap-2 font-semibold">
                  <select
                    className="field !w-auto"
                    value={minutes}
                    onChange={(e) => setMinutes(Number(e.target.value))}
                    aria-label="Minutes without use"
                  >
                    {Array.from(new Set([...IDLE_CHOICES, s.idle_minutes])).sort((a, b) => a - b).map((m) => (
                      <option key={m} value={m}>{m} min</option>
                    ))}
                  </select>
                </label>
              )}
              <button type="button" className="btn btn-secondary" onClick={saveLock} disabled={!!busy || !lockChanged}>
                {busy === 'lock' ? <Spinner /> : 'Save when to ask'}
              </button>
            </div>
            <p className="mt-2 text-sm text-muted">
              {mode === 'every_time'
                ? 'Asked each time one of these screens is opened, and when the app comes back from the background.'
                : `Stays unlocked while you work; locks again after ${minutes} min without use.`}
            </p>
          </div>

          {error && <p role="alert" className="mt-4 rounded-xl bg-danger-soft px-3 py-2 text-sm font-medium text-danger">{error}</p>}
        </>
      )}
    </section>
  );
}

function PinField({ id, label, value, onChange, hint }: { id: string; label: string; value: string; onChange: (v: string) => void; hint?: string }) {
  return (
    <div>
      <label className="label" htmlFor={id}>{label}</label>
      <input
        id={id}
        className="field tabular tracking-[0.3em]"
        type="password"
        inputMode="numeric"
        pattern="[0-9]*"
        autoComplete="off"
        maxLength={PIN_MAX}
        value={value}
        onChange={(e) => onChange(digits(e.target.value))}
      />
      {hint && <p className="mt-1 text-sm text-muted">{hint}</p>}
    </div>
  );
}
