import { afterAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { FastifyInstance } from 'fastify';
import { buildTestApp, seedClinic, seedUser, loginAs, authHeader } from './helpers';
import { resetDb } from './db';
import { prisma } from '../src/lib/prisma';

const sendMailMock = vi.hoisted(() => vi.fn());
vi.mock('../src/lib/mailer', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../src/lib/mailer')>();
  return { ...actual, sendMail: sendMailMock };
});

type Role = 'ADMIN' | 'DOCTOR' | 'NURSE' | 'PHARMACIST' | 'STAFF' | 'LAB_TECH';

let app: FastifyInstance;

beforeEach(async () => {
  sendMailMock.mockReset();
  sendMailMock.mockResolvedValue({ sent: true, via: 'relay' });
  await resetDb();
  app = await buildTestApp();
});

afterAll(async () => {
  await app?.close();
});

async function facility() {
  const clinic = await seedClinic();
  const users = {} as Record<Role, { id: string; token: string }>;
  for (const role of ['ADMIN', 'DOCTOR', 'NURSE', 'PHARMACIST', 'STAFF', 'LAB_TECH'] as Role[]) {
    const { user, password } = await seedUser({ clinicId: clinic.id, role, name: `${role} person` });
    users[role] = { id: user.id, token: (await loginAs(app, user.email, password)).token };
  }
  // A patient with an active portal account, so we can see when they are told.
  const account = await prisma.patientAccount.create({
    data: { portableId: 'BLM-P-LAB001', phone: '0700', phoneKey: '700', email: 'patient@example.com', password: 'x', status: 'ACTIVE', mustResetPassword: false, createdByClinicId: clinic.id, createdByUserId: users.NURSE.id },
  });
  const patient = await prisma.patient.create({ data: { name: 'Achieng Mary', phone: '0700', clinicId: clinic.id, patientAccountId: account.id } });
  return { clinic, users, patient, account };
}

const order = async (token: string, patientId: string) =>
  (await app.inject({ method: 'POST', url: '/lab', headers: authHeader(token), payload: { patientId, testName: 'Malaria RDT', orderedBy: 'Dr Okello' } })).json().test.id as string;
const enter = (token: string, id: string, results: string) =>
  app.inject({ method: 'PATCH', url: `/lab/${id}`, headers: authHeader(token), payload: { results, status: 'COMPLETED' } });
const verify = (token: string, id: string) => app.inject({ method: 'POST', url: `/lab/${id}/verify`, headers: authHeader(token) });
const patientTold = (accountId: string) => prisma.notification.count({ where: { patientAccountId: accountId, type: 'LAB_RESULT_READY' } });

