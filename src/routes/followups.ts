import { Router } from 'express';
import { and, asc, desc, eq, gte, inArray, lte } from 'drizzle-orm';
import { db } from '../db/index.ts';
import { leadActivities, leadFollowups, leads, users } from '../db/schema.ts';
import {
  AuthRequest,
  canAccessLead,
  getAccessibleSubordinateIds,
  requireActiveSubscription,
  requireAuth,
  requirePermission,
} from '../middleware/auth.ts';
import { completeFollowupWithOutcome, runFollowupEscalationSweep } from '../services/followupService.ts';

const router = Router();

// GET /api/followups — List follow-ups scoped by RBAC & tenantId
router.get('/', requireAuth, async (req: AuthRequest, res) => {
  try {
    await runFollowupEscalationSweep();

    const user = req.currentUser!;
    const tenantId = user.tenantId;
    const { filter = 'all', employeeId, leadId } = req.query as Record<string, string | undefined>;
    const allowedIds = await getAccessibleSubordinateIds(user);

    const conditions = [eq(leadFollowups.tenantId, tenantId)];
    if (allowedIds.length > 0) {
      conditions.push(inArray(leadFollowups.assignedToId, allowedIds));
    }
    if (employeeId && employeeId !== 'all') {
      conditions.push(eq(leadFollowups.assignedToId, Number(employeeId)));
    }
    if (leadId) {
      conditions.push(eq(leadFollowups.leadId, Number(leadId)));
    }

    const todayStart = new Date();
    todayStart.setHours(0, 0, 0, 0);
    const todayEnd = new Date();
    todayEnd.setHours(23, 59, 59, 999);

    if (filter === 'today') {
      conditions.push(
        and(
          eq(leadFollowups.status, 'Pending'),
          gte(leadFollowups.scheduledAt, todayStart),
          lte(leadFollowups.scheduledAt, todayEnd)
        )!
      );
    } else if (filter === 'overdue') {
      conditions.push(eq(leadFollowups.status, 'Overdue'));
    } else if (filter === 'pending') {
      conditions.push(eq(leadFollowups.status, 'Pending'));
    } else if (filter === 'completed') {
      conditions.push(eq(leadFollowups.status, 'Completed'));
    }

    const rows = await db
      .select()
      .from(leadFollowups)
      .where(and(...conditions))
      .orderBy(asc(leadFollowups.scheduledAt));

    const leadIds = Array.from(new Set(rows.map((r) => r.leadId)));
    const [leadRows, userRows] = await Promise.all([
      leadIds.length > 0
        ? db
            .select({
              id: leads.id,
              leadCode: leads.leadCode,
              customerName: leads.customerName,
              companyName: leads.companyName,
              primaryPhone: leads.primaryPhone,
              statusName: leads.statusName,
            })
            .from(leads)
            .where(and(eq(leads.tenantId, tenantId), inArray(leads.id, leadIds)))
        : Promise.resolve([]),
      db.select({ id: users.id, fullName: users.fullName }).from(users).where(eq(users.tenantId, tenantId)),
    ]);

    const leadMap = new Map(leadRows.map((l) => [l.id, l]));
    const userMap = new Map(userRows.map((u) => [u.id, u.fullName]));

    const enriched = rows.map((f) => ({
      ...f,
      lead: leadMap.get(f.leadId) || null,
      assignedToName: userMap.get(f.assignedToId) || `Employee #${f.assignedToId}`,
    }));

    return res.json({ followups: enriched });
  } catch (err) {
    console.error('List followups error:', err);
    return res.status(500).json({ error: 'Failed to load follow-ups.' });
  }
});

