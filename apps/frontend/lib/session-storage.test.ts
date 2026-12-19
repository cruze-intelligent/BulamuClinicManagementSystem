import { afterEach, describe, expect, it } from 'vitest';
import { authStorage, previewRole, saveRolePreview } from './session-storage';
import { clearStaffSession, liveSessionUser } from './staff-session';
import { usePatientAuth } from './usePatientAuth';

afterEach(() => {
  localStorage.clear();
  sessionStorage.clear();
});

describe('role preview sessions', () => {
  it('starts and clears a demo session without modifying the real account or drafts', () => {
    localStorage.setItem('token', 'operator-token');
    localStorage.setItem('user', JSON.stringify({ role: 'SUPER_ADMIN' }));
    localStorage.setItem('bulamu:draft:existing', 'saved draft');

    saveRolePreview('NURSE', 'demo-nurse-token', { role: 'NURSE' });
    expect(previewRole()).toBe('NURSE');
    expect(authStorage().getItem('token')).toBe('demo-nurse-token');
    expect(liveSessionUser()).toEqual({ role: 'NURSE' });
    expect(localStorage.getItem('token')).toBe('operator-token');
    authStorage().removeItem('token');
    expect(liveSessionUser()).toBeNull();

    clearStaffSession();
    expect(previewRole()).toBeNull();
    expect(liveSessionUser()).toEqual({ role: 'SUPER_ADMIN' });
    expect(localStorage.getItem('bulamu:draft:existing')).toBe('saved draft');
  });

  it('uses only the demo patient account in a Patient Portal preview', () => {
    localStorage.setItem('token', 'operator-token');
    localStorage.setItem('patientToken', 'live-patient-token');
    saveRolePreview('DOCTOR', 'demo-doctor-token', { role: 'DOCTOR' });
    const patient = { portableId: 'DEMO', email: 'patient.operator@demo.bulamu.site', phone: '0700000000' };
    saveRolePreview('PATIENT', 'demo-patient-token', patient);

    expect(usePatientAuth()).toEqual({ token: 'demo-patient-token', account: patient });
    expect(authStorage().getItem('token')).toBeNull();
    expect(localStorage.getItem('token')).toBe('operator-token');
    expect(localStorage.getItem('patientToken')).toBe('live-patient-token');
  });
});
