import React, { useEffect, useState } from 'react';
import {
  AlertTriangle,
  ArrowRightLeft,
  Download,
  ExternalLink,
  Eye,
  FileCheck2,
  FileSpreadsheet,
  FileText,
  Mail,
  MessageSquare,
  Pencil,
  Phone,
  Plus,
  Search,
  Send,
  Sparkles,
  Trash2,
  Upload,
  UserCheck,
  X,
} from 'lucide-react';
import { useAuth } from '../context/AuthContext.tsx';

interface LeadRow {
  id: number;
  leadCode: string;
  customerName: string;
  companyName: string | null;
  email: string | null;
  primaryPhone: string;
  alternatePhone?: string | null;
  whatsappNumber?: string | null;
  website?: string | null;
  city: string | null;
  state: string | null;
  country: string | null;
  industry?: string | null;
  serviceInterestedIn: string | null;
  sourceName: string;
  campaignName: string | null;
  adSetName?: string | null;
  advertisementName?: string | null;
  landingPageUrl?: string | null;
  utmSource?: string | null;
  utmMedium?: string | null;
  utmCampaign?: string | null;
  leadBudget?: string | null;
  estimatedDealValue: string;
  priority: string;
  statusName: string;
  assignedToId: number | null;
  assignedToName: string | null;
  aiScore?: number | null;
  aiClassification?: string | null;
  aiSummary?: string | null;
  aiNextAction?: string | null;
  notes?: string | null;
  createdAt: string;
  nextFollowupDate?: string | null;
}

interface LeadMeta {
  statuses: Array<{ id: number; name: string; color: string }>;
  sources: Array<{ id: number; name: string }>;
  employees: Array<{ id: number; fullName: string; email: string }>;
  customFields: Array<{ id: number; fieldKey: string; label: string; fieldType: string; optionsJson: string[] }>;
}

