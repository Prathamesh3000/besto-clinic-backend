'use strict';

/**
 * Replace the subscription plan catalogue with plans that describe only what
 * the app really enforces today.
 *
 * Usage (from the project root):
 *   node scripts/reset-plans.js --dry-run   # report what would change, write nothing
 *   node scripts/reset-plans.js             # apply
 *
 * How it treats existing plans (so no clinic is left pointing at nothing):
 *   - The four slugs below (free, starter, professional, enterprise) are
 *     REPLACED IN PLACE: every field is overwritten with the definition here but
 *     the plan keeps its _id, so clinics/subscriptions that reference it stay
 *     valid. The code relies on the "free" slug and on tier ordering, which is
 *     why the slugs are kept.
 *   - Any other plan that no clinic or subscription uses is DELETED.
 *   - Any other plan that is still in use is NOT deleted; it is hidden and closed
 *     to new sign-ups (isPublic=false, isActive=false) and reported.
 *   - Custom (per-clinic) plans are never touched.
 *
 * What the features below mean in the code today:
 *   Enforced:  maxDoctors, maxStaff, maxBranches, maxStorageMB, teleHealthEnabled
 *              (telemedicine routes), advancedReports (analytics routes),
 *              customBranding (clinic branding routes), apiAccess (integration
 *              routes), jobPortalEnabled + jobPostingCredits.
 *   Not real:  SMS. src/services/sms.service.js is a stub with no provider, so
 *              smsEnabled is false and maxSmsPerMonth is 0 on every plan.
 *   Labels only (no code checks them): prioritySupport, whiteLabeling.
 *
 * Prices and limits are PLACEHOLDERS carried over from the old plans. Edit them
 * in the platform-owner screen afterwards.
 */

const path = require('path');
require('dotenv').config({ path: path.resolve(__dirname, '../.env') });

const mongoose = require('mongoose');

// Atlas uses mongodb+srv, which needs a DNS SRV lookup some local resolvers refuse.
require('dns').setServers(['8.8.8.8', '8.8.4.4']);

const DRY_RUN = process.argv.includes('--dry-run');

const NO_SMS = { maxSmsPerMonth: 0, smsEnabled: false };

const PLANS = [
  {
    name: 'Free',
    slug: 'free',
    description: 'For a solo doctor getting started',
    tier: 0,
    pricing: { monthly: 0, yearly: 0, currency: 'INR' },
    features: {
      maxDoctors: 1, maxStaff: 2, maxBranches: 1, maxStorageMB: 250, ...NO_SMS,
      teleHealthEnabled: false, customBranding: false, apiAccess: false,
      prioritySupport: false, advancedReports: false, whiteLabeling: false,
      jobPortalEnabled: false, jobPostingCredits: 0,
    },
    addOns: {
      doctors: { enabled: false }, storage: { enabled: false },
    },
    trial: { enabled: false, durationDays: 0 },
    displayOrder: 1,
    isPublic: true,
    isActive: true,
    badge: undefined,
    highlights: [
      '1 doctor and 2 staff accounts',
      'Patient records and appointment calendar',
      'Live patient queue',
      'Case sheets and prescriptions',
      'Billing and invoices',
      '250 MB storage',
    ],
  },
  {
    name: 'Starter',
    slug: 'starter',
    description: 'For a small clinic with a few doctors',
    tier: 10,
    pricing: { monthly: 2999, yearly: 29990, currency: 'INR' },
    features: {
      maxDoctors: 3, maxStaff: 10, maxBranches: 1, maxStorageMB: 2048, ...NO_SMS,
      teleHealthEnabled: false, customBranding: false, apiAccess: false,
      prioritySupport: false, advancedReports: false, whiteLabeling: false,
      jobPortalEnabled: false, jobPostingCredits: 0,
    },
    addOns: {
      doctors: { enabled: false }, storage: { enabled: false },
    },
    trial: { enabled: true, durationDays: 14 },
    displayOrder: 2,
    isPublic: true,
    isActive: true,
    badge: 'Most Popular',
    highlights: [
      'Up to 3 doctors and 10 staff accounts',
      'Inventory, insurance claims and payroll',
      'Patient mobile app with reminders',
      '2 GB storage',
    ],
  },
  {
    name: 'Professional',
    slug: 'professional',
    description: 'For growing multi-doctor clinics',
    tier: 20,
    pricing: { monthly: 7999, yearly: 79990, currency: 'INR' },
    features: {
      maxDoctors: 10, maxStaff: 30, maxBranches: 3, maxStorageMB: 10240, ...NO_SMS,
      teleHealthEnabled: true, customBranding: true, apiAccess: false,
      prioritySupport: true, advancedReports: true, whiteLabeling: false,
      jobPortalEnabled: true, jobPostingCredits: 5,
    },
    addOns: {
      doctors: {
        enabled: true, pricePerDoctorMonthly: 500, pricePerDoctorYearly: 5000, maxAdditional: 20,
      },
      storage: {
        enabled: true, pricePerUnitMonthly: 300, pricePerUnitYearly: 3000, unitSizeMB: 1024, maxUnits: 50,
      },
    },
    trial: { enabled: true, durationDays: 14 },
    displayOrder: 3,
    isPublic: true,
    isActive: true,
    badge: 'Best Value',
    highlights: [
      'Up to 10 doctors and 30 staff accounts',
      'Up to 3 branches',
      'Telemedicine video visits',
      'Advanced reports and analytics',
      'Your own clinic branding',
      'Job portal with 5 job posts a month',
      '10 GB storage',
      'Priority support',
    ],
  },
  {
    name: 'Enterprise',
    slug: 'enterprise',
    description: 'For large clinic networks',
    tier: 30,
    pricing: { monthly: 19999, yearly: 199990, currency: 'INR' },
    features: {
      maxDoctors: 50, maxStaff: 100, maxBranches: 10, maxStorageMB: 51200, ...NO_SMS,
      teleHealthEnabled: true, customBranding: true, apiAccess: true,
      prioritySupport: true, advancedReports: true, whiteLabeling: false,
      jobPortalEnabled: true, jobPostingCredits: 20,
    },
    addOns: {
      doctors: {
        enabled: true, pricePerDoctorMonthly: 400, pricePerDoctorYearly: 4000, maxAdditional: 100,
      },
      storage: {
        enabled: true, pricePerUnitMonthly: 250, pricePerUnitYearly: 2500, unitSizeMB: 1024, maxUnits: 100,
      },
    },
    trial: { enabled: true, durationDays: 30 },
    displayOrder: 4,
    isPublic: true,
    isActive: true,
    badge: undefined,
    highlights: [
      'Up to 50 doctors and 100 staff accounts',
      'Up to 10 branches',
      'Telemedicine video visits',
      'Advanced reports and analytics',
      'Your own clinic branding',
      'API and integrations access',
      'Job portal with 20 job posts a month',
      '50 GB storage',
      'Priority support',
    ],
  },
];

