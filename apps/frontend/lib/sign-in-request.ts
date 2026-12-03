/** Retry one interrupted sign-in, never a refused password or a clinical write. */
export async function signInRequest(url: string, init: RequestInit, fetcher: typeof fetch = fetch): Promise<Response> {
  try { return await fetcher(url, init); }
  catch (error) {
    const networkError = error instanceof TypeError || error instanceof DOMException && error.name === 'NetworkError';
    if (!networkError || init.signal?.aborted || !navigator.onLine) throw error;
    await new Promise<void>((resolve, reject) => {
      const cancel = () => { clearTimeout(timer); reject(new DOMException('Sign-in cancelled', 'AbortError')); };
      const timer = setTimeout(() => { init.signal?.removeEventListener('abort', cancel); resolve(); }, 750);
      init.signal?.addEventListener('abort', cancel, { once: true });
    });
    return fetcher(url, init);
  }
}
