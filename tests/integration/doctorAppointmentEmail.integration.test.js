'use strict';

/**
 * Doctor emails: a confirmed / rescheduled / cancelled appointment must email the DOCTOR at the
 * address on their profile, from the clinic's own approved email account. A clinic with no
 * approved sender sends nothing.
 *
 * Runs ONLY against the throwaway mongod started by tests/setup.js. The real createAppointment,
 * the real models and the real email helper run; only the doctor-schedule check, reminder
 * scheduling, the live socket push and the Redis-backed queue are stubbed. Run with:
 *   TELEMEDICINE_SECRET=x npx jest --selectProjects integration tests/integration/doctorAppointmentEmail.integration.test.js
 */

const mockEmailAdd = jest.fn(async () => ({ id: 'job-1' }));

jest.mock('dotenv', () => ({ config: () => ({}) }));
jest.mock('../../src/config/redis', () => ({
  getRedis: () => ({
    get: async () => null, set: async () => 'OK', del: async () => 1, incr: async () => 1, expire: async () => 1,
  }),
}));
jest.mock('../../src/jobs/queues', () => new Proxy({}, {
  get: (_t, key) => (key === 'emailQueue'
    ? { add: mockEmailAdd }
    : { add: jest.fn(async () => ({ id: 'q' })), getJob: jest.fn(async () => null), remove: jest.fn(async () => 0) }),
}));
jest.mock('../../src/services/availability.service', () => ({
  ...jest.requireActual('../../src/services/availability.service'),
  validateBookingTime: jest.fn(async () => undefined),
}));
jest.mock('../../src/utils/reminderScheduler', () => ({
  scheduleReminder: jest.fn(async () => null),
  scheduleReminders: jest.fn(async () => []),
  cancelReminder: jest.fn(async () => undefined),
  cancelReminders: jest.fn(async () => undefined),
}));
jest.mock('../../src/websocket', () => ({ emitToUser: jest.fn(), emitToRoom: jest.fn(), emitToTenant: jest.fn() }));

const mongoose = require('mongoose');

const SLUG = 'dremail-main';
const admin = { userId: String(new mongoose.Types.ObjectId()), role: 'super_admin' };

let conn;
let Clinic;
let EmailConfig;
let doctorId;
let branchId;
let patientId;

const seedClinic = () => Clinic.updateOne(
  { slug: SLUG },
  {
    $set: {
      slug: SLUG, name: 'Email Clinic', clinicCode: 'EML12345', email: 'eml@example.test', status: 'active', deletedAt: null,
      dbUri: `${process.env.PLATFORM_DB_URI.replace(/\/[^/]*$/, '/')}dremail_main`,
    },
  },
  { upsert: true },
);

const approveSender = (status = 'approved') => EmailConfig.create({
  clinicSlug: SLUG, fromEmail: 'frontdesk@clinic.test', smtpHost: 'smtp.example.test', smtpPort: 587,
  smtpUser: 'frontdesk@clinic.test', smtpPassEnc: 'x', status,
});

async function seedTenant(doctorEmail = 'Dr.Test@Gmail.com') {
  for (const m of ['User', 'Branch', 'Patient', 'Appointment', 'Notification']) {
    await conn.model(m).collection.deleteMany({});
  }
  doctorId = new mongoose.Types.ObjectId();
  const doc = {
    _id: doctorId, name: 'Dr. Vaibhav Jathar', role: 'doctor', isActive: true, deletedAt: null,
    password: 'x', createdAt: new Date(), updatedAt: new Date(),
  };
  if (doctorEmail) doc.email = doctorEmail.toLowerCase();
  await conn.model('User').collection.insertOne(doc);
  const branch = await conn.model('Branch').create({ name: 'Pimpri Branch', code: 'PIM' });
  branchId = branch._id;
  const patient = await conn.model('Patient').create({ name: 'Anita Desai', phone: '9876543210' });
  patientId = patient._id;
}

const book = (overrides = {}) => require('../../src/modules/appointment/appointment.service').createAppointment({
  patient: patientId,
  doctor: doctorId,
  branch: branchId,
  scheduledAt: '2026-11-10T10:00:00.000Z',
  duration: 30,
  type: 'consultation',
  reason: 'Tooth pain',
  ...overrides,
}, admin, SLUG);

beforeAll(async () => {
  expect(process.env.PLATFORM_DB_URI).toMatch(/^mongodb:\/\/127\.0\.0\.1:\d+/);
  Clinic = require('../../src/models/platform/Clinic');
  EmailConfig = require('../../src/models/platform/ClinicEmailConfig');
  await seedClinic();
  conn = await require('../../src/db/tenantConnectionManager').getTenantConnection(SLUG);
});

beforeEach(async () => {
  mockEmailAdd.mockClear();
  mockEmailAdd.mockImplementation(async () => ({ id: 'job-1' }));
  await seedClinic(); // tests/setup.js wipes the platform DB after every test
  await approveSender();
  await seedTenant();
});

afterAll(async () => {
  await require('../../src/db/tenantConnectionManager').closeAllTenantConnections();
});

