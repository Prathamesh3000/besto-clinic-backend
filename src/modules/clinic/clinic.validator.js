'use strict';

const Joi = require('joi');

const updateClinicSchema = Joi.object({
  name: Joi.string().trim().min(2).max(200),
  email: Joi.string().email().lowercase().trim(),
  phone: Joi.string().trim().min(10).max(15),
  address: Joi.object({
    street: Joi.string().trim(),
    city: Joi.string().trim(),
    state: Joi.string().trim(),
    zipCode: Joi.string().trim(),
    country: Joi.string().trim(),
  }),
  // Where the clinic is, for "near me" discovery. Both values required together; the
  // [0,0] default means "not set" so it is rejected as a real location.
  location: Joi.object({
    latitude: Joi.number().min(-90).max(90).required(),
    longitude: Joi.number().min(-180).max(180).required(),
  }).custom((v, helpers) => (
    v.latitude === 0 && v.longitude === 0 ? helpers.error('any.invalid') : v
  )).messages({ 'any.invalid': 'Please enter the clinic\'s real latitude and longitude' }),
  logo: Joi.string().uri().trim(),
  website: Joi.string().uri().trim().allow(''),
  features: Joi.object({
    maxDoctors: Joi.number().integer().min(1),
    maxStaff: Joi.number().integer().min(1),
    smsEnabled: Joi.boolean(),
    teleHealthEnabled: Joi.boolean(),
    customBranding: Joi.boolean(),
  }),
}).min(1);

module.exports = { updateClinicSchema };
