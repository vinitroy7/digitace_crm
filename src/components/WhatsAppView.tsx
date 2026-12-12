import React, { useEffect, useMemo, useState } from 'react';
import {
  Check,
  CheckCircle2,
  Copy,
  ExternalLink,
  MessageSquare,
  Pencil,
  Phone,
  Plus,
  RefreshCw,
  Search,
  Send,
  ShieldCheck,
  Trash2,
  X,
} from 'lucide-react';
import { useAuth } from '../context/AuthContext.tsx';

interface WhatsAppNumber {
  id: number;
  label: string;
  phoneNumber: string;
  phoneNumberId: string;
  wabaId: string;
  mode: 'cloud_api' | 'wa_web';
  defaultCountryCode: string;
  isDefault: boolean;
  verifiedStatus: string;
  hasAccessToken: boolean;
  maskedToken: string;
  isActive: boolean;
  createdAt: string;
}

interface WhatsAppTemplate {
  id: string;
  name: string;
  category: string;
  body: string;
  metaTemplateName?: string;
  languageCode?: string;
}

interface WhatsAppLead {
  id: number;
  leadCode: string;
  customerName: string;
  companyName: string | null;
  primaryPhone: string;
  whatsappNumber: string | null;
  email: string | null;
  city: string | null;
  serviceInterestedIn: string | null;
  statusName: string;
  assignedToId: number | null;
  assignedToName: string | null;
  lastContactDate: string | null;
}

interface WhatsAppLog {
  id: number;
  leadId: number | null;
  userId: number | null;
  toNumber: string;
  message: string;
  templateName: string | null;
  providerMessageId: string | null;
  status: string;
  errorMessage: string | null;
  createdAt: string;
  customerName: string;
  leadCode: string;
  companyName: string | null;
  senderName: string;
}

interface DispatchResult {
  leadId: number;
  leadCode: string;
  customerName: string;
  toNumber: string;
  message?: string;
  status: string;
  modeUsed?: 'cloud_api' | 'wa_web';
  senderLabel?: string | null;
  waLink: string | null;
  errorMessage: string | null;
}

function renderPreview(body: string, lead: WhatsAppLead | undefined, senderName: string) {
  if (!lead) return body;
  return body
    .replace(/\{\{\s*customer_name\s*\}\}/gi, lead.customerName || 'there')
    .replace(/\{\{\s*company_name\s*\}\}/gi, lead.companyName || 'your team')
    .replace(/\{\{\s*lead_code\s*\}\}/gi, lead.leadCode || '')
    .replace(/\{\{\s*service\s*\}\}/gi, lead.serviceInterestedIn || 'our solutions')
    .replace(/\{\{\s*city\s*\}\}/gi, lead.city || '')
    .replace(/\{\{\s*owner_name\s*\}\}/gi, senderName || 'Sales Team');
}

