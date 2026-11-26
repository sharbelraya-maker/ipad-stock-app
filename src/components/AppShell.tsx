'use client';

import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { useCallback, useEffect, useState, type ReactNode } from 'react';
import { DB_STATUS_EVENT } from '@/lib/errors';
import { ping } from '@/lib/api';
import { Icon, type IconName } from './Icon';
import { Spinner } from './Feedback';

const NAV: { href: string; label: string; icon: IconName }[] = [
  { href: '/', label: 'Stock', icon: 'stock' },
  { href: '/add/', label: 'Add item', icon: 'plus' },
  { href: '/transfer/', label: 'Transfer out', icon: 'out' },
  { href: '/receive/', label: 'Receive', icon: 'back' },
  { href: '/stock-in/', label: 'Stock in', icon: 'in' },
  { href: '/adjust/', label: 'Adjust', icon: 'adjust' },
  { href: '/history/', label: 'History', icon: 'history' },
  { href: '/settings/', label: 'Settings', icon: 'settings' },
];

function isActive(path: string, href: string) {
  if (href === '/') return path === '/' || path.startsWith('/item');
  if (href === '/history/') return path.startsWith('/history') || path.startsWith('/movement');
  return path.startsWith(href.replace(/\/$/, ''));
}

export function AppShell({ children }: { children: ReactNode }) {
  const path = usePathname() || '/';

  return (
    <div className="min-h-dvh min-[700px]:pl-[104px]">
      {/* Side rail: iPad (portrait and landscape) */}
      <nav
        aria-label="Main"
        className="fixed inset-y-0 left-0 z-40 hidden w-[104px] flex-col items-stretch gap-1 border-r border-line bg-surface px-2 pb-4 pt-[max(16px,env(safe-area-inset-top))] min-[700px]:flex"
      >
        {NAV.map((n) => {
          const on = isActive(path, n.href);
          return (
            <Link
              key={n.href}
              href={n.href}
              aria-current={on ? 'page' : undefined}
              className={`flex min-h-[68px] flex-col items-center justify-center gap-1 rounded-2xl px-1 text-center text-[0.72rem] font-semibold leading-tight transition-colors ${
                on ? 'bg-accent-soft text-accent' : 'text-ink-2 hover:bg-surface-2'
              }`}
            >
              <Icon name={n.icon} size={24} />
              {n.label}
            </Link>
          );
        })}
      </nav>

      {/* Bottom bar: narrow screens (phones) */}
      <nav
        aria-label="Main"
        className="safe-bottom fixed inset-x-0 bottom-0 z-40 flex overflow-x-auto border-t border-line bg-surface min-[700px]:hidden"
      >
        {NAV.map((n) => {
          const on = isActive(path, n.href);
          return (
            <Link
              key={n.href}
              href={n.href}
              aria-current={on ? 'page' : undefined}
              className={`flex min-h-[60px] min-w-[76px] flex-1 flex-col items-center justify-center gap-0.5 text-[0.68rem] font-semibold ${
                on ? 'text-accent' : 'text-ink-2'
              }`}
            >
              <Icon name={n.icon} size={22} />
              {n.label}
            </Link>
          );
        })}
      </nav>

      <ConnectionBanner />
      <main className="mx-auto w-full max-w-[1200px] px-4 pb-28 pt-[max(16px,env(safe-area-inset-top))] sm:px-6 min-[700px]:pb-10">
        {children}
      </main>
    </div>
  );
}

/** Shows a clear message when the database can't be reached. */
function ConnectionBanner() {
  const [down, setDown] = useState(false);
  const [checking, setChecking] = useState(false);

  const check = useCallback(async () => {
    setChecking(true);
    try {
      await ping();
    } catch {
      /* the error handler reports the status */
    } finally {
      setChecking(false);
    }
  }, []);

  useEffect(() => {
    const onStatus = (e: Event) => setDown(!(e as CustomEvent<{ reachable: boolean }>).detail.reachable);
    const onOffline = () => setDown(true);
    const onOnline = () => check();
    window.addEventListener(DB_STATUS_EVENT, onStatus);
    window.addEventListener('offline', onOffline);
    window.addEventListener('online', onOnline);
    if (!navigator.onLine) setDown(true);
    check();
    return () => {
      window.removeEventListener(DB_STATUS_EVENT, onStatus);
      window.removeEventListener('offline', onOffline);
      window.removeEventListener('online', onOnline);
    };
  }, [check]);

  // While offline, re-check every 20 seconds.
  useEffect(() => {
    if (!down) return;
    const t = setInterval(check, 20000);
    return () => clearInterval(t);
  }, [down, check]);

  if (!down) return null;
  return (
    <div role="alert" className="sticky top-0 z-30 flex items-center gap-3 bg-danger px-4 py-3 text-white sm:px-6">
      <Icon name="wifiOff" size={22} className="shrink-0" />
      <p className="flex-1 text-[0.95rem] font-medium">
        Can&apos;t reach the database. Nothing new will be saved until the connection is back — entries you are typing stay on screen.
      </p>
      <button className="btn btn-sm shrink-0 bg-white/15 text-white" onClick={check} disabled={checking}>
        {checking ? <Spinner size={16} /> : <Icon name="refresh" size={16} />} Retry
      </button>
    </div>
  );
}

export function PageHeader({ title, subtitle, actions }: { title: string; subtitle?: ReactNode; actions?: ReactNode }) {
  return (
    <header className="mb-5 flex flex-wrap items-end justify-between gap-3">
      <div>
        <h1 className="text-[1.75rem] font-bold leading-tight tracking-tight">{title}</h1>
        {subtitle && <p className="mt-1 text-muted">{subtitle}</p>}
      </div>
      {actions && <div className="flex flex-wrap gap-2">{actions}</div>}
    </header>
  );
}
