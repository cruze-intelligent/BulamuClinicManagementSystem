// @vitest-environment node
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { runInNewContext } from 'node:vm';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const origin = 'https://bulamu.example.test';
const current = 'bulamu-shell-new';
const source = readFileSync(join(__dirname, '../public/sw.js'), 'utf8');
type WorkerEvent = { request: Request; respondWith: (value: Promise<Response>) => void; waitUntil: (value: Promise<unknown>) => void; data?: { type: string }; source?: { postMessage: (value: unknown) => void } };
const address = (input: string | Request) => new URL(typeof input === 'string' ? input : input.url, origin).href;
class MemoryCache {
  data = new Map<string, Response>();
  async match(input: string | Request, options?: { ignoreSearch?: boolean }) {
    const key = address(input);
    const found = options?.ignoreSearch
      ? [...this.data].find(([url]) => new URL(url).pathname === new URL(key).pathname)?.[1]
      : this.data.get(key);
    return found?.clone();
  }
  async put(input: string | Request, response: Response) { this.data.set(address(input), response.clone()); }
}
function worker(fetcher: typeof fetch) {
  const stores = new Map<string, MemoryCache>();
  const listeners = new Map<string, (event: WorkerEvent) => void>();
  const messages: unknown[] = [];
  const caches = {
    open: async (name: string) => { if (!stores.has(name)) stores.set(name, new MemoryCache()); return stores.get(name)!; },
    keys: async () => [...stores.keys()],
    delete: async (name: string) => stores.delete(name),
    match: async (input: string | Request) => { for (const cache of stores.values()) { const hit = await cache.match(input); if (hit) return hit; } return undefined; },
  };
  runInNewContext(source, { self: { location: new URL(`${origin}/sw.js?v=new`), addEventListener: (name: string, handler: (event: WorkerEvent) => void) => listeners.set(name, handler), skipWaiting: async () => {}, clients: { claim: async () => {}, matchAll: async () => [{ postMessage: (value: unknown) => messages.push(value) }] } }, caches, fetch: fetcher, URL, Response, AbortController, setTimeout, clearTimeout, Date });
  const dispatch = (name: string, path = '/', navigate = false) => {
    const request = new Request(new URL(path, origin));
    if (navigate) Object.defineProperty(request, 'mode', { value: 'navigate' });
    const pending: Promise<unknown>[] = [];
    let response: Promise<Response> | undefined;
    listeners.get(name)!({ request, respondWith: (value) => { response = value; }, waitUntil: (value) => { pending.push(value); } });
    return { response, finish: async () => { for (let index = 0; index < pending.length; index++) await pending[index]; } };
  };
  return { caches, dispatch, messages, listeners };
}
const html = (body: string) => new Response(body, { headers: { 'Content-Type': 'text/html' } });
beforeEach(() => vi.useFakeTimers());
afterEach(() => vi.useRealTimers());

