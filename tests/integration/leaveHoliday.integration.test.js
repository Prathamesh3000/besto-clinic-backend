'use strict';

/**
 * Leave (past-date, approve conflicts, branch filter) and holiday duplicate rules.
 * Runs ONLY against the in-memory mongod from tests/setup.js:
 *   TELEMEDICINE_SECRET=x npx jest --selectProjects integration --testPathPattern leaveHoliday
 */

jest.mock('dotenv', () => ({ config: () => ({}) }));
jest.mock('../../src/config/redis', () => ({
  getRedis: () => ({
    get: async () => null, set: async () => 'OK', del: async () => 1, incr: async () => 1, expire: async () => 1,
  }),
}));

const mongoose = require('mongoose');

const SLUG = 'leave-hol';
const oid = () => new mongoose.Types.ObjectId();
const DAY = 86400000;

let conn;
let Clinic;
let schedule;
let holiday;

const seedClinic = () => Clinic.updateOne(
  { slug: SLUG },
  {
    $set: {
      slug: SLUG, name: 'Leave Clinic', clinicCode: 'LEAV1234', email: 'leave@example.test', status: 'active', deletedAt: null,
      dbUri: `${process.env.PLATFORM_DB_URI.replace(/\/[^/]*$/, '/')}leave_hol`,
    },
  },
  { upsert: true },
);

// Clinic-local (IST) date, N days from today, as YYYY-MM-DD
const istDay = (offset) => new Date(Date.now() + 5.5 * 3600000 + offset * DAY).toISOString().slice(0, 10);

beforeAll(async () => {
  expect(process.env.PLATFORM_DB_URI).toMatch(/^mongodb:\/\/127\.0\.0\.1:\d+/);
  Clinic = require('../../src/models/platform/Clinic');
  await seedClinic();
  conn = await require('../../src/db/tenantConnectionManager').getTenantConnection(SLUG);
  schedule = require('../../src/modules/schedule/schedule.service');
  holiday = require('../../src/modules/holiday/holiday.service');
});

beforeEach(async () => {
  await seedClinic();
  await conn.model('DoctorLeave').collection.deleteMany({});
  await conn.model('ClinicHoliday').collection.deleteMany({});
  await conn.model('Appointment').collection.deleteMany({});
});

afterAll(async () => {
  await require('../../src/db/tenantConnectionManager').closeAllTenantConnections();
});

describe('createLeave past-date rule', () => {
  test('rejects a leave that ended before today', async () => {
    await expect(schedule.createLeave(oid(), { startDate: istDay(-5), endDate: istDay(-2) }, SLUG))
      .rejects.toMatchObject({ statusCode: 400 });
  });

  test('allows an ongoing leave (started earlier, ends today or later)', async () => {
    const leave = await schedule.createLeave(oid(), { startDate: istDay(-2), endDate: istDay(0) }, SLUG);
    expect(leave.status).toBe('pending');
  });

  test('keeps an explicitly approved status', async () => {
    const leave = await schedule.createLeave(oid(), { startDate: istDay(1), endDate: istDay(2), status: 'approved' }, SLUG);
    expect(leave.status).toBe('approved');
  });
});

describe('approveLeave conflicts', () => {
  test('409 with conflicts and stays pending; force approves', async () => {
    const doctor = oid();
    const leave = await schedule.createLeave(doctor, { startDate: istDay(3), endDate: istDay(3) }, SLUG);
    await conn.model('Appointment').collection.insertOne({
      patient: oid(), doctor, branch: oid(), scheduledAt: new Date(`${istDay(3)}T10:00:00.000Z`),
      duration: 30, type: 'consultation', status: 'confirmed', deletedAt: null,
      createdAt: new Date(), updatedAt: new Date(),
    });

    await expect(schedule.approveLeave(doctor, leave._id, SLUG))
      .rejects.toMatchObject({ statusCode: 409, data: { code: 'LEAVE_CONFLICTS', conflictCount: 1 } });
    expect((await conn.model('DoctorLeave').findById(leave._id)).status).toBe('pending');

    const res = await schedule.approveLeave(doctor, leave._id, SLUG, { force: true });
    expect(res.leave.status).toBe('approved');
    expect(res.conflicts).toHaveLength(1);
  });

  test('approves directly when there are no conflicts', async () => {
    const doctor = oid();
    const leave = await schedule.createLeave(doctor, { startDate: istDay(4), endDate: istDay(5) }, SLUG);
    const res = await schedule.approveLeave(doctor, leave._id, SLUG);
    expect(res.leave.status).toBe('approved');
  });
});

describe('getAllLeaves branch filter', () => {
  test('includes all-branch (null) leaves when a branch is selected', async () => {
    const branch = oid();
    const other = oid();
    await schedule.createLeave(oid(), { startDate: istDay(1), endDate: istDay(1), branch: null }, SLUG);
    await schedule.createLeave(oid(), { startDate: istDay(1), endDate: istDay(1), branch }, SLUG);
    await schedule.createLeave(oid(), { startDate: istDay(1), endDate: istDay(1), branch: other }, SLUG);
    const res = await schedule.getAllLeaves({ branch: String(branch) }, SLUG);
    expect(res.items).toHaveLength(2);
  });
});

describe('duplicate holidays', () => {
  const base = { name: 'Diwali', startDate: new Date('2027-11-01T00:00:00Z'), endDate: new Date('2027-11-02T00:00:00Z'), branches: [] };

  test('rejects same name (case-insensitive) with overlapping dates', async () => {
    await holiday.createHoliday(base, oid(), SLUG);
    await expect(holiday.createHoliday({ ...base, name: 'diwali', startDate: new Date('2027-11-02T00:00:00Z'), endDate: new Date('2027-11-03T00:00:00Z') }, oid(), SLUG))
      .rejects.toMatchObject({ statusCode: 409 });
  });

  test('allows same name on non-overlapping dates or different branches', async () => {
    const b1 = oid();
    const b2 = oid();
    await holiday.createHoliday({ ...base, branches: [b1] }, oid(), SLUG);
    await holiday.createHoliday({ ...base, branches: [b2] }, oid(), SLUG);
    await holiday.createHoliday({ ...base, startDate: new Date('2028-11-01T00:00:00Z'), endDate: new Date('2028-11-01T00:00:00Z'), branches: [b1] }, oid(), SLUG);
  });

  test('an all-branches holiday clashes with a branch-specific one', async () => {
    await holiday.createHoliday({ ...base, branches: [oid()] }, oid(), SLUG);
    await expect(holiday.createHoliday(base, oid(), SLUG)).rejects.toMatchObject({ statusCode: 409 });
  });

  test('update excludes itself but rejects clashing with another', async () => {
    const a = await holiday.createHoliday(base, oid(), SLUG);
    const b = await holiday.createHoliday({ ...base, name: 'Holi', startDate: new Date('2027-03-01T00:00:00Z'), endDate: new Date('2027-03-01T00:00:00Z') }, oid(), SLUG);
    await holiday.updateHoliday(a._id, { notes: 'x' }, SLUG);
    await expect(holiday.updateHoliday(b._id, { name: 'Diwali', startDate: base.startDate, endDate: base.endDate }, SLUG))
      .rejects.toMatchObject({ statusCode: 409 });
  });
});
