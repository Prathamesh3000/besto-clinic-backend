'use strict';

const Joi = require('joi');
const { ALLOWED_PORTS } = require('./smtpHost');

const saveSchema = Joi.object({
  smtpHost: Joi.string().trim().max(255).required(),
  smtpPort: Joi.number().integer().valid(...ALLOWED_PORTS).required(),
  smtpUser: Joi.string().trim().max(254).required(),
  smtpPass: Joi.string().min(4).max(200).required(),
  fromEmail: Joi.string().trim().email().max(254).allow('', null),
  fromName: Joi.string().trim().max(100).allow('', null),
}).custom((v, helpers) => {
  // The address we send from (and verify) must be a real email: the login itself, or an explicit one.
  const from = v.fromEmail || v.smtpUser;
  if (!Joi.string().email().validate(from).error) return v;
  return helpers.error('any.invalid');
}, 'from address').messages({ 'any.invalid': 'Enter the email address to send from' });

const verifySchema = Joi.object({
  code: Joi.string().trim().pattern(/^\d{6}$/).required().messages({ 'string.pattern.base': 'Enter the 6-digit code' }),
});

module.exports = { saveSchema, verifySchema };
