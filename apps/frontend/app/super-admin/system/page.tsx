'use client';

import { useEffect } from 'react';
import { useRouter } from 'next/navigation';
import { Activity } from 'lucide-react';
import { SystemHealthPanel } from '@/components/system-health-panel';
import { useAuth } from '@/lib/useAuth';

export default function SystemHealthPage() {
  const { user, hasRole } = useAuth();
  const router = useRouter();
  const isOperator = hasRole('SUPER_ADMIN');

  useEffect(() => {
    if (user && !isOperator) router.replace('/dashboard');
  }, [user, isOperator, router]);

  if (!isOperator) return null;

  return (
    <main className="mx-auto max-w-7xl space-y-6 p-4 md:p-8">
      <header>
        <p className="flex items-center gap-2 text-sm font-semibold uppercase text-emerald-700 dark:text-emerald-400"><Activity className="size-4" aria-hidden="true" /> Platform administration</p>
        <h1 className="mt-2 text-3xl font-semibold tracking-tight">System health</h1>
        <p className="mt-2 text-sm text-muted-foreground">Check API performance, database connectivity, document storage and email delivery.</p>
      </header>
      <SystemHealthPanel />
    </main>
  );
}
