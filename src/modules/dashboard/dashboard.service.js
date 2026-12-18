'use strict';

const { getTenantConnection } = require('../../db/tenantConnectionManager');
const { INVOICE_STATUS, APPOINTMENT_STATUS } = require('../../config/constants');
const { getNewPatientCounts } = require('../patientRegistration/patientRegistration.service');
const { clinicParts, clinicInstant, clinicMonthRange, CLINIC_TZ_OFFSET_MS } = require('../../utils/clinicTime');

const MONTH_LABELS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const REPORT_MONTHS = 6;
const TZ_STR = '+05:30';

/**
 * Get aggregate dashboard stats for a clinic.
 */
async function getClinicDashboard(tenantSlug) {
  const conn = await getTenantConnection(tenantSlug);
  const Patient = conn.model('Patient');
  const Appointment = conn.model('Appointment');
  const Invoice = conn.model('Invoice');

  // Appointment times are 'fake UTC' (clinic wall time stored with a Z), so
  // "today" for appointments is the clinic wall-clock day read as UTC.
  const p = clinicParts();
  const todayStart = new Date(Date.UTC(p.year, p.month, p.day));
  const todayEnd = new Date(Date.UTC(p.year, p.month, p.day, 23, 59, 59, 999));

  // Invoice timestamps are real instants: use the clinic-local month.
  const { start: monthStart, end: monthEnd } = clinicMonthRange();

  const [
    totalPatients,
    todayAppointments,
    pendingInvoices,
    revenueResult,
    newPatients,
  ] = await Promise.all([
    // Total active patients
    Patient.countDocuments({ deletedAt: null }),

    // Today's appointments (non-cancelled)
    Appointment.countDocuments({
      deletedAt: null,
      scheduledAt: { $gte: todayStart, $lte: todayEnd },
      status: { $ne: APPOINTMENT_STATUS.CANCELLED },
    }),

    // Pending / unpaid invoices
    Invoice.countDocuments({
      deletedAt: null,
      status: { $in: [INVOICE_STATUS.SENT, INVOICE_STATUS.OVERDUE, INVOICE_STATUS.DRAFT] },
    }),

    // Revenue this month (sum of paid invoices)
    Invoice.aggregate([
      {
        $match: {
          status: INVOICE_STATUS.PAID,
          paidAt: { $gte: monthStart, $lte: monthEnd },
          deletedAt: null,
        },
      },
      {
        $group: {
          _id: null,
          total: { $sum: '$totalAmount' },
        },
      },
    ]),

    // New-patient registrations (today / this week / this month)
    getNewPatientCounts(conn),
  ]);

  const revenueThisMonth = revenueResult.length > 0 ? revenueResult[0].total : 0;

  return {
    totalPatients,
    todayAppointments,
    pendingInvoices,
    revenueThisMonth,
    newPatients,
  };
}

/** Percentage rounded to 1 decimal, or null when there is no denominator. */
function pct(num, den) {
  return den > 0 ? Math.round((num / den) * 1000) / 10 : null;
}

/**
 * Real figures for the Reports page: last 6 clinic months of revenue,
 * appointments and new patients, plus invoice / appointment / review rates.
 * Nothing is invented: a figure with no data behind it is null.
 */
