'use strict';

/**
 * Integration test for the owner-dashboard layout (/dashboard-config).
 * Runs against the throwaway mongod started by tests/setup.js; see
 * patientForm.integration.test.js for the safety notes (dotenv mocked, Redis faked).
 */

jest.mock('dotenv', () => ({ config: () => ({}) }));
jest.mock('../../src/config/redis', () => ({
  getRedis: () => ({ get: async () => null, set: async () => 'OK' }),
}));
jest.mock('../../src/middleware/authenticate', () => ({
  authenticate: () => (req, _res, next) => {
    req.user = JSON.parse(req.headers['x-test-user'] || '{}');
    next();
  },
}));
jest.mock('../../src/middleware/tenantResolver', () => ({
  tenantResolver: () => (req, _res, next) => {
    req.tenantSlug = req.headers['x-test-tenant'];
    next();
  },
}));
// Permission-aware stub: resolves from the static role map so PUT can be forbidden.
jest.mock('../../src/middleware/authorize', () => ({
  authorize: (...perms) => (req, res, next) => {
    const { ROLE_PERMISSIONS } = require('../../src/config/permissions');
    const have = ROLE_PERMISSIONS[req.user.role] || [];
    if (perms.every((p) => have.includes(p))) return next();
    return res.status(403).json({ success: false, message: 'Forbidden' });
  },
  authorizeAny: () => (_req, _res, next) => next(),
}));

const http = require('http');
const mongoose = require('mongoose');

const SLUG = 'dc-main';
const KEYS = ['stats', 'newPatients', 'revenue', 'appointments', 'schedule', 'queue', 'doctors', 'quickActions', 'alerts'];

const owner = { userId: String(new mongoose.Types.ObjectId()), role: 'super_admin' };
const doctor = { userId: String(new mongoose.Types.ObjectId()), role: 'doctor' };

let server;
let url;
let Clinic;
let baseUri;

async function call(method, path, { body, user = owner } = {}) {
  const res = await fetch(`${url}${path}`, {
    method,
    headers: { 'content-type': 'application/json', 'x-test-user': JSON.stringify(user), 'x-test-tenant': SLUG },
    body: body ? JSON.stringify(body) : undefined,
  });
  let json = null;
  try { json = await res.json(); } catch (_e) { /* empty */ }
  return { status: res.status, body: json };
}

const count = async () => {
  const conn = await require('../../src/db/tenantConnectionManager').getTenantConnection(SLUG);
  return conn.model('DashboardConfig').countDocuments({});
};

beforeAll(async () => {
  process.env.SQL_ENTITIES = '';
  baseUri = process.env.PLATFORM_DB_URI.replace(/\/[^/]*$/, '/');
  Clinic = require('../../src/models/platform/Clinic');

  const express = require('express');
  const errorHandler = require('../../src/middleware/errorHandler');
  const app = express();
  app.use(express.json());
  app.use('/dashboard-config', require('../../src/modules/dashboardConfig/dashboardConfig.routes'));
  app.use(errorHandler);
  server = http.createServer(app);
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  url = `http://127.0.0.1:${server.address().port}`;
});

beforeEach(async () => { // tests/setup.js wipes the platform DB after every test
  await Clinic.updateOne(
    { slug: SLUG },
    {
      $set: {
        slug: SLUG, name: 'Dash Clinic', clinicCode: 'DASH1234', email: 'dc@example.test',
        status: 'active', deletedAt: null, dbUri: `${baseUri}dc_main`,
      },
    },
    { upsert: true },
  );
  // Tenant DBs are not wiped by tests/setup.js — start each test with no saved layout.
  const conn = await require('../../src/db/tenantConnectionManager').getTenantConnection(SLUG);
  await conn.model('DashboardConfig').deleteMany({});
});

afterAll(async () => {
  if (server) await new Promise((r) => server.close(r));
  const { closeAllTenantConnections } = require('../../src/db/tenantConnectionManager');
  await closeAllTenantConnections();
});

describe('dashboard-config', () => {
  test('GET returns catalogue defaults and creates nothing', async () => {
    const r = await call('GET', '/dashboard-config');
    expect(r.status).toBe(200);
    expect(r.body.data.isDefault).toBe(true);
    expect(r.body.data.widgets.map((w) => w.key)).toEqual(KEYS);
    expect(r.body.data.widgets.every((w) => w.visible && w.label && w.description)).toBe(true);
    expect(await count()).toBe(0);
  });

  test('PUT reorder + hide persists', async () => {
    const widgets = [
      { key: 'alerts', visible: false },
      { key: 'revenue', visible: true },
      { key: 'stats', visible: true },
    ];
    const put = await call('PUT', '/dashboard-config', { body: { widgets } });
    expect(put.status).toBe(200);
    expect(put.body.data.isDefault).toBe(false);

    const g = await call('GET', '/dashboard-config');
    const w = g.body.data.widgets;
    expect(w.slice(0, 3).map((x) => [x.key, x.visible])).toEqual([['alerts', false], ['revenue', true], ['stats', true]]);
    expect(w).toHaveLength(KEYS.length);
    expect(g.body.data.isDefault).toBe(false);
    expect(g.body.data.updatedAt).toBeTruthy();
    expect(await count()).toBe(1);

    await call('PUT', '/dashboard-config', { body: { widgets } });
    expect(await count()).toBe(1);
  });

  test('unknown key -> 400', async () => {
    const r = await call('PUT', '/dashboard-config', { body: { widgets: [{ key: 'bogus', visible: true }] } });
    expect(r.status).toBe(400);
    expect(await count()).toBe(0);
  });

  test('all hidden -> 400', async () => {
    const r = await call('PUT', '/dashboard-config', { body: { widgets: KEYS.map((key) => ({ key, visible: false })) } });
    expect(r.status).toBe(400);
    expect(JSON.stringify(r.body)).toMatch(/At least one widget/);
  });

  test('catalogue key missing from saved config is appended visible', async () => {
    const conn = await require('../../src/db/tenantConnectionManager').getTenantConnection(SLUG);
    await conn.model('DashboardConfig').create({
      widgets: [{ key: 'queue', visible: false }, { key: 'retired', visible: true }],
    });
    const g = await call('GET', '/dashboard-config');
    const w = g.body.data.widgets;
    expect(w.map((x) => x.key)).toEqual(['queue', ...KEYS.filter((k) => k !== 'queue')]);
    expect(w[0].visible).toBe(false);
    expect(w.slice(1).every((x) => x.visible)).toBe(true);
  });

  test('reset deletes the saved config and returns defaults', async () => {
    await call('PUT', '/dashboard-config', { body: { widgets: [{ key: 'alerts', visible: false }] } });
    expect(await count()).toBe(1);
    const r = await call('POST', '/dashboard-config/reset');
    expect(r.status).toBe(200);
    expect(r.body.data.isDefault).toBe(true);
    expect(r.body.data.widgets.map((w) => w.key)).toEqual(KEYS);
    expect(await count()).toBe(0);
  });

  test('read allowed without CLINIC_UPDATE, PUT and reset forbidden', async () => {
    expect((await call('GET', '/dashboard-config', { user: doctor })).status).toBe(200);
    const put = await call('PUT', '/dashboard-config', { user: doctor, body: { widgets: [{ key: 'stats', visible: true }] } });
    expect(put.status).toBe(403);
    expect((await call('POST', '/dashboard-config/reset', { user: doctor })).status).toBe(403);
    expect(await count()).toBe(0);
  });
});