export function LeadsView({
  initialLeadId,
  onClearInitialLead,
  onCreateBillingDoc,
  onOpenMigration,
}: {
  initialLeadId?: number | null;
  onClearInitialLead?: () => void;
  onCreateBillingDoc?: (docType: 'quotation' | 'proforma_invoice' | 'tax_invoice' | 'credit_note', leadId: number) => void;
  onOpenMigration?: () => void;
}) {
  const { apiFetch, hasPermission } = useAuth();
  const [leadsList, setLeadsList] = useState<LeadRow[]>([]);
  const [meta, setMeta] = useState<LeadMeta>({ statuses: [], sources: [], employees: [], customFields: [] });
  const [loading, setLoading] = useState(true);
  const [search, setSearch] = useState('');
  const [statusFilter, setStatusFilter] = useState('all');
  const [sourceFilter, setSourceFilter] = useState('all');
  const [priorityFilter, setPriorityFilter] = useState('all');
  const [assigneeFilter, setAssigneeFilter] = useState('all');
  const [sortBy, setSortBy] = useState('createdAt');
  const [sortDir, setSortDir] = useState('desc');
  const [page, setPage] = useState(1);
  const [totalPages, setTotalPages] = useState(1);
  const [totalCount, setTotalCount] = useState(0);

  const [selectedIds, setSelectedIds] = useState<number[]>([]);
  const [showCreateModal, setShowCreateModal] = useState(false);
  const [showImportModal, setShowImportModal] = useState(false);
  const [editingLead, setEditingLead] = useState<LeadRow | null>(null);
  const [deleteTarget, setDeleteTarget] = useState<{ mode: 'single'; lead: LeadRow } | { mode: 'bulk'; ids: number[] } | null>(null);
  const [deleting, setDeleting] = useState(false);
  const [feedback, setFeedback] = useState<{ type: 'success' | 'error'; text: string } | null>(null);
  const [activeLeadId, setActiveLeadId] = useState<number | null>(initialLeadId || null);

  useEffect(() => {
    if (initialLeadId) setActiveLeadId(initialLeadId);
  }, [initialLeadId]);

  const fetchMeta = async () => {
    const res = await apiFetch('/api/leads/meta');
    if (res.ok) setMeta(await res.json());
  };

  const fetchLeads = async () => {
    setLoading(true);
    try {
      const params = new URLSearchParams({
        page: String(page),
        limit: '25',
        sortBy,
        sortDir,
      });
      if (search.trim()) params.set('search', search.trim());
      if (statusFilter !== 'all') params.set('status', statusFilter);
      if (sourceFilter !== 'all') params.set('source', sourceFilter);
      if (priorityFilter !== 'all') params.set('priority', priorityFilter);
      if (assigneeFilter !== 'all') params.set('assignedToId', assigneeFilter);

      const res = await apiFetch(`/api/leads?${params.toString()}`);
      if (res.ok) {
        const json = await res.json();
        setLeadsList(json.leads || []);
        setTotalPages(json.pagination?.totalPages || 1);
        setTotalCount(json.pagination?.total || 0);
      }
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    fetchMeta();
  }, []);

  useEffect(() => {
    const t = setTimeout(() => {
      fetchLeads();
    }, 200);
    return () => clearTimeout(t);
  }, [search, statusFilter, sourceFilter, priorityFilter, assigneeFilter, sortBy, sortDir, page]);

  const toggleSelectAll = () => {
    if (selectedIds.length === leadsList.length) setSelectedIds([]);
    else setSelectedIds(leadsList.map((l) => l.id));
  };

  const toggleRow = (id: number) => {
    setSelectedIds((prev) => (prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id]));
  };

  const handleBulkStatus = async (statusName: string) => {
    if (!statusName || selectedIds.length === 0) return;
    const res = await apiFetch('/api/leads/bulk-update', {
      method: 'POST',
      body: JSON.stringify({ leadIds: selectedIds, statusName }),
    });
    const json = await res.json().catch(() => ({}));
    if (res.ok) {
      setFeedback({ type: 'success', text: `Updated status to "${statusName}" for ${json.updatedCount || selectedIds.length} lead(s).` });
      setSelectedIds([]);
      fetchLeads();
    } else {
      setFeedback({ type: 'error', text: json.error || 'Bulk status update failed.' });
    }
  };

  const handleBulkPriority = async (priority: string) => {
    if (!priority || selectedIds.length === 0) return;
    const res = await apiFetch('/api/leads/bulk-update', {
      method: 'POST',
      body: JSON.stringify({ leadIds: selectedIds, priority }),
    });
    const json = await res.json().catch(() => ({}));
    if (res.ok) {
      setFeedback({ type: 'success', text: `Updated priority to "${priority}" for ${json.updatedCount || selectedIds.length} lead(s).` });
      setSelectedIds([]);
      fetchLeads();
    } else {
      setFeedback({ type: 'error', text: json.error || 'Bulk priority update failed.' });
    }
  };

  const handleBulkAssign = async (toUserId: number) => {
    if (!toUserId || selectedIds.length === 0) return;
    const res = await apiFetch('/api/leads/bulk-assign', {
      method: 'POST',
      body: JSON.stringify({ leadIds: selectedIds, toUserId }),
    });
    if (res.ok) {
      setFeedback({ type: 'success', text: `Assigned ${selectedIds.length} lead(s).` });
      setSelectedIds([]);
      fetchLeads();
    } else {
      const json = await res.json().catch(() => ({}));
      setFeedback({ type: 'error', text: json.error || 'Bulk assignment failed.' });
    }
  };

  const confirmDelete = async () => {
    if (!deleteTarget) return;
    setDeleting(true);
    setFeedback(null);
    try {
      if (deleteTarget.mode === 'single') {
        const res = await apiFetch(`/api/leads/${deleteTarget.lead.id}`, { method: 'DELETE' });
        const json = await res.json().catch(() => ({}));
        if (!res.ok) throw new Error(json.error || 'Failed to delete lead.');
        setSelectedIds((prev) => prev.filter((id) => id !== deleteTarget.lead.id));
        if (activeLeadId === deleteTarget.lead.id) setActiveLeadId(null);
        setFeedback({ type: 'success', text: `Lead ${deleteTarget.lead.leadCode} (${deleteTarget.lead.customerName}) permanently deleted.` });
      } else {
        const res = await apiFetch('/api/leads/bulk-delete', {
          method: 'POST',
          body: JSON.stringify({ leadIds: deleteTarget.ids }),
        });
        const json = await res.json().catch(() => ({}));
        if (!res.ok) throw new Error(json.error || 'Failed to delete selected leads.');
        if (activeLeadId && deleteTarget.ids.includes(activeLeadId)) setActiveLeadId(null);
        setSelectedIds([]);
        setFeedback({ type: 'success', text: `Permanently deleted ${json.deletedCount || deleteTarget.ids.length} lead(s).` });
      }
      setDeleteTarget(null);
      fetchLeads();
    } catch (err: any) {
      setFeedback({ type: 'error', text: err.message });
    } finally {
      setDeleting(false);
    }
  };

  const handleExport = async (format: 'xlsx' | 'csv') => {
    const params = new URLSearchParams({ format });
    if (statusFilter !== 'all') params.set('status', statusFilter);
    if (sourceFilter !== 'all') params.set('source', sourceFilter);
    if (assigneeFilter !== 'all') params.set('assignedToId', assigneeFilter);

    const res = await apiFetch(`/api/leads/export/file?${params.toString()}`);
    if (!res.ok) return;
    const blob = await res.blob();
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `digitace_leads_export.${format}`;
    a.click();
    URL.revokeObjectURL(url);
  };

  return (
    <div className="space-y-5">
      {/* Header */}
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4">
        <div>
          <h1 className="font-display text-2xl font-bold text-slate-900">Lead Management</h1>
          <p className="text-sm text-slate-500 tabular-nums">{totalCount} total leads in your authorized scope</p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {hasPermission('leads:import') && onOpenMigration && (
            <button
              type="button"
              onClick={onOpenMigration}
              className="flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium text-slate-800 bg-slate-100 hover:bg-slate-200 border border-slate-300 rounded-lg whitespace-nowrap shrink-0 cursor-pointer"
            >
              <ArrowRightLeft className="w-3.5 h-3.5 text-[#FF4638]" />
              <span>Migrate from CRM</span>
            </button>
          )}
          {hasPermission('leads:import') && (
            <button
              type="button"
              onClick={() => setShowImportModal(true)}
              className="flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium text-slate-700 bg-white border border-slate-300 rounded-lg hover:bg-slate-50 whitespace-nowrap shrink-0 cursor-pointer"
            >
              <Upload className="w-3.5 h-3.5" />
              <span>Import Excel / CSV</span>
            </button>
          )}
          {hasPermission('leads:export') && (
            <button
              type="button"
              onClick={() => handleExport('xlsx')}
              className="flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium text-slate-700 bg-white border border-slate-300 rounded-lg hover:bg-slate-50 whitespace-nowrap shrink-0 cursor-pointer"
            >
              <Download className="w-3.5 h-3.5" />
              <span>Export Excel</span>
            </button>
          )}
          {hasPermission('leads:create') && (
            <button
              type="button"
              onClick={() => setShowCreateModal(true)}
              className="flex items-center gap-1.5 px-4 py-2 text-xs font-medium text-white bg-[#FF4638] hover:bg-[#E5382B] rounded-lg whitespace-nowrap shrink-0 cursor-pointer"
            >
              <Plus className="w-3.5 h-3.5" />
              <span>Add Lead</span>
            </button>
          )}
        </div>
      </div>

      {feedback && (
        <div
          className={`px-4 py-3 rounded-xl border text-xs flex items-center justify-between gap-3 ${
            feedback.type === 'success'
              ? 'bg-emerald-50 border-emerald-200 text-emerald-800'
              : 'bg-red-50 border-red-200 text-red-700'
          }`}
        >
          <span>{feedback.text}</span>
          <button type="button" onClick={() => setFeedback(null)} className="text-current opacity-70 hover:opacity-100 cursor-pointer">
            <X className="w-4 h-4" />
          </button>
        </div>
      )}

      {/* Search & Filter Toolbar */}
      <div className="bg-white border border-slate-200 rounded-xl p-4 space-y-3">
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-6 gap-3">
          <div className="lg:col-span-2 relative">
            <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
            <input
              type="text"
              value={search}
              onChange={(e) => {
                setSearch(e.target.value);
                setPage(1);
              }}
              placeholder="Search name, phone, email, ID, city, service..."
              className="w-full pl-9 pr-3 py-2 text-xs border border-slate-300 rounded-lg focus:outline-none focus:border-[#FF4638]"
            />
          </div>

          <select
            value={statusFilter}
            onChange={(e) => {
              setStatusFilter(e.target.value);
              setPage(1);
            }}
            className="px-3 py-2 text-xs border border-slate-300 rounded-lg bg-white"
          >
            <option value="all">All Statuses</option>
            {meta.statuses.map((s) => (
              <option key={s.id} value={s.name}>
                {s.name}
              </option>
            ))}
          </select>

          <select
            value={sourceFilter}
            onChange={(e) => {
              setSourceFilter(e.target.value);
              setPage(1);
            }}
            className="px-3 py-2 text-xs border border-slate-300 rounded-lg bg-white"
          >
            <option value="all">All Sources</option>
            {meta.sources.map((s) => (
              <option key={s.id} value={s.name}>
                {s.name}
              </option>
            ))}
          </select>

          <select
            value={priorityFilter}
            onChange={(e) => {
              setPriorityFilter(e.target.value);
              setPage(1);
            }}
            className="px-3 py-2 text-xs border border-slate-300 rounded-lg bg-white"
          >
            <option value="all">All Priorities</option>
            <option value="Urgent">Urgent</option>
            <option value="High">High</option>
            <option value="Medium">Medium</option>
            <option value="Low">Low</option>
          </select>

          <select
            value={assigneeFilter}
            onChange={(e) => {
              setAssigneeFilter(e.target.value);
              setPage(1);
            }}
            className="px-3 py-2 text-xs border border-slate-300 rounded-lg bg-white"
          >
            <option value="all">All Assignees</option>
            <option value="unassigned">Unassigned Only</option>
            {meta.employees.map((e) => (
              <option key={e.id} value={String(e.id)}>
                {e.fullName}
              </option>
            ))}
          </select>
        </div>

        {/* Bulk Action Bar */}
        {selectedIds.length > 0 && (
          <div className="pt-3 border-t border-slate-200 flex flex-wrap items-center justify-between gap-3">
            <span className="text-xs font-medium text-slate-800 tabular-nums">
              {selectedIds.length} lead(s) selected
            </span>
            <div className="flex flex-wrap items-center gap-2">
              {hasPermission('leads:edit') && (
                <select
                  onChange={(e) => {
                    if (e.target.value) handleBulkStatus(e.target.value);
                    e.target.value = '';
                  }}
                  className="px-3 py-1.5 text-xs border border-slate-300 rounded-lg bg-white"
                >
                  <option value="">Bulk Change Status...</option>
                  {meta.statuses.map((s) => (
                    <option key={s.id} value={s.name}>
                      {s.name}
                    </option>
                  ))}
                </select>
              )}

              {hasPermission('leads:edit') && (
                <select
                  onChange={(e) => {
                    if (e.target.value) handleBulkPriority(e.target.value);
                    e.target.value = '';
                  }}
                  className="px-3 py-1.5 text-xs border border-slate-300 rounded-lg bg-white"
                >
                  <option value="">Bulk Priority...</option>
                  <option value="Urgent">Urgent</option>
                  <option value="High">High</option>
                  <option value="Medium">Medium</option>
                  <option value="Low">Low</option>
                </select>
              )}

              {hasPermission('leads:assign') && (
                <select
                  onChange={(e) => {
                    if (e.target.value) handleBulkAssign(Number(e.target.value));
                    e.target.value = '';
                  }}
                  className="px-3 py-1.5 text-xs border border-slate-300 rounded-lg bg-white"
                >
                  <option value="">Bulk Assign To...</option>
                  {meta.employees.map((emp) => (
                    <option key={emp.id} value={String(emp.id)}>
                      {emp.fullName}
                    </option>
                  ))}
                </select>
              )}

              {hasPermission('leads:delete') && (
                <button
                  type="button"
                  onClick={() => setDeleteTarget({ mode: 'bulk', ids: selectedIds })}
                  className="flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-red-700 bg-red-50 hover:bg-red-100 border border-red-200 rounded-lg cursor-pointer whitespace-nowrap"
                >
                  <Trash2 className="w-3.5 h-3.5" />
                  <span>Delete Selected</span>
                </button>
              )}

              <button
                type="button"
                onClick={() => setSelectedIds([])}
                className="text-xs text-slate-500 hover:text-slate-800 px-2 py-1 cursor-pointer"
              >
                Clear
              </button>
            </div>
          </div>
        )}
      </div>

      {/* Leads Table */}
      <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
        <div className="overflow-x-auto">
          <table className="w-full text-left text-xs">
            <thead className="bg-slate-50 border-b border-slate-200 text-slate-500">
              <tr>
                <th className="p-3 w-8">
                  <input
                    type="checkbox"
                    checked={leadsList.length > 0 && selectedIds.length === leadsList.length}
                    onChange={toggleSelectAll}
                  />
                </th>
                <th className="p-3 font-medium">Lead ID / Customer</th>
                <th className="p-3 font-medium">Contact</th>
                <th className="p-3 font-medium">Service & Source</th>
                <th className="p-3 font-medium cursor-pointer" onClick={() => setSortBy('status')}>
                  Status
                </th>
                <th className="p-3 font-medium cursor-pointer" onClick={() => setSortBy('priority')}>
                  Priority / AI
                </th>
                <th className="p-3 font-medium">Owner</th>
                <th className="p-3 font-medium text-right cursor-pointer" onClick={() => setSortBy('value')}>
                  Deal Value
                </th>
                <th className="p-3 font-medium text-right">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {loading ? (
                <tr>
                  <td colSpan={9} className="p-8 text-center text-slate-400">
                    Loading leads...
                  </td>
                </tr>
              ) : leadsList.length === 0 ? (
                <tr>
                  <td colSpan={9} className="p-10 text-center space-y-2">
                    <p className="text-sm text-slate-500">No leads match your current filters.</p>
                    <div className="flex items-center justify-center gap-2 pt-1">
                      {hasPermission('leads:create') && (
                        <button
                          type="button"
                          onClick={() => setShowCreateModal(true)}
                          className="px-4 py-2 text-xs font-medium bg-[#FF4638] text-white rounded-lg cursor-pointer"
                        >
                          Add New Lead
                        </button>
                      )}
                      {hasPermission('leads:import') && onOpenMigration && (
                        <button
                          type="button"
                          onClick={onOpenMigration}
                          className="px-4 py-2 text-xs font-medium border border-slate-300 text-slate-700 rounded-lg hover:bg-slate-50 cursor-pointer"
                        >
                          Migrate from Another CRM
                        </button>
                      )}
                    </div>
                  </td>
                </tr>
              ) : (
                leadsList.map((lead) => (
                  <tr key={lead.id} className="hover:bg-slate-50 transition-colors">
                    <td className="p-3">
                      <input
                        type="checkbox"
                        checked={selectedIds.includes(lead.id)}
                        onChange={() => toggleRow(lead.id)}
                      />
                    </td>
                    <td className="p-3 cursor-pointer" onClick={() => setActiveLeadId(lead.id)}>
                      <p className="font-semibold text-slate-900 hover:text-[#FF4638]">{lead.customerName}</p>
                      <p className="text-[11px] text-slate-500 font-mono">
                        {lead.leadCode}
                        {lead.companyName ? ` · ${lead.companyName}` : ''}
                      </p>
                    </td>
                    <td className="p-3">
                      <p className="font-mono text-slate-800 tabular-nums">{lead.primaryPhone}</p>
                      <p className="text-[11px] text-slate-500 truncate max-w-[180px]">{lead.email || 'No email'}</p>
                    </td>
                    <td className="p-3">
                      <p className="text-slate-800 truncate max-w-[200px]">{lead.serviceInterestedIn || 'General'}</p>
                      <p className="text-[11px] text-slate-500">
                        {lead.sourceName}
                        {lead.city ? ` · ${lead.city}` : ''}
                      </p>
                    </td>
                    <td className="p-3 font-medium text-slate-800">{lead.statusName}</td>
                    <td className="p-3">
                      <span
                        className={`font-medium ${
                          lead.priority === 'Urgent'
                            ? 'text-red-600'
                            : lead.priority === 'High'
                              ? 'text-amber-700'
                              : 'text-slate-700'
                        }`}
                      >
                        {lead.priority}
                      </span>
                      {lead.aiScore !== null && lead.aiScore !== undefined && (
                        <span className="text-slate-400">
                          {' '}
                          · {lead.aiClassification} ({lead.aiScore})
                        </span>
                      )}
                    </td>
                    <td className="p-3 text-slate-700">{lead.assignedToName || 'Unassigned'}</td>
                    <td className="p-3 text-right font-mono font-medium text-slate-900 tabular-nums">
                      ₹{Number(lead.estimatedDealValue || 0).toLocaleString('en-IN')}
                    </td>
                    <td className="p-3">
                      <div className="flex items-center justify-end gap-1">
                        <button
                          type="button"
                          onClick={() => setActiveLeadId(lead.id)}
                          className="p-1.5 text-slate-500 hover:text-slate-900 hover:bg-slate-100 rounded-md cursor-pointer"
                          title="Manage Lead 360"
                        >
                          <Eye className="w-3.5 h-3.5" />
                        </button>
                        {hasPermission('leads:edit') && (
                          <button
                            type="button"
                            onClick={() => setEditingLead(lead)}
                            className="p-1.5 text-slate-500 hover:text-[#FF4638] hover:bg-slate-100 rounded-md cursor-pointer"
                            title="Edit Lead"
                          >
                            <Pencil className="w-3.5 h-3.5" />
                          </button>
                        )}
                        {hasPermission('leads:delete') && (
                          <button
                            type="button"
                            onClick={() => setDeleteTarget({ mode: 'single', lead })}
                            className="p-1.5 text-slate-400 hover:text-red-600 hover:bg-red-50 rounded-md cursor-pointer"
                            title="Delete Lead"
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

        {/* Pagination */}
        <div className="p-3 border-t border-slate-200 flex items-center justify-between text-xs text-slate-500">
          <span className="tabular-nums">
            Page {page} of {Math.max(1, totalPages)}
          </span>
          <div className="flex items-center gap-2">
            <button
              type="button"
              disabled={page <= 1}
              onClick={() => setPage((p) => p - 1)}
              className="px-3 py-1.5 border border-slate-300 rounded-md disabled:opacity-40 cursor-pointer"
            >
              Previous
            </button>
            <button
              type="button"
              disabled={page >= totalPages}
              onClick={() => setPage((p) => p + 1)}
              className="px-3 py-1.5 border border-slate-300 rounded-md disabled:opacity-40 cursor-pointer"
            >
              Next
            </button>
          </div>
        </div>
      </div>

      {showCreateModal && (
        <CreateLeadModal
          meta={meta}
          onClose={() => setShowCreateModal(false)}
          onCreated={() => {
            setShowCreateModal(false);
            setFeedback({ type: 'success', text: 'New lead created successfully.' });
            fetchLeads();
          }}
        />
      )}

      {editingLead && (
        <EditLeadModal
          lead={editingLead}
          meta={meta}
          onClose={() => setEditingLead(null)}
          onSaved={() => {
            setEditingLead(null);
            setFeedback({ type: 'success', text: `Updated lead ${editingLead.leadCode} (${editingLead.customerName}).` });
            fetchLeads();
          }}
        />
      )}

      {deleteTarget && (
        <DeleteConfirmModal
          target={deleteTarget}
          deleting={deleting}
          onCancel={() => !deleting && setDeleteTarget(null)}
          onConfirm={confirmDelete}
        />
      )}

      {showImportModal && (
        <ImportLeadsModal
          onClose={() => setShowImportModal(false)}
          onImported={() => {
            setShowImportModal(false);
            fetchLeads();
          }}
        />
      )}

      {activeLeadId && (
        <LeadDetailDrawer
          leadId={activeLeadId}
          meta={meta}
          onClose={() => {
            setActiveLeadId(null);
            onClearInitialLead?.();
          }}
          onUpdated={fetchLeads}
          onEditLead={(lead) => setEditingLead(lead)}
          onRequestDeleteLead={(lead) => setDeleteTarget({ mode: 'single', lead })}
          onCreateBillingDoc={onCreateBillingDoc}
        />
      )}
    </div>
  );
}

function CreateLeadModal({
  meta,
  onClose,
  onCreated,
}: {
  meta: LeadMeta;
  onClose: () => void;
  onCreated: () => void;
}) {
  const { apiFetch } = useAuth();
  const [form, setForm] = useState({
    customerName: '',
    companyName: '',
    email: '',
    primaryPhone: '',
    alternatePhone: '',
    whatsappNumber: '',
    website: '',
    city: '',
    state: '',
    country: 'India',
    industry: '',
    serviceInterestedIn: '',
    sourceName: 'Manual Entry',
    campaignName: '',
    adSetName: '',
    advertisementName: '',
    landingPageUrl: '',
    utmSource: '',
    utmMedium: '',
    utmCampaign: '',
    leadBudget: '',
    estimatedDealValue: '',
    priority: 'Medium',
    assignedToId: '',
    notes: '',
    autoAssign: true,
  });
  const [duplicateConflict, setDuplicateConflict] = useState<{ leadCode: string; customerName: string } | null>(null);
  const [error, setError] = useState('');
  const [saving, setSaving] = useState(false);

  const submitLead = async (allowDuplicate = false) => {
    setError('');
    setSaving(true);
    try {
      const res = await apiFetch('/api/leads', {
        method: 'POST',
        body: JSON.stringify({
          ...form,
          assignedToId: form.assignedToId ? Number(form.assignedToId) : null,
          allowDuplicate,
        }),
      });
      const json = await res.json();
      if (res.status === 409 && json.duplicateLead) {
        setDuplicateConflict(json.duplicateLead);
        setSaving(false);
        return;
      }
      if (!res.ok) throw new Error(json.error || 'Failed to create lead');
      onCreated();
    } catch (err: any) {
      setError(err.message);
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 bg-slate-900/50 flex items-center justify-center p-4">
      <div className="bg-white rounded-xl border border-slate-200 w-full max-w-3xl max-h-[90vh] flex flex-col">
        <div className="p-5 border-b border-slate-200 flex items-center justify-between">
          <h2 className="font-display text-lg font-bold text-slate-900">Create New Lead</h2>
          <button type="button" onClick={onClose} className="p-1.5 text-slate-400 hover:text-slate-700 cursor-pointer">
            <X className="w-5 h-5" />
          </button>
        </div>

        <form
          onSubmit={(e) => {
            e.preventDefault();
            submitLead(false);
          }}
          className="p-5 overflow-y-auto space-y-4 text-xs"
        >
          {error && <div className="p-3 bg-red-50 border border-red-200 text-red-700 rounded-lg">{error}</div>}
          {duplicateConflict && (
            <div className="p-3 bg-amber-50 border border-amber-300 text-amber-900 rounded-lg flex items-center justify-between gap-3">
              <span>
                Duplicate found: <strong>{duplicateConflict.leadCode}</strong> ({duplicateConflict.customerName}).
              </span>
              <button
                type="button"
                onClick={() => submitLead(true)}
                className="px-3 py-1.5 bg-amber-700 text-white rounded-md font-medium whitespace-nowrap cursor-pointer"
              >
                Save Anyway as Duplicate
              </button>
            </div>
          )}

          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
            <Input label="Customer Name *" required value={form.customerName} onChange={(v) => setForm({ ...form, customerName: v })} />
            <Input label="Primary Phone *" required value={form.primaryPhone} onChange={(v) => setForm({ ...form, primaryPhone: v })} />
            <Input label="Email Address" type="email" value={form.email} onChange={(v) => setForm({ ...form, email: v })} />
            <Input label="Company Name" value={form.companyName} onChange={(v) => setForm({ ...form, companyName: v })} />
            <Input label="WhatsApp Number" value={form.whatsappNumber} onChange={(v) => setForm({ ...form, whatsappNumber: v })} />
            <Input label="Alternate Phone" value={form.alternatePhone} onChange={(v) => setForm({ ...form, alternatePhone: v })} />
            <Input label="City" value={form.city} onChange={(v) => setForm({ ...form, city: v })} />
            <Input label="State" value={form.state} onChange={(v) => setForm({ ...form, state: v })} />
            <Input label="Country" value={form.country} onChange={(v) => setForm({ ...form, country: v })} />
            <Input label="Industry" value={form.industry} onChange={(v) => setForm({ ...form, industry: v })} />
            <Input label="Service Interested In" value={form.serviceInterestedIn} onChange={(v) => setForm({ ...form, serviceInterestedIn: v })} />
            <Input label="Website" value={form.website} onChange={(v) => setForm({ ...form, website: v })} />
            <div>
              <label className="block font-medium text-slate-700 mb-1">Lead Source</label>
              <select
                value={form.sourceName}
                onChange={(e) => setForm({ ...form, sourceName: e.target.value })}
                className="w-full px-3 py-2 border border-slate-300 rounded-lg bg-white"
              >
                {meta.sources.map((s) => (
                  <option key={s.id} value={s.name}>
                    {s.name}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label className="block font-medium text-slate-700 mb-1">Priority</label>
              <select
                value={form.priority}
                onChange={(e) => setForm({ ...form, priority: e.target.value })}
                className="w-full px-3 py-2 border border-slate-300 rounded-lg bg-white"
              >
                <option value="Low">Low</option>
                <option value="Medium">Medium</option>
                <option value="High">High</option>
                <option value="Urgent">Urgent</option>
              </select>
            </div>
            <div>
              <label className="block font-medium text-slate-700 mb-1">Assign To (blank = Auto-Route)</label>
              <select
                value={form.assignedToId}
                onChange={(e) => setForm({ ...form, assignedToId: e.target.value })}
                className="w-full px-3 py-2 border border-slate-300 rounded-lg bg-white"
              >
                <option value="">Auto-Assign via Active Rule</option>
                {meta.employees.map((e) => (
                  <option key={e.id} value={String(e.id)}>
                    {e.fullName}
                  </option>
                ))}
              </select>
            </div>
            <Input label="Lead Budget (INR)" type="number" value={form.leadBudget} onChange={(v) => setForm({ ...form, leadBudget: v })} />
            <Input label="Estimated Deal Value (INR)" type="number" value={form.estimatedDealValue} onChange={(v) => setForm({ ...form, estimatedDealValue: v })} />
            <Input label="Campaign Name" value={form.campaignName} onChange={(v) => setForm({ ...form, campaignName: v })} />
            <Input label="Ad Set Name" value={form.adSetName} onChange={(v) => setForm({ ...form, adSetName: v })} />
            <Input label="UTM Source" value={form.utmSource} onChange={(v) => setForm({ ...form, utmSource: v })} />
            <Input label="UTM Medium" value={form.utmMedium} onChange={(v) => setForm({ ...form, utmMedium: v })} />
          </div>

          <div>
            <label className="block font-medium text-slate-700 mb-1">Lead Notes</label>
            <textarea
              rows={3}
              value={form.notes}
              onChange={(e) => setForm({ ...form, notes: e.target.value })}
              className="w-full px-3 py-2 border border-slate-300 rounded-lg"
              placeholder="Requirement summary, decision maker notes..."
            />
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
              {saving ? 'Saving...' : 'Save Lead'}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}

function LeadDetailDrawer({
  leadId,
  meta,
  onClose,
  onUpdated,
  onEditLead,
  onRequestDeleteLead,
  onCreateBillingDoc,
}: {
  leadId: number;
  meta: LeadMeta;
  onClose: () => void;
  onUpdated: () => void;
  onEditLead?: (lead: LeadRow) => void;
  onRequestDeleteLead?: (lead: LeadRow) => void;
  onCreateBillingDoc?: (docType: 'quotation' | 'proforma_invoice' | 'tax_invoice' | 'credit_note', leadId: number) => void;
}) {
  const { apiFetch, hasPermission } = useAuth();
  const [detail, setDetail] = useState<any>(null);
  const [loading, setLoading] = useState(true);
  const [activeTab, setActiveTab] = useState<'overview' | 'comms' | 'ai' | 'history'>('overview');

  const [noteInput, setNoteInput] = useState('');
  const [callOutcome, setCallOutcome] = useState('Connected — Interested');
  const [callDuration, setCallDuration] = useState('120');
  const [callNotes, setCallNotes] = useState('');

  const [aiLoading, setAiLoading] = useState(false);
  const [aiError, setAiError] = useState('');
  const [aiDraft, setAiDraft] = useState<{ channel: 'email' | 'whatsapp'; subject: string; message: string } | null>(null);

  const [waNumbers, setWaNumbers] = useState<Array<{ id: number; label: string; phoneNumber: string; mode: string; isDefault: boolean; isActive: boolean }>>([]);
  const [waTemplates, setWaTemplates] = useState<Array<{ id: string; name: string; body: string }>>([]);
  const [waSenderId, setWaSenderId] = useState('');
  const [waToNumber, setWaToNumber] = useState('');
  const [waSaveNumber, setWaSaveNumber] = useState(true);
  const [waTemplateName, setWaTemplateName] = useState('');
  const [waMessage, setWaMessage] = useState('');
  const [waSending, setWaSending] = useState(false);
  const [waResult, setWaResult] = useState<{ status: string; waLink: string | null; errorMessage: string | null; senderLabel?: string | null } | null>(null);

  const [emailTemplates, setEmailTemplates] = useState<Array<{ id: string; name: string; subject: string; body: string }>>([]);
  const [emailTo, setEmailTo] = useState('');
  const [emailSaveToLead, setEmailSaveToLead] = useState(true);
  const [emailSubject, setEmailSubject] = useState('');
  const [emailBody, setEmailBody] = useState('');
  const [emailSending, setEmailSending] = useState(false);
  const [emailResult, setEmailResult] = useState<{ status: string; errorMessage: string | null } | null>(null);

  const loadDetail = async () => {
    setLoading(true);
    const res = await apiFetch(`/api/leads/${leadId}`);
    if (res.ok) {
      const json = await res.json();
      setDetail(json);
      if (json?.lead) {
        setWaToNumber(json.lead.whatsappNumber || json.lead.primaryPhone || '');
        setEmailTo(json.lead.email || '');
      }
    }
    setLoading(false);
  };

  useEffect(() => {
    loadDetail();
    setWaResult(null);
    setEmailResult(null);
    apiFetch('/api/whatsapp/overview')
      .then((r) => (r.ok ? r.json() : null))
      .then((data) => {
        if (!data) return;
        const activeNums = (data.numbers || []).filter((n: any) => n.isActive);
        setWaNumbers(activeNums);
        setWaTemplates(data.templates || []);
        const def = activeNums.find((n: any) => n.isDefault) || activeNums[0];
        if (def) setWaSenderId(String(def.id));
      })
      .catch(() => {});
    apiFetch('/api/email/overview')
      .then((r) => (r.ok ? r.json() : null))
      .then((data) => {
        if (data?.templates) setEmailTemplates(data.templates);
      })
      .catch(() => {});
  }, [leadId]);

  const updateLeadField = async (patch: Record<string, unknown>) => {
    const res = await apiFetch(`/api/leads/${leadId}`, {
      method: 'PATCH',
      body: JSON.stringify(patch),
    });
    if (res.ok) {
      loadDetail();
      onUpdated();
    }
  };

  const handleAssign = async (toUserId: number) => {
    await apiFetch(`/api/leads/${leadId}/assign`, {
      method: 'POST',
      body: JSON.stringify({ toUserId, method: 'manual' }),
    });
    loadDetail();
    onUpdated();
  };

  const handleAddNote = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!noteInput.trim()) return;
    await apiFetch(`/api/leads/${leadId}/notes`, {
      method: 'POST',
      body: JSON.stringify({ content: noteInput }),
    });
    setNoteInput('');
    loadDetail();
  };

  const handleLogCall = async (e: React.FormEvent) => {
    e.preventDefault();
    await apiFetch(`/api/leads/${leadId}/calls`, {
      method: 'POST',
      body: JSON.stringify({ outcome: callOutcome, durationSeconds: Number(callDuration), notes: callNotes }),
    });
    setCallNotes('');
    loadDetail();
  };

  const handleSendLeadWhatsApp = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!waMessage.trim()) return;
    setWaSending(true);
    setWaResult(null);
    try {
      const res = await apiFetch(`/api/leads/${leadId}/whatsapp`, {
        method: 'POST',
        body: JSON.stringify({
          toNumber: waToNumber.trim() || undefined,
          saveNumberToLead: waSaveNumber,
          senderNumberId: waSenderId ? Number(waSenderId) : null,
          templateName: waTemplateName || null,
          message: waMessage.trim(),
        }),
      });
      const json = await res.json();
      if (!res.ok) {
        setWaResult({ status: 'failed', waLink: null, errorMessage: json.error || 'Failed to send WhatsApp message.' });
      } else {
        setWaResult({
          status: json.whatsapp?.status || 'logged',
          waLink: json.waLink || null,
          errorMessage: json.errorMessage || null,
          senderLabel: json.senderLabel || null,
        });
        setWaMessage('');
        await loadDetail();
        onUpdated();
      }
    } finally {
      setWaSending(false);
    }
  };

  const handleSendLeadEmail = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!emailSubject.trim() || !emailBody.trim()) return;
    setEmailSending(true);
    setEmailResult(null);
    try {
      const res = await apiFetch(`/api/leads/${leadId}/emails`, {
        method: 'POST',
        body: JSON.stringify({
          toEmail: emailTo.trim(),
          saveEmailToLead: emailSaveToLead,
          subject: emailSubject.trim(),
          body: emailBody.trim(),
        }),
      });
      const json = await res.json();
      if (!res.ok) {
        setEmailResult({ status: 'failed', errorMessage: json.error || 'Failed to send email.' });
      } else {
        setEmailResult({
          status: json.status || 'logged',
          errorMessage: json.errorMessage || null,
        });
        setEmailSubject('');
        setEmailBody('');
        await loadDetail();
        onUpdated();
      }
    } finally {
      setEmailSending(false);
    }
  };

  const handleRunAiAnalysis = async () => {
    setAiLoading(true);
    setAiError('');
    try {
      const res = await apiFetch(`/api/ai/lead/${leadId}/analyze`, { method: 'POST' });
      const json = await res.json();
      if (!res.ok) throw new Error(json.error || 'AI analysis failed');
      loadDetail();
      onUpdated();
    } catch (err: any) {
      setAiError(err.message);
    } finally {
      setAiLoading(false);
    }
  };

  const handleDraftMessage = async (channel: 'email' | 'whatsapp') => {
    setAiLoading(true);
    setAiError('');
    try {
      const res = await apiFetch(`/api/ai/lead/${leadId}/draft`, {
        method: 'POST',
        body: JSON.stringify({ channel }),
      });
      const json = await res.json();
      if (!res.ok) throw new Error(json.error || 'Draft failed');
      setAiDraft({ channel, subject: json.draft.subject, message: json.draft.message });
    } catch (err: any) {
      setAiError(err.message);
    } finally {
      setAiLoading(false);
    }
  };

  const handleApproveAndSaveDraft = async () => {
    if (!aiDraft) return;
    if (aiDraft.channel === 'email') {
      await apiFetch(`/api/leads/${leadId}/emails`, {
        method: 'POST',
        body: JSON.stringify({ subject: aiDraft.subject, body: aiDraft.message }),
      });
    } else {
      await apiFetch(`/api/leads/${leadId}/whatsapp`, {
        method: 'POST',
        body: JSON.stringify({ message: aiDraft.message }),
      });
    }
    setAiDraft(null);
    loadDetail();
  };

  const handleDelete = async () => {
    const res = await apiFetch(`/api/leads/${leadId}`, { method: 'DELETE' });
    if (res.ok) {
      onUpdated();
      onClose();
    }
  };

  const lead: LeadRow | null = detail?.lead || null;

  return (
    <div className="fixed inset-0 z-50 bg-slate-900/40 flex justify-end">
      <div className="w-full max-w-2xl bg-white h-full border-l border-slate-200 flex flex-col">
        <div className="p-5 border-b border-slate-200 flex items-start justify-between gap-4">
          {loading || !lead ? (
            <div className="h-10 w-48 bg-slate-100 rounded animate-pulse" />
          ) : (
            <div>
              <div className="flex items-center gap-2 text-xs text-slate-500 font-mono">
                <span>{lead.leadCode}</span>
                <span>·</span>
                <span>{lead.sourceName}</span>
                {lead.aiClassification && (
                  <>
                    <span>·</span>
                    <span className="font-semibold text-[#FF4638]">
                      AI: {lead.aiClassification} ({lead.aiScore}/100)
                    </span>
                  </>
                )}
              </div>
              <h2 className="font-display text-xl font-bold text-slate-900 mt-1">{lead.customerName}</h2>
              <p className="text-xs text-slate-500">
                {lead.companyName || 'Individual'} · {lead.primaryPhone} · {lead.email || 'No email'}
              </p>
            </div>
          )}
          <div className="flex items-center gap-1.5">
            {lead && hasPermission('leads:edit') && onEditLead && (
              <button
                type="button"
                onClick={() => onEditLead(lead)}
                className="flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium border border-slate-300 text-slate-700 hover:bg-slate-50 rounded-lg cursor-pointer whitespace-nowrap"
              >
                <Pencil className="w-3.5 h-3.5" />
                <span>Edit</span>
              </button>
            )}
            {lead && hasPermission('leads:delete') && (
              <button
                type="button"
                onClick={() => (onRequestDeleteLead ? onRequestDeleteLead(lead) : handleDelete())}
                className="p-2 text-slate-400 hover:text-red-600 hover:bg-red-50 rounded-lg cursor-pointer"
                title="Delete Lead"
              >
                <Trash2 className="w-4 h-4" />
              </button>
            )}
            <button type="button" onClick={onClose} className="p-2 text-slate-400 hover:text-slate-700 cursor-pointer">
              <X className="w-5 h-5" />
            </button>
          </div>
        </div>

        {/* Sub-navigation tabs */}
        <div className="px-5 pt-3 border-b border-slate-200 flex items-center gap-5 text-xs font-medium">
          {[
            { id: 'overview', label: 'Lead 360 & Notes' },
            { id: 'comms', label: 'Calls, Email & WhatsApp' },
            { id: 'ai', label: 'Gemini AI Copilot' },
            { id: 'history', label: 'Timeline & Ownership' },
          ].map((t) => (
            <button
              key={t.id}
              type="button"
              onClick={() => setActiveTab(t.id as any)}
              className={`pb-3 border-b-2 transition-colors cursor-pointer whitespace-nowrap ${
                activeTab === t.id
                  ? 'border-[#FF4638] text-slate-900'
                  : 'border-transparent text-slate-500 hover:text-slate-800'
              }`}
            >
              {t.label}
            </button>
          ))}
        </div>

        <div className="flex-1 overflow-y-auto p-5 space-y-5 text-xs">
          {loading || !lead ? (
            <p className="text-slate-400">Loading lead profile...</p>
          ) : (
            <>
              {activeTab === 'overview' && (
                <div className="space-y-5">
                  {/* Billing Quick Actions */}
                  {onCreateBillingDoc && (
                    <div className="flex flex-wrap items-center gap-2">
                      <button
                        type="button"
                        onClick={() => onCreateBillingDoc('quotation', lead.id)}
                        className="flex items-center gap-1.5 px-3 py-2 border border-slate-300 bg-white hover:bg-slate-50 text-slate-800 rounded-lg font-medium cursor-pointer"
                      >
                        <FileText className="w-3.5 h-3.5 text-[#FF4638]" />
                        <span>Create Quotation</span>
                      </button>
                      <button
                        type="button"
                        onClick={() => onCreateBillingDoc('proforma_invoice', lead.id)}
                        className="flex items-center gap-1.5 px-3 py-2 border border-slate-300 bg-white hover:bg-slate-50 text-slate-800 rounded-lg font-medium cursor-pointer"
                      >
                        <FileSpreadsheet className="w-3.5 h-3.5 text-amber-600" />
                        <span>Create Proforma</span>
                      </button>
                      <button
                        type="button"
                        onClick={() => onCreateBillingDoc('tax_invoice', lead.id)}
                        className="flex items-center gap-1.5 px-3 py-2 bg-[#FF4638] hover:bg-[#E5382B] text-white rounded-lg font-medium cursor-pointer"
                      >
                        <FileCheck2 className="w-3.5 h-3.5" />
                        <span>Create Tax Invoice</span>
                      </button>
                    </div>
                  )}

                  {/* Quick Controls */}
                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 p-4 bg-slate-50 border border-slate-200 rounded-xl">
                    <div>
                      <label className="block text-slate-500 mb-1">Lead Status</label>
                      <select
                        value={lead.statusName}
                        onChange={(e) => updateLeadField({ statusName: e.target.value })}
                        className="w-full px-2.5 py-1.5 border border-slate-300 rounded-lg bg-white font-medium"
                      >
                        {meta.statuses.map((s) => (
                          <option key={s.id} value={s.name}>
                            {s.name}
                          </option>
                        ))}
                      </select>
                    </div>
                    <div>
                      <label className="block text-slate-500 mb-1">Priority</label>
                      <select
                        value={lead.priority}
                        onChange={(e) => updateLeadField({ priority: e.target.value })}
                        className="w-full px-2.5 py-1.5 border border-slate-300 rounded-lg bg-white font-medium"
                      >
                        <option value="Low">Low</option>
                        <option value="Medium">Medium</option>
                        <option value="High">High</option>
                        <option value="Urgent">Urgent</option>
                      </select>
                    </div>
                    <div>
                      <label className="block text-slate-500 mb-1">Assigned Owner</label>
                      <select
                        disabled={!hasPermission('leads:assign')}
                        value={lead.assignedToId ? String(lead.assignedToId) : ''}
                        onChange={(e) => e.target.value && handleAssign(Number(e.target.value))}
                        className="w-full px-2.5 py-1.5 border border-slate-300 rounded-lg bg-white font-medium disabled:opacity-70"
                      >
                        <option value="">Unassigned</option>
                        {meta.employees.map((e) => (
                          <option key={e.id} value={String(e.id)}>
                            {e.fullName}
                          </option>
                        ))}
                      </select>
                    </div>
                  </div>

                  {/* Metadata Grid */}
                  <div className="grid grid-cols-2 gap-4 border border-slate-200 rounded-xl p-4">
                    <div>
                      <p className="text-slate-400">Service Interested In</p>
                      <p className="font-medium text-slate-900 mt-0.5">{lead.serviceInterestedIn || '—'}</p>
                    </div>
                    <div>
                      <p className="text-slate-400">Estimated Deal Value</p>
                      <p className="font-mono font-semibold text-slate-900 tabular-nums mt-0.5">
                        ₹{Number(lead.estimatedDealValue || 0).toLocaleString('en-IN')}
                      </p>
                    </div>
                    <div>
                      <p className="text-slate-400">Location</p>
                      <p className="font-medium text-slate-900 mt-0.5">
                        {[lead.city, lead.state, lead.country].filter(Boolean).join(', ') || '—'}
                      </p>
                    </div>
                    <div>
                      <p className="text-slate-400">Campaign / UTM</p>
                      <p className="font-medium text-slate-900 mt-0.5">
                        {lead.campaignName || lead.utmCampaign || '—'}
                      </p>
                    </div>
                  </div>

                  {/* Add Note */}
                  <form onSubmit={handleAddNote} className="space-y-2">
                    <label className="block font-semibold text-slate-800">Internal Lead Notes</label>
                    <div className="flex gap-2">
                      <input
                        type="text"
                        value={noteInput}
                        onChange={(e) => setNoteInput(e.target.value)}
                        placeholder="Add an internal note or discovery finding..."
                        className="flex-1 px-3 py-2 border border-slate-300 rounded-lg"
                      />
                      <button
                        type="submit"
                        className="px-4 py-2 bg-slate-900 text-white font-medium rounded-lg cursor-pointer"
                      >
                        Save Note
                      </button>
                    </div>
                  </form>

                  <div className="space-y-2">
                    {(detail.notes || []).map((n: any) => (
                      <div key={n.id} className="p-3 rounded-lg bg-slate-50 border border-slate-200">
                        <p className="text-slate-800">{n.content}</p>
                        <p className="text-[11px] text-slate-400 mt-1">
                          {n.authorName} · {new Date(n.createdAt).toLocaleString()}
                        </p>
                      </div>
                    ))}
                  </div>
                </div>
              )}

              {activeTab === 'comms' && (
                <div className="space-y-5">
                  <form onSubmit={handleSendLeadEmail} className="p-4 border border-slate-200 rounded-xl space-y-3 bg-slate-50/50">
                    <div className="flex items-center justify-between">
                      <h4 className="font-semibold text-slate-900 flex items-center gap-1.5">
                        <Mail className="w-3.5 h-3.5 text-[#FF4638]" /> Send Email to Lead
                      </h4>
                      {emailTemplates.length > 0 && (
                        <select
                          value=""
                          onChange={(e) => {
                            const tpl = emailTemplates.find((t) => t.id === e.target.value);
                            if (tpl) {
                              const rep = (s: string) =>
                                s
                                  .replace(/\{\{\s*customer_name\s*\}\}/gi, lead.customerName || 'there')
                                  .replace(/\{\{\s*company_name\s*\}\}/gi, lead.companyName || 'your organization')
                                  .replace(/\{\{\s*lead_code\s*\}\}/gi, lead.leadCode || '')
                                  .replace(/\{\{\s*service\s*\}\}/gi, lead.serviceInterestedIn || 'our solutions')
                                  .replace(/\{\{\s*city\s*\}\}/gi, lead.city || '');
                              setEmailSubject(rep(tpl.subject));
                              setEmailBody(rep(tpl.body));
                            }
                          }}
                          className="px-2.5 py-1 border border-slate-300 rounded-lg bg-white text-[11px]"
                        >
                          <option value="">Insert Email Template...</option>
                          {emailTemplates.map((t) => (
                            <option key={t.id} value={t.id}>
                              {t.name}
                            </option>
                          ))}
                        </select>
                      )}
                    </div>
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                      <div>
                        <label className="block text-[11px] text-slate-500 mb-1">Recipient Email</label>
                        <input
                          required
                          type="email"
                          value={emailTo}
                          onChange={(e) => setEmailTo(e.target.value)}
                          placeholder="lead@company.com"
                          className="w-full px-2.5 py-1.5 border border-slate-300 rounded-lg bg-white font-mono text-xs"
                        />
                      </div>
                      <div>
                        <label className="block text-[11px] text-slate-500 mb-1">Subject *</label>
                        <input
                          required
                          type="text"
                          value={emailSubject}
                          onChange={(e) => setEmailSubject(e.target.value)}
                          placeholder={`Follow-up regarding ${lead.serviceInterestedIn || 'your inquiry'}`}
                          className="w-full px-2.5 py-1.5 border border-slate-300 rounded-lg bg-white text-xs"
                        />
                      </div>
                    </div>
                    <textarea
                      required
                      rows={3}
                      value={emailBody}
                      onChange={(e) => setEmailBody(e.target.value)}
                      placeholder={`Write email to ${lead.customerName}...`}
                      className="w-full px-3 py-2 border border-slate-300 rounded-lg bg-white text-xs"
                    />
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <label className="flex items-center gap-1.5 text-[11px] text-slate-600 cursor-pointer">
                        <input
                          type="checkbox"
                          checked={emailSaveToLead}
                          onChange={(e) => setEmailSaveToLead(e.target.checked)}
                          className="accent-[#FF4638]"
                        />
                        <span>Save email to lead profile</span>
                      </label>
                      <button
                        type="submit"
                        disabled={emailSending || !emailTo.trim() || !emailSubject.trim() || !emailBody.trim()}
                        className="flex items-center gap-1.5 px-4 py-2 bg-[#FF4638] hover:bg-[#E5382B] disabled:opacity-50 text-white rounded-lg font-medium cursor-pointer"
                      >
                        <Send className="w-3.5 h-3.5" />
                        <span>{emailSending ? 'Sending...' : 'Send Email'}</span>
                      </button>
                    </div>
                    {emailResult && (
                      <div
                        className={`p-2.5 rounded-lg border text-[11px] ${
                          emailResult.status === 'failed'
                            ? 'bg-red-50 border-red-200 text-red-700'
                            : emailResult.status === 'sent'
                            ? 'bg-emerald-50 border-emerald-200 text-emerald-800'
                            : 'bg-amber-50 border-amber-200 text-amber-800'
                        }`}
                      >
                        {emailResult.status === 'sent'
                          ? 'Email delivered via organization SMTP.'
                          : emailResult.errorMessage || 'Email recorded in lead history.'}
                      </div>
                    )}
                  </form>

                  <form onSubmit={handleSendLeadWhatsApp} className="p-4 border border-slate-200 rounded-xl space-y-3 bg-slate-50/50">
                    <div className="flex items-center justify-between">
                      <h4 className="font-semibold text-slate-900 flex items-center gap-1.5">
                        <MessageSquare className="w-3.5 h-3.5 text-emerald-600" /> Send WhatsApp Message
                      </h4>
                      {waTemplates.length > 0 && (
                        <select
                          value=""
                          onChange={(e) => {
                            const tpl = waTemplates.find((t) => t.id === e.target.value);
                            if (tpl) {
                              setWaTemplateName(tpl.name);
                              const personalized = tpl.body
                                .replace(/\{\{\s*customer_name\s*\}\}/gi, lead.customerName || 'there')
                                .replace(/\{\{\s*company_name\s*\}\}/gi, lead.companyName || 'your team')
                                .replace(/\{\{\s*lead_code\s*\}\}/gi, lead.leadCode || '')
                                .replace(/\{\{\s*service\s*\}\}/gi, lead.serviceInterestedIn || 'our solutions')
                                .replace(/\{\{\s*city\s*\}\}/gi, lead.city || '');
                              setWaMessage(personalized);
                            }
                          }}
                          className="px-2.5 py-1 border border-slate-300 rounded-lg bg-white text-[11px]"
                        >
                          <option value="">Insert Template...</option>
                          {waTemplates.map((t) => (
                            <option key={t.id} value={t.id}>
                              {t.name}
                            </option>
                          ))}
                        </select>
                      )}
                    </div>
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                      <div>
                        <label className="block text-[11px] text-slate-500 mb-1">From Sender Number</label>
                        <select
                          value={waSenderId}
                          onChange={(e) => setWaSenderId(e.target.value)}
                          className="w-full px-2.5 py-1.5 border border-slate-300 rounded-lg bg-white text-xs"
                        >
                          {waNumbers.length === 0 ? (
                            <option value="">Default WhatsApp Web Link</option>
                          ) : (
                            waNumbers.map((n) => (
                              <option key={n.id} value={String(n.id)}>
                                {n.label} ({n.phoneNumber})
                              </option>
                            ))
                          )}
                        </select>
                      </div>
                      <div>
                        <label className="block text-[11px] text-slate-500 mb-1">Lead WhatsApp Number</label>
                        <input
                          type="text"
                          value={waToNumber}
                          onChange={(e) => setWaToNumber(e.target.value)}
                          placeholder="+91 98765 43210"
                          className="w-full px-2.5 py-1.5 border border-slate-300 rounded-lg bg-white font-mono text-xs"
                        />
                      </div>
                    </div>
                    <textarea
                      rows={3}
                      value={waMessage}
                      onChange={(e) => setWaMessage(e.target.value)}
                      placeholder={`Write WhatsApp message for ${lead.customerName}...`}
                      className="w-full px-3 py-2 border border-slate-300 rounded-lg bg-white text-xs"
                    />
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <label className="flex items-center gap-1.5 text-[11px] text-slate-600 cursor-pointer">
                        <input
                          type="checkbox"
                          checked={waSaveNumber}
                          onChange={(e) => setWaSaveNumber(e.target.checked)}
                          className="accent-[#FF4638]"
                        />
                        <span>Save number to lead WhatsApp field</span>
                      </label>
                      <button
                        type="submit"
                        disabled={waSending || !waMessage.trim()}
                        className="flex items-center gap-1.5 px-4 py-2 bg-emerald-600 hover:bg-emerald-700 disabled:opacity-50 text-white rounded-lg font-medium cursor-pointer"
                      >
                        <Send className="w-3.5 h-3.5" />
                        <span>{waSending ? 'Sending...' : 'Send WhatsApp'}</span>
                      </button>
                    </div>
                    {waResult && (
                      <div
                        className={`p-2.5 rounded-lg border text-[11px] flex items-center justify-between gap-2 ${
                          waResult.status === 'failed'
                            ? 'bg-red-50 border-red-200 text-red-700'
                            : 'bg-emerald-50 border-emerald-200 text-emerald-800'
                        }`}
                      >
                        <span>
                          {waResult.errorMessage
                            ? waResult.errorMessage
                            : waResult.status === 'sent'
                            ? `Message sent via Cloud API${waResult.senderLabel ? ` (${waResult.senderLabel})` : ''}.`
                            : 'WhatsApp message logged on lead timeline.'}
                        </span>
                        {waResult.waLink && (
                          <a
                            href={waResult.waLink}
                            target="_blank"
                            rel="noopener noreferrer"
                            className="flex items-center gap-1 px-2.5 py-1 bg-emerald-700 text-white rounded font-semibold whitespace-nowrap shrink-0"
                          >
                            <span>Open WhatsApp</span>
                            <ExternalLink className="w-3 h-3" />
                          </a>
                        )}
                      </div>
                    )}
                  </form>

                  <form onSubmit={handleLogCall} className="p-4 border border-slate-200 rounded-xl space-y-3">
                    <h4 className="font-semibold text-slate-900 flex items-center gap-1.5">
                      <Phone className="w-3.5 h-3.5 text-[#FF4638]" /> Log Call Record
                    </h4>
                    <div className="grid grid-cols-2 gap-3">
                      <input
                        type="text"
                        value={callOutcome}
                        onChange={(e) => setCallOutcome(e.target.value)}
                        placeholder="Call outcome"
                        className="px-3 py-2 border border-slate-300 rounded-lg"
                      />
                      <input
                        type="number"
                        value={callDuration}
                        onChange={(e) => setCallDuration(e.target.value)}
                        placeholder="Duration (seconds)"
                        className="px-3 py-2 border border-slate-300 rounded-lg"
                      />
                    </div>
                    <input
                      type="text"
                      value={callNotes}
                      onChange={(e) => setCallNotes(e.target.value)}
                      placeholder="Call summary notes..."
                      className="w-full px-3 py-2 border border-slate-300 rounded-lg"
                    />
                    <button type="submit" className="px-4 py-2 bg-[#FF4638] text-white rounded-lg font-medium cursor-pointer">
                      Record Call
                    </button>
                  </form>

                  <div className="space-y-2">
                    <h4 className="font-semibold text-slate-900">Communication History</h4>
                    {(detail.calls || []).map((c: any) => (
                      <div key={`c-${c.id}`} className="p-3 border border-slate-200 rounded-lg flex justify-between">
                        <div>
                          <p className="font-medium text-slate-900">Call ({c.direction}) — {c.outcome}</p>
                          {c.notes && <p className="text-slate-600 mt-0.5">{c.notes}</p>}
                        </div>
                        <span className="text-slate-400 tabular-nums">{c.durationSeconds}s</span>
                      </div>
                    ))}
                    {(detail.emails || []).map((em: any) => (
                      <div key={`e-${em.id}`} className="p-3 border border-slate-200 rounded-lg">
                        <p className="font-medium text-slate-900 flex items-center gap-1.5">
                          <Mail className="w-3.5 h-3.5" /> {em.subject} ({em.status})
                        </p>
                        <p className="text-slate-600 mt-1 whitespace-pre-line">{em.body}</p>
                      </div>
                    ))}
                    {(detail.whatsappMessages || []).map((w: any) => (
                      <div key={`w-${w.id}`} className="p-3 border border-slate-200 rounded-lg">
                        <p className="font-medium text-slate-900 flex items-center gap-1.5">
                          <MessageSquare className="w-3.5 h-3.5 text-emerald-600" /> WhatsApp ({w.status}) · {w.toNumber}
                        </p>
                        <p className="text-slate-600 mt-1 whitespace-pre-line">{w.message}</p>
                      </div>
                    ))}
                  </div>
                </div>
              )}

              {activeTab === 'ai' && (
                <div className="space-y-4">
                  <div className="p-4 border border-slate-200 rounded-xl space-y-3">
                    <div className="flex items-center justify-between">
                      <div>
                        <h4 className="font-semibold text-slate-900 flex items-center gap-1.5">
                          <Sparkles className="w-4 h-4 text-[#FF4638]" /> Gemini Lead Intelligence
                        </h4>
                        <p className="text-slate-500 mt-0.5">
                          Score lead quality, classify Hot/Warm/Cold, and recommend next follow-up.
                        </p>
                      </div>
                      <button
                        type="button"
                        disabled={aiLoading}
                        onClick={handleRunAiAnalysis}
                        className="px-4 py-2 bg-[#FF4638] text-white rounded-lg font-medium disabled:opacity-60 cursor-pointer"
                      >
                        {aiLoading ? 'Analyzing...' : 'Analyze Lead'}
                      </button>
                    </div>

                    {aiError && <p className="text-red-600">{aiError}</p>}

                    {lead.aiScore !== null && lead.aiScore !== undefined && (
                      <div className="pt-3 border-t border-slate-100 space-y-2">
                        <div className="flex items-center gap-4">
                          <span className="font-display text-2xl font-bold tabular-nums text-slate-900">
                            {lead.aiScore}/100
                          </span>
                          <span className="font-semibold text-[#FF4638]">{lead.aiClassification} Lead</span>
                        </div>
                        <p className="text-slate-700 leading-relaxed">{lead.aiSummary}</p>
                        <div className="p-3 rounded-lg bg-slate-50 border border-slate-200">
                          <p className="font-semibold text-slate-800">Recommended Next Action</p>
                          <p className="text-slate-600 mt-0.5">{lead.aiNextAction}</p>
                        </div>
                      </div>
                    )}
                  </div>

                  <div className="p-4 border border-slate-200 rounded-xl space-y-3">
                    <h4 className="font-semibold text-slate-900">AI Message Drafting (Human Approval Required)</h4>
                    <div className="flex gap-2">
                      <button
                        type="button"
                        disabled={aiLoading}
                        onClick={() => handleDraftMessage('email')}
                        className="px-3.5 py-2 border border-slate-300 rounded-lg font-medium hover:bg-slate-50 cursor-pointer"
                      >
                        Draft Follow-up Email
                      </button>
                      <button
                        type="button"
                        disabled={aiLoading}
                        onClick={() => handleDraftMessage('whatsapp')}
                        className="px-3.5 py-2 border border-slate-300 rounded-lg font-medium hover:bg-slate-50 cursor-pointer"
                      >
                        Draft WhatsApp Message
                      </button>
                    </div>

                    {aiDraft && (
                      <div className="p-3 bg-slate-50 border border-slate-200 rounded-lg space-y-2">
                        {aiDraft.channel === 'email' && (
                          <input
                            type="text"
                            value={aiDraft.subject}
                            onChange={(e) => setAiDraft({ ...aiDraft, subject: e.target.value })}
                            className="w-full px-3 py-1.5 border border-slate-300 rounded-md bg-white font-medium"
                          />
                        )}
                        <textarea
                          rows={5}
                          value={aiDraft.message}
                          onChange={(e) => setAiDraft({ ...aiDraft, message: e.target.value })}
                          className="w-full px-3 py-2 border border-slate-300 rounded-md bg-white"
                        />
                        <div className="flex justify-end gap-2">
                          <button
                            type="button"
                            onClick={() => setAiDraft(null)}
                            className="px-3 py-1.5 border border-slate-300 rounded-md cursor-pointer"
                          >
                            Discard
                          </button>
                          <button
                            type="button"
                            onClick={handleApproveAndSaveDraft}
                            className="px-4 py-1.5 bg-slate-900 text-white rounded-md font-medium cursor-pointer"
                          >
                            Approve & Record in Communication Log
                          </button>
                        </div>
                      </div>
                    )}
                  </div>
                </div>
              )}

              {activeTab === 'history' && (
                <div className="space-y-4">
                  <div>
                    <h4 className="font-semibold text-slate-900 mb-2">Ownership & Assignment History</h4>
                    <div className="space-y-2">
                      {(detail.assignments || []).map((a: any) => (
                        <div key={a.id} className="p-3 border border-slate-200 rounded-lg flex items-center justify-between">
                          <div>
                            <p className="font-medium text-slate-900 flex items-center gap-1.5">
                              <UserCheck className="w-3.5 h-3.5 text-[#FF4638]" />
                              {a.fromUserName ? `${a.fromUserName} → ${a.toUserName}` : `Assigned to ${a.toUserName}`}
                            </p>
                            <p className="text-slate-500 mt-0.5">
                              Method: {a.method} · By: {a.assignedByName}
                            </p>
                          </div>
                          <span className="text-slate-400 tabular-nums">{new Date(a.createdAt).toLocaleString()}</span>
                        </div>
                      ))}
                    </div>
                  </div>

                  <div>
                    <h4 className="font-semibold text-slate-900 mb-2">Activity Timeline</h4>
                    <div className="space-y-2">
                      {(detail.activities || []).map((act: any) => (
                        <div key={act.id} className="p-3 bg-slate-50 border border-slate-200 rounded-lg">
                          <p className="font-medium text-slate-900">{act.title}</p>
                          {act.description && <p className="text-slate-600 mt-0.5">{act.description}</p>}
                          <p className="text-[11px] text-slate-400 mt-1">
                            {act.actorName} · {new Date(act.createdAt).toLocaleString()}
                          </p>
                        </div>
                      ))}
                    </div>
                  </div>
                </div>
              )}
            </>
          )}
        </div>
      </div>
    </div>
  );
}

function ImportLeadsModal({ onClose, onImported }: { onClose: () => void; onImported: () => void }) {
  const { apiFetch } = useAuth();
  const [fileName, setFileName] = useState('');
  const [headers, setHeaders] = useState<string[]>([]);
  const [rawRows, setRawRows] = useState<Array<Record<string, unknown>>>([]);
  const [mapping, setMapping] = useState<Record<string, string>>({
    customerName: 'CustomerName',
    primaryPhone: 'PrimaryPhone',
    email: 'Email',
    companyName: 'CompanyName',
    city: 'City',
    serviceInterestedIn: 'ServiceInterestedIn',
    sourceName: 'LeadSource',
    estimatedDealValue: 'EstimatedDealValue',
  });
  const [validated, setValidated] = useState<any[] | null>(null);
  const [result, setResult] = useState<any>(null);
  const [busy, setBusy] = useState(false);

  const handleFileChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setFileName(file.name);
    const reader = new FileReader();
    reader.onload = async () => {
      setBusy(true);
      const res = await apiFetch('/api/leads/import/preview', {
        method: 'POST',
        body: JSON.stringify({ fileName: file.name, fileBase64: reader.result }),
      });
      if (res.ok) {
        const json = await res.json();
        setHeaders(json.headers || []);
        setRawRows(json.rows || []);
        setValidated(null);
      }
      setBusy(false);
    };
    reader.readAsDataURL(file);
  };

  const handleValidate = async () => {
    setBusy(true);
    const mapped = rawRows.map((r) => ({
      customerName: String(r[mapping.customerName] ?? r['Name'] ?? ''),
      primaryPhone: String(r[mapping.primaryPhone] ?? r['Phone'] ?? ''),
      email: String(r[mapping.email] ?? ''),
      companyName: String(r[mapping.companyName] ?? ''),
      city: String(r[mapping.city] ?? ''),
      serviceInterestedIn: String(r[mapping.serviceInterestedIn] ?? ''),
      sourceName: String(r[mapping.sourceName] ?? 'Excel / CSV Import'),
      estimatedDealValue: String(r[mapping.estimatedDealValue] ?? '0'),
    }));
    const res = await apiFetch('/api/leads/import/validate', {
      method: 'POST',
      body: JSON.stringify({ rows: mapped }),
    });
    if (res.ok) {
      const json = await res.json();
      setValidated(json.validated);
    }
    setBusy(false);
  };

  const handleCommit = async () => {
    if (!validated) return;
    setBusy(true);
    const validRows = validated.filter((r) => r.status === 'valid');
    const res = await apiFetch('/api/leads/import/commit', {
      method: 'POST',
      body: JSON.stringify({ fileName, rows: validRows, autoAssign: true }),
    });
    if (res.ok) {
      const json = await res.json();
      setResult(json.job);
    }
    setBusy(false);
  };

  const handleDownloadTemplate = async () => {
    const res = await apiFetch('/api/leads/import/template');
    if (!res.ok) return;
    const blob = await res.blob();
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = 'digitace_leads_import_template.xlsx';
    a.click();
    URL.revokeObjectURL(url);
  };

  return (
    <div className="fixed inset-0 z-50 bg-slate-900/50 flex items-center justify-center p-4">
      <div className="bg-white rounded-xl border border-slate-200 w-full max-w-3xl max-h-[90vh] flex flex-col">
        <div className="p-5 border-b border-slate-200 flex items-center justify-between">
          <h2 className="font-display text-lg font-bold text-slate-900 flex items-center gap-2">
            <FileSpreadsheet className="w-5 h-5 text-[#FF4638]" /> Import Leads (Excel / CSV)
          </h2>
          <button type="button" onClick={onClose} className="p-1.5 text-slate-400 hover:text-slate-700 cursor-pointer">
            <X className="w-5 h-5" />
          </button>
        </div>

        <div className="p-5 overflow-y-auto space-y-4 text-xs">
          <div className="flex flex-wrap items-center justify-between gap-3 p-4 bg-slate-50 border border-slate-200 rounded-xl">
            <div>
              <p className="font-semibold text-slate-900">Step 1: Download Template or Upload File</p>
              <p className="text-slate-500 mt-0.5">Supports .xlsx and .csv with automatic duplicate detection</p>
            </div>
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={handleDownloadTemplate}
                className="px-3 py-2 border border-slate-300 bg-white rounded-lg font-medium text-slate-700 hover:bg-slate-50 cursor-pointer"
              >
                Download Template
              </button>
              <label className="px-3.5 py-2 bg-[#FF4638] text-white rounded-lg font-medium cursor-pointer">
                <span>Choose File</span>
                <input type="file" accept=".xlsx,.xls,.csv" onChange={handleFileChange} className="hidden" />
              </label>
            </div>
          </div>

          {headers.length > 0 && !result && (
            <div className="space-y-3">
              <p className="font-semibold text-slate-900">
                Step 2: Map Columns ({rawRows.length} rows detected in {fileName})
              </p>
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
                {Object.entries(mapping).map(([crmField, colVal]) => (
                  <div key={crmField}>
                    <label className="block text-slate-500 mb-1">{crmField}</label>
                    <select
                      value={colVal}
                      onChange={(e) => setMapping({ ...mapping, [crmField]: e.target.value })}
                      className="w-full px-2.5 py-1.5 border border-slate-300 rounded-lg bg-white"
                    >
                      <option value="">-- Ignore --</option>
                      {headers.map((h) => (
                        <option key={h} value={h}>
                          {h}
                        </option>
                      ))}
                    </select>
                  </div>
                ))}
              </div>
              <button
                type="button"
                disabled={busy}
                onClick={handleValidate}
                className="px-4 py-2 bg-slate-900 text-white rounded-lg font-medium cursor-pointer"
              >
                {busy ? 'Validating...' : 'Validate & Check Duplicates'}
              </button>
            </div>
          )}

          {validated && !result && (
            <div className="space-y-3">
              <div className="flex items-center gap-4 p-3 bg-slate-50 border border-slate-200 rounded-lg">
                <span className="font-medium text-emerald-700">
                  Valid: {validated.filter((v) => v.status === 'valid').length}
                </span>
                <span className="font-medium text-amber-700">
                  Duplicates: {validated.filter((v) => v.status === 'duplicate').length}
                </span>
                <span className="font-medium text-red-700">
                  Invalid: {validated.filter((v) => v.status === 'invalid').length}
                </span>
              </div>
              <div className="max-h-48 overflow-y-auto border border-slate-200 rounded-lg">
                <table className="w-full text-left">
                  <thead className="bg-slate-50 border-b border-slate-200">
                    <tr>
                      <th className="p-2">Name</th>
                      <th className="p-2">Phone</th>
                      <th className="p-2">Status</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {validated.slice(0, 50).map((r) => (
                      <tr key={r.rowIndex}>
                        <td className="p-2">{r.customerName || '—'}</td>
                        <td className="p-2 font-mono">{r.primaryPhone || '—'}</td>
                        <td className="p-2">
                          {r.status === 'valid'
                            ? 'Ready to import'
                            : r.status === 'duplicate'
                              ? `Duplicate (${r.duplicateCode})`
                              : r.errors.join(', ')}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
              <div className="flex justify-end">
                <button
                  type="button"
                  disabled={busy || validated.filter((v) => v.status === 'valid').length === 0}
                  onClick={handleCommit}
                  className="px-5 py-2 bg-[#FF4638] text-white font-medium rounded-lg disabled:opacity-50 cursor-pointer"
                >
                  {busy ? 'Importing...' : `Import ${validated.filter((v) => v.status === 'valid').length} Valid Leads`}
                </button>
              </div>
            </div>
          )}

          {result && (
            <div className="p-5 bg-emerald-50 border border-emerald-200 rounded-xl space-y-2">
              <p className="font-semibold text-emerald-900 text-sm">Import Completed</p>
              <p className="text-emerald-800">
                Imported: {result.importedCount} · Skipped Duplicates: {result.duplicateCount} · Invalid: {result.invalidCount}
              </p>
              <button
                type="button"
                onClick={onImported}
                className="mt-2 px-4 py-2 bg-emerald-700 text-white rounded-lg font-medium cursor-pointer"
              >
                Done & Refresh Leads
              </button>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}

function EditLeadModal({
  lead,
  meta,
  onClose,
  onSaved,
}: {
  lead: LeadRow;
  meta: LeadMeta;
  onClose: () => void;
  onSaved: () => void;
}) {
  const { apiFetch, hasPermission } = useAuth();
  const [form, setForm] = useState({
    customerName: lead.customerName || '',
    companyName: lead.companyName || '',
    email: lead.email || '',
    primaryPhone: lead.primaryPhone || '',
    alternatePhone: lead.alternatePhone || '',
    whatsappNumber: lead.whatsappNumber || '',
    website: lead.website || '',
    city: lead.city || '',
    state: lead.state || '',
    country: lead.country || 'India',
    industry: lead.industry || '',
    serviceInterestedIn: lead.serviceInterestedIn || '',
    sourceName: lead.sourceName || 'Manual Entry',
    statusName: lead.statusName || 'New',
    priority: lead.priority || 'Medium',
    assignedToId: lead.assignedToId ? String(lead.assignedToId) : '',
    leadBudget: lead.leadBudget ? String(lead.leadBudget) : '',
    estimatedDealValue: lead.estimatedDealValue ? String(lead.estimatedDealValue) : '0',
    campaignName: lead.campaignName || '',
    utmSource: lead.utmSource || '',
    utmMedium: lead.utmMedium || '',
    notes: lead.notes || '',
  });
  const [customFieldMap, setCustomFieldMap] = useState<Record<string, string>>({});
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');

  useEffect(() => {
    if (meta.customFields.length > 0) {
      apiFetch(`/api/leads/${lead.id}`)
        .then((r) => (r.ok ? r.json() : null))
        .then((d) => {
          if (d?.customFieldValues) {
            const next: Record<string, string> = {};
            for (const cf of d.customFieldValues) {
              next[String(cf.customFieldId)] = cf.value || '';
            }
            setCustomFieldMap(next);
          }
        })
        .catch(() => {});
    }
  }, [lead.id, meta.customFields.length]);

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    setSaving(true);
    try {
      const payload: Record<string, unknown> = {
        ...form,
        estimatedDealValue: Number(form.estimatedDealValue) || 0,
        leadBudget: form.leadBudget ? Number(form.leadBudget) : null,
        customFields: customFieldMap,
      };
      if (hasPermission('leads:assign')) {
        payload.assignedToId = form.assignedToId ? Number(form.assignedToId) : null;
      } else {
        delete payload.assignedToId;
      }

      const res = await apiFetch(`/api/leads/${lead.id}`, {
        method: 'PATCH',
        body: JSON.stringify(payload),
      });
      const json = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(json.error || 'Failed to update lead.');
      onSaved();
    } catch (err: any) {
      setError(err.message);
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 bg-slate-900/50 flex items-center justify-center p-4">
      <div className="bg-white rounded-xl border border-slate-200 w-full max-w-3xl max-h-[90vh] flex flex-col">
        <div className="p-5 border-b border-slate-200 flex items-center justify-between">
          <div>
            <h2 className="font-display text-lg font-bold text-slate-900">Edit Lead — {lead.customerName}</h2>
            <p className="text-xs font-mono text-slate-500 mt-0.5">{lead.leadCode}</p>
          </div>
          <button type="button" onClick={onClose} className="p-1.5 text-slate-400 hover:text-slate-700 cursor-pointer">
            <X className="w-5 h-5" />
          </button>
        </div>

        <form onSubmit={handleSave} className="p-5 overflow-y-auto space-y-4 text-xs">
          {error && <div className="p-3 bg-red-50 border border-red-200 text-red-700 rounded-lg">{error}</div>}

          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
            <Input label="Customer Name *" required value={form.customerName} onChange={(v) => setForm({ ...form, customerName: v })} />
            <Input label="Primary Phone *" required value={form.primaryPhone} onChange={(v) => setForm({ ...form, primaryPhone: v })} />
            <Input label="Email Address" type="email" value={form.email} onChange={(v) => setForm({ ...form, email: v })} />
            <Input label="Company Name" value={form.companyName} onChange={(v) => setForm({ ...form, companyName: v })} />
            <Input label="WhatsApp Number" value={form.whatsappNumber} onChange={(v) => setForm({ ...form, whatsappNumber: v })} />
            <Input label="Alternate Phone" value={form.alternatePhone} onChange={(v) => setForm({ ...form, alternatePhone: v })} />
            <Input label="City" value={form.city} onChange={(v) => setForm({ ...form, city: v })} />
            <Input label="State" value={form.state} onChange={(v) => setForm({ ...form, state: v })} />
            <Input label="Country" value={form.country} onChange={(v) => setForm({ ...form, country: v })} />
            <Input label="Industry" value={form.industry} onChange={(v) => setForm({ ...form, industry: v })} />
            <Input label="Service Interested In" value={form.serviceInterestedIn} onChange={(v) => setForm({ ...form, serviceInterestedIn: v })} />
            <Input label="Website" value={form.website} onChange={(v) => setForm({ ...form, website: v })} />
            <div>
              <label className="block font-medium text-slate-700 mb-1">Lead Status</label>
              <select
                value={form.statusName}
                onChange={(e) => setForm({ ...form, statusName: e.target.value })}
                className="w-full px-3 py-2 border border-slate-300 rounded-lg bg-white"
              >
                {meta.statuses.map((s) => (
                  <option key={s.id} value={s.name}>
                    {s.name}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label className="block font-medium text-slate-700 mb-1">Priority</label>
              <select
                value={form.priority}
                onChange={(e) => setForm({ ...form, priority: e.target.value })}
                className="w-full px-3 py-2 border border-slate-300 rounded-lg bg-white"
              >
                <option value="Low">Low</option>
                <option value="Medium">Medium</option>
                <option value="High">High</option>
                <option value="Urgent">Urgent</option>
              </select>
            </div>
            <div>
              <label className="block font-medium text-slate-700 mb-1">Assigned Owner</label>
              <select
                disabled={!hasPermission('leads:assign')}
                value={form.assignedToId}
                onChange={(e) => setForm({ ...form, assignedToId: e.target.value })}
                className="w-full px-3 py-2 border border-slate-300 rounded-lg bg-white disabled:opacity-60"
              >
                <option value="">Unassigned</option>
                {meta.employees.map((emp) => (
                  <option key={emp.id} value={String(emp.id)}>
                    {emp.fullName}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label className="block font-medium text-slate-700 mb-1">Lead Source</label>
              <select
                value={form.sourceName}
                onChange={(e) => setForm({ ...form, sourceName: e.target.value })}
                className="w-full px-3 py-2 border border-slate-300 rounded-lg bg-white"
              >
                {meta.sources.map((s) => (
                  <option key={s.id} value={s.name}>
                    {s.name}
                  </option>
                ))}
              </select>
            </div>
            <Input label="Lead Budget (INR)" type="number" value={form.leadBudget} onChange={(v) => setForm({ ...form, leadBudget: v })} />
            <Input label="Estimated Deal Value (INR)" type="number" value={form.estimatedDealValue} onChange={(v) => setForm({ ...form, estimatedDealValue: v })} />
            <Input label="Campaign Name" value={form.campaignName} onChange={(v) => setForm({ ...form, campaignName: v })} />
            <Input label="UTM Source" value={form.utmSource} onChange={(v) => setForm({ ...form, utmSource: v })} />
            <Input label="UTM Medium" value={form.utmMedium} onChange={(v) => setForm({ ...form, utmMedium: v })} />
          </div>

          {meta.customFields.length > 0 && (
            <div className="pt-2 border-t border-slate-100">
              <p className="font-semibold text-slate-800 mb-2">Custom Fields</p>
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                {meta.customFields.map((cf) => (
                  <div key={cf.id}>
                    <label className="block font-medium text-slate-700 mb-1">{cf.label}</label>
                    {cf.fieldType === 'select' && Array.isArray(cf.optionsJson) && cf.optionsJson.length > 0 ? (
                      <select
                        value={customFieldMap[String(cf.id)] || ''}
                        onChange={(e) => setCustomFieldMap({ ...customFieldMap, [String(cf.id)]: e.target.value })}
                        className="w-full px-3 py-2 border border-slate-300 rounded-lg bg-white"
                      >
                        <option value="">-- Select --</option>
                        {cf.optionsJson.map((opt) => (
                          <option key={opt} value={opt}>
                            {opt}
                          </option>
                        ))}
                      </select>
                    ) : (
                      <input
                        type={cf.fieldType === 'number' ? 'number' : cf.fieldType === 'date' ? 'date' : 'text'}
                        value={customFieldMap[String(cf.id)] || ''}
                        onChange={(e) => setCustomFieldMap({ ...customFieldMap, [String(cf.id)]: e.target.value })}
                        className="w-full px-3 py-2 border border-slate-300 rounded-lg focus:outline-none focus:border-[#FF4638]"
                      />
                    )}
                  </div>
                ))}
              </div>
            </div>
          )}

          <div>
            <label className="block font-medium text-slate-700 mb-1">Lead Notes</label>
            <textarea
              rows={3}
              value={form.notes}
              onChange={(e) => setForm({ ...form, notes: e.target.value })}
              className="w-full px-3 py-2 border border-slate-300 rounded-lg"
            />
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
              {saving ? 'Saving Changes...' : 'Save Changes'}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}

function DeleteConfirmModal({
  target,
  deleting,
  onCancel,
  onConfirm,
}: {
  target: { mode: 'single'; lead: LeadRow } | { mode: 'bulk'; ids: number[] };
  deleting: boolean;
  onCancel: () => void;
  onConfirm: () => void;
}) {
  return (
    <div className="fixed inset-0 z-[60] bg-slate-900/50 flex items-center justify-center p-4">
      <div className="bg-white rounded-xl border border-slate-200 w-full max-w-md p-6 space-y-4">
        <div className="flex items-start gap-3">
          <div className="p-2.5 rounded-lg bg-red-50 text-red-600 shrink-0">
            <AlertTriangle className="w-5 h-5" />
          </div>
          <div>
            <h3 className="font-display text-base font-bold text-slate-900">
              {target.mode === 'single' ? 'Delete Lead?' : `Delete ${target.ids.length} Selected Leads?`}
            </h3>
            <p className="text-xs text-slate-600 mt-1 leading-relaxed">
              {target.mode === 'single' ? (
                <>
                  This will permanently delete <strong>{target.lead.customerName}</strong>{' '}
                  <span className="font-mono text-slate-500">({target.lead.leadCode})</span> along with its follow-ups, notes, call logs, and linked pipeline deals. Existing GST invoices/quotations are preserved.
                </>
              ) : (
                <>
                  This will permanently delete <strong className="tabular-nums">{target.ids.length}</strong> selected leads along with their follow-ups, notes, call logs, and linked pipeline deals. Existing GST invoices/quotations are preserved.
                </>
              )}
            </p>
          </div>
        </div>

        <div className="flex justify-end gap-2 pt-2 border-t border-slate-100 text-xs">
          <button
            type="button"
            disabled={deleting}
            onClick={onCancel}
            className="px-4 py-2 border border-slate-300 rounded-lg font-medium text-slate-700 hover:bg-slate-50 cursor-pointer"
          >
            Cancel
          </button>
          <button
            type="button"
            disabled={deleting}
            onClick={onConfirm}
            className="px-4 py-2 bg-red-600 hover:bg-red-700 text-white rounded-lg font-medium disabled:opacity-60 cursor-pointer"
          >
            {deleting ? 'Deleting...' : target.mode === 'single' ? 'Delete Permanently' : `Delete ${target.ids.length} Leads`}
          </button>
        </div>
      </div>
    </div>
  );
}

function Input({
  label,
  value,
  onChange,
  type = 'text',
  required = false,
}: {
  label: string;
  value: string;
  onChange: (val: string) => void;
  type?: string;
  required?: boolean;
}) {
  return (
    <div>
      <label className="block font-medium text-slate-700 mb-1">{label}</label>
      <input
        type={type}
        required={required}
        value={value}
        onChange={(e) => onChange(e.target.value)}
        className="w-full px-3 py-2 border border-slate-300 rounded-lg focus:outline-none focus:border-[#FF4638]"
      />
    </div>
  );
}