describe('lab results: entered, verified, then released', () => {
  it('records who entered the result, asks the ordering clinician to verify it, and only then tells the patient', async () => {
    const { clinic, users, patient, account } = await facility();
    const id = await order(users.DOCTOR.token, patient.id);
    // The new order reaches the lab technician.
    expect(await prisma.notification.count({ where: { userId: users.LAB_TECH.id, type: 'LAB_TEST_ORDERED' } })).toBe(1);

    const entered = await enter(users.LAB_TECH.token, id, ' Positive (P. falciparum) ');
    expect(entered.statusCode).toBe(200);
    expect(entered.json().test).toMatchObject({ results: 'Positive (P. falciparum)', status: 'COMPLETED', resultedBy: { name: 'LAB_TECH person', role: 'LAB_TECH' }, verifiedAt: null });
    expect(await prisma.notification.count({ where: { userId: users.DOCTOR.id, type: 'LAB_RESULT_AVAILABLE' } })).toBe(1);
    expect(await patientTold(account.id)).toBe(0);

    const verified = await verify(users.DOCTOR.token, id);
    expect(verified.statusCode).toBe(200);
    expect(verified.json().test.verifiedBy).toMatchObject({ name: 'DOCTOR person' });
    expect(await patientTold(account.id)).toBe(1);

    const audit = await prisma.auditLog.findMany({ where: { entity: 'LabTest', recordId: id }, orderBy: { createdAt: 'asc' } });
    expect(audit.map((a) => (a.metadata as any).result)).toEqual(['entered', 'verified']);
    expect(audit.map((a) => a.actorUserId)).toEqual([users.LAB_TECH.id, users.DOCTOR.id]);

    // The whole facility's tests in one request, with who entered and verified each.
    const list = await app.inject({ method: 'GET', url: `/lab/clinic/${clinic.id}`, headers: authHeader(users.NURSE.token) });
    expect(list.json().tests[0]).toMatchObject({ resultedBy: { name: 'LAB_TECH person' }, verifiedBy: { name: 'DOCTOR person' }, patient: { name: 'Achieng Mary' } });
  });

  it('locks a verified result: correcting it is an amendment with a reason, which needs verifying again', async () => {
    const { users, patient, account } = await facility();
    const id = await order(users.DOCTOR.token, patient.id);
    await enter(users.LAB_TECH.token, id, 'Negative');
    await verify(users.DOCTOR.token, id);

    expect((await enter(users.LAB_TECH.token, id, 'Positive')).statusCode).toBe(409);
    const amend = (body: object, token = users.DOCTOR.token) => app.inject({ method: 'POST', url: `/lab/${id}/amend`, headers: authHeader(token), payload: body });
    expect((await amend({ results: 'Positive' })).statusCode).toBe(400);
    expect((await amend({ results: 'Positive', reason: 'Wrong sample read' }, users.LAB_TECH.token)).statusCode).toBe(403);

    const amended = await amend({ results: 'Positive', reason: 'Wrong sample read' });
    expect(amended.statusCode).toBe(200);
    expect(amended.json().test).toMatchObject({ results: 'Positive', verifiedAt: null });
    const audit = await prisma.auditLog.findFirst({ where: { entity: 'LabTest', recordId: id }, orderBy: { createdAt: 'desc' } });
    expect(audit?.metadata).toMatchObject({ result: 'amended after verification', reason: 'Wrong sample read' });

    expect((await verify(users.ADMIN.token, id)).statusCode).toBe(200);
    expect(await patientTold(account.id)).toBe(2);
  });

  it('can be corrected freely before verification, but never left empty', async () => {
    const { users, patient } = await facility();
    const id = await order(users.DOCTOR.token, patient.id);
    expect((await enter(users.LAB_TECH.token, id, '   ')).statusCode).toBe(400);
    expect((await verify(users.DOCTOR.token, id)).statusCode).toBe(409);
    await enter(users.LAB_TECH.token, id, '12.1 g/dl');
    expect((await enter(users.NURSE.token, id, '12.1 g/dL')).statusCode).toBe(200);
    // The ordering clinician was asked to review once, not for every correction.
    expect(await prisma.notification.count({ where: { userId: users.DOCTOR.id, type: 'LAB_RESULT_AVAILABLE' } })).toBe(1);
  });

  it('lets only the lab technician, nurses and clinicians enter results - and only clinicians verify', async () => {
    const { users, patient } = await facility();
    const id = await order(users.DOCTOR.token, patient.id);
    expect((await enter(users.PHARMACIST.token, id, 'x')).statusCode).toBe(403);
    expect((await enter(users.STAFF.token, id, 'x')).statusCode).toBe(403);
    await enter(users.LAB_TECH.token, id, 'Negative');
    expect((await verify(users.LAB_TECH.token, id)).statusCode).toBe(403);
    expect((await verify(users.NURSE.token, id)).statusCode).toBe(403);
  });

  it('a test can be cancelled while waiting, not once it has a result', async () => {
    const { users, patient } = await facility();
    const waiting = await order(users.DOCTOR.token, patient.id);
    expect((await app.inject({ method: 'PATCH', url: `/lab/${waiting}`, headers: authHeader(users.LAB_TECH.token), payload: { status: 'CANCELLED' } })).statusCode).toBe(200);
    const done = await order(users.DOCTOR.token, patient.id);
    await enter(users.LAB_TECH.token, done, 'Negative');
    expect((await app.inject({ method: 'PATCH', url: `/lab/${done}`, headers: authHeader(users.LAB_TECH.token), payload: { status: 'CANCELLED' } })).statusCode).toBe(409);
  });

  it('ignores results sent through offline sync - they go through the steps above', async () => {
    const { clinic, users, patient, account } = await facility();
    const push = (payload: object) => app.inject({
      method: 'POST', url: '/sync/push', headers: authHeader(users.NURSE.token),
      payload: { operations: [{ id: `m-${Math.random()}`, entity: 'labTest', clinicId: clinic.id, payload: { id: 'lab-offline', patientId: patient.id, testName: 'Hb', orderedBy: 'x', updatedAt: new Date().toISOString(), ...payload } }] },
    });
    await push({ results: 'Smuggled', status: 'COMPLETED', completedAt: new Date().toISOString() });
    const stored = await prisma.labTest.findUniqueOrThrow({ where: { id: 'lab-offline' } });
    expect(stored).toMatchObject({ results: '', status: 'PENDING', completedAt: null });
    await push({ results: 'Smuggled again', status: 'COMPLETED', updatedAt: new Date(Date.now() + 1000).toISOString() });
    expect((await prisma.labTest.findUniqueOrThrow({ where: { id: 'lab-offline' } })).status).toBe('PENDING');
    expect(await patientTold(account.id)).toBe(0);
  });
});

