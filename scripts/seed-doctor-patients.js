#!/usr/bin/env node
'use strict';

/**
 * Seed test patients under one doctor (for trying out booking, check-in and the live queue).
 *
 * It writes to the clinic's REAL database, so by default it only PRINTS what it would do.
 * Every record it creates is marked by the email domain @seed.bestoclinic.test, so
 * it can be found and removed again with --cleanup and never touches real patients.
 *
 *   node scripts/seed-doctor-patients.js --tenant <clinic-slug>                      # dry run
 *   node scripts/seed-doctor-patients.js --tenant <slug> --apply                     # patients only
 *   node scripts/seed-doctor-patients.js --tenant <slug> --apply --appointments      # + today's confirmed appointments
 *   node scripts/seed-doctor-patients.js --tenant <slug> --apply --queue             # + checked in and waiting in the live queue
 *   node scripts/seed-doctor-patients.js --tenant <slug> --apply --cleanup           # delete everything seeded earlier
 *
 * Options: --doctor <email or id> (default prathmeshdhanawate@gmail.com)   --count <n> (default 8, max 30)
 */

require('dotenv').config();
// Same as server.js: the default resolver cannot look up Atlas SRV records on this network.
require('dns').setServers(['8.8.8.8', '8.8.4.4']);

const { connectPlatformDB } = require('../src/db/platformConnection');
const { connectRedis } = require('../src/config/redis');
const { getTenantConnection } = require('../src/db/tenantConnectionManager');
const Clinic = require('../src/models/platform/Clinic');

const arg = (name, fallback) => {
  const i = process.argv.indexOf(`--${name}`);
  return i > -1 && process.argv[i + 1] && !process.argv[i + 1].startsWith('--') ? process.argv[i + 1] : fallback;
};
const flag = (name) => process.argv.includes(`--${name}`);

const APPLY = flag('apply');
const CLEANUP = flag('cleanup');
const QUEUE = flag('queue');
const APPOINTMENTS = flag('appointments') || QUEUE; // a queue entry needs its appointment
const TENANT = arg('tenant');
const DOCTOR = arg('doctor', 'prathmeshdhanawate@gmail.com');
const COUNT = Math.min(30, Math.max(1, parseInt(arg('count', '8'), 10) || 8));
const SEED_DOMAIN = 'seed.bestoclinic.test';
const SEED_EMAIL = new RegExp(`@${SEED_DOMAIN.replace(/\./g, '\\.')}$`);

const NAMES = [
  ['Aarav Patil', 'male', 34], ['Sneha Kulkarni', 'female', 28], ['Rohan Deshmukh', 'male', 41],
  ['Priya Joshi', 'female', 25], ['Vikram Shinde', 'male', 52], ['Anjali More', 'female', 37],
  ['Siddharth Pawar', 'male', 19], ['Neha Jadhav', 'female', 45], ['Amit Gaikwad', 'male', 30],
  ['Pooja Bhosale', 'female', 22], ['Rahul Chavan', 'male', 48], ['Kavita Salunkhe', 'female', 33],
  ['Nikhil Kale', 'male', 27], ['Sayali Mane', 'female', 39], ['Omkar Thorat', 'male', 31],
  ['Ritu Sharma', 'female', 26], ['Manoj Yadav', 'male', 55], ['Divya Nair', 'female', 29],
  ['Suresh Iyer', 'male', 60], ['Meera Kapoor', 'female', 35], ['Tushar Wagh', 'male', 23],
  ['Shweta Gupta', 'female', 42], ['Harsh Mehta', 'male', 18], ['Lata Kamble', 'female', 58],
  ['Yash Dange', 'male', 21], ['Komal Bansode', 'female', 32], ['Gaurav Tiwari', 'male', 44],
  ['Ishita Rao', 'female', 24], ['Deepak Naik', 'male', 38], ['Swati Ghule', 'female', 36],
];

/** BestoClinic keeps clinic wall-clock time in the UTC fields of a Date. */
function clinicWallClock(hour, minute) {
  const ist = new Date(Date.now() + 5.5 * 3600 * 1000);
  return new Date(Date.UTC(ist.getUTCFullYear(), ist.getUTCMonth(), ist.getUTCDate(), hour, minute));
}

