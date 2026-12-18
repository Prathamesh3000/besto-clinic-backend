'use strict';

/**
 * Backfill the branch on appointments that were created without one.
 *
 * Rule (same helper the app uses, src/modules/appointment/resolveBranch.js):
 *   the doctor's own branch, else the clinic's only active branch, else left unset.
 *
 * Default is a DRY RUN (preview, no writes). Pass --apply to write.
 *
 * Usage:
 *   node scripts/backfill-appointment-branch.js                       # dry run, every clinic
 *   node scripts/backfill-appointment-branch.js --slug=jathar-dental  # dry run, one clinic
 *   node scripts/backfill-appointment-branch.js --apply               # write changes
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

    const Appointment = conn.model('Appointment');
    const missing = await Appointment.find({
      deletedAt: null,
      $or: [{ branch: null }, { branch: { $exists: false } }],
    }).select('_id doctor').lean();

    // Resolve once per doctor (the rule only depends on the doctor)
    const byDoctor = new Map();
    for (const a of missing) {
      const key = String(a.doctor);
      if (!byDoctor.has(key)) byDoctor.set(key, { branch: await resolveDefaultBranch(conn, a.doctor), ids: [] });
      byDoctor.get(key).ids.push(a._id);
    }

    let updatable = 0;
    let unresolved = 0;
    for (const { branch, ids } of byDoctor.values()) {
      if (branch) updatable += ids.length; else unresolved += ids.length;
    }
    console.log(`--- ${clinic.name} (${clinic.slug}) ---`);
    console.log(`  without branch : ${missing.length}`);
    console.log(`  can be set     : ${updatable}`);
    console.log(`  unresolvable   : ${unresolved} (no doctor branch and not exactly one active branch)`);

    if (APPLY) {
      for (const { branch, ids } of byDoctor.values()) {
        if (!branch) continue;
        await Appointment.updateMany({ _id: { $in: ids } }, { $set: { branch } });
      }
    }
    grandUpdated += updatable;
    console.log('');
  }

  console.log(`Done. ${grandUpdated} appointment(s) ${APPLY ? 'updated' : 'would be updated (dry run)'}.`);
  await closeAllTenantConnections();
  await disconnectRedis();
  await mongoose.disconnect();
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
