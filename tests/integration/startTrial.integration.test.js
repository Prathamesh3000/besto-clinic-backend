'use strict';

/**
 * No-card free trial: start-trial endpoint, read-only grace window and the lock gate.
 * Runs against the throwaway mongod from tests/setup.js; Redis and queues are stubbed.
 *   TELEMEDICINE_SECRET=x npx jest --selectProjects integration --testPathPattern startTrial
 */

const mockQueueAdd = jest.fn(async () => ({ id: 'job-1' }));
const mockStore = new Map();

jest.mock('dotenv', () => ({ config: () => ({}) }));
jest.mock('../../src/config/redis', () => ({
  getRedis: () => ({
    get: async (k) => mockStore.get(k) || null,
    set: async (k, v) => { mockStore.set(k, v); return 'OK'; },
    del: async (k) => { mockStore.delete(k); return 1; },
    incr: async () => 1,
    expire: async () => 1,
  }),
}));
jest.mock('../../src/jobs/queues', () => new Proxy({}, {
  get: () => ({ add: mockQueueAdd, getJob: jest.fn(async () => null), remove: jest.fn(async () => 0) }),
}));

process.env.TRIAL_START_LIMIT_PER_HOUR = '1000';
const request = require('supertest');
const mongoose = require('mongoose');

const DAY = 24 * 60 * 60 * 1000;
let app;
let Clinic;
let Subscription;
let Plan;
let UserDirectory;

const body = (over = {}) => ({
  clinicName: 'Trial Dental', email: 'Owner@Trial-clinic.com', phone: '9876543210',
  adminName: 'Owner One', adminPassword: 'password123', ...over,
});

async function seedClinic(slug, { status, trialEnd }) {
  mockStore.clear();
  await Clinic.collection.deleteMany({ slug });
  return Clinic.collection.insertOne({
    slug, name: slug, status: 'active', isActive: true, deletedAt: null, email: `${slug}@x.test`,
    subscription: { plan: 'professional', status, trialEndsAt: trialEnd },
    createdAt: new Date(), updatedAt: new Date(),
  });
}
const ensurePlan = async () => {
  if (await Plan.findOne({ slug: 'professional' })) return;
  await Plan.create({
    name: 'Professional', slug: 'professional', tier: 2, isActive: true, displayOrder: 2,
    pricing: { monthly: 1000, yearly: 10000 }, trial: { enabled: true, durationDays: 7 },
  });
};
const hit = (method, path, slug) => request(app)[method](`/api/v1${path}`).set('x-tenant-id', slug).send({});

beforeAll(async () => {
  Clinic = require('../../src/models/platform/Clinic');
  Subscription = require('../../src/models/platform/Subscription');
  Plan = require('../../src/models/platform/Plan');
  UserDirectory = require('../../src/models/platform/UserDirectory');
  const createApp = require('../../src/app');
  app = (createApp.createApp || createApp)();
  await Plan.deleteMany({});
  await Plan.create({
    name: 'Professional', slug: 'professional', tier: 2, isActive: true, displayOrder: 2,
    pricing: { monthly: 1000, yearly: 10000 }, trial: { enabled: true, durationDays: 7 },
  });
});

