import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { FastifyInstance } from 'fastify';
import { randomUUID } from 'crypto';
import { buildTestApp, seedClinic, seedUser, loginAs, authHeader } from './helpers';
import { resetDb } from './db';
import { prisma } from '../src/lib/prisma';

let app: FastifyInstance;
beforeAll(async () => {
  app = await buildTestApp();
});
afterAll(async () => {
  await app?.close();
});
beforeEach(async () => {
  await resetDb();
});

const DAY = 24 * 60 * 60 * 1000;
const op = (entity: string, payload: Record<string, unknown>, patch: Record<string, unknown> = {}) => ({
  id: randomUUID(), entity, action: 'upsert', recordId: payload.id, payload: { updatedAt: new Date().toISOString(), ...payload }, createdAt: new Date().toISOString(), attempts: 0, ...patch,
});

describe('every change a device sends gets an answer, so none waits forever', () => {
  it('applied, done (nothing to do) or rejected with a reason - and a missing dependency waits', async () => {
    const clinic = await seedClinic();
    const { user, password } = await seedUser({ clinicId: clinic.id, role: 'DOCTOR' });
    const { token } = await loginAs(app, user.email, password);
    const patient = await prisma.patient.create({ data: { name: 'Okello Isaac', phone: '0700', clinicId: clinic.id } });
    const other = await seedClinic({ name: 'Elsewhere' });
    const theirs = await prisma.patient.create({ data: { name: 'Not ours', phone: '0700', clinicId: other.id } });

    const fresh = op('patient', { id: randomUUID(), name: 'New Patient', phone: '0701', clinicId: clinic.id });
    const deleteGone = op('patient', { id: randomUUID() }, { action: 'delete' });
    const foreign = op('patient', { id: theirs.id, name: 'Changed', phone: '0700' });
    const badFee = op('consultation', { id: randomUUID(), appointmentId: 'x', patientId: patient.id });
    const waitsForAppointment = op('consultation', { id: randomUUID(), appointmentId: randomUUID(), patientId: patient.id, diagnosis: 'Malaria' });
    const tooOld = op('labTest', { id: randomUUID(), patientId: randomUUID(), testName: 'Malaria RDT' }, { createdAt: new Date(Date.now() - 8 * DAY).toISOString() });

    const res = await app.inject({
      method: 'POST', url: '/sync/push', headers: authHeader(token),
      payload: { operations: [fresh, deleteGone, foreign, badFee, waitsForAppointment, tooOld] },
    });
    expect(res.statusCode).toBe(200);
    const body = res.json();
    expect(body.applied.map((a: any) => a.mutationId)).toEqual([fresh.id]);
    expect(body.done).toEqual([deleteGone.id]);
    expect(body.rejected).toEqual([
      { mutationId: foreign.id, entity: 'patient', recordId: theirs.id, reason: 'It belongs to another facility or record' },
      { mutationId: tooOld.id, entity: 'labTest', recordId: tooOld.payload.id, reason: 'It belongs to another facility or record' },
    ]);
    // Neither answered: the appointment it belongs to may still be on its way (the same goes for the
    // consultation whose appointment "x" is unknown) - the device keeps them and tries again.
    const answered = new Set([...body.applied.map((a: any) => a.mutationId), ...body.done, ...body.rejected.map((r: any) => r.mutationId)]);
    expect(answered.has(waitsForAppointment.id)).toBe(false);
    expect(answered.has(badFee.id)).toBe(false);
    expect(body.deferred).toEqual([
      { mutationId: badFee.id, reason: 'dependency' },
      { mutationId: waitsForAppointment.id, reason: 'dependency' },
    ]);
  });

  it('keeps one recorded visit when offline copies collide and does not retry the other as a server failure', async () => {
    const clinic = await seedClinic();
    const { user, password } = await seedUser({ clinicId: clinic.id, role: 'DOCTOR' });
    const { token } = await loginAs(app, user.email, password);
    const patient = await prisma.patient.create({ data: { name: 'Sample Patient', phone: '0700', clinicId: clinic.id } });
    const appointment = await prisma.appointment.create({
      data: { clinicId: clinic.id, patientId: patient.id, doctorId: user.id, date: new Date(), time: '09:00' },
    });
    const push = (...operations: Array<ReturnType<typeof op>>) => app.inject({
      method: 'POST', url: '/sync/push', headers: authHeader(token), payload: { operations },
    });
    const visit = (symptoms: string, id: string = randomUUID(), appointmentId = appointment.id) => op('consultation', {
      id, appointmentId, patientId: patient.id, diagnosis: 'Sample diagnosis', symptoms, fee: 1000,
    });

    // Two devices save independently before either has received the other's changes.
    const copies = [visit('First device notes'), visit('Second device notes')];
    const responses = await Promise.all(copies.map((copy) => push(copy)));
    expect(responses.map((response) => response.statusCode)).toEqual([200, 200]);
    const results = responses.map((response) => response.json());
    const saved = await prisma.consultation.findUniqueOrThrow({ where: { appointmentId: appointment.id }, include: { invoice: true } });
    expect(saved.invoice?.amount).toBe(1000);
    expect(results.flatMap((result) => result.applied)).toHaveLength(1);
    expect(results.flatMap((result) => result.deferred)).toHaveLength(0);
    const other = copies.find((copy) => copy.payload.id !== saved.id)!;
    const expectedConflict = { mutationId: other.id, entity: 'consultation', recordId: other.payload.id, reason: expect.stringContaining('A different visit record already exists') };
    expect(results.flatMap((result) => result.rejected)).toEqual([expectedConflict]);

    // A device with the same pending copy gets the same answer after reconnecting.
    expect((await push(other)).json()).toMatchObject({ applied: [], deferred: [], rejected: [expectedConflict] });
    expect(await prisma.consultation.findUnique({ where: { id: saved.id } })).toMatchObject({ symptoms: saved.symptoms });

    const secondAppointment = await prisma.appointment.create({
      data: { clinicId: clinic.id, patientId: patient.id, doctorId: user.id, date: new Date(), time: '10:00' },
    });
    const wrongAppointment = visit('Notes for the wrong visit', saved.id, secondAppointment.id);
    expect((await push(wrongAppointment)).json()).toMatchObject({
      applied: [], deferred: [], rejected: [{ mutationId: wrongAppointment.id, reason: 'It belongs to another facility or record' }],
    });
    const edit = visit('Amended on the same visit', saved.id);
    expect((await push(edit)).json()).toMatchObject({ applied: [{ mutationId: edit.id }], deferred: [], rejected: [] });
    expect(await prisma.consultation.findUnique({ where: { id: saved.id } })).toMatchObject({ symptoms: 'Amended on the same visit' });
    expect(await prisma.invoice.count({ where: { consultationId: saved.id } })).toBe(1);
  });
});
