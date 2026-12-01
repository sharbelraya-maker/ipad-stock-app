// Turns database / network errors into plain messages, and tells the app when
// the database can't be reached so it can show the "offline" banner.

export class AppError extends Error {
  network: boolean;
  constructor(message: string, network = false) {
    super(message);
    this.network = network;
  }
}

export const DB_STATUS_EVENT = 'stock-db-status';

export function reportDbStatus(reachable: boolean) {
  if (typeof window !== 'undefined') {
    window.dispatchEvent(new CustomEvent(DB_STATUS_EVENT, { detail: { reachable } }));
  }
}

interface PgLikeError {
  message?: string;
  code?: string;
  details?: string;
  hint?: string;
  name?: string;
}

export function toAppError(err: unknown): AppError {
  if (err instanceof AppError) return err;
  const e = (err ?? {}) as PgLikeError;
  const msg = e.message ?? String(err);
  const text = typeof e.message === 'string' ? e.message : ''; // only a real message string is ever shown

  const isNetwork =
    e.name === 'TypeError' ||
    e.name === 'AbortError' ||
    /failed to fetch|load failed|network|fetch failed|timed? ?out|ERR_|not-configured\.invalid/i.test(msg) ||
    e.code === 'PGRST000' || e.code === 'PGRST001' || e.code === 'PGRST002';
  if (isNetwork) {
    reportDbStatus(false);
    return new AppError("Can't reach the database. Check the internet connection, then try again — your entry is still on screen. (Trying again never saves the same entry twice.)", true);
  }
  reportDbStatus(true);

  if (e.code === '23505') {
    if (/shops/i.test(msg)) return new AppError('A shop with this name already exists.');
    if (/already exists/i.test(msg) && text) return new AppError(text);
    return new AppError('An item with this code and color already exists.');
  }
  if (e.code === '23503') return new AppError('This item has movements in its history, so it cannot be deleted.');
  if (e.code === '42501' || /JWT|not signed in/i.test(msg)) return new AppError('You were signed out. Please sign in again.');
  // The app's own messages (raised with these codes by the database functions) are already readable.
  if ((e.code === 'P0001' || e.code === '22023') && text) return new AppError(text);
  // Sign-in errors from Supabase auth ("Email not confirmed", ...) are readable too.
  if (typeof e.name === 'string' && e.name.startsWith('Auth') && text) return new AppError(text);
  // Table and type errors carry table, constraint or type names: never show them.
  if (e.code === '23514') return new AppError('A value is not allowed (for example a negative price or quantity). Check the entry and try again.');
  if (e.code === '22003') return new AppError('A number is too large. Check the quantities and prices and try again.');
  if (e.code === '22P02') return new AppError('A value is not in the right format. Check the numbers and try again.');
  if (typeof console !== 'undefined') console.warn('Unmapped database error:', err);
  return new AppError('Something went wrong.');
}

/** Unwraps a Supabase { data, error } result, throwing a friendly AppError on failure. */
export async function run<T>(p: PromiseLike<{ data: T; error: unknown }>): Promise<T> {
  let res: { data: T; error: unknown };
  try {
    res = await p;
  } catch (err) {
    throw toAppError(err);
  }
  if (res.error) throw toAppError(res.error);
  reportDbStatus(true);
  return res.data;
}
