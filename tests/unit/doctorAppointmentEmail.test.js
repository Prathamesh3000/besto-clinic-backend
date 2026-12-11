'use strict';

const mockSendMail = jest.fn(async () => ({ messageId: 'm-1' }));

jest.mock('nodemailer', () => ({ createTransport: jest.fn(() => ({ sendMail: mockSendMail })) }));
jest.mock('../../src/config/env', () => ({
  SMTP_HOST: 'smtp.test', SMTP_PORT: 587, SMTP_USER: 'user', SMTP_PASS: 'pass', SMTP_FROM: 'BestoClinic <no-reply@bestoclinic.com>',
}));

// The doctor notice goes out from the clinic's own approved account, not the platform SMTP.
const mockSender = { from: 'clinic@clinic.test', send: jest.fn(async () => ({ messageId: 'c-1' })), close: jest.fn() };
const mockGetSender = jest.fn(async () => mockSender);
jest.mock('../../src/modules/emailSettings/emailSettings.service', () => ({
  getApprovedSender: (...a) => mockGetSender(...a),
}));

const emailService = require('../../src/services/email.service');

const base = {
  tenantSlug: 'clinic-a',
  email: 'doctor@gmail.com',
  name: 'Dr. Vaibhav Jathar',
  clinicName: 'Jathar Dental',
  patientName: 'Anita Desai',
  appointmentType: 'follow_up',
  scheduledAt: '2026-11-10T10:00:00.000Z',
  duration: 30,
  branchName: 'Pimpri Branch',
  reason: 'Tooth pain',
};

beforeEach(() => {
  mockSendMail.mockClear();
  mockSender.send.mockClear();
  mockSender.close.mockClear();
  mockGetSender.mockImplementation(async () => mockSender);
});

const sent = () => mockSender.send.mock.calls[0][0];

describe('sendDoctorAppointmentNotice', () => {
  test('is delivered to a gmail address from the clinic sender (the dev domain guard does not apply)', async () => {
    const res = await emailService.sendDoctorAppointmentNotice(base);
    expect(res.blocked).toBeUndefined();
    expect(mockGetSender).toHaveBeenCalledWith('clinic-a');
    expect(mockSender.send).toHaveBeenCalledTimes(1);
    expect(sent().to).toBe('doctor@gmail.com');
    expect(mockSendMail).not.toHaveBeenCalled(); // never the platform transport
    expect(mockSender.close).toHaveBeenCalled();
  });

  test('a clinic with no approved sender sends nothing', async () => {
    mockGetSender.mockImplementation(async () => null);
    const res = await emailService.sendDoctorAppointmentNotice(base);
    expect(res).toEqual({ skipped: true, reason: 'no_approved_sender' });
    expect(mockSender.send).not.toHaveBeenCalled();
    expect(mockSendMail).not.toHaveBeenCalled();
  });

  test('shows the stored clinic wall-clock time, not a timezone-shifted one', async () => {
    await emailService.sendDoctorAppointmentNotice(base);
    const mail = sent();
    // "…T10:00:00.000Z" means 10:00 AM clinic time in BestoClinic's convention
    expect(mail.subject).toContain('10:00 AM');
    expect(mail.text).toContain('10:00 AM (30 min)');
    expect(mail.text).toContain('Tuesday, 10 November 2026');
    expect(mail.text).toContain('follow up');
  });

  test('does not double the Dr. prefix and includes patient, branch and reason', async () => {
    await emailService.sendDoctorAppointmentNotice(base);
    const mail = sent();
    expect(mail.text).toContain('Hi Dr. Vaibhav Jathar,');
    expect(mail.text).not.toContain('Dr. Dr.');
    expect(mail.html).not.toContain('Dr. Dr.');
    ['Anita Desai', 'Pimpri Branch', 'Tooth pain', 'Jathar Dental'].forEach((s) => expect(mail.html).toContain(s));
  });

  test('escapes user-supplied text in the HTML body', async () => {
    await emailService.sendDoctorAppointmentNotice({ ...base, patientName: '<script>alert(1)</script>', reason: 'a & b "c"' });
    const mail = sent();
    expect(mail.html).not.toContain('<script>');
    expect(mail.html).toContain('&lt;script&gt;');
    expect(mail.html).toContain('a &amp; b &quot;c&quot;');
  });

  test('omits optional rows when branch/reason are missing', async () => {
    await emailService.sendDoctorAppointmentNotice({ ...base, branchName: undefined, reason: undefined });
    const mail = sent();
    expect(mail.text).not.toContain('Branch:');
    expect(mail.text).not.toContain('Reason:');
  });

  test('wording follows the event: confirmed / rescheduled (with the old time) / cancelled', async () => {
    await emailService.sendDoctorAppointmentNotice({ ...base, event: 'confirmed' });
    expect(sent().subject).toMatch(/^Confirmed appointment/);
    expect(sent().html).toContain('Appointment confirmed');
    expect(sent().text).not.toContain('Previously');

    mockSender.send.mockClear();
    await emailService.sendDoctorAppointmentNotice({ ...base, event: 'rescheduled', scheduledAt: '2026-11-12T15:00:00.000Z', previousScheduledAt: '2026-11-10T10:00:00.000Z' });
    expect(sent().subject).toMatch(/^Rescheduled appointment/);
    expect(sent().text).toContain('Previously: Tuesday, 10 November 2026, 10:00 AM');
    expect(sent().text).toContain('Thursday, 12 November 2026');

    mockSender.send.mockClear();
    await emailService.sendDoctorAppointmentNotice({ ...base, event: 'cancelled' });
    expect(sent().subject).toMatch(/^Cancelled appointment/);
    expect(sent().html).toContain('Appointment cancelled');
  });

  test('a send failure is thrown (so the queue retries) and the connection is still closed', async () => {
    mockSender.send.mockRejectedValueOnce(new Error('smtp down'));
    await expect(emailService.sendDoctorAppointmentNotice(base)).rejects.toThrow('smtp down');
    expect(mockSender.close).toHaveBeenCalled();
  });
});

describe('other emails keep the domain guard', () => {
  test('an invoice reminder to a gmail address is still blocked', async () => {
    const res = await emailService.sendInvoiceOverdueNotice({
      email: 'someone@gmail.com', name: 'X', invoiceNumber: 'INV-1', totalAmount: 100, dueDate: '2026-11-01',
    });
    expect(res.blocked).toBe(true);
    expect(mockSendMail).not.toHaveBeenCalled();
  });
});
