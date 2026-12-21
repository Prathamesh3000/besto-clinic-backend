'use strict';

const Joi = require('joi');

const email = Joi.string().email().lowercase().trim().max(254);

const registerSchema = Joi.object({
  name: Joi.string().trim().min(2).max(100).required(),
  email: email.required(),
  phone: Joi.string().trim().max(20).allow('', null),
  password: Joi.string().min(8).max(128).required(),
});

const loginSchema = Joi.object({
  email: email.required(),
  password: Joi.string().max(128).required(),
  deviceId: Joi.string().trim().max(100),
});

const refreshSchema = Joi.object({
  refreshToken: Joi.string().required(),
});

const enterClinicSchema = Joi.object({
  clinicId: Joi.string().hex().length(24).required(),
  deviceId: Joi.string().trim().max(100),
});

module.exports = { registerSchema, loginSchema, refreshSchema, enterClinicSchema };
