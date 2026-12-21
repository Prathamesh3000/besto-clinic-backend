'use strict';

const Joi = require('joi');

const objectId = Joi.string().hex().length(24);

const idParamSchema = Joi.object({ id: objectId.required() });

const createReservationSchema = Joi.object({
  appointmentId: objectId.required(),
  procedureId:   objectId.required(),
  branch:        objectId.required(),
  notes:         Joi.string().trim().max(500).allow('', null),
});

module.exports = { idParamSchema, createReservationSchema };
