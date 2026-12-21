'use strict';

/**
 * Keep a clinic's map position filled in, so "dentists near me" can rank it.
 *
 * Clinics are created with an address but no coordinates. This looks the address up
 * (OpenStreetMap, best effort) once, stores it on the Clinic, and copies it onto the
 * clinic's public doctor-directory entries. It never throws: a failed lookup just
 * leaves the clinic without a position, exactly as before.
 */

const Clinic = require('../models/platform/Clinic');
const FeaturedDoctor = require('../models/platform/FeaturedDoctor');
const { geocodeAddress, hasCoordinates } = require('../utils/geocode');
const logger = require('../utils/logger');

/**
 * @param {object} clinic  Clinic document or lean object (needs _id, address, location)
 * @returns {Promise<{lat:number, lon:number}|null>} the stored position, or null if none
 */
async function ensureClinicCoordinates(clinic) {
  try {
    if (!clinic) return null;
    if (hasCoordinates(clinic.location)) {
      const [lon, lat] = clinic.location.coordinates;
      return { lat, lon };
    }

    const found = await geocodeAddress(clinic.address || {});
    if (!found) return null;

    const location = { type: 'Point', coordinates: [found.lon, found.lat] };
    await Clinic.updateOne({ _id: clinic._id }, { $set: { location } });
    await FeaturedDoctor.updateMany({ clinicId: clinic._id }, { $set: { location } });
    // Reflect it on the object the caller is holding.
    clinic.location = location;
    return found;
  } catch (err) {
    logger.warn('Could not set clinic coordinates for %s: %s', clinic?.slug || clinic?._id, err.message);
    return null;
  }
}

module.exports = { ensureClinicCoordinates };
