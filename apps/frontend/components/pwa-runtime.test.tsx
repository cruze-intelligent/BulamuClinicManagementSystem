import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { SyncPushError } from '@/lib/local-first';
import { PwaRuntime } from './pwa-runtime';
import { StaffNoticeDetails, StaffNoticesProvider } from './staff-notices';

const queue = vi.hoisted(() => ({ pending: 1, push: vi.fn(), pull: vi.fn() }));
vi.mock('@/lib/local-first', async (original) => ({
  ...await original<typeof import('@/lib/local-first')>(),
  countPendingMutations: async () => queue.pending,
  flushSyncQueue: queue.push,
  getCurrentClinicId: () => 'clinic-a',
  listRejectedChanges: () => [],
  pullSyncUpdates: queue.pull,
  subscribeToLocalChanges: () => () => {},
}));

let online = true;
beforeEach(() => {
  vi.useFakeTimers();
  online = true;
  vi.spyOn(navigator, 'onLine', 'get').mockImplementation(() => online);
  vi.spyOn(document, 'visibilityState', 'get').mockReturnValue('visible');
  vi.spyOn(console, 'error').mockImplementation(() => {});
  localStorage.clear();
  sessionStorage.clear();
  localStorage.setItem('user', JSON.stringify({ id: 'nurse-a', role: 'NURSE', clinicId: 'clinic-a' }));
  localStorage.setItem('token', 'session-a');
  queue.pending = 1;
  queue.push.mockReset().mockImplementation(async () => { queue.pending = 0; return { synced: 1, pending: 0 }; });
  queue.pull.mockReset().mockResolvedValue({ ok: true });
});
afterEach(() => { cleanup(); vi.useRealTimers(); vi.restoreAllMocks(); vi.unstubAllGlobals(); });
const settle = async () => { await act(async () => {}); };
const mount = (showWidget = true) => render(
  <StaffNoticesProvider scope={showWidget ? 'clinic-a:nurse-a' : null}>
    <PwaRuntime showWidget={showWidget} />
    <StaffNoticeDetails />
  </StaffNoticesProvider>,
);

describe('automatic sync recovery', () => {
  it('briefly shows a non-blocking warning and keeps the connection guidance in Notifications', async () => {
    const serviceWorker = Object.assign(new EventTarget(), { ready: Promise.resolve({ active: { postMessage: vi.fn() } }) });
    vi.stubGlobal('navigator', { onLine: true, serviceWorker });
    mount();
    await settle();
    await act(async () => { serviceWorker.dispatchEvent(new MessageEvent('message', { data: { type: 'BULAMU_CONNECTION_FALLBACK' } })); });
    expect(screen.getByRole('status')).toHaveTextContent('Connection issue');
    expect(screen.getByRole('status')).toHaveClass('pointer-events-none');
    expect(screen.getByText(/Other websites may still work/)).toHaveTextContent('Keep saved work and site data');
    await act(async () => { await vi.advanceTimersByTimeAsync(9_999); });
    expect(screen.getByRole('status')).toBeVisible();
    await act(async () => { await vi.advanceTimersByTimeAsync(1); });
    expect(screen.queryByRole('status')).not.toBeInTheDocument();
    expect(screen.getByText(/Other websites may still work/)).toBeVisible();
    await act(async () => { serviceWorker.dispatchEvent(new MessageEvent('message', { data: { type: 'BULAMU_CONNECTION_FALLBACK' } })); });
    expect(screen.queryByRole('status')).not.toBeInTheDocument();
    expect((await serviceWorker.ready).active.postMessage).toHaveBeenCalledWith({ type: 'BULAMU_CONNECTION_STATUS' });
  });

  it('sends work immediately when the device reconnects', async () => {
    online = false;
    mount();
    await settle();
    expect(queue.push).not.toHaveBeenCalled();
    online = true;
    fireEvent(window, new Event('online'));
    await settle();
    expect(queue.push).toHaveBeenCalledTimes(1);
    expect(screen.getByText('Synced')).toBeVisible();
  });

  it('retries a temporary failure promptly without repeating the full facility download', async () => {
    queue.push.mockRejectedValueOnce(new TypeError('Connection unavailable'));
    render(<PwaRuntime />);
    await settle();
    expect(screen.getByText('Connection issue')).toBeVisible();
    await act(async () => { await vi.advanceTimersByTimeAsync(30_000); });
    expect(queue.push).toHaveBeenCalledTimes(2);
    expect(queue.pull).toHaveBeenCalledTimes(1);
    expect(screen.getByText('Synced')).toBeVisible();
  });

  it.each(['focus', 'pageshow', 'visibilitychange'])('checks again on %s without waiting for the two-minute timer', async (event) => {
    render(<PwaRuntime />);
    await settle();
    queue.pending = 1;
    fireEvent(event === 'visibilitychange' ? document : window, new Event(event));
    await act(async () => { await vi.advanceTimersByTimeAsync(200); });
    expect(queue.push).toHaveBeenCalledTimes(2);
    expect(screen.getByText('Synced')).toBeVisible();
  });

  it('does not lose a reconnect event while an earlier request is still running', async () => {
    let finish!: (value: { synced: number; pending: number }) => void;
    queue.push.mockImplementationOnce(() => new Promise((resolve) => { finish = resolve; }));
    render(<PwaRuntime />);
    await settle();
    fireEvent(window, new Event('online'));
    await act(async () => { finish({ synced: 0, pending: 1 }); });
    expect(queue.push).toHaveBeenCalledTimes(2);
    expect(screen.getByText('Synced')).toBeVisible();
  });

  it('explains unacknowledged work even when downloading updates succeeds', async () => {
    queue.push.mockResolvedValue({ synced: 0, pending: 1, deferredReason: 'dependency' });
    mount();
    await settle();
    expect(screen.getByText(/waiting for their patient or visit/)).toBeVisible();
    expect(screen.queryByText('Synced')).not.toBeInTheDocument();
  });

  it('shows a sign-in explanation for a rejected upload instead of blaming the connection', async () => {
    queue.push.mockRejectedValue(new SyncPushError(401, 'Sign in again to send saved changes. Unsynced work remains on this device.'));
    mount();
    await settle();
    expect(screen.getByText(/Sign in again to send saved changes/)).toBeVisible();
    expect(queue.pending).toBe(1);
  });

  it('does not upload facility work from public pages or a platform-administrator session', async () => {
    online = false;
    const view = mount(false);
    await settle();
    expect(queue.push).not.toHaveBeenCalled();
    expect(screen.queryByRole('status')).not.toBeInTheDocument();
    expect(screen.queryByText(/Check Wi-Fi or mobile data/)).not.toBeInTheDocument();
    view.unmount();
    online = true;
    localStorage.setItem('user', JSON.stringify({ role: 'SUPER_ADMIN' }));
    render(<PwaRuntime />);
    await settle();
    expect(queue.push).not.toHaveBeenCalled();
    expect(queue.pull).not.toHaveBeenCalled();
  });
});
