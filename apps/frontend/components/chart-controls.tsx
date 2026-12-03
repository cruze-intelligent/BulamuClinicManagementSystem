'use client';

import { useId } from 'react';
import { Pin, PinOff } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Select } from '@/components/ui/select';
import { EMPTY_CHART_FILTER, type ChartFilter } from '@/lib/chart-view';

export function ChartPin({ title, pinned, onClick, disabled = false }: { title: string; pinned: boolean; onClick: () => void; disabled?: boolean }) {
  return <Button type="button" variant="outline" size="sm" className="shrink-0 print:hidden" aria-pressed={pinned} aria-label={`${pinned ? 'Unpin' : 'Pin'} ${title}`} disabled={disabled} onClick={onClick}>
    {pinned ? <PinOff className="size-4" aria-hidden="true" /> : <Pin className="size-4" aria-hidden="true" />}{pinned ? 'Unpin' : 'Pin'}
  </Button>;
}

export function ChartControls({ value, onChange, categories, activities = [], dates = true, warning = '', label = 'Filter charts', searchLabel = 'Search charts' }: { value: ChartFilter; onChange: (value: ChartFilter) => void; categories: string[]; activities?: string[]; dates?: boolean; warning?: string; label?: string; searchLabel?: string }) {
  const id = useId();
  const set = (patch: Partial<ChartFilter>) => onChange({ ...value, ...patch });
  return <fieldset data-slot="chart-controls" className="mb-4 w-full min-w-0 max-w-full rounded-lg border border-slate-200 bg-white p-3 print:hidden dark:border-slate-800 dark:bg-slate-900">
    <legend className="max-w-full px-1 text-sm font-semibold leading-5">{label}</legend>
    <div className="grid min-w-0 items-end gap-4 [grid-template-columns:repeat(auto-fit,minmax(min(100%,14rem),1fr))]">
      <div className="min-w-0 space-y-1.5"><Label className="leading-5" htmlFor={`${id}-search`}>{searchLabel}</Label><Input id={`${id}-search`} value={value.search} onChange={(event) => set({ search: event.target.value })} placeholder="Search this list" /></div>
      <div className="min-w-0 space-y-1.5"><Label className="leading-5" htmlFor={`${id}-category`}>Category</Label><Select className="max-w-full truncate pr-8" id={`${id}-category`} value={value.category} onChange={(event) => set({ category: event.target.value })}><option value="">All categories</option>{[...new Set(categories)].sort().map((category) => <option key={category}>{category}</option>)}</Select></div>
      {activities.length > 0 && <div className="min-w-0 space-y-1.5"><Label className="leading-5" htmlFor={`${id}-activity`}>Activity</Label><Select className="max-w-full truncate pr-8" id={`${id}-activity`} value={value.activity} onChange={(event) => set({ activity: event.target.value })}><option value="">All activity</option>{[...new Set(activities)].sort().map((activity) => <option key={activity}>{activity}</option>)}</Select></div>}
      {dates && <><div className="min-w-0 space-y-1.5"><Label className="leading-5" htmlFor={`${id}-from`}>From date (EAT)</Label><Input className="max-w-full" id={`${id}-from`} type="date" value={value.from} max={value.to || undefined} onChange={(event) => set({ from: event.target.value })} /></div><div className="min-w-0 space-y-1.5"><Label className="leading-5" htmlFor={`${id}-to`}>To date (EAT)</Label><Input className="max-w-full" id={`${id}-to`} type="date" value={value.to} min={value.from || undefined} onChange={(event) => set({ to: event.target.value })} /></div></>}
      <div className="min-w-0 space-y-1.5"><Label className="leading-5" htmlFor={`${id}-sort`}>Sort charts</Label><Select className="max-w-full truncate pr-8" id={`${id}-sort`} value={value.sort} onChange={(event) => set({ sort: event.target.value as ChartFilter['sort'] })}><option value="pinned">Pinned first</option>{dates && <><option value="recent">Newest activity first</option><option value="oldest">Oldest activity first</option></>}<option value="activity">Most recorded activity</option></Select></div>
    </div>
    <div className="mt-4 flex min-w-0 flex-wrap items-center gap-x-4 gap-y-2 border-t border-slate-200 pt-3 dark:border-slate-800">
      <label className="flex min-h-10 items-center gap-2 text-sm"><input type="checkbox" checked={value.pinnedOnly} onChange={(event) => set({ pinnedOnly: event.target.checked })} className="size-4 accent-emerald-700" />Pinned only</label>
      <Button className="max-w-full whitespace-normal" type="button" variant="outline" size="sm" onClick={() => onChange({ ...EMPTY_CHART_FILTER })}>Reset chart filters</Button>
    </div>
    <p className="mt-2 text-xs text-slate-500 dark:text-slate-400">Pins are personal and saved on this device. Filtering changes this view; it does not change clinical records or report totals.</p>
    {warning && <p role="alert" className="mt-2 text-sm text-amber-800 dark:text-amber-300">{warning}</p>}
  </fieldset>;
}
