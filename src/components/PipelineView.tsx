import React, { useEffect, useState } from 'react';
import { Plus, X } from 'lucide-react';
import { useAuth } from '../context/AuthContext.tsx';

interface DealStage {
  id: number;
  name: string;
  slug: string;
  sortOrder: number;
  defaultProbability: number;
  isWon: boolean;
  isLost: boolean;
}

interface DealCard {
  id: number;
  dealCode: string;
  leadId: number;
  title: string;
  amount: number;
  stageName: string;
  probability: number;
  expectedCloseDate: string | null;
  ownerName: string | null;
  notes: string | null;
  lostReason: string | null;
  lead: {
    id: number;
    leadCode: string;
    customerName: string;
    companyName: string | null;
    sourceName: string;
  } | null;
}

export function PipelineView({ onOpenLead }: { onOpenLead: (leadId: number) => void }) {
  const { apiFetch, hasPermission } = useAuth();
  const [stages, setStages] = useState<DealStage[]>([]);
  const [deals, setDeals] = useState<DealCard[]>([]);
  const [forecast, setForecast] = useState<{
    openDealsCount: number;
    wonDealsCount: number;
    totalPipelineValue: number;
    weightedForecast: number;
    closedWonValue: number;
  } | null>(null);
  const [loading, setLoading] = useState(true);
  const [draggedDealId, setDraggedDealId] = useState<number | null>(null);

  const [showCreateModal, setShowCreateModal] = useState(false);
  const [lostPrompt, setLostPrompt] = useState<{ dealId: number; stageName: string } | null>(null);
  const [lostReasonInput, setLostReasonInput] = useState('');

  const loadPipeline = async () => {
    setLoading(true);
    try {
      const [pipeRes, fcRes] = await Promise.all([apiFetch('/api/deals'), apiFetch('/api/deals/forecast')]);
      if (pipeRes.ok) {
        const j = await pipeRes.json();
        setStages(j.stages || []);
        setDeals(j.deals || []);
      }
      if (fcRes.ok) {
        const fc = await fcRes.json();
        setForecast(fc.forecast);
      }
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    loadPipeline();
  }, []);

  const moveDealToStage = async (dealId: number, stageName: string, lostReason?: string) => {
    if (stageName === 'Lost' && !lostReason) {
      setLostPrompt({ dealId, stageName });
      return;
    }

    // Optimistic update
    setDeals((prev) => prev.map((d) => (d.id === dealId ? { ...d, stageName, lostReason: lostReason || d.lostReason } : d)));
    await apiFetch(`/api/deals/${dealId}`, {
      method: 'PATCH',
      body: JSON.stringify({ stageName, lostReason }),
    });
    loadPipeline();
  };

  const formatINR = (v: number) =>
    new Intl.NumberFormat('en-IN', { style: 'currency', currency: 'INR', maximumFractionDigits: 0 }).format(v || 0);

  return (
    <div className="space-y-5">
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4">
        <div>
          <h1 className="font-display text-2xl font-bold text-slate-900">Sales Pipeline</h1>
          <p className="text-sm text-slate-500">Drag deals across stages to update conversion probability and forecasts</p>
        </div>

        {hasPermission('pipeline:manage') && (
          <button
            type="button"
            onClick={() => setShowCreateModal(true)}
            className="flex items-center gap-1.5 px-4 py-2 bg-[#FF4638] hover:bg-[#E5382B] text-white text-xs font-medium rounded-lg cursor-pointer self-start"
          >
            <Plus className="w-3.5 h-3.5" />
            <span>Create Deal</span>
          </button>
        )}
      </div>

      {/* Forecasting Summary Bar */}
      {forecast && (
        <div className="grid grid-cols-2 sm:grid-cols-4 gap-4">
          <div className="bg-white border border-slate-200 rounded-xl p-4">
            <p className="text-xs text-slate-500">Open Pipeline Value</p>
            <p className="font-display text-xl font-bold text-slate-900 tabular-nums mt-1">
              {formatINR(forecast.totalPipelineValue)}
            </p>
            <p className="text-[11px] text-slate-400 mt-0.5 tabular-nums">{forecast.openDealsCount} active deals</p>
          </div>
          <div className="bg-white border border-slate-200 rounded-xl p-4">
            <p className="text-xs text-slate-500">Weighted Forecast</p>
            <p className="font-display text-xl font-bold text-[#FF4638] tabular-nums mt-1">
              {formatINR(forecast.weightedForecast)}
            </p>
            <p className="text-[11px] text-slate-400 mt-0.5">Probability-adjusted</p>
          </div>
          <div className="bg-white border border-slate-200 rounded-xl p-4">
            <p className="text-xs text-slate-500">Closed Won Revenue</p>
            <p className="font-display text-xl font-bold text-emerald-700 tabular-nums mt-1">
              {formatINR(forecast.closedWonValue)}
            </p>
            <p className="text-[11px] text-slate-400 mt-0.5 tabular-nums">{forecast.wonDealsCount} deals won</p>
          </div>
          <div className="bg-white border border-slate-200 rounded-xl p-4">
            <p className="text-xs text-slate-500">Pipeline Stages</p>
            <p className="font-display text-xl font-bold text-slate-900 tabular-nums mt-1">{stages.length}</p>
            <p className="text-[11px] text-slate-400 mt-0.5">Drag & drop enabled</p>
          </div>
        </div>
      )}

      {/* Kanban Board */}
      {loading && stages.length === 0 ? (
        <div className="p-12 text-center text-sm text-slate-400">Loading pipeline stages...</div>
      ) : (
        <div className="flex gap-4 overflow-x-auto pb-4">
          {stages.map((stage) => {
            const stageDeals = deals.filter((d) => d.stageName === stage.name);
            const stageTotal = stageDeals.reduce((sum, d) => sum + Number(d.amount || 0), 0);

            return (
              <div
                key={stage.id}
                onDragOver={(e) => e.preventDefault()}
                onDrop={() => {
                  if (draggedDealId && hasPermission('pipeline:manage')) {
                    moveDealToStage(draggedDealId, stage.name);
                    setDraggedDealId(null);
                  }
                }}
                className="w-72 shrink-0 bg-slate-100/80 border border-slate-200 rounded-xl flex flex-col max-h-[68vh]"
              >
                <div className="p-3.5 border-b border-slate-200 bg-white rounded-t-xl">
                  <div className="flex items-center justify-between">
                    <h3 className="font-display text-xs font-semibold text-slate-900">{stage.name}</h3>
                    <span className="text-[11px] font-mono text-slate-500 tabular-nums">{stageDeals.length}</span>
                  </div>
                  <p className="text-[11px] font-mono text-slate-500 tabular-nums mt-0.5">
                    {formatINR(stageTotal)} · {stage.defaultProbability}% prob
                  </p>
                </div>

                <div className="p-2.5 space-y-2.5 overflow-y-auto flex-1">
                  {stageDeals.length === 0 ? (
                    <div className="py-8 text-center text-[11px] text-slate-400">Drop deals here</div>
                  ) : (
                    stageDeals.map((deal) => (
                      <div
                        key={deal.id}
                        draggable={hasPermission('pipeline:manage')}
                        onDragStart={() => setDraggedDealId(deal.id)}
                        className="bg-white border border-slate-200 rounded-lg p-3 space-y-2 cursor-grab active:cursor-grabbing hover:border-slate-300 transition-colors"
                      >
                        <div className="flex items-start justify-between gap-2">
                          <button
                            type="button"
                            onClick={() => deal.lead && onOpenLead(deal.lead.id)}
                            className="text-left text-xs font-semibold text-slate-900 hover:text-[#FF4638] cursor-pointer"
                          >
                            {deal.title}
                          </button>
                        </div>

                        <div className="flex items-center justify-between text-[11px] text-slate-500">
                          <span className="font-mono font-semibold text-slate-900 tabular-nums">
                            {formatINR(deal.amount)}
                          </span>
                          <span className="tabular-nums">{deal.probability}%</span>
                        </div>

                        <div className="pt-2 border-t border-slate-100 flex items-center justify-between text-[11px] text-slate-400">
                          <span className="truncate max-w-[130px]">{deal.ownerName || 'Unassigned'}</span>
                          <span className="font-mono">{deal.dealCode}</span>
                        </div>
                      </div>
                    ))
                  )}
                </div>
              </div>
            );
          })}
        </div>
      )}

      {/* Lost Reason Modal */}
      {lostPrompt && (
        <div className="fixed inset-0 z-50 bg-slate-900/50 flex items-center justify-center p-4">
          <div className="bg-white border border-slate-200 rounded-xl w-full max-w-md p-5 space-y-4">
            <h3 className="font-display text-base font-bold text-slate-900">Record Lost Deal Reason</h3>
            <p className="text-xs text-slate-500">
              Recording the reason helps Gemini AI analyze deal loss patterns across Digitace CRM.
            </p>
            <textarea
              rows={3}
              value={lostReasonInput}
              onChange={(e) => setLostReasonInput(e.target.value)}
              placeholder="e.g., Price exceeded client budget, chose competitor, timeline postponed..."
              className="w-full px-3 py-2 text-xs border border-slate-300 rounded-lg"
            />
            <div className="flex justify-end gap-2 text-xs">
              <button
                type="button"
                onClick={() => {
                  setLostPrompt(null);
                  setLostReasonInput('');
                }}
                className="px-3.5 py-2 border border-slate-300 rounded-lg cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={!lostReasonInput.trim()}
                onClick={() => {
                  const target = lostPrompt;
                  const reason = lostReasonInput.trim();
                  setLostPrompt(null);
                  setLostReasonInput('');
                  moveDealToStage(target.dealId, target.stageName, reason);
                }}
                className="px-4 py-2 bg-[#FF4638] text-white font-medium rounded-lg disabled:opacity-50 cursor-pointer"
              >
                Confirm Lost Stage
              </button>
            </div>
          </div>
        </div>
      )}

      {showCreateModal && (
        <CreateDealModal
          stages={stages}
          onClose={() => setShowCreateModal(false)}
          onCreated={() => {
            setShowCreateModal(false);
            loadPipeline();
          }}
        />
      )}
    </div>
  );
}

