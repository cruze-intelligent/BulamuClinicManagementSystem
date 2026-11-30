import { describe, expect, it } from 'vitest';
import { menuFor } from './nav-items';

describe("each person's menu", () => {
  it('keeps every platform administration section accessible and system health restricted to the operator', () => {
    const operator = menuFor(['SUPER_ADMIN']);
    expect(operator.map((item) => item.path)).toEqual(expect.arrayContaining([
      '/super-admin', '/super-admin/analytics', '/super-admin/system', '/super-admin/finances',
      '/super-admin/demos', '/super-admin/messages', '/notes', '/reports', '/sync-activity', '/help',
    ]));
    expect(operator.find((item) => item.path === '/super-admin/system')?.name).toBe('System Health');
    for (const role of ['ADMIN', 'DOCTOR', 'NURSE', 'PHARMACIST', 'STAFF', 'LAB_TECH', 'RADIOGRAPHER']) {
      expect(menuFor([role]).map((item) => item.path)).not.toContain('/super-admin/system');
    }
  });

  it('gives what their roles allow, less the parts the administrator left out - never the dashboard, notifications or help', () => {
    const paths = (roles: string[], hidden: string[] = []) => menuFor(roles, hidden).map((i) => i.path);
    expect(paths(['LAB_TECH'])).toContain('/lab');
    expect(paths(['LAB_TECH'])).not.toContain('/inventory');
    // A lab technician who also nurses gets the wards too.
    expect(paths(['LAB_TECH', 'NURSE'])).toContain('/wards');
    expect(paths(['NURSE'])).toContain('/nursing');
    const trimmed = paths(['NURSE'], ['/wards', '/referrals', '/dashboard', '/help']);
    expect(trimmed).not.toContain('/wards');
    expect(trimmed).not.toContain('/referrals');
    expect(trimmed).toEqual(expect.arrayContaining(['/dashboard', '/notifications', '/help', '/results']));
  });
});
