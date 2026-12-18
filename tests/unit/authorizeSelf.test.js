'use strict';

jest.mock('../../src/modules/role/role.service', () => ({
  getEffectivePermissions: jest.fn(),
}));
const roleService = require('../../src/modules/role/role.service');
const { authorizeAnyOrSelf } = require('../../src/middleware/authorize');
const { PERMISSIONS } = require('../../src/config/permissions');

const run = async (perms, userId, paramId) => {
  roleService.getEffectivePermissions.mockResolvedValue(perms);
  const mw = authorizeAnyOrSelf([PERMISSIONS.USER_UPDATE], PERMISSIONS.SCHEDULE_MANAGE);
  const next = jest.fn();
  await mw({ user: { role: 'doctor', userId }, tenantSlug: 't', params: { id: paramId } }, {}, next);
  return next.mock.calls[0][0];
};

describe('authorizeAnyOrSelf', () => {
  test('admin permission passes for any record', async () => {
    expect(await run([PERMISSIONS.USER_UPDATE], 'a', 'b')).toBeUndefined();
  });
  test('self permission passes on own record', async () => {
    expect(await run([PERMISSIONS.SCHEDULE_MANAGE], 'a', 'a')).toBeUndefined();
  });
  test("self permission is refused on someone else's record", async () => {
    const err = await run([PERMISSIONS.SCHEDULE_MANAGE], 'a', 'b');
    expect(err && err.statusCode).toBe(403);
  });
  test('no permission is refused even on own record', async () => {
    const err = await run([], 'a', 'a');
    expect(err && err.statusCode).toBe(403);
  });
});
