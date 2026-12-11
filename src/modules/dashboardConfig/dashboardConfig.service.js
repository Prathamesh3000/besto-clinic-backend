'use strict';

const ApiError = require('../../utils/ApiError');
const { getTenantConnection } = require('../../db/tenantConnectionManager');
const logic = require('./dashboardConfig.logic');

const SINGLETON = { singleton: 'default' };

function toDTO(doc) {
  const o = doc && (doc.toObject ? doc.toObject() : doc);
  return {
    widgets: logic.mergeWidgets(o && o.widgets),
    isDefault: !o,
    updatedAt: o ? o.updatedAt : null,
  };
}

/** Read-only: never creates a document. */
async function getConfig(tenantSlug) {
  const conn = await getTenantConnection(tenantSlug);
  return toDTO(await conn.model('DashboardConfig').findOne(SINGLETON));
}

async function updateConfig(body, user, tenantSlug) {
  const { errors, value } = logic.validateWidgetsInput(body);
  if (errors.length) throw ApiError.badRequest(errors[0].message, errors);

  const conn = await getTenantConnection(tenantSlug);
  const save = () => conn.model('DashboardConfig').findOneAndUpdate(
    SINGLETON,
    { $set: { widgets: value, updatedBy: user.userId } },
    { new: true, upsert: true, setDefaultsOnInsert: true },
  );
  let doc;
  try {
    doc = await save();
  } catch (err) {
    // Two first-ever saves racing on the unique singleton index: the loser retries as a plain update.
    if (err && err.code === 11000) doc = await save();
    else throw err;
  }
  return toDTO(doc);
}

async function resetConfig(tenantSlug) {
  const conn = await getTenantConnection(tenantSlug);
  await conn.model('DashboardConfig').deleteMany(SINGLETON);
  return toDTO(null);
}

module.exports = { getConfig, updateConfig, resetConfig, toDTO };
