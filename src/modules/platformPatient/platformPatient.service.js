'use strict';

/**
 * Platform patient sessions — a patient signed in to the platform itself, not to a
 * single clinic. The session can browse clinics/doctors and "enter" any clinic
 * (see auth.service.enterClinic) without signing out and back in.
 */

const ApiError = require('../../utils/ApiError');
const PlatformPatient = require('../../models/platform/PlatformPatient');
const authService = require('../auth/auth.service');
const { getRedis } = require('../../config/redis');
const {
  signPlatformPatientToken,
  verifyPlatformPatientToken,
} = require('../../utils/tokenHelper');

const REFRESH_PREFIX = 'auth:refresh:platform-patient';
const REFRESH_TTL_SECONDS = 7 * 24 * 3600;

function _profile(pp) {
  return {
    id: pp._id.toString(),
    name: pp.name,
    email: pp.email,
    phone: pp.phone || null,
    connectedClinics: (pp.connectedClinics || []).map((c) => ({
      clinicId: c.clinicId,
      clinicName: c.clinicName,
      clinicCode: c.clinicCode,
      clinicLogo: c.clinicLogo || null,
      role: c.role || 'patient',
      connectedAt: c.connectedAt,
    })),
  };
}

async function _issueSession(pp, deviceId = 'default') {
  const payload = { platformPatientId: pp._id.toString(), email: pp.email };
  const accessToken = signPlatformPatientToken(payload, 'access');
  const refreshToken = signPlatformPatientToken({ ...payload, deviceId }, 'refresh');

  const redis = getRedis();
  const key = `${REFRESH_PREFIX}:${pp._id}`;
  await redis.hset(key, deviceId, refreshToken);
  await redis.expire(key, REFRESH_TTL_SECONDS);

  return { patient: _profile(pp), accessToken, refreshToken };
}

/** Create a platform account (no clinic yet). */
async function register({ name, email, phone, password }) {
  const existing = await PlatformPatient.findOne({ email, deletedAt: null }).lean();
  if (existing) {
    throw ApiError.conflict('An account with this email already exists. Please sign in.');
  }
  const pp = await PlatformPatient.create({ name, email, phone: phone || null, password });
  return _issueSession(pp, 'register');
}

async function login({ email, password, deviceId }) {
  const pp = await PlatformPatient.findOne({ email, deletedAt: null }).select('+password');
  if (!pp || !pp.isActive || !(await pp.comparePassword(password))) {
    throw ApiError.unauthorized('Invalid email or password');
  }
  pp.lastLoginAt = new Date();
  await pp.save({ validateModifiedOnly: true });
  return _issueSession(pp, deviceId || 'default');
}

async function refresh(refreshToken) {
  let decoded;
  try {
    decoded = verifyPlatformPatientToken(refreshToken, 'refresh');
  } catch {
    throw ApiError.unauthorized('Invalid or expired refresh token');
  }

  const redis = getRedis();
  const key = `${REFRESH_PREFIX}:${decoded.platformPatientId}`;
  const stored = await redis.hget(key, decoded.deviceId || 'default');
  if (stored !== refreshToken) {
    // Reuse of a rotated token → revoke every session for this patient
    await redis.del(key);
    throw ApiError.unauthorized('Refresh token invalid or reused — all sessions revoked');
  }

  const pp = await PlatformPatient.findOne({ _id: decoded.platformPatientId, deletedAt: null });
  if (!pp || !pp.isActive) throw ApiError.unauthorized('Account not found or inactive');
  return _issueSession(pp, decoded.deviceId || 'default');
}

async function logout(platformPatientId, deviceId = 'default', accessJti) {
  const redis = getRedis();
  if (accessJti) await redis.set(`auth:blacklist:${accessJti}`, '1', 'EX', 3600);
  await redis.hdel(`${REFRESH_PREFIX}:${platformPatientId}`, deviceId);
}

async function me(platformPatientId) {
  const pp = await PlatformPatient.findOne({ _id: platformPatientId, deletedAt: null }).lean();
  if (!pp || !pp.isActive) throw ApiError.unauthorized('Account not found or inactive');
  return _profile(pp);
}

async function enterClinic(platformPatientId, { clinicId, deviceId }) {
  return authService.enterClinic(platformPatientId, clinicId, deviceId || 'default');
}

module.exports = { register, login, refresh, logout, me, enterClinic };
