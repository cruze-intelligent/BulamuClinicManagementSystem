'use client';

import { authStorage } from '@/lib/session-storage';
import { type FormEvent, useEffect, useRef, useState } from 'react';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { Input } from '@/components/ui/input';

export type UnusedFacilityAction = {
  kind: 'suspend' | 'delete';
  facility: { id: string; name: string; facilityCode: string };
};

export function UnusedFacilityActionForm({ action, onCancel, onSaved }: {
  action: UnusedFacilityAction;
  onCancel: () => void;
  onSaved: (message: string) => void;
}) {
  const { kind, facility } = action;
  const deleting = kind === 'delete';
  const title = deleting ? 'Delete' : 'Suspend';
  const heading = useRef<HTMLHeadingElement>(null);
  const [reason, setReason] = useState('');
  const [confirmName, setConfirmName] = useState('');
  const [notifyFacility, setNotifyFacility] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');

  useEffect(() => { heading.current?.focus(); }, []);

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (saving || (deleting && confirmName !== facility.name)) return;
    setSaving(true);
    setError('');
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 30_000);
    try {
      const token = authStorage().getItem('token');
      const url = `${process.env.NEXT_PUBLIC_API_URL}/clinics/${encodeURIComponent(facility.id)}`;
      const response = await fetch(deleting ? url : `${url}/status`, {
        method: deleting ? 'DELETE' : 'PATCH',
        headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({
          onlyIfUnused: true,
          reason: reason.trim() || undefined,
          ...(deleting ? { confirmName, notifyFacility } : { isActive: false }),
        }),
        signal: controller.signal,
      });
      const result = await response.json().catch(() => ({}));
      if (!response.ok || !result.success) throw new Error(result.error || 'Could not update this facility.');
      onSaved(deleting ? `${facility.name} was removed. Retained records were not erased.` : `${facility.name} was suspended.`);
    } catch (cause) {
      setError(controller.signal.aborted
        ? 'The request timed out. Refresh Analytics to check whether it went through.'
        : cause instanceof Error ? cause.message : 'Could not update this facility.');
    } finally {
      clearTimeout(timeout);
      setSaving(false);
    }
  }

  return (
    <Card className="gap-3 p-4">
      <h2 id="unused-facility-action" ref={heading} tabIndex={-1} className="text-base font-semibold focus:outline-none">
        {title} {facility.name} <span className="text-sm font-normal text-muted-foreground">({facility.facilityCode})</span>
      </h2>
      <p className="text-sm text-muted-foreground">
        {deleting
          ? 'This removes the facility from Bulamu and deactivates its staff. Records are kept under the data retention policy.'
          : 'Its staff will lose access and the facility administrator will be notified. You can restore access in Facility Management.'}
      </p>
      <form aria-labelledby="unused-facility-action" className="max-w-xl space-y-3" onSubmit={submit}>
        {deleting && (
          <>
            <label className="block space-y-1 text-sm">
              <span>Type the exact facility name to confirm</span>
              <Input required autoComplete="off" value={confirmName} onChange={(event) => setConfirmName(event.target.value)} disabled={saving} />
            </label>
            <label className="flex items-center gap-2 text-sm">
              <input type="checkbox" className="size-4 accent-primary" checked={notifyFacility} onChange={(event) => setNotifyFacility(event.target.checked)} disabled={saving} />
              Email the facility administrator
            </label>
          </>
        )}
        <label className="block space-y-1 text-sm">
          <span>Reason (optional)</span>
          <Input maxLength={500} value={reason} onChange={(event) => setReason(event.target.value)} disabled={saving} />
        </label>
        {error && <p role="alert" className="text-sm text-red-700 dark:text-red-400">{error}</p>}
        <div className="flex flex-wrap gap-2">
          <Button type="submit" variant={deleting ? 'destructive' : 'default'} disabled={saving || (deleting && facility.name !== confirmName)}>
            {saving ? 'Saving…' : `Confirm ${deleting ? 'deletion' : 'suspension'}`}
          </Button>
          <Button type="button" variant="outline" onClick={onCancel} disabled={saving}>Cancel</Button>
        </div>
      </form>
    </Card>
  );
}
