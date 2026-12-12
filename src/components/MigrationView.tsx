import React, { useEffect, useState } from 'react';
import {
  AlertTriangle,
  ArrowLeft,
  ArrowRight,
  ArrowRightLeft,
  CheckCircle2,
  Download,
  FileSpreadsheet,
  Kanban,
  Receipt,
  RefreshCw,
  Upload,
  Users,
} from 'lucide-react';
import { useAuth } from '../context/AuthContext.tsx';

interface CrmPreset {
  id: string;
  name: string;
  tagline: string;
  supportedFormats: string[];
  exportHint: string;
}

interface TargetField {
  key: string;
  label: string;
  required: boolean;
  hint?: string;
}

interface PresetsPayload {
  sources: CrmPreset[];
  leadFields: TargetField[];
  dealFields: TargetField[];
  leadSources: Array<{ id: number; name: string }>;
  employees: Array<{ id: number; fullName: string; email: string }>;
  history: Array<{
    id: number;
    fileName: string;
    totalRows: number;
    importedCount: number;
    duplicateCount: number;
    invalidCount: number;
    status: string;
    createdAt: string;
  }>;
}

export function MigrationView({
  onNavigate,
}: {
  onNavigate?: (tab: string) => void;
}) {
  const { apiFetch, hasPermission } = useAuth();
  const [presets, setPresets] = useState<PresetsPayload | null>(null);
  const [loading, setLoading] = useState(true);

  const [step, setStep] = useState<1 | 2 | 3 | 4>(1);
  const [sourceCrm, setSourceCrm] = useState<string>('auto');
  const [entityType, setEntityType] = useState<'leads' | 'deals'>('leads');

  const [fileName, setFileName] = useState('');
  const [detectedCrm, setDetectedCrm] = useState('generic');
  const [headers, setHeaders] = useState<string[]>([]);
  const [rawRows, setRawRows] = useState<Array<Record<string, unknown>>>([]);
  const [totalRowsInFile, setTotalRowsInFile] = useState(0);
  const [truncated, setTruncated] = useState(false);

  const [mapping, setMapping] = useState<Record<string, string>>({});
  const [duplicateStrategy, setDuplicateStrategy] = useState<'skip' | 'update_existing' | 'allow_duplicate'>('skip');
  const [defaultOwnerId, setDefaultOwnerId] = useState<string>('');
  const [defaultSourceName, setDefaultSourceName] = useState<string>('Excel / CSV Import');
  const [autoAssignUnmatched, setAutoAssignUnmatched] = useState<boolean>(true);
  const [saveUnmappedToNotes, setSaveUnmappedToNotes] = useState<boolean>(true);

  const [dryRunResult, setDryRunResult] = useState<any>(null);
  const [previewFilter, setPreviewFilter] = useState<'all' | 'valid' | 'update_existing' | 'duplicate' | 'invalid'>('all');
  const [executionResult, setExecutionResult] = useState<any>(null);

  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  const loadPresets = async () => {
    setLoading(true);
    try {
      const res = await apiFetch('/api/migration/presets');
      if (res.ok) {
        const data = await res.json();
        setPresets(data);
      } else {
        const j = await res.json().catch(() => ({}));
        setError(j.error || 'Failed to load migration configuration.');
      }
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    loadPresets();
  }, []);

  const resetWizard = () => {
    setStep(1);
    setFileName('');
    setHeaders([]);
    setRawRows([]);
    setMapping({});
    setDryRunResult(null);
    setExecutionResult(null);
    setError('');
  };

  const handleDownloadTemplate = async (format: 'xlsx' | 'csv') => {
    const src = sourceCrm === 'auto' ? 'generic' : sourceCrm;
    const res = await apiFetch(`/api/migration/template/${entityType}?source=${src}&format=${format}`);
    if (!res.ok) return;
    const blob = await res.blob();
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `digitace_migration_${entityType}_${src}.${format}`;
    a.click();
    URL.revokeObjectURL(url);
  };

  const handleFileUpload = async (file: File) => {
    setError('');
    setBusy(true);
    try {
      const base64 = await new Promise<string>((resolve, reject) => {
        const reader = new FileReader();
        reader.onload = () => resolve(String(reader.result || ''));
        reader.onerror = () => reject(new Error('Failed to read selected file.'));
        reader.readAsDataURL(file);
      });

      const res = await apiFetch('/api/migration/parse', {
        method: 'POST',
        body: JSON.stringify({
          fileName: file.name,
          fileBase64: base64,
          sourceCrm,
          entityType,
        }),
      });
      const json = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(json.error || 'Could not parse uploaded CRM file.');

      setFileName(json.fileName);
      setDetectedCrm(json.detectedSourceCrm || 'generic');
      setHeaders(json.headers || []);
      setRawRows(json.rows || []);
      setTotalRowsInFile(json.totalRows || 0);
      setTruncated(Boolean(json.truncated));
      setMapping(json.autoMapping || {});
      setStep(2);
    } catch (err: any) {
      setError(err.message);
    } finally {
      setBusy(false);
    }
  };

  const handleDryRun = async () => {
    setError('');
    setBusy(true);
    try {
      const res = await apiFetch('/api/migration/dry-run', {
        method: 'POST',
        body: JSON.stringify({
          entityType,
          sourceCrm: sourceCrm === 'auto' ? detectedCrm : sourceCrm,
          mapping,
          defaultOwnerId: defaultOwnerId ? Number(defaultOwnerId) : null,
          defaultSourceName,
          duplicateStrategy,
          saveUnmappedToNotes,
          rows: rawRows,
        }),
      });
      const json = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(json.error || 'Dry-run validation failed.');
      setDryRunResult(json);
      setPreviewFilter('all');
      setStep(3);
    } catch (err: any) {
      setError(err.message);
    } finally {
      setBusy(false);
    }
  };

  const handleExecuteMigration = async () => {
    if (!dryRunResult?.rows) return;
    setError('');
    setBusy(true);
    try {
      const res = await apiFetch('/api/migration/execute', {
        method: 'POST',
        body: JSON.stringify({
          entityType,
          sourceCrm: sourceCrm === 'auto' ? detectedCrm : sourceCrm,
          fileName,
          autoAssignUnmatched,
          rows: dryRunResult.rows,
        }),
      });
      const json = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(json.error || 'Migration execution failed.');
      setExecutionResult(json);
      setStep(4);
      loadPresets();
    } catch (err: any) {
      setError(err.message);
    } finally {
      setBusy(false);
    }
  };

  const downloadSkippedCsv = () => {
    const skipped: Array<Record<string, any>> = executionResult?.skippedRows || [];
    if (skipped.length === 0) return;
    const cols = ['rowIndex', 'customerName', 'title', 'primaryPhone', 'email', 'skipReason'];
    const escape = (val: unknown) => `"${String(val ?? '').replace(/"/g, '""')}"`;
    const lines = [
      cols.join(','),
      ...skipped.map((row) => cols.map((c) => escape(row[c])).join(',')),
    ];
    const blob = new Blob([lines.join('\n')], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `migration_skipped_rows_${Date.now()}.csv`;
    a.click();
    URL.revokeObjectURL(url);
  };

  if (loading) {
    return (
      <div className="bg-white border border-slate-200 rounded-xl p-8 space-y-4">
        <div className="h-6 w-56 bg-slate-100 rounded animate-pulse" />
        <div className="h-24 w-full bg-slate-100 rounded animate-pulse" />
      </div>
    );
  }

  if (!hasPermission('leads:import')) {
    return (
      <div className="bg-white border border-slate-200 rounded-xl p-8 text-center space-y-2">
        <h2 className="font-display text-lg font-bold text-slate-900">CRM Migration</h2>
        <p className="text-xs text-slate-500">
          Your role does not have lead import permissions. Contact your organization Super Admin or Admin to migrate data.
        </p>
      </div>
    );
  }

  const targetFields: TargetField[] =
    entityType === 'deals' ? presets?.dealFields || [] : presets?.leadFields || [];
  const selectedPresetMeta = presets?.sources.find(
    (s) => s.id === (sourceCrm === 'auto' ? detectedCrm : sourceCrm)
  );
  const mappedCount = Object.values(mapping).filter(Boolean).length;

  const filteredPreviewRows: any[] = (dryRunResult?.rows || []).filter((r: any) =>
    previewFilter === 'all' ? true : r.validationStatus === previewFilter
  );

  return (
    <div className="space-y-5">
      {/* Page Header */}
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4">
        <div>
          <h1 className="font-display text-2xl font-bold text-slate-900 flex items-center gap-2">
            <ArrowRightLeft className="w-6 h-6 text-[#FF4638]" />
            <span>Easy CRM Migration</span>
          </h1>
          <p className="text-sm text-slate-500 mt-0.5">
            Switch seamlessly from Zoho CRM, HubSpot, Salesforce, Pipedrive, Freshsales, LeadSquared, or Excel/CSV.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {onNavigate && hasPermission('billing:manage') && (
            <button
              type="button"
              onClick={() => onNavigate('billing')}
              className="flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium text-slate-700 bg-white border border-slate-300 rounded-lg hover:bg-slate-50 whitespace-nowrap shrink-0 cursor-pointer"
            >
              <Receipt className="w-3.5 h-3.5 text-[#FF4638]" />
              <span>Migrate Old Invoices</span>
            </button>
          )}
          {step > 1 && (
            <button
              type="button"
              onClick={resetWizard}
              className="flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium text-slate-700 bg-white border border-slate-300 rounded-lg hover:bg-slate-50 whitespace-nowrap shrink-0 cursor-pointer"
            >
              <RefreshCw className="w-3.5 h-3.5" />
              <span>Start Over</span>
            </button>
          )}
        </div>
      </div>

      {/* Step Indicator */}
      <div className="bg-white border border-slate-200 rounded-xl p-4">
        <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 text-xs">
          {[
            { n: 1, title: 'Select CRM & Upload' },
            { n: 2, title: 'Auto-Map & Options' },
            { n: 3, title: 'Validate & Preview' },
            { n: 4, title: 'Migration Summary' },
          ].map((item) => {
            const active = step === item.n;
            const done = step > item.n;
            return (
              <div
                key={item.n}
                className={`flex items-center gap-2.5 px-3 py-2 rounded-lg border ${
                  active
                    ? 'border-[#FF4638] bg-[#FF4638]/5 text-slate-900 font-semibold'
                    : done
                      ? 'border-emerald-200 bg-emerald-50 text-emerald-800 font-medium'
                      : 'border-slate-200 bg-slate-50 text-slate-500'
                }`}
              >
                <span
                  className={`w-5 h-5 rounded-full flex items-center justify-center text-[11px] font-bold shrink-0 ${
                    active
                      ? 'bg-[#FF4638] text-white'
                      : done
                        ? 'bg-emerald-600 text-white'
                        : 'bg-slate-200 text-slate-600'
                  }`}
                >
                  {item.n}
                </span>
                <span className="truncate">{item.title}</span>
              </div>
            );
          })}
        </div>
      </div>

      {error && (
        <div className="p-4 bg-red-50 border border-red-200 text-red-700 rounded-xl text-xs flex items-start gap-2.5">
          <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
          <span>{error}</span>
        </div>
      )}

      {/* STEP 1: Select Previous CRM & Upload */}
      {step === 1 && (
        <div className="space-y-5">
          <div className="bg-white border border-slate-200 rounded-xl p-5 space-y-5">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 border-b border-slate-100 pb-4">
              <div>
                <h2 className="font-display text-sm font-bold text-slate-900">1. What are you migrating?</h2>
                <p className="text-xs text-slate-500 mt-0.5">
                  Migrate Leads/Contacts first, then upload your Deals/Opportunities export to link them automatically.
                </p>
              </div>
              <div className="inline-flex rounded-lg border border-slate-300 bg-slate-50 p-0.5 text-xs shrink-0">
                <button
                  type="button"
                  onClick={() => setEntityType('leads')}
                  className={`flex items-center gap-1.5 px-3.5 py-1.5 rounded-md font-medium cursor-pointer whitespace-nowrap ${
                    entityType === 'leads' ? 'bg-white text-slate-900 shadow-xs' : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  <Users className="w-3.5 h-3.5" />
                  <span>Leads & Contacts</span>
                </button>
                <button
                  type="button"
                  onClick={() => setEntityType('deals')}
                  className={`flex items-center gap-1.5 px-3.5 py-1.5 rounded-md font-medium cursor-pointer whitespace-nowrap ${
                    entityType === 'deals' ? 'bg-white text-slate-900 shadow-xs' : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  <Kanban className="w-3.5 h-3.5" />
                  <span>Deals / Opportunities</span>
                </button>
              </div>
            </div>

            <div>
              <h3 className="text-xs font-semibold text-slate-800 mb-3">2. Choose your previous CRM</h3>
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
                <button
                  type="button"
                  onClick={() => setSourceCrm('auto')}
                  className={`text-left p-3.5 rounded-xl border transition-colors cursor-pointer ${
                    sourceCrm === 'auto'
                      ? 'border-[#FF4638] bg-[#FF4638]/5'
                      : 'border-slate-200 hover:border-slate-300 bg-white'
                  }`}
                >
                  <p className="font-semibold text-xs text-slate-900">Auto-Detect from File</p>
                  <p className="text-[11px] text-slate-500 mt-1">
                    Automatically identifies Zoho, HubSpot, Salesforce, Pipedrive, or Freshsales headers.
                  </p>
                </button>
                {(presets?.sources || []).map((preset) => (
                  <button
                    key={preset.id}
                    type="button"
                    onClick={() => setSourceCrm(preset.id)}
                    className={`text-left p-3.5 rounded-xl border transition-colors cursor-pointer ${
                      sourceCrm === preset.id
                        ? 'border-[#FF4638] bg-[#FF4638]/5'
                        : 'border-slate-200 hover:border-slate-300 bg-white'
                    }`}
                  >
                    <p className="font-semibold text-xs text-slate-900">{preset.name}</p>
                    <p className="text-[11px] text-slate-500 mt-1 line-clamp-2">{preset.tagline}</p>
                  </button>
                ))}
              </div>
            </div>

            {selectedPresetMeta && (
              <div className="p-3.5 bg-slate-50 border border-slate-200 rounded-xl flex flex-col sm:flex-row sm:items-center justify-between gap-3 text-xs">
                <div className="text-slate-700">
                  <span className="font-semibold text-slate-900">How to export: </span>
                  {selectedPresetMeta.exportHint}
                </div>
                <div className="flex items-center gap-2 shrink-0">
                  <button
                    type="button"
                    onClick={() => handleDownloadTemplate('xlsx')}
                    className="flex items-center gap-1.5 px-3 py-1.5 bg-white border border-slate-300 rounded-lg font-medium text-slate-700 hover:bg-slate-100 cursor-pointer whitespace-nowrap"
                  >
                    <Download className="w-3.5 h-3.5" />
                    <span>Sample Excel</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => handleDownloadTemplate('csv')}
                    className="flex items-center gap-1.5 px-3 py-1.5 bg-white border border-slate-300 rounded-lg font-medium text-slate-700 hover:bg-slate-100 cursor-pointer whitespace-nowrap"
                  >
                    <Download className="w-3.5 h-3.5" />
                    <span>Sample CSV</span>
                  </button>
                </div>
              </div>
            )}

            {/* Upload Dropzone */}
            <label className="block border-2 border-dashed border-slate-300 hover:border-[#FF4638] rounded-xl p-8 text-center cursor-pointer transition-colors bg-slate-50/50">
              <div className="mx-auto w-10 h-10 rounded-full bg-white border border-slate-200 flex items-center justify-center mb-3">
                <Upload className="w-5 h-5 text-[#FF4638]" />
              </div>
              <p className="text-sm font-semibold text-slate-900">
                {busy
                  ? 'Reading and auto-mapping columns...'
                  : `Upload your ${entityType === 'deals' ? 'Deals / Opportunities' : 'Leads / Contacts'} export file`}
              </p>
              <p className="text-xs text-slate-500 mt-1">
                Supports .csv, .xlsx, .xls, and .json exports (up to 2,000 rows per batch)
              </p>
              <span className="inline-block mt-4 px-4 py-2 bg-[#FF4638] text-white text-xs font-medium rounded-lg">
                Choose Export File
              </span>
              <input
                type="file"
                accept=".csv,.xlsx,.xls,.json"
                disabled={busy}
                onChange={(e) => {
                  const file = e.target.files?.[0];
                  if (file) handleFileUpload(file);
                }}
                className="hidden"
              />
            </label>
          </div>

          {/* Migration History */}
          {presets && presets.history.length > 0 && (
            <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
              <div className="p-4 border-b border-slate-200 flex items-center justify-between">
                <h3 className="font-display text-sm font-bold text-slate-900">Recent Migration & Import Jobs</h3>
                <span className="text-xs text-slate-500 tabular-nums">{presets.history.length} recent job(s)</span>
              </div>
              <div className="overflow-x-auto">
                <table className="w-full text-left text-xs">
                  <thead className="bg-slate-50 border-b border-slate-200 text-slate-500">
                    <tr>
                      <th className="p-3 font-medium">File / Source</th>
                      <th className="p-3 font-medium text-right">Total Rows</th>
                      <th className="p-3 font-medium text-right">Imported</th>
                      <th className="p-3 font-medium text-right">Duplicates</th>
                      <th className="p-3 font-medium text-right">Invalid</th>
                      <th className="p-3 font-medium text-right">Completed At</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {presets.history.map((job) => (
                      <tr key={job.id} className="hover:bg-slate-50">
                        <td className="p-3 font-medium text-slate-900">{job.fileName}</td>
                        <td className="p-3 text-right font-mono tabular-nums">{job.totalRows}</td>
                        <td className="p-3 text-right font-mono tabular-nums text-emerald-700 font-semibold">
                          {job.importedCount}
                        </td>
                        <td className="p-3 text-right font-mono tabular-nums text-amber-700">{job.duplicateCount}</td>
                        <td className="p-3 text-right font-mono tabular-nums text-red-600">{job.invalidCount}</td>
                        <td className="p-3 text-right text-slate-500 tabular-nums">
                          {new Date(job.createdAt).toLocaleString()}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          )}
        </div>
      )}

      {/* STEP 2: Auto-Mapping & Migration Options */}
      {step === 2 && (
        <div className="space-y-5">
          <div className="bg-white border border-slate-200 rounded-xl p-5 space-y-5">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 border-b border-slate-100 pb-4">
              <div>
                <h2 className="font-display text-sm font-bold text-slate-900 flex items-center gap-2">
                  <FileSpreadsheet className="w-4 h-4 text-[#FF4638]" />
                  <span>
                    {fileName} — {totalRowsInFile} rows detected
                  </span>
                </h2>
                <p className="text-xs text-slate-500 mt-0.5">
                  Detected source: <strong className="uppercase">{detectedCrm}</strong> ·{' '}
                  <span className="tabular-nums">{mappedCount}</span> column(s) auto-mapped
                  {truncated ? ' (capped at 2,000 rows for this batch)' : ''}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setStep(1)}
                className="flex items-center gap-1.5 px-3 py-1.5 text-xs border border-slate-300 rounded-lg text-slate-700 hover:bg-slate-50 cursor-pointer shrink-0"
              >
                <ArrowLeft className="w-3.5 h-3.5" />
                <span>Change File</span>
              </button>
            </div>

            {/* Migration Rules */}
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4 p-4 bg-slate-50 border border-slate-200 rounded-xl text-xs">
              {entityType === 'leads' && (
                <div>
                  <label className="block font-semibold text-slate-800 mb-1">Duplicate Lead Strategy</label>
                  <select
                    value={duplicateStrategy}
                    onChange={(e) => setDuplicateStrategy(e.target.value as any)}
                    className="w-full px-3 py-2 border border-slate-300 rounded-lg bg-white"
                  >
                    <option value="skip">Skip Duplicates (Keep Existing)</option>
                    <option value="update_existing">Merge & Fill Missing Fields on Existing</option>
                    <option value="allow_duplicate">Import All Rows (Allow Duplicates)</option>
                  </select>
                </div>
              )}

              <div>
                <label className="block font-semibold text-slate-800 mb-1">Fallback Owner (if unmatched)</label>
                <select
                  value={defaultOwnerId}
                  onChange={(e) => setDefaultOwnerId(e.target.value)}
                  className="w-full px-3 py-2 border border-slate-300 rounded-lg bg-white"
                >
                  <option value="">
                    {entityType === 'leads' ? 'Use Round Robin / Auto-Route' : 'Assign to Me'}
                  </option>
                  {(presets?.employees || []).map((emp) => (
                    <option key={emp.id} value={String(emp.id)}>
                      {emp.fullName} ({emp.email})
                    </option>
                  ))}
                </select>
              </div>

              {entityType === 'leads' && (
                <div>
                  <label className="block font-semibold text-slate-800 mb-1">Default Lead Source</label>
                  <select
                    value={defaultSourceName}
                    onChange={(e) => setDefaultSourceName(e.target.value)}
                    className="w-full px-3 py-2 border border-slate-300 rounded-lg bg-white"
                  >
                    {(presets?.leadSources || []).map((s) => (
                      <option key={s.id} value={s.name}>
                        {s.name}
                      </option>
                    ))}
                  </select>
                </div>
              )}

              {entityType === 'leads' && (
                <div className="sm:col-span-2 lg:col-span-3 flex flex-wrap items-center gap-6 pt-1">
                  <label className="inline-flex items-center gap-2 cursor-pointer text-slate-700">
                    <input
                      type="checkbox"
                      checked={saveUnmappedToNotes}
                      onChange={(e) => setSaveUnmappedToNotes(e.target.checked)}
                    />
                    <span>Preserve extra unmapped columns inside Lead Notes (zero data loss)</span>
                  </label>
                  <label className="inline-flex items-center gap-2 cursor-pointer text-slate-700">
                    <input
                      type="checkbox"
                      checked={autoAssignUnmatched}
                      onChange={(e) => setAutoAssignUnmatched(e.target.checked)}
                    />
                    <span>Auto-assign leads when source owner name/email is absent</span>
                  </label>
                </div>
              )}
            </div>

            {/* Field Mapping Table */}
            <div className="border border-slate-200 rounded-xl overflow-hidden">
              <table className="w-full text-left text-xs">
                <thead className="bg-slate-50 border-b border-slate-200 text-slate-500">
                  <tr>
                    <th className="p-3 font-medium">Digitace CRM Field</th>
                    <th className="p-3 font-medium">Your File Column</th>
                    <th className="p-3 font-medium">Sample Value (Row 1)</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {targetFields.map((field) => {
                    const selectedCol = mapping[field.key] || '';
                    const sampleVal = selectedCol ? String(rawRows[0]?.[selectedCol] ?? '') : '';
                    return (
                      <tr key={field.key} className="hover:bg-slate-50">
                        <td className="p-3">
                          <p className="font-medium text-slate-900">
                            {field.label}
                            {field.required && <span className="text-[#FF4638] ml-1">*</span>}
                          </p>
                          {field.hint && <p className="text-[11px] text-slate-400">{field.hint}</p>}
                        </td>
                        <td className="p-3">
                          <select
                            value={selectedCol}
                            onChange={(e) => setMapping({ ...mapping, [field.key]: e.target.value })}
                            className="w-full max-w-xs px-3 py-1.5 border border-slate-300 rounded-lg bg-white"
                          >
                            <option value="">-- Skip / Do not map --</option>
                            {headers.map((h) => (
                              <option key={h} value={h}>
                                {h}
                              </option>
                            ))}
                          </select>
                        </td>
                        <td className="p-3 text-slate-600 font-mono truncate max-w-[260px]">
                          {sampleVal || <span className="text-slate-300">—</span>}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>

            <div className="flex justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => setStep(1)}
                className="px-4 py-2 text-xs border border-slate-300 rounded-lg text-slate-700 cursor-pointer"
              >
                Back
              </button>
              <button
                type="button"
                disabled={busy}
                onClick={handleDryRun}
                className="flex items-center gap-1.5 px-5 py-2 text-xs font-medium bg-[#FF4638] hover:bg-[#E5382B] text-white rounded-lg disabled:opacity-60 cursor-pointer"
              >
                <span>{busy ? 'Validating Rows...' : 'Preview & Validate Migration'}</span>
                <ArrowRight className="w-3.5 h-3.5" />
              </button>
            </div>
          </div>
        </div>
      )}

      {/* STEP 3: Validation Dry Run & Commit */}
      {step === 3 && dryRunResult && (
        <div className="space-y-5">
          <div className="bg-white border border-slate-200 rounded-xl p-5 space-y-5">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
              <div>
                <h2 className="font-display text-sm font-bold text-slate-900">
                  Dry-Run Validation Ready — {fileName}
                </h2>
                <p className="text-xs text-slate-500 mt-0.5">
                  Review matched statuses, owners, and duplicates before migrating into Digitace CRM.
                </p>
              </div>
              <button
                type="button"
                onClick={() => setStep(2)}
                className="flex items-center gap-1.5 px-3 py-1.5 text-xs border border-slate-300 rounded-lg text-slate-700 hover:bg-slate-50 cursor-pointer shrink-0"
              >
                <ArrowLeft className="w-3.5 h-3.5" />
                <span>Adjust Mapping</span>
              </button>
            </div>

            {dryRunResult.quota && !dryRunResult.quota.allowed && (
              <div className="p-3 bg-red-50 border border-red-200 text-red-700 rounded-lg text-xs">
                {dryRunResult.quota.error}
              </div>
            )}

            <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 text-xs">
              <div className="p-3.5 border border-slate-200 rounded-xl bg-slate-50">
                <p className="text-slate-500">Total Rows</p>
                <p className="font-display text-xl font-bold text-slate-900 tabular-nums mt-0.5">
                  {dryRunResult.summary.total}
                </p>
              </div>
              <div className="p-3.5 border border-emerald-200 rounded-xl bg-emerald-50">
                <p className="text-emerald-700">Ready to Create</p>
                <p className="font-display text-xl font-bold text-emerald-900 tabular-nums mt-0.5">
                  {dryRunResult.summary.valid}
                </p>
              </div>
              <div className="p-3.5 border border-amber-200 rounded-xl bg-amber-50">
                <p className="text-amber-800">
                  {entityType === 'deals'
                    ? 'Auto-Create Linked Leads'
                    : duplicateStrategy === 'update_existing'
                      ? 'Merge Existing'
                      : 'Skipped Duplicates'}
                </p>
                <p className="font-display text-xl font-bold text-amber-900 tabular-nums mt-0.5">
                  {entityType === 'deals'
                    ? dryRunResult.summary.willAutoCreateLeads
                    : duplicateStrategy === 'update_existing'
                      ? dryRunResult.summary.updateExisting
                      : dryRunResult.summary.duplicates}
                </p>
              </div>
              <div className="p-3.5 border border-red-200 rounded-xl bg-red-50">
                <p className="text-red-700">Invalid / Needs Fix</p>
                <p className="font-display text-xl font-bold text-red-900 tabular-nums mt-0.5">
                  {dryRunResult.summary.invalid}
                </p>
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-2 text-xs">
              {[
                { id: 'all', label: `All (${dryRunResult.summary.total})` },
                { id: 'valid', label: `Ready (${dryRunResult.summary.valid})` },
                ...(entityType === 'leads'
                  ? [
                      { id: 'update_existing', label: `Merge (${dryRunResult.summary.updateExisting})` },
                      { id: 'duplicate', label: `Duplicates (${dryRunResult.summary.duplicates})` },
                    ]
                  : []),
                { id: 'invalid', label: `Invalid (${dryRunResult.summary.invalid})` },
              ].map((tab) => (
                <button
                  key={tab.id}
                  type="button"
                  onClick={() => setPreviewFilter(tab.id as any)}
                  className={`px-3 py-1.5 rounded-lg border font-medium cursor-pointer whitespace-nowrap ${
                    previewFilter === tab.id
                      ? 'bg-slate-900 text-white border-slate-900'
                      : 'bg-white text-slate-600 border-slate-300 hover:bg-slate-50'
                  }`}
                >
                  {tab.label}
                </button>
              ))}
            </div>

            <div className="max-h-80 overflow-auto border border-slate-200 rounded-xl">
              <table className="w-full text-left text-xs">
                <thead className="bg-slate-50 border-b border-slate-200 text-slate-500 sticky top-0">
                  <tr>
                    <th className="p-3 font-medium">#</th>
                    <th className="p-3 font-medium">{entityType === 'deals' ? 'Deal Title' : 'Customer / Company'}</th>
                    <th className="p-3 font-medium">{entityType === 'deals' ? 'Contact / Lead' : 'Phone / Email'}</th>
                    <th className="p-3 font-medium">{entityType === 'deals' ? 'Stage & Amount' : 'Mapped Status'}</th>
                    <th className="p-3 font-medium">Owner</th>
                    <th className="p-3 font-medium">Validation</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {filteredPreviewRows.slice(0, 100).map((row) => (
                    <tr key={row.rowIndex} className="hover:bg-slate-50">
                      <td className="p-3 font-mono text-slate-400 tabular-nums">{row.rowIndex + 1}</td>
                      <td className="p-3">
                        <p className="font-semibold text-slate-900">
                          {entityType === 'deals' ? row.title || '—' : row.customerName || '—'}
                        </p>
                        {row.companyName && <p className="text-[11px] text-slate-500">{row.companyName}</p>}
                      </td>
                      <td className="p-3">
                        {entityType === 'deals' ? (
                          <>
                            <p className="text-slate-800">{row.customerName || '—'}</p>
                            <p className="text-[11px] text-slate-500">
                              {row.matchedLeadCode
                                ? `Links to ${row.matchedLeadCode}`
                                : 'Auto-creates lead'}
                            </p>
                          </>
                        ) : (
                          <>
                            <p className="font-mono text-slate-800 tabular-nums">{row.primaryPhone || '—'}</p>
                            <p className="text-[11px] text-slate-500">{row.email || 'No email'}</p>
                          </>
                        )}
                      </td>
                      <td className="p-3">
                        {entityType === 'deals' ? (
                          <>
                            <p className="font-medium text-slate-800">{row.stageName}</p>
                            <p className="font-mono text-[11px] text-slate-600 tabular-nums">
                              ₹{Number(row.amount || 0).toLocaleString('en-IN')}
                            </p>
                          </>
                        ) : (
                          <span className="font-medium text-slate-800">{row.statusName}</span>
                        )}
                      </td>
                      <td className="p-3 text-slate-700">{row.assignedToName || row.ownerName || 'Auto-Assign'}</td>
                      <td className="p-3">
                        {row.validationStatus === 'valid' && (
                          <span className="text-emerald-700 font-medium">Ready to import</span>
                        )}
                        {row.validationStatus === 'update_existing' && (
                          <span className="text-amber-700 font-medium">
                            Merge with {row.duplicateLeadCode}
                          </span>
                        )}
                        {row.validationStatus === 'duplicate' && (
                          <span className="text-amber-700">Skip duplicate ({row.duplicateLeadCode})</span>
                        )}
                        {row.validationStatus === 'invalid' && (
                          <span className="text-red-600">{(row.errors || []).join(', ')}</span>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>

            <div className="flex justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => setStep(2)}
                className="px-4 py-2 text-xs border border-slate-300 rounded-lg text-slate-700 cursor-pointer"
              >
                Back to Mapping
              </button>
              <button
                type="button"
                disabled={
                  busy ||
                  (dryRunResult.summary.valid === 0 && dryRunResult.summary.updateExisting === 0) ||
                  (dryRunResult.quota && !dryRunResult.quota.allowed)
                }
                onClick={handleExecuteMigration}
                className="px-5 py-2 text-xs font-medium bg-[#FF4638] hover:bg-[#E5382B] text-white rounded-lg disabled:opacity-50 cursor-pointer"
              >
                {busy
                  ? 'Migrating Records...'
                  : `Migrate ${dryRunResult.summary.valid + (dryRunResult.summary.updateExisting || 0)} Record(s) Now`}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* STEP 4: Migration Completed Summary */}
      {step === 4 && executionResult && (
        <div className="bg-white border border-slate-200 rounded-xl p-6 space-y-5">
          <div className="flex items-start gap-3">
            <div className="p-2.5 rounded-lg bg-emerald-50 text-emerald-700 shrink-0">
              <CheckCircle2 className="w-6 h-6" />
            </div>
            <div>
              <h2 className="font-display text-lg font-bold text-slate-900">CRM Migration Completed</h2>
              <p className="text-xs text-slate-600 mt-0.5">
                Your {entityType === 'deals' ? 'deals & pipeline' : 'leads & contacts'} from{' '}
                <strong>{fileName}</strong> are now live in Digitace CRM.
              </p>
            </div>
          </div>

          <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 text-xs">
            <div className="p-4 border border-emerald-200 bg-emerald-50 rounded-xl">
              <p className="text-emerald-700">New {entityType === 'deals' ? 'Deals' : 'Leads'} Created</p>
              <p className="font-display text-2xl font-bold text-emerald-900 tabular-nums mt-1">
                {executionResult.summary.importedCount}
              </p>
            </div>
            <div className="p-4 border border-slate-200 bg-slate-50 rounded-xl">
              <p className="text-slate-600">
                {entityType === 'deals' ? 'Auto-Created Leads' : 'Existing Leads Merged'}
              </p>
              <p className="font-display text-2xl font-bold text-slate-900 tabular-nums mt-1">
                {entityType === 'deals'
                  ? executionResult.summary.createdLeadsForDealsCount
                  : executionResult.summary.updatedCount}
              </p>
            </div>
            <div className="p-4 border border-amber-200 bg-amber-50 rounded-xl">
              <p className="text-amber-800">Skipped Duplicates</p>
              <p className="font-display text-2xl font-bold text-amber-900 tabular-nums mt-1">
                {executionResult.summary.duplicateCount}
              </p>
            </div>
            <div className="p-4 border border-red-200 bg-red-50 rounded-xl">
              <p className="text-red-700">Invalid Rows</p>
              <p className="font-display text-2xl font-bold text-red-900 tabular-nums mt-1">
                {executionResult.summary.invalidCount}
              </p>
            </div>
          </div>

          <div className="flex flex-wrap items-center justify-between gap-3 pt-3 border-t border-slate-100 text-xs">
            <div className="flex flex-wrap items-center gap-2">
              {(executionResult.skippedRows || []).length > 0 && (
                <button
                  type="button"
                  onClick={downloadSkippedCsv}
                  className="flex items-center gap-1.5 px-3.5 py-2 border border-slate-300 bg-white hover:bg-slate-50 text-slate-700 rounded-lg font-medium cursor-pointer"
                >
                  <Download className="w-3.5 h-3.5" />
                  <span>Download Skipped/Invalid Rows CSV</span>
                </button>
              )}
              <button
                type="button"
                onClick={resetWizard}
                className="px-4 py-2 border border-slate-300 bg-white hover:bg-slate-50 text-slate-700 rounded-lg font-medium cursor-pointer"
              >
                Migrate Another File
              </button>
            </div>

            {onNavigate && (
              <button
                type="button"
                onClick={() => onNavigate(entityType === 'deals' ? 'pipeline' : 'leads')}
                className="flex items-center gap-1.5 px-5 py-2 bg-[#FF4638] hover:bg-[#E5382B] text-white font-medium rounded-lg cursor-pointer"
              >
                <span>{entityType === 'deals' ? 'Open Sales Pipeline' : 'Open Lead Management'}</span>
                <ArrowRight className="w-3.5 h-3.5" />
              </button>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
