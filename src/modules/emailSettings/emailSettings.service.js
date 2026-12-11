'use strict';

const crypto = require('crypto');
const nodemailer = require('nodemailer');
const ClinicEmailConfig = require('../../models/platform/ClinicEmailConfig');
const Clinic = require('../../models/platform/Clinic');
const ApiError = require('../../utils/ApiError');
const logger = require('../../utils/logger');
const { encrypt, decrypt } = require('../../utils/encryption');
const { resolvePublicHost } = require('./smtpHost');

const CODE_TTL_MS = 10 * 60 * 1000;
const RESEND_COOLDOWN_MS = 60 * 1000;
const MAX_ATTEMPTS = 5;

const key = () => require('../../config/env').APP_ENCRYPTION_KEY;
const esc = (v) => String(v ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

const hashCode = (slug, code) => crypto.createHash('sha256').update(`${slug}:${code}:${key()}`).digest('hex');
const newCode = () => String(crypto.randomInt(0, 1_000_000)).padStart(6, '0');

function fromHeader(cfg) {
  return cfg.fromName ? `"${cfg.fromName.replace(/"/g, '')}" <${cfg.fromEmail}>` : cfg.fromEmail;
}

/** Build a nodemailer transport for a clinic's login. Connects to the vetted public IP. */
async function buildTransport({ host, port, user, pass }) {
  const ip = await resolvePublicHost(host, port);
  return nodemailer.createTransport({
    host: ip,
    port: Number(port),
    secure: Number(port) === 465,
    auth: { user, pass },
    tls: { servername: host },
    connectionTimeout: 10_000,
    greetingTimeout: 10_000,
    socketTimeout: 20_000,
  });
}

function friendlySmtpError(err) {
  const msg = String(err?.message || '');
  if (err?.responseCode === 535 || /auth|credentials|username and password/i.test(msg)) {
    return 'The mail server rejected the login. For Gmail, use a 16-character App Password (not your normal password).';
  }
  if (/ETIMEDOUT|ECONNREFUSED|ENOTFOUND|EHOSTUNREACH|timeout/i.test(msg)) {
    return 'Could not reach the mail server. Check the server name and port.';
  }
  return `Could not connect to the mail server: ${msg.slice(0, 120)}`;
}

const toStatus = (cfg) => (cfg
  ? {
    configured: true,
    status: cfg.status,
    fromEmail: cfg.fromEmail,
    fromName: cfg.fromName || '',
    smtpHost: cfg.smtpHost,
    smtpPort: cfg.smtpPort,
    smtpUser: cfg.smtpUser,
    approvedAt: cfg.approvedAt || null,
    codeSentAt: cfg.verification?.sentAt || null,
    codeExpiresAt: cfg.verification?.expiresAt || null,
    lastSentAt: cfg.lastSentAt || null,
    lastError: cfg.lastError || null,
  }
  : { configured: false, status: 'none' });

async function getStatus(slug) {
  return toStatus(await ClinicEmailConfig.findOne({ clinicSlug: slug }));
}

async function _sendCode(cfg, transport, code) {
  const clinic = await Clinic.findOne({ slug: cfg.clinicSlug }).select('name').lean();
  const name = clinic?.name || 'your clinic';
  await transport.sendMail({
    from: fromHeader(cfg),
    to: cfg.fromEmail,
    subject: `${code} is your BestoClinic email verification code`,
    text: `Your verification code is ${code}.\n\nEnter it in BestoClinic to approve this address for sending ${name}'s appointment emails. It expires in 10 minutes. If you did not request this, ignore this email.`,
    html: `<div style="font-family:Arial,sans-serif;max-width:480px;margin:0 auto;padding:24px;border:1px solid #e2e8f0;border-radius:12px;">
      <h2 style="margin:0 0 12px;color:#0f172a;">Verify your clinic email</h2>
      <p style="color:#475569;font-size:14px;line-height:1.6;">Enter this code in BestoClinic to approve <b>${esc(cfg.fromEmail)}</b> for sending ${esc(name)}'s appointment emails.</p>
      <p style="font-size:32px;letter-spacing:8px;font-weight:700;color:#1e40af;margin:20px 0;">${code}</p>
      <p style="color:#94a3b8;font-size:12px;">Expires in 10 minutes. If you did not request this, ignore this email.</p>
    </div>`,
  });
}

/**
 * Save (or replace) the clinic's SMTP login, test it for real, and email a verification
 * code to the address. The address stays "pending" (unusable) until the code is confirmed.
 */
async function saveAndSendCode(slug, body, user) {
  const existing = await ClinicEmailConfig.findOne({ clinicSlug: slug });
  const sentAt = existing?.verification?.sentAt;
  if (sentAt && Date.now() - new Date(sentAt).getTime() < 30_000) {
    throw ApiError.tooManyRequests('Please wait a few seconds before trying again');
  }

  const fromEmail = (body.fromEmail || body.smtpUser).toLowerCase();
  const pass = String(body.smtpPass).replace(/\s+/g, ''); // Gmail shows app passwords in groups of 4
  const fields = {
    host: body.smtpHost.toLowerCase(), port: body.smtpPort, user: body.smtpUser, pass,
  };

  const transport = await buildTransport(fields);
  try {
    await transport.verify();
  } catch (err) {
    transport.close();
    logger.warn('Clinic %s SMTP verify failed: %s', slug, err.message);
    throw ApiError.badRequest(friendlySmtpError(err));
  }

  const code = newCode();
  const cfg = existing || new ClinicEmailConfig({ clinicSlug: slug });
  cfg.set({
    fromEmail,
    fromName: body.fromName || '',
    smtpHost: fields.host,
    smtpPort: fields.port,
    smtpUser: fields.user,
    smtpPassEnc: encrypt(pass, key()),
    status: 'pending',
    approvedAt: null,
    approvedBy: null,
    lastError: null,
    verification: { codeHash: hashCode(slug, code), expiresAt: new Date(Date.now() + CODE_TTL_MS), attempts: 0, sentAt: new Date() },
  });
  await cfg.save();

  try {
    await _sendCode(cfg, transport, code);
  } catch (err) {
    logger.warn('Clinic %s verification mail failed: %s', slug, err.message);
    throw ApiError.badRequest(`The login works, but we could not send the code: ${err.message.slice(0, 120)}`);
  } finally {
    transport.close();
  }
  logger.info('Clinic %s email %s saved, verification code sent (by %s)', slug, fromEmail, user?.userId);
  return toStatus(cfg);
}

async function resendCode(slug) {
  const cfg = await ClinicEmailConfig.findOne({ clinicSlug: slug }).select('+smtpPassEnc');
  if (!cfg) throw ApiError.notFound('No email address has been added yet');
  if (cfg.status === 'approved') throw ApiError.badRequest('This email is already approved');
  const sentAt = cfg.verification?.sentAt;
  if (sentAt && Date.now() - new Date(sentAt).getTime() < RESEND_COOLDOWN_MS) {
    throw ApiError.badRequest('Please wait a minute before requesting another code');
  }
  const code = newCode();
  const transport = await buildTransport({ host: cfg.smtpHost, port: cfg.smtpPort, user: cfg.smtpUser, pass: decrypt(cfg.smtpPassEnc, key()) });
  try {
    await _sendCode(cfg, transport, code);
  } catch (err) {
    throw ApiError.badRequest(friendlySmtpError(err));
  } finally {
    transport.close();
  }
  cfg.verification = { codeHash: hashCode(slug, code), expiresAt: new Date(Date.now() + CODE_TTL_MS), attempts: 0, sentAt: new Date() };
  await cfg.save();
  return toStatus(cfg);
}

async function verifyCode(slug, code, user) {
  const cfg = await ClinicEmailConfig.findOne({ clinicSlug: slug }).select('+verification.codeHash');
  if (!cfg) throw ApiError.notFound('No email address has been added yet');
  if (cfg.status === 'approved') return toStatus(cfg);

  const v = cfg.verification || {};
  if (!v.codeHash || !v.expiresAt || new Date(v.expiresAt) < new Date()) {
    throw ApiError.badRequest('That code has expired. Request a new one.');
  }
  if ((v.attempts || 0) >= MAX_ATTEMPTS) {
    throw ApiError.badRequest('Too many wrong attempts. Request a new code.');
  }

  const a = Buffer.from(hashCode(slug, String(code).trim()));
  const b = Buffer.from(v.codeHash);
  if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) {
    cfg.verification.attempts = (v.attempts || 0) + 1;
    await cfg.save();
    throw ApiError.badRequest(`Wrong code. ${Math.max(0, MAX_ATTEMPTS - cfg.verification.attempts)} attempt(s) left.`);
  }

  cfg.status = 'approved';
  cfg.approvedAt = new Date();
  cfg.approvedBy = user?.userId ? String(user.userId) : null;
  cfg.verification = { attempts: 0 };
  await cfg.save();
  logger.info('Clinic %s approved sender email %s', slug, cfg.fromEmail);
  return toStatus(cfg);
}

