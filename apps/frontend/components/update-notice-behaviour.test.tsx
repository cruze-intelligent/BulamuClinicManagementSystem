import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, render, screen } from '@testing-library/react';
import { UpdateNotice } from './update-notice';
import { StaffNoticeDetails, StaffNoticesProvider, useStaffNotice } from './staff-notices';

beforeEach(() => {
  vi.useFakeTimers();
  sessionStorage.clear();
  vi.spyOn(navigator, 'onLine', 'get').mockReturnValue(true);
  vi.spyOn(document, 'visibilityState', 'get').mockReturnValue('visible');
});
afterEach(() => { cleanup(); vi.useRealTimers(); vi.restoreAllMocks(); vi.unstubAllGlobals(); });

const response = (release: string) => ({ ok: true, json: async () => ({ release }) });

function RoutineWarning() {
  useStaffNotice('offline', 'Connection issue', 'Check internet access.');
  return null;
}

describe('persistent update guidance', () => {
  it('announces a release over a routine warning and keeps refresh controls in staff Notifications', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => response('new-release')));
    await act(async () => {
      render(
        <StaffNoticesProvider scope="clinic:staff">
          <RoutineWarning />
          <UpdateNotice runningRelease="old-release" />
          <StaffNoticeDetails />
        </StaffNoticesProvider>,
      );
    });
    expect(screen.getByRole('status')).toHaveTextContent('Bulamu has been updated');
    expect(screen.getByRole('status')).not.toHaveTextContent('Connection issue');
    await act(async () => { await vi.advanceTimersByTimeAsync(10_000); });
    expect(screen.queryByRole('status')).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Refresh now' })).toBeVisible();
    expect(screen.getByText(/Save your current work/)).toHaveTextContent('Do not clear site data');
    expect(screen.getByText('Check internet access.')).toBeVisible();
  });

  it('checks on opening and keeps the notice visible with save, refresh and reopen guidance', async () => {
    const fetcher = vi.fn(async () => response('new-release'));
    vi.stubGlobal('fetch', fetcher);
    await act(async () => { render(<UpdateNotice runningRelease="old-release" />); });
    expect(fetcher).toHaveBeenCalledTimes(1);
    expect(screen.getByRole('status')).toHaveTextContent('Save your current work');
    expect(screen.getByRole('status')).toHaveTextContent('close all Bulamu tabs');
    expect(screen.getByRole('status')).toHaveTextContent('Do not clear site data');
    expect(screen.getByRole('status')).toHaveTextContent('apologise');
    expect(screen.getByRole('button', { name: 'Refresh now' })).toBeVisible();
    expect(screen.queryByRole('button', { name: 'Later' })).toBeNull();
    expect(screen.getByRole('status')).toHaveClass('print:hidden');
    await act(async () => { await vi.advanceTimersByTimeAsync(60_000); });
    expect(fetcher).toHaveBeenCalledTimes(2);
    expect(screen.getByRole('status')).toBeVisible();
  });

  it('detects a subsequent deploy on the next minute while the current page stays open', async () => {
    const fetcher = vi.fn().mockResolvedValueOnce(response('current')).mockResolvedValue(response('next'));
    vi.stubGlobal('fetch', fetcher);
    await act(async () => { render(<UpdateNotice runningRelease="current" />); });
    expect(screen.queryByRole('status')).toBeNull();
    await act(async () => { await vi.advanceTimersByTimeAsync(60_000); });
    expect(screen.getByRole('status')).toHaveTextContent('Bulamu has been updated');
  });

  it.each(['focus', 'online', 'pageshow', 'visibilitychange'])('checks when the user returns through %s', async (event) => {
    const fetcher = vi.fn().mockResolvedValueOnce(response('current')).mockResolvedValue(response('next'));
    vi.stubGlobal('fetch', fetcher);
    await act(async () => { render(<UpdateNotice runningRelease="current" />); });
    await act(async () => { (event === 'visibilitychange' ? document : window).dispatchEvent(new Event(event)); });
    expect(fetcher).toHaveBeenCalledTimes(2);
    expect(screen.getByRole('status')).toBeVisible();
  });

  it('recovers after a timed out check without overlapping requests', async () => {
    const fetcher = vi.fn().mockImplementationOnce((_url: string, init: RequestInit) => new Promise((_resolve, reject) => {
      init.signal!.addEventListener('abort', () => reject(new Error('aborted')));
    })).mockResolvedValue(response('next'));
    vi.stubGlobal('fetch', fetcher);
    await act(async () => { render(<UpdateNotice runningRelease="current" />); });
    await act(async () => { window.dispatchEvent(new Event('focus')); });
    expect(fetcher).toHaveBeenCalledTimes(1);
    await act(async () => { await vi.advanceTimersByTimeAsync(10_000); });
    await act(async () => { window.dispatchEvent(new Event('online')); });
    expect(fetcher).toHaveBeenCalledTimes(2);
    expect(screen.getByRole('status')).toBeVisible();
  });

  it('waits while offline and detects the deployment on reconnect', async () => {
    const online = vi.spyOn(navigator, 'onLine', 'get').mockReturnValue(false);
    const fetcher = vi.fn(async () => response('next'));
    vi.stubGlobal('fetch', fetcher);
    await act(async () => { render(<UpdateNotice runningRelease="current" />); });
    expect(fetcher).not.toHaveBeenCalled();
    online.mockReturnValue(true);
    await act(async () => { window.dispatchEvent(new Event('online')); });
    expect(screen.getByRole('status')).toBeVisible();
  });

  it('shows recovery guidance immediately for a stale script and cleans up on unmount', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => response('current')));
    const view = await act(async () => render(<UpdateNotice runningRelease="current" />));
    act(() => { window.dispatchEvent(new ErrorEvent('error', { error: new Error('ChunkLoadError: Loading chunk 22 failed') })); });
    expect(screen.getByRole('status')).toBeVisible();
    view.unmount();
    expect(vi.getTimerCount()).toBe(0);
  });
});
