'use client';

import type { ReactNode } from 'react';
import { ChartControls, ChartPin } from './chart-controls';
import { selectCharts, useChartView, type ChartMeta } from '@/lib/chart-view';

export type BoardChart = ChartMeta & { content: ReactNode };

/** Report periods stay controlled by the report's existing date selectors. */
export function ChartBoard({ scope, items, label = 'Filter report charts', layout = 'grid', controls = true }: { scope: string; items: BoardChart[]; label?: string; layout?: 'grid' | 'list'; controls?: boolean }) {
  const view = useChartView(scope);
  const shown = selectCharts(items, (item) => item, view.filter, view.pinned);
  return <section className="space-y-3" aria-label={label}>
    {controls && <ChartControls label={label} value={view.filter} onChange={view.setFilter} categories={items.flatMap((item) => item.category)} activities={items.flatMap((item) => item.activity ?? [])} dates={false} warning={view.warning} />}
    {!controls && view.warning && <p role="alert" className="text-sm text-amber-800 dark:text-amber-300">{view.warning}</p>}
    <div className={`grid grid-cols-1 gap-4 ${layout === 'grid' ? 'md:grid-cols-2 xl:grid-cols-3' : ''}`}>
      {shown.map((item) => <div key={item.id} className="min-w-0 space-y-2" data-chart-id={item.id}>
        <div className="flex items-center justify-between gap-2 text-xs text-slate-500"><span>Category: {Array.isArray(item.category) ? item.category.join(' · ') : item.category}</span><ChartPin title={item.title} pinned={view.pinned.has(item.id)} onClick={() => view.toggle(item.id)} disabled={!view.canPin} /></div>
        {item.content}
      </div>)}
    </div>
    {shown.length === 0 && <p className="text-sm text-slate-500">No charts match these filters. Reset the filters to see all charts.</p>}
  </section>;
}
