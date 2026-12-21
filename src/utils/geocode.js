'use strict';

/**
 * Forward geocoding via OpenStreetMap Nominatim (same provider as the public
 * geocode-search endpoint). Best-effort: never throws, returns null on any failure
 * so callers can fall back to manual coordinates.
 */

const logger = require('./logger');

const NOMINATIM_UA = 'BestoClinic/1.0 (clinic-discovery)';

/** True when a GeoJSON point holds real coordinates (not the unset [0,0] default). */
function hasCoordinates(location) {
  const c = location && location.coordinates;
  return Array.isArray(c) && c.length === 2 && (c[0] !== 0 || c[1] !== 0);
}

/**
 * @param {string} query free-text address
 * @returns {Promise<{lat:number, lon:number}|null>}
 */
async function forwardGeocode(query, { timeoutMs = 5000 } = {}) {
  const q = (query || '').trim();
  if (q.length < 2) return null;

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const url = `https://nominatim.openstreetmap.org/search?q=${encodeURIComponent(q)}&format=json&limit=1&countrycodes=in`;
    const res = await fetch(url, { headers: { 'User-Agent': NOMINATIM_UA }, signal: controller.signal });
    if (!res.ok) return null;
    const [first] = await res.json();
    if (!first) return null;
    const lat = parseFloat(first.lat);
    const lon = parseFloat(first.lon);
    return Number.isFinite(lat) && Number.isFinite(lon) ? { lat, lon } : null;
  } catch (err) {
    logger.warn('Geocode failed for "%s": %s', q, err.message);
    return null;
  } finally {
    clearTimeout(timer);
  }
}

/** Geocode an address object, trying the full address first and then city + state. */
async function geocodeAddress(address = {}) {
  // Country alone would resolve to the middle of India — need something more specific.
  if (!address.street && !address.city && !address.zipCode) return null;
  const country = address.country && address.country !== 'IN' ? address.country : 'India';
  const full = [address.street, address.city, address.state, address.zipCode, country].filter(Boolean).join(', ');
  const coarse = [address.city, address.state, country].filter(Boolean).join(', ');
  return (await forwardGeocode(full)) || (coarse && coarse !== full ? forwardGeocode(coarse) : null);
}

module.exports = { forwardGeocode, geocodeAddress, hasCoordinates };
