'use strict';

/**
 * Forgot / reset password for patients, clinic staff and platform users.
 * In-memory mongod (tests/setup.js); Redis and the email queue are stubbed.
 *   TELEMEDICINE_SECRET=x npx jest --selectProjects integration --testPathPattern passwordReset
 */

const mockQueueAdd = jest.fn(async () => ({ id: 'job-1' }));
const mockDel = jest.fn(async () => 1);

jest.mock('dotenv', () => ({ config: () => ({}) }));
jest.mock('../../src/config/redis', () => ({
  getRedis: () => {
    // Make the rate limiter fall back to its in-memory store (as in dev without Redis).
    if (new Error().stack.includes('createLimiter')) throw new Error('redis unavailable');
    return { get: async () => null, set: async () => 'OK', del: mockDel, hdel: async () => 1, hset: async () => 1, hget: async () => null, incr: async () => 1, expire: async () => 1 };
  },
}));
jest.mock('../../src/jobs/queues', () => new Proxy({}, {
  get: (_t, key) => (key === 'emailQueue'
    ? { add: mockQueueAdd }
    : { add: jest.fn(async () => ({ id: 'q' })), getJob: jest.fn(async () => null), remove: jest.fn(async () => 0) }),
}));

process.env.PASSWORD_RESET_IP_MAX = '1000';
process.env.PASSWORD_RESET_EMAIL_MAX = '3';

const request = require('supertest');

const SLUG = 'pwreset-clinic';
const CODE = 'PWR12345';
const GENERIC = 'If an account exists for that email, we have sent a reset link';

let app; let conn; let Clinic; let UserDirectory; let PlatformUser; let PlatformPasswordReset; let authService;

async function seedUser(email, over = {}) {
  const u = await conn.model('User').create({
    name: 'Test Person', email, password: 'OldPassw0rd!', role: 'patient', isActive: true, ...over,
  });
  await UserDirectory.create({
    email, tenantSlug: SLUG, clinicId: (await Clinic.findOne({ slug: SLUG }))._id,
    clinicName: 'PW Clinic', clinicCode: CODE, userId: String(u._id), role: u.role,
  });
  return u;
}
const jobs = () => mockQueueAdd.mock.calls.map(([, j]) => j).filter((j) => j.type === 'password-reset');
const tokenFrom = (job) => new URL(job.payload.resetUrl).searchParams.get('token');
const forgot = (body) => request(app).post('/api/v1/public/forgot-password').send(body);
const reset = (body) => request(app).post('/api/v1/public/reset-password').send(body);

beforeAll(async () => {
  Clinic = require('../../src/models/platform/Clinic');
  UserDirectory = require('../../src/models/platform/UserDirectory');
  PlatformUser = require('../../src/models/platform/PlatformUser');
  PlatformPasswordReset = require('../../src/models/platform/PlatformPasswordReset');
  authService = require('../../src/modules/auth/auth.service');
  const createApp = require('../../src/app');
  app = (createApp.createApp || createApp)();
  await Clinic.updateOne({ slug: SLUG }, { $set: {
    slug: SLUG, name: 'PW Clinic', clinicCode: CODE, email: 'pw@example.test', status: 'active', deletedAt: null,
    dbUri: `${process.env.PLATFORM_DB_URI.replace(/\/[^/]*$/, '/')}pwreset_clinic`,
  } }, { upsert: true });
  conn = await require('../../src/db/tenantConnectionManager').getTenantConnection(SLUG);
});

beforeEach(async () => {
  mockQueueAdd.mockClear();
  mockDel.mockClear();
  await conn.model('User').collection.deleteMany({});
  // tests/setup.js wipes the platform DB after each test
  await Clinic.updateOne({ slug: SLUG }, { $set: {
    slug: SLUG, name: 'PW Clinic', clinicCode: CODE, email: 'pw@example.test', status: 'active', deletedAt: null,
    dbUri: `${process.env.PLATFORM_DB_URI.replace(/\/[^/]*$/, '/')}pwreset_clinic`,
  } }, { upsert: true });
});

afterAll(async () => {
  await require('../../src/db/tenantConnectionManager').closeAllTenantConnections();
});

