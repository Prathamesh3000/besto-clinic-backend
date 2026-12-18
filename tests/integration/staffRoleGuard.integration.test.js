'use strict';

/**
 * createStaff protected-role / hierarchy guard. The guard runs before any DB access.
 *   TELEMEDICINE_SECRET=x npx jest --selectProjects integration --testPathPattern staffRoleGuard
 */

jest.mock('dotenv', () => ({ config: () => ({}) }));
jest.mock('../../src/config/redis', () => ({
  getRedis: () => ({
    get: async () => null, set: async () => 'OK', del: async () => 1, incr: async () => 1, expire: async () => 1,
  }),
}));
jest.mock('../../src/modules/role/role.service', () => ({
  getActiveRoleSlugs: async () => ['super_admin', 'admin', 'receptionist'],
  getActiveRolesMap: async () => [
    { slug: 'super_admin', name: 'Super Admin' },
    { slug: 'admin', name: 'Admin' },
    { slug: 'receptionist', name: 'Receptionist' },
  ],
}));

const staff = require('../../src/modules/staff/staff.service');

describe('createStaff role guard', () => {
  test('never creates a super_admin', async () => {
    await expect(staff.createStaff({ role: 'super_admin', email: 'a@x.test' }, 'x', { role: 'super_admin' }))
      .rejects.toMatchObject({ statusCode: 403 });
    await expect(staff.createStaff({ role: 'Super Admin', email: 'a@x.test' }, 'x'))
      .rejects.toMatchObject({ statusCode: 403 });
  });

  test('cannot assign a role at or above the caller level', async () => {
    await expect(staff.createStaff({ role: 'admin', email: 'a@x.test' }, 'x', { role: 'receptionist' }))
      .rejects.toMatchObject({ statusCode: 403 });
    await expect(staff.createStaff({ role: 'admin', email: 'a@x.test' }, 'x', { role: 'admin' }))
      .rejects.toMatchObject({ statusCode: 403 });
  });
});
