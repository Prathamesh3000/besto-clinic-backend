'use strict';

const { classifyTrial, trialLockAt, DAY_MS } = require('../../src/utils/trialWindow');

describe('trial read-only window', () => {
  const end = new Date('2026-01-15T00:00:00.000Z');
  const lock = new Date(end.getTime() + 3 * DAY_MS);
  const at = (d) => classifyTrial({ status: 'trial', trialEnd: end, now: d });

  it('lockAt is trialEnd + 3 days', () => {
    expect(trialLockAt(end).toISOString()).toBe(lock.toISOString());
    expect(trialLockAt(null)).toBeNull();
  });

  it('is active before and exactly at trialEnd', () => {
    expect(at(new Date(end.getTime() - 1))).toBe('active');
    expect(at(end)).toBe('active');
  });

  it('is read-only 1ms after trialEnd up to lockAt - 1ms', () => {
    expect(at(new Date(end.getTime() + 1))).toBe('readonly');
    expect(at(new Date(lock.getTime() - 1))).toBe('readonly');
  });

  it('is locked exactly at lockAt (same instant the cron cancels) and after', () => {
    expect(at(lock)).toBe('locked');
    expect(at(new Date(lock.getTime() + 1))).toBe('locked');
  });

  it('an extended trial moves the whole window', () => {
    const extended = new Date(end.getTime() + 7 * DAY_MS);
    const now = new Date(end.getTime() + 2 * DAY_MS);
    expect(classifyTrial({ status: 'trial', trialEnd: end, now })).toBe('readonly');
    expect(classifyTrial({ status: 'trial', trialEnd: extended, now })).toBe('active');
  });

  it('ignores non-trial statuses and trials with no end date', () => {
    const now = new Date(lock.getTime() + DAY_MS);
    expect(classifyTrial({ status: 'active', trialEnd: end, now })).toBe('active');
    expect(classifyTrial({ status: 'cancelled', trialEnd: end, now })).toBe('active');
    expect(classifyTrial({ status: 'trial', trialEnd: null, now })).toBe('active');
  });
});
