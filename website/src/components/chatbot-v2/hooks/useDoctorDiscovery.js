/**
 * useDoctorDiscovery - Message-based reducer for doctor discovery flow
 * Replicates architecture from old chatbot with location detection, city picker, specialty selection
 */

import { useReducer, useRef } from 'react';
import { fetchFeaturedDoctors, fetchDoctorFacets } from '../../../api/publicApi';

// Initial state
const initialState = {
  messages: [],
  locationDetected: false,
  cityName: null,
  selectedSpecialty: null,
};

// Reducer
function doctorDiscoveryReducer(state, action) {
  switch (action.type) {
    case 'SHOW_LOCATION_CARD':
      return {
        ...state,
        messages: [
          ...state.messages,
          {
            id: Date.now(),
            sender: 'bot',
            type: 'bot_location_card',
            timestamp: new Date(),
          },
        ],
      };

    case 'LOCATION_CHECKING':
      return {
        ...state,
        messages: state.messages.map((msg) =>
          msg.type === 'bot_location_card' ? { ...msg, consumed: true } : msg
        ).concat({
          id: Date.now(),
          sender: 'bot',
          type: 'bot_location_checking',
          text: 'Detecting your location...',
          timestamp: new Date(),
        }),
      };

    case 'LOCATION_DETECTED':
      return {
        ...state,
        locationDetected: true,
        cityName: action.cityName,
        messages: state.messages.filter((m) => m.type !== 'bot_location_checking').concat({
          id: Date.now(),
          sender: 'bot',
          type: 'bot_location_detected',
          // Phrased as "nearest" — this is the closest metro we know about, not
          // a claim about the user's actual town.
          text: `Great! Showing dentists near ${action.cityName}. What type of dentist are you looking for?`,
          timestamp: new Date(),
        }, {
          id: Date.now() + 1,
          sender: 'bot',
          type: 'bot_specializations',
          specs: action.specs,
          totalDoctors: action.totalDoctors,
          timestamp: new Date(),
        }),
      };

    case 'LOCATION_FAILED':
      return {
        ...state,
        messages: state.messages.filter((m) => m.type !== 'bot_location_checking').concat({
          id: Date.now(),
          sender: 'bot',
          type: 'bot_location_failed',
          text: 'Unable to detect location. No worries, you can select your city manually.',
          timestamp: new Date(),
        }),
      };

    case 'CHOOSE_CITY':
      return {
        ...state,
        messages: state.messages.map((msg) => (
          ['bot_location_card', 'bot_specializations', 'bot_city_picker'].includes(msg.type)
            ? { ...msg, consumed: true, superseded: true }
            : (msg.type === 'bot_clinic_doctors' ? { ...msg, superseded: true } : msg)
        )).concat({
          id: Date.now(),
          sender: 'bot',
          type: 'bot_city_picker',
          cities: action.cities,
          text: 'Please select your city:',
          timestamp: new Date(),
        }),
      };

    case 'CITY_SELECTED':
      return {
        ...state,
        cityName: action.cityName,
        messages: state.messages.map((msg) =>
          msg.type === 'bot_city_picker' ? { ...msg, consumed: true } : msg
        ).concat({
          id: Date.now(),
          sender: 'user',
          text: action.cityName,
          timestamp: new Date(),
        }, {
          id: Date.now() + 1,
          sender: 'bot',
          type: 'bot_specializations',
          specs: action.specs,
          totalDoctors: action.totalDoctors,
          text: `Great! What type of dentist are you looking for in ${action.cityName}?`,
          timestamp: new Date(),
        }),
      };

    case 'SPEC_CLICKED':
      return {
        ...state,
        selectedSpecialty: action.spec,
        messages: state.messages.map((msg) =>
          msg.type === 'bot_specializations' ? { ...msg, consumed: true } : msg
        ).concat({
          id: Date.now(),
          sender: 'user',
          text: action.spec || 'All specialties',
          timestamp: new Date(),
        }, {
          id: Date.now() + 1,
          sender: 'bot',
          type: 'bot_doctors_loading',
          text: action.spec
            ? `Searching for ${action.spec} specialists near ${action.cityName || 'you'}...`
            : `Finding dentists near ${action.cityName || 'you'}...`,
          timestamp: new Date(),
        }),
      };

    case 'DOCTORS_LOADED':
      return {
        ...state,
        messages: state.messages.filter((m) => m.type !== 'bot_doctors_loading')
          .map((m) => (m.type === 'bot_clinic_doctors' ? { ...m, superseded: true } : m))
          .concat({
          id: Date.now(),
          sender: 'bot',
          type: 'bot_clinic_doctors',
          clinics: action.clinics,
          specialty: action.spec,
          timestamp: new Date(),
        }),
      };

    case 'DOCTORS_LOAD_FAILED':
      return {
        ...state,
        messages: state.messages.filter((m) => m.type !== 'bot_doctors_loading').concat({
          id: Date.now(),
          sender: 'bot',
          type: 'bot_error',
          text: action.text || 'Sorry, unable to load doctors at the moment. Please try again.',
          timestamp: new Date(),
        }),
      };

    // Go back: put the specialty list in front of the user again (history stays above).
    case 'SHOW_SPECS':
      return {
        ...state,
        messages: state.messages.map((msg) => (
          msg.type === 'bot_specializations' || msg.type === 'bot_clinic_doctors'
            ? { ...msg, consumed: msg.type === 'bot_specializations' ? true : msg.consumed, superseded: true }
            : msg
        )).concat({
          id: Date.now(),
          sender: 'bot',
          type: 'bot_specializations',
          specs: action.specs,
          totalDoctors: action.totalDoctors,
          text: `What type of dentist are you looking for${action.cityName ? ` in ${action.cityName}` : ''}?`,
          timestamp: new Date(),
        }),
      };

    // Go back: close any open choice cards and show the first question again.
    case 'RESTART_LOCATION':
      return {
        ...state,
        messages: state.messages.map((msg) => (
          ['bot_city_picker', 'bot_specializations', 'bot_location_card'].includes(msg.type)
            ? { ...msg, consumed: true, superseded: true }
            : msg
        )).concat({
          id: Date.now(),
          sender: 'bot',
          type: 'bot_location_card',
          timestamp: new Date(),
        }),
      };

    default:
      return state;
  }
}

