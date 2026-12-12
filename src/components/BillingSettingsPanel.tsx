import React, { useEffect, useState } from 'react';
import {
  CheckCircle2,
  Download,
  FileSpreadsheet,
  Hash,
  Image as ImageIcon,
  Save,
  Stamp,
  Trash2,
  Upload,
} from 'lucide-react';
import { useAuth } from '../context/AuthContext.tsx';
import { formatDocNumberPreview } from '../lib/billingNumbering.ts';
import { SellerBillingProfile } from './BillingDocumentPreview.tsx';

function fileToOptimizedDataUrl(file: File, maxDim = 560): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onerror = () => reject(new Error('Failed to read image file.'));
    reader.onload = () => {
      const dataUrl = String(reader.result || '');
      if (file.type === 'image/svg+xml' || dataUrl.length < 180_000) {
        resolve(dataUrl);
        return;
      }
      const img = new Image();
      img.onload = () => {
        const scale = Math.min(1, maxDim / Math.max(img.width || 1, img.height || 1));
        const canvas = document.createElement('canvas');
        canvas.width = Math.max(1, Math.round(img.width * scale));
        canvas.height = Math.max(1, Math.round(img.height * scale));
        const ctx = canvas.getContext('2d');
        if (!ctx) {
          resolve(dataUrl);
          return;
        }
        ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
        resolve(canvas.toDataURL('image/png'));
      };
      img.onerror = () => resolve(dataUrl);
      img.src = dataUrl;
    };
    reader.readAsDataURL(file);
  });
}

function fileToBase64(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onerror = () => reject(new Error('Failed to read spreadsheet file.'));
    reader.onload = () => resolve(String(reader.result || ''));
    reader.readAsDataURL(file);
  });
}

