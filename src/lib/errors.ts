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
    if (/already exists/i.test(msg)) return new AppError(msg);
    return new AppError('An item with this code, color and size already exists.');
  }
  if (e.code === '23503') return new AppError('This item has movements in its history, so it cannot be deleted.');
  if (e.code === '42501' || /JWT|not signed in/i.test(msg)) return new AppError('You were signed out. Please sign in again.');
  if (e.code === 'P0001' || e.code === '22023' || e.code === '23514') return new AppError(msg);
  return new AppError(msg || 'Something went wrong.');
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
