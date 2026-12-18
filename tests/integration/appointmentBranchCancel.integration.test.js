'use strict';

/**
 * Appointment fixes: default branch resolution, deleted appointments never keep an active status,
 * and admin reschedule / slot suggestions respect clinic holidays and conflicts.
 * Runs ONLY against the throwaway mongod started by tests/setup.js. Run with:
 *   TELEMEDICINE_SECRET=x npx jest --selectProjects integration --testPathPattern appointmentBranchCancel
 */

jest.mock('dotenv', () => ({ config: () => ({}) }));
jest.mock('../../src/config/redis', () => ({
  getRedis: () => ({
    get: async () => null, set: async () => 'OK', del: async () => 1, incr: async () => 1, expire: async () => 1,
  }),
}));
jest.mock('../../src/jobs/queues', () => new Proxy({}, {
  get: () => ({ add: jest.fn(async () => ({ id: 'q' })), getJob: jest.fn(async () => null), remove: jest.fn(async () => 0) }),
}));
jest.mock('../../src/utils/reminderScheduler', () => ({
  scheduleReminder: jest.fn(async () => null),
  scheduleReminders: jest.fn(async () => []),
  cancelReminder: jest.fn(async () => undefined),
  cancelReminders: jest.fn(async () => undefined),
}));
jest.mock('../../src/websocket', () => ({ emitToUser: jest.fn(), emitToRoom: jest.fn(), emitToTenant: jest.fn() }));

const mongoose = require('mongoose');

const SLUG = 'apptbranch-main';
const admin = { userId: String(new mongoose.Types.ObjectId()), role: 'super_admin' };

let conn;
let Clinic;
let doctorId;
let patientId;

const seedClinic = () => Clinic.updateOne(
  { slug: SLUG },
  {
    $set: {
      slug: SLUG, name: 'Branch Clinic', clinicCode: 'BRN12345', email: 'brn@example.test', status: 'active', deletedAt: null,
      dbUri: `${process.env.PLATFORM_DB_URI.replace(/\/[^/]*$/, '/')}apptbranch_main`,
    },
  },
  { upsert: true },
);

async function seedTenant({ doctorBranch } = {}) {
  for (const m of ['User', 'Branch', 'Patient', 'Appointment', 'Notification', 'QueueEntry', 'ClinicHoliday', 'DoctorSchedule']) {
    await conn.model(m).collection.deleteMany({});
  }
  doctorId = new mongoose.Types.ObjectId();
  await conn.model('User').collection.insertOne({
    _id: doctorId, name: 'Dr. Test', role: 'doctor', isActive: true, deletedAt: null, email: 'dr@test.test',
    ...(doctorBranch ? { branch: doctorBranch } : {}),
    password: 'x', createdAt: new Date(), updatedAt: new Date(),
  });
  patientId = (await conn.model('Patient').create({ name: 'Anita Desai', phone: '9876543210' }))._id;
}

const mkBranch = (code) => conn.model('Branch').create({ name: `Branch ${code}`, code });
const svc = () => require('../../src/modules/appointment/appointment.service');
const book = (overrides = {}) => svc().createAppointment({
  patient: patientId, doctor: doctorId, scheduledAt: '2026-11-10T10:00:00.000Z', duration: 30, type: 'consultation', ...overrides,
}, admin, SLUG);
const mkAppt = (overrides = {}) => conn.model('Appointment').create({
  patient: patientId, doctor: doctorId, scheduledAt: '2026-11-10T10:00:00.000Z', duration: 30, type: 'consultation',
  status: 'confirmed', createdBy: admin.userId, ...overrides,
});

beforeAll(async () => {
  expect(process.env.PLATFORM_DB_URI).toMatch(/^mongodb:\/\/127\.0\.0\.1:\d+/);
  Clinic = require('../../src/models/platform/Clinic');
  await seedClinic();
  conn = await require('../../src/db/tenantConnectionManager').getTenantConnection(SLUG);
});

beforeEach(async () => { await seedClinic(); });

afterAll(async () => {
  await require('../../src/db/tenantConnectionManager').closeAllTenantConnections();
});

describe('default branch resolution', () => {
  test('uses the doctor branch when none is supplied', async () => {
    const b1 = await mkBranch('B1');
    await mkBranch('B2');
    await seedTenant({ doctorBranch: b1._id });
    const a = await book();
    expect(String(a.branch)).toBe(String(b1._id));
  });

  test('uses the clinic only active branch when the doctor has none', async () => {
    await seedTenant();
    const only = await mkBranch('ONLY');
    await mkBranch('GONE').then((b) => conn.model('Branch').collection.updateOne({ _id: b._id }, { $set: { isActive: false } }));
    const a = await book();
    expect(String(a.branch)).toBe(String(only._id));
  });

  test('leaves the branch unset when several branches exist and the doctor has none', async () => {
    await seedTenant();
    await mkBranch('X1');
    await mkBranch('X2');
    const a = await book();
    expect(a.branch).toBeFalsy();
  });

  test('an explicit branch is kept', async () => {
    await seedTenant();
    const b1 = await mkBranch('E1');
    await mkBranch('E2');
    const a = await book({ branch: String(b1._id) });
    expect(String(a.branch)).toBe(String(b1._id));
  });

  test('checking in a branch-less appointment resolves + persists the branch and queues the patient', async () => {
    await seedTenant();
    const only = await mkBranch('Q1');
    const a = await mkAppt(); // legacy: no branch
    expect(a.branch).toBeFalsy();
    const res = await svc().updateAppointment(a._id, { status: 'checked_in' }, admin, SLUG);
    expect(res._queueEntry).toBeTruthy();
    const fresh = await conn.model('Appointment').findById(a._id).lean();
    expect(String(fresh.branch)).toBe(String(only._id));
    const q = await conn.model('QueueEntry').findOne({ appointment: a._id }).lean();
    expect(String(q.branch)).toBe(String(only._id));
  });
});

