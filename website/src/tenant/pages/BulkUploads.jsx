import { useState, useCallback, useEffect, useMemo } from 'react';
import {
  Upload, Stethoscope, UserCog, Users, Package, Download, ChevronDown, ChevronUp,
  CheckCircle2, Info, AlertCircle,
} from 'lucide-react';
import { bulkImportDoctors, bulkImportStaff, bulkImportPatients, bulkImportInventory, listRoles } from '../api';
import BulkUploadModal from '../components/BulkUploadModal';

/* ─── Design tokens (consistent with other pages) ─── */
const cardCls = 'bg-white rounded-2xl border border-neutral-200 shadow-[var(--shadow-sm)]';
const btnPrimary = 'px-5 py-2.5 text-sm font-semibold text-white rounded-lg bg-primary-600 hover:bg-primary-700 shadow-[var(--shadow-sm)] transition-all disabled:opacity-50';
const btnGhost = 'px-4 py-2.5 text-sm font-medium text-neutral-600 bg-neutral-100 rounded-lg hover:bg-neutral-200 transition';

/* ─── Base entity configurations ──────────────────── */
const BASE_ENTITIES = [
  {
    key: 'doctors',
    label: 'Doctors',
    icon: Stethoscope,
    color: 'text-blue-600',
    description: 'Import doctor profiles with credentials, specialization, and branch assignment.',
    importFn: bulkImportDoctors,
    columns: [
      { key: 'name', label: 'Name', required: true, minLength: 2, example: 'Dr. Priya Sharma' },
      { key: 'email', label: 'Email', required: true, example: 'priya@clinic.com' },
      { key: 'phone', label: 'Phone', example: '+91 9876543210' },
      { key: 'password', label: 'Password', required: true, example: 'Doctor@123' },
      { key: 'specialization', label: 'Specialization', example: 'Cardiology' },
      { key: 'licenseNumber', label: 'License Number', example: 'MH-12345' },
      { key: 'consultationFee', label: 'Consultation Fee', example: '500' },
      { key: 'branchCode', label: 'Branch Code', example: 'MAIN' },
    ],
  },
  {
    key: 'staff',
    label: 'Staff',
    icon: UserCog,
    color: 'text-purple-600',
    description: 'Import non-doctor staff members with roles and branch assignment.',
    importFn: bulkImportStaff,
    columns: [
      { key: 'name', label: 'Name', required: true, minLength: 2, example: 'Ravi Kumar' },
      { key: 'email', label: 'Email', required: true, example: 'ravi@clinic.com' },
      { key: 'phone', label: 'Phone', example: '+91 9876543210' },
      { key: 'password', label: 'Password', required: true, example: 'Staff@123' },
      { key: 'role', label: 'Role', required: true, example: 'receptionist' },
      { key: 'branchCode', label: 'Branch Code', example: 'MAIN' },
    ],
  },
  {
    key: 'patients',
    label: 'Patients',
    icon: Users,
    color: 'text-emerald-600',
    description: 'Import patient records with demographics and address details.',
    importFn: bulkImportPatients,
    columns: [
      { key: 'name', label: 'Name', required: true, minLength: 2, example: 'Anita Desai' },
      { key: 'phone', label: 'Phone', required: true, example: '+91 9876543210' },
      { key: 'email', label: 'Email', example: 'anita@example.com' },
      { key: 'gender', label: 'Gender', example: 'female', options: [
        { value: 'male', label: 'Male' }, { value: 'female', label: 'Female' }, { value: 'other', label: 'Other' },
      ] },
      { key: 'dateOfBirth', label: 'Date of Birth', example: '1990-05-15' },
      { key: 'bloodGroup', label: 'Blood Group', example: 'B+', options: [
        { value: 'A+', label: 'A+' }, { value: 'A-', label: 'A-' },
        { value: 'B+', label: 'B+' }, { value: 'B-', label: 'B-' },
        { value: 'AB+', label: 'AB+' }, { value: 'AB-', label: 'AB-' },
        { value: 'O+', label: 'O+' }, { value: 'O-', label: 'O-' },
      ] },
      { key: 'address.street', label: 'Street', example: '123 MG Road' },
      { key: 'address.city', label: 'City', example: 'Mumbai' },
      { key: 'address.state', label: 'State', example: 'Maharashtra' },
      { key: 'address.zipCode', label: 'Zip Code', example: '400001' },
    ],
  },
  {
    key: 'inventory',
    label: 'Inventory',
    icon: Package,
    color: 'text-amber-600',
    description: 'Import inventory items with stock levels, pricing, and supplier details.',
    importFn: bulkImportInventory,
    columns: [
      { key: 'name', label: 'Name', required: true, minLength: 2, example: 'Composite Resin Kit' },
      { key: 'code', label: 'Code', required: true, example: 'CRK-001' },
      { key: 'category', label: 'Category', required: true, example: 'consumables', options: [
        { value: 'braces', label: 'Braces' },
        { value: 'implants', label: 'Implants' },
        { value: 'prosthetics', label: 'Prosthetics' },
        { value: 'surgical_kits', label: 'Surgical Kits' },
        { value: 'consumables', label: 'Consumables' },
        { value: 'instruments', label: 'Instruments' },
        { value: 'orthodontic', label: 'Orthodontic' },
        { value: 'endodontic', label: 'Endodontic' },
        { value: 'periodontal', label: 'Periodontal' },
        { value: 'imaging', label: 'Imaging' },
        { value: 'sterilization', label: 'Sterilization' },
        { value: 'other', label: 'Other' },
      ] },
      { key: 'description', label: 'Description', example: 'Universal composite resin' },
      { key: 'unit', label: 'Unit', example: 'piece' },
      { key: 'currentStock', label: 'Initial Stock', example: '100' },
      { key: 'minimumThreshold', label: 'Min Threshold', example: '10' },
      { key: 'costPerUnit', label: 'Cost Per Unit', example: '250' },
      { key: 'supplier.name', label: 'Supplier Name', example: 'MedSupply Co.' },
      { key: 'supplier.contactPhone', label: 'Supplier Phone', example: '+91 9876543210' },
      { key: 'supplier.contactEmail', label: 'Supplier Email', example: 'orders@medsupply.com' },
      { key: 'expiryDate', label: 'Expiry Date', example: '2025-12-31' },
      { key: 'branchCode', label: 'Branch Code', required: true, example: 'MAIN' },
    ],
  },
];

