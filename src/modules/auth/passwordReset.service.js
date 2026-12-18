'use strict';

/**
 * Forgot / reset password for tenant users (patients + clinic staff) and platform users.
 *
 *  - Token: 32 random bytes (hex). Only its SHA-256 hash is stored; 1 hour expiry; single use.
 *  - A new request replaces any older token (tenant: same field; platform: one row per user).
 *  - Request functions never reveal whether the account exists and never return the token.
 *  - Reset enforces the registration password policy (Joi: 8..128 chars), sets the plain
 *    password so the model pre-save hook hashes it exactly once, and revokes refresh tokens.
 */

const crypto = require('crypto');
const ApiError = require('../../utils/ApiError');
const logger = require('../../utils/logger');
const { getRedis } = require('../../config/redis');
const { getTenantConnection } = require('../../db/tenantConnectionManager');
const Clinic = require('../../models/platform/Clinic');
const UserDirectory = require('../../models/platform/UserDirectory');
const PlatformUser = require('../../models/platform/PlatformUser');
const PlatformPasswordReset = require('../../models/platform/PlatformPasswordReset');

const GENERIC_MESSAGE = 'If an account exists for that email, we have sent a reset link';
const TOKEN_TTL_MS = 60 * 60 * 1000;
const REFRESH_PREFIX = 'auth:refresh:devices';
const PATIENT_ROLES = ['patient', 'guardian'];
const MAX_DIRECTORY_MATCHES = 5;

const hashToken = (t) => crypto.createHash('sha256').update(String(t)).digest('hex');
const newToken = () => crypto.randomBytes(32).toString('hex');

function frontendUrl() {
  return String(require('../../config/env').FRONTEND_URL || '').replace(/\/+$/, '');
}

async function enqueueResetEmail({ email, name, resetUrl }) {
  try {
    const { emailQueue } = require('../../jobs/queues');
    await emailQueue.add('send-email', {
      type: 'password-reset',
      payload: { email, name: name || 'there', resetUrl },
    });
  } catch (err) {
    // Never surface to the caller (would leak account existence). Never log the URL/token.
    logger.error('Password reset email enqueue failed: %s', err.message);
  }
}

async function revokeSessions(userId) {
  try {
    await getRedis().del(`${REFRESH_PREFIX}:${userId}`);
  } catch (err) {
    logger.error('Failed to revoke sessions for %s after password reset: %s', userId, err.message);
  }
}

// ── Tenant users (patients + clinic staff) ──────────────────────────────────

async function _issueForTenantUser({ tenantSlug, clinicCode, email }) {
  const conn = await getTenantConnection(tenantSlug);
  const User = conn.model('User');
  const user = await User.findOne({ email }).select('+passwordResetToken +passwordResetExpires');
  if (!user || !user.isActive) return;

  const token = newToken();
  user.passwordResetToken = hashToken(token);
  user.passwordResetExpires = new Date(Date.now() + TOKEN_TTL_MS);
  await user.save({ validateModifiedOnly: true });

  const page = PATIENT_ROLES.includes(user.role) ? 'patient/reset-password' : 'clinic/reset-password';
  const resetUrl = `${frontendUrl()}/${page}?token=${token}&clinic=${encodeURIComponent(clinicCode)}`;
  await enqueueResetEmail({ email: user.email, name: user.name, resetUrl });
}

/**
 * @param {string} email
 * @param {{ slug: string, clinicCode: string }} [clinic] - when omitted, resolved via UserDirectory
 */
async function requestTenantReset(email, clinic) {
  const normalized = String(email).toLowerCase().trim();
  try {
    if (clinic) {
      await _issueForTenantUser({ tenantSlug: clinic.slug, clinicCode: clinic.clinicCode, email: normalized });
      return;
    }
    const entries = await UserDirectory.find({ email: normalized }).limit(MAX_DIRECTORY_MATCHES).lean();
    let patientDone = false;
    for (const e of entries) {
      // A patient's password is shared across clinics - one email is enough.
      if (PATIENT_ROLES.includes(e.role)) {
        if (patientDone) continue;
        patientDone = true;
      }
      await _issueForTenantUser({ tenantSlug: e.tenantSlug, clinicCode: e.clinicCode, email: normalized });
    }
  } catch (err) {
    logger.error('Password reset request failed: %s', err.message);
  }
}

async function resetTenantPassword({ token, newPassword, clinic }) {
  const invalid = () => ApiError.badRequest('This reset link is invalid or has expired. Please request a new one.');
  const conn = await getTenantConnection(clinic.slug);
  const User = conn.model('User');

  // Atomically claim (and clear) the token so it can only be used once.
  const user = await User.findOneAndUpdate(
    { passwordResetToken: hashToken(token), passwordResetExpires: { $gt: new Date() }, isActive: true },
    { $unset: { passwordResetToken: 1, passwordResetExpires: 1 } },
    { new: false },
  );
  if (!user) throw invalid();

  user.password = newPassword; // plain; pre-save hook hashes once
  await user.save();
  await revokeSessions(user._id);

  if (PATIENT_ROLES.includes(user.role)) {
    // Keep the cross-clinic patient identity in sync (same as the legacy flow).
    require('./auth.service').syncPatientPassword(user.email, newPassword, clinic.slug).catch(() => {});
  }
  return { role: user.role };
}

// ── Platform users ──────────────────────────────────────────────────────────

async function requestPlatformReset(email) {
  try {
    const user = await PlatformUser.findOne({ email: String(email).toLowerCase().trim() });
    if (!user || !user.isActive) return;
    const token = newToken();
    await PlatformPasswordReset.findOneAndUpdate(
      { userId: user._id },
      { tokenHash: hashToken(token), expiresAt: new Date(Date.now() + TOKEN_TTL_MS) },
      { upsert: true, new: true },
    );
    const resetUrl = `${frontendUrl()}/platform/reset-password?token=${token}`;
    await enqueueResetEmail({ email: user.email, name: user.name, resetUrl });
  } catch (err) {
    logger.error('Platform password reset request failed: %s', err.message);
  }
}

async function resetPlatformPassword({ token, newPassword }) {
  const row = await PlatformPasswordReset.findOneAndDelete({
    tokenHash: hashToken(token),
    expiresAt: { $gt: new Date() },
  });
  if (!row) throw ApiError.badRequest('This reset link is invalid or has expired. Please request a new one.');
  const user = await PlatformUser.findById(row.userId);
  if (!user || !user.isActive) throw ApiError.badRequest('This reset link is invalid or has expired. Please request a new one.');
  user.password = newPassword; // pre-save hook hashes once
  await user.save();
  await revokeSessions(user._id);
}

async function resolveClinic({ clinicId, clinicCode }) {
  const query = clinicId
    ? { _id: clinicId, deletedAt: null }
    : { clinicCode: String(clinicCode).toUpperCase().trim(), deletedAt: null };
  const clinic = await Clinic.findOne(query).select('slug clinicCode').lean();
  return clinic || null;
}

module.exports = {
  GENERIC_MESSAGE, requestTenantReset, resetTenantPassword,
  requestPlatformReset, resetPlatformPassword, resolveClinic, hashToken,
};
