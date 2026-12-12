import React, { useEffect, useState } from 'react';
import {
  Area,
  AreaChart,
  Bar,
  BarChart,
  CartesianGrid,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import { ArrowUpRight, Calendar, Clock, Plus, RefreshCw } from 'lucide-react';
import { useAuth } from '../context/AuthContext.tsx';

interface DashboardData {
  dateRange: { range: string; start: string; end: string };
  kpis: {
    totalLeads: number;
    todaysLeads: number;
    newLeads: number;
    assignedLeads: number;
    unassignedLeads: number;
    contactedLeads: number;
    interestedLeads: number;
    followupsDueToday: number;
    overdueFollowups: number;
    qualifiedLeads: number;
    proposalsSent: number;
    negotiations: number;
    wonDeals: number;
    lostDeals: number;
    totalRevenue: number;
    expectedRevenue: number;
    conversionRate: number;
  };
  charts: {
    leadAcquisitionSeries: Array<{ date: string; leads: number; won: number; revenue: number }>;
    sourcePerformance: Array<{ source: string; total: number; won: number; value: number }>;
    employeePerformance: Array<{ userId: number; name: string; assigned: number; contacted: number; won: number; revenue: number }>;
    pipelineFunnel: Array<{ stage: string; count: number; value: number }>;
    followupActivity: Array<{ status: string; count: number }>;
  };
  recentLeads: Array<{
    id: number;
    leadCode: string;
    customerName: string;
    companyName: string | null;
    sourceName: string;
    statusName: string;
    priority: string;
    estimatedDealValue: number;
    assignedToName: string | null;
    createdAt: string;
  }>;
  recentActivities: Array<{
    id: number;
    leadId: number;
    activityType: string;
    title: string;
    description: string | null;
    actorName: string;
    createdAt: string;
  }>;
}

const DATE_RANGES = [
  { id: 'today', label: 'Today' },
  { id: 'yesterday', label: 'Yesterday' },
  { id: '7d', label: 'Last 7 Days' },
  { id: '30d', label: 'Last 30 Days' },
  { id: 'this_month', label: 'This Month' },
  { id: 'last_month', label: 'Last Month' },
  { id: 'custom', label: 'Custom Range' },
];

export function DashboardView({
  onNavigate,
  onOpenLead,
}: {
  onNavigate: (tab: string) => void;
  onOpenLead: (leadId: number) => void;
}) {
  const { apiFetch, user } = useAuth();
  const [range, setRange] = useState('30d');
  const [customFrom, setCustomFrom] = useState('');
  const [customTo, setCustomTo] = useState('');
  const [data, setData] = useState<DashboardData | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  const loadMetrics = async (selectedRange = range) => {
    setLoading(true);
    setError('');
    try {
      const params = new URLSearchParams({ range: selectedRange });
      if (selectedRange === 'custom' && customFrom && customTo) {
        params.set('from', customFrom);
        params.set('to', customTo);
      }
      const res = await apiFetch(`/api/dashboard/metrics?${params.toString()}`);
      const json = await res.json();
      if (!res.ok) throw new Error(json.error || 'Failed to load dashboard');
      setData(json);
    } catch (err: any) {
      setError(err.message || 'Unable to load dashboard metrics.');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    if (range !== 'custom' || (customFrom && customTo)) {
      loadMetrics(range);
    }
  }, [range, customFrom, customTo]);

  const formatINR = (val: number) =>
    new Intl.NumberFormat('en-IN', { style: 'currency', currency: 'INR', maximumFractionDigits: 0 }).format(val || 0);

  if (loading && !data) {
    return (
      <div className="space-y-6 animate-pulse">
        <div className="h-10 bg-slate-200 rounded-lg w-80" />
        <div className="grid grid-cols-2 lg:grid-cols-6 gap-4">
          {Array.from({ length: 6 }).map((_, i) => (
            <div key={i} className="h-24 bg-white border border-slate-200 rounded-xl" />
          ))}
        </div>
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
          <div className="h-72 bg-white border border-slate-200 rounded-xl" />
          <div className="h-72 bg-white border border-slate-200 rounded-xl" />
        </div>
      </div>
    );
  }

  const k = data?.kpis;

  return (
    <div className="space-y-6">
      {/* Header & Date Filter Bar */}
      <div className="flex flex-col lg:flex-row lg:items-center lg:justify-between gap-4">
        <div>
          <h1 className="font-display text-2xl font-bold text-slate-900">Executive Overview</h1>
          <p className="text-sm text-slate-500">
            Welcome back, {user?.fullName} · {user?.roleName}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <div className="flex flex-wrap items-center gap-1 p-1 bg-slate-100 rounded-lg border border-slate-200">
            {DATE_RANGES.map((dr) => (
              <button
                key={dr.id}
                type="button"
                onClick={() => setRange(dr.id)}
                className={`px-2.5 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                  range === dr.id
                    ? 'bg-white text-slate-900 shadow-xs'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                {dr.label}
              </button>
            ))}
          </div>

          {range === 'custom' && (
            <div className="flex items-center gap-2">
              <input
                type="date"
                value={customFrom}
                onChange={(e) => setCustomFrom(e.target.value)}
                className="px-2.5 py-1.5 text-xs bg-white border border-slate-300 rounded-lg"
              />
              <span className="text-xs text-slate-400">to</span>
              <input
                type="date"
                value={customTo}
                onChange={(e) => setCustomTo(e.target.value)}
                className="px-2.5 py-1.5 text-xs bg-white border border-slate-300 rounded-lg"
              />
            </div>
          )}

          <button
            type="button"
            onClick={() => loadMetrics(range)}
            className="p-2 text-slate-600 hover:text-slate-900 bg-white border border-slate-200 rounded-lg cursor-pointer"
            title="Refresh metrics"
          >
            <RefreshCw className={`w-4 h-4 ${loading ? 'animate-spin' : ''}`} />
          </button>

          <button
            type="button"
            onClick={() => onNavigate('leads')}
            className="flex items-center gap-1.5 px-4 py-2 bg-[#FF4638] hover:bg-[#E5382B] text-white text-xs font-medium rounded-lg transition-colors whitespace-nowrap shrink-0 cursor-pointer"
          >
            <Plus className="w-3.5 h-3.5" />
            <span>Manage Leads</span>
          </button>
        </div>
      </div>

      {error && (
        <div className="p-4 rounded-xl bg-red-50 border border-red-200 text-sm text-red-700">{error}</div>
      )}

      {k && (
        <>
          {/* Primary Executive KPI Strip (6 Headline Figures) */}
          <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-4">
            <KpiCard label="Total Leads" value={k.totalLeads.toLocaleString()} sub={`${k.todaysLeads} added today`} />
            <KpiCard label="Total Revenue" value={formatINR(k.totalRevenue)} sub={`${k.wonDeals} won deals`} highlight />
            <KpiCard label="Expected Revenue" value={formatINR(k.expectedRevenue)} sub="Weighted pipeline" />
            <KpiCard label="Conversion Rate" value={`${k.conversionRate}%`} sub={`${k.lostDeals} lost deals`} />
            <KpiCard
              label="Follow-ups Due Today"
              value={k.followupsDueToday.toLocaleString()}
              sub="Scheduled today"
              onClick={() => onNavigate('followups')}
            />
            <KpiCard
              label="Overdue Follow-ups"
              value={k.overdueFollowups.toLocaleString()}
              sub={k.overdueFollowups > 0 ? 'Requires action' : 'On schedule'}
              alert={k.overdueFollowups > 0}
              onClick={() => onNavigate('followups')}
            />
          </div>

          {/* Operational Pipeline Counts (All remaining 11 requested metrics cleanly structured) */}
          <div className="bg-white border border-slate-200 rounded-xl p-5">
            <div className="flex items-center justify-between mb-4">
              <h2 className="font-display text-sm font-semibold text-slate-900">Lead & Stage Distribution</h2>
              <span className="text-xs text-slate-500 tabular-nums">Live PostgreSQL counts</span>
            </div>
            <div className="grid grid-cols-2 sm:grid-cols-4 lg:grid-cols-11 gap-4 divide-y sm:divide-y-0 sm:divide-x divide-slate-100">
              {[
                { label: "Today's", val: k.todaysLeads },
                { label: 'New', val: k.newLeads },
                { label: 'Assigned', val: k.assignedLeads },
                { label: 'Unassigned', val: k.unassignedLeads },
                { label: 'Contacted', val: k.contactedLeads },
                { label: 'Interested', val: k.interestedLeads },
                { label: 'Qualified', val: k.qualifiedLeads },
                { label: 'Proposals', val: k.proposalsSent },
                { label: 'Negotiation', val: k.negotiations },
                { label: 'Won Deals', val: k.wonDeals },
                { label: 'Lost Deals', val: k.lostDeals },
              ].map((item) => (
                <div key={item.label} className="pt-2 sm:pt-0 sm:pl-4 first:pl-0">
                  <p className="text-xs text-slate-500 truncate">{item.label}</p>
                  <p className="font-display text-lg font-bold text-slate-900 tabular-nums mt-0.5">{item.val}</p>
                </div>
              ))}
            </div>
          </div>

          {/* Charts Row 1: Lead Acquisition & Revenue Trend + Pipeline Funnel */}
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
            <div className="bg-white border border-slate-200 rounded-xl p-5">
              <div className="flex items-center justify-between mb-4">
                <div>
                  <h3 className="font-display text-sm font-semibold text-slate-900">Lead Acquisition & Conversions</h3>
                  <p className="text-xs text-slate-500">Daily incoming leads vs. won conversions</p>
                </div>
              </div>
              <div className="h-64">
                {data.charts.leadAcquisitionSeries.length === 0 ? (
                  <EmptyChartState onAction={() => onNavigate('leads')} />
                ) : (
                  <ResponsiveContainer width="100%" height="100%">
                    <AreaChart data={data.charts.leadAcquisitionSeries}>
                      <CartesianGrid strokeDasharray="3 3" stroke="#E2E8F0" />
                      <XAxis dataKey="date" tick={{ fontSize: 11, fill: '#64748B' }} />
                      <YAxis tick={{ fontSize: 11, fill: '#64748B' }} allowDecimals={false} />
                      <Tooltip />
                      <Area type="monotone" dataKey="leads" name="Total Leads" stroke="#0F172A" fill="#0F172A" fillOpacity={0.08} strokeWidth={2} />
                      <Area type="monotone" dataKey="won" name="Won Deals" stroke="#FF4638" fill="#FF4638" fillOpacity={0.14} strokeWidth={2} />
                    </AreaChart>
                  </ResponsiveContainer>
                )}
              </div>
            </div>

            <div className="bg-white border border-slate-200 rounded-xl p-5">
              <div className="flex items-center justify-between mb-4">
                <div>
                  <h3 className="font-display text-sm font-semibold text-slate-900">Sales Pipeline Funnel</h3>
                  <p className="text-xs text-slate-500">Lead volume across qualification stages</p>
                </div>
                <button
                  type="button"
                  onClick={() => onNavigate('pipeline')}
                  className="text-xs font-medium text-[#FF4638] hover:underline flex items-center gap-1 cursor-pointer"
                >
                  Open Board <ArrowUpRight className="w-3.5 h-3.5" />
                </button>
              </div>
              <div className="h-64">
                <ResponsiveContainer width="100%" height="100%">
                  <BarChart data={data.charts.pipelineFunnel} layout="vertical" margin={{ left: 30 }}>
                    <CartesianGrid strokeDasharray="3 3" stroke="#E2E8F0" />
                    <XAxis type="number" tick={{ fontSize: 11, fill: '#64748B' }} allowDecimals={false} />
                    <YAxis dataKey="stage" type="category" width={115} tick={{ fontSize: 11, fill: '#334155' }} />
                    <Tooltip />
                    <Bar dataKey="count" name="Leads" fill="#FF4638" radius={[0, 4, 4, 0]} />
                  </BarChart>
                </ResponsiveContainer>
              </div>
            </div>
          </div>

          {/* Charts Row 2: Source Performance & Employee Performance */}
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
            <div className="bg-white border border-slate-200 rounded-xl p-5">
              <h3 className="font-display text-sm font-semibold text-slate-900 mb-1">Lead Source Performance</h3>
              <p className="text-xs text-slate-500 mb-4">Lead count and estimated pipeline value by channel</p>
              {data.charts.sourcePerformance.length === 0 ? (
                <p className="text-sm text-slate-400 py-8 text-center">No lead sources recorded in this period.</p>
              ) : (
                <div className="overflow-x-auto">
                  <table className="w-full text-left text-xs">
                    <thead>
                      <tr className="border-b border-slate-200 text-slate-500">
                        <th className="pb-2.5 font-medium">Source Channel</th>
                        <th className="pb-2.5 font-medium text-right">Leads</th>
                        <th className="pb-2.5 font-medium text-right">Won</th>
                        <th className="pb-2.5 font-medium text-right">Pipeline Value</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100">
                      {data.charts.sourcePerformance.map((s) => (
                        <tr key={s.source} className="hover:bg-slate-50">
                          <td className="py-2.5 font-medium text-slate-800">{s.source}</td>
                          <td className="py-2.5 text-right tabular-nums">{s.total}</td>
                          <td className="py-2.5 text-right tabular-nums text-emerald-700 font-medium">{s.won}</td>
                          <td className="py-2.5 text-right tabular-nums text-slate-700">{formatINR(s.value)}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </div>

            <div className="bg-white border border-slate-200 rounded-xl p-5">
              <h3 className="font-display text-sm font-semibold text-slate-900 mb-1">Employee Performance</h3>
              <p className="text-xs text-slate-500 mb-4">Assigned volume, contact velocity, and closed revenue</p>
              {data.charts.employeePerformance.length === 0 ? (
                <p className="text-sm text-slate-400 py-8 text-center">No assigned employee activity in this period.</p>
              ) : (
                <div className="overflow-x-auto">
                  <table className="w-full text-left text-xs">
                    <thead>
                      <tr className="border-b border-slate-200 text-slate-500">
                        <th className="pb-2.5 font-medium">Employee</th>
                        <th className="pb-2.5 font-medium text-right">Assigned</th>
                        <th className="pb-2.5 font-medium text-right">Contacted</th>
                        <th className="pb-2.5 font-medium text-right">Won</th>
                        <th className="pb-2.5 font-medium text-right">Revenue</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100">
                      {data.charts.employeePerformance.map((emp) => (
                        <tr key={emp.userId} className="hover:bg-slate-50">
                          <td className="py-2.5 font-medium text-slate-800">{emp.name}</td>
                          <td className="py-2.5 text-right tabular-nums">{emp.assigned}</td>
                          <td className="py-2.5 text-right tabular-nums">{emp.contacted}</td>
                          <td className="py-2.5 text-right tabular-nums text-emerald-700 font-medium">{emp.won}</td>
                          <td className="py-2.5 text-right tabular-nums font-medium text-slate-900">{formatINR(emp.revenue)}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </div>
          </div>

          {/* Row 3: Recent Leads & Recent Activities + Follow-up Activity */}
          <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
            <div className="lg:col-span-2 bg-white border border-slate-200 rounded-xl p-5">
              <div className="flex items-center justify-between mb-4">
                <h3 className="font-display text-sm font-semibold text-slate-900">Recent Leads</h3>
                <button
                  type="button"
                  onClick={() => onNavigate('leads')}
                  className="text-xs font-medium text-[#FF4638] hover:underline cursor-pointer"
                >
                  View All Leads
                </button>
              </div>
              {data.recentLeads.length === 0 ? (
                <div className="py-10 text-center space-y-2">
                  <p className="text-sm text-slate-500">No leads captured yet in this date range.</p>
                  <button
                    type="button"
                    onClick={() => onNavigate('leads')}
                    className="px-3.5 py-2 text-xs font-medium bg-[#FF4638] text-white rounded-lg cursor-pointer"
                  >
                    Create First Lead
                  </button>
                </div>
              ) : (
                <div className="overflow-x-auto">
                  <table className="w-full text-left text-xs">
                    <thead>
                      <tr className="border-b border-slate-200 text-slate-500">
                        <th className="pb-2.5 font-medium">Lead</th>
                        <th className="pb-2.5 font-medium">Source</th>
                        <th className="pb-2.5 font-medium">Status</th>
                        <th className="pb-2.5 font-medium">Owner</th>
                        <th className="pb-2.5 font-medium text-right">Deal Value</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100">
                      {data.recentLeads.map((l) => (
                        <tr
                          key={l.id}
                          onClick={() => onOpenLead(l.id)}
                          className="hover:bg-slate-50 cursor-pointer transition-colors"
                        >
                          <td className="py-2.5">
                            <p className="font-medium text-slate-900">{l.customerName}</p>
                            <p className="text-slate-500 font-mono text-[11px]">
                              {l.leadCode} {l.companyName ? `· ${l.companyName}` : ''}
                            </p>
                          </td>
                          <td className="py-2.5 text-slate-600">{l.sourceName}</td>
                          <td className="py-2.5 font-medium text-slate-800">{l.statusName}</td>
                          <td className="py-2.5 text-slate-600">{l.assignedToName || 'Unassigned'}</td>
                          <td className="py-2.5 text-right tabular-nums font-medium text-slate-900">
                            {formatINR(l.estimatedDealValue)}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </div>

            <div className="bg-white border border-slate-200 rounded-xl p-5 flex flex-col justify-between space-y-5">
              <div>
                <div className="flex items-center justify-between mb-3">
                  <h3 className="font-display text-sm font-semibold text-slate-900">Follow-up Activity</h3>
                  <button
                    type="button"
                    onClick={() => onNavigate('followups')}
                    className="text-xs font-medium text-[#FF4638] hover:underline cursor-pointer"
                  >
                    Open Calendar
                  </button>
                </div>
                <div className="grid grid-cols-3 gap-2 mb-5">
                  {data.charts.followupActivity.map((fa) => (
                    <div key={fa.status} className="p-2.5 rounded-lg bg-slate-50 border border-slate-200">
                      <p className="text-[11px] text-slate-500">{fa.status}</p>
                      <p className={`font-display text-lg font-bold tabular-nums ${fa.status === 'Overdue' && fa.count > 0 ? 'text-red-600' : 'text-slate-900'}`}>
                        {fa.count}
                      </p>
                    </div>
                  ))}
                </div>

                <h4 className="text-xs font-semibold text-slate-700 mb-3">Recent CRM Activity</h4>
                <div className="space-y-3 max-h-64 overflow-y-auto pr-1">
                  {data.recentActivities.length === 0 ? (
                    <p className="text-xs text-slate-400">No recent activities logged.</p>
                  ) : (
                    data.recentActivities.map((act) => (
                      <div key={act.id} className="pb-2.5 border-b border-slate-100 last:border-0">
                        <p className="text-xs font-medium text-slate-800">{act.title}</p>
                        {act.description && <p className="text-[11px] text-slate-500 line-clamp-2 mt-0.5">{act.description}</p>}
                        <p className="text-[11px] text-slate-400 mt-1 flex items-center gap-1">
                          <Clock className="w-3 h-3" />
                          <span>{act.actorName}</span>
                          <span aria-hidden="true">·</span>
                          <span className="tabular-nums">{new Date(act.createdAt).toLocaleDateString()}</span>
                        </p>
                      </div>
                    ))
                  )}
                </div>
              </div>
            </div>
          </div>
        </>
      )}
    </div>
  );
}

function KpiCard({
  label,
  value,
  sub,
  highlight,
  alert,
  onClick,
}: {
  label: string;
  value: string;
  sub: string;
  highlight?: boolean;
  alert?: boolean;
  onClick?: () => void;
}) {
  return (
    <div
      onClick={onClick}
      className={`bg-white border rounded-xl p-4 transition-colors ${
        alert ? 'border-red-300 bg-red-50/40' : 'border-slate-200'
      } ${onClick ? 'cursor-pointer hover:border-slate-300' : ''}`}
    >
      <p className="text-xs text-slate-500 truncate">{label}</p>
      <p
        className={`font-display text-xl font-bold tabular-nums mt-1 ${
          highlight ? 'text-[#FF4638]' : alert ? 'text-red-600' : 'text-slate-900'
        }`}
      >
        {value}
      </p>
      <p className="text-[11px] text-slate-400 mt-1 truncate">{sub}</p>
    </div>
  );
}

function EmptyChartState({ onAction }: { onAction: () => void }) {
  return (
    <div className="h-full flex flex-col items-center justify-center text-center space-y-2">
      <Calendar className="w-6 h-6 text-slate-300" />
      <p className="text-xs text-slate-500">No lead activity recorded in this window.</p>
      <button
        type="button"
        onClick={onAction}
        className="text-xs font-medium text-[#FF4638] hover:underline cursor-pointer"
      >
        Add or Import Leads
      </button>
    </div>
  );
}
