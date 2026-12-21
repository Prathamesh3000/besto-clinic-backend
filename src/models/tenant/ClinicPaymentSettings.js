'use strict';

const mongoose = require('mongoose');

/**
 * How THIS clinic collects payments from patients (UPI id, QR code, bank transfer).
 * One document per clinic. It lives in the clinic's own tenant database, so one clinic can
 * never read or show another clinic's payment details.
 */
const clinicPaymentSettingsSchema = new mongoose.Schema(
  {
    /** Master switch: when off, patients see "pay at the clinic". */
    isEnabled: { type: Boolean, default: true },

    upiId: { type: String, trim: true, lowercase: true, maxlength: 100 },
    /** Name shown in the patient's UPI app (the account holder). */
    payeeName: { type: String, trim: true, maxlength: 100 },

    /** The clinic's own payment QR, stored inline as a data URL (small, private to the tenant DB). */
    qrImage: { type: String, select: true },

    bank: {
      accountName: { type: String, trim: true, maxlength: 100 },
      bankName: { type: String, trim: true, maxlength: 100 },
      accountNumber: { type: String, trim: true, maxlength: 30 },
      ifsc: { type: String, trim: true, uppercase: true, maxlength: 15 },
    },

    /** Free text shown under the payment details, e.g. "Pay, then enter the UTR number". */
    instructions: { type: String, trim: true, maxlength: 500 },

    updatedBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User' },
  },
  { timestamps: true },
);

module.exports = clinicPaymentSettingsSchema;
