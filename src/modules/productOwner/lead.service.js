'use strict';

/**
 * Leads — free-plan and free-trial signups, for the platform owner's follow-up.
 *
 * A "lead" is any self-registered clinic that is on the free plan, is/was on a
 * trial, or came through /start-trial. Clinics created by the platform owner
 * themselves are not leads. The contact details come straight from the clinic
 * record, so every signup appears here automatically.
 */

const Clinic = require('../../models/platform/Clinic');
const ApiError = require('../../utils/ApiError');
const { parsePagination } = require('../../utils/pagination');
const { classifyTrial, DAY_MS } = require('../../utils/trialWindow');

const STAGES = ['new', 'contacted', 'interested', 'converted', 'lost'];

const BASE_FILTER = {
  deletedAt: null,
  registrationSource: { $in: ['self_service', 'self_service_trial'] },
};

const esc = (s) => String(s).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/** Derive the pipeline "segment" for a clinic. */
function segmentOf(c, now = new Date()) {
  const sub = c.subscription || {};
  const paid = sub.status === 'active' && sub.plan && sub.plan !== 'free';
  if (paid) return 'paid';
  if (sub.plan === 'free' && sub.status !== 'trial') return 'free';
  if (sub.status === 'trial') {
    const cls = sub.trialEndsAt ? classifyTrial({ status: 'trial', trialEnd: sub.trialEndsAt, now }) : 'active';
    return cls === 'active' ? 'trial_active' : 'trial_ended';
  }
  return 'trial_ended'; // cancelled / suspended / grace after a trial
}

function toLead(c, now = new Date()) {
  const sub = c.subscription || {};
  const trialEnd = sub.trialEndsAt ? new Date(sub.trialEndsAt) : null;
  const segment = segmentOf(c, now);
  return {
    slug: c.slug,
    clinicName: c.name,
    ownerName: c.superAdmin?.name || null,
    email: c.superAdmin?.email || c.email,
    clinicEmail: c.email,
    phone: c.superAdmin?.phone || c.phone || null,
    city: c.address?.city || null,
    source: c.registrationSource,
    plan: sub.plan || 'free',
    subscriptionStatus: sub.status || null,
    segment,
    signedUpAt: c.createdAt,
    trialEndsAt: trialEnd,
    daysLeft: trialEnd && segment === 'trial_active' ? Math.max(0, Math.ceil((trialEnd - now) / DAY_MS)) : null,
    daysSinceTrialEnd: trialEnd && segment === 'trial_ended' ? Math.max(0, Math.floor((now - trialEnd) / DAY_MS)) : null,
    patientsCount: c.usage?.patientsCount || 0,
    doctorsCount: c.usage?.doctorsCount || 0,
    // Auto-mark converted when they are paying, even if nobody updated the stage.
    stage: segment === 'paid' ? 'converted' : (c.lead?.stage || 'new'),
    nextFollowUpAt: c.lead?.nextFollowUpAt || null,
    lastContactedAt: c.lead?.lastContactedAt || null,
    notes: (c.lead?.notes || []).slice().reverse(),
  };
}

function buildFilter(query, now) {
  const filter = { ...BASE_FILTER };
  const and = [];

  if (query.search) {
    const re = { $regex: esc(query.search), $options: 'i' };
    and.push({ $or: [{ name: re }, { email: re }, { phone: re }, { 'superAdmin.name': re }, { 'superAdmin.email': re }] });
  }

  switch (query.segment) {
    case 'free':
      filter['subscription.plan'] = 'free';
      filter['subscription.status'] = { $ne: 'trial' };
      break;
    case 'trial_active':
      filter['subscription.status'] = 'trial';
      and.push({ $or: [{ 'subscription.trialEndsAt': { $gt: now } }, { 'subscription.trialEndsAt': null }] });
      break;
    case 'trial_ended':
      and.push({
        $or: [
          { 'subscription.status': 'trial', 'subscription.trialEndsAt': { $lte: now } },
          { 'subscription.status': { $in: ['cancelled', 'suspended', 'grace_period'] }, 'subscription.plan': { $ne: 'free' } },
        ],
      });
      break;
    case 'paid':
      filter['subscription.status'] = 'active';
      filter['subscription.plan'] = { $ne: 'free' };
      break;
    default: break;
  }

  if (query.stage && STAGES.includes(query.stage)) {
    // Paying clinics are always shown as "converted" (see toLead), so filter the same way.
    const paying = { 'subscription.status': 'active', 'subscription.plan': { $ne: 'free' } };
    if (query.stage === 'converted') {
      and.push({ $or: [{ 'lead.stage': 'converted' }, paying] });
    } else {
      and.push({ $nor: [paying] });
      if (query.stage === 'new') {
        and.push({ $or: [{ 'lead.stage': 'new' }, { 'lead.stage': { $exists: false } }, { 'lead.stage': null }] });
      } else {
        filter['lead.stage'] = query.stage;
      }
    }
  }

  if (query.followUp === 'due') {
    filter['lead.nextFollowUpAt'] = { $lte: now, $ne: null };
    filter['lead.stage'] = { $nin: ['converted', 'lost'] };
  }

  if (and.length) filter.$and = and;
  return filter;
}

async function listLeads(query = {}) {
  const now = new Date();
  const { skip, limit, page } = parsePagination(query);
  const filter = buildFilter(query, now);

  const [docs, total] = await Promise.all([
    Clinic.find(filter).sort({ createdAt: -1 }).skip(skip).limit(limit),
    Clinic.countDocuments(filter),
  ]);

  return { items: docs.map((d) => toLead(d, now)), total, page, limit };
}

/** Headline numbers for the page header. */
async function getLeadSummary() {
  const now = new Date();
  const count = (q) => Clinic.countDocuments(buildFilter(q, now));
  const [all, free, trialActive, trialEnded, paid, followUpsDue] = await Promise.all([
    count({}), count({ segment: 'free' }), count({ segment: 'trial_active' }),
    count({ segment: 'trial_ended' }), count({ segment: 'paid' }), count({ followUp: 'due' }),
  ]);
  const base = free + trialActive + trialEnded + paid;
  return {
    total: all, free, trialActive, trialEnded, paid, followUpsDue,
    conversionRate: base > 0 ? Math.round((paid / base) * 1000) / 10 : 0,
  };
}

async function findLead(slug) {
  const clinic = await Clinic.findOne({ ...BASE_FILTER, slug });
  if (!clinic) throw ApiError.notFound('Lead not found');
  return clinic;
}

async function updateLead(slug, body, actor) {
  const clinic = await findLead(slug);
  if (body.stage) {
    clinic.set('lead.stage', body.stage);
    if (body.stage === 'contacted' && !body.lastContactedAt) clinic.set('lead.lastContactedAt', new Date());
  }
  if (body.nextFollowUpAt !== undefined) clinic.set('lead.nextFollowUpAt', body.nextFollowUpAt);
  if (body.lastContactedAt !== undefined) clinic.set('lead.lastContactedAt', body.lastContactedAt);
  await clinic.save();
  return toLead(clinic);
}

async function addNote(slug, text, actor) {
  const clinic = await findLead(slug);
  clinic.lead = clinic.lead || {};
  clinic.lead.notes = clinic.lead.notes || [];
  clinic.lead.notes.push({ text, by: actor?.name || actor?.email || actor?.userId || 'platform', at: new Date() });
  clinic.lead.lastContactedAt = new Date();
  clinic.markModified('lead');
  await clinic.save();
  return toLead(clinic);
}

module.exports = { listLeads, getLeadSummary, updateLead, addNote, segmentOf, toLead, STAGES };
