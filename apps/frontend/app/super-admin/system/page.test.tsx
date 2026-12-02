import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, render, screen } from '@testing-library/react';
import { systemReport } from '@/test-fixtures/system-report';

const auth = vi.hoisted(() => ({ operator: true, replace: vi.fn() }));
vi.mock('next/navigation', () => ({ useRouter: () => ({ replace: auth.replace }) }));
vi.mock('@/lib/useAuth', () => ({ useAuth: () => ({ user: { role: auth.operator ? 'SUPER_ADMIN' : 'NURSE' }, hasRole: () => auth.operator }) }));

import SystemPage from './page';

afterEach(() => { cleanup(); auth.operator = true; auth.replace.mockClear(); vi.unstubAllGlobals(); });

describe('dedicated system health page', () => {
  it('loads directly without requesting platform analytics', async () => {
    const fetcher = vi.fn(async (url: string) => ({ ok: url.endsWith('/super-admin/system'), json: async () => ({ success: true, system: systemReport }) }));
    vi.stubGlobal('fetch', fetcher);
    render(<SystemPage />);
    expect(screen.getByRole('heading', { name: 'System health' })).toBeVisible();
    expect(await screen.findByText('Database response')).toBeVisible();
    expect(fetcher).toHaveBeenCalledTimes(1);
    expect(fetcher.mock.calls[0][0]).toMatch(/\/super-admin\/system$/);
  });

  it('redirects other signed-in roles without fetching health data', () => {
    auth.operator = false;
    const fetcher = vi.fn();
    vi.stubGlobal('fetch', fetcher);
    render(<SystemPage />);
    expect(auth.replace).toHaveBeenCalledWith('/dashboard');
    expect(fetcher).not.toHaveBeenCalled();
    expect(screen.queryByRole('heading', { name: 'System health' })).toBeNull();
  });
});
