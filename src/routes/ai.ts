import { Router } from 'express';
import { and, desc, eq, inArray } from 'drizzle-orm';
import { db } from '../db/index.ts';
import { deals, leadActivities, leadNotes, leads } from '../db/schema.ts';
import {
  AuthRequest,
  canAccessLead,
  getAccessibleSubordinateIds,
  requireActiveSubscription,
  requireAuth,
  requirePermission,
} from '../middleware/auth.ts';
import {
  analyzeLeadWithGemini,
  analyzeLostLeadsWithGemini,
  askSalesAssistantWithGemini,
  draftFollowupMessageWithGemini,
} from '../services/geminiService.ts';

const router = Router();

async function buildLeadAiContext(leadId: number, tenantId: number) {
  const [lead] = await db
    .select()
    .from(leads)
    .where(and(eq(leads.id, leadId), eq(leads.tenantId, tenantId)))
    .limit(1);
  if (!lead) return null;

  const [acts, notes] = await Promise.all([
    db.select().from(leadActivities).where(eq(leadActivities.leadId, leadId)).orderBy(desc(leadActivities.createdAt)).limit(8),
    db.select().from(leadNotes).where(eq(leadNotes.leadId, leadId)).orderBy(desc(leadNotes.createdAt)).limit(5),
  ]);

  return {
    lead,
    context: {
      leadCode: lead.leadCode,
      customerName: lead.customerName,
      companyName: lead.companyName,
      serviceInterestedIn: lead.serviceInterestedIn,
      sourceName: lead.sourceName,
      leadBudget: lead.leadBudget,
      estimatedDealValue: lead.estimatedDealValue,
      statusName: lead.statusName,
      priority: lead.priority,
      city: lead.city,
      notes: lead.notes,
      recentActivities: acts.map((a) => ({
        title: a.title,
        description: a.description,
        createdAt: a.createdAt.toISOString(),
      })),
      recentNotes: notes.map((n) => ({
        content: n.content,
        createdAt: n.createdAt.toISOString(),
      })),
    },
  };
}

// POST /api/ai/lead/:id/analyze — Score, Classify (Hot/Warm/Cold), Summarize, & Suggest Next Action
router.post('/lead/:id/analyze', requireAuth, requireActiveSubscription, requirePermission('ai:use'), async (req: AuthRequest, res) => {
  try {
    const id = Number(req.params.id);
    const data = await buildLeadAiContext(id, req.currentUser!.tenantId);
    if (!data) return res.status(404).json({ error: 'Lead not found.' });
    if (!(await canAccessLead(req.currentUser!, data.lead))) {
      return res.status(403).json({ error: 'Forbidden.' });
    }

    const analysis = await analyzeLeadWithGemini(data.context);

    // Save AI insights into non-customer-identifying AI telemetry columns only (never overwrite customer data)
    await db
      .update(leads)
      .set({
        aiScore: analysis.score,
        aiClassification: analysis.classification,
        aiSummary: analysis.summary,
        aiNextAction: analysis.nextAction,
        aiAnalyzedAt: new Date(),
      })
      .where(eq(leads.id, id));

    return res.json({ analysis });
  } catch (err: any) {
    console.error('Gemini lead analysis error:', err);
    return res.status(500).json({ error: err.message || 'AI analysis failed.' });
  }
});

// POST /api/ai/lead/:id/draft — Draft Email or WhatsApp follow-up (requires user approval before saving/sending)
router.post('/lead/:id/draft', requireAuth, requirePermission('ai:use'), async (req: AuthRequest, res) => {
  try {
    const id = Number(req.params.id);
    const { channel = 'email', goal } = req.body as { channel?: 'email' | 'whatsapp'; goal?: string };
    const data = await buildLeadAiContext(id, req.currentUser!.tenantId);
    if (!data) return res.status(404).json({ error: 'Lead not found.' });
    if (!(await canAccessLead(req.currentUser!, data.lead))) {
      return res.status(403).json({ error: 'Forbidden.' });
    }

    const draft = await draftFollowupMessageWithGemini({
      channel,
      lead: data.context,
      senderName: req.currentUser!.fullName,
      goal,
    });

    return res.json({ draft, requiresApproval: true });
  } catch (err: any) {
    console.error('Gemini draft error:', err);
    return res.status(500).json({ error: err.message || 'AI draft generation failed.' });
  }
});

