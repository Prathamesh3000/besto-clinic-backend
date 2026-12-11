'use strict';

const { segmentOf, toLead } = require('../../src/modules/productOwner/lead.service');

const DAY = 24 * 60 * 60 * 1000;
const now = new Date('2026-06-15T10:00:00Z');
const clinic = (sub, extra = {}) => ({
  slug: 'c', name: 'C', email: 'c@x.com', registrationSource: 'self_service_trial',
  subscription: sub, createdAt: now, ...extra,
});

describe('lead segments', () => {
  test('free plan', () => expect(segmentOf(clinic({ plan: 'free', status: 'active' }), now)).toBe('free'));
  test('running trial', () => {
    expect(segmentOf(clinic({ plan: 'professional', status: 'trial', trialEndsAt: new Date(+now + 5 * DAY) }), now)).toBe('trial_active');
  });
  test('lapsed trial (read-only window and locked)', () => {
    expect(segmentOf(clinic({ plan: 'professional', status: 'trial', trialEndsAt: new Date(+now - DAY) }), now)).toBe('trial_ended');
    expect(segmentOf(clinic({ plan: 'professional', status: 'cancelled' }), now)).toBe('trial_ended');
  });
  test('paying customer', () => expect(segmentOf(clinic({ plan: 'professional', status: 'active' }), now)).toBe('paid'));
});

describe('toLead', () => {
  test('days left / since end and auto-converted stage', () => {
    const live = toLead(clinic({ plan: 'p', status: 'trial', trialEndsAt: new Date(+now + 3 * DAY - 1000) }), now);
    expect(live.daysLeft).toBe(3);
    const ended = toLead(clinic({ plan: 'p', status: 'trial', trialEndsAt: new Date(+now - 2 * DAY - 1000) }), now);
    expect(ended.daysSinceTrialEnd).toBe(2);
    const paid = toLead(clinic({ plan: 'p', status: 'active' }, { lead: { stage: 'new' } }), now);
    expect(paid.stage).toBe('converted');
  });
  test('prefers owner contact details', () => {
    const l = toLead(clinic({ plan: 'free', status: 'active' }, { superAdmin: { name: 'Dr A', email: 'a@x.com', phone: '999' }, phone: '111' }), now);
    expect([l.ownerName, l.email, l.phone]).toEqual(['Dr A', 'a@x.com', '999']);
  });
});
