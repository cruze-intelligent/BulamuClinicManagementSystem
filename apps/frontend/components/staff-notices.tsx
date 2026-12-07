'use client';

import Link from 'next/link';
import { createContext, useCallback, useContext, useEffect, useRef, useState, type ReactNode } from 'react';
import { Bell } from 'lucide-react';
import { Card } from '@/components/ui/card';

export const NOTICE_DURATION_MS = 10_000;
type Notice = { key: string; title: string; body: string; href?: string; at: number };
type Notices = {
  history: Notice[];
  record: (key: string, title: string, body: string, href?: string, popup?: boolean) => void;
  announce: (title: string) => void;
};
const NoticeContext = createContext<Notices | null>(null);
const NOTICE_HISTORY_LIMIT = 12;

export function StaffNoticesProvider({ scope, children }: { scope: string | null; children: ReactNode }) {
  const storageKey = scope ? `bulamu:staff-notices:${scope}` : null;
  const [history, setHistory] = useState<Notice[]>(() => {
    if (!storageKey) return [];
    try {
      const stored = JSON.parse(sessionStorage.getItem(storageKey) ?? '[]');
      if (!Array.isArray(stored)) return [];
      return stored.filter((entry): entry is Notice =>
        typeof entry?.key === 'string' && typeof entry.title === 'string' && typeof entry.body === 'string' &&
        Number.isFinite(entry.at) && Math.abs(entry.at) <= 8.64e15 &&
        (entry.href === undefined || (typeof entry.href === 'string' && /^\/(?![\/\\])/.test(entry.href))),
      ).slice(0, NOTICE_HISTORY_LIMIT);
    } catch {
      return [];
    }
  });
  const seen = useRef(history);
  const [toast, setToast] = useState<string | null>(null);
  // Don't stack notices. An available release takes precedence over a routine warning.
  const announce = useCallback((title: string, priority = false) => {
    if (scope) setToast((current) => priority ? title : current ?? title);
  }, [scope]);
  useEffect(() => {
    if (!toast) return;
    const timer = window.setTimeout(() => setToast(null), NOTICE_DURATION_MS);
    return () => window.clearTimeout(timer);
  }, [toast]);

  const record = useCallback((key: string, title: string, body: string, href?: string, popup = true) => {
    if (!storageKey || seen.current.some((entry) => entry.key === key && entry.body === body)) return;
    const next = [{ key, title, body, href, at: Date.now() }, ...seen.current.filter((entry) => entry.key !== key)].slice(0, NOTICE_HISTORY_LIMIT);
    seen.current = next;
    setHistory(next);
    // A refresh resolves the old-build notice. Don't bring it into the new build.
    try { sessionStorage.setItem(storageKey, JSON.stringify(next.filter((entry) => entry.key !== 'app-update'))); } catch { /* In-memory details still work. */ }
    if (popup) announce(title, key === 'app-update');
  }, [announce, storageKey]);

  return (
    <NoticeContext.Provider value={scope ? { history, record, announce } : null}>
      {children}
      {scope && toast && (
        <div role="status" className="pointer-events-none fixed inset-x-3 bottom-4 z-40 mx-auto flex w-fit max-w-[calc(100%-1.5rem)] items-center gap-2 rounded-md border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900 shadow-md print:hidden dark:border-slate-700 dark:bg-slate-900 dark:text-slate-100">
          <Bell className="size-4 shrink-0" aria-hidden="true" />
          <span>{toast} <span className="text-slate-500 dark:text-slate-400">· See Notifications</span></span>
        </div>
      )}
    </NoticeContext.Provider>
  );
}

export function useStaffNotices() {
  return useContext(NoticeContext);
}

export function useStaffNotice(key: string, title: string, body: string | null, href?: string, popup = true) {
  const record = useStaffNotices()?.record;
  useEffect(() => {
    if (body) record?.(key, title, body, href, popup);
  }, [record, key, title, body, href, popup]);
}

export function StaffNoticeDetails() {
  const notices = useStaffNotices();
  if (!notices?.history.length) return null;
  return (
    <Card className="mb-4 space-y-3 p-4">
      <h2 className="text-base font-semibold">Recent app notices on this device</h2>
      <ul className="space-y-3">
        {notices.history.map(({ key, title, body, href, at }) => (
          <li key={key} className="space-y-1 text-sm">
            <p><strong>{title}</strong> <time dateTime={new Date(at).toISOString()} className="text-xs text-slate-500 dark:text-slate-400">{new Date(at).toLocaleString()}</time></p>
            <p className="break-words text-slate-600 dark:text-slate-300">{body}</p>
            {href && <Link href={href} className="text-emerald-700 underline dark:text-emerald-400">View details</Link>}
            {key === 'app-update' && <button type="button" onClick={() => window.location.reload()} className="text-emerald-700 underline dark:text-emerald-400">Refresh now</button>}
          </li>
        ))}
      </ul>
    </Card>
  );
}
