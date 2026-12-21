'use strict';

const Joi = require('joi');
const { PROCEDURE_CATEGORY } = require('../../config/constants');

const objectId = Joi.string().hex().length(24);

const idParamSchema = Joi.object({ id: objectId.required() });

// `item` is an InventoryItem id. The mobile form lets the user type a code or
// name, so any string is accepted here and resolved in the service.
const materialSchema = Joi.object({
  item:       Joi.string().trim().min(1).max(200).required(),
  quantity:   Joi.number().integer().min(1).default(1),
  isOptional: Joi.boolean().default(false),
});

const createProcedureSchema = Joi.object({
  name:              Joi.string().trim().min(2).max(200).required(),
  code:              Joi.string().trim().min(2).max(30).required(),
  category:          Joi.string().valid(...Object.values(PROCEDURE_CATEGORY)).required(),
  description:       Joi.string().trim().max(1000).allow('', null),
  requiredMaterials: Joi.array().items(materialSchema).default([]),
  estimatedDuration: Joi.number().integer().min(10),
  estimatedCost:     Joi.number().min(0),
  department:        objectId,
});

const updateProcedureSchema = Joi.object({
  name:              Joi.string().trim().min(2).max(200),
  code:              Joi.string().trim().min(2).max(30),
  category:          Joi.string().valid(...Object.values(PROCEDURE_CATEGORY)),
  description:       Joi.string().trim().max(1000).allow('', null),
  requiredMaterials: Joi.array().items(materialSchema),
  estimatedDuration: Joi.number().integer().min(10).allow(null),
  estimatedCost:     Joi.number().min(0).allow(null),
  department:        objectId.allow(null),
  isActive:          Joi.boolean(),
}).min(1);

const availabilityQuerySchema = Joi.object({
  branch: objectId.required(),
});

module.exports = {
  idParamSchema,
  createProcedureSchema,
  updateProcedureSchema,
  availabilityQuerySchema,
};
