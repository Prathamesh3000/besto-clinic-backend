'use strict';

const ApiError = require('../../utils/ApiError');
const { getTenantConnection } = require('../../db/tenantConnectionManager');

const MAX_QR_BYTES = 1024 * 1024; // 1 MB

/** Admin view: everything the clinic saved. */
function _adminView(doc) {
  const d = doc ? (doc.toObject ? doc.toObject() : doc) : {};
  return {
    isEnabled: d.isEnabled ?? true,
    upiId: d.upiId || '',
    payeeName: d.payeeName || '',
    qrImage: d.qrImage || null,
    bank: {
      accountName: d.bank?.accountName || '',
      bankName: d.bank?.bankName || '',
      accountNumber: d.bank?.accountNumber || '',
      ifsc: d.bank?.ifsc || '',
    },
    instructions: d.instructions || '',
    updatedAt: d.updatedAt || null,
  };
}

async function getPaymentSettings(tenantSlug) {
  const conn = await getTenantConnection(tenantSlug);
  const doc = await conn.model('ClinicPaymentSettings').findOne({}).lean();
  return _adminView(doc);
}

async function updatePaymentSettings(data, user, tenantSlug) {
  const conn = await getTenantConnection(tenantSlug);
  const Model = conn.model('ClinicPaymentSettings');

  const $set = { updatedBy: user.userId };
  for (const key of ['isEnabled', 'upiId', 'payeeName', 'instructions']) {
    if (data[key] !== undefined) $set[key] = data[key] === null ? '' : data[key];
  }
  if (data.bank) {
    for (const key of ['accountName', 'bankName', 'accountNumber', 'ifsc']) {
      if (data.bank[key] !== undefined) $set[`bank.${key}`] = data.bank[key] === null ? '' : data.bank[key];
    }
  }

  const doc = await Model.findOneAndUpdate({}, { $set }, { new: true, upsert: true, runValidators: true });
  return _adminView(doc);
}

async function uploadQr({ imageData, mimeType }, user, tenantSlug) {
  const base64 = String(imageData).replace(/^data:[^;]+;base64,/, '');
  const buffer = Buffer.from(base64, 'base64');
  if (!buffer.length) throw ApiError.badRequest('The image is empty');
  if (buffer.length > MAX_QR_BYTES) throw ApiError.badRequest('QR image is too large. Maximum size is 1 MB');

  const conn = await getTenantConnection(tenantSlug);
  const doc = await conn.model('ClinicPaymentSettings').findOneAndUpdate(
    {},
    { $set: { qrImage: `data:${mimeType};base64,${buffer.toString('base64')}`, updatedBy: user.userId } },
    { new: true, upsert: true },
  );
  return _adminView(doc);
}

async function removeQr(user, tenantSlug) {
  const conn = await getTenantConnection(tenantSlug);
  const doc = await conn.model('ClinicPaymentSettings').findOneAndUpdate(
    {},
    { $unset: { qrImage: '' }, $set: { updatedBy: user.userId } },
    { new: true, upsert: true },
  );
  return _adminView(doc);
}

/**
 * What a patient of THIS clinic sees when paying. Read from the clinic's own tenant database,
 * selected by the tenant on the patient's token, so another clinic's details can never appear.
 * Bank account numbers are shown in full because patients need them to transfer.
 */
async function getPatientFacingInfo(tenantSlug) {
  const conn = await getTenantConnection(tenantSlug);
  const doc = await conn.model('ClinicPaymentSettings').findOne({}).lean();
  const Clinic = require('../../models/platform/Clinic');
  const clinic = await Clinic.findOne({ slug: tenantSlug }).select('name').lean();

  const s = _adminView(doc);
  const hasUpi = !!s.upiId;
  const hasBank = !!(s.bank.accountNumber && s.bank.ifsc);
  const hasQr = !!s.qrImage;
  const available = s.isEnabled && (hasUpi || hasBank || hasQr);

  return {
    available,
    clinicName: clinic?.name || '',
    payeeName: s.payeeName || clinic?.name || '',
    upiId: available ? s.upiId : '',
    qrImage: available ? s.qrImage : null,
    bank: available && hasBank ? s.bank : null,
    instructions: s.instructions,
  };
}

/** upi://pay deep link that opens the patient's UPI app with the amount filled in. */
function buildUpiLink({ upiId, payeeName, amount, note }) {
  if (!upiId) return null;
  const q = [
    `pa=${encodeURIComponent(upiId)}`,
    `pn=${encodeURIComponent(payeeName || '')}`,
    amount ? `am=${Number(amount).toFixed(2)}` : null,
    'cu=INR',
    note ? `tn=${encodeURIComponent(String(note).slice(0, 40))}` : null,
  ].filter(Boolean);
  return `upi://pay?${q.join('&')}`;
}

module.exports = {
  getPaymentSettings, updatePaymentSettings, uploadQr, removeQr, getPatientFacingInfo, buildUpiLink,
};
