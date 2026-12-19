'use client';

import { authStorage } from '@/lib/session-storage';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { FlaskConical, Loader2, Printer, ScanLine, Search } from 'lucide-react';
import { Card } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { getCurrentClinicId } from '@/lib/local-first';
import { openPdfWithAuth } from '@/lib/download';
import { groupResults, imagingItem, labItem, printUrl, type ResultGroup, type ResultItem } from '@/lib/results';
import { mergeResultRefresh, readResultsCache, resultsCacheKey, writeResultsCache } from '@/lib/results-cache';
import { requestDeadline } from '@/lib/request-deadline';

const API = process.env.NEXT_PUBLIC_API_URL;
const dayText = (day: string) => new Date(`${day}T12:00:00Z`).toLocaleDateString('en-GB', { weekday: 'short', day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' });

/**
 * Results: every lab result and imaging report, by patient and day, to find
 * and print together - several short results share a page, so less paper.
 */
export default function ResultsPage() {
  const [items, setItems] = useState<ResultItem[]>([]);
  const currentItems = useRef(items);
  currentItems.current = items;
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [stale, setStale] = useState(false);
  const [search, setSearch] = useState('');
  // Results left out of a print (all are in, to begin with).
  const [leftOut, setLeftOut] = useState<Set<string>>(new Set());
  const [printing, setPrinting] = useState<string | null>(null);

  const load = useCallback(async () => {
    setError('');
    setLoading(true);
    let token: string | null = null;
    let clinicId: string | null = null;
    let cacheKey: string | null = null;
    let cached: ReturnType<typeof readResultsCache> = null;
    try {
      token = authStorage().getItem('token');
      clinicId = getCurrentClinicId() ?? null;
      const userId = (JSON.parse(authStorage().getItem('user') || 'null') as { id?: string } | null)?.id;
      if (clinicId && userId) {
        cacheKey = resultsCacheKey(clinicId, userId);
        cached = readResultsCache(sessionStorage, cacheKey);
      }
    } catch {
      // Browser storage may be blocked; the server can still load the list.
    }
    if (cached) {
      setItems(cached.items);
      setStale(true);
    }
    const deadline = requestDeadline(20_000);
    try {
      if (!clinicId) throw new Error('This session has no facility. Sign in again and retry.');
      const headers = { Authorization: `Bearer ${token}` };
      const [labResult, imagingResult] = await Promise.allSettled([
        fetch(`${API}/lab/clinic/${clinicId}`, { headers, signal: deadline.signal }).then(async (response) => {
          if (!response.ok) throw new Error(`Lab results refresh failed (${response.status}).`);
          const data = await response.json();
          if (!Array.isArray(data.tests)) throw new Error('The server returned an incomplete lab results list.');
          return data.tests.map(labItem).filter(Boolean) as ResultItem[];
        }),
        // Imaging reports of the last 30 days, for those who see imaging.
        fetch(`${API}/imaging?status=REPORTED`, { headers, signal: deadline.signal }).then(async (response) => {
          if (!response.ok) throw new Error(`Imaging reports refresh failed (${response.status}).`);
          const data = await response.json();
          if (!Array.isArray(data.requests)) throw new Error('The server returned an incomplete imaging reports list.');
          return data.requests.map(imagingItem).filter(Boolean) as ResultItem[];
        }),
      ]);
      const priorItems = cached?.items ?? currentItems.current;
      const merged = mergeResultRefresh(
        labResult.status === 'fulfilled' ? labResult.value : null,
        imagingResult.status === 'fulfilled' ? imagingResult.value : null,
        priorItems,
      );
      const next = merged.items;
      setItems(next);
      setStale(merged.failedKinds.length > 0);
      if (merged.failedKinds.length) {
        const failedSources = merged.failedKinds.map((kind) => kind === 'lab' ? 'lab results' : 'imaging reports');
        const saved = cached ? ` Showing the last saved ${failedSources.join(' and ')} from this tab.` : ' Unavailable results have not been cleared.';
        setError(`Could not refresh ${failedSources.join(' and ')}.${saved} Retry when the connection is available.`);
        console.warn('Results refresh failed:', labResult.status === 'rejected' ? labResult.reason : imagingResult.status === 'rejected' ? imagingResult.reason : 'unknown error');
      } else {
        try { if (cacheKey) writeResultsCache(sessionStorage, cacheKey, next); } catch { /* The refreshed results still display without a local cache. */ }
      }
    } catch (loadError) {
      setStale(!!cached);
      const why = navigator.onLine ? 'The results could not be refreshed.' : 'This device is offline.';
      setError(cached
        ? `${why} Showing the last results loaded on this tab from ${new Date(cached.cachedAt).toLocaleString()}. Retry when the connection is available.`
        : `${why} Your results have not been cleared. Retry when the connection is available.`);
      console.warn('Results refresh failed:', loadError);
    } finally {
      deadline.dispose();
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const groups = useMemo(() => groupResults(items, search), [items, search]);

  const toggle = (item: ResultItem) => setLeftOut((current) => {
    const next = new Set(current);
    if (next.has(item.id)) next.delete(item.id); else next.add(item.id);
    return next;
  });

  const print = async (group: ResultGroup) => {
    const chosen = group.items.filter((i) => !leftOut.has(i.id));
    if (!chosen.length) return setError('Tick at least one result to print');
    setPrinting(group.key);
    setError('');
    try {
      await openPdfWithAuth(printUrl(API ?? '', chosen), authStorage().getItem('token'), `results-${group.patientName.replace(/\s+/g, '-').toLowerCase()}-${group.day}.pdf`);
    } catch (e: any) {
      setError(e.message || 'The results could not be printed - please try again.');
    } finally {
      setPrinting(null);
    }
  };

  return (
    <div className="min-h-screen bg-slate-50 p-4 sm:p-8 dark:bg-slate-950">
      <div className="mx-auto max-w-4xl">
        <h1 className="text-3xl font-bold text-slate-800 dark:text-slate-200">Results</h1>
        <p className="mt-1 text-sm text-slate-500 dark:text-slate-400">
          Lab results and imaging reports, by patient and day. Tick the ones to give the patient and print them together - short results share one page.
        </p>

        <div className="relative mt-5 max-w-md">
          <Search className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-slate-400" aria-hidden="true" />
          <Input aria-label="Search by patient" className="pl-9" placeholder="Search by patient name" value={search} onChange={(e) => setSearch(e.target.value)} />
        </div>

        {error && <p role="alert" className="mt-4 rounded-md border border-rose-200 bg-rose-50 px-3 py-2 text-sm text-rose-800 dark:border-rose-900 dark:bg-rose-950/30 dark:text-rose-200">{error}</p>}
        {error && <Button className="mt-2" size="sm" variant="outline" disabled={loading} onClick={() => void load()}>{loading ? 'Refreshing…' : 'Retry results'}</Button>}
        {stale && !error && <p role="status" className="mt-3 text-xs text-amber-700 dark:text-amber-300">Showing the last results loaded on this tab while checking for updates.</p>}

        <div className="mt-5 space-y-3">
          {loading && items.length === 0 ? (
            <p className="text-sm text-slate-500"><Loader2 className="mr-2 inline size-4 animate-spin" aria-hidden="true" />Loading results...</p>
          ) : groups.length === 0 && error ? null : groups.length === 0 ? (
            <Card className="p-8 text-center text-sm text-slate-500 dark:text-slate-400">
              {search ? 'No results for that name.' : 'No results yet. They appear here as the lab enters them and imaging reports are written.'}
            </Card>
          ) : (
            groups.map((group) => {
              const chosen = group.items.filter((i) => !leftOut.has(i.id)).length;
              return (
                <Card key={group.key} className="gap-0 p-4">
                  <div className="flex flex-wrap items-start justify-between gap-3">
                    <div>
                      <h2 className="font-semibold text-slate-800 dark:text-slate-200">{group.patientName}</h2>
                      <p className="text-xs text-slate-500 dark:text-slate-400">{dayText(group.day)}</p>
                    </div>
                    <Button size="sm" variant="outline" disabled={printing === group.key || chosen === 0} onClick={() => void print(group)}>
                      {printing === group.key ? <Loader2 className="size-4 animate-spin" aria-hidden="true" /> : <Printer className="size-4" aria-hidden="true" />}
                      Print {chosen === group.items.length ? (chosen === 1 ? 'result' : `all ${chosen}`) : `${chosen} of ${group.items.length}`}
                    </Button>
                  </div>
                  <ul className="mt-3 divide-y divide-slate-100 dark:divide-slate-800">
                    {group.items.map((item) => {
                      const Icon = item.kind === 'lab' ? FlaskConical : ScanLine;
                      return (
                        <li key={item.id}>
                          <label className="flex cursor-pointer items-start gap-3 py-2">
                            <input type="checkbox" className="mt-1 size-4 accent-emerald-700" checked={!leftOut.has(item.id)} onChange={() => toggle(item)} />
                            <Icon className="mt-0.5 size-4 shrink-0 text-slate-400" aria-hidden="true" />
                            <span className="min-w-0 flex-1">
                              <span className="flex flex-wrap items-center gap-2">
                                <span className="text-sm font-medium text-slate-800 dark:text-slate-200">{item.name}</span>
                                <span className={`rounded px-1.5 py-0.5 text-[11px] font-medium ${item.verified ? 'bg-emerald-50 text-emerald-800 dark:bg-emerald-950/40 dark:text-emerald-300' : 'bg-amber-50 text-amber-800 dark:bg-amber-950/40 dark:text-amber-300'}`}>
                                  {item.kind === 'imaging' ? 'Reported' : item.verified ? 'Verified' : 'Not yet verified'}
                                </span>
                              </span>
                              <span className={`block text-sm ${item.flagged ? 'text-red-700 dark:text-red-400' : 'text-slate-600 dark:text-slate-400'}`}>{item.summary}</span>
                            </span>
                          </label>
                        </li>
                      );
                    })}
                  </ul>
                </Card>
              );
            })
          )}
        </div>
      </div>
    </div>
  );
}