function CreateDealModal({
  stages,
  onClose,
  onCreated,
}: {
  stages: DealStage[];
  onClose: () => void;
  onCreated: () => void;
}) {
  const { apiFetch } = useAuth();
  const [leadsOptions, setLeadsOptions] = useState<Array<{ id: number; leadCode: string; customerName: string; companyName: string | null; estimatedDealValue: string }>>([]);
  const [leadId, setLeadId] = useState('');
  const [title, setTitle] = useState('');
  const [amount, setAmount] = useState('');
  const [stageName, setStageName] = useState('Qualified');
  const [expectedCloseDate, setExpectedCloseDate] = useState('');
  const [notes, setNotes] = useState('');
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
    const res = await apiFetch('/api/deals', {
      method: 'POST',
      body: JSON.stringify({
        leadId: Number(leadId),
        title,
        amount: Number(amount) || 0,
        stageName,
        expectedCloseDate: expectedCloseDate || null,
        notes,
      }),
    });
    const j = await res.json();
    if (!res.ok) {
      setError(j.error || 'Failed to create deal');
      return;
    }
    onCreated();
  };

  return (
    <div className="fixed inset-0 z-50 bg-slate-900/50 flex items-center justify-center p-4">
      <div className="bg-white border border-slate-200 rounded-xl w-full max-w-lg p-5 space-y-4">
        <div className="flex items-center justify-between">
          <h3 className="font-display text-lg font-bold text-slate-900">Create Pipeline Deal</h3>
          <button type="button" onClick={onClose} className="text-slate-400 hover:text-slate-700 cursor-pointer">
            <X className="w-5 h-5" />
          </button>
        </div>

        <form onSubmit={handleSubmit} className="space-y-3 text-xs">
          {error && <div className="p-2.5 bg-red-50 text-red-700 rounded-lg">{error}</div>}
          <div>
            <label className="block font-medium text-slate-700 mb-1">Select Lead *</label>
            <select
              required
              value={leadId}
              onChange={(e) => {
                setLeadId(e.target.value);
                const found = leadsOptions.find((l) => String(l.id) === e.target.value);
                if (found) {
                  setTitle(`${found.companyName || found.customerName} — Deal`);
                  setAmount(found.estimatedDealValue || '0');
                }
              }}
              className="w-full px-3 py-2 border border-slate-300 rounded-lg bg-white"
            >
              <option value="">Select an existing lead...</option>
              {leadsOptions.map((l) => (
                <option key={l.id} value={String(l.id)}>
                  {l.leadCode} — {l.customerName} {l.companyName ? `(${l.companyName})` : ''}
                </option>
              ))}
            </select>
          </div>
          <div>
            <label className="block font-medium text-slate-700 mb-1">Deal Title *</label>
            <input
              required
              value={title}
              onChange={(e) => setTitle(e.target.value)}
              className="w-full px-3 py-2 border border-slate-300 rounded-lg"
            />
          </div>
          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="block font-medium text-slate-700 mb-1">Deal Amount (INR)</label>
              <input
                type="number"
                value={amount}
                onChange={(e) => setAmount(e.target.value)}
                className="w-full px-3 py-2 border border-slate-300 rounded-lg"
              />
            </div>
            <div>
              <label className="block font-medium text-slate-700 mb-1">Initial Stage</label>
              <select
                value={stageName}
                onChange={(e) => setStageName(e.target.value)}
                className="w-full px-3 py-2 border border-slate-300 rounded-lg bg-white"
              >
                {stages.map((s) => (
                  <option key={s.id} value={s.name}>
                    {s.name}
                  </option>
                ))}
              </select>
            </div>
          </div>
          <div>
            <label className="block font-medium text-slate-700 mb-1">Expected Closing Date</label>
            <input
              type="date"
              value={expectedCloseDate}
              onChange={(e) => setExpectedCloseDate(e.target.value)}
              className="w-full px-3 py-2 border border-slate-300 rounded-lg"
            />
          </div>
          <div>
            <label className="block font-medium text-slate-700 mb-1">Sales Notes</label>
            <textarea
              rows={2}
              value={notes}
              onChange={(e) => setNotes(e.target.value)}
              className="w-full px-3 py-2 border border-slate-300 rounded-lg"
            />
          </div>
          <div className="pt-2 flex justify-end gap-2">
            <button type="button" onClick={onClose} className="px-4 py-2 border border-slate-300 rounded-lg cursor-pointer">
              Cancel
            </button>
            <button type="submit" className="px-4 py-2 bg-[#FF4638] text-white font-medium rounded-lg cursor-pointer">
              Save Deal
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
