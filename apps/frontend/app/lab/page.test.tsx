import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { writeDraft } from '@/lib/drafts';
import type { LocalLabTest } from '@/lib/local-first';

const state = vi.hoisted(() => ({ tests: [] as LocalLabTest[], changed: () => {}, canVerify: false, role: 'LAB_TECH' }));
vi.mock('@/lib/useAuth', () => ({ useAuth: () => ({ user: { name: 'Lab User', clinicId: 'test-clinic', canVerifyLab: state.canVerify }, hasRole: (...roles: string[]) => roles.includes(state.role) }) }));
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

beforeEach(() => { state.canVerify = false; state.role = 'LAB_TECH'; localStorage.clear(); vi.stubGlobal('fetch', vi.fn(() => new Promise(() => {}))); });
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

describe('facility lab unit defaults', () => {
  const tt3 = 'Total T3 (TT3)';
  const tt4 = 'Total T4 (TT4)';
  const tft = 'Thyroid function tests (TFTs)';
  const response = (data: object) => ({ ok: true, json: async () => ({ success: true, ...data }) });

  it('lets an administrator save the supplied interval, without relabelling an open result', async () => {
    state.role = 'ADMIN';
    state.tests = [cbc({ testName: tft })];
    const fetcher = vi.fn(async (url: string, options: RequestInit) => {
      if (options.method === 'PUT') return response({ preference: { ...JSON.parse(options.body as string), parameter: tt3 } });
      if (url.endsWith('/unit-defaults')) return response({ defaults: [] });
      return response({ tests: state.tests });
    });
    vi.stubGlobal('fetch', fetcher);
    render(<LabPage />);
    fireEvent.click(await screen.findByRole('button', { name: 'Enter result' }));
    fireEvent.change(screen.getByLabelText(`${tt3} result`), { target: { value: '2.23' } });
    fireEvent.click(screen.getByRole('button', { name: 'Facility lab units' }));
    fireEvent.change(await screen.findByLabelText('Default unit'), { target: { value: 'ng/mL' } });
    fireEvent.click(screen.getByRole('button', { name: /Use supplied TT3 interval \(0\.90–1\.90 ng\/mL\)/ }));
    fireEvent.click(screen.getByRole('button', { name: 'Save facility default' }));
    await screen.findByText(`Facility default saved for ${tt3}.`);
    const request = fetcher.mock.calls.find(([, opts]) => opts.method === 'PUT');
    expect(JSON.parse(request![1].body as string)).toEqual({ unit: 'ng/mL', low: 0.9, high: 1.9 });
    expect(screen.getByLabelText(`${tt3} result`)).toHaveValue('2.23');
    expect(screen.getByLabelText(`${tt3} unit`)).toHaveValue('nmol/L');
    expect(screen.getByLabelText(`${tt3} unit`)).toBeDisabled();
    fireEvent.click(screen.getByRole('button', { name: /^Cancel$/ }));
    fireEvent.click(screen.getByRole('button', { name: 'Enter result' }));
    expect(screen.getByLabelText(`${tt3} unit`)).toHaveValue('ng/mL');
    expect(screen.getByLabelText(`${tt3} lowest normal`)).toHaveValue('0.9');
    fireEvent.change(screen.getByLabelText(`${tt3} unit`), { target: { value: 'nmol/L' } });
    expect(screen.getByLabelText(`${tt3} lowest normal`)).toHaveValue('');
    expect(screen.getByLabelText(`${tt3} highest normal`)).toHaveValue('');
  });

  it('reopens a measured result with its original unit and bounds after a facility default changes', async () => {
    state.tests = [cbc({
      testName: tft, status: 'COMPLETED', results: 'TT3: 2.23 nmol/L',
      values: [{ name: tt3, value: '2.23', unit: 'nmol/L', low: 1.4, high: 3 }],
    })];
    vi.stubGlobal('fetch', vi.fn(async (url: string) => url.endsWith('/unit-defaults')
      ? response({ defaults: [{ parameter: tt3, unit: 'ng/mL', low: 0.9, high: 1.9 }] })
      : response({ tests: state.tests })));
    render(<LabPage />);
    fireEvent.click(screen.getByRole('button', { name: /^Awaiting verification/ }));
    fireEvent.click(await screen.findByRole('button', { name: 'Edit result and references' }));
    await waitFor(() => expect(screen.queryByText(/Facility defaults are not loaded/)).not.toBeInTheDocument());
    expect(screen.getByLabelText(`${tt3} unit`)).toHaveValue('nmol/L');
    expect(screen.getByLabelText(`${tt3} lowest normal`)).toHaveValue('1.4');
    expect(screen.getByLabelText(`${tt3} highest normal`)).toHaveValue('3');
    expect(screen.queryByRole('button', { name: 'Facility lab units' })).not.toBeInTheDocument();
  });

  it('sets a TT4 analyser preset and opens it on the Total row without changing Free T4', async () => {
    state.role = 'ADMIN';
    state.tests = [cbc({ testName: tft })];
    const fetcher = vi.fn(async (url: string, options: RequestInit) => {
      if (options.method === 'PUT') return response({ preference: { ...JSON.parse(options.body as string), parameter: tt4 } });
      if (url.endsWith('/unit-defaults')) return response({ defaults: [] });
      return response({ tests: state.tests });
    });
    vi.stubGlobal('fetch', fetcher);
    render(<LabPage />);
    fireEvent.click(screen.getByRole('button', { name: 'Facility lab units' }));
    fireEvent.change(await screen.findByLabelText('Parameter'), { target: { value: tt4 } });
    fireEvent.change(screen.getByLabelText('Default unit'), { target: { value: 'nmol/L' } });
    fireEvent.click(screen.getByRole('button', { name: 'Use supplied TT4 interval (70.00–185.0 nmol/L)' }));
    expect(screen.getByLabelText('Adult low')).toHaveValue(70);
    expect(screen.getByLabelText('Adult high')).toHaveValue(185);
    fireEvent.change(screen.getByLabelText('Default unit'), { target: { value: 'ug/dL' } });
    expect(screen.getByLabelText('Adult high')).toHaveValue(null);
    fireEvent.click(screen.getByRole('button', { name: 'Use supplied TT4 interval (5.40–14.40 ug/dL)' }));
    fireEvent.click(screen.getByRole('button', { name: 'Save facility default' }));
    await screen.findByText(`Facility default saved for ${tt4}.`);
    const request = fetcher.mock.calls.find(([, options]) => options.method === 'PUT');
    expect(request?.[0]).toContain(encodeURIComponent(tt4));
    expect(JSON.parse(request![1].body as string)).toEqual({ unit: 'ug/dL', low: 5.4, high: 14.4 });
    fireEvent.click(screen.getByRole('button', { name: 'Enter result' }));
    expect(screen.getByLabelText(`${tt4} unit`)).toHaveValue('ug/dL');
    expect(screen.getByLabelText(`${tt4} highest normal`)).toHaveValue('14.4');
    expect(screen.getByLabelText('Free T4 unit')).toHaveValue('pmol/L');
    expect(screen.getByText(/Use the Total T3 and Total T4 rows/)).toBeVisible();
  });

  it('keeps a pre-existing free-text TT3 result editable', async () => {
    state.tests = [cbc({ testName: tt3, status: 'COMPLETED', results: 'TT3: 2.23 nmol/L' })];
    render(<LabPage />);
    fireEvent.click(screen.getByRole('button', { name: /^Awaiting verification/ }));
    fireEvent.click(await screen.findByRole('button', { name: 'Edit result and references' }));
    expect(screen.getByRole('textbox', { name: /^Result$/ })).toHaveValue('TT3: 2.23 nmol/L');
  });

  it('adds a blank TT4 row to an older thyroid draft without changing the recorded TT3 entry', async () => {
    const test = cbc({ testName: tft });
    state.tests = [test];
    localStorage.setItem('user', JSON.stringify({ id: 'lab-user' }));
    const savedAt = writeDraft('lab-result', test.id, {
      mode: 'enter', results: '', comment: '', reason: '',
      values: [{ name: tt3, value: '1.2', unit: 'ng/mL', low: 0.9, high: 1.9 }],
    });
    expect(savedAt).not.toBeNull();
    render(<LabPage />);
    expect(await screen.findByLabelText(`${tt4} result`, {}, { timeout: 5000 })).toHaveValue('');
    expect(screen.getByLabelText(`${tt3} result`)).toHaveValue('1.2');
    expect(screen.getByLabelText(`${tt3} unit`)).toHaveValue('ng/mL');
    expect(screen.getByLabelText(`${tt3} highest normal`)).toHaveValue('1.9');
  });
});
