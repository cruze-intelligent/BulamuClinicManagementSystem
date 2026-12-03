import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { CONNECTION_MESSAGE, SERVICE_MESSAGE } from '@/lib/api-connection';
import { renderToString } from 'react-dom/server';

const router = vi.hoisted(() => ({ push: vi.fn(), replace: vi.fn() }));
vi.mock('next/navigation', () => ({ useRouter: () => router }));
vi.mock('@/lib/backend-warmup', () => ({ useWarmUpBackend: () => {}, useSlowNotice: () => false, SLOW_REQUEST_MESSAGE: 'Connecting to Bulamu' }));
import LoginPage from './page';
beforeEach(() => { localStorage.clear(); vi.spyOn(navigator, 'onLine', 'get').mockReturnValue(true); });
afterEach(() => { cleanup(); vi.useRealTimers(); vi.restoreAllMocks(); vi.unstubAllGlobals(); router.push.mockClear(); router.replace.mockClear(); });
function submit() {
  render(<LoginPage />);
  fireEvent.change(screen.getByLabelText('Email'), { target: { value: 'verification@example.test' } });
  fireEvent.change(screen.getByLabelText('Password'), { target: { value: 'fictional-password' } });
  fireEvent.submit(screen.getByRole('button', { name: 'Sign in' }).closest('form')!);
}

describe('staff sign-in connection guidance', () => {
  it('keeps server-rendered fields disabled until hydration can preserve typed input', () => {
    const html = renderToString(<LoginPage />);
    expect(html).toContain('Preparing secure sign-in');
    expect(html).toMatch(/id="email"[^>]*disabled=""/);
    expect(html).toMatch(/id="password"[^>]*disabled=""/);
  });

  it('reports blocked browser storage after an accepted sign-in without erasing drafts', async () => {
    localStorage.setItem('bulamu:draft:test', 'saved work');
    const original = Storage.prototype.setItem;
    vi.spyOn(Storage.prototype, 'setItem').mockImplementation(function(this: Storage, key: string, value: string) {
      if (key === 'user') throw new DOMException('Storage full', 'QuotaExceededError');
      return original.call(this, key, value);
    });
    vi.stubGlobal('fetch', vi.fn(async () => Response.json({ success: true, token: 'fictional-token', user: { id: 'fictional-user' } })));
    submit();
    expect(await screen.findByRole('alert')).toHaveTextContent('Bulamu accepted your sign-in');
    expect(screen.getByRole('alert')).toHaveTextContent('browser could not save your session');
    expect(screen.getByRole('alert')).not.toHaveTextContent(CONNECTION_MESSAGE);
    expect(localStorage.getItem('token')).toBeNull();
    expect(localStorage.getItem('bulamu:draft:test')).toBe('saved work');
    expect(router.push).not.toHaveBeenCalled();
  });

  it('explains a server restart and checks the service and database from this browser', async () => {
    const fetcher = vi.fn().mockResolvedValueOnce(new Response('<html>Starting</html>', { status: 503 }))
      .mockResolvedValueOnce(Response.json({ status: 'ok', database: 'ok' }));
    vi.stubGlobal('fetch', fetcher); submit();
    expect(await screen.findByRole('alert')).toHaveTextContent(SERVICE_MESSAGE);
    fireEvent.click(screen.getByRole('button', { name: 'Check Bulamu connection' }));
    expect(await screen.findByRole('status')).toHaveTextContent('database are reachable from this browser now');
    expect(fetcher).toHaveBeenCalledTimes(2);
    expect(router.push).not.toHaveBeenCalled();
  });

  it('shows an actionable network warning after a single Safari-style retry fails', async () => {
    vi.useFakeTimers();
    const fetcher = vi.fn(async () => { throw new TypeError('Load failed'); });
    vi.stubGlobal('fetch', fetcher); submit();
    await act(async () => { await vi.advanceTimersByTimeAsync(750); });
    expect(screen.getByRole('alert')).toHaveTextContent(CONNECTION_MESSAGE);
    expect(fetcher).toHaveBeenCalledTimes(2);
    expect(screen.getByRole('button', { name: 'Sign in' })).toBeEnabled();
  });

  it('does not retry a refused password or mislabel it as a connection fault', async () => {
    const fetcher = vi.fn(async () => Response.json({ success: false, error: 'Invalid credentials' }, { status: 401 }));
    vi.stubGlobal('fetch', fetcher); submit();
    expect(await screen.findByRole('alert')).toHaveTextContent('Invalid email or password');
    expect(fetcher).toHaveBeenCalledTimes(1);
    expect(screen.queryByRole('button', { name: 'Check Bulamu connection' })).toBeNull();
  });

  it('explains rate limits without retrying or suggesting that the password is wrong', async () => {
    const fetcher = vi.fn(async () => Response.json({ error: 'Rate limited' }, { status: 429 }));
    vi.stubGlobal('fetch', fetcher); submit();
    expect(await screen.findByRole('alert')).toHaveTextContent('Too many sign-in attempts');
    expect(fetcher).toHaveBeenCalledTimes(1);
  });

  it('ends a stuck sign-in at its deadline while preserving drafts', async () => {
    vi.useFakeTimers(); localStorage.setItem('bulamu:draft:test', 'saved work');
    vi.stubGlobal('fetch', vi.fn((_input, init: RequestInit) => new Promise((_resolve, reject) => init.signal?.addEventListener('abort', () => reject(new DOMException('Timed out', 'AbortError'))))));
    submit();
    await act(async () => { await vi.advanceTimersByTimeAsync(90_000); });
    expect(screen.getByRole('alert')).toHaveTextContent('took too long');
    expect(localStorage.getItem('bulamu:draft:test')).toBe('saved work');
    expect(screen.getByRole('button', { name: 'Sign in' })).toBeEnabled();
  });
});
