'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import { CheckCircle2, CircleAlert, Download, RefreshCw, TriangleAlert, Wifi, WifiOff, X } from 'lucide-react';
import {
  countPendingMutations,
  flushSyncQueue,
  getCurrentClinicId,
  listRejectedChanges,
  pullSyncUpdates,
  subscribeToLocalChanges,
  SyncPushError,
  type PushSyncResult,
} from '@/lib/local-first';
import { isLapsed, readSubscription, SUBSCRIPTION_CHANGE_EVENT } from '@/lib/subscription-state';
import { getInstallPrompt, INSTALL_PROMPT_EVENT, promptInstall, setInstallPrompt, type BeforeInstallPromptEvent } from '@/lib/install-prompt';
import { USER_WARNING_EVENT } from '@/lib/user-warnings';


// The platform administrator records nothing on the device, so there is
// nothing to send or download - syncing only slowed their pages down.
function isPlatformAdmin() {
  try {
    return JSON.parse(localStorage.getItem('user') || '{}').role === 'SUPER_ADMIN';
  } catch {
    return false;
  }
}

/** How often an open page sends what is waiting and fetches what changed. */
// The pull fans out to eight facility-wide queries. Keep foreground changes
// fresh without making every open device hit those queries every 45 seconds.
const BACKGROUND_SYNC_MS = 2 * 60_000;

