'use strict';

const { doctorLabel, formatClinicDateTime, formatClinicDate, formatClinicTime } = require('../../src/utils/messageFormat');
const { clinicNowFakeUtc } = require('../../src/utils/clinicTime');

describe('doctorLabel', () => {
  it('adds Dr. only when missing', () => {
    expect(doctorLabel('Asha Rao')).toBe('Dr. Asha Rao');
    expect(doctorLabel('Dr. Asha Rao')).toBe('Dr. Asha Rao');
    expect(doctorLabel('dr Asha')).toBe('dr Asha');
    expect(doctorLabel('Drew Cole')).toBe('Dr. Drew Cole');
  });
  it('handles empty with fallback', () => {
    expect(doctorLabel('')).toBe('Doctor');
    expect(doctorLabel(null, 'your doctor')).toBe('your doctor');
  });
});

describe('clinic date formatting (fake UTC)', () => {
  it('reads wall time with UTC getters', () => {
    expect(formatClinicDateTime('2026-12-15T10:30:00.000Z')).toBe('15 Dec 2026, 10:30 AM');
    expect(formatClinicDate('2026-12-15T23:30:00.000Z')).toBe('15 Dec 2026');
    expect(formatClinicTime('2026-12-15T15:05:00.000Z')).toBe('3:05 PM');
  });
  it('returns empty string for invalid input', () => {
    expect(formatClinicDateTime('nope')).toBe('');
  });
});

describe('clinicNowFakeUtc', () => {
  it('is real now shifted by +5:30', () => {
    const real = new Date('2026-12-15T20:00:00.000Z');
    expect(clinicNowFakeUtc(real).toISOString()).toBe('2026-12-16T01:30:00.000Z');
  });
});
