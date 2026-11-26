'use client';

import { useEffect, type ReactNode } from 'react';
import { FeedbackProvider } from '@/components/Feedback';
import { AuthGate } from '@/components/AuthGate';
import { AppShell } from '@/components/AppShell';

export function Providers({ children }: { children: ReactNode }) {
  useEffect(() => {
    if ('serviceWorker' in navigator && process.env.NODE_ENV === 'production') {
      navigator.serviceWorker.register('/sw.js').catch(() => {});
    }
  }, []);

  return (
    <FeedbackProvider>
      <AuthGate>
        <AppShell>{children}</AppShell>
      </AuthGate>
    </FeedbackProvider>
  );
}
