'use strict';

/**
 * Populate descriptor for records that are history: appointments, invoices, payments,
 * prescriptions and credit notes.
 *
 * The Patient model hides soft-deleted patients from every query, populate included.
 * Deleting a patient keeps their completed visits and paid invoices (only future work is
 * cancelled), so without this those rows came back with `patient: null` and the UI showed
 * "Unknown". `withDeleted` lets the lookup through; `deletedAt` is selected so the UI can
 * mark the person as deleted instead of hiding who the record belongs to.
 *
 * Ordinary Patient queries are unaffected and still exclude deleted patients.
 *
 * @param {string} [select] space-separated Patient fields to return
 */
function historicalPatient(select = 'name patientId') {
  return { path: 'patient', select: `${select} deletedAt`, options: { withDeleted: true } };
}

module.exports = { historicalPatient };
