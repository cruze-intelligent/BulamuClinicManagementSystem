'use client';

import { useEffect, useState } from 'react';
import { useAuth } from '@/lib/useAuth';
import { useStaffNotice } from '@/components/staff-notices';
import {
  fetchSubscription, isLapsed, readSubscription, SUBSCRIPTION_CHANGE_EVENT, type SubscriptionSnapshot,
} from '@/lib/subscription-state';

function daysRemaining(dateIso: string): number {
  return Math.max(0, Math.ceil((new Date(dateIso).getTime() - Date.now()) / (24 * 60 * 60 * 1000)));
}

export function TrialBanner() {
  const { user, hasRole } = useAuth();
  const [subscription, setSubscription] = useState<SubscriptionSnapshot | null>(null);

  const signedIn = !!user;
  const role = user?.role;

  useEffect(() => {
    if (!signedIn || role === 'SUPER_ADMIN') return;
    // What this device last knew first (works offline), then the server's answer.
    setSubscription(readSubscription());
    fetchSubscription().catch(() => {});
    const changed = () => setSubscription(readSubscription());
    window.addEventListener(SUBSCRIPTION_CHANGE_EVENT, changed);
    return () => window.removeEventListener(SUBSCRIPTION_CHANGE_EVENT, changed);
  }, [signedIn, role]);

  const isAdmin = hasRole('ADMIN');
  const snapshot = signedIn && role !== 'SUPER_ADMIN' ? subscription : null;
  const lapsed = isLapsed(snapshot);
  const remaining = snapshot?.status === 'TRIALING' ? daysRemaining(snapshot.trialEndsAt) : null;
  const trialEnding = remaining !== null && remaining <= 3;
  useStaffNotice('subscription', lapsed ? 'Subscription ended' : 'Free trial ending', lapsed
    ? "You can still view existing records, but facility staff cannot save new changes until renewal. " + (isAdmin ? 'Renew from Billing.' : 'Ask your facility administrator to renew.')
    : trialEnding ? remaining + ' day(s) left in your free trial.' : null, isAdmin ? '/billing' : undefined);
  return null;
}
