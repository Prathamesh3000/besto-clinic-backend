'use strict';

/**
 * PlatformPasswordReset — single-use reset tokens for PlatformUser accounts.
 * Only the SHA-256 hash of the token is stored. One live row per user
 * (requesting a new reset replaces the previous one). Rows self-expire via TTL.
 */

const mongoose = require('mongoose');

const schema = new mongoose.Schema(
  {
    userId: { type: mongoose.Schema.Types.ObjectId, required: true, unique: true },
    tokenHash: { type: String, required: true, index: true },
    expiresAt: { type: Date, required: true },
  },
  { timestamps: true },
);

schema.index({ expiresAt: 1 }, { expireAfterSeconds: 0 });

module.exports = mongoose.models.PlatformPasswordReset
  || mongoose.model('PlatformPasswordReset', schema);
