import React, { useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  Mail,
  Plus,
  RefreshCw,
  Search,
  Send,
  Settings2,
  ShieldCheck,
  Trash2,
  X,
} from 'lucide-react';
import { useAuth } from '../context/AuthContext.tsx';

interface EmailTemplate {
  id: string;
  name: string;
  category: string;
  subject: string;
  body: string;
}

interface EmailLead {
  id: number;
  leadCode: string;
  customerName: string;
  companyName: string | null;
  email: string | null;
  primaryPhone: string;
  city: string | null;
  serviceInterestedIn: string | null;
  statusName: string;
  assignedToName: string | null;
}

interface EmailLog {
  id: number;
  leadId: number | null;
  userId: number | null;
  toEmail: string;
  subject: string;
  body: string;
  provider: string;
  status: string;
  errorMessage: string | null;
  createdAt: string;
  category: 'lead' | 'system';
  customerName: string;
  leadCode: string;
  senderName: string;
}

interface DispatchResult {
  leadId: number;
  leadCode: string;
  customerName: string;
  toEmail: string;
  subject?: string;
  status: string;
  smtpConfigured?: boolean;
  errorMessage: string | null;
}

function renderPreview(text: string, lead: EmailLead | undefined, senderName: string) {
  if (!lead) return text;
  return text
    .replace(/\{\{\s*customer_name\s*\}\}/gi, lead.customerName || 'there')
    .replace(/\{\{\s*company_name\s*\}\}/gi, lead.companyName || 'your organization')
    .replace(/\{\{\s*lead_code\s*\}\}/gi, lead.leadCode || '')
    .replace(/\{\{\s*service\s*\}\}/gi, lead.serviceInterestedIn || 'our solutions')
    .replace(/\{\{\s*city\s*\}\}/gi, lead.city || '')
    .replace(/\{\{\s*owner_name\s*\}\}/gi, senderName || 'Sales Team');
}

