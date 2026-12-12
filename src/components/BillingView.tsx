import React, { useEffect, useState } from 'react';
import {
  ArrowRightLeft,
  Building2,
  CheckCircle2,
  CreditCard,
  Download,
  Eye,
  FileCheck2,
  FileMinus2,
  FilePlus2,
  FileSpreadsheet,
  FileText,
  Link2,
  Mail,
  Pencil,
  Plus,
  Printer,
  Search,
  Send,
  Settings2,
  Trash2,
  X,
} from 'lucide-react';
import { useAuth } from '../context/AuthContext.tsx';
import { amountToInrWords } from '../lib/inrWords.ts';
import { getNextDocNumberPreviewForType } from '../lib/billingNumbering.ts';
import { openRazorpayCheckout } from '../lib/razorpayCheckout.ts';
import {
  BillingDocRecord,
  BillingDocType,
  BillingDocumentPreview,
  SellerBillingProfile,
} from './BillingDocumentPreview.tsx';
import { BillingSettingsPanel } from './BillingSettingsPanel.tsx';

const INDIAN_STATES = [
  '09-UTTAR PRADESH',
  '07-DELHI',
  '06-HARYANA',
  '27-MAHARASHTRA',
  '29-KARNATAKA',
  '33-TAMIL NADU',
  '24-GUJARAT',
  '08-RAJASTHAN',
  '36-TELANGANA',
  '19-WEST BENGAL',
  '23-MADHYA PRADESH',
  '03-PUNJAB',
  '10-BIHAR',
  '21-ODISHA',
  '32-KERALA',
];

const CREDIT_REASONS = [
  'Sales Return / Cancellation',
  'Post-Sale Discount',
  'Rate / Billing Difference',
  'Deficiency in Service',
  'Duplicate Invoice Correction',
  'Other Adjustment',
];

export interface BillingPrefill {
  docType: BillingDocType;
  leadId: number;
}

function getDocMeta(docType: BillingDocType) {
  switch (docType) {
    case 'quotation':
      return {
        label: 'Quotation',
        plural: 'Quotations',
        codeHint: 'QT2026-1001',
        statuses: ['Draft', 'Sent', 'Accepted', 'Converted', 'Declined'],
      };
    case 'proforma_invoice':
      return {
        label: 'Proforma Invoice',
        plural: 'Proforma Invoices',
        codeHint: 'PI2026-1001',
        statuses: ['Draft', 'Issued', 'Converted', 'Paid', 'Cancelled'],
      };
    case 'tax_invoice':
      return {
        label: 'Tax Invoice',
        plural: 'Tax Invoices',
        codeHint: 'INV2026-2720',
        statuses: ['Draft', 'Issued', 'Partially Paid', 'Paid', 'Cancelled'],
      };
    case 'credit_note':
      return {
        label: 'Credit Note',
        plural: 'Credit Notes',
        codeHint: 'CN2026-1001',
        statuses: ['Draft', 'Issued', 'Adjusted', 'Refunded', 'Cancelled'],
      };
  }
}

