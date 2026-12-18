'use strict';

/**
 * Backfill the branch on invoices that were created without one.
 *
 * Rule: the invoice's appointment branch, else the doctor's own branch, else the
 *   clinic's only active branch, else left unset.
 *
 * Default is a DRY RUN (preview, no writes). Pass --apply to write.
 *
 * Usage:
 *   node scripts/backfill-invoice-branch.js                       # dry run, every clinic
 *   node scripts/backfill-invoice-branch.js --slug=jathar-dental  # dry run, one clinic
 *   node scripts/backfill-invoice-branch.js --apply               # write changes
 */

const path = require('path');
require('dotenv').config({ path: path.resolve(__dirname, '../.env') });

const mongoose = require('mongoose');
require('dns').setServers(['8.8.8.8', '8.8.4.4']);

const APPLY = process.argv.includes('--apply');
const slugArg = process.argv.find((a) => a.startsWith('--slug='));
const ONLY_SLUG = slugArg ? slugArg.split('=')[1] : null;

async function main() {
  const env = require('../src/config/env');
  const { connectRedis, disconnectRedis } = require('../src/config/redis');
  const { getTenantConnection, closeAllTenantConnections } = require('../src/db/tenantConnectionManager');
  const { resolveDefaultBranch } = require('../src/modules/appointment/resolveBranch');

  await mongoose.connect(env.PLATFORM_DB_URI);
  await connectRedis();

  require('../src/models/platform/Clinic');
  const Clinic = mongoose.model('Clinic');
  const clinics = await Clinic.find({ deletedAt: null, ...(ONLY_SLUG ? { slug: ONLY_SLUG } : {}) })
    .select('slug name').lean();

  console.log(`Found ${clinics.length} clinic(s)  [${APPLY ? 'APPLY' : 'DRY RUN - no writes'}]\n`);

  let grandUpdated = 0;
  for (const clinic of clinics) {
    let conn;
    try {
      conn = await getTenantConnection(clinic.slug);
    } catch (err) {
      console.log(`  ${clinic.slug}: SKIPPED - ${err.message}`);
      continue;
    }

    const Invoice = conn.model('Invoice');
    const Appointment = conn.model('Appointment');
    const missing = await Invoice.collection.find({
      deletedAt: null,
      $or: [{ branch: null }, { branch: { $exists: false } }],
    }, { projection: { _id: 1, doctor: 1, appointment: 1 } }).toArray();

    // Resolve per invoice: appointment's branch first, else once per doctor
    const doctorCache = new Map();
    const plan = []; // { id, branch|null }
    for (const inv of missing) {
      let branch = null;
      if (inv.appointment) {
        const appt = await Appointment.collection.findOne({ _id: inv.appointment }, { projection: { branch: 1 } });
        branch = appt?.branch || null;
      }
      if (!branch) {
        const key = String(inv.doctor);
        if (!doctorCache.has(key)) doctorCache.set(key, await resolveDefaultBranch(conn, inv.doctor));
        branch = doctorCache.get(key);
      }
      plan.push({ id: inv._id, branch });
    }
    const updatable = plan.filter((p) => p.branch).length;
    const unresolved = plan.length - updatable;
    console.log(`--- ${clinic.name} (${clinic.slug}) ---`);
    console.log(`  without branch : ${missing.length}`);
    console.log(`  can be set     : ${updatable}`);
    console.log(`  unresolvable   : ${unresolved} (no doctor branch and not exactly one active branch)`);

    if (APPLY) {
      for (const { id, branch } of plan) {
        if (branch) await Invoice.collection.updateOne({ _id: id }, { $set: { branch } });
      }
    }
    grandUpdated += updatable;
    console.log('');
  }

  console.log(`Done. ${grandUpdated} invoice(s) ${APPLY ? 'updated' : 'would be updated (dry run)'}.`);
  await closeAllTenantConnections();
  await disconnectRedis();
  await mongoose.disconnect();
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