// POST /api/ai/assistant — RBAC-Scoped AI Sales Assistant
router.post('/assistant', requireAuth, requirePermission('ai:use'), async (req: AuthRequest, res) => {
  try {
    const user = req.currentUser!;
    const { question } = req.body as { question?: string };
    if (!question || !question.trim()) {
      return res.status(400).json({ error: 'Question is required.' });
    }

    const allowedIds = await getAccessibleSubordinateIds(user);
    const scopedLeads = await db
      .select()
      .from(leads)
      .where(
        allowedIds.length > 0
          ? and(eq(leads.tenantId, user.tenantId), inArray(leads.assignedToId, allowedIds))
          : eq(leads.tenantId, user.tenantId)
      )
      .orderBy(desc(leads.updatedAt))
      .limit(50);

    const accessibleLeadsSummary = scopedLeads.map((l) => ({
      leadCode: l.leadCode,
      customerName: l.customerName,
      companyName: l.companyName,
      status: l.statusName,
      priority: l.priority,
      source: l.sourceName,
      service: l.serviceInterestedIn,
      dealValue: Number(l.estimatedDealValue || 0),
      aiScore: l.aiScore,
      aiClassification: l.aiClassification,
      nextFollowupDate: l.nextFollowupDate,
    }));

    const pipelineSummary = {
      totalAccessibleLeads: scopedLeads.length,
      wonCount: scopedLeads.filter((l) => l.statusName === 'Converted / Won').length,
      lostCount: scopedLeads.filter((l) => ['Lost', 'Not Interested'].includes(l.statusName)).length,
      totalPipelineValue: scopedLeads.reduce((s, l) => s + Number(l.estimatedDealValue || 0), 0),
    };

    const answer = await askSalesAssistantWithGemini({
      question: question.trim(),
      userRole: user.roleName,
      userName: user.fullName,
      accessibleLeadsSummary,
      pipelineSummary,
    });

    return res.json({ answer });
  } catch (err: any) {
    console.error('AI assistant error:', err);
    return res.status(500).json({ error: err.message || 'AI Sales Assistant failed.' });
  }
});

// POST /api/ai/lost-analysis — Analyze lost leads & deals
router.post('/lost-analysis', requireAuth, requirePermission('ai:use'), async (req: AuthRequest, res) => {
  try {
    const user = req.currentUser!;
    const tenantId = user.tenantId;
    const allowedIds = await getAccessibleSubordinateIds(user);
    const [allLeads, allDeals] = await Promise.all([
      db
        .select()
        .from(leads)
        .where(
          allowedIds.length > 0
            ? and(eq(leads.tenantId, tenantId), inArray(leads.assignedToId, allowedIds))
            : eq(leads.tenantId, tenantId)
        )
        .orderBy(desc(leads.updatedAt))
        .limit(100),
      db
        .select()
        .from(deals)
        .where(
          allowedIds.length > 0
            ? and(eq(deals.tenantId, tenantId), inArray(deals.ownerId, allowedIds))
            : eq(deals.tenantId, tenantId)
        ),
    ]);

    const lostLeads = allLeads.filter((l) => ['Lost', 'Not Interested'].includes(l.statusName));
    if (lostLeads.length === 0) {
      return res.json({
        analysis: {
          executiveSummary: 'No lost leads are currently recorded in your accessible pipeline.',
          topReasons: [],
          recommendations: ['Continue logging deal loss reasons whenever marking leads or deals as Lost.'],
        },
      });
    }

    const records = lostLeads.slice(0, 40).map((l) => {
      const d = allDeals.find((dl) => dl.leadId === l.id && dl.stageName === 'Lost');
      return {
        leadCode: l.leadCode,
        serviceInterestedIn: l.serviceInterestedIn,
        sourceName: l.sourceName,
        estimatedDealValue: l.estimatedDealValue,
        lostReason: d?.lostReason || null,
        notes: l.notes,
      };
    });

    const analysis = await analyzeLostLeadsWithGemini(records);
    return res.json({ analysis });
  } catch (err: any) {
    console.error('Lost analysis error:', err);
    return res.status(500).json({ error: err.message || 'Lost lead analysis failed.' });
  }
});

export default router;
