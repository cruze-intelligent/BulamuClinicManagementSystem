import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { systemReport } from '@/test-fixtures/system-report';

const auth = vi.hoisted(() => ({ operator: true }));
vi.mock('@/lib/useAuth', () => ({ useAuth: () => ({ hasRole: () => auth.operator }) }));

import { SystemHealthPanel } from './system-health-panel';

const goodResponse = (system = systemReport) => ({ ok: true, json: async () => ({ success: true, system }) });

beforeEach(() => { auth.operator = true; localStorage.setItem('token', 'operator-test-token'); });
afterEach(() => { cleanup(); auth.operator = true; vi.useRealTimers(); vi.unstubAllGlobals(); localStorage.clear(); });

describe('system health', () => {
  it('loads all health sections independently with operator authentication', async () => {
    const fetcher = vi.fn(async () => goodResponse());
    vi.stubGlobal('fetch', fetcher);
    render(<SystemHealthPanel />);
    expect(screen.getByRole('status')).toHaveTextContent('Checking system health');
    expect(await screen.findByText('Database response')).toBeVisible();
    for (const title of ['Server uptime', 'Memory in use', 'Documents stored', 'Integrations and configuration', 'Email delivery']) {
      expect(screen.getByText(title)).toBeVisible();
    }
    expect(screen.getByRole('heading', { name: 'API activity' })).toBeVisible();
    expect(screen.getByRole('heading', { name: 'Database', exact: true })).toBeVisible();
    expect(fetcher).toHaveBeenCalledExactlyOnceWith(expect.stringMatching(/\/super-admin\/system$/), expect.objectContaining({
      headers: { Authorization: 'Bearer operator-test-token' }, cache: 'no-store', signal: expect.any(AbortSignal),
    }));
  });

  it('keeps health readings, email tests and sample tools visible when graph filters hide every graph', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => goodResponse()));
    render(<SystemHealthPanel />);
    await screen.findByText('Database response');
    const graphs = screen.getByRole('group', { name: 'Filter system charts' });
    fireEvent.click(within(graphs).getByRole('checkbox', { name: 'Pinned only' }));
    expect(screen.getByText('No charts match these filters. Reset the filters to see all charts.')).toBeVisible();
    expect(screen.getByText('Database response')).toBeVisible();
    expect(screen.getByRole('button', { name: 'Send test email' })).toBeEnabled();
    expect(screen.getByRole('button', { name: 'Send sample documents' })).toBeEnabled();
    expect(screen.getByRole('button', { name: 'Send sample emails' })).toBeEnabled();
    fireEvent.click(within(graphs).getByRole('button', { name: 'Reset chart filters' }));
    expect(screen.getByRole('heading', { name: 'Busiest endpoints' })).toBeVisible();
  });

  it('makes failures visible and recovers when the operator retries', async () => {
    vi.stubGlobal('fetch', vi.fn()
      .mockResolvedValueOnce({ ok: false, json: async () => ({ error: 'Database temporarily unavailable' }) })
      .mockResolvedValueOnce(goodResponse()));
    render(<SystemHealthPanel />);
    expect(await screen.findByRole('alert')).toHaveTextContent('Database temporarily unavailable');
    fireEvent.click(screen.getByRole('button', { name: 'Retry system health' }));
    expect(await screen.findByText('Database response')).toBeVisible();
    expect(screen.queryByRole('alert')).toBeNull();
  });

  it('keeps the last successful readings with a stale-data warning after a failed refresh', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValueOnce(goodResponse()).mockRejectedValueOnce(new Error('Connection lost')));
    render(<SystemHealthPanel />);
    await screen.findByText('Database response');
    fireEvent.click(screen.getByRole('button', { name: 'Refresh system health' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('Showing the last successful check');
    expect(screen.getByText('25 ms')).toBeVisible();
    expect(screen.getByRole('button', { name: 'Retry system health' })).toBeEnabled();
  });

  it('shows a useful error for a non-JSON server response', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => ({ ok: false, json: async () => { throw new SyntaxError('Unexpected HTML'); } })));
    render(<SystemHealthPanel />);
    expect(await screen.findByRole('alert')).toHaveTextContent('Could not load system health. Please try again.');
  });

  it('bounds an unresponsive request and offers retry', async () => {
    vi.useFakeTimers();
    vi.stubGlobal('fetch', vi.fn((_url, options: RequestInit) => new Promise((_resolve, reject) => {
      options.signal?.addEventListener('abort', () => reject(new Error('aborted')));
    })));
    render(<SystemHealthPanel />);
    await act(async () => { await vi.advanceTimersByTimeAsync(30_000); });
    expect(screen.getByRole('alert')).toHaveTextContent('timed out');
    expect(screen.getByRole('button', { name: 'Retry system health' })).toBeEnabled();
  });

  it('refreshes email delivery status and preserves the test-email action', async () => {
    const updated = { ...systemReport, mail: { ...systemReport.mail, operatorInbox: 'updated@example.test' } };
    const fetcher = vi.fn()
      .mockResolvedValueOnce(goodResponse())
      .mockResolvedValueOnce(goodResponse(updated))
      .mockResolvedValueOnce({ ok: true, json: async () => ({ result: { sent: true }, mail: updated.mail }) });
    vi.stubGlobal('fetch', fetcher);
    render(<SystemHealthPanel />);
    await screen.findAllByText('operator@example.test');
    fireEvent.click(screen.getByRole('button', { name: 'Refresh system health' }));
    expect((await screen.findAllByText('updated@example.test'))[0]).toBeVisible();
    fireEvent.click(screen.getByRole('button', { name: 'Send test email' }));
    expect(await screen.findByText(/Test email handed to the mail server/)).toBeVisible();
    expect(fetcher).toHaveBeenLastCalledWith(expect.stringMatching(/\/super-admin\/system\/test-email$/), expect.objectContaining({ method: 'POST' }));
  });

  it('does not expose health data or request it for other roles', () => {
    auth.operator = false;
    const fetcher = vi.fn();
    vi.stubGlobal('fetch', fetcher);
    render(<SystemHealthPanel />);
    expect(screen.queryByRole('region', { name: 'System health' })).toBeNull();
    expect(fetcher).not.toHaveBeenCalled();
  });

  it('preserves sample-document and sample-email sending from System Health', async () => {
    const fetcher = vi.fn().mockResolvedValueOnce(goodResponse())
      .mockResolvedValueOnce({ ok: true, json: async () => ({ result: { sent: true }, documents: ['invoice', 'prescription'] }) })
      .mockResolvedValueOnce({ ok: true, json: async () => ({ sent: 4, total: 4 }) });
    vi.stubGlobal('fetch', fetcher);
    render(<SystemHealthPanel />);
    await screen.findByText('Database response');
    fireEvent.click(screen.getByRole('button', { name: 'Send sample documents' }));
    expect(await screen.findByText('2 sample documents sent to operator@example.test.')).toBeVisible();
    expect(fetcher).toHaveBeenLastCalledWith(expect.stringMatching(/\/super-admin\/system\/sample-documents$/), expect.objectContaining({ method: 'POST', headers: { Authorization: 'Bearer operator-test-token' } }));
    fireEvent.click(screen.getByRole('button', { name: 'Send sample emails' }));
    expect(await screen.findByText('4 sample emails sent to operator@example.test, one per message.')).toBeVisible();
    expect(fetcher).toHaveBeenLastCalledWith(expect.stringMatching(/\/super-admin\/system\/sample-emails$/), expect.objectContaining({ method: 'POST' }));
  });

  it('keeps sample tools available when the health summary fails', async () => {
    const fetcher = vi.fn().mockRejectedValue(new Error('Health temporarily unavailable'));
    vi.stubGlobal('fetch', fetcher);
    render(<SystemHealthPanel />);
    await screen.findByRole('alert');
    expect(screen.getByRole('button', { name: 'Send sample documents' })).toBeEnabled();
    expect(screen.getByRole('button', { name: 'Send sample emails' })).toBeEnabled();
    expect(fetcher).toHaveBeenCalledTimes(1);
  });
});
