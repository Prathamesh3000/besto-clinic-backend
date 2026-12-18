'use strict';

/**
 * Helpers for user-facing message text (notifications, SMS, push, email).
 *
 * Appointment times use the 'fake UTC' convention (clinic wall time stored with
 * a Z), so they are formatted with timeZone 'UTC' and never converted.
 */

/** 'Dr. X' without doubling the prefix when the stored name already has it. */
function doctorLabel(name, fallback = 'Doctor') {
  const n = typeof name === 'string' ? name.trim() : '';
  if (!n) return fallback;
  return /^dr(\.|\s|$)/i.test(n) ? n : `Dr. ${n}`;
}

function _valid(d) {
  const date = d instanceof Date ? d : new Date(d);
  return Number.isNaN(date.getTime()) ? null : date;
}

/** '15 Dec 2026' for a fake-UTC appointment time. */
function formatClinicDate(fakeUtcDate) {
  const d = _valid(fakeUtcDate);
  if (!d) return '';
  return d.toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' });
}

/** '10:30 AM' for a fake-UTC appointment time. */
function formatClinicTime(fakeUtcDate) {
  const d = _valid(fakeUtcDate);
  if (!d) return '';
  return d.toLocaleTimeString('en-IN', { hour: 'numeric', minute: '2-digit', hour12: true, timeZone: 'UTC' }).toUpperCase();
}

/** '15 Dec 2026, 10:30 AM' for a fake-UTC appointment time. */
function formatClinicDateTime(fakeUtcDate) {
  const d = _valid(fakeUtcDate);
  if (!d) return '';
  return `${formatClinicDate(d)}, ${formatClinicTime(d)}`;
}

/** '15 Dec 2026' for a REAL timestamp (createdAt etc.) on the clinic clock. */
function formatRealDate(realDate) {
  const d = _valid(realDate);
  if (!d) return '';
  return d.toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'Asia/Kolkata' });
}

module.exports = { doctorLabel, formatClinicDate, formatClinicTime, formatClinicDateTime, formatRealDate };
