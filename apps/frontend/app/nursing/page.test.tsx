import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';

vi.mock('@/lib/useAuth', () => ({ useAuth: () => ({ hasRole: () => true }) }));

import NursingPage from './page';

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  localStorage.clear();
});

describe('the nursing medication chart', () => {
  it('keeps admitted patients visible and lets nursing open a patient when there are no active orders yet', async () => {
    localStorage.setItem('token', 'nurse-token');
    const admission = {
      id: 'admission-1', bed: 'B2', ward: { name: 'Female Ward' },
      patient: { id: 'patient-1', name: 'Achieng Mary', allergies: 'No known allergies' },
    };
    vi.stubGlobal('fetch', vi.fn(async (url: string) => url.endsWith('/nursing/medications')
      ? { ok: true, json: async () => ({ success: true, orders: [] }) }
      : { ok: true, json: async () => ({ success: true, admissions: [admission] }) }));

    render(<NursingPage />);

    const patient = await screen.findByRole('button', { name: /Achieng Mary/ });
    expect(screen.getByRole('region', { name: 'Inpatients' })).toBeTruthy();
    expect(screen.getByText('No active inpatient medication orders')).toBeTruthy();
    fireEvent.click(patient);
    expect(await screen.findByText('This patient has no active medication prescriptions.')).toBeTruthy();
  });

  it('shows prescribed medication and its treatment chart after opening the patient', async () => {
    localStorage.setItem('token', 'nurse-token');
    const admission = {
      id: 'admission-1', bed: 'B2', ward: { name: 'Female Ward' },
      patient: { id: 'patient-1', name: 'Achieng Mary', allergies: 'No known allergies' },
    };
    const order = {
      id: 'order-1', medication: 'Amoxicillin', strength: '500 mg', dose: '1 capsule', route: 'oral',
      frequency: 'Every 8 hours', duration: '5 days', instructions: 'Give after food', prescribedByName: 'Dr Namata',
      administrationCount: 0, stockMedicine: null, admission, administrations: [],
    };
    vi.stubGlobal('fetch', vi.fn(async (url: string) => url.endsWith('/nursing/medications')
      ? { ok: true, json: async () => ({ success: true, orders: [order] }) }
      : { ok: true, json: async () => ({ success: true, admissions: [admission] }) }));

    render(<NursingPage />);

    const patient = await screen.findByRole('button', { name: /Achieng Mary/ });
    expect(screen.queryByText('Amoxicillin')).toBeNull();
    fireEvent.click(patient);
    expect(await screen.findByText('Amoxicillin · 500 mg')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Record treatment' }));
    expect(await screen.findByRole('dialog', { name: 'Record treatment' })).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Save treatment' })).toBeTruthy();
  });
});
