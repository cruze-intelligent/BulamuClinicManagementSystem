import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import { FastifyInstance } from 'fastify';
import { buildTestApp, seedClinic, seedUser, loginAs, authHeader } from './helpers';
import { resetDb } from './db';
import { prisma } from '../src/lib/prisma';
import { pdfText } from './pdf-text';

describe('lab routes', () => {
  let app: FastifyInstance;

  beforeEach(async () => {
    await resetDb();
    app = await buildTestApp();
  });

  afterAll(async () => {
    await app?.close();
  });

  it('orders and lists a lab test for a patient in the caller clinic', async () => {
    const clinic = await seedClinic();
    const { user, password } = await seedUser({ clinicId: clinic.id, role: 'NURSE' });
    const { token } = await loginAs(app, user.email, password);
    const patient = await prisma.patient.create({ data: { name: 'P', phone: '0700', clinicId: clinic.id } });

    const create = await app.inject({
      method: 'POST',
      url: '/lab',
      headers: authHeader(token),
      payload: { patientId: patient.id, testName: 'Malaria RDT', orderedBy: user.name },
    });
    expect(create.statusCode).toBe(200);

    const list = await app.inject({ method: 'GET', url: `/lab/patient/${patient.id}`, headers: authHeader(token) });
    expect(list.json().tests).toHaveLength(1);
  });

  it('rejects ordering a lab test for another clinic patient', async () => {
    const clinicA = await seedClinic({ name: 'A' });
    const clinicB = await seedClinic({ name: 'B' });
    const patientB = await prisma.patient.create({ data: { name: 'P', phone: '0700', clinicId: clinicB.id } });
    const { user, password } = await seedUser({ clinicId: clinicA.id, role: 'NURSE' });
    const { token } = await loginAs(app, user.email, password);

    const response = await app.inject({
      method: 'POST',
      url: '/lab',
      headers: authHeader(token),
      payload: { patientId: patientB.id, testName: 'Injected', orderedBy: user.name },
    });
    expect(response.statusCode).toBe(403);
  });

  it('rejects updating lab results for another clinic test', async () => {
    const clinicA = await seedClinic({ name: 'A' });
    const clinicB = await seedClinic({ name: 'B' });
    const patientB = await prisma.patient.create({ data: { name: 'P', phone: '0700', clinicId: clinicB.id } });
    const test = await prisma.labTest.create({
      data: { patientId: patientB.id, testName: 'X', results: '', orderedBy: 'someone' },
    });
    const { user, password } = await seedUser({ clinicId: clinicA.id, role: 'NURSE' });
    const { token } = await loginAs(app, user.email, password);

    const response = await app.inject({
      method: 'PATCH',
      url: `/lab/${test.id}`,
      headers: authHeader(token),
      payload: { results: 'tampered', status: 'COMPLETED' },
    });
    expect(response.statusCode).toBe(403);
  });

  it('shares defaults only within the facility and lets only administrators change them', async () => {
    const clinic = await seedClinic();
    const other = await seedClinic();
    const headersFor = async (clinicId: string, role: 'ADMIN' | 'LAB_TECH') => {
      const { user, password } = await seedUser({ clinicId, role });
      return authHeader((await loginAs(app, user.email, password)).token);
    };
    const admin = await headersFor(clinic.id, 'ADMIN');
    const lab = await headersFor(clinic.id, 'LAB_TECH');
    const otherAdmin = await headersFor(other.id, 'ADMIN');
    const collection = `/lab/clinic/${clinic.id}/unit-defaults`;
    const url = `${collection}/${encodeURIComponent('Total T3 (TT3)')}`;
    const payload = { unit: 'ng/mL', low: 0.9, high: 1.9 };
    expect((await app.inject({ method: 'PUT', url, headers: lab, payload })).statusCode).toBe(403);
    expect((await app.inject({ method: 'PUT', url, headers: otherAdmin, payload })).statusCode).toBe(403);
    expect((await app.inject({ method: 'GET', url: collection, headers: otherAdmin })).statusCode).toBe(403);
    for (const invalid of [{ ...payload, unit: 'pmol/L' }, { ...payload, high: 0.8 }, { ...payload, low: '0.9' }, {}]) {
      expect((await app.inject({ method: 'PUT', url, headers: admin, payload: invalid })).statusCode).toBe(400);
    }
    const set = await app.inject({ method: 'PUT', url, headers: admin, payload });
    expect(set.statusCode).toBe(200);
    const read = await app.inject({ method: 'GET', url: collection, headers: lab });
    expect(read.json().defaults).toEqual([{ parameter: 'Total T3 (TT3)', ...payload }]);
    const own = await app.inject({ method: 'GET', url: `/lab/clinic/${other.id}/unit-defaults`, headers: otherAdmin });
    expect(own.json().defaults).toEqual([]);
    expect(await prisma.auditLog.count({ where: { clinicId: clinic.id, entity: 'LabUnitDefault' } })).toBe(1);
    expect((await app.inject({ method: 'PUT', url, headers: admin, payload: { unit: null } })).statusCode).toBe(200);
    expect((await app.inject({ method: 'GET', url: collection, headers: lab })).json().defaults).toEqual([]);
  });

  it.each([
    { name: 'Total T3 (TT3)', value: '2.23', low: 1.4, high: 3, alternate: { unit: 'ng/mL', low: 0.9, high: 1.9 } },
    { name: 'Total T4 (TT4)', value: '110', low: 70, high: 185, alternate: { unit: 'ug/dL', low: 5.4, high: 14.4 } },
  ])('keeps a verified $name result and both PDF paths unchanged after updating the facility default', async ({ name, value, low, high, alternate }) => {
    const clinic = await seedClinic();
    const { user, password } = await seedUser({ clinicId: clinic.id, role: 'ADMIN' });
    const headers = authHeader((await loginAs(app, user.email, password)).token);
    const patient = await prisma.patient.create({ data: { name: 'Sample Patient', phone: '0700', clinicId: clinic.id } });
    const test = await prisma.labTest.create({ data: { patientId: patient.id, testName: 'Thyroid function tests (TFTs)', results: '', orderedBy: user.name } });
    const result = { name, value, unit: 'nmol/L', low, high };
    const save = await app.inject({ method: 'PATCH', url: `/lab/${test.id}`, headers, payload: { values: [result] } });
    expect(save.statusCode).toBe(200);
    expect((await app.inject({ method: 'POST', url: `/lab/${test.id}/verify`, headers })).statusCode).toBe(200);
    const update = await app.inject({
      method: 'PUT', url: `/lab/clinic/${clinic.id}/unit-defaults/${encodeURIComponent(result.name)}`, headers,
      payload: alternate,
    });
    expect(update.statusCode).toBe(200);
    expect(await prisma.labTest.findUnique({ where: { id: test.id } })).toMatchObject({ values: [{ ...result, flag: null }] });
    for (const url of [`/lab/${test.id}/results/pdf?only=1`, `/results/pdf?lab=${test.id}`]) {
      const document = await app.inject({ method: 'GET', url, headers });
      expect(document.statusCode).toBe(200);
      const text = pdfText(document.rawPayload);
      expect(text).toContain(name);
      expect(text).toContain(value);
      expect(text).toContain('nmol/L');
      expect(text).toContain(`${low} - ${high}`);
      expect(text).not.toContain(alternate.unit);
      expect(text).not.toContain(`${alternate.low} - ${alternate.high}`);
    }
  });
});
