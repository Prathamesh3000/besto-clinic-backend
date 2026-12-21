'use strict';

/**
 * JWT helpers — sign and verify access/refresh/platform tokens.
 * Uses separate secrets + audiences for each token type.
 */

const jwt = require('jsonwebtoken');
const { v4: uuidv4 } = require('uuid');
const { JWT_AUDIENCE } = require('../config/constants');

/**
 * Sign an access token (short-lived, audience: bestoclinic-client).
 */
function signAccessToken(payload) {
  const env = require('../config/env');
  return jwt.sign(payload, env.JWT_ACCESS_SECRET, {
    expiresIn: env.JWT_ACCESS_EXPIRES_IN,
    audience: JWT_AUDIENCE.CLIENT,
    issuer: 'bestoclinic',
    jwtid: uuidv4(),
  });
}

/**
 * Sign a refresh token (long-lived, audience: bestoclinic-client).
 */
function signRefreshToken(payload) {
  const env = require('../config/env');
  return jwt.sign(payload, env.JWT_REFRESH_SECRET, {
    expiresIn: env.JWT_REFRESH_EXPIRES_IN,
    audience: JWT_AUDIENCE.CLIENT,
    issuer: 'bestoclinic',
    jwtid: uuidv4(),
  });
}

/**
 * Sign a platform token (product_owner only, audience: bestoclinic-platform).
 */
function signPlatformToken(payload) {
  const env = require('../config/env');
  return jwt.sign(payload, env.JWT_PLATFORM_SECRET, {
    expiresIn: '1h',
    audience: JWT_AUDIENCE.PLATFORM,
    issuer: 'bestoclinic',
    jwtid: uuidv4(),
  });
}

/**
 * Verify an access token.
 * @returns {object} decoded payload
 * @throws {jwt.JsonWebTokenError | jwt.TokenExpiredError}
 */
function verifyAccessToken(token) {
  const env = require('../config/env');
  return jwt.verify(token, env.JWT_ACCESS_SECRET, {
    audience: JWT_AUDIENCE.CLIENT,
    issuer: 'bestoclinic',
    algorithms: ['HS256'],
  });
}

/**
 * Verify a refresh token.
 */
function verifyRefreshToken(token) {
  const env = require('../config/env');
  return jwt.verify(token, env.JWT_REFRESH_SECRET, {
    audience: JWT_AUDIENCE.CLIENT,
    issuer: 'bestoclinic',
    algorithms: ['HS256'],
  });
}

/**
 * Verify a platform token.
 */
function verifyPlatformToken(token) {
  const env = require('../config/env');
  return jwt.verify(token, env.JWT_PLATFORM_SECRET, {
    audience: JWT_AUDIENCE.PLATFORM,
    issuer: 'bestoclinic',
    algorithms: ['HS256'],
  });
}

/**
 * Sign a candidate token (job seekers, audience: bestoclinic-candidate).
 */
function signCandidateToken(payload) {
  const env = require('../config/env');
  const secret = env.JWT_CANDIDATE_SECRET || env.JWT_ACCESS_SECRET;
  return jwt.sign(payload, secret, {
    expiresIn: '7d',
    audience: JWT_AUDIENCE.CANDIDATE,
    issuer: 'bestoclinic',
    jwtid: uuidv4(),
  });
}

/**
 * Verify a candidate token.
 */
function verifyCandidateToken(token) {
  const env = require('../config/env');
  const secret = env.JWT_CANDIDATE_SECRET || env.JWT_ACCESS_SECRET;
  return jwt.verify(token, secret, {
    audience: JWT_AUDIENCE.CANDIDATE,
    issuer: 'bestoclinic',
    algorithms: ['HS256'],
  });
}

/**
 * Platform-patient tokens (a patient signed in to the platform, not to one clinic).
 * Signed with a key derived from — but different to — the access secret, with their
 * own audience, so they can never be accepted as clinic access/refresh tokens.
 */
function _platformPatientSecret(kind) {
  const env = require('../config/env');
  return require('crypto')
    .createHmac('sha256', env.JWT_ACCESS_SECRET)
    .update(`platform-patient:${kind}`)
    .digest('hex');
}

function signPlatformPatientToken(payload, kind = 'access') {
  const env = require('../config/env');
  return jwt.sign({ ...payload, typ: `pp-${kind}` }, _platformPatientSecret(kind), {
    expiresIn: kind === 'refresh' ? env.JWT_REFRESH_EXPIRES_IN : '1h',
    audience: JWT_AUDIENCE.PLATFORM_PATIENT,
    issuer: 'bestoclinic',
    jwtid: uuidv4(),
  });
}

function verifyPlatformPatientToken(token, kind = 'access') {
  const decoded = jwt.verify(token, _platformPatientSecret(kind), {
    audience: JWT_AUDIENCE.PLATFORM_PATIENT,
    issuer: 'bestoclinic',
    algorithms: ['HS256'],
  });
  if (decoded.typ !== `pp-${kind}`) throw new Error('Wrong platform-patient token type');
  return decoded;
}

module.exports = {
  signPlatformPatientToken,
  verifyPlatformPatientToken,
  signAccessToken,
  signRefreshToken,
  signPlatformToken,
  signCandidateToken,
  verifyAccessToken,
  verifyRefreshToken,
  verifyPlatformToken,
  verifyCandidateToken,
};
