import { Router } from 'express';
import { and, asc, count, desc, eq, inArray } from 'drizzle-orm';
import { db } from '../db/index.ts';
import { deals, dealStages, leadActivities, leads, users } from '../db/schema.ts';
import {
  AuthRequest,
  canAccessLead,
  getAccessibleSubordinateIds,
  logAudit,
  requireActiveSubscription,
  requireAuth,
  requirePermission,
} from '../middleware/auth.ts';

const router = Router();

// GET /api/deals — Kanban pipeline stages + scoped deals
router.get('/', requireAuth, requirePermission('pipeline:view'), async (req: AuthRequest, res) => {
  try {
    const user = req.currentUser!;
    const tenantId = user.tenantId;
    const allowedIds = await getAccessibleSubordinateIds(user);

    const dealFilter =
      allowedIds.length > 0
        ? and(eq(deals.tenantId, tenantId), inArray(deals.ownerId, allowedIds))
        : eq(deals.tenantId, tenantId);

    const [stagesList, dealsList, allUsers] = await Promise.all([
      db.select().from(dealStages).orderBy(asc(dealStages.sortOrder)),
      db.select().from(deals).where(dealFilter).orderBy(desc(deals.updatedAt)),
      db.select({ id: users.id, fullName: users.fullName }).from(users).where(eq(users.tenantId, tenantId)),
    ]);

    const leadIds = Array.from(new Set(dealsList.map((d) => d.leadId)));
    const leadRows =
      leadIds.length > 0
        ? await db
            .select({
              id: leads.id,
              leadCode: leads.leadCode,
              customerName: leads.customerName,
              companyName: leads.companyName,
              sourceName: leads.sourceName,
              serviceInterestedIn: leads.serviceInterestedIn,
            })
            .from(leads)
            .where(and(eq(leads.tenantId, tenantId), inArray(leads.id, leadIds)))
        : [];

    const userMap = new Map(allUsers.map((u) => [u.id, u.fullName]));
    const leadMap = new Map(leadRows.map((l) => [l.id, l]));

    const enrichedDeals = dealsList.map((d) => ({
      ...d,
      amount: Number(d.amount || 0),
      ownerName: d.ownerId ? userMap.get(d.ownerId) || null : null,
      lead: leadMap.get(d.leadId) || null,
    }));

    return res.json({ stages: stagesList, deals: enrichedDeals });
  } catch (err) {
    console.error('Pipeline fetch error:', err);
    return res.status(500).json({ error: 'Failed to load sales pipeline.' });
  }
});

// POST /api/deals — Create deal from lead
router.post('/', requireAuth, requireActiveSubscription, requirePermission('pipeline:manage'), async (req: AuthRequest, res) => {
  try {
    const user = req.currentUser!;
    const tenantId = user.tenantId;
    const { leadId, title, amount, stageName = 'New', probability, expectedCloseDate, notes } = req.body as {
      leadId?: number;
      title?: string;
      amount?: number;
      stageName?: string;
      probability?: number;
      expectedCloseDate?: string;
      notes?: string;
    };

    if (!leadId || !title) {
      return res.status(400).json({ error: 'leadId and title are required.' });
    }

    const [lead] = await db
      .select()
      .from(leads)
      .where(and(eq(leads.id, Number(leadId)), eq(leads.tenantId, tenantId)))
      .limit(1);
    if (!lead) return res.status(404).json({ error: 'Lead not found.' });
    if (!(await canAccessLead(user, lead))) return res.status(403).json({ error: 'Forbidden' });

    const [stage] = await db.select().from(dealStages).where(eq(dealStages.name, stageName)).limit(1);
    const [{ value: dealTotal }] = await db.select({ value: count() }).from(deals).where(eq(deals.tenantId, tenantId));
    const seq = String(Number(dealTotal) + 1).padStart(4, '0');
    const year = new Date().getFullYear();
    const dealCode = tenantId === 1 ? `DL-${year}-${seq}` : `DL${tenantId}-${year}-${seq}`;

    const [created] = await db
      .insert(deals)
      .values({
        tenantId,
        dealCode,
        leadId: lead.id,
        title: title.trim(),
        amount: String(Number(amount ?? lead.estimatedDealValue) || 0),
        stageId: stage?.id ?? null,
        stageName: stage?.name || stageName,
        probability: probability ?? stage?.defaultProbability ?? 10,
        expectedCloseDate: expectedCloseDate ? new Date(expectedCloseDate) : null,
        ownerId: lead.assignedToId || user.id,
        notes: notes || null,
        wonAt: stage?.isWon ? new Date() : null,
        lostAt: stage?.isLost ? new Date() : null,
      })
      .returning();

    await db.insert(leadActivities).values({
      leadId: lead.id,
      userId: user.id,
      activityType: 'deal_update',
      title: `Deal Created: ${created.dealCode}`,
      description: `${created.title} (${created.stageName}) — ₹${Number(created.amount).toLocaleString()}`,
    });

    return res.status(201).json({ deal: created });
  } catch (err) {
    console.error('Create deal error:', err);
    return res.status(500).json({ error: 'Failed to create deal.' });
  }
});

