import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  Copy,
  CreditCard,
  ExternalLink,
  KeyRound,
  Link2,
  Lock,
  RefreshCw,
  Search,
  ShieldCheck,
  Trash2,
  Webhook,
} from 'lucide-react';
import { useAuth } from '../context/AuthContext.tsx';
import { openRazorpayCheckout } from '../lib/razorpayCheckout.ts';

interface GatewayInfo {
  configured: boolean;
  source: string;
  status: string;
  isEnabled: boolean;
  keyId: string;
  mode: 'test' | 'live';
  currency: string;
  businessDisplayName: string;
  themeColor: string;
  hasKeySecret: boolean;
  maskedKeySecret: string;
  hasWebhookSecret: boolean;
  maskedWebhookSecret: string;
  lastSyncAt: string | null;
  lastError: string | null;
}

interface GatewaySettings {
  autoAttachPayLinkOnInvoiceEmail: boolean;
  defaultCurrency: string;
  businessDisplayName: string;
  themeColor: string;
}

interface CollectableDoc {
  id: number;
  docCode: string;
  docType: string;
  customerName: string;
  companyName: string | null;
  billToEmail: string | null;
  billToPhone: string | null;
  status: string;
  issueDate: string;
  totalAmount: number;
  amountPaid: number;
  amountDue: number;
}

interface PaymentLinkRow {
  id: number;
  token: string;
  title: string;
  customerName: string;
  customerEmail: string | null;
  amountInr: number;
  status: string;
  docCode: string | null;
  shareUrl: string;
  paidAt: string | null;
  createdAt: string;
}

interface PaymentTxRow {
  id: number;
  purpose: string;
  docCode: string | null;
  receiptCode: string;
  razorpayOrderId: string | null;
  razorpayPaymentId: string | null;
  amountInr: number;
  currency: string;
  status: string;
  mode: string;
  paymentMethod: string | null;
  payerName: string | null;
  payerEmail: string | null;
  signatureVerified: boolean;
  webhookVerified: boolean;
  paidAt: string | null;
  createdAt: string;
}

