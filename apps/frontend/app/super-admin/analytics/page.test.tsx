import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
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

it('filters unused facilities, confirms changes inline and reloads the facility list', async () => {
  const unused = {
    id: 'unused-1', name: 'Unused Clinic', facilityCode: 'UNUSED', facilityType: 'CLINIC', district: null,
    engagement: 'NEVER_USED', lastActivityAt: null, eligibleForUnusedCleanup: true, suspended: false,
    staffAccounts: 1, activeStaffInPeriod: 0, patients: 0, newPatientsInPeriod: 0, consultationsInPeriod: 0, subscription: null,
  };
  const used = { ...unused, id: 'used-1', name: 'Used Clinic', engagement: 'DORMANT', eligibleForUnusedCleanup: false };
  let facilities = [unused, used];
  const fetchMock = vi.fn(async (_url: string, init?: RequestInit) => {
    if (init?.method === 'PATCH') facilities = [{ ...unused, suspended: true, staffAccounts: 0 }, used];
    if (init?.method === 'DELETE') facilities = [used];
    return { ok: true, json: async () => ({ success: true, analytics: { headline: { facilities: {} }, facilities } }) };
  });
  vi.stubGlobal('fetch', fetchMock);
  render(<AnalyticsPage />);
  fireEvent.click(screen.getByRole('tab', { name: 'Facilities' }));
  expect(await screen.findByRole('button', { name: 'Used Clinic' })).toBeVisible();
  expect(screen.queryByRole('button', { name: 'Delete Used Clinic' })).not.toBeInTheDocument();
  fireEvent.change(screen.getByLabelText('Filter by engagement'), { target: { value: 'UNUSED_CLEANUP' } });
  expect(screen.queryByRole('button', { name: 'Used Clinic' })).not.toBeInTheDocument();

  fireEvent.click(screen.getByRole('button', { name: 'Suspend Unused Clinic' }));
  fireEvent.click(screen.getByRole('button', { name: 'Confirm suspension' }));
  expect(await screen.findByText('Unused Clinic was suspended.')).toBeVisible();
  await waitFor(() => expect(screen.queryByRole('button', { name: 'Suspend Unused Clinic' })).not.toBeInTheDocument());
  expect(fetchMock).toHaveBeenCalledWith(expect.stringMatching(/\/clinics\/unused-1\/status$/), expect.objectContaining({
    method: 'PATCH', body: JSON.stringify({ onlyIfUnused: true, isActive: false }),
  }));

  fireEvent.click(screen.getByRole('button', { name: 'Delete Unused Clinic' }));
  expect(screen.getByRole('button', { name: 'Confirm deletion' })).toBeDisabled();
  fireEvent.change(screen.getByLabelText('Type the exact facility name to confirm'), { target: { value: 'Unused Clinic' } });
  fireEvent.click(screen.getByLabelText('Email the facility administrator'));
  fireEvent.click(screen.getByRole('button', { name: 'Confirm deletion' }));
  expect(await screen.findByText('No facilities match.')).toBeVisible();
  expect(fetchMock).toHaveBeenCalledWith(expect.stringMatching(/\/clinics\/unused-1$/), expect.objectContaining({
    method: 'DELETE', body: JSON.stringify({ onlyIfUnused: true, confirmName: 'Unused Clinic', notifyFacility: false }),
  }));
});
