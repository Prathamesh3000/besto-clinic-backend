'use strict';
jest.mock('../../src/models/platform/Clinic', () => ({}));
jest.mock('../../src/models/platform/ProvisioningStatus', () => ({}));
jest.mock('../../src/utils/razorpay', () => ({}));
const { normalizeEmailForDedupe: n } = require('../../src/modules/public/registration.service');

describe('normalizeEmailForDedupe', () => {
  it('trims, lowercases and strips +tag', () => {
    expect(n('  Foo+Bar@Example.com ')).toBe('foo@example.com');
  });
  it('strips dots only for gmail/googlemail', () => {
    expect(n('J.o.e+x@gmail.com')).toBe('joe@gmail.com');
    expect(n('j.o.e@googlemail.com')).toBe('joe@gmail.com');
    expect(n('j.o.e@corp.com')).toBe('j.o.e@corp.com');
  });
});