export function PaymentsView() {
  const { apiFetch, hasPermission } = useAuth();
  const canManageGateway = hasPermission('integrations:manage');
  const canCollect = hasPermission('billing:manage');

  const [activeTab, setActiveTab] = useState<'collect' | 'setup' | 'ledger'>('collect');
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [statusMsg, setStatusMsg] = useState('');
  const [errorMsg, setErrorMsg] = useState('');

  const [gateway, setGateway] = useState<GatewayInfo | null>(null);
  const [webhookUrl, setWebhookUrl] = useState('');
  const [collectableDocs, setCollectableDocs] = useState<CollectableDoc[]>([]);
  const [paymentLinks, setPaymentLinks] = useState<PaymentLinkRow[]>([]);
  const [transactions, setTransactions] = useState<PaymentTxRow[]>([]);
  const [stats, setStats] = useState({
    totalCollectedInr: 0,
    capturedCount: 0,
    pendingCount: 0,
    failedCount: 0,
    activeLinksCount: 0,
  });

  // Setup Form
  const [setupForm, setSetupForm] = useState({
    keyId: '',
    keySecret: '',
    webhookSecret: '',
    mode: 'test' as 'test' | 'live',
    currency: 'INR',
    businessDisplayName: '',
    themeColor: '#FF4638',
    autoAttachPayLinkOnInvoiceEmail: true,
  });

  const [docSearch, setDocSearch] = useState('');
  const [txSearch, setTxSearch] = useState('');
  const [copiedId, setCopiedId] = useState<string | null>(null);

  const loadOverview = useCallback(async () => {
    setLoading(true);
    try {
      const res = await apiFetch('/api/payments/overview');
      if (res.ok) {
        const data = await res.json();
        setGateway(data.gateway || null);
        setWebhookUrl(data.webhookUrl || '');
        setCollectableDocs(data.collectableDocs || []);
        setPaymentLinks(data.paymentLinks || []);
        setTransactions(data.transactions || []);
        if (data.stats) setStats(data.stats);
        if (data.gateway && data.settings) {
          setSetupForm({
            keyId: data.gateway.keyId || '',
            keySecret: '',
            webhookSecret: '',
            mode: data.gateway.mode === 'live' ? 'live' : 'test',
            currency: data.gateway.currency || 'INR',
            businessDisplayName: data.settings.businessDisplayName || data.gateway.businessDisplayName || '',
            themeColor: data.settings.themeColor || '#FF4638',
            autoAttachPayLinkOnInvoiceEmail: data.settings.autoAttachPayLinkOnInvoiceEmail !== false,
          });
        }
      }
    } finally {
      setLoading(false);
    }
  }, [apiFetch]);

  useEffect(() => {
    loadOverview();
  }, [loadOverview]);

  const copyText = (value: string, tag: string) => {
    navigator.clipboard.writeText(value);
    setCopiedId(tag);
    setTimeout(() => setCopiedId((prev) => (prev === tag ? null : prev)), 1800);
  };

  const handleSaveGateway = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setStatusMsg('');
    setErrorMsg('');
    try {
      const res = await apiFetch('/api/payments/settings', {
        method: 'PATCH',
        body: JSON.stringify(setupForm),
      });
      const json = await res.json();
      if (!res.ok) throw new Error(json.error || 'Failed to save Razorpay settings.');
      setStatusMsg('Razorpay API credentials and checkout preferences saved. Click "Verify Keys Live" to test.');
      await loadOverview();
    } catch (err: any) {
      setErrorMsg(err.message || 'Unable to save Razorpay settings.');
    } finally {
      setBusy(false);
    }
  };

  const handleTestGateway = async () => {
    setBusy(true);
    setStatusMsg('');
    setErrorMsg('');
    try {
      const res = await apiFetch('/api/payments/test', { method: 'POST' });
      const json = await res.json();
      if (!res.ok || !json.verified) {
        throw new Error(json.message || json.error || 'Razorpay credential test failed.');
      }
      setStatusMsg(json.message);
      await loadOverview();
    } catch (err: any) {
      setErrorMsg(err.message || 'Razorpay connection test failed.');
      await loadOverview();
    } finally {
      setBusy(false);
    }
  };

  const handleGenerateLink = async (docId: number) => {
    setBusy(true);
    setStatusMsg('');
    setErrorMsg('');
    try {
      const res = await apiFetch(`/api/payments/invoice/${docId}/link`, {
        method: 'POST',
        body: JSON.stringify({}),
      });
      const json = await res.json();
      if (!res.ok) throw new Error(json.error || 'Failed to create payment link.');
      setStatusMsg(`Payment link ready for ${json.link.title}: ${json.link.shareUrl}`);
      await loadOverview();
    } catch (err: any) {
      setErrorMsg(err.message || 'Unable to create payment link.');
    } finally {
      setBusy(false);
    }
  };

  const handleCollectViaCheckout = async (doc: CollectableDoc) => {
    setBusy(true);
    setStatusMsg('');
    setErrorMsg('');
    try {
      const orderRes = await apiFetch(`/api/payments/invoice/${doc.id}/order`, {
        method: 'POST',
        body: JSON.stringify({}),
      });
      const orderJson = await orderRes.json();
      if (!orderRes.ok) throw new Error(orderJson.error || 'Unable to create Razorpay order.');

      await openRazorpayCheckout({
        key: orderJson.keyId,
        amount: orderJson.amountPaise,
        currency: orderJson.currency || 'INR',
        name: orderJson.businessName || 'Digitace CRM',
        description: orderJson.description,
        order_id: orderJson.orderId,
        prefill: orderJson.prefill,
        theme: { color: orderJson.themeColor || '#FF4638' },
        handler: async (rzpRes) => {
          try {
            const verifyRes = await apiFetch(`/api/payments/invoice/${doc.id}/verify`, {
              method: 'POST',
              body: JSON.stringify(rzpRes),
            });
            const verifyJson = await verifyRes.json();
            if (!verifyRes.ok) throw new Error(verifyJson.error || 'Payment verification failed.');
            setStatusMsg(
              `Payment captured for ${doc.docCode}! Razorpay Payment ID: ${rzpRes.razorpay_payment_id}`
            );
            await loadOverview();
          } catch (vErr: any) {
            setErrorMsg(vErr.message || 'Payment verification failed.');
          } finally {
            setBusy(false);
          }
        },
        modal: {
          ondismiss: () => setBusy(false),
        },
      });
    } catch (err: any) {
      setErrorMsg(err.message || 'Failed to launch Razorpay Checkout.');
      setBusy(false);
    }
  };

  const handleCancelLink = async (linkId: number) => {
    setBusy(true);
    try {
      const res = await apiFetch(`/api/payments/links/${linkId}`, { method: 'DELETE' });
      if (res.ok) await loadOverview();
    } finally {
      setBusy(false);
    }
  };

  const filteredDocs = useMemo(() => {
    const q = docSearch.trim().toLowerCase();
    if (!q) return collectableDocs;
    return collectableDocs.filter(
      (d) =>
        d.docCode.toLowerCase().includes(q) ||
        d.customerName.toLowerCase().includes(q) ||
        (d.companyName || '').toLowerCase().includes(q)
    );
  }, [collectableDocs, docSearch]);

  const filteredTx = useMemo(() => {
    const q = txSearch.trim().toLowerCase();
    if (!q) return transactions;
    return transactions.filter(
      (t) =>
        (t.docCode || '').toLowerCase().includes(q) ||
        (t.razorpayOrderId || '').toLowerCase().includes(q) ||
        (t.razorpayPaymentId || '').toLowerCase().includes(q) ||
        (t.payerName || '').toLowerCase().includes(q) ||
        t.receiptCode.toLowerCase().includes(q)
    );
  }, [transactions, txSearch]);

  if (loading) {
    return <div className="p-6 text-sm text-slate-500">Loading Razorpay online payments workspace...</div>;
  }

  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <h1 className="font-display text-2xl font-bold text-slate-900">Online Payments (Razorpay)</h1>
          <p className="text-sm text-slate-500">
            Configure Razorpay API keys, generate shareable invoice payment links, and collect UPI, Card & NetBanking payments online
          </p>
        </div>

        <div className="inline-flex items-center p-1 rounded-lg border border-slate-200 bg-slate-100 self-start">
          {[
            { id: 'collect', label: 'Collect & Links' },
            { id: 'setup', label: 'Razorpay Setup & Keys' },
            { id: 'ledger', label: `Transactions (${transactions.length})` },
          ].map((tab) => (
            <button
              key={tab.id}
              type="button"
              onClick={() => setActiveTab(tab.id as any)}
              className={`px-3.5 py-1.5 rounded-md text-xs font-semibold cursor-pointer ${
                activeTab === tab.id ? 'bg-white text-slate-900 shadow-xs' : 'text-slate-600'
              }`}
            >
              {tab.label}
            </button>
          ))}
        </div>
      </div>

      {/* Gateway Setup Reminder Banner */}
      {gateway && !gateway.configured && (
        <div className="p-4 rounded-xl bg-amber-50 border border-amber-200 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div className="flex items-start gap-3">
            <KeyRound className="w-5 h-5 text-amber-600 shrink-0 mt-0.5" />
            <div className="text-xs text-amber-900">
              <p className="font-bold text-sm">Razorpay Keys Required to Accept Live/Test Online Payments</p>
              <p className="mt-0.5">
                Add your Razorpay <strong>Key ID</strong> and <strong>Key Secret</strong> under Razorpay Setup & Keys to enable instant Checkout and auto-payable invoice links.
              </p>
            </div>
          </div>
          {canManageGateway && (
            <button
              type="button"
              onClick={() => setActiveTab('setup')}
              className="px-4 py-2 rounded-lg bg-[#FF4638] hover:bg-[#E5382B] text-white text-xs font-semibold shrink-0 cursor-pointer"
            >
              Configure Razorpay Keys →
            </button>
          )}
        </div>
      )}

      {statusMsg && (
        <div className="p-3.5 rounded-xl bg-emerald-50 border border-emerald-200 text-xs text-emerald-800 flex items-center gap-2">
          <CheckCircle2 className="w-4 h-4 shrink-0" />
          <span className="break-all">{statusMsg}</span>
        </div>
      )}
      {errorMsg && (
        <div className="p-3.5 rounded-xl bg-red-50 border border-red-200 text-xs text-red-700 flex items-center gap-2">
          <AlertTriangle className="w-4 h-4 shrink-0" />
          <span>{errorMsg}</span>
        </div>
      )}

      {/* KPI Strip */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
        <div className="bg-white border border-slate-200 rounded-xl p-4">
          <p className="text-xs text-slate-500">Total Collected Online</p>
          <p className="font-display text-2xl font-bold text-emerald-700 tabular-nums mt-1">
            ₹{stats.totalCollectedInr.toLocaleString('en-IN', { minimumFractionDigits: 2 })}
          </p>
          <p className="text-[11px] text-slate-400 mt-0.5">{stats.capturedCount} captured payments</p>
        </div>
        <div className="bg-white border border-slate-200 rounded-xl p-4">
          <p className="text-xs text-slate-500">Collectable Invoices</p>
          <p className="font-display text-2xl font-bold text-slate-900 tabular-nums mt-1">{collectableDocs.length}</p>
          <p className="text-[11px] text-slate-400 mt-0.5">Pending / partially paid documents</p>
        </div>
        <div className="bg-white border border-slate-200 rounded-xl p-4">
          <p className="text-xs text-slate-500">Active Payment Links</p>
          <p className="font-display text-2xl font-bold text-slate-900 tabular-nums mt-1">{stats.activeLinksCount}</p>
          <p className="text-[11px] text-slate-400 mt-0.5">Shareable client checkout URLs</p>
        </div>
        <div className="bg-white border border-slate-200 rounded-xl p-4">
          <p className="text-xs text-slate-500">Gateway Status</p>
          <p
            className={`font-display text-xl font-bold mt-1 ${
              gateway?.status === 'verified'
                ? 'text-emerald-700'
                : gateway?.configured
                  ? 'text-amber-700'
                  : 'text-slate-600'
            }`}
          >
            {gateway?.status === 'verified'
              ? `Verified (${gateway.mode === 'live' ? 'Live' : 'Test'})`
              : gateway?.configured
                ? `Saved (${gateway.mode === 'live' ? 'Live' : 'Test'})`
                : 'Not Configured'}
          </p>
          <p className="text-[11px] text-slate-400 font-mono truncate mt-0.5">
            {gateway?.keyId || 'No Key ID saved'}
          </p>
        </div>
      </div>

      {/* TAB 1: COLLECT PAYMENTS & LINKS */}
      {activeTab === 'collect' && (
        <div className="space-y-6">
          {/* Collectable Invoices Table */}
          <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
            <div className="p-4 border-b border-slate-200 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
              <div>
                <h2 className="font-display text-base font-bold text-slate-900">
                  Unpaid & Partially Paid Invoices / Proformas
                </h2>
                <p className="text-xs text-slate-500">
                  Launch Razorpay Checkout directly or generate a secure payment link to share with clients
                </p>
              </div>
              <div className="relative w-full sm:w-64">
                <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
                <input
                  type="text"
                  value={docSearch}
                  onChange={(e) => setDocSearch(e.target.value)}
                  placeholder="Search invoice # or customer..."
                  className="w-full pl-8 pr-3 py-2 text-xs border border-slate-300 rounded-lg"
                />
              </div>
            </div>

            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead className="bg-slate-50 border-b border-slate-200 text-slate-500">
                  <tr>
                    <th className="p-3.5 font-medium">Document #</th>
                    <th className="p-3.5 font-medium">Client / Company</th>
                    <th className="p-3.5 font-medium">Status</th>
                    <th className="p-3.5 font-medium text-right">Total</th>
                    <th className="p-3.5 font-medium text-right">Balance Due</th>
                    <th className="p-3.5 font-medium text-right">Collect Online</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {filteredDocs.length === 0 ? (
                    <tr>
                      <td colSpan={6} className="p-8 text-center text-slate-400">
                        No unpaid invoices or proforma documents found.
                      </td>
                    </tr>
                  ) : (
                    filteredDocs.map((doc) => (
                      <tr key={doc.id} className="hover:bg-slate-50/70">
                        <td className="p-3.5 font-mono font-semibold text-slate-900">
                          {doc.docCode}
                          <span className="block text-[10px] font-sans font-normal text-slate-400 capitalize">
                            {doc.docType.replace('_', ' ')}
                          </span>
                        </td>
                        <td className="p-3.5">
                          <p className="font-semibold text-slate-900">{doc.companyName || doc.customerName}</p>
                          <p className="text-[11px] text-slate-500">{doc.billToEmail || doc.billToPhone || doc.customerName}</p>
                        </td>
                        <td className="p-3.5 font-medium text-slate-700">{doc.status}</td>
                        <td className="p-3.5 text-right tabular-nums text-slate-600">
                          ₹{doc.totalAmount.toLocaleString('en-IN', { minimumFractionDigits: 2 })}
                        </td>
                        <td className="p-3.5 text-right font-mono font-bold tabular-nums text-slate-900">
                          ₹{doc.amountDue.toLocaleString('en-IN', { minimumFractionDigits: 2 })}
                        </td>
                        <td className="p-3.5 text-right">
                          {canCollect && (
                            <div className="inline-flex items-center gap-1.5">
                              <button
                                type="button"
                                disabled={busy}
                                onClick={() => handleGenerateLink(doc.id)}
                                className="px-2.5 py-1.5 border border-slate-300 rounded-lg text-slate-700 hover:bg-slate-100 font-medium inline-flex items-center gap-1 cursor-pointer"
                              >
                                <Link2 className="w-3.5 h-3.5" />
                                <span>Payment Link</span>
                              </button>
                              <button
                                type="button"
                                disabled={busy || !gateway?.configured}
                                onClick={() => handleCollectViaCheckout(doc)}
                                className="px-3 py-1.5 bg-[#FF4638] hover:bg-[#E5382B] disabled:opacity-50 text-white rounded-lg font-semibold inline-flex items-center gap-1 cursor-pointer"
                              >
                                <CreditCard className="w-3.5 h-3.5" />
                                <span>Pay Now</span>
                              </button>
                            </div>
                          )}
                        </td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>
          </div>

          {/* Shareable Payment Links Table */}
          <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
            <div className="p-4 border-b border-slate-200">
              <h2 className="font-display text-base font-bold text-slate-900">Shareable Client Payment Links</h2>
              <p className="text-xs text-slate-500">
                Send any link via WhatsApp or Email so clients can inspect GST breakdown and pay via UPI, Card, or NetBanking
              </p>
            </div>
            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead className="bg-slate-50 border-b border-slate-200 text-slate-500">
                  <tr>
                    <th className="p-3.5 font-medium">Title / Document</th>
                    <th className="p-3.5 font-medium">Customer</th>
                    <th className="p-3.5 font-medium text-right">Amount</th>
                    <th className="p-3.5 font-medium">Status</th>
                    <th className="p-3.5 font-medium text-right">Link Actions</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {paymentLinks.length === 0 ? (
                    <tr>
                      <td colSpan={5} className="p-8 text-center text-slate-400">
                        No payment links generated yet. Click "Payment Link" on any invoice above.
                      </td>
                    </tr>
                  ) : (
                    paymentLinks.map((lnk) => (
                      <tr key={lnk.id} className="hover:bg-slate-50/70">
                        <td className="p-3.5">
                          <p className="font-semibold text-slate-900">{lnk.title}</p>
                          <p className="text-[11px] text-slate-400 font-mono truncate max-w-xs">{lnk.shareUrl}</p>
                        </td>
                        <td className="p-3.5 text-slate-700">{lnk.customerName}</td>
                        <td className="p-3.5 text-right font-mono font-bold tabular-nums text-slate-900">
                          ₹{lnk.amountInr.toLocaleString('en-IN', { minimumFractionDigits: 2 })}
                        </td>
                        <td className="p-3.5">
                          <span
                            className={`font-semibold capitalize ${
                              lnk.status === 'paid'
                                ? 'text-emerald-700'
                                : lnk.status === 'active'
                                  ? 'text-blue-700'
                                  : 'text-slate-400'
                            }`}
                          >
                            {lnk.status}
                          </span>
                        </td>
                        <td className="p-3.5 text-right">
                          <div className="inline-flex items-center gap-1.5">
                            <button
                              type="button"
                              onClick={() => copyText(lnk.shareUrl, `lnk-${lnk.id}`)}
                              className="px-2.5 py-1.5 border border-slate-300 rounded-lg text-slate-700 hover:bg-slate-100 font-medium inline-flex items-center gap-1 cursor-pointer"
                            >
                              <Copy className="w-3.5 h-3.5" />
                              <span>{copiedId === `lnk-${lnk.id}` ? 'Copied!' : 'Copy Link'}</span>
                            </button>
                            <a
                              href={lnk.shareUrl}
                              target="_blank"
                              rel="noreferrer"
                              className="px-2.5 py-1.5 border border-slate-300 rounded-lg text-slate-700 hover:bg-slate-100 font-medium inline-flex items-center gap-1"
                            >
                              <ExternalLink className="w-3.5 h-3.5" />
                              <span>Open</span>
                            </a>
                            {lnk.status === 'active' && canCollect && (
                              <button
                                type="button"
                                onClick={() => handleCancelLink(lnk.id)}
                                title="Cancel Link"
                                className="p-1.5 border border-slate-200 rounded-lg text-slate-400 hover:text-red-600 cursor-pointer"
                              >
                                <Trash2 className="w-3.5 h-3.5" />
                              </button>
                            )}
                          </div>
                        </td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      )}

      {/* TAB 2: RAZORPAY SETUP & KEYS */}
      {activeTab === 'setup' && (
        <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
          <form onSubmit={handleSaveGateway} className="lg:col-span-2 bg-white border border-slate-200 rounded-xl p-6 space-y-5 text-xs">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 pb-4 border-b border-slate-200">
              <div>
                <h2 className="font-display text-base font-bold text-slate-900 flex items-center gap-2">
                  <Lock className="w-4 h-4 text-[#FF4638]" />
                  <span>Razorpay Gateway API Credentials</span>
                </h2>
                <p className="text-slate-500 mt-0.5">
                  Secrets are encrypted at rest on the server and never exposed after saving
                </p>
              </div>
              {gateway && (
                <span
                  className={`font-semibold px-2.5 py-1 rounded-md border ${
                    gateway.status === 'verified'
                      ? 'bg-emerald-50 border-emerald-200 text-emerald-700'
                      : 'bg-slate-50 border-slate-200 text-slate-600'
                  }`}
                >
                  {gateway.status === 'verified' ? 'Verified Live' : gateway.configured ? 'Saved (Unverified)' : 'Not Configured'}
                </span>
              )}
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <div>
                <label className="block font-semibold text-slate-700 mb-1">Razorpay Key ID *</label>
                <input
                  type="text"
                  required
                  value={setupForm.keyId}
                  onChange={(e) => {
                    const v = e.target.value;
                    setSetupForm((f) => ({
                      ...f,
                      keyId: v,
                      mode: v.startsWith('rzp_live_') ? 'live' : v.startsWith('rzp_test_') ? 'test' : f.mode,
                    }));
                  }}
                  placeholder="rzp_test_xxxxxxxxxxxxxx or rzp_live_..."
                  className="w-full px-3 py-2 border border-slate-300 rounded-lg font-mono"
                />
              </div>

              <div>
                <label className="block font-semibold text-slate-700 mb-1">
                  Razorpay Key Secret {gateway?.hasKeySecret ? `(Saved: ${gateway.maskedKeySecret})` : '*'}
                </label>
                <input
                  type="password"
                  required={!gateway?.hasKeySecret}
                  value={setupForm.keySecret}
                  onChange={(e) => setSetupForm({ ...setupForm, keySecret: e.target.value })}
                  placeholder={gateway?.hasKeySecret ? 'Leave blank to keep existing secret' : 'Enter Razorpay Key Secret'}
                  className="w-full px-3 py-2 border border-slate-300 rounded-lg font-mono"
                />
              </div>

              <div>
                <label className="block font-semibold text-slate-700 mb-1">
                  Webhook Secret {gateway?.hasWebhookSecret ? `(Saved: ${gateway.maskedWebhookSecret})` : '(Recommended)'}
                </label>
                <input
                  type="password"
                  value={setupForm.webhookSecret}
                  onChange={(e) => setSetupForm({ ...setupForm, webhookSecret: e.target.value })}
                  placeholder={gateway?.hasWebhookSecret ? 'Leave blank to keep existing secret' : 'Enter Razorpay Webhook Secret'}
                  className="w-full px-3 py-2 border border-slate-300 rounded-lg font-mono"
                />
              </div>

              <div>
                <label className="block font-semibold text-slate-700 mb-1">Environment Mode</label>
                <select
                  value={setupForm.mode}
                  onChange={(e) => setSetupForm({ ...setupForm, mode: e.target.value as 'test' | 'live' })}
                  className="w-full px-3 py-2 border border-slate-300 rounded-lg bg-white"
                >
                  <option value="test">Test / Sandbox (rzp_test_)</option>
                  <option value="live">Live Production (rzp_live_)</option>
                </select>
              </div>

              <div>
                <label className="block font-semibold text-slate-700 mb-1">Checkout Business Name</label>
                <input
                  type="text"
                  value={setupForm.businessDisplayName}
                  onChange={(e) => setSetupForm({ ...setupForm, businessDisplayName: e.target.value })}
                  placeholder="Digitace Tech Solutions Pvt. Ltd."
                  className="w-full px-3 py-2 border border-slate-300 rounded-lg"
                />
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block font-semibold text-slate-700 mb-1">Currency</label>
                  <input
                    type="text"
                    value={setupForm.currency}
                    onChange={(e) => setSetupForm({ ...setupForm, currency: e.target.value.toUpperCase() })}
                    className="w-full px-3 py-2 border border-slate-300 rounded-lg font-mono uppercase"
                  />
                </div>
                <div>
                  <label className="block font-semibold text-slate-700 mb-1">Checkout Accent</label>
                  <input
                    type="text"
                    value={setupForm.themeColor}
                    onChange={(e) => setSetupForm({ ...setupForm, themeColor: e.target.value })}
                    className="w-full px-3 py-2 border border-slate-300 rounded-lg font-mono"
                  />
                </div>
              </div>
            </div>

            <label className="flex items-center gap-2.5 pt-2 cursor-pointer select-none">
              <input
                type="checkbox"
                checked={setupForm.autoAttachPayLinkOnInvoiceEmail}
                onChange={(e) =>
                  setSetupForm({ ...setupForm, autoAttachPayLinkOnInvoiceEmail: e.target.checked })
                }
                className="rounded border-slate-300"
              />
              <span className="font-medium text-slate-800">
                Automatically attach a "Pay Online via Razorpay" button when emailing Tax Invoices or Proforma Invoices
              </span>
            </label>

            {canManageGateway && (
              <div className="pt-4 border-t border-slate-200 flex flex-wrap items-center justify-between gap-3">
                <button
                  type="button"
                  disabled={busy}
                  onClick={handleTestGateway}
                  className="px-4 py-2 border border-slate-300 rounded-lg font-semibold text-slate-800 hover:bg-slate-50 inline-flex items-center gap-1.5 cursor-pointer"
                >
                  <RefreshCw className={`w-3.5 h-3.5 ${busy ? 'animate-spin' : ''}`} />
                  <span>Verify Keys Live</span>
                </button>
                <button
                  type="submit"
                  disabled={busy}
                  className="px-5 py-2.5 bg-[#FF4638] hover:bg-[#E5382B] text-white rounded-lg font-semibold cursor-pointer disabled:opacity-60"
                >
                  {busy ? 'Saving...' : 'Save Razorpay Keys & Settings'}
                </button>
              </div>
            )}
          </form>

          {/* Setup Checklist & Webhook Box */}
          <div className="space-y-4 text-xs">
            <div className="bg-white border border-slate-200 rounded-xl p-5 space-y-3">
              <h3 className="font-display text-sm font-bold text-slate-900 flex items-center gap-2">
                <Webhook className="w-4 h-4 text-[#FF4638]" /> Webhook Endpoint URL
              </h3>
              <p className="text-slate-600 leading-relaxed">
                Add this URL in your Razorpay Dashboard under <strong>Account & Settings → Webhooks</strong> and subscribe to{' '}
                <code className="font-mono text-slate-800">payment.captured</code>,{' '}
                <code className="font-mono text-slate-800">order.paid</code>, and{' '}
                <code className="font-mono text-slate-800">payment.failed</code>.
              </p>
              <div className="p-2.5 bg-slate-50 border border-slate-200 rounded-lg font-mono text-[11px] text-slate-800 break-all">
                {webhookUrl}
              </div>
              <button
                type="button"
                onClick={() => copyText(webhookUrl, 'wh-url')}
                className="w-full py-2 border border-slate-300 rounded-lg font-semibold text-slate-700 hover:bg-slate-50 inline-flex items-center justify-center gap-1.5 cursor-pointer"
              >
                <Copy className="w-3.5 h-3.5" />
                <span>{copiedId === 'wh-url' ? 'Webhook URL Copied!' : 'Copy Webhook URL'}</span>
              </button>
            </div>

            <div className="bg-slate-900 text-slate-100 rounded-xl p-5 space-y-2.5">
              <h3 className="font-display text-sm font-bold flex items-center gap-2">
                <ShieldCheck className="w-4 h-4 text-[#FF4638]" /> Quick Setup Guide
              </h3>
              <ol className="list-decimal list-inside space-y-1.5 text-slate-300 leading-relaxed">
                <li>Log in to your Razorpay Dashboard and switch to Test or Live Mode.</li>
                <li>Go to <strong>Account & Settings → API Keys</strong> and generate a Key ID & Key Secret.</li>
                <li>Paste both keys here, click <strong>Save Razorpay Keys & Settings</strong>, then click <strong>Verify Keys Live</strong>.</li>
                <li>Set up the Webhook URL above with your Webhook Secret so async UPI/NetBanking payments reconcile automatically.</li>
              </ol>
            </div>
          </div>
        </div>
      )}

      {/* TAB 3: PAYMENT LEDGER */}
      {activeTab === 'ledger' && (
        <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
          <div className="p-4 border-b border-slate-200 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div>
              <h2 className="font-display text-base font-bold text-slate-900">Razorpay Transaction Ledger</h2>
              <p className="text-xs text-slate-500">Real-time record of invoice collections, payment links, and subscription checkouts</p>
            </div>
            <div className="relative w-full sm:w-64">
              <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
              <input
                type="text"
                value={txSearch}
                onChange={(e) => setTxSearch(e.target.value)}
                placeholder="Search order ID, payment ID, invoice..."
                className="w-full pl-8 pr-3 py-2 text-xs border border-slate-300 rounded-lg"
              />
            </div>
          </div>

          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead className="bg-slate-50 border-b border-slate-200 text-slate-500">
                <tr>
                  <th className="p-3.5 font-medium">Receipt / Reference</th>
                  <th className="p-3.5 font-medium">Payer</th>
                  <th className="p-3.5 font-medium">Razorpay IDs</th>
                  <th className="p-3.5 font-medium">Method / Mode</th>
                  <th className="p-3.5 font-medium text-right">Amount</th>
                  <th className="p-3.5 font-medium">Status</th>
                  <th className="p-3.5 font-medium text-right">Date</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {filteredTx.length === 0 ? (
                  <tr>
                    <td colSpan={7} className="p-8 text-center text-slate-400">
                      No Razorpay payment transactions recorded yet.
                    </td>
                  </tr>
                ) : (
                  filteredTx.map((tx) => (
                    <tr key={tx.id} className="hover:bg-slate-50/70">
                      <td className="p-3.5">
                        <p className="font-mono font-semibold text-slate-900">{tx.docCode || tx.receiptCode}</p>
                        <p className="text-[11px] text-slate-400 capitalize">{tx.purpose.replace('_', ' ')}</p>
                      </td>
                      <td className="p-3.5">
                        <p className="font-medium text-slate-900">{tx.payerName || '—'}</p>
                        <p className="text-[11px] text-slate-500">{tx.payerEmail || ''}</p>
                      </td>
                      <td className="p-3.5 font-mono text-[11px] text-slate-600">
                        <div>Order: {tx.razorpayOrderId || '—'}</div>
                        {tx.razorpayPaymentId && <div className="text-emerald-700">Pay: {tx.razorpayPaymentId}</div>}
                      </td>
                      <td className="p-3.5 uppercase text-[11px] text-slate-600">
                        {tx.paymentMethod || 'Checkout'} · {tx.mode}
                      </td>
                      <td className="p-3.5 text-right font-mono font-bold tabular-nums text-slate-900">
                        ₹{tx.amountInr.toLocaleString('en-IN', { minimumFractionDigits: 2 })}
                      </td>
                      <td className="p-3.5">
                        <span
                          className={`font-semibold capitalize ${
                            tx.status === 'captured'
                              ? 'text-emerald-700'
                              : tx.status === 'failed'
                                ? 'text-red-600'
                                : 'text-amber-700'
                          }`}
                        >
                          {tx.status}
                        </span>
                        {(tx.signatureVerified || tx.webhookVerified) && (
                          <span className="block text-[10px] text-emerald-600">HMAC Verified</span>
                        )}
                      </td>
                      <td className="p-3.5 text-right tabular-nums text-slate-500">
                        {new Date(tx.paidAt || tx.createdAt).toLocaleString()}
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        </div>
      )}
    </div>
  );
}