describe('tenant users (patients + staff)', () => {
  test('unknown email gets the generic 200 and nothing is queued', async () => {
    const res = await forgot({ email: 'nobody@example.com', clinicCode: CODE });
    expect(res.status).toBe(200);
    expect(res.body.message).toBe(GENERIC);
    const res2 = await forgot({ email: 'nobody@example.com' });
    expect(res2.status).toBe(200);
    expect(res2.body.message).toBe(GENERIC);
    expect(jobs()).toHaveLength(0);
  });

  test('unknown clinic gets the same generic response', async () => {
    const res = await forgot({ email: 'x@example.com', clinicCode: 'NOPE0000' });
    expect(res.status).toBe(200);
    expect(res.body.message).toBe(GENERIC);
  });

  test('known patient: one job, token in URL, only the hash is stored, token not in response', async () => {
    await seedUser('pat1@example.com');
    const res = await forgot({ email: 'Pat1@Example.com', clinicCode: CODE });
    expect(res.status).toBe(200);
    expect(res.body.message).toBe(GENERIC);
    expect(jobs()).toHaveLength(1);
    const job = jobs()[0];
    expect(job.payload.email).toBe('pat1@example.com');
    expect(job.payload.resetUrl).toMatch(/\/patient\/reset-password\?token=[0-9a-f]{64}&clinic=PWR12345$/);
    const token = tokenFrom(job);
    expect(JSON.stringify(res.body)).not.toContain(token);

    const stored = await conn.model('User').findOne({ email: 'pat1@example.com' }).select('+passwordResetToken +passwordResetExpires');
    expect(stored.passwordResetToken).not.toBe(token);
    expect(stored.passwordResetToken).toBe(require('crypto').createHash('sha256').update(token).digest('hex'));
    const ttl = stored.passwordResetExpires.getTime() - Date.now();
    expect(ttl).toBeGreaterThan(59 * 60 * 1000);
    expect(ttl).toBeLessThanOrEqual(60 * 60 * 1000);
  });

  test('without a clinic the email is resolved through the UserDirectory; staff link goes to the clinic page', async () => {
    await seedUser('staff1@example.com', { role: 'receptionist' });
    const res = await forgot({ email: 'staff1@example.com' });
    expect(res.status).toBe(200);
    expect(jobs()).toHaveLength(1);
    expect(jobs()[0].payload.resetUrl).toContain('/clinic/reset-password?token=');
  });

  test('reset changes the password, is single use, and revokes sessions', async () => {
    const u = await seedUser('pat2@example.com');
    await forgot({ email: 'pat2@example.com', clinicCode: CODE });
    const token = tokenFrom(jobs()[0]);

    const ok = await reset({ token, newPassword: 'BrandNewPass1', clinicCode: CODE });
    expect(ok.status).toBe(200);
    expect(mockDel).toHaveBeenCalledWith(`auth:refresh:devices:${u._id}`);

    const login = await authService.login({ email: 'pat2@example.com', password: 'BrandNewPass1' }, SLUG);
    expect(login.accessToken).toBeTruthy();
    await expect(authService.login({ email: 'pat2@example.com', password: 'OldPassw0rd!' }, SLUG)).rejects.toThrow();

    const again = await reset({ token, newPassword: 'AnotherPass22', clinicCode: CODE });
    expect(again.status).toBe(400);
    const stored = await conn.model('User').findOne({ email: 'pat2@example.com' }).select('+passwordResetToken');
    expect(stored.passwordResetToken).toBeUndefined();
  });

  test('a newer request invalidates the older token', async () => {
    await seedUser('pat3@example.com');
    await forgot({ email: 'pat3@example.com', clinicCode: CODE });
    await forgot({ email: 'pat3@example.com', clinicCode: CODE });
    const [t1, t2] = jobs().map(tokenFrom);
    expect((await reset({ token: t1, newPassword: 'BrandNewPass1', clinicCode: CODE })).status).toBe(400);
    expect((await reset({ token: t2, newPassword: 'BrandNewPass1', clinicCode: CODE })).status).toBe(200);
  });

  test('invalid, expired and weak-password attempts are rejected', async () => {
    await seedUser('pat4@example.com');
    await forgot({ email: 'pat4@example.com', clinicCode: CODE });
    const token = tokenFrom(jobs()[0]);

    expect((await reset({ token: 'a'.repeat(64), newPassword: 'BrandNewPass1', clinicCode: CODE })).status).toBe(400);
    expect((await reset({ token, newPassword: 'short', clinicCode: CODE })).status).toBe(400);

    await conn.model('User').collection.updateOne({ email: 'pat4@example.com' }, { $set: { passwordResetExpires: new Date(Date.now() - 1000) } });
    const expired = await reset({ token, newPassword: 'BrandNewPass1', clinicCode: CODE });
    expect(expired.status).toBe(400);
    await expect(authService.login({ email: 'pat4@example.com', password: 'OldPassw0rd!' }, SLUG)).resolves.toBeTruthy();
  });

  test('inactive user gets the generic response and no email', async () => {
    await seedUser('gone@example.com', { isActive: false });
    const res = await forgot({ email: 'gone@example.com', clinicCode: CODE });
    expect(res.status).toBe(200);
    expect(res.body.message).toBe(GENERIC);
    expect(jobs()).toHaveLength(0);
  });

  test('per-email rate limit kicks in after 3 requests', async () => {
    await seedUser('limited@example.com');
    for (let i = 0; i < 3; i += 1) {
      expect((await forgot({ email: 'limited@example.com', clinicCode: CODE })).status).toBe(200);
    }
    expect((await forgot({ email: 'limited@example.com', clinicCode: CODE })).status).toBe(429);
    expect(jobs()).toHaveLength(3);
  });

  test('token never appears in any response in production mode', async () => {
    const prev = process.env.NODE_ENV;
    process.env.NODE_ENV = 'production';
    try {
      await seedUser('prod@example.com');
      const res = await forgot({ email: 'prod@example.com', clinicCode: CODE });
      expect(JSON.stringify(res.body)).not.toContain(tokenFrom(jobs()[0]));
      expect(JSON.stringify(res.body)).not.toMatch(/[0-9a-f]{64}/);
    } finally {
      process.env.NODE_ENV = prev;
    }
  });

  test('legacy /auth/forgot-password also emails instead of returning the token', async () => {
    await seedUser('legacy@example.com');
    const res = await request(app).post('/api/v1/auth/forgot-password').set('x-tenant-id', SLUG).send({ email: 'legacy@example.com' });
    expect(res.status).toBe(200);
    expect(res.body.message).toBe(GENERIC);
    expect(res.body.data).toBeUndefined();
    expect(jobs()).toHaveLength(1);
  });
});

