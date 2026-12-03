import { useEffect, useState } from 'react';
import { requestDeadline } from './request-deadline';

let warming: Promise<void> | null = null;

// The API runs on a hosting tier that puts it to sleep after ~15 minutes
// without traffic, and the first request afterwards can take up to a minute
// while it wakes. Pinging /health/connection as soon as a sign-in or registration
// page opens means the server - and its database - is usually awake by the time
// the form is submitted.
export function warmUpBackend() {
  const apiUrl = process.env.NEXT_PUBLIC_API_URL;
  if (!apiUrl || warming) return;
  const deadline = requestDeadline(90_000);
  warming = fetch(`${apiUrl}/health/connection`, { cache: 'no-store', signal: deadline.signal })
    .then(() => {}, () => {})
    .finally(() => { deadline.dispose(); warming = null; });
}

export function useWarmUpBackend() {
  useEffect(() => {
    warmUpBackend();
  }, []);
}

// True once a request has been in flight longer than delayMs - used to
// explain a slow first request instead of leaving a button silently spinning.
export function useSlowNotice(active: boolean, delayMs = 4000) {
  const [slow, setSlow] = useState(false);

  useEffect(() => {
    if (!active) {
      setSlow(false);
      return;
    }
    const timer = setTimeout(() => setSlow(true), delayMs);
    return () => clearTimeout(timer);
  }, [active, delayMs]);

  return slow;
}

export const SLOW_REQUEST_MESSAGE =
  'Connecting to Bulamu. The first sign-in after a quiet spell can take up to a minute - please keep this page open.';
