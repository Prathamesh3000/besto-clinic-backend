'use strict';

/**
 * Public doctor-search options: real cities and specialties with doctor counts.
 *   TELEMEDICINE_SECRET=x npx jest --selectProjects integration --testPathPattern doctorFacets
 */

jest.mock('dotenv', () => ({ config: () => ({}) }));
jest.mock('../../src/config/redis', () => ({
  getRedis: () => ({ get: async () => null, set: async () => 'OK', del: async () => 1, incr: async () => 1, expire: async () => 1 }),
}));
jest.mock('../../src/jobs/queues', () => new Proxy({}, {
  get: () => ({ add: jest.fn(async () => ({ id: 'j' })), getJob: jest.fn(async () => null), remove: jest.fn(async () => 0) }),
}));

const request = require('supertest');
const mongoose = require('mongoose');

let app;
let FeaturedDoctor;

const doc = (n, over = {}) => FeaturedDoctor.collection.insertOne({
  clinicId: new mongoose.Types.ObjectId(), clinicSlug: `c-${n}`, clinicName: `Clinic ${n}`, clinicCity: 'Pune',
  location: { type: 'Point', coordinates: [73.85, 18.52] },
  tenantDoctorId: `d${n}`, name: `Dr ${n}`, specializations: ['Orthodontics'],
  isActive: true, deletedAt: null, createdAt: new Date(), updatedAt: new Date(), ...over,
});

beforeAll(() => {
  const createApp = require('../../src/app');
  app = (createApp.createApp || createApp)();
  FeaturedDoctor = require('../../src/models/platform/FeaturedDoctor');
});

beforeEach(async () => {
  await FeaturedDoctor.collection.deleteMany({});
  await doc(1, { specializations: ['Orthodontics', 'General Dentistry'] });
  await doc(2, { specializations: [' orthodontics '] });
  await doc(3, { clinicCity: 'Mumbai', location: { type: 'Point', coordinates: [72.87, 19.07] }, specializations: ['Endodontics'] });
  await doc(4, { clinicCity: 'Delhi', isActive: false, specializations: ['Oral Surgery'] });
  await doc(5, { clinicCity: 'Nagpur', location: { type: 'Point', coordinates: [0, 0] }, specializations: ['General Dentistry'] });
});

describe('GET /public/featured-doctors/facets', () => {
  it('lists only cities and specialties that have active doctors, with counts', async () => {
    const res = await request(app).get('/api/v1/public/featured-doctors/facets');
    expect(res.status).toBe(200);
    const { cities, specializations } = res.body.data;
    expect(cities.map((c) => [c.city, c.doctorCount])).toEqual([['Pune', 2], ['Mumbai', 1], ['Nagpur', 1]]);
    expect(cities.find((c) => c.city === 'Pune').lat).toBeCloseTo(18.52);
    expect(cities.find((c) => c.city === 'Nagpur').lat == null).toBe(true); // no coordinates stored
    expect(specializations.map((s) => [s.name, s.doctorCount])).toEqual([
      ['Orthodontics', 2], ['Endodontics', 1], ['General Dentistry', 2],
    ].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0])));
    expect(specializations.some((s) => /surgery/i.test(s.name))).toBe(false); // inactive doctor
  });

  it('limits specialties to the chosen city', async () => {
    const res = await request(app).get('/api/v1/public/featured-doctors/facets?city=pune');
    expect(res.body.data.specializations.map((s) => [s.name, s.doctorCount]).sort())
      .toEqual([['General Dentistry', 1], ['Orthodontics', 2]]);
  });
});
