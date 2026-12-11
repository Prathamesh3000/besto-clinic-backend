'use strict';

const mongoose = require('mongoose');

/**
 * Per-clinic owner-dashboard layout — singleton per tenant.
 * `widgets` array order == display order. Never created on GET; removed on reset.
 */
const widgetSchema = new mongoose.Schema(
  {
    key: { type: String, required: true },
    visible: { type: Boolean, default: true },
  },
  { _id: false },
);

const dashboardConfigSchema = new mongoose.Schema(
  {
    singleton: { type: String, default: 'default', immutable: true },
    widgets: { type: [widgetSchema], default: [] },
    updatedBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User' },
  },
  { timestamps: true },
);

dashboardConfigSchema.index({ singleton: 1 }, { unique: true });

module.exports = dashboardConfigSchema;
