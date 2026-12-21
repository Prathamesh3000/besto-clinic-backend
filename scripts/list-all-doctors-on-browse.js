'use strict';

/**
 * Put every ACTIVE doctor of every ACTIVE clinic on the public Browse page.
 *
 *   node scripts/list-all-doctors-on-browse.js           # dry run: prints what it would add
 *   node scripts/list-all-doctors-on-browse.js --apply   # writes the changes
 *   ... --skip city-dental-clinic   # leave the listed clinics (comma separated) alone
 *
 * Skips: deactivated doctors, doctors already listed, and doctors a clinic admin
 * deliberately removed from the directory (their record is marked deleted).
 * This writes to the REAL database when run with --apply.
 */

require('dotenv').config();
require('dns').setServers(['8.8.8.8', '8.8.4.4']);
const { connectPlatformDB } = require('../src/db/platformConnection');
const { getTenantConnection } = require('../src/db/tenantConnectionManager');
const Clinic = require('../src/models/platform/Clinic');
const FeaturedDoctor = require('../src/models/platform/FeaturedDoctor');
const { toggleFeature } = require('../src/modules/featuredDoctor/featuredDoctor.service');

const APPLY = process.argv.includes('--apply');
// `--skip slug1,slug2` leaves those clinics alone (e.g. demo/seed clinics).
const skipArg = process.argv.indexOf('--skip');
const SKIP = skipArg > -1 ? String(process.argv[skipArg + 1] || '').split(',').filter(Boolean) : [];

(async () => {
  await connectPlatformDB();
  const clinics = await Clinic.find({ deletedAt: null, isActive: true, status: 'active' }).select('name slug');
  console.log(`${APPLY ? 'APPLY' : 'DRY RUN'}: ${clinics.length} active clinics\n`);

  let added = 0; let already = 0; let optedOut = 0;
  for (const clinic of clinics) {
    if (SKIP.includes(clinic.slug)) { console.log(`${clinic.name} (${clinic.slug}): skipped by --skip`); continue; }
    let doctors;
    try {
      const conn = await getTenantConnection(clinic.slug);
      doctors = await conn.model('User')
        .find({ role: 'doctor', deletedAt: null, isActive: { $ne: false } })
        .select('name').lean();
    } catch (err) {
      console.log(`  ! ${clinic.name} (${clinic.slug}): cannot read doctors — ${err.message}`);
      continue;
    }
    console.log(`${clinic.name} (${clinic.slug}): ${doctors.length} active doctors`);

    for (const d of doctors) {
      const rec = await FeaturedDoctor.findOne({ clinicSlug: clinic.slug, tenantDoctorId: String(d._id) })
        .select('isActive deletedAt').lean();
      if (rec && rec.isActive && !rec.deletedAt) { already += 1; continue; }
      if (rec && rec.deletedAt) { optedOut += 1; console.log(`   skip  ${d.name} — removed from the directory by the clinic`); continue; }
      console.log(`   ${APPLY ? 'add ' : 'would add'}  ${d.name}`);
      if (APPLY) {
        try { await toggleFeature(d._id, true, clinic.slug); added += 1; } catch (err) { console.log(`     failed: ${err.message}`); }
      } else added += 1;
    }
  }
  console.log(`\n${APPLY ? 'Added' : 'Would add'}: ${added}   already listed: ${already}   skipped (removed by clinic): ${optedOut}`);
  process.exit(0);
})().catch((e) => { console.error(e); process.exit(1); });
