'use client';

import { useState } from 'react';
import { ArrowRight, FlaskConical } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { roleLabel } from '@/lib/role-labels';
import { authStorage, saveRolePreview } from '@/lib/session-storage';

const roles = ['ADMIN', 'STAFF', 'DOCTOR', 'NURSE', 'LAB_TECH', 'RADIOGRAPHER', 'PHARMACIST', 'PATIENT'] as const;
type Role = (typeof roles)[number];

export function RolePreviewCard() {
  const [opening, setOpening] = useState<Role | null>(null);
  const [error, setError] = useState('');

  async function launch(role: Role) {
    if (opening) return;
    setOpening(role);
    setError('');
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 45_000);
    try {
      const response = await fetch(`${process.env.NEXT_PUBLIC_API_URL}/super-admin/demos/role-preview`, {
        method: 'POST',
        headers: { Authorization: `Bearer ${authStorage().getItem('token')}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({ role }),
        signal: controller.signal,
      });
      const result = await response.json().catch(() => ({}));
      const patient = role === 'PATIENT';
      const account = patient ? result.patient : result.user;
      if (!response.ok || !result.success || typeof result.token !== 'string' || !account
        || (patient ? result.kind !== 'patient' : result.kind !== 'staff' || account.role !== role)) {
        throw new Error(result.error || 'Could not open the role preview.');
      }
      try { saveRolePreview(role, result.token, account); }
      catch { throw new Error('Allow browser session storage to open the preview. Your Super Admin session has not changed.'); }
      window.location.replace(patient ? '/patient-portal/dashboard/' : '/dashboard/');
    } catch (cause) {
      setError(controller.signal.aborted
        ? 'The preview took too long to open. Try again.'
        : cause instanceof Error ? cause.message : 'Could not open the role preview.');
      setOpening(null);
    } finally {
      clearTimeout(timeout);
    }
  }

  return (
    <Card id="role-preview" className="gap-4 p-5 sm:p-6">
      <div>
        <h2 className="flex items-center gap-2 text-lg font-semibold">
          <FlaskConical className="size-5 text-emerald-700 dark:text-emerald-400" aria-hidden="true" />
          Role preview
        </h2>
        <p className="mt-1 text-sm text-muted-foreground">
          Open a role in the same practice facility any time. Changes to fictional records persist for later demos; they don’t affect live facilities.
        </p>
      </div>
      <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-3">
        {roles.map((role) => (
          <Button key={role} type="button" variant="outline" disabled={!!opening}
            className="h-auto min-h-10 justify-between whitespace-normal text-left"
            onClick={() => void launch(role)}>
            {role === 'PATIENT' ? 'Patient Portal' : roleLabel(role)}
            <ArrowRight className="size-4 text-muted-foreground" aria-hidden="true" />
          </Button>
        ))}
      </div>
      {opening && <p role="status" className="text-sm text-muted-foreground">Opening {opening === 'PATIENT' ? 'Patient Portal' : roleLabel(opening)}…</p>}
      {error && <p role="alert" className="text-sm text-red-700 dark:text-red-400">{error}</p>}
    </Card>
  );
}
