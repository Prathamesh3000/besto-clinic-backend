'use strict';

const logger = require('../../utils/logger');
const { getTenantConnection } = require('../../db/tenantConnectionManager');

/**
 * Email the doctor about an appointment that was confirmed, rescheduled or cancelled, at the
 * address on their own profile (the email entered when the doctor was created). It is sent
 * from the clinic's own approved email account (Email Settings); a clinic without one sends
 * nothing.
 *
 * The send is queued (BullMQ `email` queue, 3 attempts with backoff) so a slow or failing mail
 * server never delays or breaks the booking. This function never throws: a missing address,
 * a missing appointment or a queue problem is logged and reported in the return value.
 *
 * Used by both booking paths: staff booking (appointment.service) and patient-portal booking.
 *
 * @param {object} opts
 * @param {string} opts.tenantSlug
 * @param {*}      opts.appointmentId
 * @param {string} [opts.patientName]  looked up from the appointment when omitted
 * @param {'confirmed'|'rescheduled'|'cancelled'} [opts.event='confirmed']
 * @param {*}      [opts.previousScheduledAt]  the old time, for "rescheduled"
 * @param {*}      [opts.doctorId]  email this doctor instead of the appointment's current one (e.g. the previous doctor)
 * @returns {Promise<{ queued: boolean, reason?: string }>}
 */
async function queueDoctorAppointmentEmail({
  tenantSlug, appointmentId, patientName, event = 'confirmed', previousScheduledAt, doctorId,
}) {
  try {
    // No approved clinic sender -> nothing to send (no platform-address fallback).
    const hasSender = await require('../../models/platform/ClinicEmailConfig')
      .exists({ clinicSlug: tenantSlug, status: 'approved' });
    if (!hasSender) {
      logger.info('Clinic %s has no approved sender email — doctor %s email skipped', tenantSlug, event);
      return { queued: false, reason: 'no_approved_sender' };
    }

    const conn = await getTenantConnection(tenantSlug);

    const appointment = await conn.model('Appointment').findById(appointmentId)
      .select('doctor patient branch scheduledAt duration type reason')
      .lean();
    if (!appointment) return { queued: false, reason: 'appointment_not_found' };

    const doctor = await conn.model('User').findById(doctorId || appointment.doctor).select('name email').lean();
    const email = doctor && typeof doctor.email === 'string' ? doctor.email.trim() : '';
    if (!email) {
      logger.warn('Doctor %s has no email on file — appointment %s email not sent', appointment.doctor, appointmentId);
      return { queued: false, reason: 'doctor_has_no_email' };
    }

    if (!patientName && appointment.patient) {
      const p = await conn.model('Patient').findById(appointment.patient).select('name').lean();
      patientName = p && p.name;
    }

    const [branch, clinic] = await Promise.all([
      appointment.branch ? conn.model('Branch').findById(appointment.branch).select('name').lean() : null,
      require('../../models/platform/Clinic').findOne({ slug: tenantSlug }).select('name').lean(),
    ]);

    // Lazy require: the queue getter opens a Redis connection.
    const { emailQueue } = require('../../jobs/queues');
    await emailQueue.add('send-email', {
      type: 'doctor-appointment',
      payload: {
        tenantSlug,
        event,
        previousScheduledAt,
        email,
        name: doctor.name,
        clinicName: clinic && clinic.name,
        patientName,
        appointmentType: appointment.type,
        scheduledAt: appointment.scheduledAt,
        duration: appointment.duration,
        branchName: branch && branch.name,
        reason: appointment.reason,
      },
    });
    return { queued: true };
  } catch (err) {
    logger.error('Failed to queue doctor appointment email (%s) for appointment %s: %s', event, appointmentId, err.message);
    return { queued: false, reason: 'error' };
  }
}

/**
 * Email the patient that their appointment request was confirmed or declined. Goes to the email
 * on the patient record (falling back to their login's email), sent from the clinic's approved
 * sender. Queued and never throws.
 *
 * @param {object} opts
 * @param {string} opts.tenantSlug
 * @param {*}      opts.appointmentId
 * @param {'confirmed'|'cancelled'} opts.event
 * @param {string} [opts.cancelReason]
 */
async function queuePatientAppointmentEmail({ tenantSlug, appointmentId, event = 'confirmed', cancelReason }) {
  try {
    const hasSender = await require('../../models/platform/ClinicEmailConfig')
      .exists({ clinicSlug: tenantSlug, status: 'approved' });
    if (!hasSender) {
      logger.info('Clinic %s has no approved sender email - patient %s email skipped', tenantSlug, event);
      return { queued: false, reason: 'no_approved_sender' };
    }
    const conn = await getTenantConnection(tenantSlug);
    const appointment = await conn.model('Appointment').findById(appointmentId)
      .select('doctor patient branch scheduledAt duration type').lean();
    if (!appointment) return { queued: false, reason: 'appointment_not_found' };

    const patient = await conn.model('Patient').findById(appointment.patient).select('name email user').lean();
    let email = patient && typeof patient.email === 'string' ? patient.email.trim() : '';
    if (!email && patient && patient.user) {
      const u = await conn.model('User').findById(patient.user).select('email').lean();
      email = u && typeof u.email === 'string' ? u.email.trim() : '';
    }
    if (!email) return { queued: false, reason: 'patient_has_no_email' };

    const [doctor, branch, clinic] = await Promise.all([
      conn.model('User').findById(appointment.doctor).select('name').lean(),
      appointment.branch ? conn.model('Branch').findById(appointment.branch).select('name').lean() : null,
      require('../../models/platform/Clinic').findOne({ slug: tenantSlug }).select('name').lean(),
    ]);

    const { emailQueue } = require('../../jobs/queues');
    await emailQueue.add('send-email', {
      type: 'patient-appointment',
      payload: {
        tenantSlug,
        event,
        email,
        patientName: patient.name,
        clinicName: clinic && clinic.name,
        doctorName: doctor && doctor.name,
        appointmentType: appointment.type,
        scheduledAt: appointment.scheduledAt,
        duration: appointment.duration,
        branchName: branch && branch.name,
        cancelReason,
      },
    });
    return { queued: true };
  } catch (err) {
    logger.error('Failed to queue patient appointment email (%s) for appointment %s: %s', event, appointmentId, err.message);
    return { queued: false, reason: 'error' };
  }
}

module.exports = { queueDoctorAppointmentEmail, queuePatientAppointmentEmail };
