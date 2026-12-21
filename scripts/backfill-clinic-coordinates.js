'use strict';

/**
 * Give clinics that have no coordinates (stored as [0,0]) a real location by
 * geocoding their saved address, and copy it onto their public doctor records so
 * "near me" discovery can find them.
 *
 *   node scripts/backfill-clinic-coordinates.js           # dry run: prints what it would set
 *   node scripts/backfill-clinic-coordinates.js --apply   # writes the changes
 *
 * Geocoding is best-effort (OpenStreetMap). ALWAYS review the dry-run output: a clinic
 * with a vague address may resolve to the city centre. Those can be corrected
 * afterwards in Clinic Settings (latitude / longitude).
 */

require('dotenv').config();
// Same as server.js: the default resolver cannot look up Atlas SRV records on this network.
require('dns').setServers(['8.8.8.8', '8.8.4.4']);
const { connectPlatformDB } = require('../src/db/platformConnection');
const Clinic = require('../src/models/platform/Clinic');
const FeaturedDoctor = require('../src/models/platform/FeaturedDoctor');
const { geocodeAddress, hasCoordinates } = require('../src/utils/geocode');

const APPLY = process.argv.includes('--apply');
const sleep = (ms) => new Promise((r) => { setTimeout(r, ms); });

(async () => {
  await connectPlatformDB();
  const clinics = await Clinic.find({ deletedAt: null, isActive: true }).select('name slug address location');
  console.log(`${APPLY ? 'APPLY' : 'DRY RUN'}: ${clinics.length} active clinics\n`);

  let set = 0;
  for (const clinic of clinics) {
    if (hasCoordinates(clinic.location)) {
      console.log(`  keep   ${clinic.name} — already has coordinates`);
      continue;
    }
    const found = await geocodeAddress(clinic.address || {});
    await sleep(1100); // Nominatim usage policy: max 1 request/second
    if (!found) {
      console.log(`  SKIP   ${clinic.name} — could not geocode (${JSON.stringify(clinic.address || {})})`);
      continue;
    }
    console.log(`  ${APPLY ? 'SET ' : 'would set'} ${clinic.name} → lat ${found.lat}, lon ${found.lon}`);
    if (APPLY) {
      clinic.location = { type: 'Point', coordinates: [found.lon, found.lat] };
      await clinic.save();
      await FeaturedDoctor.updateMany({ clinicId: clinic._id }, { $set: { location: clinic.location } });
    }
    set += 1;
  }
  console.log(`\n${APPLY ? 'Updated' : 'Would update'} ${set} clinic(s).${APPLY ? '' : ' Re-run with --apply to write.'}`);
  process.exit(0);
})().catch((err) => { console.error(err); process.exit(1); });
