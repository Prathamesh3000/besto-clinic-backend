'use strict';

const { TRIAL_READONLY_GRACE_DAYS } = require('../config/constants');

const DAY_MS = 24 * 60 * 60 * 1000;

/** Instant at which a trial ending at `trialEnd` becomes fully locked. */
function trialLockAt(trialEnd) {
  if (!trialEnd) return null;
  return new Date(new Date(trialEnd).getTime() + TRIAL_READONLY_GRACE_DAYS * DAY_MS);
}

/**
 * Classify a subscription against the trial read-only window.
 *   'active'   — not a trial, or trial still running (now <= trialEnd)
 *   'readonly' — trial ended, inside grace (trialEnd < now < trialEnd + grace)
 *   'locked'   — trial past grace (now >= trialEnd + grace); same instant the cron cancels
 */
function classifyTrial({ status, trialEnd, now = new Date() }) {
  if (status !== 'trial' || !trialEnd) return 'active';
  const t = now.getTime();
  const end = new Date(trialEnd).getTime();
  if (t <= end) return 'active';
  if (t < trialLockAt(trialEnd).getTime()) return 'readonly';
  return 'locked';
}

module.exports = { classifyTrial, trialLockAt, DAY_MS };
