'use strict';

const Joi = require('joi');

// name@bank, e.g. clinic@okhdfc, 9876543210@ybl
const UPI_ID = /^[a-zA-Z0-9._-]{2,64}@[a-zA-Z][a-zA-Z0-9]{1,30}$/;

const updatePaymentSettingsSchema = Joi.object({
  isEnabled: Joi.boolean(),
  upiId: Joi.string().trim().pattern(UPI_ID).allow('', null)
    .messages({ 'string.pattern.base': 'Enter a valid UPI ID, for example clinicname@okhdfcbank' }),
  payeeName: Joi.string().trim().max(100).allow('', null),
  bank: Joi.object({
    accountName: Joi.string().trim().max(100).allow('', null),
    bankName: Joi.string().trim().max(100).allow('', null),
    accountNumber: Joi.string().trim().pattern(/^[0-9]{6,24}$/).allow('', null)
      .messages({ 'string.pattern.base': 'Account number must be 6 to 24 digits' }),
    ifsc: Joi.string().trim().pattern(/^[A-Za-z]{4}0[A-Za-z0-9]{6}$/).allow('', null)
      .messages({ 'string.pattern.base': 'Enter a valid IFSC code, for example HDFC0001234' }),
  }),
  instructions: Joi.string().trim().max(500).allow('', null),
}).min(1);

const uploadQrSchema = Joi.object({
  imageData: Joi.string().required(),
  mimeType: Joi.string().valid('image/png', 'image/jpeg', 'image/webp').required(),
});

module.exports = { updatePaymentSettingsSchema, uploadQrSchema, UPI_ID };
