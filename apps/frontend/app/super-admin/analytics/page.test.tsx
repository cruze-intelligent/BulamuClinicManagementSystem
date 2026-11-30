import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { systemReport } from '@/test-fixtures/system-report';

vi.mock('next/navigation', () => ({ useRouter: () => ({ replace: vi.fn() }) }));
vi.mock('@/lib/useAuth', () => ({ useAuth: () => ({ user: { role: 'SUPER_ADMIN' }, hasRole: () => true }) }));

import AnalyticsPage from './page';

afterEach(() => { cleanup(); vi.unstubAllGlobals(); localStorage.clear(); });

const staff = { id: 'staff-1', name: 'Test Nurse', email: 'nurse@example.test', role: 'NURSE', isActive: true, lastLoginAt: null, lastSeenAt: null, activeDaysLast30: 1, clinic: { id: 'clinic-1', name: 'Test Clinic', facilityCode: 'TEST' } };

describe('independent super-admin sections', () => {
  it('shows system health even when platform analytics fails', async () => {
    vi.stubGlobal('fetch', vi.fn(async (url: string) => {
      if (url.endsWith('/super-admin/system')) return { ok: true, json: async () => ({ success: true, system: systemReport }) };
      throw new Error('Analytics unavailable');
    }));
    render(<AnalyticsPage />);
    fireEvent.click(screen.getByRole('tab', { name: /^System/ }));
    expect(await screen.findByText('Database response')).toBeVisible();
    expect(screen.getByText('Email delivery')).toBeVisible();
  });

  it('shows the staff directory even when platform analytics fails', async () => {
    vi.stubGlobal('fetch', vi.fn(async (url: string) => {
      if (url.includes('/super-admin/users?')) return { ok: true, json: async () => ({ success: true, users: [staff], total: 1 }) };
      if (url.endsWith('/super-admin/system')) return { ok: true, json: async () => ({ success: true, system: systemReport }) };
      throw new Error('Analytics unavailable');
    }));
    render(<AnalyticsPage />);
    fireEvent.click(screen.getByRole('tab', { name: 'Users' }));
    expect(await screen.findByText('Test Nurse')).toBeVisible();
  });

  it('shows staff request failures and recovers using Refresh', async () => {
    let failStaff = true;
    vi.stubGlobal('fetch', vi.fn(async (url: string) => {
      if (!url.includes('/super-admin/users?')) throw new Error('Analytics unavailable');
      if (failStaff) return { ok: false, json: async () => ({ error: 'Staff temporarily unavailable' }) };
      return { ok: true, json: async () => ({ success: true, users: [staff], total: 1 }) };
    }));
    render(<AnalyticsPage />);
    fireEvent.click(screen.getByRole('tab', { name: 'Users' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('Staff temporarily unavailable');
    expect(screen.queryByText('No staff match.')).toBeNull();
    failStaff = false;
    fireEvent.click(screen.getByRole('button', { name: 'Refresh' }));
    expect(await screen.findByText('Test Nurse')).toBeVisible();
    expect(screen.queryByRole('alert')).toBeNull();
  });
});
