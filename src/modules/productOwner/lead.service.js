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
const ManualLead = require('../../models/platform/ManualLead');
const mongoose = require('mongoose');
const ApiError = require('../../utils/ApiError');
const { parsePagination } = require('../../utils/pagination');
const { classifyTrial, DAY_MS } = require('../../utils/trialWindow');

const STAGES = ['new', 'contacted', 'interested', 'converted', 'lost'];

const BASE_FILTER = {
  deletedAt: null,
  registrationSource: { $in: ['self_service', 'self_service_trial'] },
};

/** Manual leads are addressed as "m_<id>" so they share the /leads/:slug routes. */
const MANUAL_PREFIX = 'm_';
const isManualSlug = (slug) => String(slug).startsWith(MANUAL_PREFIX);
const manualId = (slug) => String(slug).slice(MANUAL_PREFIX.length);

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

function toManualLead(m) {
  return {
    slug: `${MANUAL_PREFIX}${m._id}`,
    manual: true,
    clinicName: m.clinicName,
    ownerName: m.ownerName || null,
    email: m.email || null,
    clinicEmail: m.email || null,
    phone: m.phone || null,
    city: m.city || null,
    source: m.source || 'manual',
    plan: null,
    subscriptionStatus: null,
    segment: 'manual',
    signedUpAt: m.createdAt,
    trialEndsAt: null,
    daysLeft: null,
    daysSinceTrialEnd: null,
    patientsCount: 0,
    doctorsCount: 0,
    stage: m.stage || 'new',
    nextFollowUpAt: m.nextFollowUpAt || null,
    lastContactedAt: m.lastContactedAt || null,
    notes: (m.notes || []).slice().reverse(),
  };
}

function buildManualFilter(query, now) {
  const filter = { deletedAt: null };
  if (query.search) {
    const re = { $regex: esc(query.search), $options: 'i' };
    filter.$or = [{ clinicName: re }, { ownerName: re }, { email: re }, { phone: re }, { city: re }];
  }
  if (query.stage && STAGES.includes(query.stage)) filter.stage = query.stage;
  if (query.followUp === 'due') {
    filter.nextFollowUpAt = { $lte: now, $ne: null };
    filter.stage = { $nin: ['converted', 'lost'] };
  }
  return filter;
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
  const manualOnly = query.segment === 'manual';
  const clinicsOnly = !!query.segment && !manualOnly;

  const clinicFilter = manualOnly ? null : buildFilter(query, now);
  const manualFilter = clinicsOnly ? null : buildManualFilter(query, now);

  // Each source is sorted newest first; take enough from both to cut the merged page.
  const take = skip + limit;
  const [clinics, clinicTotal, manuals, manualTotal] = await Promise.all([
    clinicFilter ? Clinic.find(clinicFilter).sort({ createdAt: -1 }).limit(take) : [],
    clinicFilter ? Clinic.countDocuments(clinicFilter) : 0,
    manualFilter ? ManualLead.find(manualFilter).sort({ createdAt: -1 }).limit(take) : [],
    manualFilter ? ManualLead.countDocuments(manualFilter) : 0,
  ]);

  const merged = [...clinics.map((d) => toLead(d, now)), ...manuals.map(toManualLead)]
    .sort((a, b) => new Date(b.signedUpAt) - new Date(a.signedUpAt))
    .slice(skip, skip + limit);

  return { items: merged, total: clinicTotal + manualTotal, page, limit };
}

/** Headline numbers for the page header. */
async function getLeadSummary() {
  const now = new Date();
  const count = (q) => Clinic.countDocuments(buildFilter(q, now));
  const [all, free, trialActive, trialEnded, paid, followUpsDue, manual, manualDue] = await Promise.all([
    count({}), count({ segment: 'free' }), count({ segment: 'trial_active' }),
    count({ segment: 'trial_ended' }), count({ segment: 'paid' }), count({ followUp: 'due' }),
    ManualLead.countDocuments(buildManualFilter({}, now)),
    ManualLead.countDocuments(buildManualFilter({ followUp: 'due' }, now)),
  ]);
  const base = free + trialActive + trialEnded + paid;
  return {
    total: all + manual, free, trialActive, trialEnded, paid, manual,
    followUpsDue: followUpsDue + manualDue,
    conversionRate: base > 0 ? Math.round((paid / base) * 1000) / 10 : 0,
  };
}

async function findLead(slug) {
  const clinic = await Clinic.findOne({ ...BASE_FILTER, slug });
  if (!clinic) throw ApiError.notFound('Lead not found');
  return clinic;
}

async function findManual(slug) {
  const m = mongoose.isValidObjectId(manualId(slug))
    ? await ManualLead.findOne({ _id: manualId(slug), deletedAt: null })
    : null;
  if (!m) throw ApiError.notFound('Lead not found');
  return m;
}

/** Create a prospect by hand. Rejects a contact that is already a lead or a clinic. */
async function createLead(body, actor) {
  const email = body.email ? String(body.email).trim().toLowerCase() : null;
  if (email) {
    const [clinic, lead] = await Promise.all([
      Clinic.findOne({ deletedAt: null, $or: [{ email }, { 'superAdmin.email': email }] }).select('name'),
      ManualLead.findOne({ deletedAt: null, email }).select('clinicName'),
    ]);
    if (clinic) throw ApiError.conflict(`${email} already belongs to the clinic "${clinic.name}"`);
    if (lead) throw ApiError.conflict(`${email} is already in your leads as "${lead.clinicName}"`);
  }
  const note = body.note && String(body.note).trim();
  const by = actor?.name || actor?.email || 'platform';
  const m = await ManualLead.create({
    clinicName: body.clinicName,
    ownerName: body.ownerName,
    email: email || undefined,
    phone: body.phone,
    city: body.city,
    source: body.source,
    stage: body.stage || 'new',
    nextFollowUpAt: body.nextFollowUpAt || null,
    notes: note ? [{ text: note, by, at: new Date() }] : [],
    createdBy: by,
  });
  return toManualLead(m);
}

async function deleteLead(slug) {
  if (!isManualSlug(slug)) {
    throw ApiError.badRequest('Only leads you added by hand can be deleted. Self-signup leads are real clinics.');
  }
  const m = await findManual(slug);
  m.deletedAt = new Date();
  await m.save();
  return { slug };
}

async function updateLead(slug, body, actor) {
  if (isManualSlug(slug)) {
    const m = await findManual(slug);
    if (body.stage) {
      m.stage = body.stage;
      if (body.stage === 'contacted' && !body.lastContactedAt) m.lastContactedAt = new Date();
    }
    if (body.nextFollowUpAt !== undefined) m.nextFollowUpAt = body.nextFollowUpAt;
    if (body.lastContactedAt !== undefined) m.lastContactedAt = body.lastContactedAt;
    await m.save();
    return toManualLead(m);
  }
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
  if (isManualSlug(slug)) {
    const m = await findManual(slug);
    m.notes.push({ text, by: actor?.name || actor?.email || actor?.userId || 'platform', at: new Date() });
    m.lastContactedAt = new Date();
    await m.save();
    return toManualLead(m);
  }
  const clinic = await findLead(slug);
  clinic.lead = clinic.lead || {};
  clinic.lead.notes = clinic.lead.notes || [];
  clinic.lead.notes.push({ text, by: actor?.name || actor?.email || actor?.userId || 'platform', at: new Date() });
  clinic.lead.lastContactedAt = new Date();
  clinic.markModified('lead');
  await clinic.save();
  return toLead(clinic);
}

module.exports = { listLeads, getLeadSummary, createLead, deleteLead, updateLead, addNote, segmentOf, toLead, STAGES };
