import { and, asc, count, eq, gte, inArray, sql } from 'drizzle-orm';
import { db } from '../db/index.ts';
import {
  assignmentRules,
  leadActivities,
  leadAssignments,
  leads,
  notifications,
  roles,
  systemSettings,
  users,
} from '../db/schema.ts';
import { getManagerIds } from '../middleware/auth.ts';

export type AssignmentMethod =
  | 'round_robin'
  | 'weighted'
  | 'service'
  | 'location'
  | 'team'
  | 'manual';

export async function autoAssignLead(params: {
  leadId: number;
  tenantId?: number | null;
  assignedById?: number | null;
  preferredMethod?: AssignmentMethod;
  manualToUserId?: number | null;
  reason?: string;
}): Promise<{ assignedToId: number | null; method: string; assignedToName?: string }> {
  const [lead] = await db.select().from(leads).where(eq(leads.id, params.leadId)).limit(1);
  if (!lead) {
    throw new Error('Lead not found for assignment');
  }

  if (lead.isDuplicate) {
    return { assignedToId: null, method: 'skipped_duplicate' };
  }

  const tenantId = params.tenantId ?? lead.tenantId;

  // Determine active rule if not manually specified
  let method: AssignmentMethod = params.preferredMethod || 'round_robin';
  let ruleConfig: Record<string, unknown> = {};

  if (!params.manualToUserId && !params.preferredMethod) {
    const activeRules = await db
      .select()
      .from(assignmentRules)
      .where(
        tenantId
          ? and(eq(assignmentRules.tenantId, tenantId), eq(assignmentRules.isActive, true))
          : eq(assignmentRules.isActive, true)
      )
      .orderBy(asc(assignmentRules.priority));
    if (activeRules.length > 0) {
      method = activeRules[0].method as AssignmentMethod;
      ruleConfig = activeRules[0].configJson || {};
    }
  }

  // Fetch assignable active employees (Sales Executives, Team Leaders, Sales Managers) within tenant
  const assignableRoles = await db
    .select({ id: roles.id, slug: roles.slug })
    .from(roles)
    .where(inArray(roles.slug, ['sales_executive', 'team_leader', 'sales_manager']));

  const roleIds = assignableRoles.map((r) => r.id);
  const activeEmployees =
    roleIds.length > 0
      ? await db
          .select()
          .from(users)
          .where(
            tenantId
              ? and(eq(users.tenantId, tenantId), eq(users.isActive, true), inArray(users.roleId, roleIds))
              : and(eq(users.isActive, true), inArray(users.roleId, roleIds))
          )
          .orderBy(asc(users.id))
      : [];

  // Fallback to any active user in the tenant if no sales role employees exist yet
  const candidatePool =
    activeEmployees.length > 0
      ? activeEmployees
      : await db
          .select()
          .from(users)
          .where(tenantId ? and(eq(users.tenantId, tenantId), eq(users.isActive, true)) : eq(users.isActive, true))
          .orderBy(asc(users.id));

  // Filter out employees who exceeded their daily lead limit
  const startOfDay = new Date();
  startOfDay.setHours(0, 0, 0, 0);

  const todayCountsRows = await db
    .select({ assignedToId: leads.assignedToId, total: count() })
    .from(leads)
    .where(tenantId ? and(eq(leads.tenantId, tenantId), gte(leads.createdAt, startOfDay)) : gte(leads.createdAt, startOfDay))
    .groupBy(leads.assignedToId);

  const todayCountMap = new Map<number, number>();
  for (const row of todayCountsRows) {
    if (row.assignedToId) {
      todayCountMap.set(row.assignedToId, Number(row.total));
    }
  }

  const eligibleEmployees = candidatePool.filter((emp) => {
    const currentCount = todayCountMap.get(emp.id) || 0;
    return currentCount < emp.dailyLeadLimit;
  });

  let selectedUser: (typeof users.$inferSelect) | undefined;

  if (params.manualToUserId) {
    method = 'manual';
    selectedUser = candidatePool.find((u) => u.id === params.manualToUserId);
    if (!selectedUser) {
      const [explicitUser] = await db
        .select()
        .from(users)
        .where(
          tenantId
            ? and(eq(users.id, params.manualToUserId), eq(users.tenantId, tenantId), eq(users.isActive, true))
            : and(eq(users.id, params.manualToUserId), eq(users.isActive, true))
        )
        .limit(1);
      selectedUser = explicitUser;
    }
  } else if (eligibleEmployees.length > 0) {
    if (method === 'service' && lead.serviceInterestedIn) {
      const targetService = lead.serviceInterestedIn.toLowerCase();
      const matched = eligibleEmployees.filter((e) =>
        (e.assignedServices || []).some((s) => targetService.includes(s.toLowerCase()) || s.toLowerCase().includes(targetService))
      );
      if (matched.length > 0) {
        selectedUser = pickRoundRobinFromList(matched, todayCountMap);
      }
    }

    if (!selectedUser && method === 'location') {
      const locTokens = [lead.city, lead.state, lead.country].filter(Boolean).map((v) => String(v).toLowerCase());
      const matched = eligibleEmployees.filter((e) =>
        (e.assignedLocations || []).some((loc) => locTokens.some((t) => t.includes(loc.toLowerCase()) || loc.toLowerCase().includes(t)))
      );
      if (matched.length > 0) {
        selectedUser = pickRoundRobinFromList(matched, todayCountMap);
      }
    }

    if (!selectedUser && method === 'team') {
      const targetTeamId = Number(ruleConfig.teamId || lead.teamId || 0);
      const matched = targetTeamId
        ? eligibleEmployees.filter((e) => e.teamId === targetTeamId)
        : eligibleEmployees;
      if (matched.length > 0) {
        selectedUser = pickRoundRobinFromList(matched, todayCountMap);
      }
    }

    if (!selectedUser && method === 'weighted') {
      // Weighted distribution: compare today's ratio (assigned / weightage) and pick lowest ratio
      selectedUser = [...eligibleEmployees].sort((a, b) => {
        const ratioA = (todayCountMap.get(a.id) || 0) / Math.max(a.weightage || 1, 1);
        const ratioB = (todayCountMap.get(b.id) || 0) / Math.max(b.weightage || 1, 1);
        return ratioA - ratioB || a.id - b.id;
      })[0];
    }

    // Default / Transactional Round Robin with atomic row lock on round_robin_cursor per tenant
    if (!selectedUser) {
      selectedUser = await db.transaction(async (tx) => {
        const cursorRows = tenantId
          ? await tx.execute(
              sql`SELECT id, value_json FROM system_settings WHERE tenant_id = ${tenantId} AND key = 'round_robin_cursor' FOR UPDATE`
            )
          : await tx.execute(
              sql`SELECT id, value_json FROM system_settings WHERE key = 'round_robin_cursor' FOR UPDATE`
            );
        let lastUserId = 0;
        if (cursorRows.rows.length > 0) {
          const val = cursorRows.rows[0].value_json as { lastUserId?: number } | null;
          lastUserId = Number(val?.lastUserId || 0);
        }

        const nextUser =
          eligibleEmployees.find((e) => e.id > lastUserId) || eligibleEmployees[0];

        if (nextUser) {
          await tx
            .update(systemSettings)
            .set({ valueJson: { lastUserId: nextUser.id }, updatedAt: new Date() })
            .where(
              tenantId
                ? and(eq(systemSettings.tenantId, tenantId), eq(systemSettings.key, 'round_robin_cursor'))
                : eq(systemSettings.key, 'round_robin_cursor')
            );
        }
        return nextUser;
      });
    }
  }

  // If no eligible active employee found, notify managers within this tenant about unassigned lead
  if (!selectedUser) {
    const managerIds = await getManagerIds(tenantId);
    for (const mgrId of managerIds) {
      await db.insert(notifications).values({
        userId: mgrId,
        type: 'unassigned_lead',
        title: `Unassigned Lead Alert: ${lead.leadCode}`,
        message: `${lead.customerName} (${lead.sourceName}) could not be auto-assigned because no active eligible employee was available.`,
        linkUrl: `/leads?leadId=${lead.id}`,
        entityType: 'lead',
        entityId: lead.id,
      });
    }
    return { assignedToId: null, method: 'unassigned' };
  }

  // Update Lead + Record Assignment History + Activity + Notification
  await db
    .update(leads)
    .set({
      assignedToId: selectedUser.id,
      salesManagerId: selectedUser.managerId ?? lead.salesManagerId,
      teamId: selectedUser.teamId ?? lead.teamId,
      statusName: lead.statusName === 'New' ? 'Assigned' : lead.statusName,
      updatedAt: new Date(),
    })
    .where(eq(leads.id, lead.id));

  await db.insert(leadAssignments).values({
    leadId: lead.id,
    fromUserId: lead.assignedToId,
    toUserId: selectedUser.id,
    assignedById: params.assignedById ?? null,
    method,
    reason: params.reason || `Assigned via ${method.replace('_', ' ')}`,
  });

  await db.insert(leadActivities).values({
    leadId: lead.id,
    userId: params.assignedById ?? selectedUser.id,
    activityType: 'assigned',
    title: lead.assignedToId ? 'Lead Reassigned' : 'Lead Assigned',
    description: `Assigned to ${selectedUser.fullName} via ${method.replace('_', ' ')}`,
    metadata: { fromUserId: lead.assignedToId, toUserId: selectedUser.id, method },
  });

  await db.insert(notifications).values({
    userId: selectedUser.id,
    type: lead.assignedToId ? 'lead_reassigned' : 'lead_assigned',
    title: lead.assignedToId ? `Lead Reassigned: ${lead.customerName}` : `New Lead Assigned: ${lead.customerName}`,
    message: `${lead.leadCode} · ${lead.serviceInterestedIn || 'General Enquiry'} · Source: ${lead.sourceName}`,
    linkUrl: `/leads?leadId=${lead.id}`,
    entityType: 'lead',
    entityId: lead.id,
  });

  return {
    assignedToId: selectedUser.id,
    method,
    assignedToName: selectedUser.fullName,
  };
}

function pickRoundRobinFromList(
  list: Array<typeof users.$inferSelect>,
  countMap: Map<number, number>
) {
  return [...list].sort((a, b) => (countMap.get(a.id) || 0) - (countMap.get(b.id) || 0) || a.id - b.id)[0];
}
