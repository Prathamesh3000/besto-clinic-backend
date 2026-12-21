'use strict';
/**
 * Fill in medicalHistory for two named patients (Dr. Amit Deshpande's list).
 *   node scripts/seed-amit-patients-history.js          # dry run
 *   node scripts/seed-amit-patients-history.js --apply  # writes
 * Only EMPTY fields are filled; anything already recorded is kept.
 * Writes to the REAL database with --apply.
 */
require('dotenv').config();
require('dns').setServers(['8.8.8.8', '8.8.4.4']);
const { connectPlatformDB } = require('../src/db/platformConnection');
require('../src/models/platform/Clinic');
const { getTenantConnection } = require('../src/db/tenantConnectionManager');

const APPLY = process.argv.includes('--apply');
const SLUG = 'city-dental-clinic';
const HISTORY = [
  {
    pid: 'PAT-MXCSTYEJ-QQBC', bloodGroup: 'B+',
    medicalHistory: {
      allergies: ['Penicillin'],
      medications: ['Atorvastatin 10 mg (night)', 'Aspirin 75 mg (morning)'],
      conditions: ['Hypertension', 'Mild hyperlipidemia'],
      notes: 'Hypertension on treatment for 3 years. Mild chest tightness on exertion reported in 2026; advised cardiology follow-up. Avoid penicillin-class antibiotics.',
    },
  },
  {
    pid: 'PAT-MX73E2Z5-JT14', bloodGroup: 'O+',
    medicalHistory: {
      allergies: ['Latex', 'Sulfa drugs'],
      medications: ['Metformin 500 mg (twice daily)'],
      conditions: ['Type 2 diabetes', 'Mild asthma'],
      notes: 'Type 2 diabetes, HbA1c 7.2% (last check). Monitor blood pressure and sugar before procedures. Use non-latex gloves.',
    },
  },
];

(async () => {
  await connectPlatformDB();
  const conn = await getTenantConnection(SLUG);
  const Patient = conn.model('Patient');
  for (const h of HISTORY) {
    const found = await Patient.find({ patientId: h.pid, deletedAt: null }).lean();
    console.log(`\n${h.pid}: ${found.length} match(es)`);
    for (const p of found) {
      const cur = p.medicalHistory || {};
      const set = {};
      for (const k of ['allergies', 'medications', 'conditions']) {
        if (!(cur[k] && cur[k].length)) set[`medicalHistory.${k}`] = h.medicalHistory[k];
      }
      if (!cur.notes) set['medicalHistory.notes'] = h.medicalHistory.notes;
      if (!p.bloodGroup) set.bloodGroup = h.bloodGroup;
      console.log(' ', p._id.toString(), p.name, p.patientId || '',
        '| existing:', JSON.stringify(cur), p.bloodGroup || '-', '\n   would set:', Object.keys(set).join(', ') || '(nothing)');
      if (APPLY && Object.keys(set).length) { await Patient.updateOne({ _id: p._id }, { $set: set }); console.log('   applied'); }
    }
  }
  process.exit(0);
})().catch((e) => { console.error(e); process.exit(1); });
