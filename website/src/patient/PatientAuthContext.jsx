import { createContext, useContext, useState, useEffect, useCallback } from 'react';
import { useTenantAuth } from '../tenant/TenantAuthContext';
import { getPatientProfiles } from './api';

const PatientContext = createContext(null);

export function PatientAuthProvider({ children }) {
  const { user, isAuthenticated } = useTenantAuth();
  const [patients, setPatients] = useState([]);
  const [activePatientId, setActivePatientId] = useState(
    () => localStorage.getItem('active_patient_id') || null,
  );
  const [loading, setLoading] = useState(true);

  // Load patient profiles when authenticated
  useEffect(() => {
    if (!isAuthenticated) {
      setLoading(false);
      return;
    }
    getPatientProfiles()
      .then((res) => {
        const list = res.data || [];
        setPatients(list);
        // Default to the signed-in user's own record (not a dependent) when no valid saved ID
        if (list.length > 0 && !list.find((p) => p._id === activePatientId)) {
          const uid = String(user?._id || user?.id || '');
          const own = uid ? list.find((p) => String(p.user?._id || p.user || '') === uid) : null;
          const firstId = (own || list[0])._id;
          setActivePatientId(firstId);
          localStorage.setItem('active_patient_id', firstId);
        }
      })
      .catch(() => setPatients([]))
      .finally(() => setLoading(false));
  }, [isAuthenticated]); // eslint-disable-line react-hooks/exhaustive-deps

  const switchPatient = useCallback((patientId) => {
    setActivePatientId(patientId);
    localStorage.setItem('active_patient_id', patientId);
  }, []);

  const uid = String(user?._id || user?.id || '');
  const ownPatient = uid ? patients.find((p) => String(p.user?._id || p.user || '') === uid) : null;
  const activePatient =
    patients.find((p) => p._id === activePatientId) || ownPatient || patients[0] || null;

  return (
    <PatientContext.Provider
      value={{
        patients,
        activePatient,
        activePatientId: activePatient?._id || null,
        switchPatient,
        loading,
        isGuardian: user?.role === 'guardian',
      }}
    >
      {children}
    </PatientContext.Provider>
  );
}

export function usePatientAuth() {
  const ctx = useContext(PatientContext);
  if (!ctx)
    throw new Error('usePatientAuth must be used within PatientAuthProvider');
  return ctx;
}
