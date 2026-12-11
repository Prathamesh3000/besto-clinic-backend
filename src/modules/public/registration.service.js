'use strict';

const jwt = require('jsonwebtoken');
const { v4: uuidv4 } = require('uuid');
const Clinic = require('../../models/platform/Clinic');
const ProvisioningStatus = require('../../models/platform/ProvisioningStatus');
const ApiError = require('../../utils/ApiError');
const razorpay = require('../../utils/razorpay');
const logger = require('../../utils/logger');
const { TRIAL_DAYS } = require('../../config/constants');

// ─── Slug Utilities ──────────────────────────────────

/**
 * Generate a URL-safe slug from a clinic name.
 * e.g. "Jathar's Dental Clinic" → "jathars-dental-clinic"
 */
function slugify(name) {
  return name
    .toLowerCase()
    .trim()
    .replace(/[''"]/g, '')              // remove apostrophes/quotes
    .replace(/[^a-z0-9]+/g, '-')        // replace non-alphanumeric with hyphens
    .replace(/^-+|-+$/g, '')            // trim leading/trailing hyphens
    .substring(0, 60);
}

/**
 * Append a short random suffix to make a slug unique.
 */
function _appendSuffix(slug) {
  const suffix = Math.random().toString(36).substring(2, 6);
  return `${slug}-${suffix}`.substring(0, 60);
}

/**
 * Check if a slug is available (including soft-deleted clinics).
 * Returns { available, suggestion? }
 */
async function checkSlugAvailability(slug) {
  const normalised = slug.toLowerCase().trim();

  // Check including soft-deleted records to prevent reuse
  const existing = await Clinic.findOne({ slug: normalised }).setOptions({ skipSoftDelete: true });

  if (!existing) {
    return { available: true };
  }

  // Generate a suggestion
  let suggestion = _appendSuffix(normalised);
  let attempts = 0;
  while (attempts < 5) {
    const taken = await Clinic.findOne({ slug: suggestion }).setOptions({ skipSoftDelete: true });
    if (!taken) break;
    suggestion = _appendSuffix(normalised);
    attempts++;
  }

  return { available: false, suggestion };
}

// ─── Registration ────────────────────────────────────

/**
 * Register a new clinic via self-service.
 * Orchestrates: slug generation → tenant creation → provisioning → registration token.
 *
 * @param {object} data — validated registration payload
 * @returns {object} — { clinic, provisioningId, registrationToken }
 */
async function registerClinic(data, opts = {}) {
  const trial = opts.trial || null; // { days } — no-card trial, skips the payment gate
  // 1. Determine slug
  let slug = data.subdomain || slugify(data.clinicName);

  const { available } = await checkSlugAvailability(slug);
  if (!available) {
    // Try with suffix
    slug = _appendSuffix(slug);
    const retry = await checkSlugAvailability(slug);
    if (!retry.available) {
      throw ApiError.conflict(`Slug "${slug}" is not available. Try a different clinic name or subdomain.`);
    }
  }

  // 2. Verify Razorpay payment for paid plans
  const planSlug = data.plan || 'free';
  if (!trial && planSlug !== 'free') {
    const { razorpayOrderId, razorpayPaymentId, razorpaySignature } = data;
    if (!razorpayPaymentId || !razorpaySignature) {
      throw ApiError.badRequest('Payment details are required for paid plans');
    }

    if (!razorpayOrderId) {
      throw ApiError.badRequest('Razorpay order ID is required');
    }

    const isValid = razorpay.verifyPaymentSignature(razorpayOrderId, razorpayPaymentId, razorpaySignature);
    if (!isValid) {
      throw ApiError.badRequest('Payment verification failed. Please try again.');
    }

    // The signature only proves "this payment belongs to this order". It does not prove the
    // order was for THIS plan, so read the amount back from the gateway and compare it with
    // the chosen plan's current price (otherwise a cheap order could unlock a dearer plan).
    const Plan = require('../../models/platform/Plan');
    const plan = await Plan.findOne({ slug: planSlug, isActive: true });
    if (!plan) throw ApiError.badRequest('Selected plan is not available');
    const cycle = data.billingCycle || 'monthly';
    const expectedPaise = Math.round((plan.pricing?.[cycle] || 0) * 100);

    let rzPayment;
    try {
      rzPayment = await razorpay.fetchPayment(razorpayPaymentId);
    } catch (err) {
      logger.error('Could not confirm registration payment %s: %s', razorpayPaymentId, err.message);
      throw ApiError.serviceUnavailable('Could not confirm the payment with the gateway — please retry');
    }
    if (rzPayment.order_id && rzPayment.order_id !== razorpayOrderId) {
      throw ApiError.badRequest('Payment does not belong to this order');
    }
    if (!['captured', 'authorized'].includes(rzPayment.status)) {
      throw ApiError.badRequest(`Payment is not captured at the gateway (status: ${rzPayment.status})`);
    }
    // A rupee of slack for rounding, same as self-serve billing.
    if (rzPayment.amount + 100 < expectedPaise) {
      logger.error(
        'Registration payment short: paid %d paise, plan %s (%s) requires %d',
        rzPayment.amount, planSlug, cycle, expectedPaise,
      );
      throw ApiError.badRequest('The payment does not cover the selected plan and billing cycle');
    }

    logger.info('Payment verified for registration: order=%s payment=%s paid=%d paise', razorpayOrderId, razorpayPaymentId, rzPayment.amount);
  }

  // 3. Create tenant via existing service (reuse the full pipeline).
  // Pseudo-steps are passed in so they are saved BEFORE the provisioning job is enqueued.
  const tenantService = require('../productOwner/tenant.service');

  const initialSteps = [];
  if (trial) {
    initialSteps.push({ step: '_trial', status: 'completed', metadata: { days: trial.days } });
  }
  initialSteps.push({
    step: '_adminPassword',
    status: 'completed',
    metadata: { adminPassword: data.adminPassword },
  });
  // Payment details so _stepApplyPlan can set them on the Subscription
  if (data.razorpayPaymentId) {
    initialSteps.push({
      step: '_paymentDetails',
      status: 'completed',
      metadata: {
        razorpayOrderId: data.razorpayOrderId || undefined,
        razorpayPaymentId: data.razorpayPaymentId,
        billingCycle: data.billingCycle || 'monthly',
      },
    });
  }

  let result;
  try {
    result = await tenantService.createTenant(
      {
        name: data.clinicName,
        slug,
        email: data.email,
        phone: data.phone || null,
        address: data.address || {},
        logo: data.logo || null,
        plan: data.plan || 'free',
        superAdmin: {
          name: data.adminName,
          email: data.adminEmail,
          phone: null,
        },
      },
      { userId: 'self-service', role: 'self_service' },
      { initialSteps },
    );
  } catch (err) {
    logger.error('Self-service registration failed for "%s": %s', data.clinicName, err.message);
    throw err;
  }

  const clinic = result.tenant;

  // 4. Update clinic with self-service specific fields
  clinic.subdomain = slug;
  clinic.registrationSource = trial ? 'self_service_trial' : 'self_service';
  if (data.documents && data.documents.length > 0) {
    clinic.documents = data.documents;
  }
  await clinic.save();

  // 5. Generate registration token for provisioning status polling
  const env = require('../../config/env');
  const registrationToken = jwt.sign(
    { slug, clinicId: clinic._id.toString(), purpose: 'provisioning_status' },
    env.JWT_ACCESS_SECRET,
    { expiresIn: '2h', issuer: 'bestoclinic', jwtid: uuidv4() },
  );

  logger.info('Self-service registration complete for "%s" (slug: %s)', data.clinicName, slug);

  return {
    clinic: {
      name: clinic.name,
      slug: clinic.slug,
      subdomain: clinic.subdomain,
    },
    provisioningId: result.provisioningId,
    registrationToken,
  };
}

/**
 * Normalise an email for duplicate detection ONLY (never stored): trim, lowercase,
 * strip "+tag" from the local part and, for gmail/googlemail, dots too.
 */
function normalizeEmailForDedupe(raw) {
  const e = String(raw).trim().toLowerCase();
  const at = e.lastIndexOf('@');
  if (at < 1) return e;
  let local = e.slice(0, at);
  let domain = e.slice(at + 1);
  local = local.split('+')[0];
  if (domain === 'googlemail.com') domain = 'gmail.com';
  if (domain === 'gmail.com') local = local.replace(/\./g, '');
  return `${local}@${domain}`;
}

/**
 * True if this email already owns (or is currently getting) a clinic.
 * All lookups are exact-equality on the typed lowercase email and its normalised
 * form (stored emails are not normalised, so a stored "a+x@..." is only caught
 * when it equals one of those two candidates).
 * A clinic whose latest provisioning failed/rolled back (and never created its
 * admin) does NOT block, so the user can retry.
 */
async function _emailAlreadyHasClinic(email) {
  const UserDirectory = require('../../models/platform/UserDirectory');
  const candidates = [...new Set([email, normalizeEmailForDedupe(email)])];

  // (1) A clinic owner already exists (patients' directory rows don't block)
  if (await UserDirectory.exists({ email: { $in: candidates }, role: 'super_admin' })) return true;

  // (2) A clinic registered with this contact / owner email
  const clinics = await Clinic.find({
    $or: [{ email: { $in: candidates } }, { 'superAdmin.email': { $in: candidates } }],
  }).select('_id status').lean();
  if (clinics.length === 0) return false;

  for (const c of clinics) {
    if (c.status !== 'pending') return true; // active/suspended/cancelled clinic
    // (3) pending clinic: blocks only while its provisioning is still alive
    const prov = await ProvisioningStatus.findOne({ clinic: c._id }).sort({ createdAt: -1 }).select('status').lean();
    if (!prov || !['failed', 'rolled_back'].includes(prov.status)) return true;
  }
  return false;
}

/**
 * Start a no-card free trial. The plan and trial length are chosen here, never
 * by the caller: env TRIAL_PLAN_SLUG, else the first active trial-enabled plan.
 */
async function startTrial(data) {
  const env = require('../../config/env');
  const Plan = require('../../models/platform/Plan');
  const UserDirectory = require('../../models/platform/UserDirectory');

  const email = String(data.email).trim().toLowerCase();
  if (await _emailAlreadyHasClinic(email)) {
    throw ApiError.conflict('This email already has a clinic. Please sign in.');
  }

  let plan = await Plan.findOne({ slug: env.TRIAL_PLAN_SLUG, isActive: true });
  if (!plan) {
    plan = await Plan.findOne({ isActive: true, 'trial.enabled': true }).sort({ displayOrder: 1 });
  }
  if (!plan) {
    throw ApiError.serviceUnavailable('Free trials are temporarily unavailable. Please try again later.');
  }

  return registerClinic(
    {
      clinicName: data.clinicName,
      email,
      phone: data.phone,
      adminName: data.adminName,
      adminEmail: email,
      adminPassword: data.adminPassword,
      plan: plan.slug,
    },
    { trial: { days: TRIAL_DAYS } },
  );
}

/**
 * Get provisioning status from a registration token.
 * Strips sensitive metadata (passwords) from the response.
 */
async function getProvisioningStatus(token) {
  const env = require('../../config/env');

  let decoded;
  try {
    decoded = jwt.verify(token, env.JWT_ACCESS_SECRET, {
      issuer: 'bestoclinic',
      algorithms: ['HS256'],
    });
  } catch {
    throw ApiError.unauthorized('Invalid or expired registration token');
  }

  if (decoded.purpose !== 'provisioning_status') {
    throw ApiError.unauthorized('Invalid token purpose');
  }

  const provStatus = await ProvisioningStatus.findOne({ clinicSlug: decoded.slug })
    .sort({ createdAt: -1 });

  if (!provStatus) {
    throw ApiError.notFound('Provisioning status not found');
  }

  // Strip sensitive metadata
  const safeSteps = provStatus.steps
    .filter(s => s.step !== '_adminPassword' && s.step !== '_trial')
    .map(s => {
      const step = s.toObject ? s.toObject() : { ...s };
      if (step.metadata) {
        delete step.metadata.tempPassword;
        delete step.metadata.adminPassword;
      }
      return step;
    });

  // Fetch clinic details so the frontend gets clinicCode + clinicName (never slug)
  const clinic = await Clinic.findOne({ slug: decoded.slug, deletedAt: null })
    .select('name clinicCode')
    .lean();

  return {
    status: provStatus.status,
    steps: safeSteps,
    completedAt: provStatus.completedAt,
    lastError: provStatus.lastError,
    clinicCode: clinic?.clinicCode || null,
    clinicName: clinic?.name || null,
  };
}

/**
 * Retry a failed provisioning using the registration token.
 * Re-enqueues the provisioning job for a failed/stuck record.
 */
async function retryProvisioning(token) {
  const env = require('../../config/env');

  let decoded;
  try {
    decoded = jwt.verify(token, env.JWT_ACCESS_SECRET, {
      issuer: 'bestoclinic',
      algorithms: ['HS256'],
    });
  } catch {
    throw ApiError.unauthorized('Invalid or expired registration token');
  }

  if (decoded.purpose !== 'provisioning_status') {
    throw ApiError.unauthorized('Invalid token purpose');
  }

  const provStatus = await ProvisioningStatus.findOne({ clinicSlug: decoded.slug })
    .sort({ createdAt: -1 });

  if (!provStatus) {
    throw ApiError.notFound('Provisioning status not found');
  }

  if (provStatus.status === 'completed') {
    throw ApiError.conflict('Provisioning is already completed');
  }

  if (provStatus.attempt >= provStatus.maxAttempts) {
    throw ApiError.badRequest('Maximum retry attempts reached. Please contact support.');
  }

  // Allow retry from failed or any stuck intermediate state
  const retryableStates = ['failed', 'creating_db', 'generating_clinic_code', 'seeding', 'creating_admin', 'applying_plan'];
  if (!retryableStates.includes(provStatus.status)) {
    throw ApiError.badRequest(`Cannot retry from status "${provStatus.status}"`);
  }

  // If stuck in an intermediate state (not failed), force to failed first so the
  // executeProvisioning retry logic (failed → pending reset) can handle it
  if (provStatus.status !== 'failed') {
    provStatus.status = 'failed';
    provStatus.lastError = 'Retried by user';
    await provStatus.save();
  }

  // Re-enqueue the provisioning job
  const { provisioningQueue } = require('../../jobs/queues');
  await provisioningQueue.add('provision-tenant', {
    provisioningId: provStatus._id.toString(),
    action: 'provision',
  }, {
    jobId: `provision_${decoded.slug}_retry_${Date.now()}`,
  });

  logger.info('Provisioning retry enqueued for %s (attempt %d)', decoded.slug, provStatus.attempt + 1);

  return { status: 'retrying', attempt: provStatus.attempt + 1 };
}

module.exports = {
  slugify,
  checkSlugAvailability,
  registerClinic,
  startTrial,
  normalizeEmailForDedupe,
  getProvisioningStatus,
  retryProvisioning,
};