export function PwaRuntime({ showWidget = true }: { showWidget?: boolean }) {
  const [online, setOnline] = useState(true);
  const [pending, setPending] = useState(0);
  // Saved here but refused by the server - listed on Sync activity to enter again.
  const [notSaved, setNotSaved] = useState(0);
  const [syncing, setSyncing] = useState(false);
  const [installPrompt, setInstallPromptState] = useState<BeforeInstallPromptEvent | null>(null);
  // The facility's subscription has ended: queued saves can't go up until it renews.
  const [lapsed, setLapsed] = useState(false);
  const [apiWarning, setApiWarning] = useState<string | null>(null);
  const [localDataWarning, setLocalDataWarning] = useState(false);
  const [browserStorageWarning, setBrowserStorageWarning] = useState(false);
  const [userWarning, setUserWarning] = useState<string | null>(null);
  const [syncSlow, setSyncSlow] = useState(false);
  const syncInFlight = useRef(false);
  const syncAgain = useRef(false);
  const pullRequested = useRef(false);
  const retryDelay = useRef(15_000);

  const refreshPending = useCallback(() => {
    countPendingMutations().then((count) => { setPending(count); setLocalDataWarning(false); }).catch((error) => {
      console.error('Local offline data could not be read:', error);
      setLocalDataWarning(true);
    });
    setNotSaved(listRejectedChanges().length);
  }, []);

  const syncData = useCallback(async (pull = true) => {
    if (!showWidget || !navigator.onLine || !getCurrentClinicId() || !localStorage.getItem('token') || isPlatformAdmin()) return;
    pullRequested.current ||= pull;
    if (syncInFlight.current) { syncAgain.current = true; return; }
    syncInFlight.current = true;
    setSyncing(true);
    try {
      do {
        syncAgain.current = false;
        const shouldPull = pullRequested.current;
        pullRequested.current = false;
        let pushError: unknown = null;
        let pushed: PushSyncResult | undefined;
        try {
          pushed = await flushSyncQueue();
        } catch (error) {
          pushError = error;
          console.error('Offline changes could not be sent:', error);
        }
        try {
          const clinicId = getCurrentClinicId();
          const pulled = !shouldPull ? { ok: true as const } : clinicId ? await pullSyncUpdates(clinicId) : { ok: false as const, reason: 'authorization' as const };
          if (!pulled.ok) {
            if (pulled.reason === 'authorization') {
              setApiWarning('Bulamu could not verify this sign-in. Refresh the page and sign in again. Unsynced work remains on this device.');
            } else if (pulled.reason === 'server') {
              setApiWarning(`Bulamu returned an error${pulled.status ? ` (${pulled.status})` : ''}. Your device may still be able to work locally; retry sync and report it if this continues.`);
            } else if (pulled.reason === 'connection') {
              setApiWarning('This device could not reach Bulamu. Check Wi-Fi/mobile data or VPN; Bulamu may also be temporarily unavailable. Unsynced work remains on this device.');
            } else {
              setApiWarning(null);
            }
          } else if (pushError instanceof SyncPushError && !isLapsed(readSubscription())) {
            setApiWarning(pushError.message);
          } else if (pushError && !isLapsed(readSubscription())) {
            setApiWarning('Bulamu could not send some saved changes. They remain pending on this device; check Wi-Fi/mobile data or VPN, and retry sync. The service may also be temporarily unavailable.');
          } else if (pushed && pushed.pending > 0 && !isLapsed(readSubscription())) {
            setApiWarning(pushed.deferredReason === 'dependency'
              ? 'Some saved changes are waiting for their patient or visit to reach Bulamu. They remain on this device and retry automatically. If this continues, contact support; do not clear site data.'
              : 'Bulamu has not confirmed all saved changes yet. They remain on this device and retry automatically. If this continues, contact support; do not clear site data.');
          } else {
            setApiWarning(null);
          }
          retryDelay.current = pushed && pushed.pending === 0 ? 15_000 : Math.min(retryDelay.current * 2, 60_000);
        } catch (error) {
          console.error('Sync status could not be checked:', error);
          setApiWarning('This device could not confirm its connection to Bulamu. Check Wi-Fi/mobile data or VPN; Bulamu may also be temporarily unavailable. Retry sync.');
        }
        refreshPending();
      } while (syncAgain.current && navigator.onLine);
    } finally {
      syncInFlight.current = false;
      setSyncing(false);
      refreshPending();
    }
  }, [refreshPending, showWidget]);

  // Retry the small upload queue promptly, without repeating the full facility download.
  useEffect(() => {
    if (!showWidget || !online || syncing || pending === 0 || lapsed || isPlatformAdmin()) return;
    const timer = window.setTimeout(() => void syncData(false), retryDelay.current);
    return () => window.clearTimeout(timer);
  }, [showWidget, online, syncing, pending, lapsed, syncData]);

  const handleManualSync = async () => {
    if (!navigator.onLine || syncing) return;
    await syncData();
  };

  const handleInstall = async () => {
    await promptInstall();
  };

  useEffect(() => {
    setOnline(navigator.onLine);

    try {
      const probe = `bulamu-storage-check-${Date.now()}`;
      localStorage.setItem(probe, '1');
      localStorage.removeItem(probe);
      setBrowserStorageWarning(false);
    } catch {
      setBrowserStorageWarning(true);
    }

    let warningTimer: ReturnType<typeof setTimeout> | null = null;
    const onUserWarning = (event: Event) => {
      const message = (event as CustomEvent<string>).detail;
      if (typeof message !== 'string' || !message.trim()) return;
      setUserWarning(message);
      if (warningTimer) clearTimeout(warningTimer);
      warningTimer = setTimeout(() => setUserWarning(null), 20_000);
    };
    window.addEventListener(USER_WARNING_EVENT, onUserWarning);

    if (process.env.NODE_ENV === 'production' && 'serviceWorker' in navigator) {
      // A new address per build, and no HTTP caching, so each deploy's worker
      // reaches devices even though the CDN caches scripts for a week.
      navigator.serviceWorker
        .register(`/sw.js?v=${process.env.NEXT_PUBLIC_BUILD_ID}`, { updateViaCache: 'none' })
        .catch(console.error);
    }

    const onWorkerMessage = (event: MessageEvent) => {
      if (event.data?.type === 'BULAMU_CONNECTION_FALLBACK') {
        setUserWarning('Bulamu opened a saved page because the site connection is slow or temporarily unavailable. Other websites may still work. Keep saved work and site data; retry when the service is reachable.');
      }
    };
    if ('serviceWorker' in navigator) {
      navigator.serviceWorker.addEventListener('message', onWorkerMessage);
      navigator.serviceWorker.ready?.then((registration) => registration.active?.postMessage({ type: 'BULAMU_CONNECTION_STATUS' })).catch(() => {});
    }

    const sync = async () => {
      const isOnline = navigator.onLine;
      setOnline(isOnline);
      refreshPending();
      if (!isOnline) { setApiWarning(null); return; }
      await syncData();
    };
    let resumeTimer: ReturnType<typeof setTimeout> | undefined;
    const onResume = () => {
      if (document.visibilityState !== 'visible') return;
      clearTimeout(resumeTimer);
      resumeTimer = setTimeout(() => { void sync(); }, 200);
    };

    // Kept in lib/install-prompt so the install guide on the Help page can use it too.
    const beforeInstallPrompt = (event: Event) => {
      event.preventDefault();
      setInstallPrompt(event as BeforeInstallPromptEvent);
    };
    const installPromptChanged = () => setInstallPromptState(getInstallPrompt());
    installPromptChanged();
    window.addEventListener(INSTALL_PROMPT_EVENT, installPromptChanged);

    // Found to have ended - say so; renewed - send anything that was waiting.
    let wasLapsed = isLapsed(readSubscription());
    setLapsed(wasLapsed);
    const subscriptionChanged = () => {
      const nowLapsed = isLapsed(readSubscription());
      setLapsed(nowLapsed);
      if (wasLapsed && !nowLapsed && navigator.onLine) void syncData();
      wasLapsed = nowLapsed;
    };

    const unsubscribe = subscribeToLocalChanges(refreshPending);
    window.addEventListener(SUBSCRIPTION_CHANGE_EVENT, subscriptionChanged);
    window.addEventListener('online', sync);
    window.addEventListener('offline', sync);
    window.addEventListener('focus', onResume);
    window.addEventListener('pageshow', onResume);
    document.addEventListener('visibilitychange', onResume);
    window.addEventListener('beforeinstallprompt', beforeInstallPrompt);
    refreshPending();
    sync();

    // Every so often while the page is open: anything still waiting is sent again,
    // and results and changes made by colleagues arrive - without a reload.
    const background = window.setInterval(() => {
      if (navigator.onLine && document.visibilityState === 'visible' && !syncInFlight.current) void syncData();
    }, BACKGROUND_SYNC_MS);

    return () => {
      window.clearInterval(background);
      if (warningTimer) clearTimeout(warningTimer);
      clearTimeout(resumeTimer);
      unsubscribe();
      window.removeEventListener(SUBSCRIPTION_CHANGE_EVENT, subscriptionChanged);
      window.removeEventListener('online', sync);
      window.removeEventListener('offline', sync);
      window.removeEventListener('focus', onResume);
      window.removeEventListener('pageshow', onResume);
      document.removeEventListener('visibilitychange', onResume);
      window.removeEventListener('beforeinstallprompt', beforeInstallPrompt);
      window.removeEventListener(INSTALL_PROMPT_EVENT, installPromptChanged);
      window.removeEventListener(USER_WARNING_EVENT, onUserWarning);
      if ('serviceWorker' in navigator) navigator.serviceWorker.removeEventListener('message', onWorkerMessage);
    };
  }, [refreshPending, syncData]);

  useEffect(() => {
    if (!syncing) { setSyncSlow(false); return; }
    const timer = window.setTimeout(() => setSyncSlow(true), 8_000);
    return () => window.clearTimeout(timer);
  }, [syncing]);

  const label = !online
    ? 'Offline'
    : syncing
      ? 'Syncing'
      : apiWarning
        ? 'Connection issue'
      : pending > 0
        ? lapsed ? `${pending} not sent` : `${pending} pending`
        : 'Synced';
  const blockedTitle = `${pending} saved change${pending === 1 ? '' : 's'} on this device can't be sent because your facility's subscription has ended. They are kept here and sent as soon as it is renewed - don't clear this browser's data.`;
  const hideSyncStatus = isPlatformAdmin();
  const showStatusWidget = showWidget && (!hideSyncStatus || !!installPrompt);
  const warnings = [
    userWarning ? { key: 'user', text: userWarning, close: () => setUserWarning(null) } : null,
    !online ? { key: 'offline', text: 'This device is offline. Check Wi-Fi or mobile data. Keep this browser open until the sync indicator confirms saved work has been sent.' } : null,
    browserStorageWarning ? { key: 'browser-storage', text: 'This browser is blocking or has filled its local storage. Drafts and offline lists may not be kept; free browser/device space, allow storage for this site, and copy important work before refreshing.' } : null,
    localDataWarning ? { key: 'local-data', text: 'Bulamu could not read this device’s offline database. Browser storage may be blocked or damaged; do not clear site data, and contact support before continuing offline.' } : null,
    apiWarning ? { key: 'api', text: apiWarning, retry: handleManualSync } : null,
    syncSlow && !apiWarning ? { key: 'slow-sync', text: 'The connection is taking longer than usual. You can keep working; saved changes remain pending until sync finishes.' } : null,
  ].filter((warning): warning is NonNullable<typeof warning> => !!warning);

  // Service worker registration and the install prompt listener above always
  // run so offline caching and installability work from a visitor's first
  // visit - only the floating status widget itself is skipped on pages
  // (marketing, legal, auth) where sync status isn't meaningful and would
  // otherwise sit on top of page content like the footer contact icons.
  return (
    <>
      {warnings.length > 0 && (
        <div aria-live="polite" className="pointer-events-none fixed inset-x-0 top-16 z-[55] flex flex-col items-center gap-2 px-3">
          {warnings.map((warning) => (
            <div key={warning.key} role="alert" className="pointer-events-auto flex w-full max-w-3xl flex-wrap items-center gap-2 rounded-lg border border-amber-300 bg-amber-50 px-3 py-2 text-sm text-amber-950 shadow-lg dark:border-amber-800 dark:bg-amber-950 dark:text-amber-100">
              <TriangleAlert className="size-4 shrink-0" aria-hidden="true" />
              <p className="min-w-0 flex-1">{warning.text}</p>
              {'retry' in warning && warning.retry && <button type="button" className="rounded bg-amber-900 px-2.5 py-1 text-xs font-semibold text-white hover:bg-amber-800 dark:bg-amber-100 dark:text-amber-950" onClick={warning.retry}>Retry sync</button>}
              {'close' in warning && warning.close && <button type="button" aria-label="Dismiss warning" className="rounded p-1 hover:bg-amber-100 dark:hover:bg-amber-900" onClick={warning.close}><X className="size-4" aria-hidden="true" /></button>}
            </div>
          ))}
        </div>
      )}
      {showStatusWidget && (
        <div className="fixed bottom-4 right-4 z-50 flex flex-wrap items-center justify-end gap-2">
          {installPrompt && (
            <button
              type="button"
              onClick={handleInstall}
              className="flex min-h-10 items-center gap-2 rounded-md border border-slate-300 bg-white px-3 py-2 text-sm font-medium text-slate-800 shadow-md transition-colors hover:bg-slate-50"
            >
              <Download className="size-4" aria-hidden="true" />
              Install app
            </button>
          )}
          {!hideSyncStatus && notSaved > 0 && (
            <Link
              href="/sync-activity"
              title="Changes saved on this device that Bulamu could not accept - see which, and enter them again"
              className="flex min-h-10 items-center gap-2 rounded-md border border-red-300 bg-red-50 px-3.5 py-2 text-sm font-medium text-red-900 shadow-md hover:bg-red-100"
            >
              <TriangleAlert className="size-4 text-red-600" aria-hidden="true" />
              {notSaved} not saved
            </Link>
          )}
          {!hideSyncStatus && (<button
            type="button"
            onClick={handleManualSync}
            title={lapsed && pending > 0 ? blockedTitle : apiWarning || (online ? 'Send waiting changes now' : 'Working offline - changes are saved on this device')}
            className={`flex min-h-10 items-center gap-2 rounded-md border px-3.5 py-2 text-sm font-medium shadow-md transition-colors ${
              !online
                ? 'border-amber-300 bg-amber-50 text-amber-900'
                : apiWarning || lapsed && pending > 0
                  ? 'border-red-300 bg-red-50 text-red-900'
                  : pending > 0
                    ? 'border-blue-300 bg-blue-50 text-blue-900'
                    : 'border-emerald-300 bg-emerald-50 text-emerald-900'
            }`}
          >
            {!online ? (
              <WifiOff className="size-4 text-amber-600" aria-hidden="true" />
            ) : apiWarning || lapsed && pending > 0 ? (
              <CircleAlert className="size-4 text-red-600" aria-hidden="true" />
            ) : syncing ? (
              <RefreshCw className="size-4 animate-spin text-blue-600" aria-hidden="true" />
            ) : pending > 0 ? (
              <Wifi className="size-4 text-blue-600" aria-hidden="true" />
            ) : (
              <CheckCircle2 className="size-4 text-emerald-600" aria-hidden="true" />
            )}
            <span>{label}</span>
          </button>)}
        </div>
      )}
    </>
  );
}