(async () => {
  if (!TENANT) {
    await connectPlatformDB();
    const clinics = await Clinic.find({ isActive: true }).select('name slug').lean();
    console.log('Say which clinic with --tenant <slug>. Active clinics:');
    clinics.forEach((c) => console.log(`  ${c.slug}   (${c.name})`));
    process.exit(1);
  }

  await connectRedis();
  await connectPlatformDB();
  const conn = await getTenantConnection(TENANT);
  const User = conn.model('User');
  const Patient = conn.model('Patient');
  const Appointment = conn.model('Appointment');
  const QueueEntry = conn.model('QueueEntry');

  const doctor = /^[0-9a-f]{24}$/i.test(DOCTOR)
    ? await User.findById(DOCTOR)
    : await User.findOne({ email: DOCTOR.toLowerCase(), role: 'doctor' });
  if (!doctor) throw new Error(`Doctor "${DOCTOR}" not found in clinic "${TENANT}"`);
  console.log(`${APPLY ? 'APPLY' : 'DRY RUN'} · clinic ${TENANT} · doctor ${doctor.name} (${doctor._id})\n`);

  if (CLEANUP) {
    const seeded = await Patient.find({ email: SEED_EMAIL }).select('_id name').lean();
    const ids = seeded.map((p) => p._id);
    console.log(`Found ${seeded.length} seeded patient(s) to remove.`);
    if (APPLY && ids.length) {
      const q = await QueueEntry.deleteMany({ patient: { $in: ids } });
      const a = await Appointment.deleteMany({ patient: { $in: ids } });
      const p = await Patient.deleteMany({ _id: { $in: ids } });
      console.log(`Deleted ${p.deletedCount} patients, ${a.deletedCount} appointments, ${q.deletedCount} queue entries.`);
    } else if (!APPLY) {
      console.log('Re-run with --apply to delete them.');
    }
    process.exit(0);
  }

  const existing = await Patient.find({ email: SEED_EMAIL }).select('email').lean();
  const have = new Set(existing.map((p) => p.email));
  console.log(`${existing.length} seeded patient(s) already exist; they are not duplicated.\n`);

  const dayStart = new Date(); dayStart.setHours(0, 0, 0, 0);
  let token = ((await QueueEntry.findOne({ branch: doctor.branch, createdAt: { $gte: dayStart } })
    .sort({ tokenNumber: -1 }).select('tokenNumber').lean())?.tokenNumber) || 0;

  let made = 0;
  for (let i = 0; i < COUNT; i += 1) {
    const [name, gender, age] = NAMES[i % NAMES.length];
    const email = `seed.patient.${i + 1}@${SEED_DOMAIN}`;
    if (have.has(email)) { console.log(`  skip    ${name} (already seeded)`); continue; }

    const slotAt = clinicWallClock(10 + Math.floor(i / 2), (i % 2) * 30);
    const plan = [`patient`, APPOINTMENTS ? `appt ${slotAt.toISOString().slice(11, 16)}` : null, QUEUE ? 'in queue' : null]
      .filter(Boolean).join(' + ');
    console.log(`  ${APPLY ? 'create' : 'would create'}  ${name}, ${age}, ${gender} — ${plan}`);
    if (!APPLY) { made += 1; continue; }

    const patient = await Patient.create({
      name,
      email,
      phone: `+91 90000${String(10000 + i).slice(-5)}`,
      gender,
      age,
      address: { city: 'Pimpri-Chinchwad', state: 'Maharashtra' },
      primaryDoctor: doctor._id,
      registrationSource: 'reception',
      isActive: true,
    });

    if (APPOINTMENTS) {
      const appt = await Appointment.create({
        patient: patient._id,
        doctor: doctor._id,
        scheduledAt: slotAt,
        duration: 30,
        type: 'consultation',
        status: QUEUE ? 'checked_in' : 'confirmed',
        ...(QUEUE ? { checkedInAt: new Date() } : {}),
        branch: doctor.branch,
        source: 'walk_in',
        reason: 'Test patient (seeded)',
        createdBy: doctor._id,
      });
      if (QUEUE) {
        token += 1;
        await QueueEntry.create({
          patient: patient._id,
          doctor: doctor._id,
          appointment: appt._id,
          branch: doctor.branch,
          department: doctor.department,
          tokenNumber: token,
          sortOrder: token,
          status: 'waiting',
          priority: i === 4 ? 'high' : 'normal',
          createdBy: doctor._id,
        });
      }
    }
    made += 1;
  }

  console.log(`\n${APPLY ? 'Created' : 'Would create'} ${made} test patient(s).`);
  if (!APPLY) console.log('Nothing was written. Re-run with --apply to write.');
  else console.log(`Remove them later with:  node scripts/seed-doctor-patients.js --tenant ${TENANT} --apply --cleanup`);
  process.exit(0);
})().catch((err) => { console.error(err); process.exit(1); });