export function EmailView({ onOpenLead }: { onOpenLead?: (leadId: number) => void }) {
  const { apiFetch, hasPermission, user } = useAuth();
  const canManageSettings = hasPermission('integrations:manage');

  const [activeTab, setActiveTab] = useState<'send' | 'settings' | 'history'>('send');
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [statusMsg, setStatusMsg] = useState('');
  const [errorMsg, setErrorMsg] = useState('');

  const [smtpInfo, setSmtpInfo] = useState({
    configured: false,
    source: 'none',
    status: 'not_configured',
    host: '',
    port: '587',
    secure: false,
    user: '',
    from: '',
    fromName: '',
    hasPassword: false,
    maskedPass: '',
  });
  const [securitySettings, setSecuritySettings] = useState({
    sendWelcomeEmailOnEmployeeAdd: true,
    requireLoginVerificationCode: true,
    sendLoginConfirmationAlert: true,
  });

  const [templates, setTemplates] = useState<EmailTemplate[]>([]);
  const [leads, setLeads] = useState<EmailLead[]>([]);
  const [logs, setLogs] = useState<EmailLog[]>([]);
  const [stats, setStats] = useState({
    smtpConfigured: false,
    totalEmails: 0,
    sentViaSmtp: 0,
    loggedDrafts: 0,
    failed: 0,
  });

  // Send Tab States
  const [leadSearch, setLeadSearch] = useState('');
  const [statusFilter, setStatusFilter] = useState('ALL');
  const [selectedLeadIds, setSelectedLeadIds] = useState<number[]>([]);
  const [selectedTemplateId, setSelectedTemplateId] = useState('');
  const [singleToEmail, setSingleToEmail] = useState('');
  const [saveEmailToLead, setSaveEmailToLead] = useState(true);
  const [ccEmail, setCcEmail] = useState('');
  const [subject, setSubject] = useState('');
  const [bodyText, setBodyText] = useState('');
  const [dispatchResults, setDispatchResults] = useState<DispatchResult[]>([]);

  // Settings Tab States
  const [smtpForm, setSmtpForm] = useState({
    smtpHost: '',
    smtpPort: '587',
    smtpSecure: false,
    smtpUser: '',
    smtpPass: '',
    smtpFrom: '',
    smtpFromName: '',
  });
  const [testToEmail, setTestToEmail] = useState('');

  // Templates & History Tab States
  const [historySearch, setHistorySearch] = useState('');
  const [tplFormOpen, setTplFormOpen] = useState(false);
  const [tplForm, setTplForm] = useState({
    name: '',
    category: 'Sales Follow-up',
    subject: '',
    body: '',
  });

  const loadOverview = async () => {
    setLoading(true);
    try {
      const res = await apiFetch('/api/email/overview');
      if (res.ok) {
        const data = await res.json();
        if (data.smtp) {
          setSmtpInfo(data.smtp);
          setSmtpForm((prev) => ({
            smtpHost: data.smtp.host || '',
            smtpPort: data.smtp.port || '587',
            smtpSecure: Boolean(data.smtp.secure),
            smtpUser: data.smtp.user || '',
            smtpPass: '',
            smtpFrom: data.smtp.from || '',
            smtpFromName: data.smtp.fromName || '',
          }));
        }
        if (data.securitySettings) setSecuritySettings(data.securitySettings);
        setTemplates(data.templates || []);
        setLeads(data.leads || []);
        setLogs(data.logs || []);
        if (data.stats) setStats(data.stats);
      }
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    loadOverview();
    if (user?.email) setTestToEmail(user.email);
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
        (l.email || '').toLowerCase().includes(q) ||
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
      setSingleToEmail(selectedLeads[0].email || '');
    } else {
      setSingleToEmail('');
    }
  }, [selectedLeadIds]);

  const filteredLogs = useMemo(() => {
    const q = historySearch.trim().toLowerCase();
    if (!q) return logs;
    return logs.filter(
      (log) =>
        log.customerName.toLowerCase().includes(q) ||
        log.toEmail.toLowerCase().includes(q) ||
        log.subject.toLowerCase().includes(q) ||
        log.leadCode.toLowerCase().includes(q)
    );
  }, [logs, historySearch]);

  const toggleLeadSelection = (id: number) => {
    setSelectedLeadIds((prev) =>
      prev.includes(id) ? prev.filter((item) => item !== id) : prev.length >= 100 ? prev : [...prev, id]
    );
  };

  const applyTemplate = (tplId: string) => {
    setSelectedTemplateId(tplId);
    const found = templates.find((t) => t.id === tplId);
    if (found) {
      setSubject(found.subject);
      setBodyText(found.body);
    }
  };

  const applySmtpPreset = (preset: 'gmail' | 'zoho' | 'outlook') => {
    if (preset === 'gmail') {
      setSmtpForm((p) => ({ ...p, smtpHost: 'smtp.gmail.com', smtpPort: '587', smtpSecure: false }));
    } else if (preset === 'zoho') {
      setSmtpForm((p) => ({ ...p, smtpHost: 'smtp.zoho.in', smtpPort: '465', smtpSecure: true }));
    } else if (preset === 'outlook') {
      setSmtpForm((p) => ({ ...p, smtpHost: 'smtp.office365.com', smtpPort: '587', smtpSecure: false }));
    }
  };

  const handleSendEmails = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMsg('');
    setStatusMsg('');
    if (selectedLeadIds.length === 0) {
      setErrorMsg('Select at least one lead from the list.');
      return;
    }
    if (!subject.trim() || !bodyText.trim()) {
      setErrorMsg('Subject and email body are required.');
      return;
    }

    setBusy(true);
    try {
      const payload: Record<string, unknown> = {
        leadIds: selectedLeadIds,
        cc: ccEmail.trim() || undefined,
        subject: subject.trim(),
        body: bodyText.trim(),
      };
      if (selectedLeadIds.length === 1 && singleToEmail.trim()) {
        payload.toEmail = singleToEmail.trim();
        payload.saveEmailToLead = saveEmailToLead;
      }

      const res = await apiFetch('/api/email/send', {
        method: 'POST',
        body: JSON.stringify(payload),
      });
      const json = await res.json();
      if (!res.ok) throw new Error(json.error || 'Failed to send emails.');

      const results: DispatchResult[] = json.results || [];
      setDispatchResults(results);
      const sentCount = results.filter((r) => r.status === 'sent').length;
      const loggedCount = results.filter((r) => r.status === 'logged').length;
      const failedCount = results.filter((r) => r.status === 'failed').length;

      setStatusMsg(
        `Processed ${results.length} lead(s): ${sentCount} sent via SMTP, ${loggedCount} logged (SMTP pending), ${failedCount} failed.`
      );
      await loadOverview();
    } catch (err: any) {
      setErrorMsg(err.message || 'Unable to send email.');
    } finally {
      setBusy(false);
    }
  };

  const handleSaveSettings = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setErrorMsg('');
    setStatusMsg('');
    try {
      const res = await apiFetch('/api/email/settings', {
        method: 'PATCH',
        body: JSON.stringify({
          ...smtpForm,
          ...securitySettings,
        }),
      });
      const json = await res.json();
      if (!res.ok) throw new Error(json.error || 'Failed to save email settings.');
      setStatusMsg('Email & login verification settings saved.');
      await loadOverview();
    } catch (err: any) {
      setErrorMsg(err.message);
    } finally {
      setBusy(false);
    }
  };

  const handleTestSmtp = async () => {
    setBusy(true);
    setErrorMsg('');
    setStatusMsg('');
    try {
      const res = await apiFetch('/api/email/test', {
        method: 'POST',
        body: JSON.stringify({ testToEmail: testToEmail.trim() }),
      });
      const json = await res.json();
      if (!res.ok) throw new Error(json.error || 'SMTP verification failed.');
      setStatusMsg(json.message);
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
    try {
      const res = await apiFetch('/api/email/templates', {
        method: 'POST',
        body: JSON.stringify(tplForm),
      });
      const json = await res.json();
      if (!res.ok) throw new Error(json.error || 'Failed to save template.');
      setTplForm({ name: '', category: 'Sales Follow-up', subject: '', body: '' });
      setTplFormOpen(false);
      setStatusMsg('Email template saved.');
      await loadOverview();
    } catch (err: any) {
      setErrorMsg(err.message);
    } finally {
      setBusy(false);
    }
  };

  const handleDeleteTemplate = async (tplId: string) => {
    setBusy(true);
    try {
      const res = await apiFetch(`/api/email/templates/${tplId}`, { method: 'DELETE' });
      if (res.ok) {
        setStatusMsg('Template deleted.');
        await loadOverview();
      }
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="space-y-5">
      {/* Header */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <h1 className="font-display text-2xl font-bold text-slate-900">Email Messaging &amp; Alerts</h1>
          <p className="text-xs text-slate-500 mt-1">
            Send personalized emails to leads, automate employee welcome emails, and enforce login verification codes.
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
          {canManageSettings && (
            <button
              type="button"
              onClick={() => setActiveTab('settings')}
              className="flex items-center gap-1.5 px-4 py-2 bg-[#FF4638] hover:bg-[#E5382B] text-white rounded-lg text-xs font-semibold cursor-pointer whitespace-nowrap shrink-0"
            >
              <Settings2 className="w-3.5 h-3.5" />
              <span>Email &amp; OTP Settings</span>
            </button>
          )}
        </div>
      </div>

      {/* KPI Strip */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
        <div className="bg-white border border-slate-200 rounded-xl p-4">
          <p className="text-[11px] font-medium text-slate-500">Outbound SMTP Status</p>
          <p className={`font-display text-xl font-bold mt-1 ${smtpInfo.configured ? 'text-emerald-700' : 'text-amber-600'}`}>
            {smtpInfo.configured ? (smtpInfo.status === 'verified' ? 'Verified Active' : 'Configured') : 'Not Configured'}
          </p>
          <p className="text-[11px] text-slate-400 mt-0.5 truncate">{smtpInfo.from || 'Configure sender SMTP'}</p>
        </div>
        <div className="bg-white border border-slate-200 rounded-xl p-4">
          <p className="text-[11px] font-medium text-slate-500">Emails Sent (SMTP)</p>
          <p className="font-display text-2xl font-bold text-slate-900 tabular-nums mt-1">{stats.sentViaSmtp}</p>
          <p className="text-[11px] text-slate-400 mt-0.5 tabular-nums">{stats.totalEmails} total records</p>
        </div>
        <div className="bg-white border border-slate-200 rounded-xl p-4">
          <p className="text-[11px] font-medium text-slate-500">Login Verification OTP</p>
          <p className="font-display text-xl font-bold text-slate-900 mt-1">
            {securitySettings.requireLoginVerificationCode ? (smtpInfo.configured ? 'Active (6-Digit)' : 'Awaiting SMTP') : 'Optional'}
          </p>
          <p className="text-[11px] text-slate-400 mt-0.5">Employee welcome: {securitySettings.sendWelcomeEmailOnEmployeeAdd ? 'ON' : 'OFF'}</p>
        </div>
        <div className="bg-white border border-slate-200 rounded-xl p-4">
          <p className="text-[11px] font-medium text-slate-500">Logged Drafts / Failed</p>
          <p className="font-display text-2xl font-bold text-slate-900 tabular-nums mt-1">
            {stats.loggedDrafts} <span className="text-sm font-normal text-slate-400">/ {stats.failed}</span>
          </p>
          <p className="text-[11px] text-slate-400 mt-0.5">Recorded &amp; delivery errors</p>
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
          { id: 'settings', label: 'Email Settings & OTP' },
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
          {/* Lead Selector */}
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
                  placeholder="Search lead, email, company..."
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
                onClick={() => setSelectedLeadIds(filteredLeads.slice(0, 100).map((l) => l.id))}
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
                        <p className={`text-[11px] font-mono mt-0.5 flex items-center gap-1.5 ${lead.email ? 'text-slate-700' : 'text-amber-600'}`}>
                          <Mail className="w-3 h-3 shrink-0" />
                          <span className="truncate">{lead.email || 'No email address saved'}</span>
                        </p>
                      </div>
                    </label>
                  );
                })
              )}
            </div>
          </div>

          {/* Email Composer */}
          <div className="lg:col-span-7 space-y-4">
            {!smtpInfo.configured && (
              <div className="p-3.5 bg-amber-50 border border-amber-200 rounded-xl flex items-center justify-between gap-3 text-xs text-amber-900">
                <div className="flex items-start gap-2.5">
                  <AlertTriangle className="w-4 h-4 text-amber-600 shrink-0 mt-0.5" />
                  <div>
                    <p className="font-semibold">Outbound SMTP is not configured yet</p>
                    <p className="text-amber-800 mt-0.5">
                      Emails sent right now will be logged in CRM history. Add Gmail/SMTP credentials to deliver real emails, employee welcome alerts, and login verification codes.
                    </p>
                  </div>
                </div>
                {canManageSettings && (
                  <button
                    type="button"
                    onClick={() => setActiveTab('settings')}
                    className="px-3 py-1.5 bg-amber-700 text-white rounded-lg font-semibold shrink-0 cursor-pointer"
                  >
                    Configure SMTP
                  </button>
                )}
              </div>
            )}

            <form onSubmit={handleSendEmails} className="bg-white border border-slate-200 rounded-xl p-5 space-y-4">
              <div className="flex items-center justify-between border-b border-slate-100 pb-3">
                <h2 className="font-display text-sm font-bold text-slate-900">2. Compose &amp; Send Email</h2>
                {smtpInfo.configured && (
                  <span className="text-[11px] text-emerald-700 font-medium">
                    From: {smtpInfo.from}
                  </span>
                )}
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs">
                <div>
                  <label className="block font-medium text-slate-700 mb-1">Email Template (Optional)</label>
                  <select
                    value={selectedTemplateId}
                    onChange={(e) => applyTemplate(e.target.value)}
                    className="w-full px-3 py-2 border border-slate-300 rounded-lg bg-white"
                  >
                    <option value="">Custom Email (No Template)</option>
                    {templates.map((t) => (
                      <option key={t.id} value={t.id}>
                        {t.name} ({t.category})
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="block font-medium text-slate-700 mb-1">CC (Optional)</label>
                  <input
                    type="email"
                    value={ccEmail}
                    onChange={(e) => setCcEmail(e.target.value)}
                    placeholder="manager@company.com"
                    className="w-full px-3 py-2 border border-slate-300 rounded-lg"
                  />
                </div>
              </div>

              {selectedLeads.length === 1 && (
                <div className="p-3 bg-slate-50 border border-slate-200 rounded-lg grid grid-cols-1 sm:grid-cols-2 gap-3 items-center text-xs">
                  <div>
                    <label className="block font-medium text-slate-700 mb-1">
                      Recipient Email ({selectedLeads[0].customerName})
                    </label>
                    <input
                      type="email"
                      value={singleToEmail}
                      onChange={(e) => setSingleToEmail(e.target.value)}
                      placeholder="lead@company.com"
                      className="w-full px-3 py-1.5 border border-slate-300 rounded-lg bg-white font-mono"
                    />
                  </div>
                  <label className="flex items-center gap-2 pt-4 cursor-pointer text-slate-700">
                    <input
                      type="checkbox"
                      checked={saveEmailToLead}
                      onChange={(e) => setSaveEmailToLead(e.target.checked)}
                      className="accent-[#FF4638]"
                    />
                    <span>Save email address to lead profile</span>
                  </label>
                </div>
              )}

              <div className="space-y-3 text-xs">
                <div>
                  <label className="block font-medium text-slate-700 mb-1">Email Subject *</label>
                  <input
                    required
                    type="text"
                    value={subject}
                    onChange={(e) => setSubject(e.target.value)}
                    placeholder="Proposal for {{company_name}} — {{service}}"
                    className="w-full px-3 py-2 border border-slate-300 rounded-lg"
                  />
                </div>
                <div>
                  <label className="block font-medium text-slate-700 mb-1">Email Message *</label>
                  <textarea
                    required
                    rows={6}
                    value={bodyText}
                    onChange={(e) => setBodyText(e.target.value)}
                    placeholder="Hi {{customer_name}},&#10;&#10;Thank you for connecting with us..."
                    className="w-full px-3 py-2.5 border border-slate-300 rounded-lg"
                  />
                  <div className="flex flex-wrap items-center gap-1.5 pt-1.5">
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
                        onClick={() => setBodyText((p) => (p ? `${p} ${tok}` : tok))}
                        className="px-2 py-1 border border-slate-200 bg-slate-50 hover:bg-slate-100 rounded-md text-[11px] font-mono text-slate-700 cursor-pointer"
                      >
                        {tok}
                      </button>
                    ))}
                  </div>
                </div>
              </div>

              {selectedLeads.length > 0 && (subject.trim() || bodyText.trim()) && (
                <div className="p-3 bg-slate-50 border border-slate-200 rounded-lg text-xs space-y-1">
                  <p className="text-[11px] font-semibold text-slate-800">
                    Preview for {selectedLeads[0].customerName}:
                  </p>
                  <p className="font-semibold text-slate-900">
                    {renderPreview(subject, selectedLeads[0], user?.fullName || 'Sales Team')}
                  </p>
                  <p className="text-slate-600 whitespace-pre-line">
                    {renderPreview(bodyText, selectedLeads[0], user?.fullName || 'Sales Team')}
                  </p>
                </div>
              )}

              <div className="flex items-center justify-end pt-2 border-t border-slate-100">
                <button
                  type="submit"
                  disabled={busy || selectedLeadIds.length === 0 || !subject.trim() || !bodyText.trim()}
                  className="flex items-center gap-2 px-5 py-2.5 bg-[#FF4638] hover:bg-[#E5382B] disabled:opacity-50 text-white rounded-lg text-xs font-semibold cursor-pointer whitespace-nowrap"
                >
                  <Send className="w-3.5 h-3.5" />
                  <span>
                    {busy
                      ? 'Sending...'
                      : selectedLeadIds.length > 1
                      ? `Send Email to ${selectedLeadIds.length} Leads`
                      : 'Send Email'}
                  </span>
                </button>
              </div>
            </form>

            {dispatchResults.length > 0 && (
              <div className="bg-white border border-slate-200 rounded-xl p-4 space-y-2 text-xs">
                <div className="flex items-center justify-between">
                  <h3 className="font-display font-bold text-slate-900">Email Dispatch Results</h3>
                  <button
                    type="button"
                    onClick={() => setDispatchResults([])}
                    className="text-[11px] text-slate-400 hover:text-slate-700 cursor-pointer"
                  >
                    Dismiss
                  </button>
                </div>
                <div className="divide-y divide-slate-100 max-h-60 overflow-y-auto">
                  {dispatchResults.map((r) => (
                    <div key={`${r.leadId}-${r.toEmail}`} className="py-2 flex items-center justify-between gap-3">
                      <div className="min-w-0">
                        <p className="font-semibold text-slate-900">
                          {r.customerName} <span className="font-mono text-slate-400">({r.leadCode})</span>
                        </p>
                        <p className="text-[11px] font-mono text-slate-500">{r.toEmail || 'No email'}</p>
                        {r.errorMessage && <p className="text-[11px] text-amber-700">{r.errorMessage}</p>}
                      </div>
                      <span
                        className={`font-semibold capitalize shrink-0 ${
                          r.status === 'sent'
                            ? 'text-emerald-700'
                            : r.status === 'failed'
                            ? 'text-red-600'
                            : 'text-slate-600'
                        }`}
                      >
                        {r.status}
                      </span>
                    </div>
                  ))}
                </div>
              </div>
            )}
          </div>
        </div>
      )}

      {/* TAB 2: EMAIL SETTINGS & OTP */}
      {activeTab === 'settings' && (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-start">
          <form onSubmit={handleSaveSettings} className="lg:col-span-8 bg-white border border-slate-200 rounded-xl p-5 space-y-5 text-xs">
            <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-100 pb-3">
              <div>
                <h2 className="font-display text-sm font-bold text-slate-900">Outbound SMTP Configuration</h2>
                <p className="text-[11px] text-slate-500">
                  Used for Employee Welcome Emails, Login Verification Codes, Lead Emails, and GST Invoices.
                </p>
              </div>
              <div className="flex items-center gap-1.5">
                <button
                  type="button"
                  onClick={() => applySmtpPreset('gmail')}
                  className="px-2.5 py-1 border border-slate-300 rounded-md hover:bg-slate-50 font-medium cursor-pointer"
                >
                  Gmail Preset
                </button>
                <button
                  type="button"
                  onClick={() => applySmtpPreset('zoho')}
                  className="px-2.5 py-1 border border-slate-300 rounded-md hover:bg-slate-50 font-medium cursor-pointer"
                >
                  Zoho Preset
                </button>
                <button
                  type="button"
                  onClick={() => applySmtpPreset('outlook')}
                  className="px-2.5 py-1 border border-slate-300 rounded-md hover:bg-slate-50 font-medium cursor-pointer"
                >
                  Microsoft 365
                </button>
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label className="block font-medium text-slate-700 mb-1">SMTP Host *</label>
                <input
                  type="text"
                  disabled={!canManageSettings}
                  value={smtpForm.smtpHost}
                  onChange={(e) => setSmtpForm({ ...smtpForm, smtpHost: e.target.value })}
                  placeholder="smtp.gmail.com"
                  className="w-full px-3 py-2 border border-slate-300 rounded-lg font-mono disabled:bg-slate-50"
                />
              </div>
              <div>
                <label className="block font-medium text-slate-700 mb-1">SMTP Port</label>
                <input
                  type="number"
                  disabled={!canManageSettings}
                  value={smtpForm.smtpPort}
                  onChange={(e) => setSmtpForm({ ...smtpForm, smtpPort: e.target.value })}
                  placeholder="587"
                  className="w-full px-3 py-2 border border-slate-300 rounded-lg font-mono disabled:bg-slate-50"
                />
              </div>
              <div>
                <label className="block font-medium text-slate-700 mb-1">SMTP Username *</label>
                <input
                  type="text"
                  disabled={!canManageSettings}
                  value={smtpForm.smtpUser}
                  onChange={(e) => setSmtpForm({ ...smtpForm, smtpUser: e.target.value })}
                  placeholder="sales@yourcompany.com"
                  className="w-full px-3 py-2 border border-slate-300 rounded-lg font-mono disabled:bg-slate-50"
                />
              </div>
              <div>
                <label className="block font-medium text-slate-700 mb-1">
                  SMTP Password / App Password {smtpInfo.hasPassword ? `(saved: ${smtpInfo.maskedPass})` : '*'}
                </label>
                <input
                  type="password"
                  disabled={!canManageSettings}
                  value={smtpForm.smtpPass}
                  onChange={(e) => setSmtpForm({ ...smtpForm, smtpPass: e.target.value })}
                  placeholder={smtpInfo.hasPassword ? 'Leave blank to keep saved password' : 'Enter App Password'}
                  className="w-full px-3 py-2 border border-slate-300 rounded-lg font-mono disabled:bg-slate-50"
                />
              </div>
              <div>
                <label className="block font-medium text-slate-700 mb-1">Sender Display Name</label>
                <input
                  type="text"
                  disabled={!canManageSettings}
                  value={smtpForm.smtpFromName}
                  onChange={(e) => setSmtpForm({ ...smtpForm, smtpFromName: e.target.value })}
                  placeholder="Digitace CRM"
                  className="w-full px-3 py-2 border border-slate-300 rounded-lg disabled:bg-slate-50"
                />
              </div>
              <div>
                <label className="block font-medium text-slate-700 mb-1">Sender From Email</label>
                <input
                  type="email"
                  disabled={!canManageSettings}
                  value={smtpForm.smtpFrom}
                  onChange={(e) => setSmtpForm({ ...smtpForm, smtpFrom: e.target.value })}
                  placeholder="notifications@yourcompany.com"
                  className="w-full px-3 py-2 border border-slate-300 rounded-lg font-mono disabled:bg-slate-50"
                />
              </div>
            </div>

            <div className="border-t border-slate-100 pt-4 space-y-3">
              <h3 className="font-display text-sm font-bold text-slate-900 flex items-center gap-1.5">
                <ShieldCheck className="w-4 h-4 text-[#FF4638]" /> Automated Onboarding &amp; Login Security Emails
              </h3>

              <label className="flex items-start gap-2.5 p-3 border border-slate-200 rounded-lg cursor-pointer">
                <input
                  type="checkbox"
                  disabled={!canManageSettings}
                  checked={securitySettings.sendWelcomeEmailOnEmployeeAdd}
                  onChange={(e) =>
                    setSecuritySettings({ ...securitySettings, sendWelcomeEmailOnEmployeeAdd: e.target.checked })
                  }
                  className="mt-0.5 accent-[#FF4638]"
                />
                <div>
                  <p className="font-semibold text-slate-900">Send Welcome Email When New Employee is Added</p>
                  <p className="text-slate-500">
                    Automatically emails account details, employee code, role, and portal link to the provided email whenever Super Admin creates an employee.
                  </p>
                </div>
              </label>

              <label className="flex items-start gap-2.5 p-3 border border-slate-200 rounded-lg cursor-pointer">
                <input
                  type="checkbox"
                  disabled={!canManageSettings}
                  checked={securitySettings.requireLoginVerificationCode}
                  onChange={(e) =>
                    setSecuritySettings({ ...securitySettings, requireLoginVerificationCode: e.target.checked })
                  }
                  className="mt-0.5 accent-[#FF4638]"
                />
                <div>
                  <p className="font-semibold text-slate-900">Require 6-Digit Email Verification Code on New Login</p>
                  <p className="text-slate-500">
                    Whenever an employee signs in with email &amp; password (and SMTP is active), sends a single-use 6-digit confirmation code to their registered email.
                  </p>
                </div>
              </label>

              <label className="flex items-start gap-2.5 p-3 border border-slate-200 rounded-lg cursor-pointer">
                <input
                  type="checkbox"
                  disabled={!canManageSettings}
                  checked={securitySettings.sendLoginConfirmationAlert}
                  onChange={(e) =>
                    setSecuritySettings({ ...securitySettings, sendLoginConfirmationAlert: e.target.checked })
                  }
                  className="mt-0.5 accent-[#FF4638]"
                />
                <div>
                  <p className="font-semibold text-slate-900">Send Login Confirmation Alert Email</p>
                  <p className="text-slate-500">
                    Sends a security confirmation email with timestamp, IP address, and device details after every successful login.
                  </p>
                </div>
              </label>
            </div>

            {canManageSettings && (
              <div className="flex justify-end pt-2 border-t border-slate-100">
                <button
                  type="submit"
                  disabled={busy}
                  className="px-5 py-2.5 bg-[#FF4638] hover:bg-[#E5382B] text-white rounded-lg font-semibold cursor-pointer"
                >
                  {busy ? 'Saving...' : 'Save Email & Security Settings'}
                </button>
              </div>
            )}
          </form>

          {/* Verify & Test SMTP Card */}
          <div className="lg:col-span-4 bg-white border border-slate-200 rounded-xl p-5 space-y-4 text-xs">
            <h3 className="font-display text-sm font-bold text-slate-900 flex items-center gap-1.5">
              <CheckCircle2 className="w-4 h-4 text-emerald-600" /> Verify &amp; Test Delivery
            </h3>
            <p className="text-slate-600">
              After saving your SMTP credentials, run a live handshake and send a test email to confirm inbox delivery.
            </p>
            <div>
              <label className="block font-medium text-slate-700 mb-1">Test Recipient Email</label>
              <input
                type="email"
                value={testToEmail}
                onChange={(e) => setTestToEmail(e.target.value)}
                placeholder="you@company.com"
                className="w-full px-3 py-2 border border-slate-300 rounded-lg font-mono"
              />
            </div>
            <button
              type="button"
              disabled={busy || !canManageSettings}
              onClick={handleTestSmtp}
              className="w-full py-2.5 bg-slate-900 hover:bg-slate-800 disabled:opacity-50 text-white rounded-lg font-semibold cursor-pointer"
            >
              {busy ? 'Testing Connection...' : 'Verify SMTP & Send Test Email'}
            </button>
          </div>
        </div>
      )}

      {/* TAB 3: TEMPLATES & HISTORY */}
      {activeTab === 'history' && (
        <div className="space-y-5">
          {/* Templates */}
          <div className="bg-white border border-slate-200 rounded-xl p-4 space-y-4">
            <div className="flex items-center justify-between">
              <div>
                <h3 className="font-display text-sm font-bold text-slate-900">Reusable Lead Email Templates</h3>
                <p className="text-[11px] text-slate-500">
                  Save standardized outreach, quotation follow-up, and billing reminder email templates.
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
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <input
                    required
                    type="text"
                    value={tplForm.name}
                    onChange={(e) => setTplForm({ ...tplForm, name: e.target.value })}
                    placeholder="Template Name"
                    className="px-3 py-2 border border-slate-300 rounded-lg bg-white"
                  />
                  <input
                    type="text"
                    value={tplForm.category}
                    onChange={(e) => setTplForm({ ...tplForm, category: e.target.value })}
                    placeholder="Category"
                    className="px-3 py-2 border border-slate-300 rounded-lg bg-white"
                  />
                </div>
                <input
                  required
                  type="text"
                  value={tplForm.subject}
                  onChange={(e) => setTplForm({ ...tplForm, subject: e.target.value })}
                  placeholder="Subject line (supports {{customer_name}}, {{company_name}})"
                  className="w-full px-3 py-2 border border-slate-300 rounded-lg bg-white"
                />
                <textarea
                  required
                  rows={4}
                  value={tplForm.body}
                  onChange={(e) => setTplForm({ ...tplForm, body: e.target.value })}
                  placeholder="Email body..."
                  className="w-full px-3 py-2 border border-slate-300 rounded-lg bg-white"
                />
                <div className="flex justify-end">
                  <button type="submit" disabled={busy} className="px-4 py-2 bg-[#FF4638] text-white rounded-lg font-semibold cursor-pointer">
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
                    <p className="text-[11px] font-medium text-slate-800 mt-1.5 truncate">{tpl.subject}</p>
                    <p className="text-slate-600 mt-1 line-clamp-3">{tpl.body}</p>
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

          {/* Email History */}
          <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
            <div className="p-4 border-b border-slate-200 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
              <h3 className="font-display text-sm font-bold text-slate-900">Email Delivery &amp; System Notification Log</h3>
              <div className="relative w-full sm:w-72">
                <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-2.5" />
                <input
                  type="text"
                  value={historySearch}
                  onChange={(e) => setHistorySearch(e.target.value)}
                  placeholder="Search recipient, subject, lead..."
                  className="w-full pl-8 pr-3 py-1.5 border border-slate-300 rounded-lg text-xs"
                />
              </div>
            </div>

            {filteredLogs.length === 0 ? (
              <p className="p-8 text-center text-xs text-slate-400">No emails recorded yet.</p>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-left text-xs">
                  <thead className="bg-slate-50 border-b border-slate-200 text-slate-500 font-medium">
                    <tr>
                      <th className="py-3 px-4">Recipient / Context</th>
                      <th className="py-3 px-4">Email Address</th>
                      <th className="py-3 px-4">Subject &amp; Body</th>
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
                        <td className="py-3 px-4 font-mono text-slate-700 whitespace-nowrap">{log.toEmail}</td>
                        <td className="py-3 px-4 max-w-md">
                          <p className="font-semibold text-slate-900 truncate">{log.subject}</p>
                          <p className="text-slate-600 line-clamp-2">{log.body}</p>
                          {log.errorMessage && <p className="text-[11px] text-amber-700 mt-0.5">{log.errorMessage}</p>}
                        </td>
                        <td className="py-3 px-4 whitespace-nowrap">
                          <span
                            className={`font-semibold capitalize ${
                              log.status === 'sent' || log.status === 'delivered'
                                ? 'text-emerald-700'
                                : log.status === 'failed'
                                ? 'text-red-600'
                                : 'text-slate-600'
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
    </div>
  );
}