// Get user location via browser geolocation API
async function getUserLocation() {
  return new Promise((resolve, reject) => {
    if (!navigator.geolocation) {
      reject(new Error('Geolocation not supported'));
      return;
    }

    navigator.geolocation.getCurrentPosition(
      (position) => {
        resolve({
          lat: position.coords.latitude,
          lon: position.coords.longitude,
        });
      },
      (error) => {
        reject(error);
      },
      { timeout: 10000, enableHighAccuracy: true }
    );
  });
}

/**
 * Beyond this, "nearest city" stops being a useful description of where the
 * user is. Someone in a smaller town would otherwise be snapped to whichever
 * listed city happened to be closest and told "You're in Pune".
 */
const MAX_CITY_SNAP_KM = 100;

/** Great-circle distance in km. Euclidean maths on raw lat/lon degrees is wrong
 *  because a degree of longitude shrinks as you move away from the equator. */
function haversineKm(lat1, lon1, lat2, lon2) {
  const R = 6371;
  const toRad = (d) => (d * Math.PI) / 180;
  const dLat = toRad(lat2 - lat1);
  const dLon = toRad(lon2 - lon1);
  const a = Math.sin(dLat / 2) ** 2
    + Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLon / 2) ** 2;
  return 2 * R * Math.asin(Math.sqrt(a));
}

/**
 * Nearest city that actually has listed doctors (and a stored position).
 * @returns {{ city: object|null, distanceKm: number }} city is null when the
 *          closest one is too far away to describe the user's location.
 */
function findNearestCity(cities, lat, lon) {
  let nearest = null;
  let minDistance = Infinity;

  cities.forEach((c) => {
    if (c.lat == null || c.lon == null) return;
    const distance = haversineKm(lat, lon, c.lat, c.lon);
    if (distance < minDistance) {
      minDistance = distance;
      nearest = c;
    }
  });

  return {
    city: minDistance <= MAX_CITY_SNAP_KM ? nearest : null,
    distanceKm: minDistance,
  };
}

/** Group a flat doctor list into the clinic buckets the cards expect. */
function groupByClinic(items) {
  const order = [];
  const byClinic = {};
  items.forEach((d) => {
    if (!byClinic[d.clinicSlug]) {
      byClinic[d.clinicSlug] = {
        clinicName: d.clinicName,
        clinicSlug: d.clinicSlug,
        clinicCity: d.clinicCity,
        clinicLogo: d.clinicLogo || '',
        distanceKm: null,
        doctors: [],
      };
      order.push(d.clinicSlug);
    }
    byClinic[d.clinicSlug].doctors.push(d);
  });
  return order.map((slug) => byClinic[slug]);
}