describe('visits: who recorded each one', () => {
  it('records the clinician on the visit and in the activity log - online and from offline sync', async () => {
    const { clinic, users, patient } = await facility();
    const appointment = await prisma.appointment.create({ data: { patientId: patient.id, doctorId: users.DOCTOR.id, clinicId: clinic.id, date: new Date(), time: '09:00' } });
    const online = await app.inject({
      method: 'POST', url: '/consultations', headers: authHeader(users.NURSE.token),
      payload: { appointmentId: appointment.id, patientId: patient.id, symptoms: 'Fever', diagnosis: 'Malaria', clinicalNotes: 'Seen by the nurse' },
    });
    expect(online.statusCode).toBe(200);
    const visit = await prisma.consultation.findUniqueOrThrow({ where: { id: online.json().consultation.id } });
    expect(visit.recordedByUserId).toBe(users.NURSE.id);
    expect(await prisma.auditLog.count({ where: { entity: 'Consultation', recordId: visit.id, action: 'CREATE', actorUserId: users.NURSE.id } })).toBe(1);

    const second = await prisma.appointment.create({ data: { patientId: patient.id, doctorId: users.DOCTOR.id, clinicId: clinic.id, date: new Date(), time: '10:00' } });
    await app.inject({
      method: 'POST', url: '/sync/push', headers: authHeader(users.DOCTOR.token),
      payload: { operations: [{ id: 'm-visit', entity: 'consultation', clinicId: clinic.id, payload: { id: 'c-offline', appointmentId: second.id, patientId: patient.id, symptoms: 'Cough', diagnoses: [{ description: 'Bronchitis' }], updatedAt: new Date().toISOString() } }] },
    });
    expect((await prisma.consultation.findUniqueOrThrow({ where: { id: 'c-offline' } })).recordedByUserId).toBe(users.DOCTOR.id);
    expect(await prisma.auditLog.count({ where: { entity: 'Consultation', recordId: 'c-offline', actorUserId: users.DOCTOR.id } })).toBe(1);
  });
});

describe('the lab technician role', () => {
  it('can be given by an administrator, and an account with lab work is kept (deactivated, not deleted)', async () => {
    const { clinic, users, patient } = await facility();
    const created = await app.inject({
      method: 'POST', url: '/users', headers: authHeader(users.ADMIN.token),
      payload: { email: 'lab2@clinic.ug', password: 'long-enough-1', name: 'Second Lab Tech', role: 'LAB_TECH', clinicId: clinic.id },
    });
    expect(created.statusCode).toBe(200);
    const id = await order(users.DOCTOR.token, patient.id);
    await enter(users.LAB_TECH.token, id, 'Negative');
    const del = await app.inject({ method: 'DELETE', url: `/users/${users.LAB_TECH.id}`, headers: authHeader(users.ADMIN.token) });
    expect(del.statusCode).toBe(409);
    expect(del.json().error).toMatch(/lab results/);
  });
});

