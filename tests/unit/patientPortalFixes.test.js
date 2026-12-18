'use strict';

const fs = require('fs');
const path = require('path');
const { updateProfileSchema } = require('../../src/modules/patientPortal/patientPortal.validator');

describe('patient profile phone validation', () => {
  const ok = (body) => updateProfileSchema.validate(body).error === undefined;

  it('accepts valid phone formats', () => {
    expect(ok({ phone: '+91 98765-43210' })).toBe(true);
    expect(ok({ phone: '9876543210' })).toBe(true);
    expect(ok({ emergencyContact: { phone: '(022) 2345 6789' } })).toBe(true);
  });

  it('allows empty emergency phone', () => {
    expect(ok({ emergencyContact: { phone: '' } })).toBe(true);
  });

  it('rejects junk and wrong lengths', () => {
    expect(ok({ phone: 'abc' })).toBe(false);
    expect(ok({ phone: '12345' })).toBe(false);
    expect(ok({ phone: '1'.repeat(16) })).toBe(false);
    expect(ok({ emergencyContact: { phone: 'abc' } })).toBe(false);
  });
});

describe('calendarDaysUntil (fake-UTC appointment day vs local today)', () => {
  // The helper is an ES module under website/; load it without a bundler.
  const src = fs.readFileSync(path.join(__dirname, '../../website/src/patient/utils/dayLabel.js'), 'utf8')
    .replace(/export function/g, 'function');
  // eslint-disable-next-line no-new-func
  const { calendarDaysUntil, daysUntilLabel } = new Function(`${src}; return { calendarDaysUntil, daysUntilLabel };`)();

  const now = new Date(2026, 11, 15, 22, 30); // local 15 Dec 22:30

  it('same wall date is today even when the wall time already passed', () => {
    expect(calendarDaysUntil('2026-12-15T09:00:00.000Z', now)).toBe(0);
    expect(daysUntilLabel('2026-12-15T09:00:00.000Z', now)).toBe('Today');
  });
  it('next calendar day is tomorrow, even a few hours away', () => {
    expect(daysUntilLabel('2026-12-16T00:30:00.000Z', now)).toBe('Tomorrow');
  });
  it('handles multiple days and past', () => {
    expect(daysUntilLabel('2026-12-19T10:00:00.000Z', now)).toBe('In 4 days');
    expect(calendarDaysUntil('2026-12-13T10:00:00.000Z', now)).toBe(-2);
  });
});