export function WhatsAppView({ onOpenLead }: { onOpenLead?: (leadId: number) => void }) {
  const { apiFetch, hasPermission, user } = useAuth();
  const canManageNumbers = hasPermission('integrations:manage');

  const [activeTab, setActiveTab] = useState<'send' | 'numbers' | 'history'>('send');
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [statusMsg, setStatusMsg] = useState('');
  const [errorMsg, setErrorMsg] = useState('');

  const [numbers, setNumbers] = useState<WhatsAppNumber[]>([]);
  const [templates, setTemplates] = useState<WhatsAppTemplate[]>([]);
  const [leads, setLeads] = useState<WhatsAppLead[]>([]);
  const [logs, setLogs] = useState<WhatsAppLog[]>([]);
  const [stats, setStats] = useState({
    configuredNumbers: 0,
    totalMessages: 0,
    sentViaApi: 0,
    deliveredOrRead: 0,
    loggedWeb: 0,
    failed: 0,
  });

  // Send Tab States
  const [leadSearch, setLeadSearch] = useState('');
  const [statusFilter, setStatusFilter] = useState('ALL');
  const [selectedLeadIds, setSelectedLeadIds] = useState<number[]>([]);
  const [selectedSenderId, setSelectedSenderId] = useState<string>('');
  const [selectedTemplateId, setSelectedTemplateId] = useState<string>('');
  const [messageText, setMessageText] = useState('');
  const [singleToNumber, setSingleToNumber] = useState('');
  const [saveNumberToLead, setSaveNumberToLead] = useState(true);
  const [dispatchResults, setDispatchResults] = useState<DispatchResult[]>([]);

  // Number Modal States
  const [numberModalOpen, setNumberModalOpen] = useState(false);
  const [editingNumberId, setEditingNumberId] = useState<number | null>(null);
  const [confirmDeleteNumberId, setConfirmDeleteNumberId] = useState<number | null>(null);
  const [copiedWebhook, setCopiedWebhook] = useState(false);
  const [numForm, setNumForm] = useState({
    label: '',
    phoneNumber: '',
    mode: 'wa_web' as 'wa_web' | 'cloud_api',
    phoneNumberId: '',
    wabaId: '',
    accessToken: '',
    defaultCountryCode: '91',
    isDefault: false,
  });

  // Template & History Tab States
  const [historySearch, setHistorySearch] = useState('');
  const [tplFormOpen, setTplFormOpen] = useState(false);
  const [tplForm, setTplForm] = useState({
    name: '',
    category: 'Sales Follow-up',
    body: '',
    metaTemplateName: '',
    languageCode: 'en_US',
  });

  const loadOverview = async () => {
    setLoading(true);
    try {
      const res = await apiFetch('/api/whatsapp/overview');
      if (res.ok) {
        const data = await res.json();
        const loadedNumbers: WhatsAppNumber[] = data.numbers || [];
        setNumbers(loadedNumbers);
        setTemplates(data.templates || []);
        setLeads(data.leads || []);
        setLogs(data.logs || []);
        if (data.stats) setStats(data.stats);

        setSelectedSenderId((prev) => {
          if (prev && loadedNumbers.some((n) => String(n.id) === prev && n.isActive)) return prev;
          const def = loadedNumbers.find((n) => n.isActive && n.isDefault) || loadedNumbers.find((n) => n.isActive);
          return def ? String(def.id) : '';
        });
      }
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    loadOverview();
  }, []);

  const statuses = useMemo(
    () => Array.from(new Set(leads.map((l) => l.statusName).filter(Boolean))),
    [leads]
  );

  const filteredLeads = useMemo(() => {
    const q = leadSearch.trim().toLowerCase();
    return leads.filter((l) => {
      if (statusFilter !== 'ALL' && l.statusName !== statusFilter) return false;
      if (!q) return true;
      return (
        l.customerName.toLowerCase().includes(q) ||
        (l.companyName || '').toLowerCase().includes(q) ||
        (l.primaryPhone || '').toLowerCase().includes(q) ||
        (l.whatsappNumber || '').toLowerCase().includes(q) ||
        l.leadCode.toLowerCase().includes(q)
      );
    });
  }, [leads, leadSearch, statusFilter]);

  const selectedLeads = useMemo(
    () => leads.filter((l) => selectedLeadIds.includes(l.id)),
    [leads, selectedLeadIds]
  );

  useEffect(() => {
    if (selectedLeads.length === 1) {
      setSingleToNumber(selectedLeads[0].whatsappNumber || selectedLeads[0].primaryPhone || '');
    } else {
      setSingleToNumber('');
    }
  }, [selectedLeadIds]);

  const activeTemplate = useMemo(
    () => templates.find((t) => t.id === selectedTemplateId) || null,
    [templates, selectedTemplateId]
  );

  const filteredLogs = useMemo(() => {
    const q = historySearch.trim().toLowerCase();
    if (!q) return logs;
    return logs.filter(
      (log) =>
        log.customerName.toLowerCase().includes(q) ||
        log.toNumber.toLowerCase().includes(q) ||
        log.message.toLowerCase().includes(q) ||
        log.leadCode.toLowerCase().includes(q) ||
        (log.templateName || '').toLowerCase().includes(q)
    );
  }, [logs, historySearch]);

  const toggleLeadSelection = (id: number) => {
    setSelectedLeadIds((prev) =>
      prev.includes(id) ? prev.filter((item) => item !== id) : prev.length >= 100 ? prev : [...prev, id]
    );
  };

  const selectAllVisible = () => {
    const visibleIds = filteredLeads.slice(0, 100).map((l) => l.id);
    setSelectedLeadIds(visibleIds);
  };

  const applyTemplate = (tplId: string) => {
    setSelectedTemplateId(tplId);
    const found = templates.find((t) => t.id === tplId);
    if (found) {
      setMessageText(found.body);
    }
  };

  const insertPlaceholder = (token: string) => {
    setMessageText((prev) => (prev ? `${prev} ${token}` : token));
  };

  const handleSendWhatsApp = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMsg('');
    setStatusMsg('');
    if (selectedLeadIds.length === 0) {
      setErrorMsg('Select at least one lead from the list to send a WhatsApp message.');
      return;
    }
    if (!messageText.trim()) {
      setErrorMsg('Enter a WhatsApp message or choose a template.');
      return;
    }

    setBusy(true);
    try {
      const payload: Record<string, unknown> = {
        leadIds: selectedLeadIds,
        senderNumberId: selectedSenderId ? Number(selectedSenderId) : null,
        message: messageText.trim(),
        templateName: activeTemplate?.name || null,
        metaTemplateName: activeTemplate?.metaTemplateName || null,
        languageCode: activeTemplate?.languageCode || 'en_US',
      };
      if (selectedLeadIds.length === 1 && singleToNumber.trim()) {
        payload.toNumber = singleToNumber.trim();
        payload.saveNumberToLead = saveNumberToLead;
      }

      const res = await apiFetch('/api/whatsapp/send', {
        method: 'POST',
        body: JSON.stringify(payload),
      });
      const json = await res.json();
      if (!res.ok) throw new Error(json.error || 'Failed to dispatch WhatsApp message.');

      const results: DispatchResult[] = json.results || [];
      setDispatchResults(results);
      const sentCount = results.filter((r) => r.status === 'sent').length;
      const loggedCount = results.filter((r) => r.status === 'logged').length;
      const failedCount = results.filter((r) => r.status === 'failed').length;

      setStatusMsg(
        `Processed ${results.length} lead(s): ${sentCount} sent via Cloud API, ${loggedCount} ready for WhatsApp Web, ${failedCount} failed.`
      );
      await loadOverview();
    } catch (err: any) {
      setErrorMsg(err.message || 'Unable to send WhatsApp message.');
    } finally {
      setBusy(false);
    }
  };

  const openAddNumberModal = () => {
    setEditingNumberId(null);
    setNumForm({
      label: '',
      phoneNumber: '',
      mode: 'wa_web',
      phoneNumberId: '',
      wabaId: '',
      accessToken: '',
      defaultCountryCode: '91',
      isDefault: numbers.length === 0,
    });
    setNumberModalOpen(true);
  };

  const openEditNumberModal = (n: WhatsAppNumber) => {
    setEditingNumberId(n.id);
    setNumForm({
      label: n.label,
      phoneNumber: n.phoneNumber,
      mode: n.mode,
      phoneNumberId: n.phoneNumberId || '',
      wabaId: n.wabaId || '',
      accessToken: '',
      defaultCountryCode: n.defaultCountryCode || '91',
      isDefault: n.isDefault,
    });
    setNumberModalOpen(true);
  };

  const handleSaveNumber = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMsg('');
    setStatusMsg('');
    setBusy(true);
    try {
      const url = editingNumberId ? `/api/whatsapp/numbers/${editingNumberId}` : '/api/whatsapp/numbers';
      const method = editingNumberId ? 'PATCH' : 'POST';
      const res = await apiFetch(url, {
        method,
        body: JSON.stringify(numForm),
      });
      const json = await res.json();
      if (!res.ok) throw new Error(json.error || 'Failed to save WhatsApp number.');
      setNumberModalOpen(false);
      setStatusMsg(editingNumberId ? 'WhatsApp number updated.' : 'WhatsApp Business number added.');
      await loadOverview();
    } catch (err: any) {
      setErrorMsg(err.message);
    } finally {
      setBusy(false);
    }
  };

  const handleVerifyNumber = async (id: number) => {
    setBusy(true);
    setErrorMsg('');
    setStatusMsg('');
    try {
      const res = await apiFetch(`/api/whatsapp/numbers/${id}/verify`, { method: 'POST' });
      const json = await res.json();
      if (!res.ok) throw new Error(json.error || 'Verification failed.');
      setStatusMsg(json.message || 'WhatsApp number verified.');
      await loadOverview();
    } catch (err: any) {
      setErrorMsg(err.message);
    } finally {
      setBusy(false);
    }
  };

  const handlePatchNumber = async (id: number, patch: Record<string, unknown>, successText: string) => {
    setBusy(true);
    setErrorMsg('');
    setStatusMsg('');
    try {
      const res = await apiFetch(`/api/whatsapp/numbers/${id}`, {
        method: 'PATCH',
        body: JSON.stringify(patch),
      });
      const json = await res.json();
      if (!res.ok) throw new Error(json.error || 'Failed to update number.');
      setStatusMsg(successText);
      await loadOverview();
    } catch (err: any) {
      setErrorMsg(err.message);
    } finally {
      setBusy(false);
    }
  };

  const handleDeleteNumber = async (id: number) => {
    setBusy(true);
    setErrorMsg('');
    setStatusMsg('');
    try {
      const res = await apiFetch(`/api/whatsapp/numbers/${id}`, { method: 'DELETE' });
      const json = await res.json();
      if (!res.ok) throw new Error(json.error || 'Failed to delete WhatsApp number.');
      setConfirmDeleteNumberId(null);
      setStatusMsg('WhatsApp Business number removed.');
      await loadOverview();
    } catch (err: any) {
      setErrorMsg(err.message);
    } finally {
      setBusy(false);
    }
  };

  const handleCreateTemplate = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setErrorMsg('');
    setStatusMsg('');
    try {
      const res = await apiFetch('/api/whatsapp/templates', {
        method: 'POST',
        body: JSON.stringify(tplForm),
      });
      const json = await res.json();
      if (!res.ok) throw new Error(json.error || 'Failed to save template.');
      setTplForm({ name: '', category: 'Sales Follow-up', body: '', metaTemplateName: '', languageCode: 'en_US' });
      setTplFormOpen(false);
      setStatusMsg('WhatsApp message template saved.');
      await loadOverview();
    } catch (err: any) {
      setErrorMsg(err.message);
    } finally {
      setBusy(false);
    }
  };

  const handleDeleteTemplate = async (tplId: string) => {
    setBusy(true);
    setErrorMsg('');
    try {
      const res = await apiFetch(`/api/whatsapp/templates/${tplId}`, { method: 'DELETE' });
      if (res.ok) {
        setStatusMsg('Template deleted.');
        await loadOverview();
      }
    } finally {
      setBusy(false);
    }
  };

  const webhookUrl =
    typeof window !== 'undefined' ? `${window.location.origin}/api/webhooks/whatsapp` : '/api/webhooks/whatsapp';

  return (
    <div className="space-y-5">
      {/* Header */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <h1 className="font-display text-2xl font-bold text-slate-900">WhatsApp Business Messaging</h1>
          <p className="text-xs text-slate-500 mt-1">
            Add WhatsApp Business sender numbers and send personalized messages or templates directly to CRM leads.
          </p>
        </div>
        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={loadOverview}
            disabled={loading}
            className="flex items-center gap-1.5 px-3 py-2 border border-slate-300 bg-white hover:bg-slate-50 text-slate-700 rounded-lg text-xs font-medium cursor-pointer whitespace-nowrap shrink-0"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
            <span>Refresh</span>
          </button>
          {canManageNumbers && (
            <button
              type="button"
              onClick={openAddNumberModal}
              className="flex items-center gap-1.5 px-4 py-2 bg-[#FF4638] hover:bg-[#E5382B] text-white rounded-lg text-xs font-semibold cursor-pointer whitespace-nowrap shrink-0"
            >
              <Plus className="w-3.5 h-3.5" />
              <span>Add WhatsApp Number</span>
            </button>
          )}
        </div>
      </div>

      {/* KPI Strip */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
        <div className="bg-white border border-slate-200 rounded-xl p-4">
          <p className="text-[11px] font-medium text-slate-500">Active Sender Numbers</p>
          <p className="font-display text-2xl font-bold text-slate-900 tabular-nums mt-1">
            {stats.configuredNumbers}
          </p>
          <p className="text-[11px] text-slate-400 mt-0.5">{numbers.length} total configured</p>
        </div>
        <div className="bg-white border border-slate-200 rounded-xl p-4">
          <p className="text-[11px] font-medium text-slate-500">Total Messages Logged</p>
          <p className="font-display text-2xl font-bold text-slate-900 tabular-nums mt-1">
            {stats.totalMessages}
          </p>
          <p className="text-[11px] text-slate-400 mt-0.5 tabular-nums">{stats.sentViaApi} sent via Cloud API</p>
        </div>
        <div className="bg-white border border-slate-200 rounded-xl p-4">
          <p className="text-[11px] font-medium text-slate-500">Delivered / Read</p>
          <p className="font-display text-2xl font-bold text-emerald-700 tabular-nums mt-1">
            {stats.deliveredOrRead}
          </p>
          <p className="text-[11px] text-slate-400 mt-0.5">Live Cloud API receipts</p>
        </div>
        <div className="bg-white border border-slate-200 rounded-xl p-4">
          <p className="text-[11px] font-medium text-slate-500">WhatsApp Web / Failed</p>
          <p className="font-display text-2xl font-bold text-slate-900 tabular-nums mt-1">
            {stats.loggedWeb} <span className="text-sm font-normal text-slate-400">/ {stats.failed}</span>
          </p>
          <p className="text-[11px] text-slate-400 mt-0.5">Click-to-chat & failed attempts</p>
        </div>
      </div>

      {/* Feedback Banners */}
      {statusMsg && (
        <div className="p-3 bg-emerald-50 border border-emerald-200 rounded-lg text-xs text-emerald-800 flex items-center justify-between gap-2">
          <span>{statusMsg}</span>
          <button type="button" onClick={() => setStatusMsg('')} className="text-emerald-600 cursor-pointer">
            <X className="w-4 h-4" />
          </button>
        </div>
      )}
      {errorMsg && (
        <div className="p-3 bg-red-50 border border-red-200 rounded-lg text-xs text-red-700 flex items-center justify-between gap-2">
          <span>{errorMsg}</span>
          <button type="button" onClick={() => setErrorMsg('')} className="text-red-500 cursor-pointer">
            <X className="w-4 h-4" />
          </button>
        </div>
      )}

      {/* Navigation Tabs */}
      <div className="border-b border-slate-200 flex items-center gap-6 text-xs font-medium">
        {[
          { id: 'send', label: 'Send to Leads' },
          { id: 'numbers', label: `WhatsApp Numbers (${numbers.length})` },
          { id: 'history', label: `Templates & History (${logs.length})` },
        ].map((tab) => (
          <button
            key={tab.id}
            type="button"
            onClick={() => setActiveTab(tab.id as any)}
            className={`pb-3 border-b-2 transition-colors cursor-pointer whitespace-nowrap shrink-0 ${
              activeTab === tab.id
                ? 'border-[#FF4638] text-slate-900 font-semibold'
                : 'border-transparent text-slate-500 hover:text-slate-800'
            }`}
          >
            {tab.label}
          </button>
        ))}
      </div>

      {/* TAB 1: SEND TO LEADS */}
      {activeTab === 'send' && (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-start">
          {/* Left Pane: Lead Picker */}
          <div className="lg:col-span-5 bg-white border border-slate-200 rounded-xl p-4 space-y-3">
            <div className="flex items-center justify-between gap-2">
              <h2 className="font-display text-sm font-bold text-slate-900">1. Select Leads</h2>
              <span className="text-[11px] font-medium text-slate-500 tabular-nums">
                {selectedLeadIds.length} selected (max 100)
              </span>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
              <div className="sm:col-span-2 relative">
                <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-2.5" />
                <input
                  type="text"
                  value={leadSearch}
                  onChange={(e) => setLeadSearch(e.target.value)}
                  placeholder="Search lead, phone, company..."
                  className="w-full pl-8 pr-3 py-1.5 border border-slate-300 rounded-lg text-xs"
                />
              </div>
              <select
                value={statusFilter}
                onChange={(e) => setStatusFilter(e.target.value)}
                className="px-2.5 py-1.5 border border-slate-300 rounded-lg text-xs bg-white"
              >
                <option value="ALL">All Statuses</option>
                {statuses.map((s) => (
                  <option key={s} value={s}>
                    {s}
                  </option>
                ))}
              </select>
            </div>

            <div className="flex items-center justify-between text-[11px] border-b border-slate-100 pb-2">
              <button
                type="button"
                onClick={selectAllVisible}
                className="text-[#FF4638] hover:underline font-medium cursor-pointer"
              >
                Select all visible ({Math.min(filteredLeads.length, 100)})
              </button>
              {selectedLeadIds.length > 0 && (
                <button
                  type="button"
                  onClick={() => setSelectedLeadIds([])}
                  className="text-slate-500 hover:text-slate-800 cursor-pointer"
                >
                  Clear selection
                </button>
              )}
            </div>

            <div className="max-h-[480px] overflow-y-auto divide-y divide-slate-100">
              {filteredLeads.length === 0 ? (
                <p className="text-xs text-slate-400 py-8 text-center">No leads match your filter.</p>
              ) : (
                filteredLeads.map((lead) => {
                  const checked = selectedLeadIds.includes(lead.id);
                  const displayPhone = lead.whatsappNumber || lead.primaryPhone;
                  return (
                    <label
                      key={lead.id}
                      className={`flex items-start gap-3 py-2.5 px-2 rounded-lg cursor-pointer transition-colors ${
                        checked ? 'bg-[#FF4638]/5' : 'hover:bg-slate-50'
                      }`}
                    >
                      <input
                        type="checkbox"
                        checked={checked}
                        onChange={() => toggleLeadSelection(lead.id)}
                        className="mt-1 accent-[#FF4638]"
                      />
                      <div className="min-w-0 flex-1 text-xs">
                        <div className="flex items-center justify-between gap-2">
                          <span className="font-semibold text-slate-900 truncate">{lead.customerName}</span>
                          <span className="text-[10px] font-mono text-slate-400 shrink-0">{lead.leadCode}</span>
                        </div>
                        <p className="text-[11px] text-slate-500 truncate">
                          {lead.companyName || 'Individual'} · {lead.statusName}
                        </p>
                        <p className="text-[11px] font-mono text-slate-700 mt-0.5 flex items-center gap-1.5">
                          <Phone className="w-3 h-3 text-emerald-600 shrink-0" />
                          <span>{displayPhone || 'No number'}</span>
                          {lead.whatsappNumber && (
                            <span className="text-[10px] font-sans text-emerald-700 font-medium">WA Saved</span>
                          )}
                        </p>
                      </div>
                    </label>
                  );
                })
              )}
            </div>
          </div>

          {/* Right Pane: Composer & Dispatch */}
          <div className="lg:col-span-7 space-y-4">
            <form onSubmit={handleSendWhatsApp} className="bg-white border border-slate-200 rounded-xl p-5 space-y-4">
              <div className="flex items-center justify-between gap-2 border-b border-slate-100 pb-3">
                <h2 className="font-display text-sm font-bold text-slate-900">2. Compose & Dispatch</h2>
                {numbers.filter((n) => n.isActive).length === 0 && canManageNumbers && (
                  <button
                    type="button"
                    onClick={openAddNumberModal}
                    className="text-xs font-semibold text-[#FF4638] hover:underline cursor-pointer"
                  >
                    + Configure Sender Number
                  </button>
                )}
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs">
                <div>
                  <label className="block font-medium text-slate-700 mb-1">From WhatsApp Business Number</label>
                  <select
                    value={selectedSenderId}
                    onChange={(e) => setSelectedSenderId(e.target.value)}
                    className="w-full px-3 py-2 border border-slate-300 rounded-lg bg-white"
                  >
                    {numbers.filter((n) => n.isActive).length === 0 ? (
                      <option value="">Default WhatsApp Web Link (+91)</option>
                    ) : (
                      numbers
                        .filter((n) => n.isActive)
                        .map((n) => (
                          <option key={n.id} value={String(n.id)}>
                            {n.label} ({n.phoneNumber}) — {n.mode === 'cloud_api' ? 'Cloud API' : 'WhatsApp Web'}
                          </option>
                        ))
                    )}
                  </select>
                </div>

                <div>
                  <label className="block font-medium text-slate-700 mb-1">Message Template (Optional)</label>
                  <select
                    value={selectedTemplateId}
                    onChange={(e) => applyTemplate(e.target.value)}
                    className="w-full px-3 py-2 border border-slate-300 rounded-lg bg-white"
                  >
                    <option value="">Custom Message (No Template)</option>
                    {templates.map((t) => (
                      <option key={t.id} value={t.id}>
                        {t.name} ({t.category})
                      </option>
                    ))}
                  </select>
                </div>
              </div>

              {selectedLeads.length === 1 && (
                <div className="p-3 bg-slate-50 border border-slate-200 rounded-lg space-y-2 text-xs">
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 items-center">
                    <div>
                      <label className="block font-medium text-slate-700 mb-1">
                        Recipient WhatsApp Number ({selectedLeads[0].customerName})
                      </label>
                      <input
                        type="text"
                        value={singleToNumber}
                        onChange={(e) => setSingleToNumber(e.target.value)}
                        placeholder="+91 98765 43210"
                        className="w-full px-3 py-1.5 border border-slate-300 rounded-lg bg-white font-mono"
                      />
                    </div>
                    <label className="flex items-center gap-2 pt-4 cursor-pointer text-slate-700">
                      <input
                        type="checkbox"
                        checked={saveNumberToLead}
                        onChange={(e) => setSaveNumberToLead(e.target.checked)}
                        className="accent-[#FF4638]"
                      />
                      <span>Save number to lead&apos;s WhatsApp profile</span>
                    </label>
                  </div>
                </div>
              )}

              {selectedLeads.length > 1 && (
                <div className="p-3 bg-slate-50 border border-slate-200 rounded-lg text-xs text-slate-700">
                  Sending personalized message to <strong className="tabular-nums">{selectedLeads.length}</strong> leads
                  using each lead&apos;s saved WhatsApp number (or primary phone).
                </div>
              )}

              <div className="space-y-1.5 text-xs">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <label className="font-medium text-slate-700">Message Content</label>
                  <span className="text-[11px] text-slate-400 tabular-nums">{messageText.length} chars</span>
                </div>
                <textarea
                  rows={5}
                  value={messageText}
                  onChange={(e) => setMessageText(e.target.value)}
                  placeholder="Write your message here. Use {{customer_name}}, {{company_name}}, {{service}} to personalize automatically..."
                  className="w-full px-3 py-2.5 border border-slate-300 rounded-lg text-xs"
                />
                <div className="flex flex-wrap items-center gap-1.5 pt-1">
                  <span className="text-[11px] text-slate-400 mr-1">Insert variable:</span>
                  {[
                    '{{customer_name}}',
                    '{{company_name}}',
                    '{{service}}',
                    '{{lead_code}}',
                    '{{city}}',
                    '{{owner_name}}',
                  ].map((tok) => (
                    <button
                      key={tok}
                      type="button"
                      onClick={() => insertPlaceholder(tok)}
                      className="px-2 py-1 border border-slate-200 bg-slate-50 hover:bg-slate-100 rounded-md text-[11px] font-mono text-slate-700 cursor-pointer"
                    >
                      {tok}
                    </button>
                  ))}
                </div>
              </div>

              {selectedLeads.length > 0 && messageText.trim() && (
                <div className="p-3 bg-emerald-50/60 border border-emerald-200 rounded-lg text-xs space-y-1">
                  <p className="text-[11px] font-semibold text-emerald-900">
                    Live Preview for {selectedLeads[0].customerName}:
                  </p>
                  <p className="text-slate-800 whitespace-pre-line">
                    {renderPreview(messageText, selectedLeads[0], user?.fullName || 'Sales Team')}
                  </p>
                </div>
              )}

              <div className="flex items-center justify-end gap-3 pt-2 border-t border-slate-100">
                <button
                  type="submit"
                  disabled={busy || selectedLeadIds.length === 0 || !messageText.trim()}
                  className="flex items-center gap-2 px-5 py-2.5 bg-[#FF4638] hover:bg-[#E5382B] disabled:opacity-50 text-white rounded-lg text-xs font-semibold cursor-pointer whitespace-nowrap"
                >
                  <Send className="w-3.5 h-3.5" />
                  <span>
                    {busy
                      ? 'Sending...'
                      : selectedLeadIds.length > 1
                      ? `Send to ${selectedLeadIds.length} Leads`
                      : 'Send WhatsApp Message'}
                  </span>
                </button>
              </div>
            </form>

            {/* Dispatch Results */}
            {dispatchResults.length > 0 && (
              <div className="bg-white border border-slate-200 rounded-xl p-4 space-y-3">
                <div className="flex items-center justify-between">
                  <h3 className="font-display text-xs font-bold text-slate-900">Dispatch Results</h3>
                  <button
                    type="button"
                    onClick={() => setDispatchResults([])}
                    className="text-[11px] text-slate-400 hover:text-slate-700 cursor-pointer"
                  >
                    Dismiss
                  </button>
                </div>
                <div className="divide-y divide-slate-100 max-h-72 overflow-y-auto text-xs">
                  {dispatchResults.map((r) => (
                    <div key={`${r.leadId}-${r.toNumber}`} className="py-2.5 flex items-center justify-between gap-3">
                      <div className="min-w-0">
                        <p className="font-semibold text-slate-900">
                          {r.customerName} <span className="font-mono text-slate-400">({r.leadCode})</span>
                        </p>
                        <p className="text-[11px] text-slate-500 font-mono">{r.toNumber}</p>
                        {r.errorMessage && <p className="text-[11px] text-red-600 mt-0.5">{r.errorMessage}</p>}
                      </div>
                      <div className="flex items-center gap-2 shrink-0">
                        <span
                          className={`text-[11px] font-semibold capitalize ${
                            r.status === 'sent'
                              ? 'text-emerald-700'
                              : r.status === 'failed'
                              ? 'text-red-600'
                              : 'text-slate-700'
                          }`}
                        >
                          {r.status === 'logged' ? 'Logged · Ready' : r.status}
                        </span>
                        {r.waLink && (
                          <a
                            href={r.waLink}
                            target="_blank"
                            rel="noopener noreferrer"
                            className="flex items-center gap-1 px-2.5 py-1.5 bg-emerald-600 hover:bg-emerald-700 text-white rounded-md text-[11px] font-medium whitespace-nowrap"
                          >
                            <span>Open in WhatsApp</span>
                            <ExternalLink className="w-3 h-3" />
                          </a>
                        )}
                      </div>
                    </div>
                  ))}
                </div>
              </div>
            )}
          </div>
        </div>
      )}

      {/* TAB 2: WHATSAPP NUMBERS */}
      {activeTab === 'numbers' && (
        <div className="space-y-4">
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
            <div className="bg-white border border-slate-200 rounded-xl p-4 text-xs space-y-1.5">
              <h3 className="font-display font-bold text-slate-900">Dual-Mode Sending Options</h3>
              <p className="text-slate-600">
                <strong>WhatsApp Web / Business App:</strong> Add any business number in seconds to generate tracked
                click-to-chat links and log every conversation on the lead timeline.
              </p>
              <p className="text-slate-600">
                <strong>Meta WhatsApp Cloud API:</strong> Add your Phone Number ID &amp; System User Token for
                one-click automated API delivery and read receipts.
              </p>
            </div>
            <div className="bg-white border border-slate-200 rounded-xl p-4 text-xs space-y-2">
              <h3 className="font-display font-bold text-slate-900">Meta Cloud API Webhook Callback</h3>
              <p className="text-slate-500">
                Configure this URL in Meta App Dashboard → WhatsApp → Configuration to receive delivery statuses and
                inbound customer replies.
              </p>
              <div className="flex items-center gap-2">
                <code className="flex-1 px-2.5 py-1.5 bg-slate-50 border border-slate-200 rounded-lg font-mono text-[11px] truncate">
                  {webhookUrl}
                </code>
                <button
                  type="button"
                  onClick={() => {
                    navigator.clipboard?.writeText(webhookUrl);
                    setCopiedWebhook(true);
                    setTimeout(() => setCopiedWebhook(false), 1800);
                  }}
                  className="flex items-center gap-1 px-2.5 py-1.5 border border-slate-300 rounded-lg text-[11px] font-medium hover:bg-slate-50 cursor-pointer shrink-0"
                >
                  {copiedWebhook ? <Check className="w-3.5 h-3.5 text-emerald-600" /> : <Copy className="w-3.5 h-3.5" />}
                  <span>{copiedWebhook ? 'Copied' : 'Copy'}</span>
                </button>
              </div>
            </div>
          </div>

          <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
            <div className="px-4 py-3 border-b border-slate-200 flex items-center justify-between">
              <h3 className="font-display text-sm font-bold text-slate-900">Configured Business Numbers</h3>
              {canManageNumbers ? (
                <button
                  type="button"
                  onClick={openAddNumberModal}
                  className="flex items-center gap-1.5 px-3 py-1.5 bg-[#FF4638] hover:bg-[#E5382B] text-white rounded-lg text-xs font-semibold cursor-pointer"
                >
                  <Plus className="w-3.5 h-3.5" />
                  <span>Add Number</span>
                </button>
              ) : (
                <span className="text-[11px] text-slate-400">Managed by Organization Admin</span>
              )}
            </div>

            {numbers.length === 0 ? (
              <div className="p-8 text-center text-xs text-slate-500 space-y-2">
                <MessageSquare className="w-7 h-7 text-slate-300 mx-auto" />
                <p>No WhatsApp Business numbers added yet.</p>
                {canManageNumbers && (
                  <button
                    type="button"
                    onClick={openAddNumberModal}
                    className="px-4 py-2 bg-[#FF4638] text-white rounded-lg font-semibold cursor-pointer"
                  >
                    Add Your First WhatsApp Number
                  </button>
                )}
              </div>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-left text-xs">
                  <thead className="bg-slate-50 border-b border-slate-200 text-slate-500 font-medium">
                    <tr>
                      <th className="py-3 px-4">Label</th>
                      <th className="py-3 px-4">Phone Number</th>
                      <th className="py-3 px-4">Connection Mode</th>
                      <th className="py-3 px-4">Cloud API Credentials</th>
                      <th className="py-3 px-4">Status</th>
                      {canManageNumbers && <th className="py-3 px-4 text-right">Actions</th>}
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {numbers.map((n) => (
                      <tr key={n.id} className="hover:bg-slate-50/70">
                        <td className="py-3 px-4">
                          <p className="font-semibold text-slate-900">{n.label}</p>
                          {n.isDefault && (
                            <span className="text-[10px] font-semibold text-[#FF4638]">Default Sender</span>
                          )}
                        </td>
                        <td className="py-3 px-4 font-mono text-slate-800">{n.phoneNumber}</td>
                        <td className="py-3 px-4">
                          <span className="font-medium text-slate-800">
                            {n.mode === 'cloud_api' ? 'Meta Cloud API' : 'WhatsApp Web / Business App'}
                          </span>
                          <p className="text-[10px] text-slate-400">Country Code +{n.defaultCountryCode}</p>
                        </td>
                        <td className="py-3 px-4 font-mono text-[11px] text-slate-600">
                          {n.mode === 'cloud_api' ? (
                            <div>
                              <p>ID: {n.phoneNumberId || '—'}</p>
                              <p className="text-slate-400">Token: {n.maskedToken || 'Not set'}</p>
                            </div>
                          ) : (
                            <span className="font-sans text-slate-400">No API token needed</span>
                          )}
                        </td>
                        <td className="py-3 px-4">
                          <span
                            className={`inline-flex items-center gap-1 font-medium ${
                              !n.isActive
                                ? 'text-slate-400'
                                : n.verifiedStatus === 'error'
                                ? 'text-red-600'
                                : 'text-emerald-700'
                            }`}
                          >
                            <CheckCircle2 className="w-3.5 h-3.5" />
                            {!n.isActive
                              ? 'Paused'
                              : n.mode === 'cloud_api'
                              ? n.verifiedStatus === 'verified'
                                ? 'Verified'
                                : n.verifiedStatus === 'error'
                                ? 'Check Credentials'
                                : 'Active (Unverified)'
                              : 'Ready'}
                          </span>
                        </td>
                        {canManageNumbers && (
                          <td className="py-3 px-4">
                            <div className="flex items-center justify-end gap-1.5 flex-wrap">
                              {n.id > 0 && n.mode === 'cloud_api' && (
                                <button
                                  type="button"
                                  disabled={busy}
                                  onClick={() => handleVerifyNumber(n.id)}
                                  className="flex items-center gap-1 px-2.5 py-1 border border-slate-300 rounded-md hover:bg-slate-50 text-[11px] font-medium cursor-pointer"
                                >
                                  <ShieldCheck className="w-3 h-3 text-emerald-600" />
                                  <span>Verify</span>
                                </button>
                              )}
                              {n.id > 0 && !n.isDefault && (
                                <button
                                  type="button"
                                  disabled={busy}
                                  onClick={() =>
                                    handlePatchNumber(n.id, { isDefault: true }, `${n.label} set as default sender.`)
                                  }
                                  className="px-2.5 py-1 border border-slate-300 rounded-md hover:bg-slate-50 text-[11px] font-medium cursor-pointer"
                                >
                                  Set Default
                                </button>
                              )}
                              {n.id > 0 && (
                                <>
                                  <button
                                    type="button"
                                    disabled={busy}
                                    onClick={() =>
                                      handlePatchNumber(
                                        n.id,
                                        { isActive: !n.isActive },
                                        n.isActive ? `${n.label} paused.` : `${n.label} enabled.`
                                      )
                                    }
                                    className="px-2.5 py-1 border border-slate-300 rounded-md hover:bg-slate-50 text-[11px] font-medium cursor-pointer"
                                  >
                                    {n.isActive ? 'Pause' : 'Enable'}
                                  </button>
                                  <button
                                    type="button"
                                    onClick={() => openEditNumberModal(n)}
                                    className="p-1.5 text-slate-500 hover:text-slate-900 rounded-md hover:bg-slate-100 cursor-pointer"
                                    title="Edit number"
                                  >
                                    <Pencil className="w-3.5 h-3.5" />
                                  </button>
                                  {confirmDeleteNumberId === n.id ? (
                                    <div className="flex items-center gap-1">
                                      <button
                                        type="button"
                                        disabled={busy}
                                        onClick={() => handleDeleteNumber(n.id)}
                                        className="px-2 py-1 bg-red-600 text-white rounded-md text-[11px] font-semibold cursor-pointer"
                                      >
                                        Confirm
                                      </button>
                                      <button
                                        type="button"
                                        onClick={() => setConfirmDeleteNumberId(null)}
                                        className="px-2 py-1 border border-slate-300 rounded-md text-[11px] cursor-pointer"
                                      >
                                        Cancel
                                      </button>
                                    </div>
                                  ) : (
                                    <button
                                      type="button"
                                      onClick={() => setConfirmDeleteNumberId(n.id)}
                                      className="p-1.5 text-slate-400 hover:text-red-600 rounded-md hover:bg-red-50 cursor-pointer"
                                      title="Remove number"
                                    >
                                      <Trash2 className="w-3.5 h-3.5" />
                                    </button>
                                  )}
                                </>
                              )}
                            </div>
                          </td>
                        )}
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        </div>
      )}

      {/* TAB 3: TEMPLATES & HISTORY */}
      {activeTab === 'history' && (
        <div className="space-y-5">
          {/* Templates Card */}
          <div className="bg-white border border-slate-200 rounded-xl p-4 space-y-4">
            <div className="flex items-center justify-between">
              <div>
                <h3 className="font-display text-sm font-bold text-slate-900">Saved WhatsApp Templates</h3>
                <p className="text-[11px] text-slate-500">
                  Reusable personalized messages for sales follow-ups, quotes, and payment reminders.
                </p>
              </div>
              <button
                type="button"
                onClick={() => setTplFormOpen((v) => !v)}
                className="flex items-center gap-1.5 px-3 py-1.5 border border-slate-300 hover:bg-slate-50 rounded-lg text-xs font-semibold text-slate-800 cursor-pointer"
              >
                <Plus className="w-3.5 h-3.5 text-[#FF4638]" />
                <span>{tplFormOpen ? 'Close Form' : 'New Template'}</span>
              </button>
            </div>

            {tplFormOpen && (
              <form onSubmit={handleCreateTemplate} className="p-4 bg-slate-50 border border-slate-200 rounded-lg space-y-3 text-xs">
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                  <input
                    required
                    type="text"
                    value={tplForm.name}
                    onChange={(e) => setTplForm({ ...tplForm, name: e.target.value })}
                    placeholder="Template Name (e.g. Proposal Follow-up)"
                    className="px-3 py-2 border border-slate-300 rounded-lg bg-white"
                  />
                  <input
                    type="text"
                    value={tplForm.category}
                    onChange={(e) => setTplForm({ ...tplForm, category: e.target.value })}
                    placeholder="Category"
                    className="px-3 py-2 border border-slate-300 rounded-lg bg-white"
                  />
                  <input
                    type="text"
                    value={tplForm.metaTemplateName}
                    onChange={(e) => setTplForm({ ...tplForm, metaTemplateName: e.target.value })}
                    placeholder="Meta Approved Name (optional)"
                    className="px-3 py-2 border border-slate-300 rounded-lg bg-white"
                  />
                </div>
                <textarea
                  required
                  rows={3}
                  value={tplForm.body}
                  onChange={(e) => setTplForm({ ...tplForm, body: e.target.value })}
                  placeholder="Hi {{customer_name}}, following up regarding {{service}} for {{company_name}}..."
                  className="w-full px-3 py-2 border border-slate-300 rounded-lg bg-white"
                />
                <div className="flex justify-end">
                  <button
                    type="submit"
                    disabled={busy}
                    className="px-4 py-2 bg-[#FF4638] text-white rounded-lg font-semibold cursor-pointer"
                  >
                    Save Template
                  </button>
                </div>
              </form>
            )}

            <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-3">
              {templates.map((tpl) => (
                <div key={tpl.id} className="p-3.5 border border-slate-200 rounded-lg space-y-2 text-xs flex flex-col justify-between">
                  <div>
                    <div className="flex items-start justify-between gap-2">
                      <div>
                        <p className="font-semibold text-slate-900">{tpl.name}</p>
                        <p className="text-[10px] text-slate-400">{tpl.category}</p>
                      </div>
                      <button
                        type="button"
                        onClick={() => handleDeleteTemplate(tpl.id)}
                        className="p-1 text-slate-400 hover:text-red-600 cursor-pointer"
                        title="Delete template"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    </div>
                    <p className="text-slate-600 mt-2 line-clamp-3">{tpl.body}</p>
                  </div>
                  <button
                    type="button"
                    onClick={() => {
                      applyTemplate(tpl.id);
                      setActiveTab('send');
                    }}
                    className="text-[11px] font-semibold text-[#FF4638] hover:underline text-left cursor-pointer"
                  >
                    Use in Composer →
                  </button>
                </div>
              ))}
            </div>
          </div>

          {/* Delivery & Inbound History */}
          <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
            <div className="p-4 border-b border-slate-200 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
              <h3 className="font-display text-sm font-bold text-slate-900">Message Delivery &amp; Reply Log</h3>
              <div className="relative w-full sm:w-72">
                <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-2.5" />
                <input
                  type="text"
                  value={historySearch}
                  onChange={(e) => setHistorySearch(e.target.value)}
                  placeholder="Search recipient, lead, message..."
                  className="w-full pl-8 pr-3 py-1.5 border border-slate-300 rounded-lg text-xs"
                />
              </div>
            </div>

            {filteredLogs.length === 0 ? (
              <p className="p-8 text-center text-xs text-slate-400">No WhatsApp messages logged yet.</p>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-left text-xs">
                  <thead className="bg-slate-50 border-b border-slate-200 text-slate-500 font-medium">
                    <tr>
                      <th className="py-3 px-4">Lead</th>
                      <th className="py-3 px-4">Recipient</th>
                      <th className="py-3 px-4">Message</th>
                      <th className="py-3 px-4">Sender</th>
                      <th className="py-3 px-4">Status</th>
                      <th className="py-3 px-4">Time</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {filteredLogs.map((log) => (
                      <tr key={log.id} className="hover:bg-slate-50/70">
                        <td className="py-3 px-4">
                          {log.leadId && onOpenLead ? (
                            <button
                              type="button"
                              onClick={() => onOpenLead(log.leadId!)}
                              className="text-left hover:underline cursor-pointer"
                            >
                              <p className="font-semibold text-slate-900">{log.customerName}</p>
                              <p className="text-[10px] font-mono text-slate-400">{log.leadCode}</p>
                            </button>
                          ) : (
                            <div>
                              <p className="font-semibold text-slate-900">{log.customerName}</p>
                              <p className="text-[10px] font-mono text-slate-400">{log.leadCode}</p>
                            </div>
                          )}
                        </td>
                        <td className="py-3 px-4 font-mono text-slate-700 whitespace-nowrap">{log.toNumber}</td>
                        <td className="py-3 px-4 max-w-md">
                          {log.templateName && (
                            <span className="block text-[10px] font-semibold text-slate-400">
                              Template: {log.templateName}
                            </span>
                          )}
                          <p className="text-slate-700 line-clamp-2">{log.message}</p>
                          {log.errorMessage && <p className="text-[11px] text-red-600 mt-0.5">{log.errorMessage}</p>}
                        </td>
                        <td className="py-3 px-4 text-slate-600 whitespace-nowrap">{log.senderName}</td>
                        <td className="py-3 px-4 whitespace-nowrap">
                          <span
                            className={`font-semibold capitalize ${
                              log.status === 'failed'
                                ? 'text-red-600'
                                : log.status === 'delivered' || log.status === 'read' || log.status === 'sent'
                                ? 'text-emerald-700'
                                : log.status === 'inbound' || log.status === 'received'
                                ? 'text-blue-700'
                                : 'text-slate-700'
                            }`}
                          >
                            {log.status}
                          </span>
                        </td>
                        <td className="py-3 px-4 text-slate-400 tabular-nums whitespace-nowrap">
                          {new Date(log.createdAt).toLocaleString()}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        </div>
      )}

      {/* ADD / EDIT WHATSAPP NUMBER MODAL */}
      {numberModalOpen && (
        <div className="fixed inset-0 z-50 bg-slate-900/50 flex items-center justify-center p-4">
          <form
            onSubmit={handleSaveNumber}
            className="bg-white border border-slate-200 rounded-xl w-full max-w-lg p-5 space-y-4 text-xs"
          >
            <div className="flex items-center justify-between border-b border-slate-100 pb-3">
              <h3 className="font-display text-base font-bold text-slate-900">
                {editingNumberId ? 'Edit WhatsApp Business Number' : 'Add WhatsApp Business Number'}
              </h3>
              <button
                type="button"
                onClick={() => setNumberModalOpen(false)}
                className="text-slate-400 hover:text-slate-700 cursor-pointer"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <div className="grid grid-cols-2 gap-2 p-1 bg-slate-100 rounded-lg">
              <button
                type="button"
                onClick={() => setNumForm({ ...numForm, mode: 'wa_web' })}
                className={`py-2 px-3 rounded-md font-semibold cursor-pointer ${
                  numForm.mode === 'wa_web' ? 'bg-white text-slate-900 shadow-xs' : 'text-slate-600'
                }`}
              >
                WhatsApp Web / Business App
              </button>
              <button
                type="button"
                onClick={() => setNumForm({ ...numForm, mode: 'cloud_api' })}
                className={`py-2 px-3 rounded-md font-semibold cursor-pointer ${
                  numForm.mode === 'cloud_api' ? 'bg-white text-slate-900 shadow-xs' : 'text-slate-600'
                }`}
              >
                Meta Cloud API
              </button>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label className="block font-medium text-slate-700 mb-1">Number Label *</label>
                <input
                  required
                  type="text"
                  value={numForm.label}
                  onChange={(e) => setNumForm({ ...numForm, label: e.target.value })}
                  placeholder="e.g. Sales Desk WhatsApp"
                  className="w-full px-3 py-2 border border-slate-300 rounded-lg"
                />
              </div>
              <div>
                <label className="block font-medium text-slate-700 mb-1">WhatsApp Phone Number *</label>
                <input
                  required
                  type="text"
                  value={numForm.phoneNumber}
                  onChange={(e) => setNumForm({ ...numForm, phoneNumber: e.target.value })}
                  placeholder="+91 98765 43210"
                  className="w-full px-3 py-2 border border-slate-300 rounded-lg font-mono"
                />
              </div>
            </div>

            <div>
              <label className="block font-medium text-slate-700 mb-1">Default Country Code (for 10-digit numbers)</label>
              <input
                type="text"
                value={numForm.defaultCountryCode}
                onChange={(e) => setNumForm({ ...numForm, defaultCountryCode: e.target.value })}
                placeholder="91"
                className="w-36 px-3 py-2 border border-slate-300 rounded-lg font-mono"
              />
            </div>

            {numForm.mode === 'cloud_api' && (
              <div className="p-3 bg-slate-50 border border-slate-200 rounded-lg space-y-3">
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div>
                    <label className="block font-medium text-slate-700 mb-1">Meta Phone Number ID *</label>
                    <input
                      required
                      type="text"
                      value={numForm.phoneNumberId}
                      onChange={(e) => setNumForm({ ...numForm, phoneNumberId: e.target.value })}
                      placeholder="105487231..."
                      className="w-full px-3 py-2 border border-slate-300 rounded-lg bg-white font-mono"
                    />
                  </div>
                  <div>
                    <label className="block font-medium text-slate-700 mb-1">WABA ID (Optional)</label>
                    <input
                      type="text"
                      value={numForm.wabaId}
                      onChange={(e) => setNumForm({ ...numForm, wabaId: e.target.value })}
                      placeholder="WhatsApp Business Account ID"
                      className="w-full px-3 py-2 border border-slate-300 rounded-lg bg-white font-mono"
                    />
                  </div>
                </div>
                <div>
                  <label className="block font-medium text-slate-700 mb-1">
                    System User Access Token {editingNumberId ? '(leave blank to keep existing)' : '*'}
                  </label>
                  <input
                    required={!editingNumberId}
                    type="password"
                    value={numForm.accessToken}
                    onChange={(e) => setNumForm({ ...numForm, accessToken: e.target.value })}
                    placeholder="EAAG..."
                    className="w-full px-3 py-2 border border-slate-300 rounded-lg bg-white font-mono"
                  />
                </div>
              </div>
            )}

            <label className="flex items-center gap-2 cursor-pointer text-slate-700">
              <input
                type="checkbox"
                checked={numForm.isDefault}
                onChange={(e) => setNumForm({ ...numForm, isDefault: e.target.checked })}
                className="accent-[#FF4638]"
              />
              <span>Set as default WhatsApp sender number for this CRM</span>
            </label>

            <div className="flex items-center justify-end gap-2 pt-2 border-t border-slate-100">
              <button
                type="button"
                onClick={() => setNumberModalOpen(false)}
                className="px-4 py-2 border border-slate-300 rounded-lg text-slate-700 cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={busy}
                className="px-4 py-2 bg-[#FF4638] hover:bg-[#E5382B] text-white rounded-lg font-semibold cursor-pointer"
              >
                {busy ? 'Saving...' : editingNumberId ? 'Update Number' : 'Save Number'}
              </button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
}
