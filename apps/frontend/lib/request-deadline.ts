/** A cancellable timeout that also works on Safari versions without AbortSignal.timeout. */
export function requestDeadline(milliseconds: number) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(new DOMException('The request timed out', 'TimeoutError')), milliseconds);
  return { signal: controller.signal, dispose: () => clearTimeout(timer) };
}
