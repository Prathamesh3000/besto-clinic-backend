'use strict';

/**
 * Rate limiters for the forgot/reset password endpoints.
 * Built on createLimiter (Redis-backed, in-memory fallback when Redis is unavailable).
 * Tunable via env: PASSWORD_RESET_IP_MAX (default 10 / 15 min), PASSWORD_RESET_EMAIL_MAX (default 3 / hour).
 */

const { createLimiter } = require('../../middleware/rateLimiter');

const num = (v, d) => (Number.isFinite(Number(v)) && Number(v) > 0 ? Number(v) : d);

const emailKey = (req) => {
  const e = req.body && typeof req.body.email === 'string' ? req.body.email.toLowerCase().trim() : '';
  return e ? `email:${e}` : `ip:${req.ip}`;
};

const perIp = createLimiter({
  windowMs: 15 * 60 * 1000,
  max: num(process.env.PASSWORD_RESET_IP_MAX, 10),
  prefix: 'pwreset-ip',
  message: 'Too many password reset requests. Please try again later.',
  keyGenerator: (req) => `ip:${req.ip}`,
});

const perEmail = createLimiter({
  windowMs: 60 * 60 * 1000,
  max: num(process.env.PASSWORD_RESET_EMAIL_MAX, 3),
  prefix: 'pwreset-email',
  message: 'Too many password reset requests. Please try again later.',
  keyGenerator: emailKey,
});

const submit = createLimiter({
  windowMs: 15 * 60 * 1000,
  max: num(process.env.PASSWORD_RESET_SUBMIT_MAX, 20),
  prefix: 'pwreset-submit',
  message: 'Too many attempts. Please try again later.',
  keyGenerator: (req) => `ip:${req.ip}`,
});

module.exports = { resetRequestLimiters: [perIp, perEmail], resetSubmitLimiter: submit };
