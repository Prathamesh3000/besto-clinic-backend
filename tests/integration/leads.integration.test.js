'use strict';

/**
 * Platform-owner leads: free + trial signups, filters, stage/notes.
 *   TELEMEDICINE_SECRET=x npx jest --selectProjects integration --testPathPattern leads
 */

jest.mock('dotenv', () => ({ config: () => ({}) }));

const DAY = 24 * 60 * 60 * 1000;
let Clinic;
let svc;

const mk = (slug, over = {}) => Clinic.collection.insertOne({
  slug, name: slug, status: 'active', isActive: true, deletedAt: null, email: `${slug}@x.test`,
  registrationSource: 'self_service_trial',
  subscription: { plan: 'professional', status: 'trial', trialEndsAt: new Date(Date.now() + 5 * DAY) },
  createdAt: new Date(), updatedAt: new Date(), ...over,
});

beforeAll(() => {
  Clinic = require('../../src/models/platform/Clinic');
  svc = require('../../src/modules/productOwner/lead.service');
});

// The global setup wipes collections after every test, so seed per test.
beforeEach(async () => {
  await Clinic.collection.deleteMany({});
  await mk('on-trial');
  await mk('ended', { subscription: { plan: 'professional', status: 'trial', trialEndsAt: new Date(Date.now() - 2 * DAY) } });
  await mk('free-one', { registrationSource: 'self_service', subscription: { plan: 'free', status: 'active' } });
  await mk('paying', { subscription: { plan: 'professional', status: 'active' } });
  await mk('by-admin', { registrationSource: 'platform_admin', subscription: { plan: 'free', status: 'active' } });
});

const slugs = async (q) => (await svc.listLeads(q)).items.map((l) => l.slug).sort();

describe('leads', () => {
  it('excludes platform-admin created clinics', async () => {
    expect(await slugs({})).toEqual(['ended', 'free-one', 'on-trial', 'paying']);
  });

  it('filters by segment', async () => {
    expect(await slugs({ segment: 'trial_active' })).toEqual(['on-trial']);
    expect(await slugs({ segment: 'trial_ended' })).toEqual(['ended']);
    expect(await slugs({ segment: 'free' })).toEqual(['free-one']);
    expect(await slugs({ segment: 'paid' })).toEqual(['paying']);
  });

  it('summary counts match', async () => {
    const s = await svc.getLeadSummary();
    expect([s.total, s.trialActive, s.trialEnded, s.free, s.paid]).toEqual([4, 1, 1, 1, 1]);
    expect(s.conversionRate).toBe(25);
  });

  it('updates stage, follow-up and notes; due filter works', async () => {
    const a = await svc.updateLead('ended', { stage: 'contacted', nextFollowUpAt: new Date(Date.now() - DAY) });
    expect(a.stage).toBe('contacted');
    expect(await slugs({ followUp: 'due' })).toEqual(['ended']);
    const b = await svc.addNote('ended', 'Called, wants WhatsApp reminders', { name: 'Owner' });
    expect(b.notes[0].text).toMatch(/WhatsApp/);
    expect(await slugs({ stage: 'contacted' })).toEqual(['ended']);
    // 'paying' is auto-converted, so it is not in the "new" list but is in "converted"
    expect(await slugs({ stage: 'new' })).toEqual(['free-one', 'on-trial']);
    expect(await slugs({ stage: 'converted' })).toEqual(['paying']);
  });

  it('rejects unknown slug', async () => {
    await expect(svc.updateLead('by-admin', { stage: 'lost' })).rejects.toThrow(/not found/i);
  });

  describe('manual leads', () => {
    const add = (over = {}) => svc.createLead({ clinicName: 'Smile Dental', email: 'dr@smile.test', phone: '9999999999', ...over }, { name: 'Owner' });

    it('creates a lead that shows in the list, summary and its own tab', async () => {
      const l = await add({ note: 'Met at expo', nextFollowUpAt: new Date(Date.now() - DAY) });
      expect(l.slug).toMatch(/^m_/);
      expect(l.segment).toBe('manual');
      expect(l.notes[0].text).toBe('Met at expo');
      expect(await slugs({ segment: 'manual' })).toEqual([l.slug]);
      expect((await slugs({})).includes(l.slug)).toBe(true);
      expect(await slugs({ segment: 'free' })).toEqual(['free-one']); // not mixed into other tabs
      const s = await svc.getLeadSummary();
      expect(s.total).toBe(5);
      expect(s.manual).toBe(1);
      expect(s.followUpsDue).toBe(1);
      expect(s.conversionRate).toBe(25); // manual leads do not skew the signup conversion rate
    });

    it('updates stage and notes, and can be deleted', async () => {
      const l = await add();
      expect((await svc.updateLead(l.slug, { stage: 'contacted' })).stage).toBe('contacted');
      expect((await svc.addNote(l.slug, 'Called back', { name: 'Owner' })).notes[0].text).toBe('Called back');
      expect(await slugs({ stage: 'contacted' })).toEqual([l.slug]);
      await svc.deleteLead(l.slug);
      expect(await slugs({ segment: 'manual' })).toEqual([]);
      await expect(svc.updateLead(l.slug, { stage: 'lost' })).rejects.toThrow(/not found/i);
    });

    it('rejects an email that is already a clinic or a lead, and deleting a real clinic', async () => {
      await add();
      await expect(add()).rejects.toThrow(/already in your leads/i);
      await expect(add({ email: 'on-trial@x.test' })).rejects.toThrow(/already belongs/i);
      await expect(svc.deleteLead('on-trial')).rejects.toThrow(/Only leads you added/i);
    });
  });
});
