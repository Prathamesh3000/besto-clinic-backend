'use strict';

const mongoose = require('mongoose');

/**
 * A clinic's own outgoing-mail account (SMTP login) used to email its doctors about
 * appointments. Lives in the platform DB, keyed by clinic slug, so the email worker can
 * read it without opening a tenant connection.
 *
 * The SMTP password is stored AES-256-GCM encrypted (utils/encryption) and is never
 * returned by the API. The address is only usable once `status` is "approved", which the
 * clinic admin achieves by typing the code we send to that very mailbox.
 */
const schema = new mongoose.Schema({
  clinicSlug: { type: String, required: true, unique: true, lowercase: true, trim: true },

  fromEmail: { type: String, required: true, lowercase: true, trim: true },
  fromName: { type: String, trim: true, maxlength: 100 },

  smtpHost: { type: String, required: true, trim: true, lowercase: true },
  smtpPort: { type: Number, required: true },
  smtpUser: { type: String, required: true, trim: true },
  smtpPassEnc: { type: String, required: true, select: false },

  status: { type: String, enum: ['pending', 'approved'], default: 'pending' },

  verification: {
    codeHash: { type: String, select: false },
    expiresAt: Date,
    attempts: { type: Number, default: 0 },
    sentAt: Date,
  },

  approvedAt: Date,
  approvedBy: String,
  lastSentAt: Date,
  lastError: { type: String, maxlength: 300 },
}, { timestamps: true });

module.exports = mongoose.models.ClinicEmailConfig || mongoose.model('ClinicEmailConfig', schema);