(async () => {
  const uri = process.env.PLATFORM_DB_URI;
  if (!uri) {
    console.error('PLATFORM_DB_URI is not set - run this from the project root.');
    process.exit(1);
  }

  await mongoose.connect(uri);
  console.log(`Connected${DRY_RUN ? ' (dry run - no writes)' : ''}\n`);

  const Plan = require('../src/models/platform/Plan');
  require('../src/models/platform/Clinic');
  require('../src/models/platform/Subscription');
  const Clinic = mongoose.model('Clinic');
  const Subscription = mongoose.model('Subscription');

  const keep = new Set(PLANS.map((p) => p.slug));

  // 1. Replace / create the four standard plans (same _id when they exist).
  for (const def of PLANS) {
    const existing = await Plan.findOne({ slug: def.slug });
    if (existing) {
      console.log(`${DRY_RUN ? 'would replace' : 'replacing'} in place: ${def.slug}  (${existing.pricing.monthly} -> ${def.pricing.monthly} INR/mo)`);
      if (!DRY_RUN) {
        existing.set({
          ...def,
          badge: def.badge || undefined,
          featurePricing: [],
          moduleConfig: [],
          downgradeTo: null,
          isCustom: false,
          customForClinic: null,
        });
        await existing.save();
      }
    } else {
      console.log(`${DRY_RUN ? 'would create' : 'creating'}: ${def.slug}`);
      if (!DRY_RUN) await Plan.create(def);
    }
  }

  // 2. Everything else that is not a custom per-clinic plan.
  const others = await Plan.find({ slug: { $nin: [...keep] }, isCustom: { $ne: true } });
  console.log('');
  for (const p of others) {
    const [clinics, subs] = await Promise.all([
      Clinic.countDocuments({ $or: [{ 'subscription.planRef': p._id }, { 'subscription.plan': p.slug }] }),
      Subscription.countDocuments({ $or: [{ planRef: p._id }, { plan: p.slug }] }),
    ]);
    if (clinics + subs === 0) {
      console.log(`${DRY_RUN ? 'would delete' : 'deleting'}: ${p.slug} (not used by any clinic)`);
      if (!DRY_RUN) await Plan.deleteOne({ _id: p._id });
    } else {
      console.log(`${DRY_RUN ? 'would hide' : 'hiding'} (still used by ${clinics} clinic(s), ${subs} subscription(s), NOT deleted): ${p.slug}`);
      if (!DRY_RUN) await Plan.updateOne({ _id: p._id }, { $set: { isPublic: false, isActive: false } });
    }
  }

  console.log('\nDone. Prices and limits are placeholders - edit them in the platform-owner screen.');
  await mongoose.disconnect();
})().catch(async (err) => {
  console.error('\nFailed:', err.message);
  try { await mongoose.disconnect(); } catch { /* already down */ }
  process.exit(1);
});
