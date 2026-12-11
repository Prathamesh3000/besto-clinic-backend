'use strict';

/**
 * Clinic sender email: save -> verification code -> approved; wrong/expired codes; the worker
 * only gets a sender once approved; the password is stored encrypted and never returned.
 *   TELEMEDICINE_SECRET=x npx jest --selectProjects integration --testPathPattern emailSettings
 */

const mockSendMail = jest.fn(async () => ({ messageId: 'm1' }));
const mockVerify = jest.fn(async () => true);
const mockClose = jest.fn();

jest.mock('dotenv', () => ({ config: () => ({}) }));
jest.mock('nodemailer', () => ({
  createTransport: jest.fn(() => ({ verify: mockVerify, sendMail: mockSendMail, close: mockClose })),
}));
jest.mock('../../src/modules/emailSettings/smtpHost', () => ({
  ...jest.requireActual('../../src/modules/emailSettings/smtpHost'),
  resolvePublicHost: jest.fn(async () => '8.8.8.8'),
}));

const SLUG = 'es-clinic';
const user = { userId: 'u1' };
const body = (over = {}) => ({
  smtpHost: 'smtp.gmail.com', smtpPort: 587, smtpUser: 'Owner@Clinic.test',
  smtpPass: 'abcd efgh ijkl mnop', fromName: 'Smile Clinic', ...over,
});
let svc;
let Config;

const sentCode = () => {
  const mail = mockSendMail.mock.calls.at(-1)[0];
  return mail.subject.match(/^(\d{6})/)[1];
};

beforeAll(() => {
  svc = require('../../src/modules/emailSettings/emailSettings.service');
  Config = require('../../src/models/platform/ClinicEmailConfig');
});
beforeEach(() => { mockSendMail.mockClear(); mockVerify.mockReset(); mockVerify.mockResolvedValue(true); });

describe('clinic sender email', () => {
  test('save tests the login, emails a code to the address and stays pending', async () => {
    const st = await svc.saveAndSendCode(SLUG, body(), user);
    expect(mockVerify).toHaveBeenCalledTimes(1);
    expect(st).toMatchObject({ configured: true, status: 'pending', fromEmail: 'owner@clinic.test', smtpHost: 'smtp.gmail.com' });
    expect(st.smtpPassEnc).toBeUndefined();
    const mail = mockSendMail.mock.calls[0][0];
    expect(mail.to).toBe('owner@clinic.test');
    expect(mail.from).toContain('owner@clinic.test');
    expect(sentCode()).toMatch(/^\d{6}$/);
    expect(await svc.getApprovedSender(SLUG)).toBeNull(); // not usable until approved
  });

  test('password is stored encrypted (spaces stripped) and the sender decrypts it', async () => {
    await svc.saveAndSendCode(SLUG, body(), user);
    const raw = await Config.findOne({ clinicSlug: SLUG }).select('+smtpPassEnc');
    expect(raw.smtpPassEnc).not.toContain('abcd');
    const nodemailer = require('nodemailer');
    await svc.verifyCode(SLUG, sentCode(), user);
    const sender = await svc.getApprovedSender(SLUG);
    expect(nodemailer.createTransport).toHaveBeenLastCalledWith(expect.objectContaining({
      host: '8.8.8.8', auth: { user: 'Owner@Clinic.test', pass: 'abcdefghijklmnop' }, tls: { servername: 'smtp.gmail.com' },
    }));
    await sender.send({ to: 'dr@x.com', subject: 's', text: 't' });
    expect(mockSendMail.mock.calls.at(-1)[0]).toMatchObject({ to: 'dr@x.com' });
    expect(mockSendMail.mock.calls.at(-1)[0].from).toContain('owner@clinic.test');
  });

  test('right code approves; wrong code does not and counts attempts', async () => {
    await svc.saveAndSendCode(SLUG, body(), user);
    const code = sentCode();
    const wrong = code === '000000' ? '111111' : '000000';
    await expect(svc.verifyCode(SLUG, wrong, user)).rejects.toThrow(/wrong code.*4 attempt/i);
    expect((await svc.verifyCode(SLUG, code, user)).status).toBe('approved');
    expect(await svc.getApprovedSender(SLUG)).not.toBeNull();
  });

  test('locks after 5 wrong attempts, even for the right code', async () => {
    await svc.saveAndSendCode(SLUG, body(), user);
    const code = sentCode();
    const wrong = code === '000000' ? '111111' : '000000';
    for (let i = 0; i < 5; i += 1) await expect(svc.verifyCode(SLUG, wrong, user)).rejects.toThrow();
    await expect(svc.verifyCode(SLUG, code, user)).rejects.toThrow(/too many/i);
  });

  test('an expired code is refused', async () => {
    await svc.saveAndSendCode(SLUG, body(), user);
    const code = sentCode();
    await Config.updateOne({ clinicSlug: SLUG }, { $set: { 'verification.expiresAt': new Date(Date.now() - 1000) } });
    await expect(svc.verifyCode(SLUG, code, user)).rejects.toThrow(/expired/i);
  });

  test('bad SMTP login: friendly error, nothing saved', async () => {
    mockVerify.mockRejectedValue(Object.assign(new Error('Invalid login'), { responseCode: 535 }));
    await expect(svc.saveAndSendCode(SLUG, body(), user)).rejects.toThrow(/App Password/i);
    expect(await Config.countDocuments({ clinicSlug: SLUG })).toBe(0);
  });

  test('changing the email puts it back to pending (must be re-approved)', async () => {
    await svc.saveAndSendCode(SLUG, body(), user);
    await svc.verifyCode(SLUG, sentCode(), user);
    await Config.updateOne({ clinicSlug: SLUG }, { $set: { 'verification.sentAt': new Date(Date.now() - 60_000) } });
    const st = await svc.saveAndSendCode(SLUG, body({ smtpUser: 'new@clinic.test' }), user);
    expect(st.status).toBe('pending');
    expect(await svc.getApprovedSender(SLUG)).toBeNull();
  });

  test('remove deletes it', async () => {
    await svc.saveAndSendCode(SLUG, body(), user);
    expect(await svc.remove(SLUG)).toEqual({ configured: false, status: 'none' });
    expect(await svc.getStatus(SLUG)).toEqual({ configured: false, status: 'none' });
  });
});