export function BillingView({
  prefill,
  onClearPrefill,
}: {
  prefill?: BillingPrefill | null;
  onClearPrefill?: () => void;
}) {
  const { apiFetch, hasPermission } = useAuth();
  const [documents, setDocuments] = useState<BillingDocRecord[]>([]);
  const [profile, setProfile] = useState<SellerBillingProfile | null>(null);
  const [leadsOptions, setLeadsOptions] = useState<any[]>([]);
  const [loading, setLoading] = useState(true);

  const [docTypeFilter, setDocTypeFilter] = useState<'all' | BillingDocType>('all');
  const [statusFilter, setStatusFilter] = useState('all');
  const [search, setSearch] = useState('');

  const [previewDoc, setPreviewDoc] = useState<BillingDocRecord | null>(null);
  const [editorState, setEditorState] = useState<{
    mode: 'create' | 'edit';
    docType: BillingDocType;
    existing?: BillingDocRecord;
    prefillLeadId?: number;
    sourceInvoice?: BillingDocRecord;
  } | null>(null);
  const [showProfileModal, setShowProfileModal] = useState(false);
  const [downloadingId, setDownloadingId] = useState<number | null>(null);
  const [collectingDocId, setCollectingDocId] = useState<number | null>(null);
  const [copyingLinkDocId, setCopyingLinkDocId] = useState<number | null>(null);
  const [emailTargetDoc, setEmailTargetDoc] = useState<BillingDocRecord | null>(null);
  const [smtpStatus, setSmtpStatus] = useState<{ configured: boolean; fromEmail: string; host: string } | null>(null);
  const [actionBanner, setActionBanner] = useState<{ type: 'success' | 'error'; text: string } | null>(null);

  const canManage = hasPermission('billing:manage');
  const canEditProfile = hasPermission('settings:manage');

  const loadData = async () => {
    setLoading(true);
    try {
      const params = new URLSearchParams();
      if (docTypeFilter !== 'all') params.set('docType', docTypeFilter);
      if (statusFilter !== 'all') params.set('status', statusFilter);
      if (search.trim()) params.set('search', search.trim());

      const [billingRes, leadsRes, smtpRes] = await Promise.all([
        apiFetch(`/api/billing?${params.toString()}`),
        apiFetch('/api/leads?limit=100'),
        apiFetch('/api/billing/smtp-status'),
      ]);
      if (billingRes.ok) {
        const json = await billingRes.json();
        setDocuments(json.documents || []);
        setProfile(json.profile || null);
      }
      if (leadsRes.ok) {
        const lj = await leadsRes.json();
        setLeadsOptions(lj.leads || []);
      }
      if (smtpRes.ok) {
        setSmtpStatus(await smtpRes.json());
      }
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    const t = setTimeout(loadData, 150);
    return () => clearTimeout(t);
  }, [docTypeFilter, statusFilter, search]);

  const handleDownloadPdf = async (doc: BillingDocRecord) => {
    setDownloadingId(doc.id);
    setActionBanner(null);
    try {
      const res = await apiFetch(`/api/billing/${doc.id}/pdf`);
      if (!res.ok) {
        const j = await res.json().catch(() => ({}));
        setActionBanner({ type: 'error', text: j.error || `Failed to download ${doc.docCode} PDF.` });
        return;
      }
      const blob = await res.blob();
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `${doc.docCode.replace(/[^a-zA-Z0-9_-]/g, '_')}.pdf`;
      a.click();
      URL.revokeObjectURL(url);
    } finally {
      setDownloadingId(null);
    }
  };

  const handleCopyPaymentLink = async (doc: BillingDocRecord) => {
    setCopyingLinkDocId(doc.id);
    setActionBanner(null);
    try {
      const res = await apiFetch(`/api/payments/invoice/${doc.id}/link`, {
        method: 'POST',
        body: JSON.stringify({}),
      });
      const json = await res.json();
      if (!res.ok) {
        setActionBanner({ type: 'error', text: json.error || `Failed to create payment link for ${doc.docCode}.` });
        return;
      }
      const shareUrl = json.link?.shareUrl || '';
      if (shareUrl && navigator.clipboard) {
        await navigator.clipboard.writeText(shareUrl).catch(() => {});
      }
      setActionBanner({
        type: 'success',
        text: `Payment link for ${doc.docCode} copied to clipboard: ${shareUrl}`,
      });
    } catch (err: any) {
      setActionBanner({ type: 'error', text: err?.message || 'Unable to generate payment link.' });
    } finally {
      setCopyingLinkDocId(null);
    }
  };

  const handlePayOnline = async (doc: BillingDocRecord) => {
    setCollectingDocId(doc.id);
    setActionBanner(null);
    try {
      const orderRes = await apiFetch(`/api/payments/invoice/${doc.id}/order`, {
        method: 'POST',
        body: JSON.stringify({}),
      });
      const order = await orderRes.json();
      if (!orderRes.ok) {
        throw new Error(order.error || 'Failed to initiate Razorpay checkout.');
      }

      await openRazorpayCheckout({
        key: order.keyId,
        amount: order.amountPaise,
        currency: order.currency,
        name: order.businessName,
        description: order.description,
        order_id: order.orderId,
        prefill: order.prefill,
        theme: { color: order.themeColor || '#FF4638' },
        handler: async (checkoutResult) => {
          try {
            const verifyRes = await apiFetch(`/api/payments/invoice/${doc.id}/verify`, {
              method: 'POST',
              body: JSON.stringify(checkoutResult),
            });
            const verifyJson = await verifyRes.json();
            if (!verifyRes.ok) {
              throw new Error(verifyJson.error || 'Payment signature verification failed.');
            }

            setActionBanner({
              type: 'success',
              text: `Payment captured for ${doc.docCode} via Razorpay (${checkoutResult.razorpay_payment_id}).`,
            });
            await loadData();
            if (previewDoc?.id === doc.id && verifyJson.document) {
              setPreviewDoc((prev) =>
                prev
                  ? {
                      ...prev,
                      status: verifyJson.document.status || prev.status,
                      amountPaid: Number(verifyJson.document.amountPaid ?? prev.amountPaid),
                    }
                  : prev
              );
            }
          } catch (vErr: any) {
            setActionBanner({
              type: 'error',
              text: vErr?.message || 'Online payment verification failed.',
            });
          } finally {
            setCollectingDocId(null);
          }
        },
        modal: {
          ondismiss: () => setCollectingDocId(null),
        },
      });
    } catch (err: any) {
      setActionBanner({ type: 'error', text: err?.message || 'Online payment could not be completed.' });
      setCollectingDocId(null);
    }
  };

  const resolveRecipientEmail = (doc: BillingDocRecord): string => {
    if (doc.billToEmail) return doc.billToEmail;
    if (doc.leadId) {
      const lead = leadsOptions.find((l) => l.id === doc.leadId);
      if (lead?.email) return lead.email;
    }
    return '';
  };

  useEffect(() => {
    if (prefill && profile) {
      setEditorState({
        mode: 'create',
        docType: prefill.docType,
        prefillLeadId: prefill.leadId,
      });
      onClearPrefill?.();
    }
  }, [prefill, profile]);

  const handleConvertToInvoice = async (sourceId: number) => {
    const res = await apiFetch(`/api/billing/${sourceId}/convert-to-invoice`, { method: 'POST' });
    if (res.ok) {
      const json = await res.json();
      await loadData();
      if (json.invoice || json.document) {
        setPreviewDoc(json.invoice || json.document);
      }
    }
  };

  const handleConvertToProforma = async (quoteId: number) => {
    const res = await apiFetch(`/api/billing/${quoteId}/convert-to-proforma`, { method: 'POST' });
    if (res.ok) {
      const json = await res.json();
      await loadData();
      if (json.proforma || json.document) {
        setPreviewDoc(json.proforma || json.document);
      }
    }
  };

  const handleUpdateStatus = async (id: number, status: string) => {
    const res = await apiFetch(`/api/billing/${id}`, {
      method: 'PATCH',
      body: JSON.stringify({ status }),
    });
    if (res.ok) {
      loadData();
    }
  };

  const handleDelete = async (id: number) => {
    const res = await apiFetch(`/api/billing/${id}`, { method: 'DELETE' });
    if (res.ok) {
      if (previewDoc?.id === id) setPreviewDoc(null);
      loadData();
    }
  };

  const quotes = documents.filter((d) => d.docType === 'quotation');
  const proformas = documents.filter((d) => d.docType === 'proforma_invoice');
  const invoices = documents.filter((d) => d.docType === 'tax_invoice');
  const creditNotes = documents.filter((d) => d.docType === 'credit_note');

  const quotedTotal = quotes.reduce((s, q) => s + Number(q.totalAmount || 0), 0);
  const proformaTotal = proformas.reduce((s, p) => s + Number(p.totalAmount || 0), 0);
  const invoicedTotal = invoices.reduce((s, i) => s + Number(i.totalAmount || 0), 0);
  const creditTotal = creditNotes
    .filter((c) => c.status !== 'Cancelled')
    .reduce((s, c) => s + Number(c.totalAmount || 0), 0);
  const collectedTotal = invoices.reduce(
    (s, i) => s + (i.status === 'Paid' ? Number(i.totalAmount || 0) : Number(i.amountPaid || 0)),
    0
  );
  const netReceivable = Math.max(0, invoicedTotal - creditTotal - collectedTotal);

  return (
    <div className="space-y-5">
      {/* Header */}
      <div className="flex flex-col xl:flex-row xl:items-center xl:justify-between gap-4 no-print">
        <div>
          <h1 className="font-display text-2xl font-bold text-slate-900">
            Quotations, Proforma, Invoices & Credit Notes
          </h1>
          <p className="text-sm text-slate-500">
            Generate GST-compliant quotations, proforma invoices, watermark-free tax invoices, and credit notes
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {canEditProfile && profile && (
            <button
              type="button"
              onClick={() => setShowProfileModal(true)}
              className="flex items-center gap-1.5 px-3 py-2 text-xs font-medium text-slate-700 bg-white border border-slate-300 rounded-lg hover:bg-slate-50 whitespace-nowrap cursor-pointer"
            >
              <Settings2 className="w-3.5 h-3.5" />
              <span>Billing Setup & Bulk Import</span>
            </button>
          )}
          {canManage && (
            <>
              <button
                type="button"
                onClick={() => setEditorState({ mode: 'create', docType: 'quotation' })}
                className="flex items-center gap-1.5 px-3 py-2 text-xs font-medium text-slate-900 bg-white border border-slate-300 hover:bg-slate-50 rounded-lg whitespace-nowrap cursor-pointer"
              >
                <FilePlus2 className="w-3.5 h-3.5 text-slate-600" />
                <span>+ Quotation</span>
              </button>
              <button
                type="button"
                onClick={() => setEditorState({ mode: 'create', docType: 'proforma_invoice' })}
                className="flex items-center gap-1.5 px-3 py-2 text-xs font-medium text-slate-900 bg-white border border-slate-300 hover:bg-slate-50 rounded-lg whitespace-nowrap cursor-pointer"
              >
                <FileSpreadsheet className="w-3.5 h-3.5 text-amber-600" />
                <span>+ Proforma Invoice</span>
              </button>
              <button
                type="button"
                onClick={() => setEditorState({ mode: 'create', docType: 'credit_note' })}
                className="flex items-center gap-1.5 px-3 py-2 text-xs font-medium text-slate-900 bg-white border border-slate-300 hover:bg-slate-50 rounded-lg whitespace-nowrap cursor-pointer"
              >
                <FileMinus2 className="w-3.5 h-3.5 text-rose-600" />
                <span>+ Credit Note</span>
              </button>
              <button
                type="button"
                onClick={() => setEditorState({ mode: 'create', docType: 'tax_invoice' })}
                className="flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium text-white bg-[#FF4638] hover:bg-[#E5382B] rounded-lg whitespace-nowrap cursor-pointer"
              >
                <Plus className="w-3.5 h-3.5" />
                <span>+ Tax Invoice</span>
              </button>
            </>
          )}
        </div>
      </div>

      {actionBanner && (
        <div
          className={`p-3 rounded-xl border text-xs font-medium flex items-center justify-between no-print ${
            actionBanner.type === 'success'
              ? 'bg-emerald-50 border-emerald-200 text-emerald-800'
              : 'bg-red-50 border-red-200 text-red-700'
          }`}
        >
          <span className="flex items-center gap-2">
            {actionBanner.type === 'success' && <CheckCircle2 className="w-4 h-4 shrink-0" />}
            {actionBanner.text}
          </span>
          <button type="button" onClick={() => setActionBanner(null)} className="cursor-pointer opacity-70 hover:opacity-100">
            <X className="w-4 h-4" />
          </button>
        </div>
      )}

      {/* KPI Strip */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-4 no-print">
        <div className="bg-white border border-slate-200 rounded-xl p-4">
          <p className="text-xs text-slate-500">Quotations & Proformas</p>
          <p className="font-display text-2xl font-bold text-slate-900 tabular-nums mt-1">
            {quotes.length} / {proformas.length}
          </p>
          <p className="text-[11px] text-slate-400 tabular-nums mt-0.5">
            Quote: ₹{quotedTotal.toLocaleString('en-IN')} · PI: ₹{proformaTotal.toLocaleString('en-IN')}
          </p>
        </div>
        <div className="bg-white border border-slate-200 rounded-xl p-4">
          <p className="text-xs text-slate-500">Tax Invoices Issued</p>
          <p className="font-display text-2xl font-bold text-slate-900 tabular-nums mt-1">{invoices.length}</p>
          <p className="text-[11px] text-slate-400 tabular-nums mt-0.5">
            Gross Billed: ₹{invoicedTotal.toLocaleString('en-IN')}
          </p>
        </div>
        <div className="bg-white border border-slate-200 rounded-xl p-4">
          <p className="text-xs text-slate-500">Credit Notes Issued</p>
          <p className="font-display text-2xl font-bold text-rose-700 tabular-nums mt-1">
            {creditNotes.length}
          </p>
          <p className="text-[11px] text-slate-400 tabular-nums mt-0.5">
            Credited: ₹{creditTotal.toLocaleString('en-IN')}
          </p>
        </div>
        <div className="bg-white border border-slate-200 rounded-xl p-4">
          <p className="text-xs text-slate-500">Collected / Net Receivable</p>
          <p className="font-display text-2xl font-bold text-emerald-700 tabular-nums mt-1">
            ₹{collectedTotal.toLocaleString('en-IN')}
          </p>
          <p className="text-[11px] text-[#FF4638] tabular-nums mt-0.5">
            Due (net of CN): ₹{netReceivable.toLocaleString('en-IN')}
          </p>
        </div>
      </div>

      {/* Filters */}
      <div className="bg-white border border-slate-200 rounded-xl p-4 flex flex-wrap items-center justify-between gap-3 no-print">
        <div className="flex flex-wrap items-center gap-1 border border-slate-200 rounded-lg p-1 bg-slate-50">
          {[
            { id: 'all', label: 'All' },
            { id: 'quotation', label: 'Quotations' },
            { id: 'proforma_invoice', label: 'Proforma Invoices' },
            { id: 'tax_invoice', label: 'Tax Invoices' },
            { id: 'credit_note', label: 'Credit Notes' },
          ].map((tab) => (
            <button
              key={tab.id}
              type="button"
              onClick={() => setDocTypeFilter(tab.id as any)}
              className={`px-3 py-1.5 rounded-md text-xs font-medium cursor-pointer transition-colors ${
                docTypeFilter === tab.id ? 'bg-white text-slate-900 shadow-xs' : 'text-slate-500 hover:text-slate-800'
              }`}
            >
              {tab.label}
            </button>
          ))}
        </div>

        <div className="flex flex-wrap items-center gap-2 flex-1 justify-end">
          <div className="relative w-full sm:w-64">
            <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
            <input
              type="text"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Search #, customer, ref invoice, GSTIN..."
              className="w-full pl-8 pr-3 py-2 text-xs border border-slate-300 rounded-lg focus:outline-none focus:border-[#FF4638]"
            />
          </div>
          <select
            value={statusFilter}
            onChange={(e) => setStatusFilter(e.target.value)}
            className="px-3 py-2 text-xs border border-slate-300 rounded-lg bg-white"
          >
            <option value="all">All Statuses</option>
            <option value="Draft">Draft</option>
            <option value="Sent">Sent</option>
            <option value="Accepted">Accepted</option>
            <option value="Converted">Converted</option>
            <option value="Issued">Issued</option>
            <option value="Partially Paid">Partially Paid</option>
            <option value="Paid">Paid</option>
            <option value="Adjusted">Adjusted</option>
            <option value="Refunded">Refunded</option>
            <option value="Cancelled">Cancelled</option>
          </select>
        </div>
      </div>

      {/* Documents Table */}
      <div className="bg-white border border-slate-200 rounded-xl overflow-hidden no-print">
        <div className="overflow-x-auto">
          <table className="w-full text-left text-xs">
            <thead className="bg-slate-50 border-b border-slate-200 text-slate-500">
              <tr>
                <th className="p-3.5 font-medium">Document #</th>
                <th className="p-3.5 font-medium">Type</th>
                <th className="p-3.5 font-medium">Party / Bill To</th>
                <th className="p-3.5 font-medium">Date / Reference</th>
                <th className="p-3.5 font-medium">Taxable / GST</th>
                <th className="p-3.5 font-medium text-right">Total</th>
                <th className="p-3.5 font-medium">Status</th>
                <th className="p-3.5 font-medium text-right">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {loading ? (
                <tr>
                  <td colSpan={8} className="p-8 text-center text-slate-400">
                    Loading billing documents...
                  </td>
                </tr>
              ) : documents.length === 0 ? (
                <tr>
                  <td colSpan={8} className="p-10 text-center space-y-3">
                    <p className="text-sm text-slate-500">No documents match your filters.</p>
                    {canManage && (
                      <div className="flex flex-wrap items-center justify-center gap-2">
                        <button
                          type="button"
                          onClick={() => setEditorState({ mode: 'create', docType: 'quotation' })}
                          className="px-3.5 py-2 text-xs font-medium border border-slate-300 rounded-lg cursor-pointer"
                        >
                          Create Quotation
                        </button>
                        <button
                          type="button"
                          onClick={() => setEditorState({ mode: 'create', docType: 'proforma_invoice' })}
                          className="px-3.5 py-2 text-xs font-medium border border-slate-300 rounded-lg cursor-pointer"
                        >
                          Create Proforma Invoice
                        </button>
                        <button
                          type="button"
                          onClick={() => setEditorState({ mode: 'create', docType: 'tax_invoice' })}
                          className="px-3.5 py-2 text-xs font-medium bg-[#FF4638] text-white rounded-lg cursor-pointer"
                        >
                          Create Tax Invoice
                        </button>
                        <button
                          type="button"
                          onClick={() => setEditorState({ mode: 'create', docType: 'credit_note' })}
                          className="px-3.5 py-2 text-xs font-medium border border-slate-300 rounded-lg cursor-pointer"
                        >
                          Create Credit Note
                        </button>
                      </div>
                    )}
                  </td>
                </tr>
              ) : (
                documents.map((doc) => {
                  const meta = getDocMeta(doc.docType);
                  const gstTotal = doc.cgstAmount + doc.sgstAmount + doc.igstAmount;

                  return (
                    <tr key={doc.id} className="hover:bg-slate-50 transition-colors">
                      <td className="p-3.5">
                        <button
                          type="button"
                          onClick={() => setPreviewDoc(doc)}
                          className="font-mono font-semibold text-slate-900 hover:text-[#FF4638] cursor-pointer"
                        >
                          {doc.docCode}
                        </button>
                        {doc.leadCode && <p className="text-[11px] text-slate-400 font-mono">{doc.leadCode}</p>}
                      </td>
                      <td className="p-3.5">
                        <span className="inline-flex items-center gap-1.5 font-medium text-slate-800 whitespace-nowrap">
                          {doc.docType === 'tax_invoice' && <FileCheck2 className="w-3.5 h-3.5 text-[#FF4638]" />}
                          {doc.docType === 'proforma_invoice' && <FileSpreadsheet className="w-3.5 h-3.5 text-amber-600" />}
                          {doc.docType === 'credit_note' && <FileMinus2 className="w-3.5 h-3.5 text-rose-600" />}
                          {doc.docType === 'quotation' && <FileText className="w-3.5 h-3.5 text-slate-500" />}
                          <span>{meta.label}</span>
                        </span>
                      </td>
                      <td className="p-3.5">
                        <p className="font-semibold text-slate-900">{doc.companyName || doc.customerName}</p>
                        <p className="text-[11px] text-slate-500">
                          {doc.billToGstin ? `GSTIN: ${doc.billToGstin}` : doc.customerName}
                        </p>
                      </td>
                      <td className="p-3.5 tabular-nums text-slate-700">
                        <p>{new Date(doc.issueDate).toLocaleDateString('en-GB', { day: '2-digit', month: 'short', year: 'numeric' })}</p>
                        {doc.referenceDocCode ? (
                          <p className="text-[11px] text-slate-500 font-mono">Ref: {doc.referenceDocCode}</p>
                        ) : doc.dueDate ? (
                          <p className="text-[11px] text-slate-400">
                            {doc.docType === 'quotation' ? 'Valid: ' : 'Due: '}
                            {new Date(doc.dueDate).toLocaleDateString('en-GB', { day: '2-digit', month: 'short', year: 'numeric' })}
                          </p>
                        ) : null}
                      </td>
                      <td className="p-3.5 tabular-nums text-slate-700">
                        <p>₹{doc.taxableAmount.toLocaleString('en-IN')}</p>
                        <p className="text-[11px] text-slate-400">
                          GST: ₹{gstTotal.toLocaleString('en-IN')} ({doc.taxMode === 'intra_state' ? 'CGST+SGST' : 'IGST'})
                        </p>
                      </td>
                      <td
                        className={`p-3.5 text-right font-mono font-bold tabular-nums ${
                          doc.docType === 'credit_note' ? 'text-rose-700' : 'text-slate-900'
                        }`}
                      >
                        {doc.docType === 'credit_note' ? '−' : ''}₹
                        {doc.totalAmount.toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
                      </td>
                      <td className="p-3.5">
                        {canManage ? (
                          <select
                            value={doc.status}
                            onChange={(e) => handleUpdateStatus(doc.id, e.target.value)}
                            className={`px-2 py-1 rounded-md border text-[11px] font-medium bg-white ${
                              doc.status === 'Paid' || doc.status === 'Accepted' || doc.status === 'Adjusted'
                                ? 'border-emerald-300 text-emerald-700'
                                : doc.status === 'Cancelled' || doc.status === 'Declined'
                                  ? 'border-red-300 text-red-700'
                                  : 'border-slate-300 text-slate-700'
                            }`}
                          >
                            {meta.statuses.map((st) => (
                              <option key={st} value={st}>
                                {st}
                              </option>
                            ))}
                          </select>
                        ) : (
                          <span className="font-medium text-slate-800">{doc.status}</span>
                        )}
                      </td>
                      <td className="p-3.5 text-right">
                        <div className="inline-flex items-center gap-1.5">
                          <button
                            type="button"
                            onClick={() => setPreviewDoc(doc)}
                            title="View Document"
                            className="p-1.5 border border-slate-200 rounded-md text-slate-600 hover:text-slate-900 hover:bg-slate-100 cursor-pointer"
                          >
                            <Eye className="w-3.5 h-3.5" />
                          </button>
                          <button
                            type="button"
                            disabled={downloadingId === doc.id}
                            onClick={() => handleDownloadPdf(doc)}
                            title="Download PDF"
                            className="p-1.5 border border-slate-200 rounded-md text-slate-600 hover:text-slate-900 hover:bg-slate-100 disabled:opacity-50 cursor-pointer"
                          >
                            <Download className="w-3.5 h-3.5" />
                          </button>
                          {canManage && (
                            <>
                              {doc.docType !== 'credit_note' &&
                                doc.status !== 'Paid' &&
                                doc.status !== 'Cancelled' &&
                                Number(doc.totalAmount || 0) - Number(doc.amountPaid || 0) >= 1 && (
                                  <>
                                    <button
                                      type="button"
                                      disabled={collectingDocId === doc.id}
                                      onClick={() => handlePayOnline(doc)}
                                      title="Collect Online Payment via Razorpay"
                                      className="p-1.5 border border-emerald-200 bg-emerald-50/70 rounded-md text-emerald-700 hover:bg-emerald-600 hover:text-white disabled:opacity-50 cursor-pointer transition-colors"
                                    >
                                      <CreditCard className="w-3.5 h-3.5" />
                                    </button>
                                    <button
                                      type="button"
                                      disabled={copyingLinkDocId === doc.id}
                                      onClick={() => handleCopyPaymentLink(doc)}
                                      title="Generate & Copy Shareable Payment Link"
                                      className="p-1.5 border border-slate-200 rounded-md text-slate-600 hover:text-[#FF4638] hover:border-[#FF4638]/40 hover:bg-[#FF4638]/5 disabled:opacity-50 cursor-pointer"
                                    >
                                      <Link2 className="w-3.5 h-3.5" />
                                    </button>
                                  </>
                                )}
                              <button
                                type="button"
                                onClick={() => setEmailTargetDoc(doc)}
                                title="Mail Document to Client"
                                className="p-1.5 border border-slate-200 rounded-md text-slate-600 hover:text-[#FF4638] hover:border-[#FF4638]/40 hover:bg-[#FF4638]/5 cursor-pointer"
                              >
                                <Mail className="w-3.5 h-3.5" />
                              </button>
                              <button
                                type="button"
                                onClick={() =>
                                  setEditorState({
                                    mode: 'edit',
                                    docType: doc.docType,
                                    existing: doc,
                                  })
                                }
                                title="Edit Document"
                                className="p-1.5 border border-slate-200 rounded-md text-slate-600 hover:text-slate-900 hover:bg-slate-100 cursor-pointer"
                              >
                                <Pencil className="w-3.5 h-3.5" />
                              </button>
                              {doc.docType === 'quotation' && doc.status !== 'Converted' && (
                                <>
                                  <button
                                    type="button"
                                    onClick={() => handleConvertToProforma(doc.id)}
                                    title="Convert Quotation to Proforma Invoice"
                                    className="px-2 py-1.5 border border-amber-300 text-amber-800 hover:bg-amber-600 hover:text-white rounded-md text-[11px] font-medium inline-flex items-center gap-1 cursor-pointer transition-colors whitespace-nowrap"
                                  >
                                    <ArrowRightLeft className="w-3 h-3" />
                                    <span>Proforma</span>
                                  </button>
                                  <button
                                    type="button"
                                    onClick={() => handleConvertToInvoice(doc.id)}
                                    title="Convert Quotation to Tax Invoice"
                                    className="px-2 py-1.5 border border-[#FF4638]/40 text-[#FF4638] hover:bg-[#FF4638] hover:text-white rounded-md text-[11px] font-medium inline-flex items-center gap-1 cursor-pointer transition-colors whitespace-nowrap"
                                  >
                                    <ArrowRightLeft className="w-3 h-3" />
                                    <span>Tax Invoice</span>
                                  </button>
                                </>
                              )}
                              {doc.docType === 'proforma_invoice' && doc.status !== 'Converted' && (
                                <button
                                  type="button"
                                  onClick={() => handleConvertToInvoice(doc.id)}
                                  title="Convert Proforma Invoice to Tax Invoice"
                                  className="px-2 py-1.5 border border-[#FF4638]/40 text-[#FF4638] hover:bg-[#FF4638] hover:text-white rounded-md text-[11px] font-medium inline-flex items-center gap-1 cursor-pointer transition-colors whitespace-nowrap"
                                >
                                  <ArrowRightLeft className="w-3 h-3" />
                                  <span>Convert to Tax Invoice</span>
                                </button>
                              )}
                              {doc.docType === 'tax_invoice' && (
                                <button
                                  type="button"
                                  onClick={() =>
                                    setEditorState({
                                      mode: 'create',
                                      docType: 'credit_note',
                                      sourceInvoice: doc,
                                    })
                                  }
                                  title="Issue Credit Note against this Tax Invoice"
                                  className="px-2 py-1.5 border border-rose-300 text-rose-700 hover:bg-rose-600 hover:text-white rounded-md text-[11px] font-medium inline-flex items-center gap-1 cursor-pointer transition-colors whitespace-nowrap"
                                >
                                  <FileMinus2 className="w-3 h-3" />
                                  <span>Credit Note</span>
                                </button>
                              )}
                              <button
                                type="button"
                                onClick={() => handleDelete(doc.id)}
                                title="Delete Document"
                                className="p-1.5 border border-slate-200 rounded-md text-slate-400 hover:text-red-600 hover:border-red-200 cursor-pointer"
                              >
                                <Trash2 className="w-3.5 h-3.5" />
                              </button>
                            </>
                          )}
                        </div>
                      </td>
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </div>
      </div>

      {/* Document Preview & Print PDF Modal */}
      {previewDoc && profile && (
        <div className="fixed inset-0 z-50 bg-slate-900/60 overflow-y-auto p-4 sm:p-8 print-only-container">
          <div className="max-w-[820px] mx-auto space-y-3">
            <div className="bg-slate-900 text-white px-4 py-3 rounded-xl flex flex-wrap items-center justify-between gap-3 no-print">
              <div className="text-xs">
                <p className="font-semibold">
                  {getDocMeta(previewDoc.docType).label}: {previewDoc.docCode}
                </p>
                <p className="text-slate-400">Clean watermark-free layout · Ready for Print / Save as PDF</p>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                {canManage && previewDoc.docType === 'quotation' && previewDoc.status !== 'Converted' && (
                  <button
                    type="button"
                    onClick={() => handleConvertToProforma(previewDoc.id)}
                    className="px-3 py-1.5 bg-amber-600 hover:bg-amber-500 text-white rounded-lg text-xs font-medium flex items-center gap-1.5 cursor-pointer"
                  >
                    <ArrowRightLeft className="w-3.5 h-3.5" />
                    Convert to Proforma
                  </button>
                )}
                {canManage &&
                  (previewDoc.docType === 'quotation' || previewDoc.docType === 'proforma_invoice') &&
                  previewDoc.status !== 'Converted' && (
                    <button
                      type="button"
                      onClick={() => handleConvertToInvoice(previewDoc.id)}
                      className="px-3 py-1.5 bg-emerald-600 hover:bg-emerald-500 text-white rounded-lg text-xs font-medium flex items-center gap-1.5 cursor-pointer"
                    >
                      <ArrowRightLeft className="w-3.5 h-3.5" />
                      Convert to Tax Invoice
                    </button>
                  )}
                {canManage && previewDoc.docType === 'tax_invoice' && (
                  <button
                    type="button"
                    onClick={() => {
                      const inv = previewDoc;
                      setPreviewDoc(null);
                      setEditorState({ mode: 'create', docType: 'credit_note', sourceInvoice: inv });
                    }}
                    className="px-3 py-1.5 bg-rose-600 hover:bg-rose-500 text-white rounded-lg text-xs font-medium flex items-center gap-1.5 cursor-pointer"
                  >
                    <FileMinus2 className="w-3.5 h-3.5" />
                    Issue Credit Note
                  </button>
                )}
                <button
                  type="button"
                  disabled={downloadingId === previewDoc.id}
                  onClick={() => handleDownloadPdf(previewDoc)}
                  className="px-3 py-1.5 bg-slate-700 hover:bg-slate-600 text-white rounded-lg text-xs font-medium flex items-center gap-1.5 disabled:opacity-60 cursor-pointer"
                >
                  <Download className="w-3.5 h-3.5" />
                  {downloadingId === previewDoc.id ? 'Downloading...' : 'Download PDF'}
                </button>
                {canManage &&
                  previewDoc.docType !== 'credit_note' &&
                  previewDoc.status !== 'Paid' &&
                  previewDoc.status !== 'Cancelled' &&
                  Number(previewDoc.totalAmount || 0) - Number(previewDoc.amountPaid || 0) >= 1 && (
                    <>
                      <button
                        type="button"
                        disabled={collectingDocId === previewDoc.id}
                        onClick={() => handlePayOnline(previewDoc)}
                        className="px-3 py-1.5 bg-emerald-600 hover:bg-emerald-500 text-white rounded-lg text-xs font-medium flex items-center gap-1.5 disabled:opacity-60 cursor-pointer"
                      >
                        <CreditCard className="w-3.5 h-3.5" />
                        {collectingDocId === previewDoc.id ? 'Processing...' : 'Pay Online'}
                      </button>
                      <button
                        type="button"
                        disabled={copyingLinkDocId === previewDoc.id}
                        onClick={() => handleCopyPaymentLink(previewDoc)}
                        className="px-3 py-1.5 bg-slate-700 hover:bg-slate-600 text-white rounded-lg text-xs font-medium flex items-center gap-1.5 disabled:opacity-60 cursor-pointer"
                      >
                        <Link2 className="w-3.5 h-3.5" />
                        {copyingLinkDocId === previewDoc.id ? 'Copying...' : 'Copy Pay Link'}
                      </button>
                    </>
                  )}
                {canManage && (
                  <button
                    type="button"
                    onClick={() => setEmailTargetDoc(previewDoc)}
                    className="px-3 py-1.5 bg-blue-600 hover:bg-blue-500 text-white rounded-lg text-xs font-medium flex items-center gap-1.5 cursor-pointer"
                  >
                    <Mail className="w-3.5 h-3.5" />
                    Mail to Client
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => window.print()}
                  className="px-3.5 py-1.5 bg-[#FF4638] hover:bg-[#E5382B] text-white rounded-lg text-xs font-medium flex items-center gap-1.5 cursor-pointer"
                >
                  <Printer className="w-3.5 h-3.5" />
                  Print
                </button>
                <button
                  type="button"
                  onClick={() => setPreviewDoc(null)}
                  className="p-1.5 text-slate-300 hover:text-white cursor-pointer"
                >
                  <X className="w-5 h-5" />
                </button>
              </div>
            </div>

            <BillingDocumentPreview doc={previewDoc} profile={profile} />
          </div>
        </div>
      )}

      {/* Create / Edit Modal */}
      {editorState && profile && (
        <BillingEditorModal
          mode={editorState.mode}
          docType={editorState.docType}
          existing={editorState.existing}
          prefillLeadId={editorState.prefillLeadId}
          sourceInvoice={editorState.sourceInvoice}
          leadsOptions={leadsOptions}
          invoicesOptions={documents.filter((d) => d.docType === 'tax_invoice')}
          profile={profile}
          onClose={() => setEditorState(null)}
          onSaved={(savedDoc) => {
            setEditorState(null);
            loadData();
            setPreviewDoc(savedDoc);
          }}
        />
      )}

      {/* Billing Setup, Prefixes, Sign/Stamp & Bulk Import Modal */}
      {showProfileModal && profile && (
        <BillingProfileModal
          profile={profile}
          onClose={() => setShowProfileModal(false)}
          onSaved={(updated) => {
            setProfile(updated);
          }}
          onImported={() => {
            loadData();
          }}
        />
      )}

      {/* Email Invoice / Quotation / PI / Credit Note Modal */}
      {emailTargetDoc && profile && (
        <EmailBillingDocModal
          doc={emailTargetDoc}
          defaultTo={resolveRecipientEmail(emailTargetDoc)}
          profile={profile}
          smtpStatus={smtpStatus}
          onDownloadPdf={() => handleDownloadPdf(emailTargetDoc)}
          onClose={() => setEmailTargetDoc(null)}
          onSent={(sentTo) => {
            setActionBanner({
              type: 'success',
              text: `${getDocMeta(emailTargetDoc.docType).label} ${emailTargetDoc.docCode} emailed to ${sentTo} with PDF attached.`,
            });
            setEmailTargetDoc(null);
            loadData();
          }}
        />
      )}
    </div>
  );
}

function BillingEditorModal({
  mode,
  docType,
  existing,
  prefillLeadId,
  sourceInvoice,
  leadsOptions,
  invoicesOptions,
  profile,
  onClose,
  onSaved,
}: {
  mode: 'create' | 'edit';
  docType: BillingDocType;
  existing?: BillingDocRecord;
  prefillLeadId?: number;
  sourceInvoice?: BillingDocRecord;
  leadsOptions: any[];
  invoicesOptions: BillingDocRecord[];
  profile: SellerBillingProfile;
  onClose: () => void;
  onSaved: (doc: BillingDocRecord) => void;
}) {
  const { apiFetch } = useAuth();
  const meta = getDocMeta(docType);
  const isQuote = docType === 'quotation';
  const isCreditNote = docType === 'credit_note';

  const todayIso = new Date().toISOString().slice(0, 10);
  const defaultDueIso = isQuote
    ? new Date(Date.now() + 15 * 86400000).toISOString().slice(0, 10)
    : todayIso;

  const seedSource = existing || sourceInvoice;

  const [leadId, setLeadId] = useState<string>(
    seedSource?.leadId ? String(seedSource.leadId) : prefillLeadId ? String(prefillLeadId) : ''
  );
  const [referenceDocId, setReferenceDocId] = useState<string>(
    existing?.referenceDocId ? String(existing.referenceDocId) : sourceInvoice ? String(sourceInvoice.id) : ''
  );
  const [referenceDocCode, setReferenceDocCode] = useState<string>(
    existing?.referenceDocCode || sourceInvoice?.docCode || ''
  );
  const [reason, setReason] = useState<string>(
    existing?.reason || (isCreditNote ? 'Sales Return / Cancellation' : '')
  );

  const [docCode, setDocCode] = useState(existing?.docCode || '');
  const [customerName, setCustomerName] = useState(seedSource?.customerName || '');
  const [companyName, setCompanyName] = useState(seedSource?.companyName || '');
  const [billToAddress, setBillToAddress] = useState(seedSource?.billToAddress || '');
  const [billToCity, setBillToCity] = useState(seedSource?.billToCity || '');
  const [billToState, setBillToState] = useState(seedSource?.billToState || 'UTTAR PRADESH');
  const [billToPincode, setBillToPincode] = useState(seedSource?.billToPincode || '');
  const [billToGstin, setBillToGstin] = useState(seedSource?.billToGstin || '');
  const [billToPhone, setBillToPhone] = useState(seedSource?.billToPhone || '');
  const [billToEmail, setBillToEmail] = useState(seedSource?.billToEmail || '');
  const [placeOfSupply, setPlaceOfSupply] = useState(
    seedSource?.placeOfSupply || profile.stateCode || '09-UTTAR PRADESH'
  );
  const [issueDate, setIssueDate] = useState(
    existing?.issueDate ? new Date(existing.issueDate).toISOString().slice(0, 10) : todayIso
  );
  const [dueDate, setDueDate] = useState(
    existing?.dueDate ? new Date(existing.dueDate).toISOString().slice(0, 10) : defaultDueIso
  );
  const [status, setStatus] = useState(existing?.status || (isQuote ? 'Sent' : 'Issued'));
  const [terms, setTerms] = useState(
    existing?.terms ??
      (isQuote
        ? profile.defaultQuoteTerms
        : isCreditNote
          ? 'Credit note issued against referenced invoice. Amount will be adjusted in ledger or refunded as per agreement.'
          : profile.defaultPaymentTerms)
  );
  const [notes, setNotes] = useState(existing?.notes || '');

  const [items, setItems] = useState<
    Array<{
      itemName: string;
      description: string;
      hsnSac: string;
      quantity: string;
      rate: string;
      taxPercent: string;
    }>
  >(
    seedSource?.items?.length
      ? seedSource.items.map((it) => ({
          itemName: it.itemName,
          description: it.description || '',
          hsnSac: it.hsnSac || '',
          quantity: String(it.quantity),
          rate: String(it.rate),
          taxPercent: String(it.taxPercent),
        }))
      : [
          {
            itemName: '',
            description: '',
            hsnSac: '998314',
            quantity: '1',
            rate: '0',
            taxPercent: '18',
          },
        ]
  );

  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');

  const applyLeadPrefill = (idStr: string) => {
    setLeadId(idStr);
    const found = leadsOptions.find((l) => String(l.id) === idStr);
    if (!found) return;
    setCustomerName(found.customerName || '');
    setCompanyName(found.companyName || '');
    setBillToCity(found.city || '');
    setBillToState(found.state || 'UTTAR PRADESH');
    setBillToPhone(found.primaryPhone || '');
    setBillToEmail(found.email || '');
    if (found.state) {
      const matchedState = INDIAN_STATES.find((s) =>
        s.toLowerCase().includes(String(found.state).toLowerCase())
      );
      if (matchedState) setPlaceOfSupply(matchedState);
    }
    if (items.length === 1 && !items[0].itemName && found.serviceInterestedIn) {
      setItems([
        {
          itemName: found.serviceInterestedIn,
          description: '',
          hsnSac: '998314',
          quantity: '1',
          rate: String(Number(found.estimatedDealValue || 0) || 0),
          taxPercent: '18',
        },
      ]);
    }
  };

  const applyInvoicePrefill = (invIdStr: string) => {
    setReferenceDocId(invIdStr);
    const inv = invoicesOptions.find((i) => String(i.id) === invIdStr);
    if (!inv) {
      setReferenceDocCode('');
      return;
    }
    setReferenceDocCode(inv.docCode);
    setLeadId(inv.leadId ? String(inv.leadId) : '');
    setCustomerName(inv.customerName);
    setCompanyName(inv.companyName || '');
    setBillToAddress(inv.billToAddress || '');
    setBillToCity(inv.billToCity || '');
    setBillToState(inv.billToState || 'UTTAR PRADESH');
    setBillToPincode(inv.billToPincode || '');
    setBillToGstin(inv.billToGstin || '');
    setBillToPhone(inv.billToPhone || '');
    setBillToEmail(inv.billToEmail || '');
    setPlaceOfSupply(inv.placeOfSupply || profile.stateCode);
    if (inv.items?.length) {
      setItems(
        inv.items.map((it) => ({
          itemName: it.itemName,
          description: it.description || '',
          hsnSac: it.hsnSac || '',
          quantity: String(it.quantity),
          rate: String(it.rate),
          taxPercent: String(it.taxPercent),
        }))
      );
    }
  };

  useEffect(() => {
    if (prefillLeadId && leadsOptions.length > 0 && mode === 'create' && !sourceInvoice) {
      applyLeadPrefill(String(prefillLeadId));
    }
  }, [prefillLeadId, leadsOptions.length]);

  const isIntraState =
    placeOfSupply.toUpperCase().startsWith('09-') || placeOfSupply.toUpperCase().includes('UTTAR PRADESH');
  const computedSummary = items.reduce(
    (acc, it) => {
      const qty = Math.max(0.01, Number(it.quantity) || 1);
      const rate = Math.max(0, Number(it.rate) || 0);
      const pct = Math.max(0, Number(it.taxPercent) || 0);
      const base = qty * rate;
      const tax = (base * pct) / 100;
      acc.taxable += base;
      acc.tax += tax;
      acc.total += base + tax;
      return acc;
    },
    { taxable: 0, tax: 0, total: 0 }
  );

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    setSaving(true);
    try {
      const payload = {
        docType,
        docCode: docCode.trim() || undefined,
        leadId: leadId ? Number(leadId) : null,
        referenceDocId: referenceDocId ? Number(referenceDocId) : null,
        referenceDocCode: referenceDocCode.trim() || null,
        reason: isCreditNote ? reason.trim() || null : null,
        customerName,
        companyName,
        billToAddress,
        billToCity,
        billToState,
        billToPincode,
        billToGstin,
        billToPhone,
        billToEmail,
        placeOfSupply,
        issueDate,
        dueDate: isCreditNote ? null : dueDate,
        status,
        terms,
        notes,
        items: items.map((it) => ({
          itemName: it.itemName,
          description: it.description,
          hsnSac: it.hsnSac,
          quantity: Number(it.quantity) || 1,
          rate: Number(it.rate) || 0,
          taxPercent: Number(it.taxPercent) || 0,
        })),
      };

      const url = mode === 'edit' && existing ? `/api/billing/${existing.id}` : '/api/billing';
      const method = mode === 'edit' && existing ? 'PATCH' : 'POST';
      const res = await apiFetch(url, { method, body: JSON.stringify(payload) });
      const json = await res.json();
      if (!res.ok) throw new Error(json.error || 'Failed to save document.');
      onSaved(json.document);
    } catch (err: any) {
      setError(err.message || 'Failed to save.');
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 bg-slate-900/55 flex items-center justify-center p-4 no-print">
      <div className="bg-white rounded-xl border border-slate-200 w-full max-w-4xl max-h-[92vh] flex flex-col">
        <div className="p-5 border-b border-slate-200 flex items-center justify-between">
          <div>
            <h2 className="font-display text-lg font-bold text-slate-900">
              {mode === 'edit' ? 'Edit' : 'Create'} {meta.label}
            </h2>
            <p className="text-xs text-slate-500">
              Automatically formats in Digitace GST {meta.label} layout without watermarks
            </p>
          </div>
          <button type="button" onClick={onClose} className="p-1.5 text-slate-400 hover:text-slate-700 cursor-pointer">
            <X className="w-5 h-5" />
          </button>
        </div>

        <form onSubmit={handleSubmit} className="p-5 overflow-y-auto space-y-5 text-xs">
          {error && <div className="p-3 bg-red-50 border border-red-200 text-red-700 rounded-lg">{error}</div>}

          {/* Reference / Lead Link + Doc Code */}
          <div className="grid grid-cols-1 sm:grid-cols-4 gap-3 bg-slate-50 p-4 rounded-xl border border-slate-200">
            {isCreditNote ? (
              <>
                <div className="sm:col-span-2">
                  <label className="block font-medium text-slate-700 mb-1">
                    Original Tax Invoice (Auto-fill)
                  </label>
                  <select
                    value={referenceDocId}
                    onChange={(e) => applyInvoicePrefill(e.target.value)}
                    className="w-full px-3 py-2 border border-slate-300 rounded-lg bg-white"
                  >
                    <option value="">-- Select Tax Invoice or Enter Manually --</option>
                    {invoicesOptions.map((inv) => (
                      <option key={inv.id} value={String(inv.id)}>
                        {inv.docCode} · {inv.companyName || inv.customerName} (₹
                        {Number(inv.totalAmount).toLocaleString('en-IN')})
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="block font-medium text-slate-700 mb-1">Ref. Invoice #</label>
                  <input
                    type="text"
                    value={referenceDocCode}
                    onChange={(e) => setReferenceDocCode(e.target.value)}
                    placeholder="INV2026-2719"
                    className="w-full px-3 py-2 border border-slate-300 rounded-lg bg-white font-mono"
                  />
                </div>
                <div>
                  <label className="block font-medium text-slate-700 mb-1">Credit Reason</label>
                  <select
                    value={CREDIT_REASONS.includes(reason) ? reason : 'Other Adjustment'}
                    onChange={(e) => setReason(e.target.value)}
                    className="w-full px-3 py-2 border border-slate-300 rounded-lg bg-white"
                  >
                    {CREDIT_REASONS.map((r) => (
                      <option key={r} value={r}>
                        {r}
                      </option>
                    ))}
                  </select>
                </div>
              </>
            ) : (
              <div className="sm:col-span-2">
                <label className="block font-medium text-slate-700 mb-1">Link to CRM Lead (Optional Auto-fill)</label>
                <select
                  value={leadId}
                  onChange={(e) => applyLeadPrefill(e.target.value)}
                  className="w-full px-3 py-2 border border-slate-300 rounded-lg bg-white"
                >
                  <option value="">-- Standalone Customer / Manual --</option>
                  {leadsOptions.map((l) => (
                    <option key={l.id} value={String(l.id)}>
                      {l.leadCode} · {l.customerName} {l.companyName ? `(${l.companyName})` : ''}
                    </option>
                  ))}
                </select>
              </div>
            )}

            <div>
              <label className="block font-medium text-slate-700 mb-1">
                {meta.label} # (blank = Auto)
              </label>
              <input
                type="text"
                disabled={mode === 'edit'}
                value={docCode}
                onChange={(e) => setDocCode(e.target.value)}
                placeholder={getNextDocNumberPreviewForType(profile, docType) || meta.codeHint}
                className="w-full px-3 py-2 border border-slate-300 rounded-lg bg-white font-mono disabled:bg-slate-100"
              />
            </div>
            <div>
              <label className="block font-medium text-slate-700 mb-1">Status</label>
              <select
                value={status}
                onChange={(e) => setStatus(e.target.value)}
                className="w-full px-3 py-2 border border-slate-300 rounded-lg bg-white"
              >
                {meta.statuses.map((s) => (
                  <option key={s} value={s}>
                    {s}
                  </option>
                ))}
              </select>
            </div>
          </div>

          {/* Bill To & Dates */}
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
            <div>
              <label className="block font-medium text-slate-700 mb-1">Customer / Contact Name *</label>
              <input
                type="text"
                required
                value={customerName}
                onChange={(e) => setCustomerName(e.target.value)}
                placeholder="Rajesh Sharma"
                className="w-full px-3 py-2 border border-slate-300 rounded-lg"
              />
            </div>
            <div>
              <label className="block font-medium text-slate-700 mb-1">Company / Billing Entity</label>
              <input
                type="text"
                value={companyName}
                onChange={(e) => setCompanyName(e.target.value)}
                placeholder="TECHNOCRAFT ELECTRO SYSTEM"
                className="w-full px-3 py-2 border border-slate-300 rounded-lg"
              />
            </div>
            <div>
              <label className="block font-medium text-slate-700 mb-1">Customer GSTIN (Optional)</label>
              <input
                type="text"
                value={billToGstin}
                onChange={(e) => setBillToGstin(e.target.value.toUpperCase())}
                placeholder="09AUVPG7406M3ZU"
                className="w-full px-3 py-2 border border-slate-300 rounded-lg font-mono uppercase"
              />
            </div>

            <div className="sm:col-span-2">
              <label className="block font-medium text-slate-700 mb-1">Billing Street Address</label>
              <input
                type="text"
                value={billToAddress}
                onChange={(e) => setBillToAddress(e.target.value)}
                placeholder="271/2, SECTOR 2, MADHAVPURAM, DELHI ROAD"
                className="w-full px-3 py-2 border border-slate-300 rounded-lg"
              />
            </div>
            <div>
              <label className="block font-medium text-slate-700 mb-1">Place of Supply (GST State)</label>
              <select
                value={placeOfSupply}
                onChange={(e) => setPlaceOfSupply(e.target.value)}
                className="w-full px-3 py-2 border border-slate-300 rounded-lg bg-white"
              >
                {INDIAN_STATES.map((st) => (
                  <option key={st} value={st}>
                    {st}
                  </option>
                ))}
              </select>
            </div>

            <div>
              <label className="block font-medium text-slate-700 mb-1">City</label>
              <input
                type="text"
                value={billToCity}
                onChange={(e) => setBillToCity(e.target.value)}
                placeholder="Meerut"
                className="w-full px-3 py-2 border border-slate-300 rounded-lg"
              />
            </div>
            <div>
              <label className="block font-medium text-slate-700 mb-1">State</label>
              <input
                type="text"
                value={billToState}
                onChange={(e) => setBillToState(e.target.value)}
                placeholder="UTTAR PRADESH"
                className="w-full px-3 py-2 border border-slate-300 rounded-lg"
              />
            </div>
            <div>
              <label className="block font-medium text-slate-700 mb-1">PIN Code</label>
              <input
                type="text"
                value={billToPincode}
                onChange={(e) => setBillToPincode(e.target.value)}
                placeholder="250002"
                className="w-full px-3 py-2 border border-slate-300 rounded-lg font-mono"
              />
            </div>

            <div>
              <label className="block font-medium text-slate-700 mb-1">Customer Phone</label>
              <input
                type="text"
                value={billToPhone}
                onChange={(e) => setBillToPhone(e.target.value)}
                className="w-full px-3 py-2 border border-slate-300 rounded-lg"
              />
            </div>
            <div>
              <label className="block font-medium text-slate-700 mb-1">Customer Email</label>
              <input
                type="email"
                value={billToEmail}
                onChange={(e) => setBillToEmail(e.target.value)}
                placeholder="client@company.com"
                className="w-full px-3 py-2 border border-slate-300 rounded-lg"
              />
            </div>
            <div>
              <label className="block font-medium text-slate-700 mb-1">{meta.label} Date</label>
              <input
                type="date"
                value={issueDate}
                onChange={(e) => setIssueDate(e.target.value)}
                className="w-full px-3 py-2 border border-slate-300 rounded-lg"
              />
            </div>
            {!isCreditNote && (
              <div>
                <label className="block font-medium text-slate-700 mb-1">
                  {isQuote ? 'Valid Until' : 'Due Date'}
                </label>
                <input
                  type="date"
                  value={dueDate}
                  onChange={(e) => setDueDate(e.target.value)}
                  className="w-full px-3 py-2 border border-slate-300 rounded-lg"
                />
              </div>
            )}
          </div>

          {/* Line Items Builder */}
          <div className="space-y-2.5">
            <div className="flex items-center justify-between">
              <h3 className="font-display font-bold text-sm text-slate-900">Line Items & GST Calculation</h3>
              <button
                type="button"
                onClick={() =>
                  setItems([
                    ...items,
                    { itemName: '', description: '', hsnSac: '998314', quantity: '1', rate: '0', taxPercent: '18' },
                  ])
                }
                className="px-3 py-1.5 border border-slate-300 rounded-lg font-medium text-slate-800 hover:bg-slate-50 flex items-center gap-1 cursor-pointer"
              >
                <Plus className="w-3.5 h-3.5" /> Add Item
              </button>
            </div>

            <div className="border border-slate-200 rounded-xl overflow-hidden">
              <table className="w-full text-left">
                <thead className="bg-slate-50 border-b border-slate-200 text-slate-500">
                  <tr>
                    <th className="p-2.5 w-8">#</th>
                    <th className="p-2.5">Item & Description</th>
                    <th className="p-2.5 w-20">Qty</th>
                    <th className="p-2.5 w-28">Rate (₹)</th>
                    <th className="p-2.5 w-24">GST %</th>
                    <th className="p-2.5 w-28 text-right">Amount (₹)</th>
                    <th className="p-2.5 w-10" />
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {items.map((item, idx) => {
                    const qty = Math.max(0.01, Number(item.quantity) || 1);
                    const rate = Math.max(0, Number(item.rate) || 0);
                    const pct = Math.max(0, Number(item.taxPercent) || 0);
                    const lineTotal = qty * rate * (1 + pct / 100);
                    return (
                      <tr key={idx} className="align-top">
                        <td className="p-2.5 text-slate-500 tabular-nums">{idx + 1}</td>
                        <td className="p-2.5 space-y-1.5">
                          <input
                            type="text"
                            required
                            value={item.itemName}
                            onChange={(e) => {
                              const copy = [...items];
                              copy[idx].itemName = e.target.value;
                              setItems(copy);
                            }}
                            placeholder="e.g. 1 Year Server / Enterprise CRM Setup"
                            className="w-full px-2.5 py-1.5 border border-slate-300 rounded-md font-medium"
                          />
                          <div className="flex gap-2">
                            <input
                              type="text"
                              value={item.description}
                              onChange={(e) => {
                                const copy = [...items];
                                copy[idx].description = e.target.value;
                                setItems(copy);
                              }}
                              placeholder="Optional description..."
                              className="flex-1 px-2.5 py-1 border border-slate-200 rounded-md text-[11px]"
                            />
                            <input
                              type="text"
                              value={item.hsnSac}
                              onChange={(e) => {
                                const copy = [...items];
                                copy[idx].hsnSac = e.target.value;
                                setItems(copy);
                              }}
                              placeholder="HSN/SAC"
                              className="w-24 px-2 py-1 border border-slate-200 rounded-md text-[11px] font-mono"
                            />
                          </div>
                        </td>
                        <td className="p-2.5">
                          <input
                            type="number"
                            step="0.01"
                            min="0.01"
                            value={item.quantity}
                            onChange={(e) => {
                              const copy = [...items];
                              copy[idx].quantity = e.target.value;
                              setItems(copy);
                            }}
                            className="w-full px-2 py-1.5 border border-slate-300 rounded-md tabular-nums"
                          />
                        </td>
                        <td className="p-2.5">
                          <input
                            type="number"
                            step="0.01"
                            min="0"
                            value={item.rate}
                            onChange={(e) => {
                              const copy = [...items];
                              copy[idx].rate = e.target.value;
                              setItems(copy);
                            }}
                            className="w-full px-2 py-1.5 border border-slate-300 rounded-md tabular-nums"
                          />
                        </td>
                        <td className="p-2.5">
                          <select
                            value={item.taxPercent}
                            onChange={(e) => {
                              const copy = [...items];
                              copy[idx].taxPercent = e.target.value;
                              setItems(copy);
                            }}
                            className="w-full px-2 py-1.5 border border-slate-300 rounded-md bg-white tabular-nums"
                          >
                            <option value="0">0%</option>
                            <option value="5">5%</option>
                            <option value="12">12%</option>
                            <option value="18">18%</option>
                            <option value="28">28%</option>
                          </select>
                        </td>
                        <td className="p-2.5 text-right font-mono font-semibold text-slate-900 tabular-nums pt-4">
                          ₹{lineTotal.toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
                        </td>
                        <td className="p-2.5 pt-3">
                          {items.length > 1 && (
                            <button
                              type="button"
                              onClick={() => setItems(items.filter((_, i) => i !== idx))}
                              className="p-1 text-slate-400 hover:text-red-600 cursor-pointer"
                            >
                              <Trash2 className="w-3.5 h-3.5" />
                            </button>
                          )}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>

            {/* Live Tax Totals Preview */}
            <div className="bg-slate-50 border border-slate-200 rounded-xl p-4 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
              <div className="text-slate-600">
                <p className="font-medium text-slate-800">
                  Tax Mode: {isIntraState ? 'Intra-State (CGST + SGST)' : 'Inter-State (IGST)'}
                </p>
                <p className="text-[11px] mt-0.5">{amountToInrWords(computedSummary.total)}</p>
              </div>
              <div className="text-right space-y-0.5 tabular-nums">
                <p className="text-slate-600">
                  Taxable:{' '}
                  <span className="font-semibold text-slate-900">
                    ₹{computedSummary.taxable.toLocaleString('en-IN', { minimumFractionDigits: 2 })}
                  </span>
                  {' · '}
                  Tax:{' '}
                  <span className="font-semibold text-slate-900">
                    ₹{computedSummary.tax.toLocaleString('en-IN', { minimumFractionDigits: 2 })}
                  </span>
                </p>
                <p className="font-display text-base font-bold text-slate-900">
                  Total: ₹
                  {computedSummary.total.toLocaleString('en-IN', {
                    minimumFractionDigits: 2,
                    maximumFractionDigits: 2,
                  })}
                </p>
              </div>
            </div>
          </div>

          {/* Payment Terms & Notes */}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label className="block font-medium text-slate-700 mb-1">
                {isCreditNote ? 'Credit Note Terms' : 'Payment Terms'}
              </label>
              <textarea
                rows={2}
                value={terms}
                onChange={(e) => setTerms(e.target.value)}
                className="w-full px-3 py-2 border border-slate-300 rounded-lg"
              />
            </div>
            <div>
              <label className="block font-medium text-slate-700 mb-1">Additional Notes</label>
              <textarea
                rows={2}
                value={notes}
                onChange={(e) => setNotes(e.target.value)}
                placeholder="Scope milestones, adjustment remarks..."
                className="w-full px-3 py-2 border border-slate-300 rounded-lg"
              />
            </div>
          </div>

          <div className="pt-3 border-t border-slate-200 flex justify-end gap-2">
            <button type="button" onClick={onClose} className="px-4 py-2 border border-slate-300 rounded-lg cursor-pointer">
              Cancel
            </button>
            <button
              type="submit"
              disabled={saving}
              className="px-5 py-2 bg-[#FF4638] hover:bg-[#E5382B] text-white font-medium rounded-lg disabled:opacity-60 cursor-pointer"
            >
              {saving ? 'Saving...' : `Save & Preview ${meta.label}`}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}

function BillingProfileModal({
  profile,
  onClose,
  onSaved,
  onImported,
}: {
  profile: SellerBillingProfile;
  onClose: () => void;
  onSaved: (p: SellerBillingProfile) => void;
  onImported: () => void;
}) {
  return (
    <div className="fixed inset-0 z-50 bg-slate-900/55 flex items-center justify-center p-4 no-print">
      <div className="bg-slate-50 rounded-xl border border-slate-200 w-full max-w-4xl max-h-[92vh] flex flex-col">
        <div className="p-5 bg-white border-b border-slate-200 rounded-t-xl flex items-center justify-between">
          <h2 className="font-display text-lg font-bold text-slate-900 flex items-center gap-2">
            <Building2 className="w-5 h-5 text-[#FF4638]" /> Organization Billing Setup (All Users)
          </h2>
          <button type="button" onClick={onClose} className="p-1.5 text-slate-400 hover:text-slate-700 cursor-pointer">
            <X className="w-5 h-5" />
          </button>
        </div>

        <div className="p-5 overflow-y-auto">
          <BillingSettingsPanel
            initialProfile={profile}
            onSaved={onSaved}
            onImported={onImported}
          />
        </div>
      </div>
    </div>
  );
}

function EmailBillingDocModal({
  doc,
  defaultTo,
  profile,
  smtpStatus,
  onDownloadPdf,
  onClose,
  onSent,
}: {
  doc: BillingDocRecord;
  defaultTo: string;
  profile: SellerBillingProfile;
  smtpStatus: { configured: boolean; fromEmail: string; host: string } | null;
  onDownloadPdf: () => Promise<void>;
  onClose: () => void;
  onSent: (sentTo: string) => void;
}) {
  const { apiFetch } = useAuth();
  const meta = getDocMeta(doc.docType);
  const amountText = Number(doc.totalAmount || 0).toLocaleString('en-IN', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  });

  const [to, setTo] = useState(defaultTo);
  const [cc, setCc] = useState('');
  const [subject, setSubject] = useState(`${meta.label} ${doc.docCode} from ${profile.companyLegalName}`);
  const [message, setMessage] = useState(
    `Dear ${doc.customerName},\n\nPlease find attached ${meta.label} ${doc.docCode} dated ${new Date(
      doc.issueDate
    ).toLocaleDateString('en-GB', {
      day: '2-digit',
      month: 'short',
      year: 'numeric',
    })} for ₹${amountText}.\n\n${
      doc.docType === 'credit_note'
        ? 'The credit amount has been recorded against your account.'
        : `Please let us know if you have any questions regarding this ${meta.label.toLowerCase()}.`
    }\n\nRegards,\n${profile.companyLegalName}\n${profile.phones}`
  );
  const [attachPdf, setAttachPdf] = useState(true);
  const [sending, setSending] = useState(false);
  const [error, setError] = useState('');

  const handleSend = async (e: React.FormEvent) => {
    e.preventDefault();
    setSending(true);
    setError('');
    try {
      const res = await apiFetch(`/api/billing/${doc.id}/email`, {
        method: 'POST',
        body: JSON.stringify({ to, cc, subject, message, attachPdf }),
      });
      const json = await res.json();
      if (!res.ok) {
        setError(json.error || 'Failed to send email.');
        return;
      }
      onSent(json.to || to);
    } catch {
      setError('Network error while mailing document.');
    } finally {
      setSending(false);
    }
  };

  const mailtoHref = `mailto:${encodeURIComponent(to)}?subject=${encodeURIComponent(subject)}&body=${encodeURIComponent(
    message
  )}${cc ? `&cc=${encodeURIComponent(cc)}` : ''}`;

  return (
    <div className="fixed inset-0 z-50 bg-slate-900/55 flex items-center justify-center p-4 no-print">
      <div className="bg-white rounded-xl border border-slate-200 w-full max-w-xl max-h-[92vh] flex flex-col">
        <div className="p-5 border-b border-slate-200 flex items-center justify-between">
          <div>
            <h2 className="font-display text-lg font-bold text-slate-900 flex items-center gap-2">
              <Mail className="w-5 h-5 text-[#FF4638]" /> Mail {meta.label} to Client
            </h2>
            <p className="text-xs text-slate-500 mt-0.5 font-mono">
              {doc.docCode} · {doc.companyName || doc.customerName} · ₹{amountText}
            </p>
          </div>
          <button type="button" onClick={onClose} className="p-1.5 text-slate-400 hover:text-slate-700 cursor-pointer">
            <X className="w-5 h-5" />
          </button>
        </div>

        <form onSubmit={handleSend} className="p-5 overflow-y-auto space-y-4 text-xs">
          {smtpStatus?.configured ? (
            <div className="p-3 bg-emerald-50 border border-emerald-200 text-emerald-800 rounded-lg">
              Sending directly via organization SMTP (<span className="font-mono">{smtpStatus.fromEmail}</span>).
            </div>
          ) : (
            <div className="p-3 bg-amber-50 border border-amber-200 text-amber-900 rounded-lg space-y-1">
              <p className="font-semibold">Outbound SMTP is not configured yet</p>
              <p>
                Configure SMTP credentials under <strong>Integrations → SMTP / Gmail Outbound Email</strong> to send PDFs directly from CRM, or download the PDF and open your desktop mail app below.
              </p>
            </div>
          )}

          {error && <div className="p-3 bg-red-50 border border-red-200 text-red-700 rounded-lg font-medium">{error}</div>}

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label className="block font-medium text-slate-700 mb-1">Client Email (To) *</label>
              <input
                type="email"
                required
                value={to}
                onChange={(e) => setTo(e.target.value)}
                placeholder="accounts@clientcompany.com"
                className="w-full px-3 py-2 border border-slate-300 rounded-lg"
              />
            </div>
            <div>
              <label className="block font-medium text-slate-700 mb-1">CC (Optional)</label>
              <input
                type="text"
                value={cc}
                onChange={(e) => setCc(e.target.value)}
                placeholder="manager@company.com"
                className="w-full px-3 py-2 border border-slate-300 rounded-lg"
              />
            </div>
          </div>

          <div>
            <label className="block font-medium text-slate-700 mb-1">Email Subject *</label>
            <input
              type="text"
              required
              value={subject}
              onChange={(e) => setSubject(e.target.value)}
              className="w-full px-3 py-2 border border-slate-300 rounded-lg"
            />
          </div>

          <div>
            <label className="block font-medium text-slate-700 mb-1">Message Body *</label>
            <textarea
              rows={6}
              required
              value={message}
              onChange={(e) => setMessage(e.target.value)}
              className="w-full px-3 py-2 border border-slate-300 rounded-lg leading-relaxed"
            />
          </div>

          <label className="flex items-center gap-2 text-slate-700 font-medium cursor-pointer select-none">
            <input
              type="checkbox"
              checked={attachPdf}
              onChange={(e) => setAttachPdf(e.target.checked)}
              className="rounded border-slate-300"
            />
            <span>Attach {doc.docCode}.pdf (watermark-free PDF with stamp & signature)</span>
          </label>

          <div className="pt-3 border-t border-slate-200 flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={onDownloadPdf}
                className="px-3 py-2 border border-slate-300 rounded-lg text-slate-700 hover:bg-slate-50 font-medium inline-flex items-center gap-1.5 cursor-pointer"
              >
                <Download className="w-3.5 h-3.5" />
                Download PDF
              </button>
              <a
                href={mailtoHref}
                className="px-3 py-2 border border-slate-300 rounded-lg text-slate-700 hover:bg-slate-50 font-medium inline-flex items-center gap-1.5"
              >
                <Mail className="w-3.5 h-3.5" />
                Open Mail App
              </a>
            </div>
            <div className="flex items-center gap-2">
              <button type="button" onClick={onClose} className="px-4 py-2 border border-slate-300 rounded-lg cursor-pointer">
                Cancel
              </button>
              <button
                type="submit"
                disabled={sending}
                className="px-4 py-2 bg-[#FF4638] hover:bg-[#E5382B] text-white font-semibold rounded-lg inline-flex items-center gap-1.5 disabled:opacity-60 cursor-pointer"
              >
                <Send className="w-3.5 h-3.5" />
                <span>{sending ? 'Sending Email...' : 'Send Email Now'}</span>
              </button>
            </div>
          </div>
        </form>
      </div>
    </div>
  );
}
