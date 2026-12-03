import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';

vi.mock('@/lib/useAuth', () => ({ useAuth: () => ({ user: { id: 'nurse-a', clinicId: 'clinic-a' }, hasRole: () => true }) }));

import NursingPage from './page';

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  localStorage.clear();
});

describe('the nursing medication chart', () => {
  it('pins and filters patients and prescriptions without losing the treatment action', async () => {
    localStorage.setItem('token', 'nurse-token');
    const admissions = ['Female Ward', 'Male Ward'].map((name, index) => ({
      id: `admission-${index}`, admittedAt: '2026-12-01T10:00:00Z', bed: `B${index + 1}`, ward: { name },
      patient: { id: `patient-${index}`, name: `Verification Patient ${index}`, allergies: 'No known allergies' },
    }));
    const orders = admissions.map((admission, index) => ({
      id: `order-${index}`, medication: `Medication ${index}`, dose: '1 tablet', route: 'oral', frequency: 'Daily',
      createdAt: '2026-12-02T10:00:00Z', prescribedByName: 'Verification Doctor', administrationCount: index,
      stockMedicine: null, admission, administrations: [],
    }));
    vi.stubGlobal('fetch', vi.fn(async (url: string) => ({ ok: true, json: async () => url.endsWith('/nursing/medications')
      ? { success: true, orders } : { success: true, admissions } })));
    render(<NursingPage />);
    const patient = await screen.findByRole('button', { name: /Verification Patient 1/, expanded: false });
    fireEvent.click(screen.getByRole('button', { name: 'Pin Verification Patient 1 medication chart' }));
    const patients = screen.getByRole('group', { name: 'Filter patient charts' });
    fireEvent.click(within(patients).getByRole('checkbox', { name: 'Pinned only' }));
    expect(screen.queryByRole('button', { name: /Verification Patient 0/, expanded: false })).toBeNull();
    fireEvent.click(patient);
    fireEvent.click(screen.getByRole('button', { name: 'Pin Medication 1 prescription' }));
    const prescriptions = screen.getByRole('group', { name: 'Filter medication charts' });
    fireEvent.click(within(prescriptions).getByRole('checkbox', { name: 'Pinned only' }));
    expect(screen.getByRole('button', { name: 'Record treatment' })).toBeTruthy();
    fireEvent.change(within(prescriptions).getByLabelText('Category'), { target: { value: 'oral' } });
    fireEvent.click(screen.getByRole('button', { name: 'Record treatment' }));
    expect(screen.getByRole('dialog', { name: 'Record treatment' })).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
    fireEvent.click(within(patients).getByRole('button', { name: 'Reset chart filters' }));
    expect(screen.getByRole('button', { name: /Verification Patient 0/, expanded: false })).toBeTruthy();
    expect(JSON.stringify(Object.entries(localStorage))).toContain('order-1');
  });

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

    const patient = await screen.findByRole('button', { name: /Achieng Mary/, expanded: false });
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

    const patient = await screen.findByRole('button', { name: /Achieng Mary/, expanded: false });
    expect(screen.queryByText('Amoxicillin')).toBeNull();
    fireEvent.click(patient);
    expect(await screen.findByText('Amoxicillin · 500 mg')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Record treatment' }));
    expect(await screen.findByRole('dialog', { name: 'Record treatment' })).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Save treatment' })).toBeTruthy();
  });
});
