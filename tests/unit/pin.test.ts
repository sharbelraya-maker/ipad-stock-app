import { afterEach, describe, expect, it } from 'vitest';
import { isValidPin, pinRefusal, pinState, stillUnlocked, type PinSettings } from '@/lib/pin';

const every: PinSettings = { has_pin: true, lock_mode: 'every_time', idle_minutes: 5 };
const idle: PinSettings = { has_pin: true, lock_mode: 'idle', idle_minutes: 5 };
const MIN = 60_000;

describe('isValidPin', () => {
  it.each(['1234', '00000000', '2468'])('accepts %j', (p) => expect(isValidPin(p)).toBe(true));
  it.each(['', '123', '123456789', '12a4', ' 1234', '12.4'])('refuses %j', (p) => expect(isValidPin(p)).toBe(false));
});

describe('pinRefusal', () => {
  it('is empty when the PIN was accepted', () => expect(pinRefusal({ ok: true })).toBe(''));
  it('counts the tries left', () => {
    expect(pinRefusal({ ok: false, attempts_left: 4 })).toBe('Wrong PIN. 4 tries left before it locks for 5 minutes.');
    expect(pinRefusal({ ok: false, attempts_left: 1 })).toMatch(/1 try left/);
  });
  it('says how long it is locked, rounded up to minutes', () => {
    expect(pinRefusal({ ok: false, locked_seconds: 300 })).toBe('Too many wrong PINs. Try again in 5 minutes.');
    expect(pinRefusal({ ok: false, locked_seconds: 20 })).toBe('Too many wrong PINs. Try again in 1 minute.');
  });
});

describe('stillUnlocked', () => {
  it('no PIN: always open', () => expect(stillUnlocked({ ...every, has_pin: false }, null, 0, 0)).toBe(true));
  it('never unlocked: locked', () => {
    expect(stillUnlocked(every, null, 0, 0)).toBe(false);
    expect(stillUnlocked(idle, null, 0, 0)).toBe(false);
  });
  it('every time: open while the screen stays open, whatever the time', () => expect(stillUnlocked(every, 0, 0, 999 * MIN)).toBe(true));
  it('idle: open until N minutes without use, counted from the last use', () => {
    expect(stillUnlocked(idle, 0, 0, 5 * MIN - 1)).toBe(true);
    expect(stillUnlocked(idle, 0, 0, 5 * MIN)).toBe(false);
    expect(stillUnlocked(idle, 0, 4 * MIN, 8 * MIN)).toBe(true); // used at minute 4
    expect(stillUnlocked(idle, 0, 4 * MIN, 9 * MIN)).toBe(false);
  });
});

describe('pinState', () => {
  afterEach(() => pinState.lock());
  it('unlock, touch and lock', () => {
    pinState.unlock(1000);
    expect(pinState.unlockedAt()).toBe(1000);
    pinState.touch(5000);
    expect(pinState.lastActivity()).toBe(5000);
    pinState.lock();
    expect(pinState.unlockedAt()).toBeNull();
  });
  it('use while locked does not count as activity', () => {
    pinState.unlock(1000);
    pinState.lock();
    pinState.touch(9000);
    expect(pinState.lastActivity()).toBe(1000);
  });
});
