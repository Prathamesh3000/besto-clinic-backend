'use strict';

const mockFilters = [];
jest.mock('../../src/db/tenantConnectionManager', () => ({
  getTenantConnection: jest.fn(async () => ({
    model: (name) => {
      if (name === 'Appointment') {
        const rec = (f) => { mockFilters.push(f); };
        const chain = { sort: () => chain, limit: () => chain, populate: () => chain, lean: async () => null };
        return {
          countDocuments: async (f) => { rec(f); return 0; },
          distinct: async (_k, f) => { rec(f); return []; },
          findOne: (f) => { rec(f); return chain; },
          find: (f) => { rec(f); return { ...chain, lean: async () => [] }; },
        };
      }
      if (name === 'Invoice') return { aggregate: async (p) => { mockFilters.push(p[0].$match); return []; } };
      if (name === 'EmergencySession') return { countDocuments: async () => 0 };
      if (name === 'ConsultationRoom') {
        const c = { select: () => c, populate: () => c, lean: async () => null };
        return { findOne: () => c };
      }
      return {};
    },
  })),
}));
jest.mock('../../src/services/storage.service', () => ({ uploadFile: jest.fn() }));
jest.mock('../../src/utils/notifyAndEmit', () => ({ notifyAndEmit: jest.fn() }));

const { getDoctorDashboardStats } = require('../../src/modules/doctorDashboard/doctorDashboard.service');

describe('getDoctorDashboardStats windows', () => {
  afterEach(() => { jest.useRealTimers(); mockFilters.length = 0; });

  it('builds fake-UTC clinic-day windows from the IST date', async () => {
    // 20:00 UTC on 15 Dec = 01:30 IST on 16 Dec -> clinic day is the 16th.
    jest.useFakeTimers().setSystemTime(new Date('2026-12-15T20:00:00.000Z'));
    await getDoctorDashboardStats('64b000000000000000000001', 'x');
    const today = mockFilters[0].scheduledAt;
    expect(today.$gte.toISOString()).toBe('2026-12-16T00:00:00.000Z');
    expect(today.$lte.toISOString()).toBe('2026-12-16T23:59:59.999Z');
    const week = mockFilters[2].scheduledAt;
    expect(week.$gte.toISOString()).toBe('2026-12-16T00:00:00.000Z');
    expect(week.$lte.toISOString()).toBe('2026-12-23T23:59:59.999Z');
    const month = mockFilters[3].scheduledAt;
    expect(month.$gte.toISOString()).toBe('2026-12-01T00:00:00.000Z');
    expect(month.$lte.toISOString()).toBe('2026-12-31T23:59:59.999Z');
    // next appointment compares against clinic-now expressed in fake UTC
    const next = mockFilters.find((f) => f.scheduledAt && f.scheduledAt.$gt);
    expect(next.scheduledAt.$gt.toISOString()).toBe('2026-12-16T01:30:00.000Z');
  });
});
