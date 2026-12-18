'use strict';

/**
 * Reports summary (dashboard service) and revenue-analytics date ranges
 * (billing service), against the in-memory mongod.
 *
 * Documents are inserted through the raw collection so the tests do not depend on
 * unrelated required fields / hooks of the tenant models.
 */

const mongoose = require('mongoose');
const { seedTestTenant } = require('../helpers/tenant');
const { getTenantConnection } = require('../../src/db/tenantConnectionManager');
const { getReportsSummary } = require('../../src/modules/dashboard/dashboard.service');
const { getRevenueAnalytics, getDoctorRevenueShare } = require('../../src/modules/billing/billing.service');
const { clinicParts } = require('../../src/utils/clinicTime');

const oid = () => new mongoose.Types.ObjectId();
const D = (s) => new Date(s);

describe('reports + revenue analytics (real database)', () => {
  let slug;
  let conn;

  // Tenant collections carry unique indexes (invoiceNumber, patientId), so give each raw doc a unique key.
  let seq = 0;
  const insert = (model, docs) => conn.model(model).collection.insertMany(docs.map((d) => {
    seq += 1;
    if (model === 'Invoice') return { invoiceNumber: `INV-T-${seq}`, ...d };
    if (model === 'Patient') return { patientId: `P-T-${seq}`, ...d };
    if (model === 'Review') return { patient: oid(), appointment: oid(), ...d };
    return d;
  }));

  beforeEach(async () => {
    slug = await seedTestTenant();
    conn = await getTenantConnection(slug);
  });

  describe('getReportsSummary', () => {
    // 2026-06-15 15:30 IST
    const NOW = D('2026-06-15T10:00:00Z');

    it('returns zeros / nulls (no invented numbers) for an empty clinic', async () => {
      const r = await getReportsSummary(slug, NOW);
      expect(r.monthlyData.map((m) => m.month)).toEqual(['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun']);
      expect(r.monthlyData.every((m) => m.revenue === 0 && m.appointments === 0 && m.patients === 0)).toBe(true);
      expect(r.paidInvoices).toBe(0);
      expect(r.completionRate).toBeNull();
      expect(r.cancellationRate).toBeNull();
      expect(r.retentionRate).toBeNull();
      expect(r.averageRating).toBeNull();
      expect(r.revenueTrend).toBeNull();
    });

    it('aggregates revenue, appointments, new patients, invoices and rates from real data', async () => {
      const pA = oid();
      const pB = oid();

      await insert('Invoice', [
        // clinic-local June 1 00:30 (real instant is still May 31 UTC)
        { status: 'paid', totalAmount: 500, paidAmount: 500, paidAt: D('2026-05-31T19:00:00Z'), deletedAt: null },
        { status: 'paid', totalAmount: 1000, paidAmount: 1000, paidAt: D('2026-06-10T08:00:00Z'), deletedAt: null },
        { status: 'paid', totalAmount: 300, paidAmount: 300, paidAt: D('2026-05-15T08:00:00Z'), deletedAt: null },
        { status: 'paid', totalAmount: 999, paidAmount: 999, paidAt: D('2026-06-11T08:00:00Z'), deletedAt: new Date() },
        { status: 'sent', totalAmount: 200, paidAmount: 0, deletedAt: null },
        { status: 'draft', totalAmount: 100, paidAmount: 0, deletedAt: null },
      ]);

      // Appointment times are fake UTC (clinic wall time with a Z suffix)
      await insert('Appointment', [
        { patient: pA, status: 'completed', scheduledAt: D('2026-06-01T00:30:00Z'), deletedAt: null },
        { patient: pA, status: 'completed', scheduledAt: D('2026-06-02T09:00:00Z'), deletedAt: null },
        { patient: pB, status: 'completed', scheduledAt: D('2026-05-31T23:30:00Z'), deletedAt: null },
        { patient: pB, status: 'cancelled', scheduledAt: D('2026-06-03T09:00:00Z'), deletedAt: null },
        { patient: pB, status: 'requested', scheduledAt: D('2026-06-20T09:00:00Z'), deletedAt: null },
      ]);

      await insert('Patient', [
        { name: 'a', createdAt: D('2026-05-31T19:00:00Z'), deletedAt: null }, // June 1 IST
        { name: 'b', createdAt: D('2026-06-05T08:00:00Z'), deletedAt: null },
        { name: 'c', createdAt: D('2026-05-10T08:00:00Z'), deletedAt: null },
        { name: 'd', createdAt: D('2026-06-06T08:00:00Z'), deletedAt: new Date() },
      ]);

      await insert('Review', [
        { rating: 5, status: 'approved', deletedAt: null },
        { rating: 4, status: 'approved', deletedAt: null },
        { rating: 1, status: 'pending', deletedAt: null },
      ]);

      const r = await getReportsSummary(slug, NOW);
      const byMonth = Object.fromEntries(r.monthlyData.map((m) => [m.month, m]));

      expect(byMonth.Jun.revenue).toBe(1500);
      expect(byMonth.May.revenue).toBe(300);
      expect(byMonth.Jun.appointments).toBe(3); // cancelled excluded; 00:30 wall time stays June
      expect(byMonth.May.appointments).toBe(1);
      expect(byMonth.Jun.patients).toBe(2);
      expect(byMonth.May.patients).toBe(1);

      expect(r.revenueThisMonth).toBe(1500);
      expect(r.revenueTrend).toBe(400);
      expect(r.paidInvoices).toBe(3);
      expect(r.pendingInvoices).toBe(2);
      expect(r.totalPatients).toBe(3);
      expect(r.completionRate).toBe(75);
      expect(r.cancellationRate).toBe(25);
      expect(r.retentionRate).toBe(50);
      expect(r.averageRating).toBe(4.5);
      expect(r.reviewCount).toBe(2);
    });
  });

  describe('revenue analytics date range', () => {
    const today = () => {
      const p = clinicParts();
      return `${p.year}-${String(p.month + 1).padStart(2, '0')}-${String(p.day).padStart(2, '0')}`;
    };

    beforeEach(async () => {
      const now = new Date();
      const doctor = oid();
      await insert('Invoice', [
        { status: 'paid', totalAmount: 1000, paidAmount: 1000, createdAt: now, doctor, deletedAt: null },
        { status: 'partially_paid', totalAmount: 500, paidAmount: 200, createdAt: now, doctor, deletedAt: null },
        { status: 'draft', totalAmount: 300, paidAmount: 0, createdAt: now, deletedAt: null },
        { status: 'paid', totalAmount: 800, paidAmount: 800, createdAt: new Date(Date.now() - 40 * 86400000), doctor, deletedAt: null },
      ]);
      await insert('Payment', [
        { status: 'completed', amount: 700, createdAt: now, deletedAt: null },
      ]);
    });

    it('from = to = today includes an invoice created now (inclusive end of day)', async () => {
      const r = await getRevenueAnalytics({ from: today(), to: today() }, slug);
      const count = r.byBranch.reduce((a, b) => a + b.invoiceCount, 0);
      expect(count).toBe(2); // paid + partially paid; draft and the 40-day-old one excluded
      expect(r.byBranch[0].totalCollected).toBe(1200);
      expect(r.monthlyTrend.reduce((a, m) => a + m.invoiceCount, 0)).toBe(2);
      // partial payments are part of totalCollected for the range
      expect(r.totals.totalCollected).toBe(1200);
      expect(r.today).toBe(700);
    });

    it('a wide range includes the older invoice, a past-only range excludes today', async () => {
      const wide = await getRevenueAnalytics({ from: '2000-01-01', to: today() }, slug);
      expect(wide.byBranch.reduce((a, b) => a + b.invoiceCount, 0)).toBe(3);

      const yesterday = new Date(Date.now() - 86400000);
      const p = clinicParts(yesterday);
      const y = `${p.year}-${String(p.month + 1).padStart(2, '0')}-${String(p.day).padStart(2, '0')}`;
      const past = await getRevenueAnalytics({ from: '2000-01-01', to: y }, slug);
      expect(past.byBranch.reduce((a, b) => a + b.invoiceCount, 0)).toBe(1);
    });

    it('accepts Joi-coerced Date objects at UTC midnight the same way', async () => {
      const d = new Date(`${today()}T00:00:00.000Z`);
      const r = await getRevenueAnalytics({ from: d, to: d }, slug);
      expect(r.byBranch.reduce((a, b) => a + b.invoiceCount, 0)).toBe(2);
    });

    it('doctor revenue share uses the same inclusive range', async () => {
      const r = await getDoctorRevenueShare({ from: today(), to: today() }, slug);
      const rows = Array.isArray(r) ? r : r.doctors || r;
      expect(rows.reduce((a, d) => a + d.invoiceCount, 0)).toBe(2);
    });
  });
});
