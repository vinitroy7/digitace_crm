import { Router } from 'express';
import { and, desc, eq, gte, inArray, lte } from 'drizzle-orm';
import * as XLSX from 'xlsx';
import { db } from '../db/index.ts';
import {
  callLogs,
  deals,
  exportJobs,
  importJobs,
  integrationLogs,
  leadFollowups,
  leads,
  teams,
  users,
} from '../db/schema.ts';
import {
  AuthRequest,
  getAccessibleSubordinateIds,
  requireAuth,
  requirePermission,
} from '../middleware/auth.ts';
import { generateDemoPresentationPptx } from '../services/demoDeckService.ts';

const router = Router();

// GET /api/reports/summary — Comprehensive dynamic analytics & 14 report datasets
router.get('/summary', requireAuth, requirePermission('reports:view'), async (req: AuthRequest, res) => {
  try {
    const user = req.currentUser!;
    const tenantId = user.tenantId;
    const { from, to } = req.query as { from?: string; to?: string };
    const start = from ? new Date(from) : new Date(Date.now() - 30 * 86400000);
    const end = to ? new Date(to) : new Date();
    start.setHours(0, 0, 0, 0);
    end.setHours(23, 59, 59, 999);

    const allowedIds = await getAccessibleSubordinateIds(user);
    const leadCond = allowedIds.length > 0 ? inArray(leads.assignedToId, allowedIds) : undefined;

    const [scopedLeads, scopedDeals, allFollowups, allUsers, allTeams, intLogs, impJobs, expJobs] =
      await Promise.all([
        db
          .select()
          .from(leads)
          .where(and(eq(leads.tenantId, tenantId), leadCond, gte(leads.createdAt, start), lte(leads.createdAt, end)))
          .orderBy(desc(leads.createdAt)),
        db
          .select()
          .from(deals)
          .where(
            allowedIds.length > 0
              ? and(eq(deals.tenantId, tenantId), inArray(deals.ownerId, allowedIds))
              : eq(deals.tenantId, tenantId)
          ),
        db
          .select()
          .from(leadFollowups)
          .where(
            allowedIds.length > 0
              ? and(eq(leadFollowups.tenantId, tenantId), inArray(leadFollowups.assignedToId, allowedIds))
              : eq(leadFollowups.tenantId, tenantId)
          ),
        db.select().from(users).where(eq(users.tenantId, tenantId)),
        db.select().from(teams).where(eq(teams.tenantId, tenantId)),
        db.select().from(integrationLogs).where(eq(integrationLogs.tenantId, tenantId)).orderBy(desc(integrationLogs.createdAt)).limit(50),
        db.select().from(importJobs).where(eq(importJobs.tenantId, tenantId)).orderBy(desc(importJobs.createdAt)).limit(25),
        db.select().from(exportJobs).where(eq(exportJobs.tenantId, tenantId)).orderBy(desc(exportJobs.createdAt)).limit(25),
      ]);

    const tenantUserIds = allUsers.map((u) => u.id);
    const scopedCallUserIds = allowedIds.length > 0 ? allowedIds : tenantUserIds;
    const allCalls =
      scopedCallUserIds.length > 0
        ? await db.select().from(callLogs).where(inArray(callLogs.userId, scopedCallUserIds))
        : [];

    const userMap = new Map(allUsers.map((u) => [u.id, u]));
    const teamMap = new Map(allTeams.map((t) => [t.id, t.name]));

    // 1. Daily Lead Report
    const dailyMap = new Map<string, { date: string; total: number; qualified: number; won: number; lost: number }>();
    // 2. Monthly Lead Report
    const monthlyMap = new Map<string, { month: string; total: number; won: number; revenue: number }>();
    // 3. Source-wise Report
    const sourceMap = new Map<string, { source: string; total: number; contacted: number; qualified: number; won: number; revenue: number }>();
    // 4. Campaign-wise Report
    const campaignMap = new Map<string, { campaign: string; source: string; total: number; won: number; pipelineValue: number }>();
    // 5. Service-wise Report
    const serviceMap = new Map<string, { service: string; total: number; won: number; value: number }>();
    // 6. City-wise Report
    const cityMap = new Map<string, { city: string; total: number; won: number; value: number }>();
    // 7. Team Performance
    const teamPerfMap = new Map<string, { team: string; total: number; won: number; revenue: number }>();

    for (const l of scopedLeads) {
      const day = l.createdAt.toISOString().slice(0, 10);
      const month = l.createdAt.toISOString().slice(0, 7);
      const val = Number(l.estimatedDealValue || 0);
      const isWon = l.statusName === 'Converted / Won';
      const isLost = ['Lost', 'Not Interested'].includes(l.statusName);
      const isQualified = l.statusName === 'Qualified';
      const isContacted = !['New', 'Assigned', 'Not Contacted', 'Invalid Lead', 'Duplicate Lead'].includes(l.statusName);

      const dEntry = dailyMap.get(day) || { date: day, total: 0, qualified: 0, won: 0, lost: 0 };
      dEntry.total += 1;
      if (isQualified) dEntry.qualified += 1;
      if (isWon) dEntry.won += 1;
      if (isLost) dEntry.lost += 1;
      dailyMap.set(day, dEntry);

      const mEntry = monthlyMap.get(month) || { month, total: 0, won: 0, revenue: 0 };
      mEntry.total += 1;
      if (isWon) {
        mEntry.won += 1;
        mEntry.revenue += val;
      }
      monthlyMap.set(month, mEntry);

      const src = l.sourceName || 'Manual Entry';
      const sEntry = sourceMap.get(src) || { source: src, total: 0, contacted: 0, qualified: 0, won: 0, revenue: 0 };
      sEntry.total += 1;
      if (isContacted) sEntry.contacted += 1;
      if (isQualified) sEntry.qualified += 1;
      if (isWon) {
        sEntry.won += 1;
        sEntry.revenue += val;
      }
      sourceMap.set(src, sEntry);

      if (l.campaignName) {
        const cEntry = campaignMap.get(l.campaignName) || {
          campaign: l.campaignName,
          source: src,
          total: 0,
          won: 0,
          pipelineValue: 0,
        };
        cEntry.total += 1;
        cEntry.pipelineValue += val;
        if (isWon) cEntry.won += 1;
        campaignMap.set(l.campaignName, cEntry);
      }

      const svc = l.serviceInterestedIn || 'Unspecified';
      const svEntry = serviceMap.get(svc) || { service: svc, total: 0, won: 0, value: 0 };
      svEntry.total += 1;
      svEntry.value += val;
      if (isWon) svEntry.won += 1;
      serviceMap.set(svc, svEntry);

      const cty = l.city || 'Unspecified';
      const ctEntry = cityMap.get(cty) || { city: cty, total: 0, won: 0, value: 0 };
      ctEntry.total += 1;
      ctEntry.value += val;
      if (isWon) ctEntry.won += 1;
      cityMap.set(cty, ctEntry);

      const tmName = l.teamId ? teamMap.get(l.teamId) || 'Unassigned Team' : 'Unassigned Team';
      const tmEntry = teamPerfMap.get(tmName) || { team: tmName, total: 0, won: 0, revenue: 0 };
      tmEntry.total += 1;
      if (isWon) {
        tmEntry.won += 1;
        tmEntry.revenue += val;
      }
      teamPerfMap.set(tmName, tmEntry);
    }

    // 8. Employee Performance Leaderboard & Metrics
    const empPerfList = allUsers
      .filter((u) => allowedIds.length === 0 || allowedIds.includes(u.id))
      .map((emp) => {
        const empLeads = scopedLeads.filter((l) => l.assignedToId === emp.id);
        const empFollowups = allFollowups.filter((f) => f.assignedToId === emp.id);
        const empCalls = allCalls.filter((c) => c.userId === emp.id);
        const empDeals = scopedDeals.filter((d) => d.ownerId === emp.id);

        const wonDealsCount = empDeals.filter((d) => d.stageName === 'Won').length ||
          empLeads.filter((l) => l.statusName === 'Converted / Won').length;
        const lostDealsCount = empDeals.filter((d) => d.stageName === 'Lost').length ||
          empLeads.filter((l) => ['Lost', 'Not Interested'].includes(l.statusName)).length;
        const revenue =
          empDeals.filter((d) => d.stageName === 'Won').reduce((s, d) => s + Number(d.amount || 0), 0) ||
          empLeads.filter((l) => l.statusName === 'Converted / Won').reduce((s, l) => s + Number(l.estimatedDealValue || 0), 0);

        const contacted = empLeads.filter((l) => l.lastContactDate !== null || !['New', 'Assigned', 'Not Contacted'].includes(l.statusName)).length;
        const responseDurations = empLeads
          .filter((l) => l.lastContactDate)
          .map((l) => Math.max(0, (l.lastContactDate!.getTime() - l.createdAt.getTime()) / 3600000));
        const avgResponseHours =
          responseDurations.length > 0
            ? Number((responseDurations.reduce((a, b) => a + b, 0) / responseDurations.length).toFixed(1))
            : null;

        const target = Number(emp.monthlyTarget || 0);
        return {
          userId: emp.id,
          employeeCode: emp.employeeCode,
          name: emp.fullName,
          email: emp.email,
          isActive: emp.isActive,
          totalAssigned: empLeads.length,
          contacted,
          callsCompleted: empCalls.length,
          followupsCompleted: empFollowups.filter((f) => f.status === 'Completed').length,
          overdueFollowups: empFollowups.filter((f) => f.status === 'Overdue').length,
          qualifiedLeads: empLeads.filter((l) => l.statusName === 'Qualified').length,
          proposalsSent: empLeads.filter((l) => l.statusName === 'Proposal Sent').length,
          wonDeals: wonDealsCount,
          lostDeals: lostDealsCount,
          conversionRate: empLeads.length > 0 ? Number(((wonDealsCount / empLeads.length) * 100).toFixed(1)) : 0,
          revenueGenerated: revenue,
          monthlyTarget: target,
          targetAttainment: target > 0 ? Number(((revenue / target) * 100).toFixed(1)) : 0,
          avgResponseHours,
        };
      })
      .sort((a, b) => b.revenueGenerated - a.revenueGenerated || b.wonDeals - a.wonDeals);

    // 9. Lost Leads Report
    const lostLeadsReport = scopedLeads
      .filter((l) => ['Lost', 'Not Interested', 'Invalid Lead'].includes(l.statusName))
      .map((l) => {
        const deal = scopedDeals.find((d) => d.leadId === l.id && d.stageName === 'Lost');
        return {
          id: l.id,
          leadCode: l.leadCode,
          customerName: l.customerName,
          companyName: l.companyName,
          sourceName: l.sourceName,
          serviceInterestedIn: l.serviceInterestedIn,
          statusName: l.statusName,
          estimatedDealValue: Number(l.estimatedDealValue || 0),
          lostReason: deal?.lostReason || l.notes || 'Not recorded',
          ownerName: l.assignedToId ? userMap.get(l.assignedToId)?.fullName || null : null,
          createdAt: l.createdAt,
        };
      });

    // 10. Integration Performance Report
    const integrationPerfMap = new Map<string, { platform: string; syncs: number; created: number; duplicates: number; failures: number }>();
    for (const log of intLogs) {
      const item = integrationPerfMap.get(log.platform) || {
        platform: log.platform,
        syncs: 0,
        created: 0,
        duplicates: 0,
        failures: 0,
      };
      item.syncs += 1;
      item.created += log.recordsCreated;
      item.duplicates += log.recordsDuplicate;
      if (log.status === 'failed') item.failures += 1;
      integrationPerfMap.set(log.platform, item);
    }

    return res.json({
      dateWindow: { start: start.toISOString(), end: end.toISOString() },
      dailyReport: Array.from(dailyMap.values()).sort((a, b) => a.date.localeCompare(b.date)),
      monthlyReport: Array.from(monthlyMap.values()).sort((a, b) => a.month.localeCompare(b.month)),
      sourceReport: Array.from(sourceMap.values()).sort((a, b) => b.total - a.total),
      campaignReport: Array.from(campaignMap.values()).sort((a, b) => b.total - a.total),
      employeePerformance: empPerfList,
      teamPerformance: Array.from(teamPerfMap.values()),
      serviceReport: Array.from(serviceMap.values()).sort((a, b) => b.total - a.total),
      cityReport: Array.from(cityMap.values()).sort((a, b) => b.total - a.total),
      lostLeadsReport,
      integrationPerformance: Array.from(integrationPerfMap.values()),
      importHistory: impJobs,
      exportHistory: expJobs,
    });
  } catch (err) {
    console.error('Reports summary error:', err);
    return res.status(500).json({ error: 'Failed to generate reports.' });
  }
});