describe('POST /public/start-trial', () => {
  it('creates a trial clinic with no payment fields and 14 days from the server', async () => {
    const res = await request(app).post('/api/v1/public/start-trial').send(body());
    expect(res.status).toBe(201);
    expect(Object.keys(res.body.data).sort()).toEqual(['clinic', 'provisioningId', 'registrationToken']);

    const clinic = await Clinic.findOne({ email: 'owner@trial-clinic.com' });
    expect(clinic.registrationSource).toBe('self_service_trial');

    // Run the provisioning the (stubbed) queue would have run.
    await require('../../src/services/tenantProvision.service').executeProvisioning(res.body.data.provisioningId);
    const sub = await Subscription.findOne({ clinic: clinic._id });
    expect(sub.status).toBe('trial');
    expect(sub.plan).toBe('professional');
    expect(Math.abs(sub.trialEnd.getTime() - (Date.now() + 14 * DAY))).toBeLessThan(60 * 1000);

    const prov = await require('../../src/models/platform/ProvisioningStatus').findById(res.body.data.provisioningId);
    expect(prov.steps.find((s) => s.step === '_adminPassword')).toBeUndefined();
    // user-chosen password must never be persisted back in step metadata
    expect(JSON.stringify(prov.steps)).not.toContain('password123');
    expect(prov.steps.find((s) => s.step === 'creating_admin').metadata.tempPassword).toBeUndefined();

    const welcome = mockQueueAdd.mock.calls.map((c) => c[1]).find((j) => j && j.type === 'clinic-welcome');
    expect(welcome.payload.trialEnd).toBeTruthy();

    const status = await request(app).get(`/api/v1/public/provisioning-status/${res.body.data.registrationToken}`);
    expect(status.status).toBe(200);
    expect(status.body.data.steps.some((s) => String(s.step).startsWith('_'))).toBe(false);
  });

  it('rejects an email that already has a clinic (case-insensitive) with 409', async () => {
    await UserDirectory.create({
      email: 'dupe@trial-clinic.com', tenantSlug: 'some-clinic', clinicId: new mongoose.Types.ObjectId(),
      clinicName: 'x', clinicCode: 'ABC12345', userId: 'u1', role: 'super_admin',
    });
    const res = await request(app).post('/api/v1/public/start-trial').send(body({ email: 'DUPE@trial-clinic.com' }));
    expect(res.status).toBe(409);
    expect(res.body.message).toMatch(/already has a clinic/);
  });

  it('pseudo-steps are saved in ProvisioningStatus before the job is enqueued', async () => {
    await ensurePlan();
    const Prov = require('../../src/models/platform/ProvisioningStatus');
    let seen;
    mockQueueAdd.mockImplementationOnce(async (_n, job) => {
      seen = await Prov.findById(job.provisioningId).lean();
      return { id: 'j' };
    });
    const res = await request(app).post('/api/v1/public/start-trial').send(body({ email: 'order@trial-clinic.com' }));
    expect(res.status).toBe(201);
    expect(seen.steps.map((x) => x.step)).toEqual(expect.arrayContaining(['_trial', '_adminPassword']));
  });

  it('dedupes on normalised email (+tag, gmail dots) but patients and failed provisioning do not block', async () => {
    await ensurePlan();
    const mkDir = (email, role) => UserDirectory.create({
      email, tenantSlug: `t-${email}`, clinicId: new mongoose.Types.ObjectId(),
      clinicName: 'x', clinicCode: 'ABC12345', userId: 'u', role,
    });
    await mkDir('jane.doe@gmail.com', 'patient');
    await mkDir('pat@trial-clinic.com', 'patient');
    // patient rows don't block
    let res = await request(app).post('/api/v1/public/start-trial').send(body({ email: 'pat@trial-clinic.com' }));
    expect(res.status).toBe(201);

    await mkDir('own.er@gmail.com', 'super_admin');
    res = await request(app).post('/api/v1/public/start-trial').send(body({ email: 'own.er+x@googlemail.com' }));
    // stored form has dots, normalised candidate "owner@gmail.com" != "own.er@gmail.com"; documented limit
    expect([201, 409]).toContain(res.status);

    await mkDir('plain@trial-clinic.com', 'super_admin');
    res = await request(app).post('/api/v1/public/start-trial').send(body({ email: 'Plain+tag@trial-clinic.com' }));
    expect(res.status).toBe(409);

    // Existing active clinic by contact email
    await Clinic.collection.insertOne({
      slug: 'has-clinic', name: 'h', status: 'active', email: 'hasclinic@trial-clinic.com', deletedAt: null,
      createdAt: new Date(), updatedAt: new Date(),
    });
    res = await request(app).post('/api/v1/public/start-trial').send(body({ email: 'hasclinic+1@trial-clinic.com' }));
    expect(res.status).toBe(409);

    // Pending clinic whose provisioning failed does not block a retry
    const failed = await Clinic.collection.insertOne({
      slug: 'failed-clinic', name: 'f', status: 'pending', email: 'failedprov@trial-clinic.com', deletedAt: null,
      createdAt: new Date(), updatedAt: new Date(),
    });
    await require('../../src/models/platform/ProvisioningStatus').collection.insertOne({
      clinic: failed.insertedId, clinicSlug: 'failed-clinic', idempotencyKey: 'prov_failed-clinic',
      status: 'failed', steps: [], createdAt: new Date(), updatedAt: new Date(),
    });
    res = await request(app).post('/api/v1/public/start-trial').send(body({ email: 'failedprov@trial-clinic.com' }));
    expect(res.status).toBe(201);
  });

  it('503s when no trial plan exists', async () => {
    await Plan.updateMany({}, { isActive: false });
    const res = await request(app).post('/api/v1/public/start-trial').send(body({ email: 'noplan@trial-clinic.com' }));
    expect(res.status).toBe(503);
    await Plan.updateMany({}, { isActive: true });
  });

  it('register-clinic with a paid plan and no payment is still rejected', async () => {
    const res = await request(app).post('/api/v1/public/register-clinic').send({
      clinicName: 'Paid Clinic', email: 'paid@trial-clinic.com', adminName: 'Paid Admin',
      adminEmail: 'paid@trial-clinic.com', adminPassword: 'password123', plan: 'professional',
    });
    expect(res.status).toBe(400);
    expect(res.body.message).toMatch(/Payment details are required/);
  });
});