describe('the offline shell on a connected but unreliable network', () => {
  it('opens the saved page on a 503 response and tells open windows why', async () => {
    const shell = worker(async () => new Response('Starting', { status: 503 }));
    await (await shell.caches.open(current)).put('/nursing/', html('Saved nursing page'));
    const event = shell.dispatch('fetch', '/nursing/?patient=fictional', true);
    expect(await (await event.response!).text()).toBe('Saved nursing page');
    await event.finish();
    expect(shell.messages).toContainEqual({ type: 'BULAMU_CONNECTION_FALLBACK' });
    const reply = vi.fn();
    shell.listeners.get('message')!({ request: new Request(origin), respondWith: () => {}, waitUntil: () => {}, data: { type: 'BULAMU_CONNECTION_STATUS' }, source: { postMessage: reply } });
    expect(reply).toHaveBeenCalledWith({ type: 'BULAMU_CONNECTION_FALLBACK' });
  });

  it('uses a saved page after three seconds without leaving an endless network request', async () => {
    const fetcher = vi.fn((_input: RequestInfo | URL, init?: RequestInit) => new Promise<Response>((_resolve, reject) => init?.signal?.addEventListener('abort', () => reject(new Error('Timed out')))));
    const shell = worker(fetcher);
    await (await shell.caches.open(current)).put('/patients/', html('Saved patients page'));
    const event = shell.dispatch('fetch', '/patients/', true);
    await vi.advanceTimersByTimeAsync(3000);
    expect(await (await event.response!).text()).toBe('Saved patients page');
    await vi.advanceTimersByTimeAsync(27000); await event.finish();
    expect(fetcher.mock.calls[0][1]?.signal?.aborted).toBe(true);
  });

  it('shows useful recovery text when the network hangs and there is no saved page', async () => {
    const shell = worker((_input, init) => new Promise((_resolve, reject) => init?.signal?.addEventListener('abort', () => reject(new Error('Load failed')))));
    const event = shell.dispatch('fetch', '/nursing/', true);
    await vi.advanceTimersByTimeAsync(30000);
    const response = await event.response!;
    expect(response.status).toBe(503);
    expect(await response.text()).toContain('keep site data and saved work');
    await event.finish();
  });

  it('prefers the current saved page over an older release', async () => {
    const shell = worker(async () => { throw new Error('Load failed'); });
    await (await shell.caches.open('bulamu-shell-old')).put('/nursing/', html('Old page'));
    await (await shell.caches.open(current)).put('/nursing/', html('Current page'));
    const event = shell.dispatch('fetch', '/nursing/', true);
    expect(await (await event.response!).text()).toBe('Current page'); await event.finish();
  });

  it('keeps the previous release for open pages and leaves unrelated caches alone', async () => {
    const shell = worker(fetch);
    for (const key of ['other-feature', 'bulamu-shell-ancient', 'bulamu-shell-previous', current]) await shell.caches.open(key);
    await shell.dispatch('activate').finish();
    expect(await shell.caches.keys()).toEqual(['other-feature', 'bulamu-shell-previous', current]);
  });

  it('does not serve or cache HTML disguised as a JavaScript asset', async () => {
    const fetcher = vi.fn(async () => new Response('export {}', { headers: { 'Content-Type': 'application/javascript' } }));
    const shell = worker(fetcher);
    const cache = await shell.caches.open(current);
    await cache.put('/_next/static/app.js', html('Temporary gateway error'));
    const event = shell.dispatch('fetch', '/_next/static/app.js');
    expect(await (await event.response!).text()).toBe('export {}');
    expect(fetcher).toHaveBeenCalledTimes(1);
    const broken = worker(async () => html('Temporary gateway error'));
    await expect(broken.dispatch('fetch', '/_next/static/app.js').response).rejects.toThrow('asset is unavailable');
    expect(await (await broken.caches.open(current)).match('/_next/static/app.js')).toBeUndefined();
  });

  it('reuses the matching saved page data when the router query changes', async () => {
    const shell = worker(async () => new Response('Starting', { status: 503 }));
    await (await shell.caches.open(current)).put('/__bulamu-page-data/nursing/index.txt', new Response('Saved component data', { headers: { 'Content-Type': 'text/x-component' } }));
    const event = shell.dispatch('fetch', '/nursing/index.txt?_rsc=another-build-request');
    expect(await (await event.response!).text()).toBe('Saved component data'); await event.finish();
  });

  it('never substitutes an HTML page for router component data or caches API data', async () => {
    const shell = worker(async () => html('Gateway page'));
    await (await shell.caches.open(current)).put('/nursing/index.txt?_rsc=bad', html('Wrong document'));
    const event = shell.dispatch('fetch', '/nursing/index.txt?_rsc=bad');
    expect((await event.response!).type).toBe('error'); await event.finish();
    expect(shell.dispatch('fetch', 'https://api.example.test/patients').response).toBeUndefined();
  });

  it('limits update downloads and precaches nursing, imaging, results and personal notes', async () => {
    let active = 0; let peak = 0; let scriptDownloads = 0;
    const shell = worker(async (input) => {
      const path = new URL(typeof input === 'string' ? input : input instanceof URL ? input.href : input.url, origin).pathname;
      active++; peak = Math.max(peak, active);
      await new Promise(resolve => setTimeout(resolve, 5)); active--;
      if (path.endsWith('.js')) { scriptDownloads++; return new Response('export {}', { headers: { 'Content-Type': 'application/javascript' } }); }
      if (path.endsWith('.txt')) return new Response('Page data', { headers: { 'Content-Type': 'text/plain' } });
      if (path.endsWith('/')) return html('<script src="/_next/static/shared.js"></script>');
      return new Response('{}', { headers: { 'Content-Type': 'application/json' } });
    });
    const install = shell.dispatch('install');
    await vi.runAllTimersAsync(); await install.finish();
    expect(peak).toBeLessThanOrEqual(3);
    expect(scriptDownloads).toBe(1);
    const cache = await shell.caches.open(current);
    for (const path of ['/nursing/', '/imaging/', '/results/', '/notes/']) {
      expect(await cache.match(path)).toBeDefined();
      expect(await cache.match(`/__bulamu-page-data${path}index.txt`)).toBeDefined();
    }
  });
});
