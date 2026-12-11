'use strict';

const { isPrivateAddress, resolvePublicHost, ALLOWED_PORTS } = require('../../src/modules/emailSettings/smtpHost');

describe('isPrivateAddress', () => {
  test.each(['127.0.0.1', '10.1.2.3', '192.168.0.9', '172.16.5.5', '172.31.255.1', '169.254.169.254', '100.64.0.1', '0.0.0.0', '::1', 'fe80::1', 'fd00::1', '::ffff:10.0.0.1'])(
    '%s is private', (ip) => expect(isPrivateAddress(ip)).toBe(true),
  );
  test.each(['8.8.8.8', '142.250.80.109', '172.32.0.1', '2607:f8b0:4004:c07::6c'])(
    '%s is public', (ip) => expect(isPrivateAddress(ip)).toBe(false),
  );
});

describe('resolvePublicHost', () => {
  test('rejects non-mail ports', async () => {
    await expect(resolvePublicHost('8.8.8.8', 6379)).rejects.toThrow(/port/i);
    expect(ALLOWED_PORTS).toEqual([25, 465, 587, 2525]);
  });
  test('rejects private IPs and localhost', async () => {
    await expect(resolvePublicHost('10.0.0.5', 587)).rejects.toThrow(/not allowed/i);
    await expect(resolvePublicHost('127.0.0.1', 587)).rejects.toThrow(/not allowed/i);
    await expect(resolvePublicHost('localhost', 587)).rejects.toThrow(/not allowed/i);
  });
  test('accepts a public IP as is', async () => {
    await expect(resolvePublicHost('8.8.8.8', 587)).resolves.toBe('8.8.8.8');
  });
});