async function getReportsSummary(tenantSlug, now = new Date()) {
  const conn = await getTenantConnection(tenantSlug);
  const Patient = conn.model('Patient');
  const Appointment = conn.model('Appointment');
  const Invoice = conn.model('Invoice');
  const Review = conn.model('Review');

  const cur = clinicParts(now);
  const months = [];
  for (let i = REPORT_MONTHS - 1; i >= 0; i -= 1) {
    const d = new Date(Date.UTC(cur.year, cur.month - i, 1));
    const year = d.getUTCFullYear();
    const month = d.getUTCMonth();
    months.push({
      key: `${year}-${String(month + 1).padStart(2, '0')}`,
      month: MONTH_LABELS[month],
      year,
      revenue: 0,
      appointments: 0,
      patients: 0,
    });
  }
  const first = months[0];
  const last = months[months.length - 1];
  const firstIdx = MONTH_LABELS.indexOf(first.month);
  const lastIdx = MONTH_LABELS.indexOf(last.month);
  // Invoices / patients are real instants; appointments are fake-UTC wall time.
  const realFrom = clinicInstant(first.year, firstIdx, 1);
  const realTo = clinicInstant(last.year, lastIdx + 1, 1);
  const fakeFrom = new Date(Date.UTC(first.year, firstIdx, 1));
  const fakeTo = new Date(Date.UTC(last.year, lastIdx + 1, 1));
  const nowFake = new Date(now.getTime() + CLINIC_TZ_OFFSET_MS);

  const [revRows, apptRows, patientRows, paidInvoices, pendingInvoices, apptStatusRows, reviewRows, totalPatients, retentionRows] =
    await Promise.all([
      Invoice.aggregate([
        { $match: { deletedAt: null, status: INVOICE_STATUS.PAID, paidAt: { $gte: realFrom, $lt: realTo } } },
        { $group: { _id: { $dateToString: { format: '%Y-%m', date: '$paidAt', timezone: TZ_STR } }, total: { $sum: '$totalAmount' } } },
      ]),
      Appointment.aggregate([
        { $match: { deletedAt: null, status: { $ne: APPOINTMENT_STATUS.CANCELLED }, scheduledAt: { $gte: fakeFrom, $lt: fakeTo } } },
        { $group: { _id: { $dateToString: { format: '%Y-%m', date: '$scheduledAt' } }, count: { $sum: 1 } } },
      ]),
      Patient.aggregate([
        { $match: { deletedAt: null, createdAt: { $gte: realFrom, $lt: realTo } } },
        { $group: { _id: { $dateToString: { format: '%Y-%m', date: '$createdAt', timezone: TZ_STR } }, count: { $sum: 1 } } },
      ]),
      Invoice.countDocuments({ deletedAt: null, status: INVOICE_STATUS.PAID }),
      Invoice.countDocuments({
        deletedAt: null,
        status: { $in: [INVOICE_STATUS.SENT, INVOICE_STATUS.OVERDUE, INVOICE_STATUS.DRAFT] },
      }),
      // Rates: appointments in the window that have already happened (clinic wall time)
      Appointment.aggregate([
        { $match: { deletedAt: null, scheduledAt: { $gte: fakeFrom, $lte: nowFake } } },
        { $group: { _id: '$status', count: { $sum: 1 } } },
      ]),
      Review.aggregate([
        { $match: { deletedAt: null, status: 'approved' } },
        { $group: { _id: null, avg: { $avg: '$rating' }, count: { $sum: 1 } } },
      ]),
      Patient.countDocuments({ deletedAt: null }),
      // Retention: of patients with a completed visit in the window, share with 2+
      Appointment.aggregate([
        { $match: { deletedAt: null, status: APPOINTMENT_STATUS.COMPLETED, scheduledAt: { $gte: fakeFrom, $lte: nowFake } } },
        { $group: { _id: '$patient', visits: { $sum: 1 } } },
        { $group: { _id: null, patients: { $sum: 1 }, returning: { $sum: { $cond: [{ $gte: ['$visits', 2] }, 1, 0] } } } },
      ]),
    ]);

  const idx = Object.fromEntries(months.map((m) => [m.key, m]));
  revRows.forEach((r) => { if (idx[r._id]) idx[r._id].revenue = r.total; });
  apptRows.forEach((r) => { if (idx[r._id]) idx[r._id].appointments = r.count; });
  patientRows.forEach((r) => { if (idx[r._id]) idx[r._id].patients = r.count; });

  const statusCount = {};
  let heldTotal = 0;
  apptStatusRows.forEach((r) => { statusCount[r._id] = r.count; heldTotal += r.count; });

  const thisMonth = months[months.length - 1];
  const prevMonth = months[months.length - 2];
  const revenueTrend = prevMonth && prevMonth.revenue > 0
    ? Math.round(((thisMonth.revenue - prevMonth.revenue) / prevMonth.revenue) * 1000) / 10
    : null;

  const ret = retentionRows[0];
  const rev = reviewRows[0];

  return {
    monthlyData: months.map(({ key, ...m }) => m),
    totalPatients,
    paidInvoices,
    pendingInvoices,
    revenueThisMonth: thisMonth.revenue,
    revenueTrend,
    completionRate: pct(statusCount[APPOINTMENT_STATUS.COMPLETED] || 0, heldTotal),
    cancellationRate: pct(statusCount[APPOINTMENT_STATUS.CANCELLED] || 0, heldTotal),
    retentionRate: ret ? pct(ret.returning, ret.patients) : null,
    averageRating: rev ? Math.round(rev.avg * 10) / 10 : null,
    reviewCount: rev ? rev.count : 0,
    totalAppointments: months.reduce((a, m) => a + m.appointments, 0),
  };
}

module.exports = { getClinicDashboard, getReportsSummary };