export function BillingSettingsPanel({
  initialProfile,
  onSaved,
  onImported,
}: {
  initialProfile?: SellerBillingProfile | null;
  onSaved?: (profile: SellerBillingProfile) => void;
  onImported?: () => void;
}) {
  const { apiFetch } = useAuth();
  const [form, setForm] = useState<SellerBillingProfile | null>(initialProfile || null);
  const [loading, setLoading] = useState(!initialProfile);
  const [saving, setSaving] = useState(false);
  const [saveMessage, setSaveMessage] = useState('');
  const [saveError, setSaveError] = useState('');

  // Bulk old invoice import state
  const [importFile, setImportFile] = useState<File | null>(null);
  const [defaultDocType, setDefaultDocType] = useState<'tax_invoice' | 'quotation' | 'proforma_invoice' | 'credit_note'>('tax_invoice');
  const [duplicatePolicy, setDuplicatePolicy] = useState<'skip' | 'error'>('skip');
  const [importing, setImporting] = useState(false);
  const [importError, setImportError] = useState('');
  const [importResult, setImportResult] = useState<{
    fileName: string;
    importedCount: number;
    skippedDuplicates: string[];
    errorCount: number;
    errors: Array<{ row: number; docCode?: string; error: string }>;
  } | null>(null);

  useEffect(() => {
    if (initialProfile) {
      setForm(initialProfile);
      setLoading(false);
      return;
    }
    let active = true;
    (async () => {
      setLoading(true);
      try {
        const res = await apiFetch('/api/billing/profile');
        if (res.ok && active) {
          const json = await res.json();
          setForm(json.profile);
        }
      } finally {
        if (active) setLoading(false);
      }
    })();
    return () => {
      active = false;
    };
  }, [initialProfile]);

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!form) return;
    setSaving(true);
    setSaveMessage('');
    setSaveError('');
    try {
      const res = await apiFetch('/api/billing/profile', {
        method: 'PUT',
        body: JSON.stringify(form),
      });
      const json = await res.json();
      if (!res.ok) {
        setSaveError(json.error || 'Failed to save billing configuration.');
        return;
      }
      setForm(json.profile);
      setSaveMessage('Billing configuration, numbering prefixes, and signature/stamp saved for all users.');
      onSaved?.(json.profile);
    } catch {
      setSaveError('Network error while saving billing configuration.');
    } finally {
      setSaving(false);
    }
  };

  const handleImageUpload = async (field: 'signatureImageUrl' | 'stampImageUrl', file: File | undefined) => {
    if (!file || !form) return;
    setSaveError('');
    try {
      const dataUrl = await fileToOptimizedDataUrl(file);
      setForm({ ...form, [field]: dataUrl });
    } catch (err: any) {
      setSaveError(err.message || 'Unable to process image.');
    }
  };

  const handleDownloadTemplate = async () => {
    const res = await apiFetch('/api/billing/import-template');
    if (!res.ok) return;
    const blob = await res.blob();
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = 'digitace_bulk_old_invoices_template.xlsx';
    a.click();
    URL.revokeObjectURL(url);
  };

  const handleBulkImport = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!importFile) {
      setImportError('Please select an Excel (.xlsx / .xls) or CSV file first.');
      return;
    }
    setImporting(true);
    setImportError('');
    setImportResult(null);
    try {
      const fileBase64 = await fileToBase64(importFile);
      const res = await apiFetch('/api/billing/import-old', {
        method: 'POST',
        body: JSON.stringify({
          fileName: importFile.name,
          fileBase64,
          defaultDocType,
          duplicatePolicy,
        }),
      });
      const json = await res.json();
      if (!res.ok) {
        setImportError(json.error || 'Bulk import failed.');
        return;
      }
      setImportResult(json);
      setImportFile(null);
      onImported?.();
    } catch {
      setImportError('Unable to upload or parse file.');
    } finally {
      setImporting(false);
    }
  };

  if (loading || !form) {
    return (
      <div className="bg-white border border-slate-200 rounded-xl p-6 text-xs text-slate-500">
        Loading organization billing settings...
      </div>
    );
  }

  const numberingRows: Array<{
    title: string;
    prefixKey: 'invoicePrefix' | 'quotePrefix' | 'proformaPrefix' | 'creditNotePrefix';
    nextKey: 'invoiceNextNumber' | 'quoteNextNumber' | 'proformaNextNumber' | 'creditNoteNextNumber';
    digitsKey: 'invoiceNumberDigits' | 'quoteNumberDigits' | 'proformaNumberDigits' | 'creditNoteNumberDigits';
    defaultPrefix: string;
  }> = [
    {
      title: 'Tax Invoice',
      prefixKey: 'invoicePrefix',
      nextKey: 'invoiceNextNumber',
      digitsKey: 'invoiceNumberDigits',
      defaultPrefix: 'INV{YYYY}-',
    },
    {
      title: 'Quotation',
      prefixKey: 'quotePrefix',
      nextKey: 'quoteNextNumber',
      digitsKey: 'quoteNumberDigits',
      defaultPrefix: 'QT{YYYY}-',
    },
    {
      title: 'Proforma Invoice (PI)',
      prefixKey: 'proformaPrefix',
      nextKey: 'proformaNextNumber',
      digitsKey: 'proformaNumberDigits',
      defaultPrefix: 'PI{YYYY}-',
    },
    {
      title: 'Credit Note',
      prefixKey: 'creditNotePrefix',
      nextKey: 'creditNoteNextNumber',
      digitsKey: 'creditNoteNumberDigits',
      defaultPrefix: 'CN{YYYY}-',
    },
  ];

  return (
    <div className="space-y-6 text-xs">
      <form onSubmit={handleSave} className="space-y-6">
        {saveError && (
          <div className="p-3 bg-red-50 border border-red-200 text-red-700 rounded-xl font-medium">
            {saveError}
          </div>
        )}
        {saveMessage && (
          <div className="p-3 bg-emerald-50 border border-emerald-200 text-emerald-800 rounded-xl font-medium flex items-center gap-2">
            <CheckCircle2 className="w-4 h-4 shrink-0" />
            <span>{saveMessage}</span>
          </div>
        )}

        {/* Section 1: Auto-Prefix & Sequence Numbering (All Users) */}
        <div className="bg-white border border-slate-200 rounded-xl p-5 space-y-4">
          <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2 pb-3 border-b border-slate-100">
            <div>
              <h3 className="font-display text-base font-bold text-slate-900 flex items-center gap-2">
                <Hash className="w-4 h-4 text-[#FF4638]" /> Auto-Prefix & Document Numbering
              </h3>
              <p className="text-slate-500 mt-0.5">
                Configure organization-wide auto-numbering applied whenever any user creates Invoices, Quotations, Proforma Invoices, or Credit Notes. Supports tokens: <span className="font-mono text-slate-700">{'{YYYY}'}</span>, <span className="font-mono text-slate-700">{'{YY}'}</span>, <span className="font-mono text-slate-700">{'{MM}'}</span>, <span className="font-mono text-slate-700">{'{FY}'}</span>.
              </p>
            </div>
          </div>

          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse">
              <thead>
                <tr className="border-b border-slate-200 text-slate-500">
                  <th className="py-2 pr-3 font-medium">Document Type</th>
                  <th className="py-2 px-3 font-medium">Auto Prefix</th>
                  <th className="py-2 px-3 font-medium w-36">Next Number</th>
                  <th className="py-2 px-3 font-medium w-28">Zero Pad Digits</th>
                  <th className="py-2 pl-3 font-medium text-right">Next Generated Preview</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {numberingRows.map((row) => {
                  const prefixVal = String(form[row.prefixKey] ?? row.defaultPrefix);
                  const nextVal = Number(form[row.nextKey] ?? 1);
                  const digitsVal = Number(form[row.digitsKey] ?? 4);
                  const preview = formatDocNumberPreview(prefixVal, nextVal, digitsVal);
                  return (
                    <tr key={row.title}>
                      <td className="py-2.5 pr-3 font-semibold text-slate-900">{row.title}</td>
                      <td className="py-2.5 px-3">
                        <input
                          type="text"
                          value={prefixVal}
                          onChange={(e) => setForm({ ...form, [row.prefixKey]: e.target.value })}
                          placeholder={row.defaultPrefix}
                          className="w-full px-3 py-1.5 border border-slate-300 rounded-lg font-mono"
                        />
                      </td>
                      <td className="py-2.5 px-3">
                        <input
                          type="number"
                          min={1}
                          value={nextVal}
                          onChange={(e) =>
                            setForm({ ...form, [row.nextKey]: Math.max(1, Number(e.target.value) || 1) })
                          }
                          className="w-full px-3 py-1.5 border border-slate-300 rounded-lg font-mono tabular-nums"
                        />
                      </td>
                      <td className="py-2.5 px-3">
                        <select
                          value={digitsVal}
                          onChange={(e) => setForm({ ...form, [row.digitsKey]: Number(e.target.value) || 4 })}
                          className="w-full px-2.5 py-1.5 border border-slate-300 rounded-lg bg-white font-mono tabular-nums"
                        >
                          {[2, 3, 4, 5, 6].map((d) => (
                            <option key={d} value={d}>
                              {d} digits
                            </option>
                          ))}
                        </select>
                      </td>
                      <td className="py-2.5 pl-3 text-right font-mono font-bold text-slate-900 tabular-nums">
                        {preview}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </div>

        {/* Section 2: Authorized Signature & Company Stamp / Seal */}
        <div className="bg-white border border-slate-200 rounded-xl p-5 space-y-4">
          <div className="pb-3 border-b border-slate-100">
            <h3 className="font-display text-base font-bold text-slate-900 flex items-center gap-2">
              <Stamp className="w-4 h-4 text-[#FF4638]" /> Authorized Signatory Signature & Company Stamp
            </h3>
            <p className="text-slate-500 mt-0.5">
              Upload transparent PNG, JPG, or SVG signature and official company seal. Printed automatically on all Quotations, Proforma Invoices, Tax Invoices, and Credit Notes for every user.
            </p>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div>
              <label className="block font-medium text-slate-700 mb-1">Authorized Signatory Name</label>
              <input
                type="text"
                value={form.signatoryName || ''}
                onChange={(e) => setForm({ ...form, signatoryName: e.target.value })}
                placeholder="e.g. Vinit Kumar"
                className="w-full px-3 py-2 border border-slate-300 rounded-lg"
              />
            </div>
            <div>
              <label className="block font-medium text-slate-700 mb-1">Signatory Label / Designation</label>
              <input
                type="text"
                value={form.signatoryDesignation || 'Authorized Signatory'}
                onChange={(e) => setForm({ ...form, signatoryDesignation: e.target.value })}
                placeholder="Authorized Signatory"
                className="w-full px-3 py-2 border border-slate-300 rounded-lg"
              />
            </div>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-5 pt-1">
            {/* Signature Upload */}
            <div className="border border-slate-200 rounded-xl p-4 space-y-3">
              <div className="flex items-center justify-between">
                <span className="font-semibold text-slate-900">Authorized Signature Image</span>
                {form.signatureImageUrl && (
                  <button
                    type="button"
                    onClick={() => setForm({ ...form, signatureImageUrl: '' })}
                    className="text-red-600 hover:text-red-700 font-medium flex items-center gap-1 cursor-pointer"
                  >
                    <Trash2 className="w-3.5 h-3.5" /> Remove
                  </button>
                )}
              </div>

              <div className="h-24 border border-dashed border-slate-300 rounded-lg bg-slate-50/70 flex items-center justify-center p-2">
                {form.signatureImageUrl ? (
                  <img
                    src={form.signatureImageUrl}
                    alt="Signature preview"
                    className="max-h-20 w-auto object-contain"
                  />
                ) : (
                  <div className="text-center text-slate-400">
                    <ImageIcon className="w-5 h-5 mx-auto mb-1" />
                    <span>No signature uploaded</span>
                  </div>
                )}
              </div>

              <label className="inline-flex items-center gap-1.5 px-3.5 py-2 border border-slate-300 rounded-lg bg-white hover:bg-slate-50 font-medium text-slate-800 cursor-pointer">
                <Upload className="w-3.5 h-3.5" />
                <span>{form.signatureImageUrl ? 'Replace Signature' : 'Upload Signature (PNG/JPG)'}</span>
                <input
                  type="file"
                  accept="image/png,image/jpeg,image/webp,image/svg+xml"
                  onChange={(e) => {
                    handleImageUpload('signatureImageUrl', e.target.files?.[0]);
                    e.target.value = '';
                  }}
                  className="hidden"
                />
              </label>
            </div>

            {/* Stamp Upload */}
            <div className="border border-slate-200 rounded-xl p-4 space-y-3">
              <div className="flex items-center justify-between">
                <span className="font-semibold text-slate-900">Company Stamp / Seal Image</span>
                {form.stampImageUrl && (
                  <button
                    type="button"
                    onClick={() => setForm({ ...form, stampImageUrl: '' })}
                    className="text-red-600 hover:text-red-700 font-medium flex items-center gap-1 cursor-pointer"
                  >
                    <Trash2 className="w-3.5 h-3.5" /> Remove
                  </button>
                )}
              </div>

              <div className="h-24 border border-dashed border-slate-300 rounded-lg bg-slate-50/70 flex items-center justify-center p-2">
                {form.stampImageUrl ? (
                  <img
                    src={form.stampImageUrl}
                    alt="Company stamp preview"
                    className="max-h-20 w-auto object-contain"
                  />
                ) : (
                  <div className="text-center text-slate-400">
                    <Stamp className="w-5 h-5 mx-auto mb-1" />
                    <span>Uses default seal if left blank</span>
                  </div>
                )}
              </div>

              <label className="inline-flex items-center gap-1.5 px-3.5 py-2 border border-slate-300 rounded-lg bg-white hover:bg-slate-50 font-medium text-slate-800 cursor-pointer">
                <Upload className="w-3.5 h-3.5" />
                <span>{form.stampImageUrl ? 'Replace Stamp / Seal' : 'Upload Stamp / Seal (PNG/JPG)'}</span>
                <input
                  type="file"
                  accept="image/png,image/jpeg,image/webp,image/svg+xml"
                  onChange={(e) => {
                    handleImageUpload('stampImageUrl', e.target.files?.[0]);
                    e.target.value = '';
                  }}
                  className="hidden"
                />
              </label>
            </div>
          </div>
        </div>

        {/* Section 3: Seller Entity, GSTIN, Bank & UPI Details */}
        <div className="bg-white border border-slate-200 rounded-xl p-5 space-y-4">
          <div className="pb-3 border-b border-slate-100">
            <h3 className="font-display text-base font-bold text-slate-900">
              Company Tax, Bank & UPI Details
            </h3>
            <p className="text-slate-500 mt-0.5">
              Printed on every PDF document across the organization.
            </p>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
            <TextInput label="Legal Company Name" value={form.companyLegalName} onChange={(v) => setForm({ ...form, companyLegalName: v })} />
            <TextInput label="GSTIN" value={form.gstin} onChange={(v) => setForm({ ...form, gstin: v.toUpperCase() })} />
            <TextInput label="PAN" value={form.pan} onChange={(v) => setForm({ ...form, pan: v.toUpperCase() })} />
            <TextInput label="Seller State Code (e.g. 09-UTTAR PRADESH)" value={form.stateCode} onChange={(v) => setForm({ ...form, stateCode: v })} />
            <TextInput label="Address Line 1" value={form.addressLine1} onChange={(v) => setForm({ ...form, addressLine1: v })} />
            <TextInput label="Address Line 2" value={form.addressLine2} onChange={(v) => setForm({ ...form, addressLine2: v })} />
            <TextInput label="City / State / PIN" value={form.cityStatePin} onChange={(v) => setForm({ ...form, cityStatePin: v })} />
            <TextInput label="Phones" value={form.phones} onChange={(v) => setForm({ ...form, phones: v })} />
            <TextInput label="Email" value={form.email} onChange={(v) => setForm({ ...form, email: v })} />
            <TextInput label="Website" value={form.website} onChange={(v) => setForm({ ...form, website: v })} />
            <TextInput label="Bank Name" value={form.bankName} onChange={(v) => setForm({ ...form, bankName: v })} />
            <TextInput label="Account Holder" value={form.accountHolder} onChange={(v) => setForm({ ...form, accountHolder: v })} />
            <TextInput label="Account Number" value={form.accountNumber} onChange={(v) => setForm({ ...form, accountNumber: v })} />
            <TextInput label="IFSC Code" value={form.ifscCode} onChange={(v) => setForm({ ...form, ifscCode: v.toUpperCase() })} />
            <TextInput label="Branch" value={form.branch} onChange={(v) => setForm({ ...form, branch: v })} />
            <TextInput label="UPI ID (for Payment QR)" value={form.upiId} onChange={(v) => setForm({ ...form, upiId: v })} />
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <TextInput label="Default Invoice & Proforma Terms" value={form.defaultPaymentTerms} onChange={(v) => setForm({ ...form, defaultPaymentTerms: v })} />
            <TextInput label="Default Quotation Terms" value={form.defaultQuoteTerms} onChange={(v) => setForm({ ...form, defaultQuoteTerms: v })} />
          </div>

          <div className="pt-2 flex justify-end">
            <button
              type="submit"
              disabled={saving}
              className="flex items-center gap-2 px-5 py-2.5 bg-[#FF4638] hover:bg-[#E5382B] text-white font-semibold rounded-lg disabled:opacity-60 cursor-pointer"
            >
              <Save className="w-4 h-4" />
              <span>{saving ? 'Saving Settings...' : 'Save Billing Settings for All Users'}</span>
            </button>
          </div>
        </div>
      </form>

      {/* Section 4: Bulk Import Old Invoices / Quotations / Credit Notes / PI */}
      <div className="bg-white border border-slate-200 rounded-xl p-5 space-y-4">
        <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3 pb-3 border-b border-slate-100">
          <div>
            <h3 className="font-display text-base font-bold text-slate-900 flex items-center gap-2">
              <FileSpreadsheet className="w-4 h-4 text-[#FF4638]" /> Bulk Import Old Invoices & Billing Records
            </h3>
            <p className="text-slate-500 mt-0.5">
              Migrate historical Tax Invoices, Quotations, Proforma Invoices, or Credit Notes from Excel/CSV. Rows sharing the same DocumentNumber automatically combine into multi-item invoices.
            </p>
          </div>
          <button
            type="button"
            onClick={handleDownloadTemplate}
            className="flex items-center gap-1.5 px-3.5 py-2 border border-slate-300 bg-white hover:bg-slate-50 text-slate-800 font-medium rounded-lg whitespace-nowrap shrink-0 cursor-pointer"
          >
            <Download className="w-3.5 h-3.5" />
            <span>Download Excel Template</span>
          </button>
        </div>

        <form onSubmit={handleBulkImport} className="space-y-4">
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
            <div>
              <label className="block font-medium text-slate-700 mb-1">
                Default Document Type (when DocType column blank)
              </label>
              <select
                value={defaultDocType}
                onChange={(e) => setDefaultDocType(e.target.value as any)}
                className="w-full px-3 py-2 border border-slate-300 rounded-lg bg-white"
              >
                <option value="tax_invoice">Tax Invoice</option>
                <option value="quotation">Quotation</option>
                <option value="proforma_invoice">Proforma Invoice (PI)</option>
                <option value="credit_note">Credit Note</option>
              </select>
            </div>
            <div>
              <label className="block font-medium text-slate-700 mb-1">If Document # Already Exists</label>
              <select
                value={duplicatePolicy}
                onChange={(e) => setDuplicatePolicy(e.target.value as any)}
                className="w-full px-3 py-2 border border-slate-300 rounded-lg bg-white"
              >
                <option value="skip">Skip Existing Document Numbers</option>
                <option value="error">Report Row Error on Duplicate</option>
              </select>
            </div>
            <div>
              <label className="block font-medium text-slate-700 mb-1">Excel / CSV File (.xlsx, .xls, .csv)</label>
              <label className="w-full flex items-center justify-between gap-2 px-3 py-2 border border-slate-300 rounded-lg bg-slate-50 hover:bg-slate-100 cursor-pointer">
                <span className="truncate text-slate-700 font-medium">
                  {importFile ? importFile.name : 'Choose spreadsheet file...'}
                </span>
                <Upload className="w-4 h-4 text-slate-500 shrink-0" />
                <input
                  type="file"
                  accept=".xlsx,.xls,.csv"
                  onChange={(e) => {
                    setImportFile(e.target.files?.[0] || null);
                    setImportError('');
                  }}
                  className="hidden"
                />
              </label>
            </div>
          </div>

          {importError && (
            <div className="p-3 bg-red-50 border border-red-200 text-red-700 rounded-lg font-medium">
              {importError}
            </div>
          )}

          {importResult && (
            <div className="p-4 bg-slate-50 border border-slate-200 rounded-xl space-y-2">
              <p className="font-semibold text-slate-900">
                Import Summary for <span className="font-mono">{importResult.fileName}</span>:
              </p>
              <div className="flex flex-wrap gap-4 text-xs tabular-nums">
                <span className="font-semibold text-emerald-700">
                  Imported: {importResult.importedCount} documents
                </span>
                <span className="font-medium text-amber-700">
                  Skipped Duplicates: {importResult.skippedDuplicates.length}
                </span>
                <span className={`font-medium ${importResult.errorCount > 0 ? 'text-red-700' : 'text-slate-600'}`}>
                  Errors: {importResult.errorCount}
                </span>
              </div>
              {importResult.errors.length > 0 && (
                <div className="max-h-36 overflow-y-auto pt-2 border-t border-slate-200 space-y-1 text-[11px] text-red-700">
                  {importResult.errors.map((err, i) => (
                    <p key={i}>
                      Row {err.row} {err.docCode ? `(${err.docCode})` : ''}: {err.error}
                    </p>
                  ))}
                </div>
              )}
            </div>
          )}

          <div className="flex justify-end">
            <button
              type="submit"
              disabled={importing || !importFile}
              className="flex items-center gap-2 px-4 py-2 bg-slate-900 hover:bg-slate-800 text-white font-medium rounded-lg disabled:opacity-50 cursor-pointer"
            >
              <Upload className="w-3.5 h-3.5" />
              <span>{importing ? 'Importing Documents...' : 'Upload & Import Historical Invoices'}</span>
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}

function TextInput({ label, value, onChange }: { label: string; value: string; onChange: (v: string) => void }) {
  return (
    <div>
      <label className="block font-medium text-slate-700 mb-1">{label}</label>
      <input
        type="text"
        value={value || ''}
        onChange={(e) => onChange(e.target.value)}
        className="w-full px-3 py-2 border border-slate-300 rounded-lg"
      />
    </div>
  );
}
