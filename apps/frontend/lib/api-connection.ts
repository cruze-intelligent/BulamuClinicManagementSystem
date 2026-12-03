import { notifyUserWarning } from './user-warnings';

export const API_READ_TIMEOUT_MS = 90_000;
export const CONNECTION_MESSAGE = "Your internet may be working, but this device could not reach Bulamu's service. Retry, or try another network if this continues. Keep site data and unsynced work on this device.";
export const SERVICE_MESSAGE = 'Bulamu is temporarily unavailable or restarting. Please retry shortly. Saved work on this device is kept.';
export const TIMEOUT_MESSAGE = 'Bulamu took too long to respond. The service may be starting or the connection may be unstable. Please retry. Do not clear site data.';

export function isApiAddress(input: RequestInfo | URL, apiUrl: string): boolean {
  try {
    const target = new URL(typeof input === 'string' ? input : input instanceof URL ? input.href : input.url, window.location.href);
    const base = new URL(apiUrl, window.location.href);
    const path = base.pathname.replace(/\/$/, '');
    return target.origin === base.origin && (target.pathname === path || target.pathname.startsWith(`${path}/`));
  } catch { return false; }
}

/** Bound page reads without retrying or timing out clinical writes behind the caller's back. */
export async function fetchPageRead(fetcher: typeof fetch, input: RequestInfo | URL, init?: RequestInit): Promise<Response> {
  const method = (init?.method ?? (input instanceof Request ? input.method : 'GET')).toUpperCase();
  const signal = init?.signal ?? (input instanceof Request ? input.signal : undefined);
  if (method !== 'GET' || signal) return fetcher(input, init);
  const controller = new AbortController();
  let timedOut = false;
  const timer = setTimeout(() => { timedOut = true; controller.abort(); }, API_READ_TIMEOUT_MS);
  try {
    const response = await fetcher(input, { ...init, signal: controller.signal });
    if (response.status >= 500) notifyUserWarning(SERVICE_MESSAGE);
    return response;
  } catch (error) {
    const message = timedOut ? TIMEOUT_MESSAGE : CONNECTION_MESSAGE;
    notifyUserWarning(message);
    if (timedOut) throw new Error(message);
    throw error;
  } finally { clearTimeout(timer); }
}

export type ConnectionCheck = 'ready' | 'starting' | 'unreachable' | 'offline';
export async function checkBackendConnection(fetcher: typeof fetch = fetch): Promise<ConnectionCheck> {
  if (!navigator.onLine) return 'offline';
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 12_000);
  try {
    const response = await fetcher(`${process.env.NEXT_PUBLIC_API_URL}/health/connection`, { cache: 'no-store', signal: controller.signal });
    if (!response.ok) return 'starting';
    const health = await response.json();
    return health.status === 'ok' && health.database === 'ok' ? 'ready' : 'starting';
  } catch { return 'unreachable'; }
  finally { clearTimeout(timer); }
}
