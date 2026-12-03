'use client';

import { useCallback, useEffect, useMemo, useState } from 'react';
import { useAuth } from './useAuth';

export const CHART_PINS_PREFIX = 'bulamu:chart-pins:';
const PINS_CHANGED = 'bulamu:chart-pins-changed';
export type ChartMeta = { id: string; title: string; category: string | string[]; activity?: string | string[]; at?: string | null; score?: number; search?: string };
export type ChartFilter = { search: string; category: string; activity: string; from: string; to: string; pinnedOnly: boolean; sort: 'pinned' | 'recent' | 'oldest' | 'activity' };
export const EMPTY_CHART_FILTER: ChartFilter = { search: '', category: '', activity: '', from: '', to: '', pinnedOnly: false, sort: 'pinned' };

/** A clinical activity day is the facility's East Africa day, including around UTC midnight. */
function activityDay(at?: string | null) {
  if (!at || !Number.isFinite(Date.parse(at))) return '';
  return new Date(Date.parse(at) + 3 * 60 * 60 * 1000).toISOString().slice(0, 10);
}

export function selectCharts<T>(items: T[], describe: (item: T) => ChartMeta, filter: ChartFilter, pinned: ReadonlySet<string>): T[] {
  const query = filter.search.trim().toLocaleLowerCase();
  const selected = items.map((item, index) => ({ item, meta: describe(item), index })).filter(({ meta }) => {
    const day = activityDay(meta.at);
    return (!filter.pinnedOnly || pinned.has(meta.id))
      && (!filter.category || (Array.isArray(meta.category) ? meta.category.includes(filter.category) : meta.category === filter.category))
      && (!filter.activity || (Array.isArray(meta.activity) ? meta.activity.includes(filter.activity) : meta.activity === filter.activity))
      && (!filter.from || (!!day && day >= filter.from))
      && (!filter.to || (!!day && day <= filter.to))
      && (!query || `${meta.title} ${meta.category} ${meta.activity ?? ''} ${meta.search ?? ''}`.toLocaleLowerCase().includes(query));
  });
  selected.sort((a, b) => {
    if (filter.sort === 'pinned') return Number(pinned.has(b.meta.id)) - Number(pinned.has(a.meta.id)) || a.index - b.index;
    if (filter.sort === 'activity') return (b.meta.score ?? 0) - (a.meta.score ?? 0) || a.index - b.index;
    const first = a.meta.at ? Date.parse(a.meta.at) : NaN;
    const second = b.meta.at ? Date.parse(b.meta.at) : NaN;
    if (!Number.isFinite(first)) return Number.isFinite(second) ? 1 : a.index - b.index;
    if (!Number.isFinite(second)) return -1;
    return (filter.sort === 'recent' ? second - first : first - second) || a.index - b.index;
  });
  return selected.map(({ item }) => item);
}

function readPins(key: string): string[] {
  const saved: unknown = JSON.parse(localStorage.getItem(key) || '[]');
  return Array.isArray(saved) ? saved.filter((id): id is string => typeof id === 'string') : [];
}

/** Personal display preferences, scoped to the signed-in user, facility and chart area. */
export function useChartView(scope: string) {
  const { user } = useAuth();
  const key = user?.id ? `${CHART_PINS_PREFIX}${encodeURIComponent(user.clinicId || 'platform')}:${encodeURIComponent(user.id)}:${scope}` : null;
  const [saved, setSaved] = useState<{ key: string | null; ids: string[] }>({ key: null, ids: [] });
  const [warning, setWarning] = useState('');
  const [selection, setSelection] = useState<{ key: string | null; value: ChartFilter }>(() => ({ key, value: { ...EMPTY_CHART_FILTER } }));
  const filter = selection.key === key ? selection.value : EMPTY_CHART_FILTER;
  const setFilter = useCallback((value: ChartFilter) => setSelection({ key, value }), [key]);
  useEffect(() => {
    const load = () => {
      try { setSaved({ key, ids: key ? readPins(key) : [] }); setWarning(''); }
      catch { setSaved({ key, ids: [] }); setWarning('Your chart pins could not be loaded. Check browser storage permissions.'); }
    };
    load();
    const changed = (event: Event) => {
      if (event instanceof StorageEvent ? event.key === key || event.key === null : (event as CustomEvent<string>).detail === key) load();
    };
    window.addEventListener('storage', changed);
    window.addEventListener(PINS_CHANGED, changed);
    return () => { window.removeEventListener('storage', changed); window.removeEventListener(PINS_CHANGED, changed); };
  }, [key]);
  const toggle = useCallback((id: string) => {
    if (!key) return;
    try {
      const pins = readPins(key);
      const ids = pins.includes(id) ? pins.filter((pin) => pin !== id) : [...pins, id];
      localStorage.setItem(key, JSON.stringify(ids));
      setSaved({ key, ids });
      setWarning('');
      window.dispatchEvent(new CustomEvent(PINS_CHANGED, { detail: key }));
    } catch { setWarning('This pin could not be saved. Allow browser storage or free space, then try again. Your clinical records have not changed.'); }
  }, [key]);
  const pinned = useMemo(() => new Set(saved.key === key ? saved.ids : []), [saved, key]);
  return { pinned, toggle, canPin: !!key, warning, filter, setFilter };
}
