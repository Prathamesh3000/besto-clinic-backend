'use strict';

/**
 * Email service — wraps nodemailer transporter.
 * All outbound emails go through these functions.
 */

const nodemailer = require('nodemailer');
const logger = require('../utils/logger');
const { TRIAL_DAYS } = require('../config/constants');

let _transporter = null;

function _getTransporter() {
  if (_transporter) return _transporter;

  const env = require('../config/env');
  _transporter = nodemailer.createTransport({
    host: env.SMTP_HOST,
    port: Number(env.SMTP_PORT),
    secure: Number(env.SMTP_PORT) === 465,
    auth: { user: env.SMTP_USER, pass: env.SMTP_PASS },
  });

  return _transporter;
}

/**
 * Allowed email domains — only these receive real emails.
 * All other addresses are silently blocked and logged.
 * Add your own domain(s) here when you have real users.
 */
const ALLOWED_DOMAINS = [
  'bestoclinic.com',
  'jathardental.in',
];

function _isAllowedRecipient(email) {
  if (!email) return false;
  const domain = email.split('@')[1]?.toLowerCase();
  return ALLOWED_DOMAINS.includes(domain);
}

/**
 * @param {object} opts
 * @param {string} opts.to
 * @param {string} opts.subject
 * @param {string} opts.html
 * @param {string} opts.text
 * @param {boolean} [opts.skipDomainCheck] - bypass ALLOWED_DOMAINS for
 *   transactional emails to external recipients (e.g. job applicants)
 */
async function _send({ to, subject, html, text, skipDomainCheck = false }) {
  if (!skipDomainCheck && !_isAllowedRecipient(to)) {
    logger.warn('EMAIL BLOCKED (not in allowed domains): %s → %s', subject, to);
    return { messageId: 'blocked', blocked: true };
  }

  const env = require('../config/env');
  const info = await _getTransporter().sendMail({
    from: env.SMTP_FROM,
    to,
    subject,
    html,
    text,
  });
  logger.info('Email sent: %s → %s (messageId: %s)', subject, to, info.messageId);
  return info;
}

async function sendVerificationEmail({ email, name, verificationUrl }) {
  return _send({
    to: email,
    subject: 'Verify your BestoClinic account',
    html: `<p>Hi ${name},</p><p>Click <a href="${verificationUrl}">here</a> to verify your email.</p>`,
    text: `Hi ${name}, verify your email: ${verificationUrl}`,
  });
}