/* ─── Template download helper ────────────────────── */
function downloadTemplate(entity) {
  const header = entity.columns.map((c) => c.label).join(',');
  const example = entity.columns.map((c) => c.example || '').join(',');
  // Add a hints row showing valid options for columns that have them
  const hasOptions = entity.columns.some((c) => c.options?.length);
  const hints = hasOptions
    ? entity.columns.map((c) => c.options?.length ? c.options.map((o) => o.value).join(' | ') : '').join(',')
    : '';
  const csv = hints
    ? `${header}\n# Valid values: ${hints}\n${example}\n`
    : `${header}\n${example}\n`;
  const blob = new Blob([csv], { type: 'text/csv' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = `${entity.key}_template.csv`;
  a.click();
  URL.revokeObjectURL(url);
}

/* ─── Entity Card Component ───────────────────────── */
/* Each card previews the CSV it expects: the required columns first, the
   optional ones on demand, always with an example value. */
function ColumnRows({ columns, muted }) {
  return columns.map((col) => (
    <tr key={col.key} className="border-t border-neutral-200/70">
      <th scope="row" className={`py-1.5 pl-3 pr-2 text-left font-medium align-top ${muted ? 'text-neutral-500' : 'text-neutral-800'}`}>
        {col.label}
      </th>
      <td className="py-1.5 pr-3 text-neutral-500 truncate border-l border-neutral-200/70 pl-3" title={col.example}>
        {col.example || '—'}
      </td>
    </tr>
  ));
}

// Shorter tables get blank rows, so the collapsed cards end at the same height
const REQUIRED_ROWS = Math.max(...BASE_ENTITIES.map((e) => e.columns.filter((c) => c.required).length));

function EntityCard({ entity, onUpload, lastResult }) {
  const [showAll, setShowAll] = useState(false);
  const Icon = entity.icon;
  const required = entity.columns.filter((col) => col.required);
  const optional = entity.columns.filter((col) => !col.required);
  const tableId = `${entity.key}-columns`;

  return (
    <article className={`${cardCls} flex flex-col p-5`}>
      <div className="flex items-center gap-2.5">
        <Icon className={`h-5 w-5 shrink-0 ${entity.color}`} aria-hidden="true" />
        <h3 className="text-lg font-semibold text-neutral-900 font-display">{entity.label}</h3>
      </div>
      {/* Fixed height keeps the buttons level across cards */}
      <p className="text-[13px] leading-5 text-neutral-500 mt-2 min-h-[3.75rem]">{entity.description}</p>

      <div className="flex flex-wrap gap-2 mt-4">
        <button onClick={() => onUpload(entity)} className={`${btnPrimary} !px-3 flex-1 flex items-center justify-center gap-2 whitespace-nowrap`}>
          <Upload className="h-4 w-4" aria-hidden="true" /> Upload CSV
        </button>
        <button onClick={() => downloadTemplate(entity)} className={`${btnGhost} !px-3 flex items-center justify-center gap-2 whitespace-nowrap`}>
          <Download className="h-4 w-4" aria-hidden="true" /> Template
        </button>
      </div>

      {/* Last upload result (session-only) */}
      {lastResult && (
        <div role="status" className={`flex items-center gap-2 mt-3 px-3 py-2 rounded-lg text-sm ${
          lastResult.errorCount === 0 ? 'bg-emerald-50 text-emerald-700' : 'bg-amber-50 text-amber-800'
        }`}>
          {lastResult.errorCount === 0
            ? <CheckCircle2 className="h-4 w-4 shrink-0" aria-hidden="true" />
            : <AlertCircle className="h-4 w-4 shrink-0" aria-hidden="true" />}
          <span>
            {lastResult.successCount} imported
            {lastResult.errorCount > 0 && `, ${lastResult.errorCount} failed`}
          </span>
        </div>
      )}

      <div className="mt-4 rounded-lg border border-neutral-200 bg-neutral-50 overflow-hidden">
        <table id={tableId} className="w-full table-fixed text-xs">
          <thead>
            <tr className="text-left text-neutral-500">
              <th scope="col" className="w-[47%] py-2 pl-3 font-semibold">Required column</th>
              <th scope="col" className="py-2 pl-3 font-semibold border-l border-neutral-200/70">Example</th>
            </tr>
          </thead>
          <tbody className="bg-white">
            <ColumnRows columns={required} />
            {!showAll && Array.from({ length: REQUIRED_ROWS - required.length }, (_, i) => (
              <tr key={i} aria-hidden="true" className="border-t border-neutral-200/70">
                <td className="py-1.5 pl-3">&nbsp;</td>
                <td className="border-l border-neutral-200/70" />
              </tr>
            ))}
          </tbody>
          {showAll && (
            <tbody className="bg-white">
              <tr className="border-t border-neutral-200 bg-neutral-50">
                <th scope="colgroup" colSpan={2} className="py-2 pl-3 text-left font-semibold text-neutral-500">Optional</th>
              </tr>
              <ColumnRows columns={optional} muted />
            </tbody>
          )}
        </table>
        <button
          onClick={() => setShowAll(!showAll)}
          aria-expanded={showAll}
          aria-controls={tableId}
          className="w-full flex items-center justify-center gap-1.5 py-2 text-xs font-semibold text-primary-600 border-t border-neutral-200 hover:bg-primary-50 transition"
        >
          {showAll ? 'Hide optional columns' : `Show ${optional.length} optional columns`}
          {showAll ? <ChevronUp className="h-3.5 w-3.5" aria-hidden="true" /> : <ChevronDown className="h-3.5 w-3.5" aria-hidden="true" />}
        </button>
      </div>
    </article>
  );
}

/* ═══════════════════════════════════════════════════ */
export default function BulkUploads() {
  const [activeEntity, setActiveEntity] = useState(null);
  const [results, setResults] = useState({}); // { doctors: {...}, staff: {...}, patients: {...} }
  const [staffRoles, setStaffRoles] = useState([]);

  // Fetch active roles for staff validation
  useEffect(() => {
    listRoles({ excludeGroup: 'clinical', isActive: true, limit: 100 })
      .then((res) => {
        const roles = res?.data?.items || res?.items || [];
        setStaffRoles(roles.map((r) => ({ value: r.slug, label: r.name })));
      })
      .catch(() => {}); // Non-blocking — backend still validates
  }, []);

  // Inject fetched role options into staff entity columns
  const entities = useMemo(() => BASE_ENTITIES.map((entity) => {
    if (entity.key !== 'staff' || staffRoles.length === 0) return entity;
    return {
      ...entity,
      columns: entity.columns.map((col) =>
        col.key === 'role' ? { ...col, options: staffRoles } : col,
      ),
    };
  }), [staffRoles]);

  const handleUpload = useCallback((entity) => {
    setActiveEntity(entity);
  }, []);

  const handleClose = useCallback(() => {
    setActiveEntity(null);
  }, []);

  const handleRefresh = useCallback(() => {
    // No list to refresh on this page — handled by the import result
  }, []);

  // Wrap the import function to capture result
  const handleImport = useCallback(async (rows) => {
    if (!activeEntity) return;
    const res = await activeEntity.importFn(rows);
    const data = res?.data ?? res;
    setResults((prev) => ({ ...prev, [activeEntity.key]: data }));
    return res;
  }, [activeEntity]);

  return (
    <div className="max-w-[1280px] mx-auto w-full space-y-6">

      {/* ── Page Header ────────────────────────────── */}
      <div className="animate-[fadeUp_0.4s_ease-out_both]">
        <h1 className="text-2xl font-semibold font-display text-neutral-900">Bulk Uploads</h1>
        <p className="text-sm text-neutral-500 mt-1">
          Import doctors, staff, patients, and inventory in bulk using CSV files
        </p>
      </div>

      {/* ── Entity Cards ───────────────────────────── */}
      {/* 4-up only on very wide screens. At xl inside max-w-[1280px] minus the
          260px sidebar each card was ~265px, which squeezed the 48px icon, the
          description and the two-button action row into an unreadable column. */}
      <div className="grid grid-cols-1 md:grid-cols-2 2xl:grid-cols-4 gap-5 items-start animate-[fadeUp_0.4s_ease-out_both]" style={{ animationDelay: '50ms' }}>
        {entities.map((entity, i) => (
          <EntityCard
            key={entity.key}
            entity={entity}
            onUpload={handleUpload}
            lastResult={results[entity.key]}
          />
        ))}
      </div>

      {/* ── Upload Guidelines ──────────────────────── */}
      <div className={`${cardCls} p-6 animate-[fadeUp_0.4s_ease-out_both]`} style={{ animationDelay: '100ms' }}>
        <div className="flex items-center gap-2 mb-4">
          <Info className="h-4 w-4 text-neutral-400" />
          <h2 className="text-sm font-semibold text-neutral-700">Upload Guidelines</h2>
        </div>
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4 text-xs text-neutral-600">
          <div className="bg-neutral-50 rounded-xl p-4 space-y-2">
            <p className="font-semibold text-neutral-700">File Format</p>
            <ul className="space-y-1 text-neutral-500">
              <li>&bull; CSV files only (.csv)</li>
              <li>&bull; Up to 5,000 rows per upload (sent in batches)</li>
              <li>&bull; Maximum file size: 5 MB</li>
              <li>&bull; First row must be column headers</li>
            </ul>
          </div>
          <div className="bg-neutral-50 rounded-xl p-4 space-y-2">
            <p className="font-semibold text-neutral-700">Password Requirements</p>
            <ul className="space-y-1 text-neutral-500">
              <li>&bull; Minimum 8 characters</li>
              <li>&bull; At least 1 uppercase letter (A-Z)</li>
              <li>&bull; At least 1 lowercase letter (a-z)</li>
              <li>&bull; At least 1 digit (0-9)</li>
              <li>&bull; Required for Doctors and Staff only</li>
            </ul>
          </div>
          <div className="bg-neutral-50 rounded-xl p-4 space-y-2">
            <p className="font-semibold text-neutral-700">Tips</p>
            <ul className="space-y-1 text-neutral-500">
              <li>&bull; Download the template first for correct headers</li>
              <li>&bull; Use Branch Code (e.g. MAIN) instead of Branch ID</li>
              <li>&bull; Duplicate emails will be reported as errors</li>
              <li>&bull; Patient uploads don&apos;t require a password</li>
              <li>&bull; Inventory codes must be unique per branch</li>
            </ul>
          </div>
        </div>
      </div>

      {/* ── Bulk Upload Modal ──────────────────────── */}
      {activeEntity && (
        <BulkUploadModal
          open={!!activeEntity}
          onClose={handleClose}
          entityName={activeEntity.label}
          columns={activeEntity.columns}
          onImport={handleImport}
          onRefresh={handleRefresh}
        />
      )}
    </div>
  );
}
