import { Router } from 'express';
import { and, desc, eq, gte, inArray, lte, or } from 'drizzle-orm';
import { db } from '../db/index.ts';
import {
  deals,
  leadActivities,
  leadFollowups,
  leads,
  users,
} from '../db/schema.ts';
import { AuthRequest, getAccessibleSubordinateIds, requireAuth } from '../middleware/auth.ts';
import { runFollowupEscalationSweep } from '../services/followupService.ts';

const router = Router();

function resolveDateRange(range?: string, from?: string, to?: string): { start: Date; end: Date } {
  const now = new Date();
  const end = new Date(now);
  end.setHours(23, 59, 59, 999);
  const start = new Date(now);
  start.setHours(0, 0, 0, 0);

  switch (range) {
    case 'today':
      return { start, end };
    case 'yesterday': {
      const yStart = new Date(start);
      yStart.setDate(yStart.getDate() - 1);
      const yEnd = new Date(yStart);
      yEnd.setHours(23, 59, 59, 999);
      return { start: yStart, end: yEnd };
    }
    case '7d': {
      const s = new Date(start);
      s.setDate(s.getDate() - 6);
      return { start: s, end };
    }
    case 'this_month': {
      const s = new Date(now.getFullYear(), now.getMonth(), 1, 0, 0, 0, 0);
      return { start: s, end };
    }
    case 'last_month': {
      const s = new Date(now.getFullYear(), now.getMonth() - 1, 1, 0, 0, 0, 0);
      const e = new Date(now.getFullYear(), now.getMonth(), 0, 23, 59, 59, 999);
      return { start: s, end: e };
    }
    case 'custom': {
      const s = from ? new Date(from) : new Date(start.getTime() - 29 * 86400000);
      const e = to ? new Date(to) : end;
      s.setHours(0, 0, 0, 0);
      e.setHours(23, 59, 59, 999);
      return { start: s, end: e };
    }
    case '30d':
    default: {
      const s = new Date(start);
      s.setDate(s.getDate() - 29);
      return { start: s, end };
    }
  }
}

