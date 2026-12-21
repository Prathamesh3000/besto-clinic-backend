'use strict';

const ApiError = require('./ApiError');
const { doctorLabel, formatClinicDate, formatClinicTime } = require('./messageFormat');

/** Statuses that still count as "has an appointment": anything not finished or cancelled. */
const ACTIVE_STATUSES = ['requested', 'confirmed', 'checked_in', 'in_progress'];

/**
 * One patient may not hold two appointments with the same doctor on the same day (the clinic
 * is the tenant, so it is implied). To book another, the earlier one has to be cancelled or
 * deleted first.
 *
 * BestoClinic stores clinic wall-clock time in the UTC fields of a Date, so "the same day" is
 * the same UTC calendar date.
 *
 * @param {import('mongoose').Connection} conn  tenant connection
 * @param {{ patient: *, doctor: *, scheduledAt: Date|string, excludeId?: * }} opts
 */
async function assertNoSameDayAppointment(conn, { patient, doctor, scheduledAt, excludeId }) {
  const when = new Date(scheduledAt);
  const dayStart = new Date(Date.UTC(when.getUTCFullYear(), when.getUTCMonth(), when.getUTCDate()));
  const dayEnd = new Date(dayStart.getTime() + 24 * 60 * 60 * 1000);

  const filter = {
    patient,
    doctor,
    status: { $in: ACTIVE_STATUSES },
    scheduledAt: { $gte: dayStart, $lt: dayEnd },
    deletedAt: null,
  };
  if (excludeId) filter._id = { $ne: excludeId };

  const existing = await conn.model('Appointment').findOne(filter).select('scheduledAt status').lean();
  if (!existing) return;

  const doctorDoc = await conn.model('User').findById(doctor).select('name').lean();
  const what = existing.status === 'requested' ? 'a pending request' : 'an appointment';
  throw ApiError.conflict(
    `You already have ${what} with ${doctorLabel(doctorDoc?.name, 'this doctor')} on `
    + `${formatClinicDate(existing.scheduledAt)} at ${formatClinicTime(existing.scheduledAt)}. `
    + 'To book another time that day, please cancel the earlier one first.',
  );
}

module.exports = { assertNoSameDayAppointment };
