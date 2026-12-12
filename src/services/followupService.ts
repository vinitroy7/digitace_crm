import { and, eq, lt, ne, sql } from 'drizzle-orm';
import { db } from '../db/index.ts';
import {
  leadActivities,
  leadFollowups,
  leads,
  notifications,
  users,
} from '../db/schema.ts';
import { getManagerIds } from '../middleware/auth.ts';

export async function runFollowupEscalationSweep(): Promise<{
  overdueMarked: number;
  escalatedCount: number;
  remindersSent: number;
}> {
  const now = new Date();
  let overdueMarked = 0;
  let escalatedCount = 0;
  let remindersSent = 0;

  try {
    // 1. Mark Pending follow-ups past scheduledAt as Overdue
    const overdueRows = await db
      .update(leadFollowups)
      .set({ status: 'Overdue', updatedAt: now })
      .where(and(eq(leadFollowups.status, 'Pending'), lt(leadFollowups.scheduledAt, now)))
      .returning();

    overdueMarked = overdueRows.length;

    for (const f of overdueRows) {
      await db.insert(notifications).values({
        userId: f.assignedToId,
        type: 'followup_overdue',
        title: 'Overdue Follow-up Alert',
        message: `Your scheduled ${f.followupType} follow-up for Lead #${f.leadId} is now overdue.`,
        linkUrl: `/followups?leadId=${f.leadId}`,
        entityType: 'followup',
        entityId: f.id,
      });
    }

    // 2. Escalate follow-ups overdue by > 4 hours that haven't been escalated yet
    const fourHoursAgo = new Date(now.getTime() - 4 * 60 * 60 * 1000);
    const toEscalate = await db
      .select()
      .from(leadFollowups)
      .where(
        and(
          eq(leadFollowups.status, 'Overdue'),
          eq(leadFollowups.escalatedToManager, false),
          lt(leadFollowups.scheduledAt, fourHoursAgo)
        )
      );

    if (toEscalate.length > 0) {
      const tenantManagersCache = new Map<number, number[]>();
      for (const f of toEscalate) {
        const [emp] = await db.select().from(users).where(eq(users.id, f.assignedToId)).limit(1);
        const [lead] = await db.select().from(leads).where(eq(leads.id, f.leadId)).limit(1);
        const resolvedTenantId = f.tenantId ?? lead?.tenantId ?? emp?.tenantId ?? 0;

        let fallbackManagerIds: number[] = [];
        if (resolvedTenantId) {
          if (!tenantManagersCache.has(resolvedTenantId)) {
            tenantManagersCache.set(resolvedTenantId, await getManagerIds(resolvedTenantId));
          }
          fallbackManagerIds = tenantManagersCache.get(resolvedTenantId) || [];
        }

        const targetManagers = emp?.managerId ? [emp.managerId] : fallbackManagerIds.slice(0, 2);
        for (const mgrId of targetManagers) {
          await db.insert(notifications).values({
            userId: mgrId,
            type: 'manager_escalation',
            title: `Escalation: Unattended Follow-up (${lead?.leadCode || `Lead #${f.leadId}`})`,
            message: `${emp?.fullName || 'Executive'} missed ${f.followupType} scheduled at ${f.scheduledAt.toISOString()}.`,
            linkUrl: `/followups?leadId=${f.leadId}`,
            entityType: 'followup',
            entityId: f.id,
          });
        }

        await db
          .update(leadFollowups)
          .set({ escalatedToManager: true, escalatedAt: now, updatedAt: now })
          .where(eq(leadFollowups.id, f.id));

        await db.insert(leadActivities).values({
          leadId: f.leadId,
          userId: f.assignedToId,
          activityType: 'followup',
          title: 'Overdue Follow-up Escalated to Manager',
          description: `Follow-up #${f.id} (${f.followupType}) escalated after exceeding overdue SLA.`,
        });

        escalatedCount++;
      }
    }

    // 3. Upcoming reminders within next 30 minutes
    const inThirtyMins = new Date(now.getTime() + 30 * 60 * 1000);
    const upcoming = await db
      .select()
      .from(leadFollowups)
      .where(
        and(
          eq(leadFollowups.status, 'Pending'),
          sql`${leadFollowups.scheduledAt} >= ${now} AND ${leadFollowups.scheduledAt} <= ${inThirtyMins}`
        )
      );

    for (const f of upcoming) {
      // Avoid duplicate notification within last 35 mins
      const recentNotif = await db.execute(
        sql`SELECT id FROM notifications WHERE user_id = ${f.assignedToId} AND entity_type = 'followup' AND entity_id = ${f.id} AND type = 'followup_due' AND created_at > NOW() - INTERVAL '35 minutes' LIMIT 1`
      );
      if (recentNotif.rows.length === 0) {
        await db.insert(notifications).values({
          userId: f.assignedToId,
          type: 'followup_due',
          title: 'Upcoming Follow-up Reminder',
          message: `You have a ${f.followupType} due soon for Lead #${f.leadId}.`,
          linkUrl: `/followups?leadId=${f.leadId}`,
          entityType: 'followup',
          entityId: f.id,
        });
        remindersSent++;
      }
    }
  } catch (err) {
    console.error('Follow-up sweep error:', err);
  }

  return { overdueMarked, escalatedCount, remindersSent };
}

export async function completeFollowupWithOutcome(params: {
  followupId: number;
  userId: number;
  outcome: string;
  outcomeNotes?: string;
  nextFollowupAt?: string | null;
  nextFollowupType?: string;
}) {
  if (!params.outcome || !params.outcome.trim()) {
    throw new Error('A call/meeting outcome is strictly required before completing a follow-up.');
  }

  const [existing] = await db
    .select()
    .from(leadFollowups)
    .where(eq(leadFollowups.id, params.followupId))
    .limit(1);

  if (!existing) {
    throw new Error('Follow-up record not found.');
  }

  const now = new Date();
  const [updated] = await db
    .update(leadFollowups)
    .set({
      status: 'Completed',
      outcome: params.outcome.trim(),
      outcomeNotes: params.outcomeNotes?.trim() || null,
      completedAt: now,
      updatedAt: now,
    })
    .where(and(eq(leadFollowups.id, params.followupId), ne(leadFollowups.status, 'Cancelled')))
    .returning();

  await db
    .update(leads)
    .set({
      lastContactDate: now,
      nextFollowupDate: params.nextFollowupAt ? new Date(params.nextFollowupAt) : null,
      updatedAt: now,
    })
    .where(eq(leads.id, existing.leadId));

  await db.insert(leadActivities).values({
    leadId: existing.leadId,
    userId: params.userId,
    activityType: 'followup',
    title: `Follow-up Completed (${existing.followupType})`,
    description: `Outcome: ${params.outcome.trim()}${params.outcomeNotes ? ` — ${params.outcomeNotes.trim()}` : ''}`,
    metadata: { followupId: existing.id, outcome: params.outcome.trim() },
  });

  let nextFollowup = null;
  if (params.nextFollowupAt) {
    const [createdNext] = await db
      .insert(leadFollowups)
      .values({
        tenantId: existing.tenantId,
        leadId: existing.leadId,
        assignedToId: existing.assignedToId,
        createdById: params.userId,
        followupType: params.nextFollowupType || existing.followupType,
        scheduledAt: new Date(params.nextFollowupAt),
        status: 'Pending',
      })
      .returning();
    nextFollowup = createdNext;
  }

  return { completed: updated, nextFollowup };
}
