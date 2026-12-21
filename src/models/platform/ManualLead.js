'use strict';

/**
 * ManualLead — a prospect the platform owner adds by hand (a phone enquiry, a
 * walk-in, a referral). Unlike self-service leads, these have no Clinic yet, so
 * they live in their own collection and are merged into the Leads list.
 */

const mongoose = require('mongoose');

const manualLeadSchema = new mongoose.Schema(
  {
    clinicName: { type: String, required: true, trim: true, maxlength: 150 },
    ownerName: { type: String, trim: true, maxlength: 100 },
    email: { type: String, trim: true, lowercase: true, maxlength: 150 },
    phone: { type: String, trim: true, maxlength: 30 },
    city: { type: String, trim: true, maxlength: 100 },
    /** Where the lead came from: "Phone call", "Referral", "Exhibition"... */
    source: { type: String, trim: true, maxlength: 100 },
    stage: {
      type: String,
      enum: ['new', 'contacted', 'interested', 'converted', 'lost'],
      default: 'new',
    },
    nextFollowUpAt: { type: Date, default: null },
    lastContactedAt: { type: Date, default: null },
    notes: [{
      text: { type: String, trim: true, maxlength: 1000, required: true },
      by: { type: String, trim: true },
      at: { type: Date, default: Date.now },
    }],
    createdBy: { type: String, trim: true },
    deletedAt: { type: Date, default: null },
  },
  { timestamps: true },
);

manualLeadSchema.index({ deletedAt: 1, createdAt: -1 });
manualLeadSchema.index({ email: 1 });

module.exports = mongoose.models.ManualLead || mongoose.model('ManualLead', manualLeadSchema);