// POST /api/followups — Schedule a new follow-up
router.post('/', requireAuth, requireActiveSubscription, requirePermission('followups:manage'), async (req: AuthRequest, res) => {
  try {
    const user = req.currentUser!;
    const tenantId = user.tenantId;
    const { leadId, followupType, scheduledAt, reminderAt, assignedToId } = req.body as {
      leadId?: number;
      followupType?: string;
      scheduledAt?: string;
      reminderAt?: string;
      assignedToId?: number;
    };

    if (!leadId || !followupType || !scheduledAt) {
      return res.status(400).json({ error: 'leadId, followupType, and scheduledAt are required.' });
    }

    const [lead] = await db
      .select()
      .from(leads)
      .where(and(eq(leads.id, Number(leadId)), eq(leads.tenantId, tenantId)))
      .limit(1);
    if (!lead) return res.status(404).json({ error: 'Lead not found.' });
    if (!(await canAccessLead(user, lead))) {
      return res.status(403).json({ error: 'Forbidden: cannot schedule follow-up for this lead.' });
    }

    const targetUserId = assignedToId ? Number(assignedToId) : lead.assignedToId || user.id;
    const schedDate = new Date(scheduledAt);

    const [created] = await db
      .insert(leadFollowups)
      .values({
        tenantId,
        leadId: lead.id,
        assignedToId: targetUserId,
        createdById: user.id,
        followupType,
        scheduledAt: schedDate,
        reminderAt: reminderAt ? new Date(reminderAt) : new Date(schedDate.getTime() - 30 * 60000),
        status: schedDate < new Date() ? 'Overdue' : 'Pending',
      })
      .returning();

    await db
      .update(leads)
      .set({ nextFollowupDate: schedDate, updatedAt: new Date() })
      .where(eq(leads.id, lead.id));

    await db.insert(leadActivities).values({
      leadId: lead.id,
      userId: user.id,
      activityType: 'followup',
      title: `Follow-up Scheduled (${followupType})`,
      description: `Scheduled for ${schedDate.toLocaleString()}`,
    });

    return res.status(201).json({ followup: created });
  } catch (err) {
    console.error('Create followup error:', err);
    return res.status(500).json({ error: 'Failed to schedule follow-up.' });
  }
});

// POST /api/followups/:id/complete — Strictly requires outcome
router.post('/:id/complete', requireAuth, requireActiveSubscription, requirePermission('followups:manage'), async (req: AuthRequest, res) => {
  try {
    const id = Number(req.params.id);
    const tenantId = req.currentUser!.tenantId;
    const { outcome, outcomeNotes, nextFollowupAt, nextFollowupType } = req.body as {
      outcome?: string;
      outcomeNotes?: string;
      nextFollowupAt?: string;
      nextFollowupType?: string;
    };

    if (!outcome || !outcome.trim()) {
      return res.status(400).json({
        error: 'Follow-up outcome is required before marking a follow-up as completed.',
      });
    }

    const [existing] = await db
      .select()
      .from(leadFollowups)
      .where(and(eq(leadFollowups.id, id), eq(leadFollowups.tenantId, tenantId)))
      .limit(1);
    if (!existing) return res.status(404).json({ error: 'Follow-up not found.' });

    const [lead] = await db.select().from(leads).where(eq(leads.id, existing.leadId)).limit(1);
    if (lead && !(await canAccessLead(req.currentUser!, lead))) {
      return res.status(403).json({ error: 'Forbidden.' });
    }

    const result = await completeFollowupWithOutcome({
      followupId: id,
      userId: req.currentUser!.id,
      outcome,
      outcomeNotes,
      nextFollowupAt: nextFollowupAt || null,
      nextFollowupType,
    });

    return res.json(result);
  } catch (err: any) {
    console.error('Complete followup error:', err);
    return res.status(400).json({ error: err.message || 'Failed to complete follow-up.' });
  }
});

// GET /api/followups/employee-report
router.get('/employee-report', requireAuth, async (req: AuthRequest, res) => {
  try {
    const tenantId = req.currentUser!.tenantId;
    const allowedIds = await getAccessibleSubordinateIds(req.currentUser!);
    const whereClause =
      allowedIds.length > 0
        ? and(eq(leadFollowups.tenantId, tenantId), inArray(leadFollowups.assignedToId, allowedIds))
        : eq(leadFollowups.tenantId, tenantId);

    const allFollowups = await db
      .select()
      .from(leadFollowups)
      .where(whereClause)
      .orderBy(desc(leadFollowups.createdAt));

    const allUsers = await db
      .select({ id: users.id, fullName: users.fullName })
      .from(users)
      .where(eq(users.tenantId, tenantId));
    const userMap = new Map(allUsers.map((u) => [u.id, u.fullName]));

    const statsMap = new Map<
      number,
      { userId: number; name: string; total: number; completed: number; pending: number; overdue: number }
    >();

    for (const f of allFollowups) {
      const entry = statsMap.get(f.assignedToId) || {
        userId: f.assignedToId,
        name: userMap.get(f.assignedToId) || `Employee #${f.assignedToId}`,
        total: 0,
        completed: 0,
        pending: 0,
        overdue: 0,
      };
      entry.total += 1;
      if (f.status === 'Completed') entry.completed += 1;
      else if (f.status === 'Overdue') entry.overdue += 1;
      else if (f.status === 'Pending') entry.pending += 1;
      statsMap.set(f.assignedToId, entry);
    }

    return res.json({ report: Array.from(statsMap.values()) });
  } catch (err) {
    console.error('Follow-up report error:', err);
    return res.status(500).json({ error: 'Failed to generate follow-up report.' });
  }
});

export default router;
