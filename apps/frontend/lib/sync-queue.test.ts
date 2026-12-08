import { IDBFactory } from 'fake-indexeddb';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cachePatients, countPendingMutations, createConsultationOffline, flushSyncQueue, getLocalPatientById, listLocalConsultations, listRejectedChanges, type LocalMutation } from './local-first';

let online = false;
const clinic = 'clinic-a';
const mutation = (id: string, extra: Partial<LocalMutation> = {}): LocalMutation => ({
  id: `mutation-${id}`, entity: 'patient', action: 'upsert', clinicId: clinic, recordId: id,
  payload: { id, clinicId: clinic, name: `Patient ${id}`, phone: '0700000000', updatedAt: '2026-12-03T08:00:00.000Z' },
  createdAt: '2026-12-03T08:00:00.000Z', attempts: 0, ...extra,
});
const answer = (operations: LocalMutation[]) => new Response(JSON.stringify({ success: true, applied: operations.map((op) => ({ mutationId: op.id, entity: op.entity, record: op.payload })), done: [], rejected: [] }));

async function seed(operations: LocalMutation[]) {
  await countPendingMutations();
  const db = await new Promise<IDBDatabase>((resolve, reject) => {
    const request = indexedDB.open('bulamu-local-first', 3);
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
  await new Promise<void>((resolve, reject) => {
    const tx = db.transaction(['mutations', 'patients'], 'readwrite');
    tx.oncomplete = () => resolve();
    tx.onabort = () => reject(tx.error);
    for (const op of operations) {
      tx.objectStore('mutations').put(op);
      if (op.entity === 'patient') tx.objectStore('patients').put({ ...op.payload, syncStatus: 'pending' });
    }
  });
  db.close();
}

beforeEach(() => {
  vi.stubGlobal('indexedDB', new IDBFactory());
  online = false;
  vi.spyOn(navigator, 'onLine', 'get').mockImplementation(() => online);
  localStorage.clear();
  localStorage.setItem('user', JSON.stringify({ id: 'nurse-a', role: 'NURSE', clinicId: clinic }));
  localStorage.setItem('token', 'session-a');
});
afterEach(() => { vi.restoreAllMocks(); vi.unstubAllGlobals(); });

describe('sending queued work after reconnecting', () => {
  it('keeps a conflicting offline visit available for review without resending it', async () => {
    const visit = await createConsultationOffline({
      appointmentId: 'appointment', patientId: 'patient', clinicId: clinic,
      diagnoses: [], symptoms: 'Notes from the offline device', prescriptions: [],
    });
    const reason = 'A different visit record already exists for this appointment.';
    const fetcher = vi.fn(async (_url, init: RequestInit) => {
      const { operations } = JSON.parse(String(init.body)) as { operations: LocalMutation[] };
      return new Response(JSON.stringify({
        success: true, applied: [], deferred: [],
        rejected: [{ mutationId: operations[0].id, entity: 'consultation', recordId: visit.id, reason }],
      }));
    });
    vi.stubGlobal('fetch', fetcher);
    online = true;
    expect(await flushSyncQueue()).toMatchObject({ synced: 0, pending: 0 });
    expect(await listLocalConsultations()).toMatchObject([{ id: visit.id, symptoms: visit.symptoms, syncStatus: 'failed' }]);
    expect(listRejectedChanges()).toMatchObject([{ recordId: visit.id, reason }]);
    expect(await flushSyncQueue()).toMatchObject({ synced: 0, pending: 0 });
    expect(fetcher).toHaveBeenCalledTimes(1);
  });

  it('drains a multi-megabyte offline backlog in bounded requests instead of repeatedly receiving 413', async () => {
    const operations = Array.from({ length: 67 }, (_, i) => {
      const op = mutation(`p${i}`, { createdAt: new Date(Date.parse('2026-12-03T08:00:00Z') + i).toISOString() });
      op.payload.notes = '患者'.repeat(6000);
      return op;
    });
    await seed(operations);
    const sent: LocalMutation[][] = [];
    vi.stubGlobal('fetch', vi.fn(async (_url, init: RequestInit) => {
      const body = String(init.body);
      if (new Blob([body]).size > 1024 * 1024) return new Response('Request too large', { status: 413 });
      const batch = JSON.parse(body).operations as LocalMutation[];
      expect(batch.length).toBeLessThanOrEqual(25);
      expect(new Blob([body]).size).toBeLessThanOrEqual(256 * 1024);
      sent.push(batch);
      return answer(batch);
    }));
    online = true;
    expect(await flushSyncQueue()).toMatchObject({ synced: 67, pending: 0 });
    expect(sent.length).toBeGreaterThan(1);
    expect(sent.flat().map((op) => op.id)).toEqual(operations.map((op) => op.id));
    expect(await countPendingMutations()).toBe(0);
  });

  it('keeps acknowledged progress after a dropped connection, then sends only what remains', async () => {
    const operations = Array.from({ length: 40 }, (_, i) => mutation(`p${i}`, { createdAt: new Date(Date.parse('2026-12-03T08:00:00Z') + i).toISOString() }));
    await seed(operations);
    const first = vi.fn(async (_url, init: RequestInit) => answer(JSON.parse(String(init.body)).operations))
      .mockImplementationOnce(async (_url, init) => answer(JSON.parse(String(init.body)).operations))
      .mockRejectedValueOnce(new TypeError('Connection lost'));
    vi.stubGlobal('fetch', first);
    online = true;
    await expect(flushSyncQueue()).rejects.toThrow('Connection lost');
    expect(await countPendingMutations()).toBe(15);
    const retry = vi.fn(async (_url, init: RequestInit) => answer(JSON.parse(String(init.body)).operations));
    vi.stubGlobal('fetch', retry);
    expect(await flushSyncQueue()).toMatchObject({ synced: 15, pending: 0 });
    expect(JSON.parse(String(retry.mock.calls[0][1].body)).operations.map((op: LocalMutation) => op.id)).toEqual(operations.slice(25).map((op) => op.id));
  });

  it('orders patients, appointments and visits before their tests even across batches', async () => {
    const patient = mutation('patient');
    const appointment = mutation('appointment', { entity: 'appointment' });
    const visit = mutation('visit', { entity: 'consultation' });
    const lab = mutation('lab', { entity: 'labTest' });
    await seed([lab, visit, appointment, patient]);
    const sent: string[] = [];
    vi.stubGlobal('fetch', vi.fn(async (_url, init: RequestInit) => {
      const operations = JSON.parse(String(init.body)).operations as LocalMutation[];
      sent.push(...operations.map((op) => op.entity));
      return new Response(JSON.stringify({ success: true, applied: [], done: operations.map((op) => op.id) }));
    }));
    online = true;
    await flushSyncQueue();
    expect(sent).toEqual(['patient', 'appointment', 'consultation', 'labTest']);
  });

  it('retains unacknowledged edits and does not let a download overwrite them', async () => {
    const op = mutation('patient');
    await seed([op]);
    vi.stubGlobal('fetch', vi.fn(async () => new Response(JSON.stringify({ success: true, applied: [], deferred: [{ mutationId: op.id, reason: 'server' }] }))));
    online = true;
    expect(await flushSyncQueue()).toMatchObject({ synced: 0, pending: 1, deferredReason: 'server' });
    await cachePatients([{ ...op.payload, name: 'Older server copy', updatedAt: '2026-12-02T08:00:00.000Z' }]);
    expect((await getLocalPatientById(op.recordId))?.name).toBe(op.payload.name);
    expect(await countPendingMutations()).toBe(1);
  });

  it('keeps an edit made during an upload until that edit itself is acknowledged', async () => {
    const first = mutation('patient');
    const second = mutation('patient', { id: 'second-edit', payload: { ...first.payload, name: 'Newer local edit' } });
    await seed([first]);
    vi.stubGlobal('fetch', vi.fn(async () => { await seed([second]); return answer([first]); }));
    online = true;
    expect(await flushSyncQueue()).toMatchObject({ synced: 1, pending: 1 });
    expect((await getLocalPatientById('patient'))?.name).toBe('Newer local edit');
    vi.stubGlobal('fetch', vi.fn(async () => answer([second])));
    expect(await flushSyncQueue()).toMatchObject({ pending: 0 });
    expect((await getLocalPatientById('patient'))?.name).toBe('Newer local edit');
  });

  it('sends and counts only this facility, retaining another facility’s work across sign-in changes', async () => {
    const own = mutation('own');
    const other = mutation('other', { clinicId: 'clinic-b', payload: { id: 'other', clinicId: 'clinic-b', name: 'Other facility' } });
    await seed([own, other]);
    expect(await countPendingMutations()).toBe(1);
    const fetcher = vi.fn(async (_url, init: RequestInit) => {
      expect(JSON.parse(String(init.body)).operations.map((op: LocalMutation) => op.id)).toEqual([own.id]);
      return new Response(JSON.stringify({ success: true, done: [own.id, other.id] }));
    });
    vi.stubGlobal('fetch', fetcher);
    online = true;
    expect(await flushSyncQueue()).toMatchObject({ pending: 0 });
    localStorage.setItem('user', JSON.stringify({ clinicId: 'clinic-b' }));
    expect(await countPendingMutations()).toBe(1);
  });

  it.each([401, 413, 429, 503])('keeps work when HTTP %s prevents uploading and returns an actionable error', async (status) => {
    await seed([mutation('patient')]);
    vi.stubGlobal('fetch', vi.fn(async () => new Response('<html>Unavailable</html>', { status })));
    online = true;
    await expect(flushSyncQueue()).rejects.toMatchObject({ name: 'SyncPushError', status });
    expect(await countPendingMutations()).toBe(1);
  });

  it('does not discard the queued change if caching its acknowledgement fails', async () => {
    const op = mutation('patient');
    await seed([op]);
    vi.stubGlobal('fetch', vi.fn(async () => new Response(JSON.stringify({ success: true, applied: [{ mutationId: op.id, entity: op.entity, record: { name: 'Missing key' } }] }))));
    online = true;
    await expect(flushSyncQueue()).rejects.toThrow();
    expect(await countPendingMutations()).toBe(1);
    expect((await getLocalPatientById('patient'))?.name).toBe(op.payload.name);
  });

  it('does not send saved work without a sign-in and recovers after signing in', async () => {
    await seed([mutation('patient')]);
    localStorage.removeItem('token');
    const fetcher = vi.fn(async (_url, init: RequestInit) => answer(JSON.parse(String(init.body)).operations));
    vi.stubGlobal('fetch', fetcher);
    online = true;
    expect(await flushSyncQueue()).toMatchObject({ pending: 1 });
    expect(fetcher).not.toHaveBeenCalled();
    localStorage.setItem('token', 'new-session');
    expect(await flushSyncQueue()).toMatchObject({ pending: 0 });
  });
});
