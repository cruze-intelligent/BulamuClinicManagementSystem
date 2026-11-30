export const USER_WARNING_EVENT = 'bulamu:user-warning';

/** Ask the persistent app shell to show an actionable warning from this page. */
export function notifyUserWarning(message: string) {
  if (typeof window === 'undefined') return;
  window.dispatchEvent(new CustomEvent(USER_WARNING_EVENT, { detail: message }));
}
