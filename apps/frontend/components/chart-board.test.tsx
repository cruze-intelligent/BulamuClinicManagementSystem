import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { CHART_PINS_PREFIX, EMPTY_CHART_FILTER, selectCharts, type ChartMeta } from '@/lib/chart-view';
import { clearStaffSession } from '@/lib/staff-session';
import { ChartBoard } from './chart-board';

const items = [
  { id: 'lab', title: 'Lab tests', category: 'Laboratory', activity: 'Investigations', score: 12, content: <p>Laboratory totals</p> },
  { id: 'medication', title: 'Medication chart', category: 'Medication', activity: 'Treatment', score: 3, content: <p>Recorded doses</p> },
];
beforeEach(() => {
  localStorage.clear();
  localStorage.setItem('user', JSON.stringify({ id: 'user-a', clinicId: 'clinic-a', role: 'NURSE' }));
});
afterEach(() => { cleanup(); vi.restoreAllMocks(); });

describe('personal chart pins and filters', () => {
  it('keeps the first filter selection and resets it immediately when the user changes', () => {
    const view = render(<ChartBoard scope="test" items={items} />);
    fireEvent.click(screen.getByRole('checkbox', { name: 'Pinned only' }));
    expect(screen.getByRole('checkbox', { name: 'Pinned only' })).toBeChecked();
    expect(screen.getByText(/No charts match these filters/)).toBeVisible();
    localStorage.setItem('user', JSON.stringify({ id: 'user-b', clinicId: 'clinic-a', role: 'NURSE' }));
    view.rerender(<ChartBoard scope="test" items={items} />);
    expect(screen.getByRole('checkbox', { name: 'Pinned only' })).not.toBeChecked();
    expect(screen.getByText('Laboratory totals')).toBeVisible();
  });

  it('pins a chart first, persists it after reopening, and does not write clinical data', () => {
    const fetcher = vi.spyOn(globalThis, 'fetch');
    const first = render(<ChartBoard scope="test" items={items} />);
    fireEvent.click(screen.getByRole('button', { name: 'Pin Medication chart' }));
    expect(document.querySelector('[data-chart-id]')?.getAttribute('data-chart-id')).toBe('medication');
    expect(screen.getByRole('button', { name: 'Unpin Medication chart' })).toHaveAttribute('aria-pressed', 'true');
    first.unmount();
    render(<ChartBoard scope="test" items={items} />);
    expect(screen.getByRole('button', { name: 'Unpin Medication chart' })).toBeVisible();
    expect(fetcher).not.toHaveBeenCalled();
  });

  it('keeps pins through signing out while isolating them by user and facility', () => {
    const view = render(<ChartBoard scope="test" items={items} />);
    fireEvent.click(screen.getByRole('button', { name: 'Pin Lab tests' }));
    clearStaffSession();
    expect(Object.keys(localStorage).some((key) => key.startsWith(CHART_PINS_PREFIX))).toBe(true);
    localStorage.setItem('user', JSON.stringify({ id: 'user-b', clinicId: 'clinic-a' }));
    view.rerender(<ChartBoard scope="test" items={items} />);
    expect(screen.getByRole('button', { name: 'Pin Lab tests' })).toHaveAttribute('aria-pressed', 'false');
    localStorage.setItem('user', JSON.stringify({ id: 'user-a', clinicId: 'clinic-b' }));
    view.rerender(<ChartBoard scope="test" items={items} />);
    expect(screen.getByRole('button', { name: 'Pin Lab tests' })).toHaveAttribute('aria-pressed', 'false');
    localStorage.setItem('user', JSON.stringify({ id: 'user-a', clinicId: 'clinic-a' }));
    view.rerender(<ChartBoard scope="test" items={items} />);
    expect(screen.getByRole('button', { name: 'Unpin Lab tests' })).toBeVisible();
  });

  it('combines pinned-only, activity and category filters, with a clear reset', () => {
    render(<ChartBoard scope="test" items={items} />);
    fireEvent.click(screen.getByRole('button', { name: 'Pin Lab tests' }));
    fireEvent.click(screen.getByLabelText('Pinned only'));
    expect(screen.queryByText('Recorded doses')).not.toBeInTheDocument();
    fireEvent.change(screen.getByLabelText('Category'), { target: { value: 'Medication' } });
    expect(screen.getByText(/No charts match/)).toBeVisible();
    fireEvent.click(screen.getByRole('button', { name: 'Reset chart filters' }));
    fireEvent.change(screen.getByLabelText('Activity'), { target: { value: 'Treatment' } });
    expect(screen.getByText('Recorded doses')).toBeVisible();
    expect(screen.queryByText('Laboratory totals')).not.toBeInTheDocument();
  });

  it('explains a storage failure instead of claiming the pin was saved', () => {
    render(<ChartBoard scope="test" items={items} />);
    vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => { throw new DOMException('Storage full', 'QuotaExceededError'); });
    fireEvent.click(screen.getByRole('button', { name: 'Pin Lab tests' }));
    expect(screen.getByRole('alert')).toHaveTextContent('This pin could not be saved');
    expect(screen.getByRole('button', { name: 'Pin Lab tests' })).toHaveAttribute('aria-pressed', 'false');
  });

  it('filters clinical categories and dates by East Africa day without inventing dates', () => {
    const charts: ChartMeta[] = [
      { id: 'before', title: 'Before midnight', category: 'Observation', at: '2026-12-03T20:59:00Z' },
      { id: 'after', title: 'After midnight', category: ['Observation', 'Laboratory'], activity: ['Vitals', 'Investigation'], at: '2026-12-03T21:01:00Z' },
      { id: 'unknown', title: 'Not dated', category: 'Observation' },
    ];
    const filter = { ...EMPTY_CHART_FILTER, from: '2026-12-04', to: '2026-12-04', category: 'Laboratory', activity: 'Investigation' };
    expect(selectCharts(charts, (chart) => chart, filter, new Set()).map((chart) => chart.id)).toEqual(['after']);
    expect(selectCharts(charts, (chart) => chart, { ...EMPTY_CHART_FILTER, sort: 'oldest' }, new Set()).map((chart) => chart.id)).toEqual(['before', 'after', 'unknown']);
  });

  it('sorts by recorded activity while keeping report totals untouched', () => {
    render(<ChartBoard scope="test" items={items} />);
    fireEvent.click(screen.getByRole('button', { name: 'Pin Medication chart' }));
    fireEvent.change(screen.getByLabelText('Sort charts'), { target: { value: 'activity' } });
    expect(document.querySelector('[data-chart-id]')?.getAttribute('data-chart-id')).toBe('lab');
    expect(items.map((item) => item.score)).toEqual([12, 3]);
  });
});