describe('platform users', () => {
  const pforgot = (email) => request(app).post('/api/v1/auth/platform/forgot-password').send({ email });
  const preset = (body) => request(app).post('/api/v1/auth/platform/reset-password').send(body);

  test('unknown platform email: generic 200, no job', async () => {
    const res = await pforgot('nope@bestoclinic.com');
    expect(res.status).toBe(200);
    expect(res.body.message).toBe(GENERIC);
    expect(jobs()).toHaveLength(0);
  });

  test('full platform flow: hashed token, reset, single use, login with new password', async () => {
    const owner = await PlatformUser.create({ name: 'Owner', email: 'owner@bestoclinic.com', password: 'OwnerOldPass1' });
    const res = await pforgot('Owner@bestoclinic.com');
    expect(res.status).toBe(200);
    expect(jobs()).toHaveLength(1);
    const token = tokenFrom(jobs()[0]);
    expect(jobs()[0].payload.resetUrl).toContain('/platform/reset-password?token=');
    expect(JSON.stringify(res.body)).not.toContain(token);

    const row = await PlatformPasswordReset.findOne({ userId: owner._id });
    expect(row.tokenHash).not.toBe(token);

    expect((await preset({ token, newPassword: 'short' })).status).toBe(400);
    expect((await preset({ token, newPassword: 'OwnerNewPass22' })).status).toBe(200);
    expect(mockDel).toHaveBeenCalledWith(`auth:refresh:devices:${owner._id}`);
    expect((await preset({ token, newPassword: 'OwnerNewPass33' })).status).toBe(400);

    // (platform login needs a connected platform DB handle; compare through the model, as login does)
    const fresh = await PlatformUser.findById(owner._id).select('+password');
    expect(await fresh.comparePassword('OwnerNewPass22')).toBe(true);
    expect(await fresh.comparePassword('OwnerOldPass1')).toBe(false);
  });

  test('inactive platform user gets no email; expired token rejected', async () => {
    await PlatformUser.create({ name: 'Off', email: 'off@bestoclinic.com', password: 'OwnerOldPass1', isActive: false });
    await pforgot('off@bestoclinic.com');
    expect(jobs()).toHaveLength(0);

    await PlatformUser.create({ name: 'On', email: 'on@bestoclinic.com', password: 'OwnerOldPass1' });
    await pforgot('on@bestoclinic.com');
    const token = tokenFrom(jobs()[0]);
    await PlatformPasswordReset.updateMany({}, { expiresAt: new Date(Date.now() - 1000) });
    expect((await preset({ token, newPassword: 'OwnerNewPass22' })).status).toBe(400);
  });
});
