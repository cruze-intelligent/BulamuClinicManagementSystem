import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { API_READ_TIMEOUT_MS, checkBackendConnection, fetchPageRead, isApiAddress, TIMEOUT_MESSAGE, SERVICE_MESSAGE } from './api-connection';
import { requestDeadline } from './request-deadline';
import { signInRequest } from './sign-in-request';
import { USER_WARNING_EVENT } from './user-warnings';

beforeEach(() => { vi.useFakeTimers(); vi.stubEnv('NEXT_PUBLIC_API_URL', 'https://api.example.test'); vi.spyOn(navigator, 'onLine', 'get').mockReturnValue(true); });
afterEach(() => { vi.useRealTimers(); vi.restoreAllMocks(); vi.unstubAllEnvs(); });
const hanging = (_url: RequestInfo | URL, init?: RequestInit) => new Promise<Response>((_resolve, reject) => init?.signal?.addEventListener('abort', () => reject(init.signal?.reason ?? new DOMException('Aborted', 'AbortError'))));

describe('connection recovery on supported browsers', () => {
  it('provides cancellable deadlines without the newer static AbortSignal API', async () => {
    vi.spyOn(AbortSignal, 'timeout').mockImplementation(() => { throw new Error('Not supported by this Safari'); });
    const deadline = requestDeadline(100);
    await vi.advanceTimersByTimeAsync(100);
    expect(deadline.signal.aborted).toBe(true);
    expect(deadline.signal.reason.name).toBe('TimeoutError');
    const completed = requestDeadline(100);
    completed.dispose();
    await vi.advanceTimersByTimeAsync(100);
    expect(completed.signal.aborted).toBe(false);
  });

  it('bounds a stuck page read and tells the user why while retaining local work', async () => {
    const warning = vi.fn(); window.addEventListener(USER_WARNING_EVENT, warning);
    localStorage.setItem('bulamu:draft:verification', 'keep this');
    const result = fetchPageRead(hanging, 'https://api.example.test/patients');
    const rejection = expect(result).rejects.toThrow(TIMEOUT_MESSAGE);
    await vi.advanceTimersByTimeAsync(API_READ_TIMEOUT_MS);
    await rejection;
    expect(warning.mock.calls[0][0].detail).toBe(TIMEOUT_MESSAGE);
    expect(localStorage.getItem('bulamu:draft:verification')).toBe('keep this');
    window.removeEventListener(USER_WARNING_EVENT, warning);
    localStorage.removeItem('bulamu:draft:verification');
  });

  it('does not alter write requests or replace caller cancellation signals', async () => {
    const fetcher = vi.fn(async () => new Response('{}'));
    const write = { method: 'POST', body: 'clinical write' };
    await fetchPageRead(fetcher, 'https://api.example.test/consultations', write);
    expect(fetcher).toHaveBeenLastCalledWith('https://api.example.test/consultations', write);
    const init = { signal: new AbortController().signal };
    await fetchPageRead(fetcher, 'https://api.example.test/patients', init);
    expect(fetcher).toHaveBeenLastCalledWith('https://api.example.test/patients', init);
    expect(vi.getTimerCount()).toBe(0);
  });

  it('warns about a server failure while leaving the HTTP response available to the page', async () => {
    const warning = vi.fn(); window.addEventListener(USER_WARNING_EVENT, warning);
    const response = new Response('Service unavailable', { status: 503 });
    expect(await fetchPageRead(async () => response, '/patients')).toBe(response);
    expect(warning.mock.calls[0][0].detail).toBe(SERVICE_MESSAGE);
    expect(vi.getTimerCount()).toBe(0);
    window.removeEventListener(USER_WARNING_EVENT, warning);
  });

  it('scopes request handling to the exact API origin and path', () => {
    expect(isApiAddress('https://api.example.test/patients', 'https://api.example.test')).toBe(true);
    expect(isApiAddress('https://api.example.test.evil.test/patients', 'https://api.example.test')).toBe(false);
    expect(isApiAddress('https://api.example.test/elsewhere', 'https://api.example.test/service')).toBe(false);
  });

  it('checks the actual service and database rather than trusting the online indicator', async () => {
    expect(await checkBackendConnection(async () => Response.json({ status: 'ok', database: 'ok' }))).toBe('ready');
    expect(await checkBackendConnection(async () => new Response('Unavailable', { status: 503 }))).toBe('starting');
    expect(await checkBackendConnection(async () => Response.json({ status: 'ok', database: 'error' }))).toBe('starting');
    expect(await checkBackendConnection(async () => { throw new TypeError('Load failed'); })).toBe('unreachable');
    vi.spyOn(navigator, 'onLine', 'get').mockReturnValue(false);
    const fetcher = vi.fn(); expect(await checkBackendConnection(fetcher)).toBe('offline'); expect(fetcher).not.toHaveBeenCalled();
  });

  it('limits a connection check on a hanging network', async () => {
    const result = checkBackendConnection(hanging);
    await vi.advanceTimersByTimeAsync(12_000);
    expect(await result).toBe('unreachable');
  });

  it('retries a Safari-style interrupted sign-in once within the caller deadline', async () => {
    const fetcher = vi.fn().mockRejectedValueOnce(new TypeError('Load failed')).mockResolvedValueOnce(Response.json({ success: true }));
    const init = { method: 'POST', signal: new AbortController().signal, body: 'fictional credentials' };
    const result = signInRequest('https://api.example.test/auth/login', init, fetcher);
    await vi.advanceTimersByTimeAsync(750);
    expect((await result).ok).toBe(true);
    expect(fetcher).toHaveBeenCalledTimes(2);
    expect(fetcher).toHaveBeenLastCalledWith('https://api.example.test/auth/login', init);
  });

  it('does not retry a refused sign-in or keep retrying a broken connection', async () => {
    const refused = vi.fn(async () => new Response('{}', { status: 401 }));
    await signInRequest('/auth/login', {}, refused);
    expect(refused).toHaveBeenCalledTimes(1);
    const unavailable = vi.fn(async () => { throw new TypeError('Load failed'); });
    const result = signInRequest('/auth/login', {}, unavailable);
    const rejected = expect(result).rejects.toThrow('Load failed');
    await vi.advanceTimersByTimeAsync(750); await rejected;
    expect(unavailable).toHaveBeenCalledTimes(2);
  });

  it('stops a sign-in retry when the caller cancels', async () => {
    const controller = new AbortController();
    const fetcher = vi.fn(async () => { throw new TypeError('Load failed'); });
    const result = signInRequest('/auth/login', { signal: controller.signal }, fetcher);
    const rejected = expect(result).rejects.toMatchObject({ name: 'AbortError' });
    await vi.advanceTimersByTimeAsync(1); controller.abort(); await rejected;
    expect(fetcher).toHaveBeenCalledTimes(1);
  });
});