const update = (id, data) => require('../../src/modules/appointment/appointment.service').updateAppointment(id, data, admin, SLUG);
const requested = async () => {
  const a = await conn.model('Appointment').create({
    patient: patientId, doctor: doctorId, branch: branchId, scheduledAt: '2026-11-10T10:00:00.000Z',
    duration: 30, type: 'consultation', reason: 'Tooth pain', status: 'requested', createdBy: admin.userId,
  });
  mockEmailAdd.mockClear();
  return a;
};
const jobs = () => mockEmailAdd.mock.calls.map(([, j]) => j);

describe('doctor email on appointment events', () => {
  test('a confirmed booking queues one email to the doctor profile address with the details', async () => {
    const appointment = await book();
    expect(appointment._id).toBeTruthy();

    expect(mockEmailAdd).toHaveBeenCalledTimes(1);
    const [jobName, job] = mockEmailAdd.mock.calls[0];
    expect(jobName).toBe('send-email');
    expect(job.type).toBe('doctor-appointment');
    expect(job.payload).toMatchObject({
      tenantSlug: SLUG,
      event: 'confirmed',
      email: 'dr.test@gmail.com',
      name: 'Dr. Vaibhav Jathar',
      clinicName: 'Email Clinic',
      patientName: 'Anita Desai',
      appointmentType: 'consultation',
      duration: 30,
      branchName: 'Pimpri Branch',
      reason: 'Tooth pain',
    });
    expect(new Date(job.payload.scheduledAt).toISOString()).toBe('2026-11-10T10:00:00.000Z');
  });

  test('clinic with no approved sender email: nothing is queued (no platform fallback)', async () => {
    await EmailConfig.deleteMany({});
    await book();
    expect(mockEmailAdd).not.toHaveBeenCalled();
    await EmailConfig.create({
      clinicSlug: SLUG, fromEmail: 'a@clinic.test', smtpHost: 'smtp.example.test', smtpPort: 587,
      smtpUser: 'a@clinic.test', smtpPassEnc: 'x', status: 'pending',
    });
    await book({ scheduledAt: '2026-11-11T10:00:00.000Z' });
    expect(mockEmailAdd).not.toHaveBeenCalled(); // pending is not approved
  });

  test('confirming a requested appointment emails the doctor', async () => {
    const a = await requested();
    await update(a._id, { status: 'confirmed' });
    expect(jobs()).toHaveLength(1);
    expect(jobs()[0].payload).toMatchObject({ event: 'confirmed', patientName: 'Anita Desai', email: 'dr.test@gmail.com' });
  });

  test('cancelling emails the doctor', async () => {
    const a = await requested();
    await update(a._id, { status: 'cancelled' });
    expect(jobs().map((j) => j.payload.event)).toEqual(['cancelled']);
  });

  test('changing the time of a confirmed appointment sends "rescheduled" with the old time', async () => {
    const a = await requested();
    await update(a._id, { status: 'confirmed' });
    mockEmailAdd.mockClear();
    await update(a._id, { scheduledAt: '2026-11-12T15:00:00.000Z' });
    expect(jobs()).toHaveLength(1);
    expect(jobs()[0].payload.event).toBe('rescheduled');
    expect(new Date(jobs()[0].payload.previousScheduledAt).toISOString()).toBe('2026-11-10T10:00:00.000Z');
    expect(new Date(jobs()[0].payload.scheduledAt).toISOString()).toBe('2026-11-12T15:00:00.000Z');
  });

  test('moving a confirmed appointment to another doctor: old doctor cancelled, new doctor confirmed', async () => {
    const other = new mongoose.Types.ObjectId();
    await conn.model('User').collection.insertOne({
      _id: other, name: 'Dr. Other', role: 'doctor', email: 'other@gmail.com', isActive: true, deletedAt: null,
      password: 'x', createdAt: new Date(), updatedAt: new Date(),
    });
    const a = await requested();
    await update(a._id, { status: 'confirmed' });
    mockEmailAdd.mockClear();
    await update(a._id, { doctor: other });
    const out = jobs().map((j) => [j.payload.event, j.payload.email]);
    expect(out).toEqual([['cancelled', 'dr.test@gmail.com'], ['confirmed', 'other@gmail.com']]);
  });

  test('an edit that changes nothing relevant sends nothing', async () => {
    const a = await requested();
    await update(a._id, { status: 'confirmed' });
    mockEmailAdd.mockClear();
    await update(a._id, { reason: 'New reason' });
    expect(mockEmailAdd).not.toHaveBeenCalled();
  });

  test('a doctor with no email on file: booking succeeds, nothing is queued', async () => {
    await seedTenant(null);
    const appointment = await book();
    expect(appointment._id).toBeTruthy();
    expect(mockEmailAdd).not.toHaveBeenCalled();
  });

  test('a queue/mail-server failure never breaks the booking', async () => {
    mockEmailAdd.mockImplementation(async () => { throw new Error('redis is down'); });
    const appointment = await book();
    expect(appointment._id).toBeTruthy();
    expect(await conn.model('Appointment').countDocuments({ _id: appointment._id })).toBe(1);
  });

  test('helper reports (and does not throw) for an unknown appointment', async () => {
    const { queueDoctorAppointmentEmail } = require('../../src/modules/appointment/appointmentEmail');
    const res = await queueDoctorAppointmentEmail({
      tenantSlug: SLUG, appointmentId: new mongoose.Types.ObjectId(), patientName: 'Nobody',
    });
    expect(res).toEqual({ queued: false, reason: 'appointment_not_found' });
    expect(mockEmailAdd).not.toHaveBeenCalled();
  });
});
