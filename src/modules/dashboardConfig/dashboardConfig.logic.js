'use strict';

/** Pure (database-free) logic for the owner-dashboard layout. */

const WIDGET_CATALOGUE = [
  { key: 'stats', label: 'Key figures', description: 'Revenue, appointments, patients and no-show cards' },
  { key: 'newPatients', label: 'New patient registrations', description: "Digital registration forms received and how many are new" },
  { key: 'revenue', label: 'Revenue chart', description: "Revenue over time with a period switch" },
  { key: 'appointments', label: 'Appointment breakdown', description: "Completed, cancelled and no-show appointments" },
  { key: 'schedule', label: "Today's schedule", description: "Everyone booked in for today, in time order" },
  { key: 'queue', label: 'Live queue', description: "Patients waiting right now, across your branches" },
  { key: 'doctors', label: 'Doctor performance', description: "How each doctor is doing this month" },
  { key: 'quickActions', label: 'Quick actions & QR code', description: "Shortcuts and the QR code patients scan to register" },
  { key: 'alerts', label: 'Inventory alerts', description: "Low-stock and soon-to-expire inventory items" },
];

const CATALOGUE_KEYS = WIDGET_CATALOGUE.map((w) => w.key);
const BY_KEY = Object.fromEntries(WIDGET_CATALOGUE.map((w) => [w.key, w]));

const toWidget = (key, visible) => ({
  key, label: BY_KEY[key].label, description: BY_KEY[key].description, visible: !!visible,
});

/**
 * Merge saved widgets with the catalogue: drop unknown/duplicate saved keys,
 * append missing catalogue keys (visible) at the end. No saved => defaults.
 */
function mergeWidgets(saved) {
  const seen = new Set();
  const out = [];
  for (const w of Array.isArray(saved) ? saved : []) {
    if (!w || !BY_KEY[w.key] || seen.has(w.key)) continue;
    seen.add(w.key);
    out.push(toWidget(w.key, w.visible !== false));
  }
  for (const k of CATALOGUE_KEYS) if (!seen.has(k)) out.push(toWidget(k, true));
  return out;
}

/**
 * Validate a PUT body.
 * @returns {{ errors: {field:string,message:string}[], value: {key,visible}[]|null }}
 */
function validateWidgetsInput(input) {
  const errors = [];
  const raw = input && Array.isArray(input.widgets) ? input.widgets : null;
  if (!raw) return { errors: [{ field: 'widgets', message: 'widgets must be a list' }], value: null };

  const seen = new Set();
  const out = [];
  raw.forEach((w, i) => {
    const at = `widgets.${i}`;
    if (!w || typeof w !== 'object') return errors.push({ field: at, message: 'Invalid widget' });
    if (!BY_KEY[w.key]) return errors.push({ field: `${at}.key`, message: `Unknown widget "${w.key}"` });
    if (seen.has(w.key)) return errors.push({ field: `${at}.key`, message: `Duplicate widget "${w.key}"` });
    if (typeof w.visible !== 'boolean') {
      return errors.push({ field: `${at}.visible`, message: `visible must be true or false for "${w.key}"` });
    }
    seen.add(w.key);
    return out.push({ key: w.key, visible: w.visible });
  });
  if (errors.length) return { errors, value: null };

  for (const k of CATALOGUE_KEYS) if (!seen.has(k)) out.push({ key: k, visible: true });
  if (!out.some((w) => w.visible)) {
    return { errors: [{ field: 'widgets', message: 'At least one widget must stay visible' }], value: null };
  }
  return { errors, value: out };
}

module.exports = { WIDGET_CATALOGUE, CATALOGUE_KEYS, mergeWidgets, validateWidgetsInput };