async function sendPasswordResetEmail({ email, name, resetUrl }) {
  // Platform (not clinic-sender) transactional email: must reach any recipient domain,
  // so the ALLOWED_DOMAINS gate is bypassed.
  const safeName = String(name || 'there').replace(/[<>&"']/g, '');
  return _send({
    to: email,
    subject: 'Reset your BestoClinic password',
    html: `<p>Hi ${safeName},</p><p>We received a request to reset your BestoClinic password. Click <a href="${resetUrl}">here</a> to choose a new one. This link expires in 1 hour and can be used once.</p><p>If you did not request this, you can safely ignore this email - your password will not change.</p>`,
    text: `Hi ${safeName}, reset your BestoClinic password (link expires in 1 hour, single use): ${resetUrl}\nIf you did not request this, ignore this email.`,
    skipDomainCheck: true,
  });
}

async function sendStaffInviteEmail({ email, name, clinicName, inviteUrl }) {
  return _send({
    to: email,
    subject: `You've been invited to ${clinicName} on BestoClinic`,
    html: `<p>Hi ${name},</p><p>You've been invited to join ${clinicName}. Click <a href="${inviteUrl}">here</a> to accept.</p>`,
    text: `Hi ${name}, join ${clinicName}: ${inviteUrl}`,
  });
}

async function sendInvoiceOverdueNotice({ email, name, invoiceNumber, totalAmount, dueDate }) {
  const due = new Date(dueDate).toLocaleDateString('en-IN', { dateStyle: 'long' });
  return _send({
    to: email,
    subject: `Invoice ${invoiceNumber} is overdue — BestoClinic`,
    html: `<p>Hi ${name},</p><p>Invoice <strong>${invoiceNumber}</strong> for ₹${totalAmount} was due on ${due}. Please settle at your earliest convenience.</p>`,
    text: `Hi ${name}, invoice ${invoiceNumber} (₹${totalAmount}) overdue since ${due}.`,
  });
}

async function sendDentalScanReport({ email, name, pdfBuffer, reportId }) {
  if (!_isAllowedRecipient(email)) {
    logger.warn('EMAIL BLOCKED (not in allowed domains): dental-scan-report → %s', email);
    return { messageId: 'blocked', blocked: true };
  }

  const env = require('../config/env');
  const buffer = typeof pdfBuffer === 'string' ? Buffer.from(pdfBuffer, 'base64') : pdfBuffer;

  const info = await _getTransporter().sendMail({
    from: env.SMTP_FROM,
    to: email,
    subject: `Your BestoClinic Dental Scan Report (${reportId})`,
    html: `<div style="font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', sans-serif; max-width: 600px; margin: 0 auto;">
      <div style="background: #14b8a6; padding: 24px; text-align: center; border-radius: 12px 12px 0 0;">
        <h1 style="color: white; margin: 0; font-size: 22px;">BestoClinic</h1>
        <p style="color: rgba(255,255,255,0.8); margin: 4px 0 0; font-size: 13px;">AI Dental Scan Report</p>
      </div>
      <div style="padding: 28px 24px; background: #fefcf9; border: 1px solid #ede5db; border-top: none;">
        <p style="font-size: 15px; color: #0f172a;">Hi ${name},</p>
        <p style="font-size: 14px; color: #475569; line-height: 1.6;">Thank you for using BestoClinic's AI Dental Scanner! Your scan report is attached as a PDF.</p>
        <div style="background: #f0fdf4; border-radius: 8px; padding: 14px 16px; margin: 16px 0;">
          <p style="margin: 0; font-size: 13px; color: #166534;"><strong>Report ID:</strong> ${reportId}</p>
        </div>
        <p style="font-size: 14px; color: #475569;">We recommend scheduling a visit with a dental professional to discuss the findings.</p>
        <hr style="border: none; border-top: 1px solid #ede5db; margin: 20px 0;" />
        <p style="font-size: 11px; color: #94a3b8; line-height: 1.5;">
          <em>This is a preliminary AI assessment only. It is not a professional diagnosis.
          Please consult a licensed dentist for accurate evaluation and treatment.</em>
        </p>
      </div>
    </div>`,
    text: `Hi ${name}, your BestoClinic dental scan report (${reportId}) is attached. This is a preliminary AI assessment — please consult a dentist.`,
    attachments: [
      {
        filename: `BestoClinic-DentalScan-${reportId}.pdf`,
        content: buffer,
        contentType: 'application/pdf',
      },
    ],
  });

  logger.info('Dental scan report sent: %s → %s (messageId: %s)', reportId, email, info.messageId);
  return info;
}

/**
 * Welcome email sent after successful clinic provisioning.
 * Contains clinic code, QR deep link, and login URL.
 */
async function sendClinicWelcomeEmail({ email, name, clinicName, clinicCode, loginUrl, trialEnd }) {
  const deepLink = `bestoclinic://clinic/${clinicCode}`;
  const trialEndDate = trialEnd ? new Date(trialEnd) : null;
  const trialLine = trialEndDate && !Number.isNaN(trialEndDate.getTime())
    ? `<p style="font-size: 14px; color: #1a4278; line-height: 1.6; margin: 0 0 24px; font-weight: 600;">Your ${TRIAL_DAYS}-day free trial ends on ${trialEndDate.toLocaleDateString('en-IN', { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'Asia/Kolkata' })}.</p>`
    : '';

  return _send({
    to: email,
    subject: `Welcome to BestoClinic — Your clinic "${clinicName}" is ready!`,
    html: `<div style="font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', sans-serif; max-width: 600px; margin: 0 auto; background: #ffffff;">
      <div style="background: linear-gradient(135deg, #2E5FA2 0%, #1a4278 100%); padding: 32px 24px; text-align: center; border-radius: 12px 12px 0 0;">
        <h1 style="color: #ffffff; margin: 0; font-size: 24px; font-weight: 700;">BestoClinic</h1>
        <p style="color: rgba(255,255,255,0.85); margin: 8px 0 0; font-size: 14px;">Your clinic is live and ready to go</p>
      </div>

      <div style="padding: 32px 24px; border: 1px solid #e5e7eb; border-top: none; border-bottom: none;">
        <p style="font-size: 16px; color: #111827; margin: 0 0 8px;">Hi ${name},</p>
        <p style="font-size: 14px; color: #4b5563; line-height: 1.6; margin: 0 0 24px;">
          Congratulations! <strong>${clinicName}</strong> has been successfully set up on BestoClinic. Your clinic is now active and ready to accept patients.
        </p>

        ${trialLine}

        <div style="background: #f0f7ff; border: 1px solid #bfdbfe; border-radius: 10px; padding: 20px; margin: 0 0 24px; text-align: center;">
          <p style="font-size: 12px; color: #6b7280; margin: 0 0 6px; text-transform: uppercase; letter-spacing: 0.5px; font-weight: 600;">Your Clinic Code</p>
          <p style="font-size: 32px; color: #2E5FA2; margin: 0; font-weight: 800; letter-spacing: 3px; font-family: 'SF Mono', 'Fira Code', monospace;">${clinicCode}</p>
          <p style="font-size: 12px; color: #6b7280; margin: 8px 0 0;">Share this code with your staff so they can log in</p>
        </div>

        <div style="background: #f9fafb; border: 1px solid #e5e7eb; border-radius: 10px; padding: 20px; margin: 0 0 24px;">
          <p style="font-size: 13px; color: #374151; margin: 0 0 12px; font-weight: 600;">QR Code Deep Link</p>
          <p style="font-size: 13px; color: #6b7280; line-height: 1.5; margin: 0 0 8px;">
            Patients can scan your clinic's QR code to connect instantly. You can view, download, and print your QR code from your dashboard.
          </p>
          <code style="display: block; background: #ffffff; border: 1px solid #d1d5db; border-radius: 6px; padding: 10px 12px; font-size: 13px; color: #2E5FA2; word-break: break-all;">${deepLink}</code>
        </div>

        <div style="text-align: center; margin: 0 0 24px;">
          <a href="${loginUrl}" style="display: inline-block; background: #2E5FA2; color: #ffffff; text-decoration: none; padding: 14px 32px; border-radius: 8px; font-size: 15px; font-weight: 600;">Log In to Your Dashboard</a>
        </div>

        <div style="background: #fffbeb; border: 1px solid #fde68a; border-radius: 8px; padding: 14px 16px; margin: 0 0 16px;">
          <p style="font-size: 13px; color: #92400e; margin: 0; line-height: 1.5;">
            <strong>Next steps:</strong> Log in and set up your departments, add doctors and staff, configure your schedule, and start accepting appointments.
          </p>
        </div>
      </div>

      <div style="padding: 20px 24px; background: #f9fafb; border: 1px solid #e5e7eb; border-top: none; border-radius: 0 0 12px 12px; text-align: center;">
        <p style="font-size: 11px; color: #9ca3af; margin: 0; line-height: 1.5;">
          You're receiving this because you registered ${clinicName} on BestoClinic.<br/>
          If you didn't initiate this, please contact support immediately.
        </p>
      </div>
    </div>`,
    text: `Hi ${name},

Congratulations! ${clinicName} has been successfully set up on BestoClinic.

Your Clinic Code: ${clinicCode}
Share this code with your staff so they can log in.

QR Deep Link: ${deepLink}
Patients can scan your clinic's QR code to connect instantly.

Log in to your dashboard: ${loginUrl}

Next steps: Set up departments, add doctors and staff, configure your schedule, and start accepting appointments.`,
  });
}

/**
 * Confirmation email sent to a job applicant after they submit an application.
 * Bypasses the domain whitelist — candidates use external email providers.
 */
async function sendApplicationConfirmationEmail({ email, name, jobTitle, clinicName }) {
  return _send({
    to: email,
    subject: `Application Received — ${jobTitle}`,
    skipDomainCheck: true,
    html: `<div style="font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', sans-serif; max-width: 600px; margin: 0 auto;">
      <div style="background: #0f172a; padding: 24px; text-align: center; border-radius: 12px 12px 0 0;">
        <h1 style="color: #ffffff; margin: 0; font-size: 22px; font-weight: 700;">BestoClinic</h1>
        <p style="color: rgba(255,255,255,0.7); margin: 4px 0 0; font-size: 13px;">Career Portal</p>
      </div>
      <div style="padding: 28px 24px; background: #ffffff; border: 1px solid #e5e7eb; border-top: none;">
        <p style="font-size: 15px; color: #111827; margin: 0 0 8px;">Hi ${name},</p>
        <p style="font-size: 14px; color: #4b5563; line-height: 1.6; margin: 0 0 20px;">
          Thank you for applying! We've received your application for the following position:
        </p>
        <div style="background: #f0f7ff; border: 1px solid #bfdbfe; border-radius: 8px; padding: 16px; margin: 0 0 20px;">
          <p style="font-size: 16px; color: #1e40af; margin: 0 0 4px; font-weight: 600;">${jobTitle}</p>
          <p style="font-size: 13px; color: #6b7280; margin: 0;">at ${clinicName}</p>
        </div>
        <p style="font-size: 14px; color: #4b5563; line-height: 1.6; margin: 0 0 8px;">
          The hiring team will review your application and reach out if your profile is a match. Please allow some time for the review process.
        </p>
        <hr style="border: none; border-top: 1px solid #e5e7eb; margin: 20px 0;" />
        <p style="font-size: 11px; color: #9ca3af; line-height: 1.5; margin: 0;">
          This is an automated confirmation from BestoClinic. If you did not apply for this position, please disregard this email.
        </p>
      </div>
    </div>`,
    text: `Hi ${name},\n\nThank you for applying! We've received your application for "${jobTitle}" at ${clinicName}.\n\nThe hiring team will review your application and reach out if your profile is a match.\n\n— BestoClinic`,
  });
}

/**
 * Notification email sent to the clinic admin when a new application arrives.
 */
async function sendNewApplicationNoticeEmail({ email, clinicName, jobTitle, applicantName, applicantEmail, dashboardUrl }) {
  return _send({
    to: email,
    subject: `New applicant for ${jobTitle} — ${applicantName}`,
    html: `<div style="font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', sans-serif; max-width: 600px; margin: 0 auto;">
      <div style="background: #0f172a; padding: 24px; text-align: center; border-radius: 12px 12px 0 0;">
        <h1 style="color: #ffffff; margin: 0; font-size: 22px; font-weight: 700;">BestoClinic</h1>
        <p style="color: rgba(255,255,255,0.7); margin: 4px 0 0; font-size: 13px;">Job Portal</p>
      </div>
      <div style="padding: 28px 24px; background: #ffffff; border: 1px solid #e5e7eb; border-top: none;">
        <p style="font-size: 15px; color: #111827; margin: 0 0 8px;">Hi ${clinicName} team,</p>
        <p style="font-size: 14px; color: #4b5563; line-height: 1.6; margin: 0 0 20px;">
          A new application has been submitted for one of your job postings:
        </p>
        <div style="background: #f0f7ff; border: 1px solid #bfdbfe; border-radius: 8px; padding: 16px; margin: 0 0 20px;">
          <p style="font-size: 16px; color: #1e40af; margin: 0 0 4px; font-weight: 600;">${jobTitle}</p>
          <table style="width: 100%; margin-top: 12px; border-collapse: collapse;">
            <tr>
              <td style="font-size: 12px; color: #6b7280; padding: 4px 0;">Applicant</td>
              <td style="font-size: 14px; color: #111827; padding: 4px 0; font-weight: 500;">${applicantName}</td>
            </tr>
            <tr>
              <td style="font-size: 12px; color: #6b7280; padding: 4px 0;">Email</td>
              <td style="font-size: 14px; color: #111827; padding: 4px 0;"><a href="mailto:${applicantEmail}" style="color: #2563eb; text-decoration: none;">${applicantEmail}</a></td>
            </tr>
          </table>
        </div>
        ${dashboardUrl ? `<div style="text-align: center; margin: 0 0 20px;">
          <a href="${dashboardUrl}" style="display: inline-block; background: #2E5FA2; color: #ffffff; text-decoration: none; padding: 12px 28px; border-radius: 8px; font-size: 14px; font-weight: 600;">View Application</a>
        </div>` : ''}
        <hr style="border: none; border-top: 1px solid #e5e7eb; margin: 20px 0;" />
        <p style="font-size: 11px; color: #9ca3af; line-height: 1.5; margin: 0;">
          You're receiving this because your clinic has an active job posting on BestoClinic.
        </p>
      </div>
    </div>`,
    text: `New application for "${jobTitle}" at ${clinicName}.\n\nApplicant: ${applicantName}\nEmail: ${applicantEmail}\n\n${dashboardUrl ? `View: ${dashboardUrl}` : ''}\n\n— BestoClinic Job Portal`,
  });
}

/* ── Appointment notice for the doctor ─────────────────────────────── */

const _esc = (v) => String(v ?? '').replace(/[&<>"']/g, (c) => (
  { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]
));

/**
 * BestoClinic stores local clinic time with a "Z" suffix ("2026-11-10T10:00:00.000Z" means
 * 10:00 AM clinic time, not UTC), so the wall-clock time is read with the UTC timezone to
 * show exactly what the clinic entered.
 */
function _formatClinicDateTime(scheduledAt) {
  const d = new Date(scheduledAt);
  if (Number.isNaN(d.getTime())) return { date: 'the scheduled date', time: '' };
  return {
    date: d.toLocaleDateString('en-IN', { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC' }),
    time: d.toLocaleTimeString('en-IN', { hour: '2-digit', minute: '2-digit', hour12: true, timeZone: 'UTC' }).toUpperCase(),
  };
}

const _EVENT_COPY = {
  confirmed:   { heading: 'Appointment confirmed',   subjectPrefix: 'Confirmed appointment', color: '#1e40af', lead: 'An appointment with you has been confirmed' },
  rescheduled: { heading: 'Appointment rescheduled', subjectPrefix: 'Rescheduled appointment', color: '#b45309', lead: 'An appointment with you has been rescheduled' },
  cancelled:   { heading: 'Appointment cancelled',   subjectPrefix: 'Cancelled appointment', color: '#b91c1c', lead: 'An appointment with you has been cancelled' },
};

/**
 * Tell a doctor that an appointment was confirmed / rescheduled / cancelled. Goes to the address
 * on the doctor's own profile, and is sent FROM the clinic's own approved email account
 * (Email Settings). A clinic that has not added and approved one sends nothing: the platform
 * address is deliberately not used as a fallback.
 *
 * Transactional message to the clinic's own staff member, so it skips the ALLOWED_DOMAINS dev guard.
 */
async function sendDoctorAppointmentNotice({
  tenantSlug, event = 'confirmed', email, name, clinicName, patientName, appointmentType,
  scheduledAt, previousScheduledAt, duration, branchName, reason,
}) {
  const sender = tenantSlug
    ? await require('../modules/emailSettings/emailSettings.service').getApprovedSender(tenantSlug)
    : null;
  if (!sender) {
    logger.warn('Doctor appointment email (%s) not sent: clinic "%s" has no approved sender email', event, tenantSlug);
    return { skipped: true, reason: 'no_approved_sender' };
  }

  const copy = _EVENT_COPY[event] || _EVENT_COPY.confirmed;
  const { date, time } = _formatClinicDateTime(scheduledAt);
  const type = appointmentType ? String(appointmentType).replace(/_/g, ' ') : 'appointment';
  const prev = event === 'rescheduled' && previousScheduledAt ? _formatClinicDateTime(previousScheduledAt) : null;
  const rows = [
    ['Patient', patientName || 'A patient'],
    ['Date', date],
    ['Time', duration ? `${time} (${duration} min)` : time],
    prev ? ['Previously', `${prev.date}, ${prev.time}`] : null,
    ['Type', type],
    branchName ? ['Branch', branchName] : null,
    reason ? ['Reason', reason] : null,
  ].filter(Boolean);

  const tableHtml = rows.map(([k, v]) => (
    `<tr><td style="padding:6px 12px 6px 0;color:#64748b;font-size:13px;white-space:nowrap;">${_esc(k)}</td>`
    + `<td style="padding:6px 0;color:#0f172a;font-size:14px;font-weight:600;">${_esc(v)}</td></tr>`
  )).join('');
  const clinic = clinicName ? ` at ${_esc(clinicName)}` : '';
  const doctorName = String(name || '').replace(/^dr\.?\s+/i, '');

  try {
    const info = await sender.send({
      to: email,
      subject: `${copy.subjectPrefix}: ${patientName || 'a patient'} — ${date}${time ? `, ${time}` : ''}`,
      html: `<div style="font-family:Arial,Helvetica,sans-serif;max-width:560px;margin:0 auto;">
      <div style="background:${copy.color};padding:18px 24px;border-radius:12px 12px 0 0;">
        <h2 style="margin:0;color:#ffffff;font-size:18px;">${_esc(copy.heading)}</h2>
      </div>
      <div style="padding:24px;border:1px solid #e2e8f0;border-top:none;border-radius:0 0 12px 12px;">
        <p style="font-size:15px;color:#0f172a;margin:0 0 12px;">Hi Dr. ${_esc(doctorName)},</p>
        <p style="font-size:14px;color:#475569;line-height:1.6;margin:0 0 16px;">${_esc(copy.lead)}${clinic}.</p>
        <table style="border-collapse:collapse;">${tableHtml}</table>
        <p style="font-size:12px;color:#94a3b8;margin:20px 0 0;">You can see it in your BestoClinic schedule. This is an automated message from your clinic.</p>
      </div>
    </div>`,
      text: `Hi Dr. ${doctorName},

${copy.lead}${clinicName ? ` at ${clinicName}` : ''}.

${rows.map(([k, v]) => `${k}: ${v}`).join('\n')}

You can see it in your BestoClinic schedule.`,
    });
    logger.info('Doctor appointment email (%s) sent for %s → %s (messageId: %s)', event, tenantSlug, email, info.messageId);
    return info;
  } finally {
    sender.close();
  }
}

const _PATIENT_COPY = {
  confirmed: { heading: 'Your appointment is confirmed', subjectPrefix: 'Appointment confirmed', color: '#15803d', lead: 'Good news - your appointment has been confirmed' },
  cancelled: { heading: 'Your appointment was not confirmed', subjectPrefix: 'Appointment cancelled', color: '#b91c1c', lead: 'Sorry - your appointment request could not be accepted' },
};

/**
 * Tell a patient their appointment request was confirmed or declined. Sent FROM the clinic's own
 * approved email account; a clinic without one sends nothing (no platform-address fallback).
 */
async function sendPatientAppointmentNotice({
  tenantSlug, event = 'confirmed', email, patientName, clinicName, doctorName,
  appointmentType, scheduledAt, duration, branchName, cancelReason,
}) {
  const sender = tenantSlug
    ? await require('../modules/emailSettings/emailSettings.service').getApprovedSender(tenantSlug)
    : null;
  if (!sender) {
    logger.warn('Patient appointment email (%s) not sent: clinic "%s" has no approved sender email', event, tenantSlug);
    return { skipped: true, reason: 'no_approved_sender' };
  }
  const copy = _PATIENT_COPY[event] || _PATIENT_COPY.confirmed;
  const { date, time } = _formatClinicDateTime(scheduledAt);
  const type = appointmentType ? String(appointmentType).replace(/_/g, ' ') : 'appointment';
  const doc = doctorName ? `Dr. ${String(doctorName).replace(/^dr\.?\s+/i, '')}` : null;
  const rows = [
    doc ? ['Doctor', doc] : null,
    ['Date', date],
    ['Time', duration ? `${time} (${duration} min)` : time],
    ['Type', type],
    branchName ? ['Branch', branchName] : null,
    event === 'cancelled' && cancelReason ? ['Reason', cancelReason] : null,
  ].filter(Boolean);
  const tableHtml = rows.map(([k, v]) => (
    `<tr><td style="padding:6px 12px 6px 0;color:#64748b;font-size:13px;white-space:nowrap;">${_esc(k)}</td>`
    + `<td style="padding:6px 0;color:#0f172a;font-size:14px;font-weight:600;">${_esc(v)}</td></tr>`
  )).join('');
  const clinic = clinicName ? ` at ${_esc(clinicName)}` : '';
  const footer = event === 'confirmed'
    ? 'We will remind you before your visit. Please arrive a few minutes early.'
    : 'You can book another time from the app.';
  try {
    const info = await sender.send({
      to: email,
      subject: `${copy.subjectPrefix} - ${date}${time ? `, ${time}` : ''}`,
      html: `<div style="font-family:Arial,Helvetica,sans-serif;max-width:560px;margin:0 auto;">
      <div style="background:${copy.color};padding:18px 24px;border-radius:12px 12px 0 0;">
        <h2 style="margin:0;color:#ffffff;font-size:18px;">${_esc(copy.heading)}</h2>
      </div>
      <div style="padding:24px;border:1px solid #e2e8f0;border-top:none;border-radius:0 0 12px 12px;">
        <p style="font-size:15px;color:#0f172a;margin:0 0 12px;">Hi ${_esc(patientName || 'there')},</p>
        <p style="font-size:14px;color:#475569;line-height:1.6;margin:0 0 16px;">${_esc(copy.lead)}${clinic}.</p>
        <table style="border-collapse:collapse;">${tableHtml}</table>
        <p style="font-size:12px;color:#94a3b8;margin:20px 0 0;">${_esc(footer)} This is an automated message from your clinic.</p>
      </div>
    </div>`,
      text: `Hi ${patientName || 'there'},\n\n${copy.lead}${clinicName ? ` at ${clinicName}` : ''}.\n\n${rows.map(([k, v]) => `${k}: ${v}`).join('\n')}\n\n${footer}`,
    });
    logger.info('Patient appointment email (%s) sent for %s (messageId: %s)', event, tenantSlug, info.messageId);
    return info;
  } finally {
    sender.close();
  }
}

module.exports = {
  sendPatientAppointmentNotice,
  sendDoctorAppointmentNotice,
  sendVerificationEmail,
  sendPasswordResetEmail,
  sendStaffInviteEmail,
  sendInvoiceOverdueNotice,
  sendDentalScanReport,
  sendClinicWelcomeEmail,
  sendApplicationConfirmationEmail,
  sendNewApplicationNoticeEmail,
};
