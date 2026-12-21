'use strict';

/**
 * Rewrite ONLY the "What's included" bullet list (plan.highlights) of every
 * public plan, generated from that plan's own current limits and switches, so the
 * pricing page can never disagree with the plan.
 *
 * Prices, limits, features, trial and everything else are left untouched.
 *
 * Usage (project root):
 *   node scripts/refresh-plan-highlights.js --dry-run   # print the new lists only
 *   node scripts/refresh-plan-highlights.js             # save them
 *
 * Note: it runs against whatever PLATFORM_DB_URI your .env points to. For the live
 * site, run it where the live .env is.
 */

const path = require('path');
require('dotenv').config({ path: path.resolve(__dirname, '../.env') });
const mongoose = require('mongoose');

require('dns').setServers(['8.8.8.8', '8.8.4.4']);

const DRY_RUN = process.argv.includes('--dry-run');

const gb = (mb) => (mb >= 1024 ? `${Math.round((mb / 1024) * 10) / 10} GB` : `${mb} MB`);
const plural = (n, one, many) => `${n} ${n === 1 ? one : many}`;

// Core modules are on every plan, so they are described once, on the entry plan.
const CORE_FREE = [
  'Patient records and appointment calendar',
  'Live patient queue',
  'Case sheets and prescriptions',
  'Billing and invoices',
];
const CORE_PAID = [
  'Inventory, insurance claims and payroll',
  'Patient mobile app with reminders',
];

function buildHighlights(plan) {
  const f = plan.features || {};
  const out = [];
  out.push(`Up to ${plural(f.maxDoctors, 'doctor', 'doctors')} and ${plural(f.maxStaff, 'staff account', 'staff accounts')}`);
  if (f.maxBranches > 1) out.push(`Up to ${f.maxBranches} branches`);
  out.push(...(plan.pricing?.monthly > 0 ? CORE_PAID : CORE_FREE));
  if (f.teleHealthEnabled) out.push('Telemedicine video visits');
  if (f.advancedReports) out.push('Advanced reports and analytics');
  if (f.customBranding) out.push('Your own clinic branding');
  if (f.apiAccess) out.push('API and integrations access');
  if (f.jobPortalEnabled) {
    out.push(f.jobPostingCredits > 0
      ? `Job portal with ${plural(f.jobPostingCredits, 'job post', 'job posts')} a month`
      : 'Job portal');
  }
  out.push(`${gb(f.maxStorageMB)} storage`);
  if (f.prioritySupport) out.push('Priority support');
  return out;
}

(async () => {
  const uri = process.env.PLATFORM_DB_URI;
  if (!uri) {
    console.error('PLATFORM_DB_URI is not set - run this from the project root.');
    process.exit(1);
  }
  await mongoose.connect(uri);
  const Plan = require('../src/models/platform/Plan');

  const plans = await Plan.find({ isCustom: { $ne: true }, isActive: true }).sort({ displayOrder: 1 });
  for (const plan of plans) {
    const highlights = buildHighlights(plan);
    console.log(`\n${plan.name} (${plan.slug})`);
    highlights.forEach((h) => console.log(`  - ${h}`));
    if (!DRY_RUN) await Plan.updateOne({ _id: plan._id }, { $set: { highlights } });
  }
  console.log(DRY_RUN ? '\nDry run - nothing saved.' : '\nSaved. Refresh the pricing page.');
  await mongoose.disconnect();
})().catch(async (err) => {
  console.error('\nFailed:', err.message);
  try { await mongoose.disconnect(); } catch { /* already down */ }
  process.exit(1);
});
