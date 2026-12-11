'use strict';

/**
 * Sends one test email using the server's SMTP settings, to check that outgoing mail works.
 * It bypasses the ALLOWED_DOMAINS guard (like the doctor appointment email does) and never
 * prints the SMTP password.
 *
 * Usage (on the server, so it reads the same environment as the API):
 *   docker compose exec api node scripts/send-test-email.js doctor@example.com
 *   node scripts/send-test-email.js doctor@example.com        (local, reads .env)
 */

const path = require('path');
require('dotenv').config({ path: path.resolve(__dirname, '../.env') });
const nodemailer = require('nodemailer');

const to = process.argv[2];
if (!to || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(to)) {
  console.error('Usage: node scripts/send-test-email.js <recipient email>');
  process.exit(1);
}

const { SMTP_HOST, SMTP_PORT = '587', SMTP_USER, SMTP_PASS, SMTP_FROM } = process.env;
const missing = ['SMTP_HOST', 'SMTP_USER', 'SMTP_PASS', 'SMTP_FROM'].filter((k) => !process.env[k]);
if (missing.length) {
  console.error(`Missing environment variables: ${missing.join(', ')}`);
  process.exit(1);
}

console.log(`SMTP host : ${SMTP_HOST}:${SMTP_PORT} (${Number(SMTP_PORT) === 465 ? 'SSL' : 'STARTTLS'})`);
console.log(`SMTP user : ${SMTP_USER}`);
console.log(`From      : ${SMTP_FROM}`);
console.log(`To        : ${to}`);

(async () => {
  const transporter = nodemailer.createTransport({
    host: SMTP_HOST,
    port: Number(SMTP_PORT),
    secure: Number(SMTP_PORT) === 465,
    auth: { user: SMTP_USER, pass: SMTP_PASS },
  });
  try {
    await transporter.verify();
    console.log('Login to the mail server: OK');
    const info = await transporter.sendMail({
      from: SMTP_FROM,
      to,
      subject: 'BestoClinic test email',
      text: 'If you can read this, outgoing email from BestoClinic is working.',
    });
    console.log(`Sent. Message id: ${info.messageId}`);
    console.log(`Accepted: ${(info.accepted || []).join(', ') || '(none)'} | Rejected: ${(info.rejected || []).join(', ') || '(none)'}`);
    console.log('Check the inbox (and the spam folder).');
    process.exit(0);
  } catch (err) {
    console.error(`FAILED: ${err.message}`);
    if (err.code) console.error(`Code: ${err.code}`);
    process.exit(2);
  }
})();