export default function useDoctorDiscovery() {
  const [state, dispatch] = useReducer(doctorDiscoveryReducer, initialState);
  const locationRef = useRef(null);
  const detectedCityRef = useRef(null);
  const initializedRef = useRef(false);
  const citiesRef = useRef([]);

  // Cities and specialties come from the doctors actually listed in the app.
  const loadCities = async () => {
    const res = await fetchDoctorFacets();
    citiesRef.current = res.data?.cities || [];
    return citiesRef.current;
  };

  const loadSpecs = async (cityName) => {
    const res = await fetchDoctorFacets(cityName);
    return res.data?.specializations || [];
  };

  // Initialize flow - show location card (only once)
  const startDiscovery = () => {
    if (initializedRef.current) return;
    initializedRef.current = true;
    dispatch({ type: 'SHOW_LOCATION_CARD' });
    loadCities().catch(() => {});
  };

  const showCityPicker = async () => {
    try {
      const cities = citiesRef.current.length ? citiesRef.current : await loadCities();
      if (!cities.length) {
        dispatch({ type: 'DOCTORS_LOAD_FAILED', text: 'No dentists are listed yet. Please check back soon.' });
        return;
      }
      dispatch({ type: 'CHOOSE_CITY', cities });
    } catch (error) {
      console.error('Loading cities failed:', error);
      dispatch({ type: 'DOCTORS_LOAD_FAILED' });
    }
  };

  const showSpecialties = async (city, actionType) => {
    try {
      const specs = await loadSpecs(city.city);
      dispatch({ type: actionType, cityName: city.city, specs, totalDoctors: city.doctorCount });
    } catch (error) {
      console.error('Loading specialties failed:', error);
      dispatch({ type: 'DOCTORS_LOAD_FAILED' });
    }
  };

  // Handle location permission response
  const handleLocationPermission = async (choice) => {
    if (choice === 'allow') {
      dispatch({ type: 'LOCATION_CHECKING' });

      try {
        const loc = await getUserLocation();
        locationRef.current = loc;

        const cities = citiesRef.current.length ? citiesRef.current : await loadCities();
        const { city } = findNearestCity(cities, loc.lat, loc.lon);
        if (!city) {
          // None of our cities is close enough — ask rather than guess wrong.
          dispatch({ type: 'LOCATION_FAILED' });
          setTimeout(() => showCityPicker(), 1200);
          return;
        }
        detectedCityRef.current = city.city;

        await showSpecialties(city, 'LOCATION_DETECTED');
      } catch (error) {
        console.error('Location detection failed:', error);
        dispatch({ type: 'LOCATION_FAILED' });
        // Auto-show city picker after failure
        setTimeout(() => showCityPicker(), 1500);
      }
    } else {
      // User denied location - show city picker
      showCityPicker();
    }
  };

  // Handle manual city selection
  const handleCitySelect = (city) => {
    detectedCityRef.current = city.city;
    locationRef.current = city.lat != null && city.lon != null ? { lat: city.lat, lon: city.lon } : null;
    showSpecialties(city, 'CITY_SELECTED');
  };

  // Handle specialty selection (spec = null means every specialty)
  const selectSpecialization = async (spec) => {
    dispatch({ type: 'SPEC_CLICKED', spec, cityName: detectedCityRef.current });

    try {
      const params = { limit: 50 };
      if (spec) params.specialization = spec;
      if (detectedCityRef.current) params.city = detectedCityRef.current;

      // Add location params if available
      if (locationRef.current) {
        params.lat = locationRef.current.lat;
        params.lon = locationRef.current.lon;
      }

      const res = await fetchFeaturedDoctors(params);
      const data = res.data || [];
      // Geo and specialty searches come back grouped by clinic; a plain city listing is flat.
      const clinics = data.length && !data[0].doctors ? groupByClinic(data) : data;

      dispatch({ type: 'DOCTORS_LOADED', clinics, spec });
    } catch (error) {
      console.error('Doctor search failed:', error);
      dispatch({ type: 'DOCTORS_LOAD_FAILED' });
    }
  };

  // Back: show the specialties for the current city again.
  const changeSpecialty = async () => {
    const cityName = detectedCityRef.current;
    const city = citiesRef.current.find((c) => c.city === cityName);
    try {
      const specs = await loadSpecs(cityName);
      dispatch({ type: 'SHOW_SPECS', specs, cityName, totalDoctors: city?.doctorCount });
    } catch (error) {
      console.error('Loading specialties failed:', error);
      dispatch({ type: 'DOCTORS_LOAD_FAILED' });
    }
  };

  // Back: choose a different city.
  const changeCity = () => showCityPicker();

  // Back to the very first question (location or city).
  const startOver = () => {
    detectedCityRef.current = null;
    locationRef.current = null;
    dispatch({ type: 'RESTART_LOCATION' });
  };

  // Handle doctor selection - navigate to doctor profile page
  const bookDoctor = (clinic, doctor) => {
    const url = clinic.clinicSlug
      ? `/clinic/${clinic.clinicSlug}/doctor/${doctor._id}`
      : `/browse?tab=doctors&q=${encodeURIComponent(doctor.name)}`;
    window.open(url, '_blank');
  };

  return {
    messages: state.messages,
    cityName: state.cityName,
    selectedSpecialty: state.selectedSpecialty,
    startDiscovery,
    handleLocationPermission,
    handleCitySelect,
    selectSpecialization,
    changeSpecialty,
    changeCity,
    startOver,
    bookDoctor,
  };
}