describe('a result entered value by value', () => {
  it('persists initially empty RBC references through correction, verification, amendment and printing', async () => {
    const { clinic, users, patient } = await facility();
    const test = await prisma.labTest.create({ data: { patientId: patient.id, testName: 'Complete blood count (CBC)', results: '', orderedBy: 'Test Doctor' } });
    const save = (values: object[]) => app.inject({ method: 'PATCH', url: `/lab/${test.id}`, headers: authHeader(users.LAB_TECH.token), payload: { values } });
    const base = { name: 'RBC', value: '4.8', unit: '10^6/uL', low: null, high: null };
    expect((await save([base])).statusCode).toBe(200);
    const { pdfText } = await import('./pdf-text');
    const print = () => app.inject({ method: 'GET', url: `/lab/${test.id}/results/pdf`, headers: authHeader(users.DOCTOR.token) });
    const emptyReference = await print();
    expect(emptyReference.statusCode).toBe(200);
    expect(pdfText(emptyReference.rawPayload)).not.toMatch(/Not recorded|Not assessed|No reference/);
    expect((await save([{ ...base, low: 3.65, high: 5.15 }])).statusCode).toBe(200);
    const list = await app.inject({ method: 'GET', url: `/lab/clinic/${clinic.id}`, headers: authHeader(users.LAB_TECH.token) });
    expect(list.json().tests.find((row: { id: string }) => row.id === test.id).values[0]).toMatchObject({ name: 'RBC', value: '4.8', low: 3.65, high: 5.15 });
    expect((await verify(users.DOCTOR.token, test.id)).statusCode).toBe(200);
    const amended = await app.inject({ method: 'POST', url: `/lab/${test.id}/amend`, headers: authHeader(users.DOCTOR.token), payload: { values: [{ ...base, low: 3.7, high: 5.2 }], reason: 'Adjust reference for analyser' } });
    expect(amended.statusCode).toBe(200);
    expect(amended.json().test).toMatchObject({ verifiedAt: null, values: [{ name: 'RBC', value: '4.8', low: 3.7, high: 5.2 }] });
    const printed = await print();
    expect(printed.statusCode).toBe(200);
    expect(pdfText(printed.rawPayload)).toContain('(3.7 - 5.2)');
  });

  it('keeps each value with its reference range, flags it on the server, and prints it as a table', async () => {
    const { users, patient } = await facility();
    const test = await prisma.labTest.create({ data: { patientId: patient.id, testName: 'Liver function tests (LFTs)', results: '', orderedBy: 'Dr' } });
    const res = await app.inject({
      method: 'PATCH', url: `/lab/${test.id}`, headers: authHeader(users.LAB_TECH.token),
      payload: {
        status: 'COMPLETED', comment: 'Mildly raised direct bilirubin',
        values: [
          { name: 'AST', value: '22.3', unit: 'U/L', low: 8, high: 40 },
          // The flag the device sends is ignored: the server works it out from the value and range.
          { name: 'Direct bilirubin', value: '9.6', unit: 'umol/L', low: 0, high: 5, flag: null },
          { name: 'GGT', value: '', unit: 'U/L', low: 10, high: 71 },
        ],
      },
    });
    expect(res.statusCode).toBe(200);
    const saved = await prisma.labTest.findUniqueOrThrow({ where: { id: test.id } });
    expect(saved.values).toEqual([
      { name: 'AST', value: '22.3', unit: 'U/L', low: 8, high: 40, normal: null, flag: null },
      { name: 'Direct bilirubin', value: '9.6', unit: 'umol/L', low: 0, high: 5, normal: null, flag: 'H' },
    ]);
    expect(saved.comment).toBe('Mildly raised direct bilirubin');
    expect(saved.results).toBe('AST: 22.3 U/L\nDirect bilirubin: 9.6 umol/L (High)\nComment: Mildly raised direct bilirubin');

    const bad = await app.inject({ method: 'PATCH', url: `/lab/${test.id}`, headers: authHeader(users.LAB_TECH.token), payload: { values: [{ name: 'AST', value: '20', low: 40, high: 8 }] } });
    expect(bad.json().error).toMatch(/wrong way/);

    const pdf = await app.inject({ method: 'GET', url: `/lab/${test.id}/results/pdf`, headers: authHeader(users.DOCTOR.token) });
    expect(pdf.statusCode).toBe(200);
    const { pdfText } = await import('./pdf-text');
    const text = pdfText(pdf.rawPayload);
    for (const words of ['Parameter', 'Reference', 'Direct bilirubin', 'High', '(0 - 5)', 'Comment: Mildly raised direct bilirubin']) expect(text).toContain(words);
  });
});

