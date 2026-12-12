import React, { useEffect, useState } from 'react';
import { Bar, BarChart, CartesianGrid, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import { Download, Presentation, Printer, Sparkles } from 'lucide-react';
import { useAuth } from '../context/AuthContext.tsx';

export function ReportsView() {
  const { apiFetch, hasPermission } = useAuth();
  const [from, setFrom] = useState(() => new Date(Date.now() - 30 * 86400000).toISOString().slice(0, 10));
  const [to, setTo] = useState(() => new Date().toISOString().slice(0, 10));
  const [data, setData] = useState<any>(null);
  const [activeReport, setActiveReport] = useState<string>('employee');
  const [loading, setLoading] = useState(true);
  const [lostAi, setLostAi] = useState<any>(null);
  const [lostAiLoading, setLostAiLoading] = useState(false);

  const loadReports = async () => {
    setLoading(true);
    const res = await apiFetch(`/api/reports/summary?from=${from}&to=${to}`);
    if (res.ok) setData(await res.json());
    setLoading(false);
  };

  useEffect(() => {
    loadReports();
  }, [from, to]);

  const handleExportReport = async (format: 'xlsx' | 'csv') => {
    const res = await apiFetch(`/api/reports/export?type=${activeReport}&format=${format}`);
    if (!res.ok) return;
    const blob = await res.blob();
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `digitace_${activeReport}_report.${format}`;
    a.click();
    URL.revokeObjectURL(url);
  };

  const handleDownloadDemoPptx = async () => {
    const res = await apiFetch('/api/reports/demo-deck.pptx');
    if (!res.ok) return;
    const blob = await res.blob();
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = 'Digitace_CRM_Demo_Presentation.pptx';
    a.click();
    URL.revokeObjectURL(url);
  };

  const runLostLeadAi = async () => {
    setLostAiLoading(true);
    const res = await apiFetch('/api/ai/lost-analysis', { method: 'POST' });
    if (res.ok) {
      const j = await res.json();
      setLostAi(j.analysis);
    }
    setLostAiLoading(false);
  };

  const formatINR = (v: number) =>
    new Intl.NumberFormat('en-IN', { style: 'currency', currency: 'INR', maximumFractionDigits: 0 }).format(v || 0);

  const reportTabs = [
    { id: 'employee', label: 'Employee Leaderboard' },
    { id: 'source', label: 'Source Performance' },
    { id: 'campaign', label: 'Campaign ROI' },
    { id: 'daily', label: 'Daily Trend' },
    { id: 'monthly', label: 'Monthly Revenue' },
    { id: 'team', label: 'Team Comparison' },
    { id: 'service', label: 'Service Breakdown' },
    { id: 'city', label: 'City / Geo' },
    { id: 'lost', label: 'Lost Leads' },
    { id: 'integrations', label: 'Integrations' },
    { id: 'jobs', label: 'Import / Export Logs' },
  ];

  return (
    <div className="space-y-6">
      <div className="flex flex-col lg:flex-row lg:items-center lg:justify-between gap-4 no-print">
        <div>
          <h1 className="font-display text-2xl font-bold text-slate-900">Reports & Employee Performance</h1>
          <p className="text-sm text-slate-500">Live analytical datasets with Excel, CSV, and PDF print exports</p>
        </div>

        <div className="flex flex-wrap items-center gap-2 text-xs">
          <input type="date" value={from} onChange={(e) => setFrom(e.target.value)} className="px-3 py-1.5 border border-slate-300 rounded-lg bg-white" />
          <span className="text-slate-400">to</span>
          <input type="date" value={to} onChange={(e) => setTo(e.target.value)} className="px-3 py-1.5 border border-slate-300 rounded-lg bg-white" />

          {hasPermission('reports:export') && (
            <>
              <button
                type="button"
                onClick={() => handleExportReport('xlsx')}
                className="flex items-center gap-1.5 px-3 py-2 border border-slate-300 bg-white rounded-lg font-medium hover:bg-slate-50 cursor-pointer"
              >
                <Download className="w-3.5 h-3.5" /> Excel
              </button>
              <button
                type="button"
                onClick={() => handleExportReport('csv')}
                className="flex items-center gap-1.5 px-3 py-2 border border-slate-300 bg-white rounded-lg font-medium hover:bg-slate-50 cursor-pointer"
              >
                <Download className="w-3.5 h-3.5" /> CSV
              </button>
              <button
                type="button"
                onClick={() => window.print()}
                className="flex items-center gap-1.5 px-3 py-2 bg-slate-900 text-white rounded-lg font-medium cursor-pointer"
              >
                <Printer className="w-3.5 h-3.5" /> Print / PDF
              </button>
            </>
          )}
          <button
            type="button"
            onClick={handleDownloadDemoPptx}
            className="flex items-center gap-1.5 px-3 py-2 border border-slate-300 bg-white text-slate-800 rounded-lg font-medium hover:bg-slate-50 cursor-pointer whitespace-nowrap shrink-0"
          >
            <Presentation className="w-3.5 h-3.5 text-[#FF4638]" /> Demo PPT
          </button>
        </div>
      </div>

      {/* Report Tabs */}
      <div className="flex flex-wrap gap-1 p-1 bg-slate-100 border border-slate-200 rounded-xl no-print">
        {reportTabs.map((t) => (
          <button
            key={t.id}
            type="button"
            onClick={() => setActiveReport(t.id)}
            className={`px-3 py-1.5 text-xs font-medium rounded-lg transition-colors whitespace-nowrap cursor-pointer ${
              activeReport === t.id ? 'bg-white text-slate-900 shadow-xs' : 'text-slate-600 hover:text-slate-900'
            }`}
          >
            {t.label}
          </button>
        ))}
      </div>

      {loading || !data ? (
        <div className="p-12 text-center text-sm text-slate-400">Generating dynamic report...</div>
      ) : (
        <div className="bg-white border border-slate-200 rounded-xl p-5 space-y-5">
          {activeReport === 'employee' && (
            <div className="space-y-4">
              <div className="flex items-center justify-between">
                <h2 className="font-display text-base font-bold text-slate-900">Employee Performance Leaderboard & Targets</h2>
              </div>
              <div className="overflow-x-auto">
                <table className="w-full text-left text-xs">
                  <thead>
                    <tr className="border-b border-slate-200 text-slate-500">
                      <th className="pb-2.5 font-medium">Employee</th>
                      <th className="pb-2.5 font-medium text-right">Assigned</th>
                      <th className="pb-2.5 font-medium text-right">Contacted</th>
                      <th className="pb-2.5 font-medium text-right">Calls</th>
                      <th className="pb-2.5 font-medium text-right">Follow-ups Done</th>
                      <th className="pb-2.5 font-medium text-right">Overdue</th>
                      <th className="pb-2.5 font-medium text-right">Won / Lost</th>
                      <th className="pb-2.5 font-medium text-right">Conv %</th>
                      <th className="pb-2.5 font-medium text-right">Avg Resp</th>
                      <th className="pb-2.5 font-medium text-right">Revenue / Target</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {(data.employeePerformance || []).map((e: any) => (
                      <tr key={e.userId} className="hover:bg-slate-50">
                        <td className="py-2.5">
                          <p className="font-semibold text-slate-900">{e.name}</p>
                          <p className="text-[11px] text-slate-400 font-mono">{e.employeeCode || e.email}</p>
                        </td>
                        <td className="py-2.5 text-right tabular-nums">{e.totalAssigned}</td>
                        <td className="py-2.5 text-right tabular-nums">{e.contacted}</td>
                        <td className="py-2.5 text-right tabular-nums">{e.callsCompleted}</td>
                        <td className="py-2.5 text-right tabular-nums">{e.followupsCompleted}</td>
                        <td className={`py-2.5 text-right tabular-nums ${e.overdueFollowups > 0 ? 'text-red-600 font-semibold' : ''}`}>
                          {e.overdueFollowups}
                        </td>
                        <td className="py-2.5 text-right tabular-nums">
                          <span className="text-emerald-700 font-medium">{e.wonDeals}</span> / <span className="text-red-600">{e.lostDeals}</span>
                        </td>
                        <td className="py-2.5 text-right tabular-nums font-medium">{e.conversionRate}%</td>
                        <td className="py-2.5 text-right tabular-nums text-slate-500">
                          {e.avgResponseHours !== null ? `${e.avgResponseHours}h` : '—'}
                        </td>
                        <td className="py-2.5 text-right tabular-nums">
                          <p className="font-semibold text-slate-900">{formatINR(e.revenueGenerated)}</p>
                          <p className="text-[11px] text-slate-400">
                            Target: {formatINR(e.monthlyTarget)} ({e.targetAttainment}%)
                          </p>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          )}

          {activeReport === 'source' && (
            <div className="space-y-4">
              <h2 className="font-display text-base font-bold text-slate-900">Source-Wise Lead & Revenue Report</h2>
              <div className="h-64">
                <ResponsiveContainer width="100%" height="100%">
                  <BarChart data={data.sourceReport || []}>
                    <CartesianGrid strokeDasharray="3 3" stroke="#E2E8F0" />
                    <XAxis dataKey="source" tick={{ fontSize: 11 }} />
                    <YAxis allowDecimals={false} tick={{ fontSize: 11 }} />
                    <Tooltip />
                    <Bar dataKey="total" name="Total Leads" fill="#0F172A" radius={[4, 4, 0, 0]} />
                    <Bar dataKey="won" name="Won Leads" fill="#FF4638" radius={[4, 4, 0, 0]} />
                  </BarChart>
                </ResponsiveContainer>
              </div>
              <SimpleTable
                headers={['Source', 'Total Leads', 'Contacted', 'Qualified', 'Won', 'Revenue']}
                rows={(data.sourceReport || []).map((r: any) => [r.source, r.total, r.contacted, r.qualified, r.won, formatINR(r.revenue)])}
              />
            </div>
          )}

          {activeReport === 'campaign' && (
            <SimpleTable
              title="Campaign-Wise Performance"
              headers={['Campaign', 'Source', 'Leads', 'Won', 'Pipeline Value']}
              rows={(data.campaignReport || []).map((c: any) => [c.campaign, c.source, c.total, c.won, formatINR(c.pipelineValue)])}
            />
          )}

          {activeReport === 'daily' && (
            <SimpleTable
              title="Daily Lead Report"
              headers={['Date', 'Total Leads', 'Qualified', 'Won', 'Lost']}
              rows={(data.dailyReport || []).map((d: any) => [d.date, d.total, d.qualified, d.won, d.lost])}
            />
          )}

          {activeReport === 'monthly' && (
            <SimpleTable
              title="Monthly Lead & Revenue Report"
              headers={['Month', 'Total Leads', 'Won Deals', 'Revenue']}
              rows={(data.monthlyReport || []).map((m: any) => [m.month, m.total, m.won, formatINR(m.revenue)])}
            />
          )}

          {activeReport === 'team' && (
            <SimpleTable
              title="Team Performance Comparison"
              headers={['Team', 'Total Leads', 'Won Deals', 'Revenue']}
              rows={(data.teamPerformance || []).map((t: any) => [t.team, t.total, t.won, formatINR(t.revenue)])}
            />
          )}

          {activeReport === 'service' && (
            <SimpleTable
              title="Service-Wise Lead Report"
              headers={['Service Interested In', 'Leads', 'Won', 'Pipeline Value']}
              rows={(data.serviceReport || []).map((s: any) => [s.service, s.total, s.won, formatINR(s.value)])}
            />
          )}

          {activeReport === 'city' && (
            <SimpleTable
              title="City-Wise Lead Report"
              headers={['City', 'Leads', 'Won', 'Pipeline Value']}
              rows={(data.cityReport || []).map((c: any) => [c.city, c.total, c.won, formatINR(c.value)])}
            />
          )}

          {activeReport === 'lost' && (
            <div className="space-y-4">
              <div className="flex items-center justify-between">
                <h2 className="font-display text-base font-bold text-slate-900">Lost Lead Report & Gemini AI Root-Cause Analysis</h2>
                {hasPermission('ai:use') && (
                  <button
                    type="button"
                    disabled={lostAiLoading}
                    onClick={runLostLeadAi}
                    className="flex items-center gap-1.5 px-3.5 py-2 bg-[#FF4638] text-white text-xs font-medium rounded-lg cursor-pointer"
                  >
                    <Sparkles className="w-3.5 h-3.5" />
                    {lostAiLoading ? 'Analyzing...' : 'Run AI Lost Lead Analysis'}
                  </button>
                )}
              </div>

              {lostAi && (
                <div className="p-4 bg-slate-50 border border-slate-200 rounded-xl text-xs space-y-3">
                  <p className="font-semibold text-slate-900">Gemini Executive Summary</p>
                  <p className="text-slate-700 leading-relaxed">{lostAi.executiveSummary}</p>
                  {Array.isArray(lostAi.recommendations) && lostAi.recommendations.length > 0 && (
                    <div>
                      <p className="font-semibold text-slate-900 mb-1">Recommended Process Improvements</p>
                      <ul className="list-disc pl-5 space-y-1 text-slate-700">
                        {lostAi.recommendations.map((rec: string, idx: number) => (
                          <li key={idx}>{rec}</li>
                        ))}
                      </ul>
                    </div>
                  )}
                </div>
              )}

              <SimpleTable
                headers={['Lead ID', 'Customer', 'Source', 'Service', 'Deal Value', 'Lost Reason', 'Owner']}
                rows={(data.lostLeadsReport || []).map((l: any) => [
                  l.leadCode,
                  l.customerName,
                  l.sourceName,
                  l.serviceInterestedIn || '—',
                  formatINR(l.estimatedDealValue),
                  l.lostReason,
                  l.ownerName || 'Unassigned',
                ])}
              />
            </div>
          )}

          {activeReport === 'integrations' && (
            <SimpleTable
              title="Integration Performance Report"
              headers={['Platform', 'Sync / Webhook Runs', 'Leads Created', 'Duplicates Skipped', 'Failures']}
              rows={(data.integrationPerformance || []).map((i: any) => [i.platform, i.syncs, i.created, i.duplicates, i.failures])}
            />
          )}

          {activeReport === 'jobs' && (
            <div className="space-y-6">
              <SimpleTable
                title="Import History"
                headers={['File Name', 'Total Rows', 'Imported', 'Duplicates', 'Invalid', 'Date']}
                rows={(data.importHistory || []).map((j: any) => [
                  j.fileName,
                  j.totalRows,
                  j.importedCount,
                  j.duplicateCount,
                  j.invalidCount,
                  new Date(j.createdAt).toLocaleString(),
                ])}
              />
              <SimpleTable
                title="Export History"
                headers={['Format', 'Records Exported', 'Date']}
                rows={(data.exportHistory || []).map((j: any) => [
                  j.format.toUpperCase(),
                  j.recordCount,
                  new Date(j.createdAt).toLocaleString(),
                ])}
              />
            </div>
          )}
        </div>
      )}
    </div>
  );
}

function SimpleTable({ title, headers, rows }: { title?: string; headers: string[]; rows: any[][] }) {
  return (
    <div className="space-y-3">
      {title && <h2 className="font-display text-base font-bold text-slate-900">{title}</h2>}
      {rows.length === 0 ? (
        <p className="text-xs text-slate-400 py-6 text-center">No records available for this report in the selected window.</p>
      ) : (
        <div className="overflow-x-auto">
          <table className="w-full text-left text-xs">
            <thead>
              <tr className="border-b border-slate-200 text-slate-500">
                {headers.map((h) => (
                  <th key={h} className="pb-2.5 font-medium">
                    {h}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {rows.map((row, idx) => (
                <tr key={idx} className="hover:bg-slate-50">
                  {row.map((cell, cIdx) => (
                    <td key={cIdx} className="py-2.5 text-slate-800 tabular-nums">
                      {cell}
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}
