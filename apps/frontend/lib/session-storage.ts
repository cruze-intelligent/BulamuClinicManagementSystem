const PREVIEW_ROLE = 'bulamu:role-preview';
const SESSION_KEYS = ['token', 'user', 'patientToken', 'patientAccount'] as const;
let leavingPreview = false;

export function previewRole(): string | null {
  try { return sessionStorage.getItem(PREVIEW_ROLE); }
  catch { return null; }
}

export function inRolePreview(): boolean {
  return leavingPreview || !!previewRole();
}

/** A preview is tab-local. An empty preview token must never fall back to a live token. */
export function authStorage(): Storage {
  return inRolePreview() ? sessionStorage : localStorage;
}

export function clearRolePreview() {
  for (const key of SESSION_KEYS) sessionStorage.removeItem(key);
  sessionStorage.removeItem(PREVIEW_ROLE);
}

export function saveRolePreview(role: string, token: string, account: object) {
  clearRolePreview();
  const patient = role === 'PATIENT';
  sessionStorage.setItem(patient ? 'patientToken' : 'token', token);
  sessionStorage.setItem(patient ? 'patientAccount' : 'user', JSON.stringify(account));
  sessionStorage.setItem(PREVIEW_ROLE, role);
}

export function exitRolePreview() {
  leavingPreview = true;
  clearRolePreview();
  // Reload rather than leave queries and the open IndexedDB instance from the
  // demo page running under the real operator's session.
  window.location.replace('/super-admin/demos/');
}