router.get('/metrics', requireAuth, async (req: AuthRequest, res) => {
  try {
    // Run lightweight overdue/escalation check on dashboard fetch
    await runFollowupEscalationSweep();

    const user = req.currentUser!;
    const tenantId = user.tenantId;
    const { range = '30d', from, to } = req.query as { range?: string; from?: string; to?: string };
    const { start, end } = resolveDateRange(range, from, to);

    const allowedIds = await getAccessibleSubordinateIds(user);
    const isScoped = allowedIds.length > 0;

    // Fetch scoped leads within date window + all-time today snapshot
    const leadScopeCond = isScoped
      ? or(
          inArray(leads.assignedToId, allowedIds),
          user.roleSlug === 'lead_generator' ? eq(leads.createdById, user.id) : eq(leads.salesManagerId, user.id)
        )
      : undefined;

    const scopedLeads = await db
      .select()
      .from(leads)
      .where(
        and(
          eq(leads.tenantId, tenantId),
          leadScopeCond,
          gte(leads.createdAt, start),
          lte(leads.createdAt, end)
        )
      )
      .orderBy(desc(leads.createdAt));

    const todayStart = new Date();
    todayStart.setHours(0, 0, 0, 0);
    const todayEnd = new Date();
    todayEnd.setHours(23, 59, 59, 999);

    const todaysLeadsRows = await db
      .select()
      .from(leads)
      .where(and(eq(leads.tenantId, tenantId), leadScopeCond, gte(leads.createdAt, todayStart), lte(leads.createdAt, todayEnd)));

    // Scoped follow-ups
    const followupCond = isScoped
      ? and(eq(leadFollowups.tenantId, tenantId), inArray(leadFollowups.assignedToId, allowedIds))
      : eq(leadFollowups.tenantId, tenantId);
    const allFollowups = await db
      .select()
      .from(leadFollowups)
      .where(followupCond)
      .orderBy(desc(leadFollowups.scheduledAt));

    const followupsDueToday = allFollowups.filter(
      (f) => f.status === 'Pending' && f.scheduledAt >= todayStart && f.scheduledAt <= todayEnd
    ).length;

    const overdueFollowups = allFollowups.filter((f) => f.status === 'Overdue').length;

    // Scoped deals within date range
    const dealCond = isScoped ? inArray(deals.ownerId, allowedIds) : undefined;
    const scopedDeals = await db
      .select()
      .from(deals)
      .where(and(eq(deals.tenantId, tenantId), dealCond, gte(deals.createdAt, start), lte(deals.createdAt, end)));

    // Compute all 17 KPIs dynamically
    const totalLeads = scopedLeads.length;
    const todaysLeads = todaysLeadsRows.length;
    const newLeads = scopedLeads.filter((l) => l.statusName === 'New').length;
    const assignedLeads = scopedLeads.filter((l) => l.assignedToId !== null).length;
    const unassignedLeads = scopedLeads.filter((l) => l.assignedToId === null && !l.isDuplicate).length;
    const contactedLeads = scopedLeads.filter((l) =>
      ['Contacted', 'Interested', 'Follow-up Required', 'Qualified', 'Meeting Scheduled', 'Proposal Sent', 'Negotiation', 'Converted / Won'].includes(
        l.statusName
      )
    ).length;
    const interestedLeads = scopedLeads.filter((l) => l.statusName === 'Interested').length;
    const qualifiedLeads = scopedLeads.filter((l) => l.statusName === 'Qualified').length;
    const proposalsSent = scopedLeads.filter((l) => l.statusName === 'Proposal Sent').length;
    const negotiations = scopedLeads.filter((l) => l.statusName === 'Negotiation').length;
    const wonLeads = scopedLeads.filter((l) => l.statusName === 'Converted / Won').length;
    const lostLeads = scopedLeads.filter((l) => ['Lost', 'Not Interested'].includes(l.statusName)).length;

    const wonDealsList = scopedDeals.filter((d) => d.stageName === 'Won');
    const lostDealsList = scopedDeals.filter((d) => d.stageName === 'Lost');
    const openDealsList = scopedDeals.filter((d) => !['Won', 'Lost'].includes(d.stageName));

    const wonDeals = Math.max(wonDealsList.length, wonLeads);
    const lostDeals = Math.max(lostDealsList.length, lostLeads);

    const totalRevenue =
      wonDealsList.length > 0
        ? wonDealsList.reduce((acc, d) => acc + Number(d.amount || 0), 0)
        : scopedLeads
            .filter((l) => l.statusName === 'Converted / Won')
            .reduce((acc, l) => acc + Number(l.estimatedDealValue || 0), 0);

    const expectedRevenue =
      openDealsList.length > 0
        ? openDealsList.reduce((acc, d) => acc + (Number(d.amount || 0) * (d.probability || 0)) / 100, 0)
        : scopedLeads
            .filter((l) => !['Converted / Won', 'Lost', 'Not Interested', 'Invalid Lead', 'Duplicate Lead'].includes(l.statusName))
            .reduce((acc, l) => acc + Number(l.estimatedDealValue || 0) * 0.35, 0);

    const conversionRate = totalLeads > 0 ? Number(((wonDeals / totalLeads) * 100).toFixed(1)) : 0;

    // Lead Acquisition Series (grouped by YYYY-MM-DD)
    const acqMap = new Map<string, { date: string; leads: number; won: number; revenue: number }>();
    for (const l of scopedLeads) {
      const day = l.createdAt.toISOString().slice(0, 10);
      const entry = acqMap.get(day) || { date: day, leads: 0, won: 0, revenue: 0 };
      entry.leads += 1;
      if (l.statusName === 'Converted / Won') {
        entry.won += 1;
        entry.revenue += Number(l.estimatedDealValue || 0);
      }
      acqMap.set(day, entry);
    }
    const leadAcquisitionSeries = Array.from(acqMap.values()).sort((a, b) => a.date.localeCompare(b.date));

    // Source Performance
    const sourceMap = new Map<string, { source: string; total: number; won: number; value: number }>();
    for (const l of scopedLeads) {
      const src = l.sourceName || 'Manual Entry';
      const item = sourceMap.get(src) || { source: src, total: 0, won: 0, value: 0 };
      item.total += 1;
      item.value += Number(l.estimatedDealValue || 0);
      if (l.statusName === 'Converted / Won') item.won += 1;
      sourceMap.set(src, item);
    }
    const sourcePerformance = Array.from(sourceMap.values()).sort((a, b) => b.total - a.total);

    // Employee Performance
    const allUsers = await db
      .select({ id: users.id, fullName: users.fullName })
      .from(users)
      .where(eq(users.tenantId, tenantId));
    const userNameMap = new Map(allUsers.map((u) => [u.id, u.fullName]));

    const empMap = new Map<number, { userId: number; name: string; assigned: number; contacted: number; won: number; revenue: number }>();
    for (const l of scopedLeads) {
      if (!l.assignedToId) continue;
      const item = empMap.get(l.assignedToId) || {
        userId: l.assignedToId,
        name: userNameMap.get(l.assignedToId) || `Employee #${l.assignedToId}`,
        assigned: 0,
        contacted: 0,
        won: 0,
        revenue: 0,
      };
      item.assigned += 1;
      if (['Contacted', 'Interested', 'Qualified', 'Proposal Sent', 'Negotiation', 'Converted / Won'].includes(l.statusName)) {
        item.contacted += 1;
      }
      if (l.statusName === 'Converted / Won') {
        item.won += 1;
        item.revenue += Number(l.estimatedDealValue || 0);
      }
      empMap.set(l.assignedToId, item);
    }
    const employeePerformance = Array.from(empMap.values()).sort((a, b) => b.revenue - a.revenue || b.assigned - a.assigned);

    // Pipeline Funnel
    const funnelStages = [
      'New',
      'Contacted',
      'Interested',
      'Qualified',
      'Meeting Scheduled',
      'Proposal Sent',
      'Negotiation',
      'Converted / Won',
    ];
    const pipelineFunnel = funnelStages.map((stage) => {
      const matches = scopedLeads.filter((l) => l.statusName === stage);
      return {
        stage,
        count: matches.length,
        value: matches.reduce((s, l) => s + Number(l.estimatedDealValue || 0), 0),
      };
    });

    // Follow-up Activity Summary
    const followupActivity = [
      { status: 'Pending', count: allFollowups.filter((f) => f.status === 'Pending').length },
      { status: 'Completed', count: allFollowups.filter((f) => f.status === 'Completed').length },
      { status: 'Overdue', count: allFollowups.filter((f) => f.status === 'Overdue').length },
    ];

    // Recent Leads & Activities
    const recentLeads = scopedLeads.slice(0, 8).map((l) => ({
      id: l.id,
      leadCode: l.leadCode,
      customerName: l.customerName,
      companyName: l.companyName,
      sourceName: l.sourceName,
      statusName: l.statusName,
      priority: l.priority,
      estimatedDealValue: Number(l.estimatedDealValue || 0),
      assignedToName: l.assignedToId ? userNameMap.get(l.assignedToId) || null : null,
      createdAt: l.createdAt,
    }));

    const scopedLeadIds = scopedLeads.map((l) => l.id);
    const recentActivities =
      scopedLeadIds.length > 0
        ? await db
            .select({
              id: leadActivities.id,
              leadId: leadActivities.leadId,
              activityType: leadActivities.activityType,
              title: leadActivities.title,
              description: leadActivities.description,
              createdAt: leadActivities.createdAt,
              userId: leadActivities.userId,
            })
            .from(leadActivities)
            .where(inArray(leadActivities.leadId, scopedLeadIds.slice(0, 100)))
            .orderBy(desc(leadActivities.createdAt))
            .limit(12)
        : [];

    const recentActivitiesEnriched = recentActivities.map((a) => ({
      ...a,
      actorName: a.userId ? userNameMap.get(a.userId) || 'System' : 'System',
    }));

    return res.json({
      dateRange: { range, start: start.toISOString(), end: end.toISOString() },
      kpis: {
        totalLeads,
        todaysLeads,
        newLeads,
        assignedLeads,
        unassignedLeads,
        contactedLeads,
        interestedLeads,
        followupsDueToday,
        overdueFollowups,
        qualifiedLeads,
        proposalsSent,
        negotiations,
        wonDeals,
        lostDeals,
        totalRevenue,
        expectedRevenue,
        conversionRate,
      },
      charts: {
        leadAcquisitionSeries,
        sourcePerformance,
        employeePerformance,
        pipelineFunnel,
        followupActivity,
      },
      recentLeads,
      recentActivities: recentActivitiesEnriched,
    });
  } catch (err) {
    console.error('Dashboard metrics error:', err);
    return res.status(500).json({ error: 'Failed to load dashboard metrics.' });
  }
});

export default router;
