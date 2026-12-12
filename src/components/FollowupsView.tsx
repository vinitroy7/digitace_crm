import React, { useEffect, useState } from 'react';
import { Calendar, CheckCircle2, Clock, Plus, X } from 'lucide-react';
import { useAuth } from '../context/AuthContext.tsx';

interface FollowupRow {
  id: number;
  leadId: number;
  followupType: string;
  scheduledAt: string;
  status: string;
  outcome: string | null;
  outcomeNotes: string | null;
  escalatedToManager: boolean;
  assignedToName: string;
  lead: {
    id: number;
    leadCode: string;
    customerName: string;
    companyName: string | null;
    primaryPhone: string;
    statusName: string;
  } | null;
}

export function FollowupsView({ onOpenLead }: { onOpenLead: (leadId: number) => void }) {
  const { apiFetch } = useAuth();
  const [filter, setFilter] = useState<'today' | 'overdue' | 'pending' | 'completed' | 'all'>('all');
  const [followups, setFollowups] = useState<FollowupRow[]>([]);
  const [empReport, setEmpReport] = useState<any[]>([]);
  const [loading, setLoading] = useState(true);
  const [showSchedule, setShowSchedule] = useState(false);
  const [completingItem, setCompletingItem] = useState<FollowupRow | null>(null);

  const loadData = async () => {
    setLoading(true);
    try {
      const [fRes, rRes] = await Promise.all([
        apiFetch(`/api/followups?filter=${filter}`),
        apiFetch('/api/followups/employee-report'),
      ]);
      if (fRes.ok) {
        const j = await fRes.json();
        setFollowups(j.followups || []);
      }
      if (rRes.ok) {
        const rj = await rRes.json();
        setEmpReport(rj.report || []);
      }
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    loadData();
  }, [filter]);

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4">
        <div>
          <h1 className="font-display text-2xl font-bold text-slate-900">Follow-up Calendar & Reminders</h1>
          <p className="text-sm text-slate-500">
            Track scheduled calls, meetings, overdue escalations, and mandatory call outcomes
          </p>
        </div>

        <button
          type="button"
          onClick={() => setShowSchedule(true)}
          className="flex items-center gap-1.5 px-4 py-2 bg-[#FF4638] hover:bg-[#E5382B] text-white text-xs font-medium rounded-lg cursor-pointer self-start"
        >
          <Plus className="w-3.5 h-3.5" />
          <span>Schedule Follow-up</span>
        </button>
      </div>

      {/* Filter Tabs */}
      <div className="flex flex-wrap items-center gap-1 p-1 bg-slate-100 border border-slate-200 rounded-lg w-fit">
        {[
          { id: 'all', label: 'All Follow-ups' },
          { id: 'today', label: 'Due Today' },
          { id: 'overdue', label: 'Overdue Alerts' },
          { id: 'pending', label: 'Upcoming' },
          { id: 'completed', label: 'Completed' },
        ].map((t) => (
          <button
            key={t.id}
            type="button"
            onClick={() => setFilter(t.id as any)}
            className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors cursor-pointer ${
              filter === t.id ? 'bg-white text-slate-900 shadow-xs' : 'text-slate-600 hover:text-slate-900'
            }`}
          >
            {t.label}
          </button>
        ))}
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
        {/* Main Follow-ups List */}
        <div className="lg:col-span-2 bg-white border border-slate-200 rounded-xl overflow-hidden">
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead className="bg-slate-50 border-b border-slate-200 text-slate-500">
                <tr>
                  <th className="p-3 font-medium">Lead</th>
                  <th className="p-3 font-medium">Channel & Schedule</th>
                  <th className="p-3 font-medium">Assignee</th>
                  <th className="p-3 font-medium">Status / Outcome</th>
                  <th className="p-3 font-medium text-right">Action</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {loading ? (
                  <tr>
                    <td colSpan={5} className="p-8 text-center text-slate-400">
                      Loading follow-ups...
                    </td>
                  </tr>
                ) : followups.length === 0 ? (
                  <tr>
                    <td colSpan={5} className="p-10 text-center text-slate-500">
                      No follow-ups found for this filter.
                    </td>
                  </tr>
                ) : (
                  followups.map((f) => (
                    <tr key={f.id} className="hover:bg-slate-50">
                      <td className="p-3">
                        {f.lead ? (
                          <button
                            type="button"
                            onClick={() => onOpenLead(f.lead!.id)}
                            className="text-left font-semibold text-slate-900 hover:text-[#FF4638] cursor-pointer"
                          >
                            {f.lead.customerName}
                            <span className="block font-mono font-normal text-[11px] text-slate-500">
                              {f.lead.leadCode} · {f.lead.primaryPhone}
                            </span>
                          </button>
                        ) : (
                          `Lead #${f.leadId}`
                        )}
                      </td>
                      <td className="p-3">
                        <p className="font-medium text-slate-800">{f.followupType}</p>
                        <p className="text-[11px] text-slate-500 tabular-nums">
                          {new Date(f.scheduledAt).toLocaleString()}
                        </p>
                      </td>
                      <td className="p-3 text-slate-700">{f.assignedToName}</td>
                      <td className="p-3">
                        <span
                          className={`font-semibold ${
                            f.status === 'Overdue'
                              ? 'text-red-600'
                              : f.status === 'Completed'
                                ? 'text-emerald-700'
                                : 'text-amber-700'
                          }`}
                        >
                          {f.status}
                        </span>
                        {f.escalatedToManager && (
                          <span className="block text-[11px] text-red-600">Escalated to Manager</span>
                        )}
                        {f.outcome && <span className="block text-[11px] text-slate-500">Outcome: {f.outcome}</span>}
                      </td>
                      <td className="p-3 text-right">
                        {f.status !== 'Completed' && (
                          <button
                            type="button"
                            onClick={() => setCompletingItem(f)}
                            className="inline-flex items-center gap-1 px-3 py-1.5 bg-slate-900 text-white rounded-md text-[11px] font-medium hover:bg-slate-800 cursor-pointer"
                          >
                            <CheckCircle2 className="w-3 h-3" />
                            Record Outcome
                          </button>
                        )}
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        </div>

        {/* Employee Follow-up Summary */}
        <div className="bg-white border border-slate-200 rounded-xl p-5 space-y-4">
          <div>
            <h3 className="font-display text-sm font-semibold text-slate-900">Employee Follow-up Report</h3>
            <p className="text-xs text-slate-500">Completion vs. overdue compliance by representative</p>
          </div>
          {empReport.length === 0 ? (
            <p className="text-xs text-slate-400">No follow-up metrics recorded yet.</p>
          ) : (
            <div className="space-y-3">
              {empReport.map((er) => (
                <div key={er.userId} className="p-3 rounded-lg border border-slate-200 space-y-1.5">
                  <div className="flex items-center justify-between text-xs">
                    <span className="font-semibold text-slate-900">{er.name}</span>
                    <span className="font-mono text-slate-500 tabular-nums">{er.total} total</span>
                  </div>
                  <div className="flex items-center gap-4 text-[11px] tabular-nums">
                    <span className="text-emerald-700">Completed: {er.completed}</span>
                    <span className="text-slate-600">Pending: {er.pending}</span>
                    <span className={er.overdue > 0 ? 'text-red-600 font-semibold' : 'text-slate-500'}>
                      Overdue: {er.overdue}
                    </span>
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      </div>

      {showSchedule && (
        <ScheduleFollowupModal
          onClose={() => setShowSchedule(false)}
          onSaved={() => {
            setShowSchedule(false);
            loadData();
          }}
        />
      )}

      {completingItem && (
        <CompleteFollowupModal
          item={completingItem}
          onClose={() => setCompletingItem(null)}
          onCompleted={() => {
            setCompletingItem(null);
            loadData();
          }}
        />
      )}
    </div>
  );
}

function ScheduleFollowupModal({ onClose, onSaved }: { onClose: () => void; onSaved: () => void }) {
  const { apiFetch } = useAuth();
  const [leadsOptions, setLeadsOptions] = useState<Array<{ id: number; leadCode: string; customerName: string }>>([]);
  const [leadId, setLeadId] = useState('');
  const [followupType, setFollowupType] = useState('Phone Call');
  const [scheduledAt, setScheduledAt] = useState('');
  const [error, setError] = useState('');

  useEffect(() => {
    apiFetch('/api/leads?limit=100').then(async (r) => {
      if (r.ok) {
        const j = await r.json();
        setLeadsOptions(j.leads || []);
      }
    });
  }, []);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    const res = await apiFetch('/api/followups', {
      method: 'POST',
      body: JSON.stringify({ leadId: Number(leadId), followupType, scheduledAt }),
    });
    const j = await res.json();
    if (!res.ok) {
      setError(j.error || 'Failed to schedule follow-up');
      return;
    }
    onSaved();
  };

  return (
    <div className="fixed inset-0 z-50 bg-slate-900/50 flex items-center justify-center p-4">
      <div className="bg-white border border-slate-200 rounded-xl w-full max-w-md p-5 space-y-4">
        <div className="flex items-center justify-between">
          <h3 className="font-display text-lg font-bold text-slate-900 flex items-center gap-2">
            <Calendar className="w-4 h-4 text-[#FF4638]" /> Schedule Follow-up
          </h3>
          <button type="button" onClick={onClose} className="text-slate-400 hover:text-slate-700 cursor-pointer">
            <X className="w-5 h-5" />
          </button>
        </div>
        <form onSubmit={handleSubmit} className="space-y-3 text-xs">
          {error && <div className="p-2.5 bg-red-50 text-red-700 rounded-lg">{error}</div>}
          <div>
            <label className="block font-medium text-slate-700 mb-1">Lead *</label>
            <select
              required
              value={leadId}
              onChange={(e) => setLeadId(e.target.value)}
              className="w-full px-3 py-2 border border-slate-300 rounded-lg bg-white"
            >
              <option value="">Select lead...</option>
              {leadsOptions.map((l) => (
                <option key={l.id} value={String(l.id)}>
                  {l.leadCode} — {l.customerName}
                </option>
              ))}
            </select>
          </div>
          <div>
            <label className="block font-medium text-slate-700 mb-1">Follow-up Type *</label>
            <select
              value={followupType}
              onChange={(e) => setFollowupType(e.target.value)}
              className="w-full px-3 py-2 border border-slate-300 rounded-lg bg-white"
            >
              {['Phone Call', 'WhatsApp', 'Email', 'Video Meeting', 'Physical Meeting', 'Other'].map((t) => (
                <option key={t} value={t}>
                  {t}
                </option>
              ))}
            </select>
          </div>
          <div>
            <label className="block font-medium text-slate-700 mb-1">Date & Time *</label>
            <input
              type="datetime-local"
              required
              value={scheduledAt}
              onChange={(e) => setScheduledAt(e.target.value)}
              className="w-full px-3 py-2 border border-slate-300 rounded-lg"
            />
          </div>
          <div className="pt-2 flex justify-end gap-2">
            <button type="button" onClick={onClose} className="px-4 py-2 border border-slate-300 rounded-lg cursor-pointer">
              Cancel
            </button>
            <button type="submit" className="px-4 py-2 bg-[#FF4638] text-white font-medium rounded-lg cursor-pointer">
              Schedule
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}

function CompleteFollowupModal({
  item,
  onClose,
  onCompleted,
}: {
  item: FollowupRow;
  onClose: () => void;
  onCompleted: () => void;
}) {
  const { apiFetch } = useAuth();
  const [outcome, setOutcome] = useState('');
  const [outcomeNotes, setOutcomeNotes] = useState('');
  const [nextFollowupAt, setNextFollowupAt] = useState('');
  const [nextFollowupType, setNextFollowupType] = useState('Phone Call');
  const [error, setError] = useState('');

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    if (!outcome.trim()) {
      setError('Call/meeting outcome is required to complete this follow-up.');
      return;
    }
    const res = await apiFetch(`/api/followups/${item.id}/complete`, {
      method: 'POST',
      body: JSON.stringify({
        outcome,
        outcomeNotes,
        nextFollowupAt: nextFollowupAt || null,
        nextFollowupType,
      }),
    });
    const j = await res.json();
    if (!res.ok) {
      setError(j.error || 'Failed to complete follow-up');
      return;
    }
    onCompleted();
  };

  return (
    <div className="fixed inset-0 z-50 bg-slate-900/50 flex items-center justify-center p-4">
      <div className="bg-white border border-slate-200 rounded-xl w-full max-w-md p-5 space-y-4">
        <div className="flex items-center justify-between">
          <h3 className="font-display text-lg font-bold text-slate-900 flex items-center gap-2">
            <Clock className="w-4 h-4 text-[#FF4638]" /> Record Follow-up Outcome
          </h3>
          <button type="button" onClick={onClose} className="text-slate-400 hover:text-slate-700 cursor-pointer">
            <X className="w-5 h-5" />
          </button>
        </div>
        <form onSubmit={handleSubmit} className="space-y-3 text-xs">
          {error && <div className="p-2.5 bg-red-50 text-red-700 rounded-lg">{error}</div>}
          <div>
            <label className="block font-medium text-slate-700 mb-1">Outcome * (Required)</label>
            <select
              required
              value={outcome}
              onChange={(e) => setOutcome(e.target.value)}
              className="w-full px-3 py-2 border border-slate-300 rounded-lg bg-white"
            >
              <option value="">Select outcome...</option>
              <option value="Connected — Demo Scheduled">Connected — Demo Scheduled</option>
              <option value="Connected — Proposal Requested">Connected — Proposal Requested</option>
              <option value="Connected — Follow-up Later">Connected — Follow-up Later</option>
              <option value="No Answer / Busy">No Answer / Busy</option>
              <option value="Switched Off / Unreachable">Switched Off / Unreachable</option>
              <option value="Not Interested">Not Interested</option>
              <option value="Deal Closed / Won">Deal Closed / Won</option>
            </select>
          </div>
          <div>
            <label className="block font-medium text-slate-700 mb-1">Follow-up Notes</label>
            <textarea
              rows={2}
              value={outcomeNotes}
              onChange={(e) => setOutcomeNotes(e.target.value)}
              placeholder="Summary of discussion..."
              className="w-full px-3 py-2 border border-slate-300 rounded-lg"
            />
          </div>
          <div className="pt-2 border-t border-slate-200 space-y-2">
            <p className="font-semibold text-slate-800">Schedule Next Follow-up (Optional)</p>
            <div className="grid grid-cols-2 gap-2">
              <select
                value={nextFollowupType}
                onChange={(e) => setNextFollowupType(e.target.value)}
                className="px-2.5 py-2 border border-slate-300 rounded-lg bg-white"
              >
                <option value="Phone Call">Phone Call</option>
                <option value="WhatsApp">WhatsApp</option>
                <option value="Email">Email</option>
                <option value="Video Meeting">Video Meeting</option>
              </select>
              <input
                type="datetime-local"
                value={nextFollowupAt}
                onChange={(e) => setNextFollowupAt(e.target.value)}
                className="px-2.5 py-2 border border-slate-300 rounded-lg"
              />
            </div>
          </div>
          <div className="pt-2 flex justify-end gap-2">
            <button type="button" onClick={onClose} className="px-4 py-2 border border-slate-300 rounded-lg cursor-pointer">
              Cancel
            </button>
            <button type="submit" className="px-4 py-2 bg-[#FF4638] text-white font-medium rounded-lg cursor-pointer">
              Complete Follow-up
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
