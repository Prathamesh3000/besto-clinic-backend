'use strict';

const router = require('express').Router();
const rateLimit = require('express-rate-limit');
const ctrl = require('./platformPatient.controller');
const { validate } = require('../../middleware/validate');
const asyncHandler = require('../../utils/asyncHandler');
const { platformPatientAuthenticate } = require('../../middleware/authenticate');
const { registerSchema, loginSchema, refreshSchema, enterClinicSchema } = require('./platformPatient.validator');

const authLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 15,
  keyGenerator: (req) => req.ip,
  message: { success: false, message: 'Too many attempts. Please try again later.' },
});

// Public
router.post('/register', authLimiter, validate(registerSchema), asyncHandler(ctrl.register));
router.post('/login', authLimiter, validate(loginSchema), asyncHandler(ctrl.login));
router.post('/refresh', validate(refreshSchema), asyncHandler(ctrl.refresh));

// Platform-patient token required (no tenant header — this session is not clinic-scoped)
router.use(platformPatientAuthenticate());
router.get('/me', asyncHandler(ctrl.me));
router.post('/logout', asyncHandler(ctrl.logout));
router.post('/enter-clinic', validate(enterClinicSchema), asyncHandler(ctrl.enterClinic));

module.exports = router;