async function remove(slug) {
  await ClinicEmailConfig.deleteOne({ clinicSlug: slug });
  return toStatus(null);
}

/**
 * For the email worker: the clinic's approved sender, or null when there is none.
 * @returns {Promise<{ send: (mail: object) => Promise<object>, close: () => void, from: string } | null>}
 */
async function getApprovedSender(slug) {
  const cfg = await ClinicEmailConfig.findOne({ clinicSlug: slug, status: 'approved' }).select('+smtpPassEnc');
  if (!cfg) return null;
  const transport = await buildTransport({
    host: cfg.smtpHost, port: cfg.smtpPort, user: cfg.smtpUser, pass: decrypt(cfg.smtpPassEnc, key()),
  });
  return {
    from: fromHeader(cfg),
    close: () => transport.close(),
    async send(mail) {
      try {
        const info = await transport.sendMail({ from: fromHeader(cfg), ...mail });
        await ClinicEmailConfig.updateOne({ _id: cfg._id }, { $set: { lastSentAt: new Date(), lastError: null } });
        return info;
      } catch (err) {
        await ClinicEmailConfig.updateOne({ _id: cfg._id }, { $set: { lastError: friendlySmtpError(err) } });
        throw err;
      }
    },
  };
}

module.exports = { getStatus, saveAndSendCode, resendCode, verifyCode, remove, getApprovedSender, hashCode, friendlySmtpError };
