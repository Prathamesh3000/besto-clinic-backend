'use strict';

const mockModels = {};
jest.mock('../../src/db/tenantConnectionManager', () => ({
  getTenantConnection: jest.fn(async () => ({ model: (n) => mockModels[n] })),
}));

const { getAnalyticsSummary } = require('../../src/modules/analytics/analytics.service');

function setup({ patientCounts, apptThis, apptLast }) {
  const empty = { aggregate: jest.fn(async () => []), countDocuments: jest.fn(async () => 0) };
  ['Payment', 'VideoSession', 'InsuranceClaim', 'Invoice'].forEach((n) => { mockModels[n] = { ...empty }; });
  // countDocuments call order: total, this month, last month
  const counts = [...patientCounts];
  mockModels.Patient = { countDocuments: jest.fn(async () => counts.shift()) };
  mockModels.Appointment = {
    countDocuments: jest.fn(async () => 0),
    aggregate: jest.fn(async (pipe) => {
      const hasCompleted = pipe[1] && pipe[1].$group && pipe[1].$group.completed;
      if (hasCompleted) return apptThis;
      if (pipe[1] && pipe[1].$group && pipe[1].$group.noShow) return apptLast;
      return [];
    }),
  };
}

describe('getAnalyticsSummary trends', () => {
  test('patients.growth and noShowTrend', async () => {
    setup({
      patientCounts: [50, 15, 10],
      apptThis: [{ total: 10, completed: 5, noShow: 2 }],
      apptLast: [{ total: 10, noShow: 1 }],
    });
    const r = await getAnalyticsSummary('t1');
    expect(r.patients.newLastMonth).toBe(10);
    expect(r.patients.growth).toBe(50);
    expect(r.noShowRate).toBe(20);
    expect(r.noShowTrend).toBe(10);
  });

  test('zero previous data yields 0', async () => {
    setup({ patientCounts: [5, 5, 0], apptThis: [{ total: 4, completed: 1, noShow: 1 }], apptLast: [] });
    const r = await getAnalyticsSummary('t2');
    expect(r.patients.growth).toBe(0);
    expect(r.noShowTrend).toBe(0);
  });
});
