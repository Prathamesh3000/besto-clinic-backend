import { useState, useEffect, useCallback, useRef } from 'react';
import { useNavigate } from 'react-router-dom';
import {
  getAnalyticsSummary, getRevenueTrends, getAppointmentTrends,
  getDoctorPerformance, getPatientGrowth,
  getCurrentQueue, getLowStockItems, getExpiringItems,
  listAppointments, listBranches, getDashboardConfig,
} from '../../api';
import { useSafeTenantAuth } from '../../../hooks/useSafeAuth';
import { Plus, SlidersHorizontal } from 'lucide-react';

import DashStatCards from './DashStatCards';
import RevenueChart from './RevenueChart';
import AppointmentBreakdown from './AppointmentBreakdown';
import TodayTimeline from './TodayTimeline';
import LiveQueueMonitor from './LiveQueueMonitor';
import DoctorLeaderboard from './DoctorLeaderboard';
import QuickActionsRow from './QuickActionsRow';
import AlertsPanel from './AlertsPanel';
import NewPatientsPanel from './NewPatientsPanel';
import PanelError from './PanelError';
import DashboardCustomizer from './DashboardCustomizer';
import EmergencyIndicator from '../../components/EmergencyIndicator';
import { emergencyBus } from '../../../lib/socket';

/* ─── Helpers ──────────────────────────────────── */
const formatCurrency = (n) => '₹' + (n || 0).toLocaleString('en-IN');

function getGreeting() {
  const h = new Date().getHours();
  if (h < 12) return 'Good morning';
  if (h < 17) return 'Good afternoon';
  return 'Good evening';
}

