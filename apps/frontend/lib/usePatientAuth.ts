import { authStorage } from '@/lib/session-storage';
// Keep patient keys separate from staff keys, both on the live site and
// inside the tab-local role preview.
const TOKEN_KEY = 'patientToken';
const ACCOUNT_KEY = 'patientAccount';

export type PatientAccount = {
  portableId: string;
  email: string;
  phone: string;
};

export function usePatientAuth() {
  if (typeof window === 'undefined') return { token: null, account: null as PatientAccount | null };

  const token = authStorage().getItem(TOKEN_KEY);
  const account = JSON.parse(authStorage().getItem(ACCOUNT_KEY) || 'null') as PatientAccount | null;

  return { token, account };
}

export function savePatientSession(token: string, account: PatientAccount) {
  authStorage().setItem(TOKEN_KEY, token);
  authStorage().setItem(ACCOUNT_KEY, JSON.stringify(account));
}

export function clearPatientSession() {
  authStorage().removeItem(TOKEN_KEY);
  authStorage().removeItem(ACCOUNT_KEY);
}