// GET /api/reports/export — Export any report dataset to Excel (.xlsx) or CSV
router.get('/export', requireAuth, requirePermission('reports:export'), async (req: AuthRequest, res) => {
  try {
    const { type = 'employee', format = 'xlsx' } = req.query as { type?: string; format?: string };
    const tenantId = req.currentUser!.tenantId;
    const allowedIds = await getAccessibleSubordinateIds(req.currentUser!);
    const scopedLeads = await db
      .select()
      .from(leads)
      .where(
        allowedIds.length > 0
          ? and(eq(leads.tenantId, tenantId), inArray(leads.assignedToId, allowedIds))
          : eq(leads.tenantId, tenantId)
      )
      .orderBy(desc(leads.createdAt));

    let rows: Array<Record<string, unknown>> = [];
    if (type === 'source') {
      const map = new Map<string, { Source: string; Leads: number; Won: number; Value: number }>();
      for (const l of scopedLeads) {
        const cur = map.get(l.sourceName) || { Source: l.sourceName, Leads: 0, Won: 0, Value: 0 };
        cur.Leads += 1;
        cur.Value += Number(l.estimatedDealValue || 0);
        if (l.statusName === 'Converted / Won') cur.Won += 1;
        map.set(l.sourceName, cur);
      }
      rows = Array.from(map.values());
    } else {
      const allUsers = await db.select().from(users).where(eq(users.tenantId, tenantId));
      const userMap = new Map(allUsers.map((u) => [u.id, u.fullName]));
      rows = scopedLeads.map((l) => ({
        LeadID: l.leadCode,
        Customer: l.customerName,
        Company: l.companyName || '',
        Source: l.sourceName,
        Service: l.serviceInterestedIn || '',
        City: l.city || '',
        Status: l.statusName,
        Value: Number(l.estimatedDealValue || 0),
        Owner: l.assignedToId ? userMap.get(l.assignedToId) || '' : 'Unassigned',
        CreatedAt: l.createdAt.toISOString().slice(0, 10),
      }));
    }

    const wb = XLSX.utils.book_new();
    const ws = XLSX.utils.json_to_sheet(rows.length > 0 ? rows : [{ Message: 'No records available' }]);
    XLSX.utils.book_append_sheet(wb, ws, 'Report');

    if (format === 'csv') {
      res.setHeader('Content-Disposition', `attachment; filename="digitace_${type}_report.csv"`);
      res.setHeader('Content-Type', 'text/csv');
      return res.send(XLSX.utils.sheet_to_csv(ws));
    }

    const buf = XLSX.write(wb, { type: 'buffer', bookType: 'xlsx' });
    res.setHeader('Content-Disposition', `attachment; filename="digitace_${type}_report.xlsx"`);
    res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
    return res.send(buf);
  } catch (err) {
    console.error('Report export error:', err);
    return res.status(500).json({ error: 'Failed to export report.' });
  }
});

// GET /api/reports/demo-deck.pptx — Download Digitace CRM Product Demo & Sales Presentation
router.get('/demo-deck.pptx', requireAuth, async (_req: AuthRequest, res) => {
  try {
    const pptxBuffer = await generateDemoPresentationPptx();
    res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.presentationml.presentation');
    res.setHeader('Content-Disposition', 'attachment; filename="Digitace_CRM_Demo_Presentation.pptx"');
    return res.send(pptxBuffer);
  } catch (err) {
    console.error('Authenticated demo deck PPTX error:', err);
    return res.status(500).json({ error: 'Failed to generate demo presentation.' });
  }
});

export default router;
