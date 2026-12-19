'use client';

import { authStorage } from '@/lib/session-storage';
import { useCallback, useEffect, useRef } from 'react';
import { NOTIFICATIONS_CHANGED_EVENT } from '@/lib/useUnreadNotifications';
import { useStaffNotices } from '@/components/staff-notices';

type Alert = { id: string; type: string; title: string; body: string; link: string | null; readAt: string | null; createdAt: string };

/** What pops up: results coming back to whoever asked, and new requests reaching the lab and imaging. */
export const POPPED_TYPES = new Set(['LAB_RESULT_AVAILABLE', 'LAB_RESULT_READY', 'IMAGING_REPORTED', 'LAB_TEST_ORDERED', 'IMAGING_REQUESTED']);
// This is mounted across the staff app; avoid a notifications-list query from
// every open tab every 45 seconds. Focus checks still make returning to the
// app feel current.
const CHECK_EVERY_MS = 2 * 60_000;
/** Older than this when the page opens, it is left to the notifications list. */
const FRESH_MS = 15 * 60 * 1000;
const SHOWN_KEY = 'bulamu:popped-notifications';

const readShown = (): string[] => {
  try {
    return JSON.parse(sessionStorage.getItem(SHOWN_KEY) || '[]');
  } catch {
    return [];
  }
};

/** The alerts to pop up now: unread, of a kind that pops, recent, and not popped before. */
export function alertsToPop(list: Alert[], shown: string[], now = Date.now()): Alert[] {
  return list.filter((n) => !n.readAt && POPPED_TYPES.has(n.type) && !shown.includes(n.id) && now - new Date(n.createdAt).getTime() < FRESH_MS);
}

/**
 * Announces new results and requests without exposing patient details in a
 * pop-up. The original notices and their links stay in Notifications.
 */
export function ResultAlerts() {
  const announce = useStaffNotices()?.announce;
  const busy = useRef(false);

  const check = useCallback(async () => {
    if (!announce || busy.current || !navigator.onLine || document.visibilityState !== 'visible') return;
    const token = authStorage().getItem('token');
    if (!token) return;
    busy.current = true;
    try {
      const res = await fetch(`${process.env.NEXT_PUBLIC_API_URL}/notifications?limit=15`, { headers: { Authorization: `Bearer ${token}` } });
      if (!res.ok) return;
      const data = await res.json();
      if (authStorage().getItem('token') !== token) return;
      const fresh = alertsToPop(data.notifications ?? [], readShown());
      if (!fresh.length) return;
      try {
        sessionStorage.setItem(SHOWN_KEY, JSON.stringify([...readShown(), ...fresh.map((n) => n.id)].slice(-100)));
      } catch {
        // Not remembered: at worst it pops up once more.
      }
      announce('New clinical notifications');
      window.dispatchEvent(new Event(NOTIFICATIONS_CHANGED_EVENT));
    } catch {
      // A missed check is harmless - the next one finds it.
    } finally {
      busy.current = false;
    }
  }, [announce]);

  useEffect(() => {
    void check();
    const timer = window.setInterval(() => void check(), CHECK_EVERY_MS);
    window.addEventListener('focus', check);
    return () => {
      window.clearInterval(timer);
      window.removeEventListener('focus', check);
    };
  }, [check]);

  return null;
}
