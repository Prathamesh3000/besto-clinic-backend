'use strict';

/**
 * Resolve which branch an appointment belongs to when none was supplied.
 * Rule: the doctor's own branch (User.branch) if set, else the clinic's only
 * active branch (when exactly one exists), else null (leave unset).
 * Shared by createAppointment, the check-in auto-queue step and the backfill script.
 *
 * @param {object} conn tenant mongoose connection
 * @param {string|ObjectId} doctorId
 * @returns {Promise<ObjectId|null>}
 */
async function resolveDefaultBranch(conn, doctorId) {
  if (doctorId) {
    const doctor = await conn.model('User').findById(doctorId).select('branch').lean();
    if (doctor?.branch) return doctor.branch;
  }
  const branches = await conn.model('Branch')
    .find({ isActive: true, deletedAt: null }).select('_id').limit(2).lean();
  return branches.length === 1 ? branches[0]._id : null;
}

module.exports = { resolveDefaultBranch };