// Local calendar date (YYYY-MM-DD). toISOString() is UTC and gives *yesterday*
// for IST users before 05:30, so build the string from local parts instead.
function toISODate(d) {
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

function unwrap(result) {
  if (result.status === 'fulfilled') {
    const v = result.value;
    return v?.data ?? v;
  }
  return null;
}

const idOf = (b) => b?._id || b?.id;
const ALL = 'all';

/* ─── Widget layout ────────────────────────────── */
const DEFAULT_WIDGETS = [
  { key: 'stats', label: 'Key stats', description: 'Summary cards with trends', visible: true },
  { key: 'newPatients', label: 'New patients', description: 'New patient KPIs', visible: true },
  { key: 'revenue', label: 'Revenue', description: 'Revenue trend chart', visible: true },
  { key: 'appointments', label: 'Appointments', description: 'Appointment status breakdown', visible: true },
  { key: 'schedule', label: "Today's schedule", description: "Today's appointment timeline", visible: true },
  { key: 'queue', label: 'Live queue', description: 'Patients currently waiting', visible: true },
  { key: 'doctors', label: 'Doctor performance', description: 'Doctor leaderboard', visible: true },
  { key: 'quickActions', label: 'Quick actions', description: 'Shortcuts and registration QR code', visible: true },
  { key: 'alerts', label: 'Inventory alerts', description: 'Low stock and expiring items', visible: true },
];
const WIDGET_SPAN = { revenue: 7, appointments: 5, schedule: 7, queue: 5 };
const SPAN_CLASS = {
  1: 'lg:col-span-1', 2: 'lg:col-span-2', 3: 'lg:col-span-3', 4: 'lg:col-span-4',
  5: 'lg:col-span-5', 6: 'lg:col-span-6', 7: 'lg:col-span-7', 8: 'lg:col-span-8',
  9: 'lg:col-span-9', 10: 'lg:col-span-10', 11: 'lg:col-span-11', 12: 'lg:col-span-12',
};

// Keep only known keys (server order); append any the server omitted as visible.
function normalizeWidgets(list) {
  if (!Array.isArray(list)) return DEFAULT_WIDGETS;
  const byKey = Object.fromEntries(DEFAULT_WIDGETS.map((w) => [w.key, w]));
  const seen = new Set();
  const out = [];
  for (const w of list) {
    if (!byKey[w?.key] || seen.has(w.key)) continue;
    seen.add(w.key);
    out.push({ ...byKey[w.key], ...w, label: w.label || byKey[w.key].label, visible: w.visible !== false });
  }
  DEFAULT_WIDGETS.forEach((w) => { if (!seen.has(w.key)) out.push(w); });
  return out;
}

// Greedy rows (<= 12 cols); an under-filled row is stretched so it has no hole.
function buildRows(widgets) {
  const rows = [];
  let cur = [];
  let total = 0;
  for (const w of widgets) {
    if (!w.visible) continue;
    const span = WIDGET_SPAN[w.key] || 12;
    if (total + span > 12) { rows.push(cur); cur = []; total = 0; }
    cur.push({ key: w.key, span });
    total += span;
  }
  if (cur.length) rows.push(cur);
  return rows.map((row) => {
    const extra = 12 - row.reduce((a, c) => a + c.span, 0);
    if (extra <= 0) return row;
    const share = Math.floor(extra / row.length);
    let rem = extra - share * row.length;
    return row.map((c) => {
      const add = share + (rem > 0 ? 1 : 0);
      if (rem > 0) rem -= 1;
      return { ...c, span: c.span + add };
    });
  });
}

/* ─── Main Dashboard ───────────────────────────── */
export default function Dashboard() {
  const navigate = useNavigate();
  const { user, hasPermission } = useSafeTenantAuth();
  // Same gate as the Settings / Patient Form nav items (TenantLayout): clinic:update.
  const canCustomize = typeof hasPermission === 'function' && hasPermission('clinic:update');

  // Widget layout: fails soft to the built-in default (all visible) on error / older backend.
  const [widgets, setWidgets] = useState(DEFAULT_WIDGETS);
  const [customizeOpen, setCustomizeOpen] = useState(false);
  useEffect(() => {
    let cancelled = false;
    getDashboardConfig()
      .then((res) => { if (!cancelled && Array.isArray(res?.data?.widgets)) setWidgets(normalizeWidgets(res.data.widgets)); })
      .catch(() => { /* keep defaults */ });
    return () => { cancelled = true; };
  }, []);

  // Section data
  const [summary, setSummary] = useState(null);
  const [revenueTrends, setRevenueTrends] = useState(null);
  const [revenuePeriod, setRevenuePeriod] = useState('monthly');
  const [appointmentTrends, setAppointmentTrends] = useState(null);
  const [apptPeriod, setApptPeriod] = useState('this_month');
  const [todayAppts, setTodayAppts] = useState(null);
  const [queue, setQueue] = useState(null);
  const [doctors, setDoctors] = useState(null);
  const [lowStock, setLowStock] = useState(null);
  const [expiring, setExpiring] = useState(null);
  const [sparklines, setSparklines] = useState({});
  const [emergencyCount, setEmergencyCount] = useState(0);
  const [branches, setBranches] = useState([]);
  const [branchSel, setBranchSel] = useState(ALL); // 'all' or a branch id

  // Per-section failure flags (a failed request must not look like "no data")
  const [errors, setErrors] = useState({});
  const setErr = useCallback((key, val) => setErrors((e) => (e[key] === val ? e : { ...e, [key]: val })), []);

  // Loading flags
  const [initialLoad, setInitialLoad] = useState(true);
  const [revenueLoading, setRevenueLoading] = useState(false);
  const [apptLoading, setApptLoading] = useState(false);

  // Date ranges (local calendar dates)
  const now = new Date();
  const today = toISODate(now);
  const monthStart = toISODate(new Date(now.getFullYear(), now.getMonth(), 1));
  const sixMonthsAgo = toISODate(new Date(now.getFullYear(), now.getMonth() - 6, 1));
  const fourteenDaysAgo = toISODate(new Date(Date.now() - 14 * 24 * 60 * 60 * 1000));

  /* ─── Section loaders ────────────────────────── */
  // Today's schedule: filtered on the server for today (and branch) so a busy day
  // can't be truncated by a "latest 20" window.
  // Request counters: a slow response for a previous branch must not overwrite the current one.
  const todayReq = useRef(0);
  const queueReq = useRef(0);

  const loadToday = useCallback(async (sel) => {
    const myReq = ++todayReq.current;
    const params = { from: today, to: today, limit: 100, sort: 'scheduledAt' };
    if (sel && sel !== ALL) params.branch = sel;
    try {
      const res = await listAppointments(params);
      if (myReq !== todayReq.current) return;
      const d = res?.data ?? res;
      setTodayAppts(d?.items || d?.appointments || (Array.isArray(d) ? d : []));
      setErr('today', false);
    } catch {
      if (myReq === todayReq.current) setErr('today', true);
    }
  }, [today, setErr]);

  // Queue: one branch, or every branch merged for "All branches".
  const loadQueue = useCallback(async (sel, list) => {
    const myReq = ++queueReq.current;
    const ids = sel && sel !== ALL ? [sel] : list.map(idOf).filter(Boolean);
    if (ids.length === 0) { setQueue([]); setErr('queue', false); return; }
    const results = await Promise.allSettled(ids.map((id) => getCurrentQueue({ branch: id })));
    if (myReq !== queueReq.current) return;
    if (results.every((r) => r.status === 'rejected')) { setErr('queue', true); return; }
    const merged = results.flatMap((r) => {
      const d = unwrap(r);
      return Array.isArray(d) ? d : d?.data || [];
    });
    setQueue(merged);
    setErr('queue', false);
  }, [setErr]);

  const loadSummary = useCallback(async () => {
    const r = await Promise.allSettled([getAnalyticsSummary()]);
    const d = unwrap(r[0]);
    setSummary(d);
    setErr('summary', !d);
  }, [setErr]);

  const loadRevenue = useCallback(async () => {
    const r = await Promise.allSettled([getRevenueTrends({ period: 'monthly', startDate: sixMonthsAgo, endDate: today })]);
    const d = unwrap(r[0]);
    setRevenueTrends(d);
    setErr('revenue', !d);
  }, [sixMonthsAgo, today, setErr]);

  const loadApptTrends = useCallback(async () => {
    const r = await Promise.allSettled([getAppointmentTrends({ period: 'monthly', startDate: monthStart, endDate: today })]);
    const d = unwrap(r[0]);
    setAppointmentTrends(d);
    setErr('apptTrends', !d);
  }, [monthStart, today, setErr]);

  const loadDoctors = useCallback(async () => {
    const r = await Promise.allSettled([getDoctorPerformance({ startDate: monthStart, endDate: today })]);
    const d = unwrap(r[0]);
    setDoctors(d ? (d.doctors || (Array.isArray(d) ? d : [])) : null);
    setErr('doctors', !d);
  }, [monthStart, today, setErr]);

  const loadStock = useCallback(async () => {
    const r = await Promise.allSettled([getLowStockItems(), getExpiringItems({ days: 30 })]);
    const low = unwrap(r[0]);
    const exp = unwrap(r[1]);
    setLowStock(Array.isArray(low) ? low : low?.data || []);
    setExpiring(Array.isArray(exp) ? exp : exp?.data || []);
    // Any failed list means "healthy" can't be claimed, so surface the error + retry.
    setErr('stock', r.some((x) => x.status === 'rejected'));
  }, [setErr]);

  /* ─── Initial data fetch ─────────────────────── */
  useEffect(() => {
    let cancelled = false;

    async function fetchAll() {
      let list = [];
      try {
        const brRes = await listBranches();
        list = brRes?.data?.branches || brRes?.data || brRes?.branches || (Array.isArray(brRes) ? brRes : []);
        if (!cancelled) setBranches(list);
      } catch { /* continue: queue falls back to empty */ }

      await Promise.all([
        loadSummary(), loadRevenue(), loadApptTrends(), loadDoctors(), loadStock(),
        loadToday(ALL), loadQueue(ALL, list),
      ]);
      if (cancelled) return;
      setInitialLoad(false);

      // Sparklines (secondary priority)
      const sparkResults = await Promise.allSettled([
        getRevenueTrends({ period: 'daily', startDate: fourteenDaysAgo, endDate: today }),
        getAppointmentTrends({ period: 'daily', startDate: fourteenDaysAgo, endDate: today }),
        getPatientGrowth({ period: 'daily', startDate: fourteenDaysAgo, endDate: today }),
      ]);
      if (cancelled) return;
      const revSpark = unwrap(sparkResults[0]);
      const apptSpark = unwrap(sparkResults[1]);
      const patSpark = unwrap(sparkResults[2]);
      setSparklines({
        revenue: (revSpark?.dataPoints || []).map((d) => ({ value: d.total || 0 })),
        appointments: (apptSpark?.dataPoints || []).map((d) => ({ value: d.total || 0 })),
        patients: (patSpark?.dataPoints || []).map((d) => ({ value: d.cumulativeTotal || d.newPatients || 0 })),
        noshow: (apptSpark?.dataPoints || []).map((d) => ({ value: d.noShow || 0 })),
      });
    }

    fetchAll();
    return () => { cancelled = true; };
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  /* ─── Branch switch: reload the branch-scoped panels ─ */
  const handleBranchChange = useCallback((sel) => {
    setBranchSel(sel);
    setTodayAppts(null);
    setQueue(null);
    loadToday(sel);
    loadQueue(sel, branches);
  }, [branches, loadToday, loadQueue]);

  /* ─── Revenue period change ──────────────────── */
  const handleRevenuePeriodChange = useCallback(async (period) => {
    setRevenuePeriod(period);
    setRevenueLoading(true);
    try {
      const res = await getRevenueTrends({ period, startDate: sixMonthsAgo, endDate: today });
      setRevenueTrends(res?.data ?? res);
      setErr('revenue', false);
    } catch {
      setErr('revenue', true); // don't show the old period's data under the new toggle
    }
    setRevenueLoading(false);
  }, [sixMonthsAgo, today, setErr]);

  /* ─── Appointment period change ─────────────── */
  const handleApptPeriodChange = useCallback(async (period) => {
    setApptPeriod(period);
    setApptLoading(true);
    try {
      const n = new Date();
      let start, end;
      if (period === 'prev_month') {
        start = toISODate(new Date(n.getFullYear(), n.getMonth() - 1, 1));
        end = toISODate(new Date(n.getFullYear(), n.getMonth(), 0)); // last day of prev month
      } else if (period === 'last_3') {
        start = toISODate(new Date(n.getFullYear(), n.getMonth() - 2, 1));
        end = toISODate(n);
      } else {
        start = toISODate(new Date(n.getFullYear(), n.getMonth(), 1));
        end = toISODate(n);
      }
      const res = await getAppointmentTrends({ period: 'monthly', startDate: start, endDate: end });
      setAppointmentTrends(res?.data ?? res);
      setErr('apptTrends', false);
    } catch {
      setErr('apptTrends', true);
    }
    setApptLoading(false);
  }, [setErr]);

  /* ─── Live refresh (every 60s): queue + today's schedule ─ */
  useEffect(() => {
    if (initialLoad) return undefined;
    const interval = setInterval(() => {
      if (document.hidden) return;
      loadQueue(branchSel, branches);
      loadToday(branchSel);
    }, 60_000);
    return () => clearInterval(interval);
  }, [initialLoad, branchSel, branches, loadQueue, loadToday]);

  /* ─── Emergency socket listeners ─────────────── */
  useEffect(() => {
    const off = emergencyBus.on((event, payload) => {
      if (event === 'emergency:new') {
        setEmergencyCount((prev) => prev + 1);
      } else if (['emergency:accepted', 'emergency:cancelled', 'emergency:ended'].includes(event)) {
        setEmergencyCount((prev) => Math.max(0, prev - 1));
      }
    });
    return off;
  }, []);

  /* ─── Render ─────────────────────────────────── */
  const greeting = getGreeting();
  const displayName = user?.name || 'Admin';
  const todayApptCount = branchSel !== ALL && todayAppts
    ? todayAppts.length
    : (summary?.appointments?.today ?? todayAppts?.length ?? '—');
  const revenueCollected = summary?.revenue?.thisMonth;

  const layoutRows = buildRows(widgets);
  const renderWidget = (key) => {
    switch (key) {
      case 'stats':
        return errors.summary && !summary ? (
          <PanelError message="Couldn't load the summary figures" onRetry={loadSummary} />
        ) : (
          <DashStatCards summary={summary} sparklines={sparklines} />
        );
      case 'newPatients':
        return <NewPatientsPanel />;
      case 'revenue':
        return (
          <RevenueChart
            data={revenueLoading ? null : revenueTrends}
            activePeriod={revenuePeriod}
            onPeriodChange={handleRevenuePeriodChange}
            error={errors.revenue}
            onRetry={() => handleRevenuePeriodChange(revenuePeriod)}
          />
        );
      case 'appointments':
        return (
          <AppointmentBreakdown
            data={appointmentTrends}
            loading={apptLoading}
            activePeriod={apptPeriod}
            onPeriodChange={handleApptPeriodChange}
            error={errors.apptTrends}
            onRetry={() => handleApptPeriodChange(apptPeriod)}
          />
        );
      case 'schedule':
        return (
          <TodayTimeline
            appointments={todayAppts}
            loading={initialLoad || (todayAppts === null && !errors.today)}
            error={errors.today}
            onRetry={() => loadToday(branchSel)}
          />
        );
      case 'queue':
        return (
          <LiveQueueMonitor
            queue={queue}
            loading={initialLoad || (queue === null && !errors.queue)}
            error={errors.queue}
            onRetry={() => loadQueue(branchSel, branches)}
          />
        );
      case 'doctors':
        return <DoctorLeaderboard doctors={doctors} loading={initialLoad} error={errors.doctors} onRetry={loadDoctors} />;
      case 'quickActions':
        return <QuickActionsRow />;
      case 'alerts':
        return <AlertsPanel lowStock={lowStock} expiring={expiring} loading={initialLoad} error={errors.stock} onRetry={loadStock} />;
      default:
        return null;
    }
  };

  return (
    <div className="max-w-[1280px] mx-auto w-full space-y-6">

      {/* ── Row 0: Greeting + Context ─────────────── */}
      <div
        className="flex flex-col sm:flex-row sm:items-end sm:justify-between gap-4 animate-[fadeUp_0.4s_ease-out_both]"
      >
        <div>
          <h1 className="text-2xl font-semibold font-display text-neutral-900">
            {greeting}, {displayName}
          </h1>
          <p className="text-sm text-neutral-600 mt-1">
            {now.toLocaleDateString('en-IN', { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' })}
            {!initialLoad && (
              <>
                {' · '}{todayApptCount} appointment{todayApptCount !== 1 ? 's' : ''} today
                {revenueCollected ? ` · ${formatCurrency(revenueCollected)} this month` : ''}
              </>
            )}
          </p>
        </div>

        <div className="flex flex-wrap gap-3">
          {branches.length > 1 && (
            <select
              value={branchSel}
              onChange={(e) => handleBranchChange(e.target.value)}
              aria-label="Branch for today's schedule and queue"
              className="h-11 px-3 text-sm font-medium bg-white text-neutral-700 border border-neutral-200 rounded-lg hover:border-neutral-300 focus:outline-none focus:ring-2 focus:ring-primary-200"
            >
              <option value={ALL}>All branches</option>
              {branches.map((b) => (
                <option key={idOf(b)} value={idOf(b)}>{b.name}</option>
              ))}
            </select>
          )}
          {canCustomize && (
            <button
              onClick={() => setCustomizeOpen(true)}
              className="h-11 px-4 text-sm font-medium bg-white text-neutral-700 border border-neutral-200 rounded-lg hover:bg-neutral-50 hover:border-neutral-300 transition-all duration-200 flex items-center gap-2"
            >
              <SlidersHorizontal className="h-4 w-4" /> Customize
            </button>
          )}
          <button
            onClick={() => navigate('/clinic/appointments')}
            className="h-11 px-5 text-sm font-semibold bg-primary-600 text-white rounded-lg hover:bg-primary-700 shadow-[var(--shadow-sm)] hover:shadow-[var(--shadow-md)] transition-all duration-200 flex items-center gap-2"
          >
            <Plus className="h-4 w-4" /> New Appointment
          </button>
          <button
            onClick={() => navigate('/clinic/patients')}
            className="h-11 px-4 text-sm font-medium bg-white text-primary-700 border border-primary-200 rounded-lg hover:bg-primary-50 hover:border-primary-300 transition-all duration-200"
          >
            View Patients
          </button>
        </div>
      </div>

      {/* ── Row 1.5: Emergency Indicator ──────────── */}
      {emergencyCount > 0 && (
        <div
          className="animate-[fadeUp_0.4s_ease-out_both]"
          style={{ animationDelay: '200ms' }}
        >
          <EmergencyIndicator
            variant="list"
            role="admin"
            limit={5}
          />
        </div>
      )}

      {/* Configurable widgets (order + visibility from /dashboard-config) */}
      {layoutRows.map((row, ri) => (
        <div
          key={ri}
          className="grid grid-cols-1 lg:grid-cols-12 gap-4 animate-[fadeUp_0.4s_ease-out_both]"
          style={{ animationDelay: `${Math.min(200 + ri * 50, 500)}ms` }}
        >
          {row.map(({ key, span }) => (
            <div key={key} className={`min-w-0 ${SPAN_CLASS[span]}`}>{renderWidget(key)}</div>
          ))}
        </div>
      ))}

      {canCustomize && (
        <DashboardCustomizer
          open={customizeOpen}
          onClose={() => setCustomizeOpen(false)}
          widgets={widgets}
          onSaved={(list) => setWidgets(normalizeWidgets(list))}
        />
      )}
    </div>
  );
}
