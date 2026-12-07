// Screen PIN: pure rules (unit-tested in tests/unit/pin.test.ts) and the in-memory
// unlock state shared by the guarded screens (Transfer out, Receive back, Add item).
// The PIN itself is checked by the database (verify_pin); nothing here stores it.

export type PinLockMode = 'every_time' | 'idle';

export interface PinSettings {
  has_pin: boolean;
  lock_mode: PinLockMode;
  idle_minutes: number;
}

/** What verify_pin / set_pin / set_pin_lock return. */
export interface PinResult {
  ok: boolean;
  attempts_left?: number;
  locked_seconds?: number;
}

export const PIN_MIN = 4;
export const PIN_MAX = 8;
export const IDLE_CHOICES = [1, 2, 5, 10, 15, 30, 60] as const;

export const isValidPin = (pin: string) => new RegExp(`^[0-9]{${PIN_MIN},${PIN_MAX}}$`).test(pin);

/** Plain-words message for a refused PIN. */
export function pinRefusal(r: PinResult): string {
  if (r.ok) return '';
  if (r.locked_seconds && r.locked_seconds > 0) {
    const min = Math.ceil(r.locked_seconds / 60);
    return `Too many wrong PINs. Try again in ${min} minute${min === 1 ? '' : 's'}.`;
  }
  if (typeof r.attempts_left === 'number') {
    return `Wrong PIN. ${r.attempts_left} ${r.attempts_left === 1 ? 'try' : 'tries'} left before it locks for 5 minutes.`;
  }
  return 'Wrong PIN.';
}

/**
 * Is a guarded screen still unlocked?
 *  - every_time: only while the screen stays open (the gate locks on leaving it).
 *  - idle: until `idle_minutes` pass without use, across the guarded screens.
 */
export function stillUnlocked(s: PinSettings, unlockedAt: number | null, lastActivity: number, now: number): boolean {
  if (!s.has_pin) return true;
  if (unlockedAt === null) return false;
  if (s.lock_mode === 'every_time') return true;
  return now - Math.max(unlockedAt, lastActivity) < s.idle_minutes * 60_000;
}

// ---------------- Shared in-memory state (lost on reload: a reload asks again) ----------------
let cached: PinSettings | null = null;
let unlockedAt: number | null = null;
let lastActivity = 0;

export const pinState = {
  settings: () => cached,
  setSettings(s: PinSettings | null) {
    cached = s;
  },
  unlockedAt: () => unlockedAt,
  lastActivity: () => lastActivity,
  unlock(now = Date.now()) {
    unlockedAt = now;
    lastActivity = now;
  },
  touch(now = Date.now()) {
    if (unlockedAt !== null) lastActivity = now;
  },
  lock() {
    unlockedAt = null;
  },
};