describe('printing chosen results together, on as little paper as they need', () => {
  it('puts a B/S, an RBS, a full blood count and an ECG report of one patient on one page', async () => {
    const { clinic, users, patient } = await facility();
    const { pdfPages, pdfText } = await import('./pdf-text');
    const now = new Date();
    const lab = (testName: string, data: Record<string, unknown>) => prisma.labTest.create({
      data: { patientId: patient.id, testName, orderedBy: 'Dr Okello', status: 'COMPLETED', resultedByUserId: users.LAB_TECH.id, resultedAt: now, ...data } as any,
    });
    const bs = await lab('Malaria blood smear (B/S)', { results: 'No malaria parasites seen' });
    const rbs = await lab('Random blood sugar (RBS)', { results: 'Random blood glucose: 11.2 mmol/L (H)', values: [{ name: 'Random blood glucose', value: '11.2', unit: 'mmol/L', low: 3.9, high: 7.8, normal: null, flag: 'H' }] });
    const cbcValues = ['WBC', 'Lym%', 'Gran%', 'Mid%', 'Lym#', 'Gran#', 'Mid#', '*GLR', '*PLR', 'RBC', 'HGB', 'HCT', 'MCV', 'MCH', 'MCHC', 'RDW-CV', 'RDW-SD', '*RDWI', '*Micro%', '*Micro#', '*Macro%', '*Macro#', '*Mentzer index', 'PLT', 'MPV', 'PDW', 'PCT', 'P-LCR', 'P-LCC']
      .map((name, i) => ({ name, value: String(1 + i / 10), unit: '10^3/uL', low: 1, high: 9, normal: null, flag: null }));
    const cbc = await lab('Complete blood count (CBC)', { results: 'CBC', values: cbcValues, comment: 'Iron deficiency picture' });
    const ecg = await prisma.imagingRequest.create({
      data: { clinicId: clinic.id, patientId: patient.id, modality: 'ECG', examination: 'Resting 12-lead ECG', requestedBy: 'Dr Okello', status: 'REPORTED', findings: 'Sinus rhythm, rate 78.', impression: 'Normal ECG', reportedBy: 'DOCTOR person', reportedByUserId: users.DOCTOR.id, reportedAt: now },
    });
    const other = await prisma.patient.create({ data: { name: 'Someone Else', phone: '0711', clinicId: clinic.id } });
    const theirs = await prisma.labTest.create({ data: { patientId: other.id, testName: 'Malaria RDT', results: 'Negative', orderedBy: 'Dr', status: 'COMPLETED' } });

    const res = await app.inject({ method: 'GET', url: `/results/pdf?lab=${bs.id},${rbs.id},${cbc.id}&imaging=${ecg.id}`, headers: authHeader(users.NURSE.token) });
    expect(res.statusCode).toBe(200);
    expect(res.headers['content-type']).toBe('application/pdf');
    expect(pdfPages(res.rawPayload)).toHaveLength(1);
    const text = pdfText(res.rawPayload);
    for (const expected of ['LABORATORY AND IMAGING RESULTS', 'Malaria blood smear (B/S)', 'No malaria parasites seen', 'Random blood sugar (RBS)', '11.2', 'P-LCC', 'Iron deficiency picture', 'Resting 12-lead ECG', 'Impression: Normal ECG', 'Achieng Mary']) {
      expect(text).toContain(expected);
    }

    const mixed = await app.inject({ method: 'GET', url: `/results/pdf?lab=${bs.id},${theirs.id}`, headers: authHeader(users.NURSE.token) });
    expect(mixed.statusCode).toBe(400);
    expect(mixed.json().error).toMatch(/one patient at a time/);
  });
});

describe('who requested a test', () => {
  it('can be corrected on the test, and is named as typed on imaging asked for at a visit', async () => {
    const { users, patient } = await facility();
    const test = await prisma.labTest.create({ data: { patientId: patient.id, testName: 'Malaria RDT', results: '', orderedBy: 'NURSE person' } });
    const changed = await app.inject({ method: 'PATCH', url: `/lab/${test.id}/requester`, headers: authHeader(users.LAB_TECH.token), payload: { orderedBy: '  Dr   Okello Isaac ' } });
    expect(changed.statusCode).toBe(200);
    expect(changed.json().test.orderedBy).toBe('Dr Okello Isaac');
    expect((await app.inject({ method: 'PATCH', url: `/lab/${test.id}/requester`, headers: authHeader(users.LAB_TECH.token), payload: { orderedBy: ' ' } })).statusCode).toBe(400);
    expect((await app.inject({ method: 'PATCH', url: `/lab/${test.id}/requester`, headers: authHeader(users.PHARMACIST.token), payload: { orderedBy: 'X' } })).statusCode).toBe(403);
  });
});
