// The screen PIN lives on the one shared demo user, so a real PIN would lock the other E2E
// tests running in parallel. These tests answer the PIN calls in the browser instead
// (page.route); the database side is covered by tests/sql/pin.mjs.
import type { Page } from '@playwright/test';

export interface PinMock {
  pin: string | null;
  mode: 'every_time' | 'idle';
  minutes: number;
  /** every PIN call the page made: [function, body] */
  calls: [string, Record<string, unknown>][];
}

export async function mockPin(page: Page, o: Partial<Omit<PinMock, 'calls'>> = {}): Promise<PinMock> {
  const m: PinMock = { pin: '2468', mode: 'every_time', minutes: 5, calls: [], ...o };
  let wrong = 0;
  const json = (body: unknown) => ({ status: 200, contentType: 'application/json', body: JSON.stringify(body) });
  await page.route(/\/rest\/v1\/rpc\/(pin_settings|verify_pin|set_pin|set_pin_lock)$/, async (route) => {
    const fn = new URL(route.request().url()).pathname.split('/').pop()!;
    const body = (route.request().postDataJSON() ?? {}) as Record<string, unknown>;
    m.calls.push([fn, body]);
    const check = (p: unknown) => {
      if (m.pin === null || p === m.pin) { wrong = 0; return { ok: true }; }
      wrong++;
      return { ok: false, attempts_left: 5 - wrong };
    };
    if (fn === 'pin_settings') return route.fulfill(json({ has_pin: m.pin !== null, lock_mode: m.mode, idle_minutes: m.minutes }));
    if (fn === 'verify_pin') return route.fulfill(json(check(body.p_pin)));
    const r = check(body.p_current);
    if (r.ok && fn === 'set_pin') m.pin = (body.p_new as string | null) || null;
    if (r.ok && fn === 'set_pin_lock') { m.mode = body.p_mode as PinMock['mode']; m.minutes = body.p_idle_minutes as number; }
    return route.fulfill(json(r));
  });
  return m;
}

/** Types a PIN on the on-screen number pad and taps Unlock. */
export async function enterPin(page: Page, pin: string) {
  for (const d of pin) await page.getByRole('button', { name: d, exact: true }).click();
  await page.getByRole('button', { name: 'Unlock' }).click();
}

export const pinPad = (page: Page) => page.getByRole('dialog').filter({ hasText: 'Enter the PIN to open this screen' });
