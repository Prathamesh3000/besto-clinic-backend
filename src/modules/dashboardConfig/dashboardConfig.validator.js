'use strict';

const Joi = require('joi');

// Shape only — catalogue/duplicate/at-least-one-visible rules live in
// dashboardConfig.logic.validateWidgetsInput so they can be unit-tested.
const updateDashboardConfigSchema = Joi.object({
  widgets: Joi.array().items(Joi.object({
    key: Joi.string().trim().max(60).required(),
    visible: Joi.boolean().required(),
  })).max(50).required(),
});

module.exports = { updateDashboardConfigSchema };