// PATCH /api/deals/:id — Update deal stage (drag-and-drop), amount, probability, lostReason
router.patch('/:id', requireAuth, requireActiveSubscription, requirePermission('pipeline:manage'), async (req: AuthRequest, res) => {
  try {
    const id = Number(req.params.id);
    const user = req.currentUser!;
    const tenantId = user.tenantId;
    const [existing] = await db
      .select()
      .from(deals)
      .where(and(eq(deals.id, id), eq(deals.tenantId, tenantId)))
      .limit(1);
    if (!existing) return res.status(404).json({ error: 'Deal not found.' });

    const [lead] = await db.select().from(leads).where(eq(leads.id, existing.leadId)).limit(1);
    if (lead && !(await canAccessLead(user, lead))) {
      return res.status(403).json({ error: 'Forbidden.' });
    }

    const { stageName, amount, probability, expectedCloseDate, notes, lostReason } = req.body as {
      stageName?: string;
      amount?: number;
      probability?: number;
      expectedCloseDate?: string | null;
      notes?: string;
      lostReason?: string;
    };

    const updates: Record<string, unknown> = { updatedAt: new Date() };
    if (amount !== undefined) updates.amount = String(Number(amount) || 0);
    if (notes !== undefined) updates.notes = notes;
    if (lostReason !== undefined) updates.lostReason = lostReason;
    if (expectedCloseDate !== undefined) {
      updates.expectedCloseDate = expectedCloseDate ? new Date(expectedCloseDate) : null;
    }

    if (stageName) {
      const [stage] = await db.select().from(dealStages).where(eq(dealStages.name, stageName)).limit(1);
      updates.stageId = stage?.id ?? existing.stageId;
      updates.stageName = stage?.name || stageName;
      updates.probability = probability ?? stage?.defaultProbability ?? existing.probability;
      if (stage?.isWon) {
        updates.wonAt = new Date();
        updates.lostAt = null;
        await db.update(leads).set({ statusName: 'Converted / Won', updatedAt: new Date() }).where(eq(leads.id, existing.leadId));
      } else if (stage?.isLost) {
        updates.lostAt = new Date();
        updates.wonAt = null;
        await db.update(leads).set({ statusName: 'Lost', updatedAt: new Date() }).where(eq(leads.id, existing.leadId));
      }
    } else if (probability !== undefined) {
      updates.probability = probability;
    }

    const [updated] = await db
      .update(deals)
      .set(updates)
      .where(and(eq(deals.id, id), eq(deals.tenantId, tenantId)))
      .returning();

    if (stageName && stageName !== existing.stageName) {
      await db.insert(leadActivities).values({
        leadId: existing.leadId,
        userId: user.id,
        activityType: 'deal_update',
        title: `Deal Stage Updated: ${existing.stageName} → ${stageName}`,
        description: `${existing.dealCode}${lostReason ? ` · Lost reason: ${lostReason}` : ''}`,
      });
    }

    await logAudit({
      tenantId,
      userId: user.id,
      action: 'deal_updated',
      module: 'pipeline',
      entityType: 'deal',
      entityId: id,
      oldValues: { stageName: existing.stageName, amount: existing.amount },
      newValues: { stageName: updated.stageName, amount: updated.amount },
      req,
    });

    return res.json({ deal: updated });
  } catch (err) {
    console.error('Update deal error:', err);
    return res.status(500).json({ error: 'Failed to update deal.' });
  }
});

// GET /api/deals/forecast — Sales forecasting summary
router.get('/forecast', requireAuth, requirePermission('pipeline:view'), async (req: AuthRequest, res) => {
  try {
    const tenantId = req.currentUser!.tenantId;
    const allowedIds = await getAccessibleSubordinateIds(req.currentUser!);
    const whereClause =
      allowedIds.length > 0
        ? and(eq(deals.tenantId, tenantId), inArray(deals.ownerId, allowedIds))
        : eq(deals.tenantId, tenantId);
    const allDeals = await db.select().from(deals).where(whereClause);

    const openDeals = allDeals.filter((d) => !['Won', 'Lost'].includes(d.stageName));
    const wonDeals = allDeals.filter((d) => d.stageName === 'Won');
    const lostDeals = allDeals.filter((d) => d.stageName === 'Lost');

    const weightedForecast = openDeals.reduce(
      (sum, d) => sum + (Number(d.amount || 0) * (d.probability || 0)) / 100,
      0
    );
    const totalPipelineValue = openDeals.reduce((sum, d) => sum + Number(d.amount || 0), 0);
    const closedWonValue = wonDeals.reduce((sum, d) => sum + Number(d.amount || 0), 0);

    return res.json({
      forecast: {
        openDealsCount: openDeals.length,
        wonDealsCount: wonDeals.length,
        lostDealsCount: lostDeals.length,
        totalPipelineValue,
        weightedForecast,
        closedWonValue,
      },
    });
  } catch (err) {
    console.error('Forecast error:', err);
    return res.status(500).json({ error: 'Failed to generate sales forecast.' });
  }
});

export default router;
