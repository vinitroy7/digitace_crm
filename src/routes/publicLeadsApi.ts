import { Router } from 'express';
import rateLimit from 'express-rate-limit';
import { and, eq } from 'drizzle-orm';
import { db } from '../db/index.ts';
import { ensureSystemDefaults } from '../db/seedDefaults.ts';
import { apiKeys, integrationLogs, integrations, leadActivities, leads } from '../db/schema.ts';
import { normalizeEmail, normalizePhone, sha256 } from '../lib/crypto.ts';
import { enforceTenantMonthlyLeadLimit, resolveTenantContext } from '../middleware/auth.ts';
import { autoAssignLead } from '../services/assignmentEngine.ts';
import { findDuplicateLead, generateNextLeadCode } from './leads.ts';

const router = Router();

const publicApiLimiter = rateLimit({
  windowMs: 60 * 1000,
  max: 60,
  standardHeaders: true,
  legacyHeaders: false,
  message: { error: 'Rate limit exceeded. Please try again in a minute.' },
});

// POST /api/v1/leads — Universal Website Lead Capture REST API
router.post('/leads', publicApiLimiter, async (req, res) => {
  try {
    await ensureSystemDefaults();

    const apiKeyHeader = req.headers['x-api-key']?.toString() || req.headers.authorization?.replace('Bearer ', '');
    if (!apiKeyHeader) {
      return res.status(401).json({ error: 'Missing x-api-key header.' });
    }

    const keyHash = sha256(apiKeyHeader.trim());
    const [keyRecord] = await db.select().from(apiKeys).where(eq(apiKeys.keyHash, keyHash)).limit(1);

    if (!keyRecord || !keyRecord.isActive) {
      return res.status(403).json({ error: 'Invalid or revoked API key.' });
    }

    const tenantSummary = await resolveTenantContext(keyRecord.tenantId);
    if (tenantSummary.isTrialExpired) {
      return res.status(402).json({
        error: 'Workspace trial or subscription has expired. Activate your plan in Digitace CRM to resume API lead capture.',
      });
    }

    const body = req.body as Record<string, unknown>;

    // Honeypot spam protection
    if (body._honeypot || body.website_hp) {
      return res.status(202).json({ status: 'accepted', spamFiltered: true });
    }

    const customerName = String(body.name || body.customerName || body.full_name || '').trim();
    const primaryPhone = String(body.phone || body.primaryPhone || body.mobile || '').trim();
    const email = body.email ? String(body.email).trim() : null;

    if (!customerName || !primaryPhone) {
      return res.status(400).json({ error: 'name and phone are required fields.' });
    }

    await db.update(apiKeys).set({ lastUsedAt: new Date() }).where(eq(apiKeys.id, keyRecord.id));

    const dup = await findDuplicateLead(primaryPhone, email, tenantSummary.id);
    if (dup) {
      return res.status(200).json({
        status: 'duplicate',
        message: 'Lead already exists in Digitace CRM.',
        leadCode: dup.leadCode,
      });
    }

    const quota = await enforceTenantMonthlyLeadLimit(tenantSummary.id, 1);
    if (!quota.allowed) {
      return res.status(403).json({ error: quota.error });
    }

    const leadCode = await generateNextLeadCode(tenantSummary.id);
    const sourceName = String(body.source || body.sourceName || 'Website Contact Form');

    const [created] = await db
      .insert(leads)
      .values({
        tenantId: tenantSummary.id,
        leadCode,
        customerName,
        companyName: body.company ? String(body.company) : body.companyName ? String(body.companyName) : null,
        email,
        normalizedEmail: normalizeEmail(email) || null,
        primaryPhone,
        normalizedPhone: normalizePhone(primaryPhone),
        whatsappNumber: body.whatsapp ? String(body.whatsapp) : primaryPhone,
        city: body.city ? String(body.city) : null,
        state: body.state ? String(body.state) : null,
        country: body.country ? String(body.country) : 'India',
        serviceInterestedIn: body.service ? String(body.service) : body.serviceInterestedIn ? String(body.serviceInterestedIn) : null,
        sourceName,
        campaignName: body.campaign ? String(body.campaign) : body.utm_campaign ? String(body.utm_campaign) : null,
        landingPageUrl: body.landingPageUrl ? String(body.landingPageUrl) : body.page_url ? String(body.page_url) : null,
        utmSource: body.utm_source ? String(body.utm_source) : null,
        utmMedium: body.utm_medium ? String(body.utm_medium) : null,
        utmCampaign: body.utm_campaign ? String(body.utm_campaign) : null,
        utmContent: body.utm_content ? String(body.utm_content) : null,
        utmTerm: body.utm_term ? String(body.utm_term) : null,
        estimatedDealValue: String(Number(body.budget || body.estimatedDealValue || 0) || 0),
        notes: body.message || body.notes ? String(body.message || body.notes) : null,
        statusName: 'New',
      })
      .returning();

    await db.insert(leadActivities).values({
      leadId: created.id,
      activityType: 'created',
      title: 'Website Lead Captured via API',
      description: `Captured using API key '${keyRecord.name}' from ${sourceName}`,
    });

    const assignment = await autoAssignLead({ leadId: created.id, tenantId: tenantSummary.id });

    const [webInteg] = await db
      .select()
      .from(integrations)
      .where(and(eq(integrations.tenantId, tenantSummary.id), eq(integrations.platform, 'website_api')))
      .limit(1);
    if (webInteg) {
      await db.insert(integrationLogs).values({
        tenantId: tenantSummary.id,
        integrationId: webInteg.id,
        platform: 'website_api',
        direction: 'inbound',
        status: 'success',
        recordsProcessed: 1,
        recordsCreated: 1,
      });
    }

    return res.status(201).json({
      status: 'created',
      leadId: created.id,
      leadCode: created.leadCode,
      assignedTo: assignment.assignedToName || 'Unassigned',
    });
  } catch (err) {
    console.error('Public lead capture error:', err);
    return res.status(500).json({ error: 'Failed to process lead submission.' });
  }
});

export default router;
