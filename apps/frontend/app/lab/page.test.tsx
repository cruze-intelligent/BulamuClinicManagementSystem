import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import type { LocalLabTest } from '@/lib/local-first';

const state = vi.hoisted(() => ({ tests: [] as LocalLabTest[], changed: () => {}, canVerify: false }));
vi.mock('@/lib/useAuth', () => ({ useAuth: () => ({ user: { name: 'Lab User', canVerifyLab: state.canVerify }, hasRole: (...roles: string[]) => roles.includes('LAB_TECH') }) }));
vi.mock('@/lib/local-first', () => ({
  listLocalLabTests: async () => state.tests,
  listLocalPatients: async () => [],
  getCurrentClinicId: () => 'test-clinic',
  getCurrentUser: () => ({ id: 'lab-user', name: 'Lab User', clinicId: 'test-clinic' }),
  subscribeToLocalChanges: (fn: () => void) => { state.changed = fn; return () => {}; },
  cacheLabTests: async (tests: LocalLabTest[]) => { state.tests = tests; state.changed(); },
  createLabTestOffline: vi.fn(),
}));

import LabPage from './page';

const cbc = (overrides: Partial<LocalLabTest> = {}): LocalLabTest => ({
  id: 'cbc-1', patientId: 'patient-1', testName: 'Complete blood count (CBC)', results: '', status: 'PENDING',
  orderedBy: 'Test Doctor', createdAt: '2026-12-01T07:00:00Z', updatedAt: '2026-12-01T07:00:00Z', syncStatus: 'synced',
  patient: { name: 'Test Patient', phone: '', sex: 'FEMALE', dateOfBirth: '1981-01-01' }, ...overrides,
});

beforeEach(() => { state.canVerify = false; localStorage.clear(); vi.stubGlobal('fetch', vi.fn(() => new Promise(() => {}))); });
afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

