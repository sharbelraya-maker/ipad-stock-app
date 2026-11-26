'use client';

import { createContext, useContext, useEffect, useState, type ReactNode } from 'react';
import type { Session } from '@supabase/supabase-js';
import { isConfigured, supabase } from '@/lib/supabase';
import { toAppError } from '@/lib/errors';
import { Icon } from './Icon';
import { Spinner } from './Feedback';

const SessionCtx = createContext<Session | null>(null);
export const useSession = () => useContext(SessionCtx);

export function AuthGate({ children }: { children: ReactNode }) {
  const [session, setSession] = useState<Session | null>(null);
  const [ready, setReady] = useState(false);

  useEffect(() => {
    if (!isConfigured) {
      setReady(true);
      return;
    }
    supabase.auth.getSession().then(({ data }) => {
      setSession(data.session);
      setReady(true);
    });
    const { data } = supabase.auth.onAuthStateChange((_e, s) => setSession(s));
    return () => data.subscription.unsubscribe();
  }, []);

  if (!isConfigured) return <NotConfigured />;
  if (!ready)
    return (
      <div className="flex min-h-dvh items-center justify-center text-muted">
        <Spinner size={28} />
      </div>
    );
  if (!session) return <Login />;
  return <SessionCtx.Provider value={session}>{children}</SessionCtx.Provider>;
}

function Login() {
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setError('');
    setBusy(true);
    try {
      const { error } = await supabase.auth.signInWithPassword({ email: email.trim(), password });
      if (error) {
        if (/invalid login/i.test(error.message)) setError('Wrong email or password.');
        else setError(toAppError(error).message);
      }
    } catch (err) {
      setError(toAppError(err).message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <main className="flex min-h-dvh items-center justify-center p-6">
      <form onSubmit={submit} className="card w-full max-w-sm p-8" noValidate>
        <div className="mb-6 flex items-center gap-3">
          <div className="flex h-12 w-12 items-center justify-center rounded-2xl bg-accent text-accent-ink">
            <Icon name="stock" size={26} />
          </div>
          <div>
            <h1 className="text-2xl font-bold leading-tight">Stock Manager</h1>
            <p className="text-sm text-muted">Sign in to continue</p>
          </div>
        </div>
        <label className="label" htmlFor="email">Email</label>
        <input
          id="email"
          className="field mb-4"
          type="email"
          inputMode="email"
          autoComplete="username"
          autoCapitalize="none"
          value={email}
          onChange={(e) => setEmail(e.target.value)}
          required
        />
        <label className="label" htmlFor="password">Password</label>
        <input
          id="password"
          className="field"
          type="password"
          autoComplete="current-password"
          value={password}
          onChange={(e) => setPassword(e.target.value)}
          required
        />
        {error && (
          <p role="alert" className="mt-4 rounded-xl bg-danger-soft px-3 py-2 text-sm font-medium text-danger">
            {error}
          </p>
        )}
        <button className="btn btn-primary mt-6 w-full" disabled={busy || !email || !password}>
          {busy ? <Spinner /> : 'Sign in'}
        </button>
      </form>
    </main>
  );
}

function NotConfigured() {
  return (
    <main className="flex min-h-dvh items-center justify-center p-6">
      <div className="card max-w-lg p-8">
        <h1 className="text-2xl font-bold">Almost there</h1>
        <p className="mt-3 text-ink-2">
          The app is not connected to its database yet. Add <code className="font-mono">NEXT_PUBLIC_SUPABASE_URL</code> and{' '}
          <code className="font-mono">NEXT_PUBLIC_SUPABASE_ANON_KEY</code> to the Netlify environment variables (or to{' '}
          <code className="font-mono">.env.local</code> on a computer), then deploy again. See the README, step 4.
        </p>
      </div>
    </main>
  );
}