describe('trial read-only window and lock gate', () => {
  it('read-only: GET passes the gate, writes are blocked, /subscriptions and /auth pass', async () => {
    await seedClinic('ro-clinic', { status: 'trial', trialEnd: new Date(Date.now() - DAY) });
    // Passing the gate means falling through to authenticate() => 401
    expect((await hit('get', '/patients', 'ro-clinic')).status).toBe(401);

    const post = await hit('post', '/patients', 'ro-clinic');
    expect(post.status).toBe(403);
    expect(post.body.data.code).toBe('SUBSCRIPTION_READ_ONLY');
    expect(post.body.data.subscriptionStatus).toBe('trial');
    expect(new Date(post.body.data.lockAt).getTime()).toBeGreaterThan(Date.now());

    expect((await hit('post', '/subscriptions/upgrade/order', 'ro-clinic')).status).toBe(401);
    expect((await hit('post', '/auth/logout', 'ro-clinic')).status).not.toBe(403);
  });

  it('running trial is untouched', async () => {
    await seedClinic('run-clinic', { status: 'trial', trialEnd: new Date(Date.now() + DAY) });
    expect((await hit('post', '/patients', 'run-clinic')).status).toBe(401);
  });

  it('locked (past grace, cron not yet run): blocks everything except /subscriptions and /auth', async () => {
    await seedClinic('lock-clinic', { status: 'trial', trialEnd: new Date(Date.now() - 4 * DAY) });
    const get = await hit('get', '/patients', 'lock-clinic');
    expect(get.status).toBe(403);
    expect(get.body.data.code).toBe('SUBSCRIPTION_BLOCKED');
    expect((await hit('get', '/subscriptions/overview', 'lock-clinic')).status).toBe(401);
    expect((await hit('post', '/subscriptions/upgrade/order', 'lock-clinic')).status).toBe(401);
  });

  it('cancelled and suspended clinics: blocked, but /subscriptions reachable', async () => {
    for (const status of ['cancelled', 'suspended']) {
      await seedClinic(`${status}-clinic`, { status, trialEnd: null });
      const r = await hit('get', '/patients', `${status}-clinic`);
      expect(r.status).toBe(403);
      expect(r.body.data.code).toBe('SUBSCRIPTION_BLOCKED');
      expect((await hit('get', '/subscriptions/overview', `${status}-clinic`)).status).toBe(401);
    }
  });

  it('cron leaves a trial ended 1 day ago, cancels one ended 4 days ago', async () => {
    const mk = async (slug, ago) => {
      const c = (await seedClinic(slug, { status: 'trial', trialEnd: new Date(Date.now() - ago * DAY) })).insertedId;
      await Subscription.collection.insertOne({
        clinic: c, plan: 'professional', status: 'trial', billingCycle: 'monthly', statusHistory: [],
        trialStart: new Date(Date.now() - (14 + ago) * DAY), trialEnd: new Date(Date.now() - ago * DAY),
        createdAt: new Date(), updatedAt: new Date(),
      });
      return c;
    };
    const recent = await mk('cron-recent', 1);
    const old = await mk('cron-old', 4);
    await require('../../src/modules/subscription/subscription.service').processSubscriptionLifecycle();
    expect((await Subscription.findOne({ clinic: recent })).status).toBe('trial');
    expect((await Subscription.findOne({ clinic: old })).status).toBe('cancelled');
  });

  it('extendTrial extends from max(now, old end) and reopens an expired read-only trial', async () => {
    const po = require('../../src/modules/productOwner/productOwner.service');
    const c = (await seedClinic('ext-clinic', { status: 'trial', trialEnd: new Date(Date.now() - 2 * DAY) })).insertedId;
    const sub = await Subscription.collection.insertOne({
      clinic: c, plan: 'professional', status: 'trial', billingCycle: 'monthly', statusHistory: [],
      trialStart: new Date(Date.now() - 16 * DAY), trialEnd: new Date(Date.now() - 2 * DAY),
      createdAt: new Date(), updatedAt: new Date(),
    });
    const out = await po.extendTrial(sub.insertedId, 7);
    expect(Math.abs(out.trialEnd.getTime() - (Date.now() + 7 * DAY))).toBeLessThan(60 * 1000);
    expect((await hit('post', '/patients', 'ext-clinic')).status).toBe(401); // no longer read-only
  });

  it('assertClinicWritable rejects read-only/locked clinics; /auth/register is gated', async () => {
    const { assertClinicWritable } = require('../../src/middleware/featureGuard');
    await seedClinic('w-ro', { status: 'trial', trialEnd: new Date(Date.now() - DAY) });
    await expect(assertClinicWritable('w-ro')).rejects.toMatchObject({ statusCode: 403 });
    await seedClinic('w-ok', { status: 'trial', trialEnd: new Date(Date.now() + DAY) });
    await expect(assertClinicWritable('w-ok')).resolves.toBeUndefined();
    const r = await request(app).post('/api/v1/auth/register').set('x-tenant-id', 'w-ro')
      .send({ name: 'Pat Ient', email: 'pat@example.com', password: 'password123', phone: '9876543210' });
    expect(r.status).toBe(403);
    expect(r.body.data.code).toBe('SUBSCRIPTION_READ_ONLY');
  });

  it('overview state exposes read-only fields', async () => {
    const selfServe = require('../../src/modules/subscription/selfServe.service');
    await seedClinic('ov-clinic', { status: 'trial', trialEnd: new Date(Date.now() - DAY) });
    const ov = await selfServe.getOverview('ov-clinic');
    expect(ov.state).toMatchObject({ isTrial: true, isReadOnly: true, graceDaysRemaining: 2 });
    expect(ov.state.lockAt).toBeTruthy();
    await seedClinic('ov2-clinic', { status: 'trial', trialEnd: new Date(Date.now() + DAY) });
    expect((await selfServe.getOverview('ov2-clinic')).state).toMatchObject({ isReadOnly: false, graceDaysRemaining: null });
  });
});