describe('CBC entry and correction screens', () => {
  it('uses patient details received after the cached card first rendered when opening result entry', async () => {
    state.tests = [cbc({ patient: { name: 'Cached Patient', phone: '' } })];
    render(<LabPage />);
    await screen.findByText('Cached Patient');
    state.tests = [cbc({ patient: { name: 'Latest Patient', phone: '', sex: 'FEMALE', dateOfBirth: '1981-01-01' } })];
    await act(async () => { state.changed(); });
    await screen.findByText('Latest Patient');
    fireEvent.click(screen.getByRole('button', { name: /Enter result/ }));
    expect(screen.getByRole('textbox', { name: 'RBC lowest normal' })).toHaveValue('3.8');
    expect(screen.getByRole('textbox', { name: 'RBC highest normal' })).toHaveValue('5.1');
    expect(screen.getByRole('textbox', { name: 'HGB lowest normal' })).toHaveValue('11.5');
  });

  it('corrects the latest saved result instead of stale values from an earlier device copy', async () => {
    state.tests = [cbc({ status: 'COMPLETED', results: 'RBC: 4.2', values: [{ name: 'RBC', value: '4.2', low: null, high: null }] })];
    render(<LabPage />);
    fireEvent.click(screen.getByRole('button', { name: /^Awaiting verification/ }));
    await screen.findByText('Test Patient');
    state.tests = [cbc({ status: 'COMPLETED', results: 'RBC: 4.8', values: [{ name: 'RBC', value: '4.8', low: 3.6, high: 5.2 }] })];
    await act(async () => { state.changed(); });
    await screen.findByText('4.8');
    fireEvent.click(screen.getByRole('button', { name: /Correct|Edit result and references/ }));
    expect(screen.getByRole('textbox', { name: 'RBC lowest normal' })).toHaveValue('3.6');
    expect(screen.getByRole('textbox', { name: 'RBC highest normal' })).toHaveValue('5.2');
    expect(screen.getByRole('textbox', { name: 'RBC result' })).toHaveValue('4.8');
  });

  it('saves edits to an empty RBC reference and shows them when reopening the result', async () => {
    state.tests = [cbc({ status: 'COMPLETED', results: 'RBC: 4.8', values: [{ name: 'RBC', value: '4.8', low: null, high: null }] })];
    render(<LabPage />);
    fireEvent.click(screen.getByRole('button', { name: /^Awaiting verification/ }));
    await screen.findByText(/Reference ranges are blank for RBC/);
    fireEvent.click(screen.getByRole('button', { name: 'Edit result and references' }));
    fireEvent.change(screen.getByRole('textbox', { name: 'RBC lowest normal' }), { target: { value: '3.65' } });
    fireEvent.change(screen.getByRole('textbox', { name: 'RBC highest normal' }), { target: { value: '5.15' } });
    const fetcher = vi.fn(async (_url: string, options: RequestInit) => {
      const body = JSON.parse(options.body as string);
      return { ok: true, json: async () => ({ success: true, test: { ...state.tests[0], ...body } }) };
    });
    vi.stubGlobal('fetch', fetcher);
    fireEvent.click(screen.getByRole('button', { name: 'Save result' }));
    await screen.findByText('3.65 - 5.15');
    expect(JSON.parse(fetcher.mock.calls[0][1].body as string).values[0]).toMatchObject({ name: 'RBC', value: '4.8', low: 3.65, high: 5.15 });
    fireEvent.click(screen.getByRole('button', { name: 'Edit result and references' }));
    expect(screen.getByRole('textbox', { name: 'RBC lowest normal' })).toHaveValue('3.65');
  });

  it('keeps an open draft intact when the device receives newer patient details', async () => {
    state.tests = [cbc()];
    render(<LabPage />);
    fireEvent.click(await screen.findByRole('button', { name: 'Enter result' }));
    fireEvent.change(screen.getByRole('textbox', { name: 'RBC lowest normal' }), { target: { value: '3.45' } });
    state.tests = [cbc({ patient: { name: 'Updated Patient', phone: '', sex: 'MALE', dateOfBirth: '1981-01-01' } })];
    await act(async () => { state.changed(); });
    await screen.findByText('Updated Patient');
    expect(screen.getByRole('textbox', { name: 'RBC lowest normal' })).toHaveValue('3.45');
  });

  it('fills an older male CBC only when staff ask, keeping custom ranges and research rows', async () => {
    state.tests = [cbc({ status: 'COMPLETED', results: 'RBC: 5.11', patient: { name: 'Test Patient', phone: '', sex: 'MALE' }, values: [
      { name: 'RBC', value: '5.11', low: null, high: null },
      { name: 'HGB', value: '18.4', low: 12.8, high: 17.2 },
      { name: '*GLR', value: '1.35', low: null, high: null },
    ] })];
    render(<LabPage />);
    fireEvent.click(screen.getByRole('button', { name: /^Awaiting verification/ }));
    fireEvent.click(await screen.findByRole('button', { name: 'Edit result and references' }));
    expect(screen.getByLabelText('RBC lowest normal')).toHaveValue('');
    fireEvent.click(screen.getByRole('button', { name: 'Fill empty references from template' }));
    expect(screen.getByLabelText('RBC lowest normal')).toHaveValue('4.3');
    expect(screen.getByLabelText('RBC highest normal')).toHaveValue('5.8');
    expect(screen.getByLabelText('RBC result')).toHaveValue('5.11');
    expect(screen.getByLabelText('HGB lowest normal')).toHaveValue('12.8');
    expect(screen.getByLabelText('HGB highest normal')).toHaveValue('17.2');
    expect(screen.getByLabelText('*GLR result')).toHaveValue('1.35');
    expect(screen.queryByLabelText('*GLR lowest normal')).toBeNull();
  });

  it('explains why verified references are locked for a lab user without amendment permission', async () => {
    state.tests = [cbc({ status: 'COMPLETED', results: 'RBC: 4.8', verifiedAt: '2026-12-01T08:00:00Z', values: [{ name: 'RBC', value: '4.8', low: null, high: null }] })];
    render(<LabPage />);
    fireEvent.click(screen.getByRole('button', { name: /^Verified/ }));
    expect(await screen.findByText(/authorised lab supervisor can amend/)).toBeVisible();
    expect(screen.queryByRole('button', { name: 'Amend result and references' })).toBeNull();
  });

  it('lets an authorised supervisor amend empty RBC references with a recorded reason', async () => {
    state.canVerify = true;
    state.tests = [cbc({ status: 'COMPLETED', results: 'RBC: 4.8', verifiedAt: '2026-12-01T08:00:00Z', values: [{ name: 'RBC', value: '4.8', low: null, high: null }] })];
    render(<LabPage />);
    fireEvent.click(screen.getByRole('button', { name: /^Verified/ }));
    fireEvent.click(await screen.findByRole('button', { name: 'Amend result and references' }));
    expect(screen.getByRole('textbox', { name: 'RBC lowest normal' })).toBeEnabled();
    expect(screen.getByRole('textbox', { name: 'RBC highest normal' })).toBeEnabled();
    expect(screen.getByRole('textbox', { name: 'Why is it being amended?' })).toBeRequired();
  });
});