describe('deleting an appointment', () => {
  test('marks an active appointment cancelled before soft-deleting', async () => {
    await seedTenant();
    const a = await mkAppt();
    await svc().deleteAppointment(a._id, admin, SLUG);
    const raw = await conn.model('Appointment').collection.findOne({ _id: a._id });
    expect(raw.deletedAt).toBeTruthy();
    expect(raw.status).toBe('cancelled');
    expect(raw.cancelledAt).toBeTruthy();
  });

  test('keeps a completed status', async () => {
    await seedTenant();
    const a = await mkAppt({ status: 'completed' });
    await svc().deleteAppointment(a._id, admin, SLUG);
    const raw = await conn.model('Appointment').collection.findOne({ _id: a._id });
    expect(raw.status).toBe('completed');
  });

  test('cancelling via status change without a reason works and stays listed', async () => {
    await seedTenant();
    const a = await mkAppt();
    await svc().updateAppointment(a._id, { status: 'cancelled' }, admin, SLUG);
    const fresh = await conn.model('Appointment').findById(a._id).lean();
    expect(fresh.status).toBe('cancelled');
    expect(fresh.deletedAt).toBeFalsy();
  });
});

describe('admin reschedule and slot suggestions', () => {
  const cr = () => require('../../src/modules/conflictResolution/conflictResolution.service');
  const holiday = (startDate, endDate, extra = {}) => conn.model('ClinicHoliday').create({ name: 'Diwali', startDate, endDate, ...extra });

  test('rejects a reschedule onto a clinic holiday with a 400', async () => {
    await seedTenant();
    const b = await mkBranch('R1');
    const a = await mkAppt({ branch: b._id });
    await holiday(new Date('2026-11-20T00:00:00.000Z'), new Date('2026-11-20T23:59:59.000Z'));
    await expect(cr().rescheduleAppointment(SLUG, String(a._id), '2026-11-20T10:00:00.000Z', admin.userId, 'test'))
      .rejects.toMatchObject({ statusCode: 400, message: expect.stringContaining('holiday') });
    const fresh = await conn.model('Appointment').findById(a._id).lean();
    expect(new Date(fresh.scheduledAt).toISOString()).toBe('2026-11-10T10:00:00.000Z');
  });

  test('rejects a reschedule that overlaps another appointment with a 409', async () => {
    await seedTenant();
    const b = await mkBranch('R2');
    const a = await mkAppt({ branch: b._id });
    await mkAppt({ branch: b._id, scheduledAt: '2026-11-21T10:00:00.000Z' });
    await expect(cr().rescheduleAppointment(SLUG, String(a._id), '2026-11-21T10:15:00.000Z', admin.userId, 'test'))
      .rejects.toMatchObject({ statusCode: 409 });
  });

  test('reschedules to a free working time', async () => {
    await seedTenant();
    const b = await mkBranch('R3');
    const a = await mkAppt({ branch: b._id });
    await cr().rescheduleAppointment(SLUG, String(a._id), '2026-11-22T11:00:00.000Z', admin.userId, 'test');
    const fresh = await conn.model('Appointment').findById(a._id).lean();
    expect(new Date(fresh.scheduledAt).toISOString()).toBe('2026-11-22T11:00:00.000Z');
  });

  test('a one-day holiday stored the way the UI saves it (end date = midnight) still blocks the day', async () => {
    await seedTenant();
    const b = await mkBranch('R2');
    const a = await mkAppt({ branch: b._id });
    await holiday(new Date('2026-11-24T00:00:00.000Z'), new Date('2026-11-24T00:00:00.000Z'));
    await expect(cr().rescheduleAppointment(SLUG, String(a._id), '2026-11-24T11:00:00.000Z', admin.userId, 'test'))
      .rejects.toMatchObject({ statusCode: 400, message: expect.stringContaining('holiday') });
  });

  test('slot suggestions skip a holiday day and work for a branch-less appointment', async () => {
    await seedTenant();
    const b = await mkBranch('S1');
    await conn.model('DoctorSchedule').create({ doctor: doctorId, branch: b._id, isActive: true });
    await holiday(new Date('2030-01-07T00:00:00.000Z'), new Date('2030-01-09T23:59:59.000Z'));
    // branchId omitted: resolved to the clinic's only branch
    const slots = await cr().getNextAvailableSlots(SLUG, String(doctorId), undefined, '2030-01-07T00:00:00.000Z', 3);
    expect(slots.length).toBeGreaterThan(0);
    for (const s of slots) {
      expect(['2030-01-07', '2030-01-08', '2030-01-09']).not.toContain(s.date);
    }
  });
});
