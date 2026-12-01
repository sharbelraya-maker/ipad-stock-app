import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { AppError, DB_STATUS_EVENT, reportDbStatus, run, toAppError } from '@/lib/errors';

// toAppError dispatches a window event; give node a minimal window and a CustomEvent to observe it.
let events: boolean[] = [];
beforeEach(() => {
  events = [];
  vi.stubGlobal('CustomEvent', class { type: string; detail: unknown; constructor(t: string, i: { detail: unknown }) { this.type = t; this.detail = i.detail; } });
  vi.stubGlobal('window', { dispatchEvent: (e: { detail: { reachable: boolean } }) => events.push(e.detail.reachable) });
});
afterEach(() => vi.unstubAllGlobals());

const RAW = /violates|check constraint|out of range|overflow|invalid input syntax|relation "|duplicate key|SQLSTATE|public\./i;

describe('toAppError', () => {
  it('network failure: friendly message, network = true, reports the database as unreachable', () => {
    const e = toAppError(new TypeError('Failed to fetch'));
    expect(e).toBeInstanceOf(AppError);
    expect(e.network).toBe(true);
    expect(e.message).toMatch(/Can't reach the database/);
    expect(e.message).toMatch(/never saves the same entry twice/);
    expect(e.message).not.toMatch(RAW);
    expect(events).toEqual([false]);
  });
  it.each([['Load failed'], ['NetworkError when attempting to fetch resource.'], ['fetch failed'], ['Request timed out'], ['net::ERR_INTERNET_DISCONNECTED']])(
    'network failure by message: %s',
    (msg) => {
      expect(toAppError(new Error(msg)).network).toBe(true);
    },
  );
  it('network failure by PostgREST code PGRST002', () => {
    expect(toAppError({ code: 'PGRST002', message: 'Could not query the schema cache' }).network).toBe(true);
  });
  it('an AbortError is a network failure', () => {
    const e = new Error('aborted');
    e.name = 'AbortError';
    expect(toAppError(e).network).toBe(true);
  });
  it('an AppError passes through unchanged', () => {
    const a = new AppError('x');
    expect(toAppError(a)).toBe(a);
  });

  it('reports the database as reachable for a database error', () => {
    toAppError({ code: 'P0001', message: 'Not enough stock for 123 - black: 2 on hand, 5 requested.' });
    expect(events).toEqual([true]);
  });

  it("R3: P0001 (not enough stock): the app's own readable message is shown", () => {
    const e = toAppError({ code: 'P0001', message: 'Not enough stock for 123 - black: 2 on hand, 5 requested.' });
    expect(e.message).toBe('Not enough stock for 123 - black: 2 on hand, 5 requested.');
    expect(e.network).toBe(false);
  });
  it("22023 (the app's own validation messages) pass through", () => {
    expect(toAppError({ code: '22023', message: 'Pick a shop.' }).message).toBe('Pick a shop.');
  });
  it('R6: 23505 on items: "An item with this code and color already exists."', () => {
    const e = toAppError({ code: '23505', message: 'duplicate key value violates unique constraint "items_owner_code_color_key"' });
    expect(e.message).toBe('An item with this code and color already exists.');
    expect(e.message).not.toMatch(RAW);
  });
  it('R6: 23505 raised by the app ("already exists") shows its own message', () => {
    expect(toAppError({ code: '23505', message: 'This item already exists: 123 - black.' }).message).toBe('This item already exists: 123 - black.');
  });
  it('23505 on shops: a shop name message', () => {
    const e = toAppError({ code: '23505', message: 'duplicate key value violates unique constraint "shops_owner_name_key" on shops' });
    expect(e.message).toBe('A shop with this name already exists.');
  });
  it('23503 (item has history): readable message', () => {
    const e = toAppError({ code: '23503', message: 'update or delete on table "items" violates foreign key constraint "movement_lines_item_id_fkey"' });
    expect(e.message).toBe('This item has movements in its history, so it cannot be deleted.');
    expect(e.message).not.toMatch(RAW);
  });
  it.each([
    [{ code: '42501', message: 'permission denied for table items' }],
    [{ message: 'JWT expired' }],
    [{ message: 'You are not signed in.' }],
  ])('signed out: %j', (err) => {
    expect(toAppError(err).message).toBe('You were signed out. Please sign in again.');
  });
  it('L6 / F-10: an error object without a message shows "Something went wrong."', () => {
    expect(toAppError({ code: 'XX000' }).message).toBe('Something went wrong.');
    expect(toAppError({}).message).toBe('Something went wrong.');
    expect(toAppError(undefined).message).toBe('Something went wrong.');
    expect(toAppError('boom').message).toBe('Something went wrong.');
  });

  // L6: raw Postgres text must never reach the user. The database raises these for table constraints and type errors,
  // which toAppError maps to readable sentences; unknown errors get the generic sentence.
  const rawCases: [string, { code: string; message: string }, string][] = [
    ['check violation 23514', { code: '23514', message: 'new row for relation "items" violates check constraint "items_cost_price_check"' },
      'A value is not allowed (for example a negative price or quantity). Check the entry and try again.'],
    ['numeric out of range 22003 (integer)', { code: '22003', message: 'value "3000000000" is out of range for type integer' },
      'A number is too large. Check the quantities and prices and try again.'],
    ['numeric field overflow 22003', { code: '22003', message: 'numeric field overflow' },
      'A number is too large. Check the quantities and prices and try again.'],
    ['invalid text representation 22P02', { code: '22P02', message: 'invalid input syntax for type numeric: ""' },
      'A value is not in the right format. Check the numbers and try again.'],
    ['an unknown error', { code: 'XX000', message: 'internal error in relation "movement_lines"' }, 'Something went wrong.'],
    ['an error without a code', { code: '', message: 'duplicate key value violates something in public.items' }, 'Something went wrong.'],
  ];
  for (const [name, err, expected] of rawCases) {
    it(`L6 / F-10: no raw Postgres text for ${name}`, () => {
      const e = toAppError(err);
      expect(e.message).not.toMatch(RAW);
      expect(e.message).toBe(expected);
      expect(e.network).toBe(false);
    });
  }
  it('L6 / F-10: an unknown error is reported as reachable (the database answered)', () => {
    toAppError({ code: 'XX000', message: 'internal error' });
    expect(events).toEqual([true]);
  });
  it('sign-in errors from Supabase auth keep their own readable message', () => {
    const e = new Error('Email not confirmed');
    e.name = 'AuthApiError';
    expect(toAppError(e).message).toBe('Email not confirmed');
  });
});

describe('reportDbStatus / run', () => {
  it('dispatches the status event', () => {
    reportDbStatus(true);
    reportDbStatus(false);
    expect(events).toEqual([true, false]);
    expect(DB_STATUS_EVENT).toBe('stock-db-status');
  });
  it('run returns data and reports reachable', async () => {
    await expect(run(Promise.resolve({ data: 5, error: null }))).resolves.toBe(5);
    expect(events).toEqual([true]);
  });
  it('run throws a friendly AppError for a database error', async () => {
    await expect(run(Promise.resolve({ data: null, error: { code: '23505', message: 'duplicate key' } }))).rejects.toThrow('An item with this code and color already exists.');
  });
  it('run turns a rejected promise (network) into a network AppError', async () => {
    const err = (await run(Promise.reject(new TypeError('Failed to fetch'))).catch((e: unknown) => e)) as AppError;
    expect(err).toBeInstanceOf(AppError);
    expect(err.network).toBe(true);
  });
});
