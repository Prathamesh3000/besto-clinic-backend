'use strict';

/**
 * Regression test for the "Unknown" patient on Appointments.
 *
 * Deleting a patient soft-deletes them and cancels their FUTURE appointments, but keeps
 * completed / no-show ones as history. The Patient model used to hide soft-deleted
 * patients from populate too, so those history rows came back with `patient: null` and
 * the page showed "Unknown". History lookups now opt out with `withDeleted`.
 *
 * Runs ONLY against the throwaway mongod started by tests/setup.js. Run with:
 *   TELEMEDICINE_SECRET=x npx jest --selectProjects integration tests/integration/historicalPatient.integration.test.js
 */

jest.mock('dotenv', () => ({ config: () => ({}) }));
jest.mock('../../src/config/redis', () => ({
  getRedis: () => ({
    get: async () => null, set: async () => 'OK', del: async () => 1, incr: async () => 1, expire: async () => 1,
  }),
}));

const mongoose = require('mongoose');

const SLUG = 'hist-main';
const admin = { userId: String(new mongoose.Types.ObjectId()), role: 'super_admin' };

let conn;
let Clinic;

const seedClinic = () => Clinic.updateOne(
  { slug: SLUG },
  {
    $set: {
      slug: SLUG, name: 'History Clinic', clinicCode: 'HIST1234', email: 'hist@example.test', status: 'active', deletedAt: null,
      dbUri: `${process.env.PLATFORM_DB_URI.replace(/\/[^/]*$/, '/')}hist_main`,
    },
  },
  { upsert: true },
);

const oid = () => new mongoose.Types.ObjectId();

async function seedAppointment(patient, status, daysAgo) {
  const scheduledAt = new Date(Date.now() - daysAgo * 86400000);
  // raw insert: this test is about the patient lookup, not appointment validation rules
  await conn.model('Appointment').collection.insertOne({
    patient, doctor: oid(), branch: oid(), scheduledAt, duration: 30, type: 'consultation', status, deletedAt: null,
    createdAt: scheduledAt, updatedAt: scheduledAt,
  });
}

beforeAll(async () => {
  expect(process.env.PLATFORM_DB_URI).toMatch(/^mongodb:\/\/127\.0\.0\.1:\d+/);
  Clinic = require('../../src/models/platform/Clinic');
  await seedClinic();
  conn = await require('../../src/db/tenantConnectionManager').getTenantConnection(SLUG);
});

beforeEach(async () => {
  await seedClinic(); // tests/setup.js wipes the platform DB after every test
  await conn.model('Patient').collection.deleteMany({});
  await conn.model('Appointment').collection.deleteMany({});
});

afterAll(async () => {
  await require('../../src/db/tenantConnectionManager').closeAllTenantConnections();
});

async function listAll() {
  const { listAppointments } = require('../../src/modules/appointment/appointment.service');
  const res = await listAppointments({ limit: 50, sort: 'scheduledAt' }, admin, SLUG);
  return res.items.map((a) => (a.toObject ? a.toObject() : a));
}

describe('appointments of a deleted patient', () => {
  test('completed and no-show history keeps the patient name and is marked deleted', async () => {
    const Patient = conn.model('Patient');
    const live = await Patient.create({ name: 'Live Person', phone: '9000000001' });
    const gone = await Patient.create({ name: 'Deleted Person', phone: '9000000002' });
    await Patient.collection.updateOne({ _id: gone._id }, { $set: { deletedAt: new Date() } });

    await seedAppointment(live._id, 'completed', 5);
    await seedAppointment(gone._id, 'completed', 4);
    await seedAppointment(gone._id, 'no_show', 3);

    const items = await listAll();
    expect(items).toHaveLength(3);
    const names = items.map((a) => a.patient && a.patient.name);
    expect(names).toEqual(['Live Person', 'Deleted Person', 'Deleted Person']);

    const deletedRows = items.filter((a) => a.patient.name === 'Deleted Person');
    deletedRows.forEach((a) => expect(a.patient.deletedAt).toBeTruthy());
    expect(items[0].patient.deletedAt).toBeNull();
  });

  test('ordinary patient queries still exclude deleted patients', async () => {
    const Patient = conn.model('Patient');
    await Patient.create({ name: 'Visible', phone: '9000000003' });
    const gone = await Patient.create({ name: 'Hidden', phone: '9000000004' });
    await Patient.collection.updateOne({ _id: gone._id }, { $set: { deletedAt: new Date() } });

    const found = await Patient.find();
    expect(found.map((p) => p.name)).toEqual(['Visible']);
    expect(await Patient.findById(gone._id)).toBeNull();
  });

  test('a patient record that no longer exists at all still comes back as null (UI shows a fallback label)', async () => {
    await seedAppointment(oid(), 'completed', 2);
    const items = await listAll();
    expect(items).toHaveLength(1);
    expect(items[0].patient).toBeNull();
  });
});
