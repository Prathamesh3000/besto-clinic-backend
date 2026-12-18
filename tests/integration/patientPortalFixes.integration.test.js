'use strict';

const mongoose = require('mongoose');
const { seedTestTenant } = require('../helpers/tenant');
const { getTenantConnection } = require('../../src/db/tenantConnectionManager');
const service = require('../../src/modules/patientPortal/patientPortal.service');

const USER = new mongoose.Types.ObjectId();
const oid = () => new mongoose.Types.ObjectId();

describe('patientPortal service fixes (real database)', () => {
  let slug;
  let conn;

  beforeEach(async () => {
    slug = await seedTestTenant();
    conn = await getTenantConnection(slug);
  });

  describe('listAvailableDoctors department matching', () => {
    it('matches same-named departments of other branches and legacy specialization', async () => {
      const Department = conn.model('Department');
      const User = conn.model('User');
      const b1 = oid(); const b2 = oid();
      const d1 = await Department.create({ name: 'Orthodontics', code: 'ORT', branch: b1 });
      const d2 = await Department.create({ name: 'orthodontics', code: 'ORT', branch: b2 });
      const other = await Department.create({ name: 'Surgery', code: 'SUR', branch: b1 });
      const mk = (name, extra) => User.create({
        name, email: `${name.replace(/\s/g, '')}@x.com`, password: 'password123', role: 'doctor', ...extra,
      });
      await mk('Doc Direct', { department: d1._id });
      await mk('Doc OtherBranch', { department: d2._id });
      await mk('Doc Legacy', { specialization: 'Orthodontics' });
      await mk('Doc Surgeon', { department: other._id });
      await mk('Doc Inactive', { department: d1._id, isActive: false });

      const res = await service.listAvailableDoctors({ department: String(d1._id) }, slug);
      expect(res.items.map((d) => d.name).sort()).toEqual(['Doc Direct', 'Doc Legacy', 'Doc OtherBranch']);
      expect(res.total).toBe(3);
    });
  });

  describe('dashboard nextAppointment', () => {
    it('ignores soft-deleted appointments', async () => {
      const Patient = conn.model('Patient');
      const Appointment = conn.model('Appointment');
      const patient = await Patient.create({ name: 'P', phone: '9999999999', user: USER });
      const future = new Date(Date.now() + 5 * 86400000);
      await Appointment.create({
        patient: patient._id, doctor: oid(), scheduledAt: future, status: 'confirmed', deletedAt: new Date(),
      });
      const dash = await service.getPortalDashboard(String(patient._id), USER, slug);
      expect(dash.nextAppointment).toBeNull();
      expect(dash.upcomingAppointments).toBe(0);
    });
  });
});
