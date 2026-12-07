'use client';

import { useEffect, useState } from 'react';
import { RefreshCw } from 'lucide-react';
import { useStaffNotice, useStaffNotices } from '@/components/staff-notices';

const UPDATE_MESSAGE = 'Save your current work, then refresh to get the latest changes. Saved records and drafts on this device are kept.';
const UPDATE_HELP = 'If changes still do not appear, close all Bulamu tabs or the installed app and reopen it while online. Do not clear site data or uninstall the app while work is unsynced.';
const UPDATE_APOLOGY = 'We apologise for any disruption during the update.';

/** The build this page is running - the same value each deploy writes to /version.json. */
export const RUNNING_RELEASE = process.env.NEXT_PUBLIC_BUILD_ID ?? '';

/** How often an open page checks for a newer release (also on return to the tab and on reconnecting). */
const CHECK_EVERY_MS = 60 * 1000;

/** Errors a page throws when it is older than the site it is loading pieces from. */
export const isStaleBuildError = (message: string) =>
  /ChunkLoadError|Loading chunk [\w-]+ failed|Loading CSS chunk|Failed to fetch dynamically imported module|error loading dynamically imported module/i.test(message);

/** True when the site has a newer release than the one this page runs. Never throws. */
export async function newerReleaseAvailable(running: string = RUNNING_RELEASE, fetcher: typeof fetch = fetch): Promise<boolean> {
  if (!running) return false;
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 10_000);
  try {
    // The query keeps the CDN and the browser from answering with an old copy.
    const res = await fetcher(`/version.json?t=${Date.now()}`, { cache: 'no-store', signal: controller.signal });
    if (!res.ok) return false;
    const { release } = (await res.json()) as { release?: string };
    return typeof release === 'string' && !!release.trim() && release !== running;
  } catch {
    return false;
  } finally {
    clearTimeout(timeout);
  }
}

/**
 * Tells staff when Bulamu has been updated while their page was open, so they
 * refresh and get the changes (and avoid a page breaking as it loads pieces of
 * the new version). Work saved on the device is kept through a refresh.
 */
export function UpdateNotice({ runningRelease = RUNNING_RELEASE }: { runningRelease?: string } = {}) {
  const [ready, setReady] = useState(false);
  const staffNotices = useStaffNotices();
  useStaffNotice('app-update', 'Bulamu has been updated', ready ? `${UPDATE_MESSAGE} ${UPDATE_HELP} ${UPDATE_APOLOGY}` : null);

  useEffect(() => {
    let stopped = false;
    let checking = false;
    const check = async () => {
      if (stopped || checking || !navigator.onLine || document.visibilityState === 'hidden') return;
      checking = true;
      try {
        if (await newerReleaseAvailable(runningRelease) && !stopped) setReady(true);
      } finally {
        checking = false;
      }
    };
    const onVisible = () => { if (document.visibilityState === 'visible') void check(); };
    // A piece of the page failed to load because the site has moved on: say so at once.
    const onError = (event: ErrorEvent | PromiseRejectionEvent) => {
      const reason = 'reason' in event ? event.reason : event.error ?? event.message;
      const message = reason instanceof Error ? `${reason.name} ${reason.message}` : String(reason ?? '');
      if (isStaleBuildError(message)) {
        setReady(true);
      }
    };

    // This page opened fine: a later broken page may reload itself again (see app/error.tsx).
    const settled = setTimeout(() => { try { sessionStorage.removeItem('bulamu:reloaded-for-update'); } catch { /* ignore */ } }, 10_000);
    void check();
    const timer = setInterval(check, CHECK_EVERY_MS);
    document.addEventListener('visibilitychange', onVisible);
    window.addEventListener('online', check);
    window.addEventListener('focus', check);
    window.addEventListener('pageshow', check);
    window.addEventListener('error', onError);
    window.addEventListener('unhandledrejection', onError);
    return () => {
      stopped = true;
      clearTimeout(settled);
      clearInterval(timer);
      document.removeEventListener('visibilitychange', onVisible);
      window.removeEventListener('online', check);
      window.removeEventListener('focus', check);
      window.removeEventListener('pageshow', check);
      window.removeEventListener('error', onError);
      window.removeEventListener('unhandledrejection', onError);
    };
  }, [runningRelease]);

  if (!ready || staffNotices) return null;
  return (
    <div role="status" className="flex justify-center py-2 print:hidden">
      <div className="flex w-full max-w-xl flex-wrap items-center gap-3 rounded-lg border border-emerald-300 bg-white px-4 py-3 shadow-lg dark:border-emerald-800 dark:bg-slate-900">
        <RefreshCw className="size-5 shrink-0 text-emerald-700 dark:text-emerald-400" aria-hidden="true" />
        <div className="min-w-0 flex-1 basis-[14rem] text-sm text-slate-800 dark:text-slate-200">
          <p><strong className="font-semibold">Bulamu has been updated.</strong> {UPDATE_MESSAGE}</p>
          <details className="mt-1 text-xs text-slate-600 dark:text-slate-400">
            <summary className="cursor-pointer font-medium text-emerald-700 dark:text-emerald-300">Update help</summary>
            <p className="mt-1">{UPDATE_HELP}</p>
            <p className="mt-1">{UPDATE_APOLOGY}</p>
          </details>
        </div>
        <div className="flex items-center gap-1">
          <button
            type="button"
            onClick={() => window.location.reload()}
            className="rounded-md bg-emerald-700 px-3 py-1.5 text-sm font-medium text-white hover:bg-emerald-800"
          >
            Refresh now
          </button>
        </div>
      </div>
    </div>
  );
}
