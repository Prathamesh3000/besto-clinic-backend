'use strict';

const { resolveUrl, TENANT_CATEGORIES } = require('../../src/modules/globalSearch/globalSearch.service');

describe('globalSearch role-aware result URLs', () => {
  it('routes support_staff appointments to the dedicated page', () => {
    expect(resolveUrl(TENANT_CATEGORIES.appointments, 'support_staff')).toBe('/clinic/support-appointments');
  });

  it('keeps /clinic/patients for support_staff (no dedicated patients page)', () => {
    expect(resolveUrl(TENANT_CATEGORIES.patients, 'support_staff')).toBe('/clinic/patients');
  });

  it('uses dedicated pages for receptionist and doctor', () => {
    expect(resolveUrl(TENANT_CATEGORIES.patients, 'receptionist')).toBe('/clinic/receptionist-patients');
    expect(resolveUrl(TENANT_CATEGORIES.appointments, 'doctor')).toBe('/clinic/doctor-appointments');
  });

  it('keeps the default URL for admin and unknown roles', () => {
    expect(resolveUrl(TENANT_CATEGORIES.patients, 'clinic_admin')).toBe('/clinic/patients');
    expect(resolveUrl(TENANT_CATEGORIES.appointments, undefined)).toBe('/clinic/appointments');
    expect(resolveUrl(TENANT_CATEGORIES.branches, 'support_staff')).toBe('/clinic/branches');
  });
});
