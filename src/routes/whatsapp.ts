import { Router } from 'express';
import { and, asc, desc, eq, ilike, inArray, or } from 'drizzle-orm';
import { db } from '../db/index.ts';
import {
  integrationAccounts,
  integrations,
  leadActivities,
  leads,
  systemSettings,
  users,
  whatsappLogs,
} from '../db/schema.ts';
import { decryptSecret, encryptSecret, maskSecret, normalizePhone } from '../lib/crypto.ts';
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

export interface WhatsAppTemplateItem {
  id: string;
  name: string;
  category: string;
  body: string;
  metaTemplateName?: string;
  languageCode?: string;
}

const DEFAULT_WHATSAPP_TEMPLATES: WhatsAppTemplateItem[] = [
  {
    id: 'tpl_welcome',
    name: 'Welcome & Introduction',
    category: 'First Contact',
    body: 'Hi {{customer_name}}, thank you for connecting with us regarding {{service}}. When would be a good time for a quick 10-minute call today?',
  },
  {
    id: 'tpl_quote',
    name: 'Quotation Follow-up',
    category: 'Sales Follow-up',
    body: 'Hello {{customer_name}}, checking in on the proposal shared for {{company_name}} ({{lead_code}}). Let us know if you would like any revisions or a walkthrough.',
  },
  {
    id: 'tpl_demo',
    name: 'Demo / Meeting Reminder',
    category: 'Meeting',
    body: 'Hi {{customer_name}}, looking forward to our upcoming discussion on {{service}}. Please let us know if you need to reschedule.',
  },
  {
    id: 'tpl_payment',
    name: 'Invoice / Payment Reminder',
    category: 'Billing',
    body: 'Dear {{customer_name}}, this is a gentle reminder regarding your pending invoice with us for {{company_name}}. Please share confirmation once processed.',
  },
  {
    id: 'tpl_checkin',
    name: 'Re-engagement Check-in',
    category: 'Nurture',
    body: 'Hi {{customer_name}}, hope things are going well at {{company_name}}. Are you still exploring {{service}} this quarter?',
  },
];

function cleanWhatsAppDigits(rawPhone: string, defaultCountryCode = '91'): string {
  const digits = String(rawPhone || '').replace(/\D/g, '');
  if (!digits) return '';
  if (digits.length === 10 && defaultCountryCode) {
    return `${defaultCountryCode.replace(/\D/g, '')}${digits}`;
  }
  return digits.replace(/^0+/, '');
}

function interpolateTemplate(
  templateBody: string,
  lead: {
    customerName: string;
    companyName: string | null;
    leadCode: string;
    serviceInterestedIn: string | null;
    city: string | null;
  },
  senderName: string
): string {
  return templateBody
    .replace(/\{\{\s*customer_name\s*\}\}/gi, lead.customerName || 'there')
    .replace(/\{\{\s*company_name\s*\}\}/gi, lead.companyName || 'your team')
    .replace(/\{\{\s*lead_code\s*\}\}/gi, lead.leadCode || '')
    .replace(/\{\{\s*service\s*\}\}/gi, lead.serviceInterestedIn || 'our solutions')
    .replace(/\{\{\s*city\s*\}\}/gi, lead.city || '')
    .replace(/\{\{\s*owner_name\s*\}\}/gi, senderName || 'Sales Team');
}

async function ensureWhatsAppIntegration(tenantId: number) {
  let [integ] = await db
    .select()
    .from(integrations)
    .where(and(eq(integrations.tenantId, tenantId), eq(integrations.platform, 'whatsapp_cloud')))
    .limit(1);

  if (!integ) {
    [integ] = await db
      .insert(integrations)
      .values({
        tenantId,
        platform: 'whatsapp_cloud',
        displayName: 'WhatsApp Business Cloud API',
        authType: 'oauth2',
        isEnabled: false,
        status: 'not_configured',
        configJson: {},
      })
      .returning();
  }
  return integ;
}

async function getTenantWhatsAppNumbers(tenantId: number) {
  const integ = await ensureWhatsAppIntegration(tenantId);
  const accounts = await db
    .select()
    .from(integrationAccounts)
    .where(eq(integrationAccounts.integrationId, integ.id))
    .orderBy(asc(integrationAccounts.id));

  const numbers = accounts.map((a) => {
    const meta = (a.fieldMappingJson || {}) as Record<string, string>;
    const rawToken = a.accessTokenEncrypted ? decryptSecret(a.accessTokenEncrypted) : '';
    return {
      id: a.id,
      label: a.accountName,
      phoneNumber: a.externalAccountId || '',
      phoneNumberId: a.pageId || '',
      wabaId: meta.wabaId || '',
      mode: (meta.mode === 'cloud_api' ? 'cloud_api' : 'wa_web') as 'cloud_api' | 'wa_web',
      defaultCountryCode: meta.defaultCountryCode || '91',
      isDefault: meta.isDefault === 'true',
      verifiedStatus: meta.verifiedStatus || (meta.mode === 'wa_web' ? 'ready' : 'unverified'),
      hasAccessToken: Boolean(rawToken),
      maskedToken: rawToken ? maskSecret(rawToken) : '',
      isActive: a.isActive,
      createdAt: a.createdAt,
      _decryptedToken: rawToken,
    };
  });

  // Backwards-compatible fallback if user configured whatsapp_cloud directly inside IntegrationsView
  const cfg = (integ.configJson || {}) as Record<string, string>;
  if (numbers.length === 0 && cfg.phoneNumberId) {
    numbers.push({
      id: -integ.id,
      label: 'Primary WhatsApp Cloud API',
      phoneNumber: cfg.displayPhone || cfg.phoneNumberId,
      phoneNumberId: cfg.phoneNumberId,
      wabaId: cfg.wabaId || '',
      mode: 'cloud_api',
      defaultCountryCode: '91',
      isDefault: true,
      verifiedStatus: integ.status === 'verified' ? 'verified' : 'unverified',
      hasAccessToken: Boolean(cfg.accessToken),
      maskedToken: cfg.accessToken ? maskSecret(cfg.accessToken) : '',
      isActive: integ.isEnabled,
      createdAt: integ.createdAt,
      _decryptedToken: cfg.accessToken || '',
    });
  }

  return { integ, numbers };
}

async function getTenantWhatsAppTemplates(tenantId: number): Promise<WhatsAppTemplateItem[]> {
  const [setting] = await db
    .select()
    .from(systemSettings)
    .where(and(eq(systemSettings.tenantId, tenantId), eq(systemSettings.key, 'whatsapp_templates')))
    .limit(1);

  if (setting && Array.isArray(setting.valueJson)) {
    return setting.valueJson as WhatsAppTemplateItem[];
  }
  return DEFAULT_WHATSAPP_TEMPLATES;
}

export async function dispatchWhatsAppMessageToTarget(params: {
  tenantId: number;
  userId: number;
  leadId: number;
  toNumber: string;
  message: string;
  senderNumberId?: number | null;
  templateName?: string | null;
  metaTemplateName?: string | null;
  languageCode?: string | null;
}) {
  const { tenantId, userId, leadId, toNumber, message, senderNumberId, templateName, metaTemplateName, languageCode } = params;
  const { numbers } = await getTenantWhatsAppNumbers(tenantId);
  const activeNumbers = numbers.filter((n) => n.isActive);

  let chosen = senderNumberId
    ? activeNumbers.find((n) => n.id === Number(senderNumberId)) || numbers.find((n) => n.id === Number(senderNumberId))
    : activeNumbers.find((n) => n.isDefault) || activeNumbers[0];

  const defaultCC = chosen?.defaultCountryCode || '91';
  const cleanDigits = cleanWhatsAppDigits(toNumber, defaultCC);
  const waLink = cleanDigits ? `https://wa.me/${cleanDigits}?text=${encodeURIComponent(message)}` : null;

  let status = 'logged';
  let providerMessageId: string | null = null;
  let errorMessage: string | null = null;
  let modeUsed: 'cloud_api' | 'wa_web' = 'wa_web';

  if (chosen && chosen.mode === 'cloud_api' && chosen.phoneNumberId && chosen._decryptedToken) {
    modeUsed = 'cloud_api';
    try {
      const payload = metaTemplateName
        ? {
            messaging_product: 'whatsapp',
            to: cleanDigits,
            type: 'template',
            template: {
              name: metaTemplateName.trim(),
              language: { code: (languageCode || 'en_US').trim() },
            },
          }
        : {
            messaging_product: 'whatsapp',
            recipient_type: 'individual',
            to: cleanDigits,
            type: 'text',
            text: { preview_url: false, body: message },
          };

      const resp = await fetch(
        `https://graph.facebook.com/v21.0/${encodeURIComponent(chosen.phoneNumberId)}/messages`,
        {
          method: 'POST',
          headers: {
            Authorization: `Bearer ${chosen._decryptedToken}`,
            'Content-Type': 'application/json',
          },
          body: JSON.stringify(payload),
        }
      );

      const data = (await resp.json().catch(() => ({}))) as {
        messages?: Array<{ id: string }>;
        error?: { message?: string };
      };

      if (resp.ok && data.messages?.[0]?.id) {
        status = 'sent';
        providerMessageId = data.messages[0].id;
      } else {
        status = 'failed';
        errorMessage = data.error?.message || `Meta WhatsApp API returned HTTP ${resp.status}`;
      }
    } catch (err: any) {
      status = 'failed';
      errorMessage = err?.message || 'Network error while calling Meta WhatsApp Cloud API';
    }
  }

  const [waLog] = await db
    .insert(whatsappLogs)
    .values({
      leadId,
      userId,
      toNumber: toNumber.trim(),
      message,
      templateName: templateName || metaTemplateName || null,
      providerMessageId,
      status,
      errorMessage,
    })
    .returning();

  await db.update(leads).set({ lastContactDate: new Date(), updatedAt: new Date() }).where(eq(leads.id, leadId));

  await db.insert(leadActivities).values({
    leadId,
    userId,
    activityType: 'whatsapp',
    title:
      modeUsed === 'cloud_api'
        ? status === 'sent'
          ? 'WhatsApp Message Sent (Cloud API)'
          : 'WhatsApp Cloud API Send Failed'
        : 'WhatsApp Message Prepared & Logged',
    description: `To ${toNumber}${chosen ? ` via ${chosen.label}` : ''}: ${message.slice(0, 120)}${errorMessage ? ` (Error: ${errorMessage})` : ''}`,
  });

  return {
    log: waLog,
    modeUsed,
    senderLabel: chosen?.label || null,
    waLink,
    errorMessage,
  };
}

// GET /api/whatsapp/overview — Sender numbers, templates, authorized leads, and message logs
router.get('/overview', requireAuth, async (req: AuthRequest, res) => {
  try {
    const user = req.currentUser!;
    const tenantId = user.tenantId;
    const search = String(req.query.search || '').trim();
    const allowedIds = await getAccessibleSubordinateIds(user);

    const leadConds = [eq(leads.tenantId, tenantId)];
    if (allowedIds.length > 0) {
      if (user.roleSlug === 'lead_generator') {
        leadConds.push(or(inArray(leads.assignedToId, allowedIds), eq(leads.createdById, user.id))!);
      } else if (user.roleSlug === 'sales_manager' || user.roleSlug === 'team_leader') {
        leadConds.push(
          or(
            inArray(leads.assignedToId, allowedIds),
            eq(leads.salesManagerId, user.id),
            user.teamId ? eq(leads.teamId, user.teamId) : eq(leads.assignedToId, user.id)
          )!
        );
      } else {
        leadConds.push(inArray(leads.assignedToId, allowedIds));
      }
    }
    if (search) {
      const q = `%${search}%`;
      leadConds.push(
        or(
          ilike(leads.customerName, q),
          ilike(leads.companyName, q),
          ilike(leads.primaryPhone, q),
          ilike(leads.whatsappNumber, q),
          ilike(leads.leadCode, q)
        )!
      );
    }

    const [{ numbers }, templates, leadRows, tenantUsers] = await Promise.all([
      getTenantWhatsAppNumbers(tenantId),
      getTenantWhatsAppTemplates(tenantId),
      db
        .select({
          id: leads.id,
          leadCode: leads.leadCode,
          customerName: leads.customerName,
          companyName: leads.companyName,
          primaryPhone: leads.primaryPhone,
          whatsappNumber: leads.whatsappNumber,
          email: leads.email,
          city: leads.city,
          serviceInterestedIn: leads.serviceInterestedIn,
          statusName: leads.statusName,
          assignedToId: leads.assignedToId,
          lastContactDate: leads.lastContactDate,
        })
        .from(leads)
        .where(and(...leadConds))
        .orderBy(desc(leads.updatedAt))
        .limit(150),
      db.select({ id: users.id, fullName: users.fullName }).from(users).where(eq(users.tenantId, tenantId)),
    ]);

    const userMap = new Map(tenantUsers.map((u) => [u.id, u.fullName]));

    // Load recent WhatsApp logs scoped strictly to this tenant's authorized leads
    const allTenantLeadIdsRows = await db
      .select({ id: leads.id, customerName: leads.customerName, leadCode: leads.leadCode, companyName: leads.companyName })
      .from(leads)
      .where(eq(leads.tenantId, tenantId));
    const leadInfoMap = new Map(allTenantLeadIdsRows.map((l) => [l.id, l]));
    const authorizedLeadIds =
      allowedIds.length > 0 ? leadRows.map((l) => l.id) : allTenantLeadIdsRows.map((l) => l.id);

    const logsRows =
      authorizedLeadIds.length > 0
        ? await db
            .select()
            .from(whatsappLogs)
            .where(inArray(whatsappLogs.leadId, authorizedLeadIds))
            .orderBy(desc(whatsappLogs.createdAt))
            .limit(100)
        : [];

    const safeNumbers = numbers.map(({ _decryptedToken, ...rest }) => rest);

    return res.json({
      numbers: safeNumbers,
      templates,
      leads: leadRows.map((l) => ({
        ...l,
        assignedToName: l.assignedToId ? userMap.get(l.assignedToId) || null : null,
      })),
      logs: logsRows.map((log) => {
        const lInfo = log.leadId ? leadInfoMap.get(log.leadId) : undefined;
        return {
          ...log,
          customerName: lInfo?.customerName || 'Lead',
          leadCode: lInfo?.leadCode || '',
          companyName: lInfo?.companyName || null,
          senderName: log.userId ? userMap.get(log.userId) || 'CRM User' : 'System',
        };
      }),
      stats: {
        configuredNumbers: safeNumbers.filter((n) => n.isActive).length,
        totalMessages: logsRows.length,
        sentViaApi: logsRows.filter((m) => ['sent', 'delivered', 'read'].includes(m.status)).length,
        deliveredOrRead: logsRows.filter((m) => ['delivered', 'read'].includes(m.status)).length,
        loggedWeb: logsRows.filter((m) => m.status === 'logged').length,
        failed: logsRows.filter((m) => m.status === 'failed').length,
      },
    });
  } catch (err) {
    console.error('WhatsApp overview error:', err);
    return res.status(500).json({ error: 'Failed to load WhatsApp messaging workspace.' });
  }
});

// POST /api/whatsapp/numbers — Add a new WhatsApp Business Number (Cloud API or WhatsApp Web)
router.post(
  '/numbers',
  requireAuth,
  requireActiveSubscription,
  requirePermission('integrations:manage'),
  async (req: AuthRequest, res) => {
    try {
      const tenantId = req.currentUser!.tenantId;
      const {
        label,
        phoneNumber,
        mode = 'wa_web',
        phoneNumberId,
        wabaId,
        accessToken,
        defaultCountryCode = '91',
        isDefault = false,
      } = req.body as {
        label?: string;
        phoneNumber?: string;
        mode?: 'cloud_api' | 'wa_web';
        phoneNumberId?: string;
        wabaId?: string;
        accessToken?: string;
        defaultCountryCode?: string;
        isDefault?: boolean;
      };

      const cleanLabel = String(label || '').trim();
      const cleanPhone = String(phoneNumber || '').trim();
      const normPhone = normalizePhone(cleanPhone);

      if (!cleanLabel || !cleanPhone || normPhone.length < 7) {
        return res.status(400).json({ error: 'Number Label and a valid WhatsApp Phone Number (min 7 digits) are required.' });
      }
      if (mode === 'cloud_api' && (!phoneNumberId?.trim() || !accessToken?.trim())) {
        return res.status(400).json({
          error: 'Meta Phone Number ID and System User Access Token are required for Cloud API mode.',
        });
      }

      const integ = await ensureWhatsAppIntegration(tenantId);
      const existingAccounts = await db
        .select()
        .from(integrationAccounts)
        .where(eq(integrationAccounts.integrationId, integ.id));

      const makeDefault = Boolean(isDefault) || existingAccounts.length === 0;
      if (makeDefault) {
        for (const acc of existingAccounts) {
          const fm = { ...((acc.fieldMappingJson || {}) as Record<string, string>), isDefault: 'false' };
          await db.update(integrationAccounts).set({ fieldMappingJson: fm }).where(eq(integrationAccounts.id, acc.id));
        }
      }

      const [created] = await db
        .insert(integrationAccounts)
        .values({
          integrationId: integ.id,
          accountName: cleanLabel,
          externalAccountId: cleanPhone,
          pageId: mode === 'cloud_api' ? phoneNumberId?.trim() || null : null,
          accessTokenEncrypted: mode === 'cloud_api' && accessToken?.trim() ? encryptSecret(accessToken.trim()) : null,
          fieldMappingJson: {
            mode,
            wabaId: wabaId?.trim() || '',
            defaultCountryCode: String(defaultCountryCode || '91').replace(/\D/g, '') || '91',
            isDefault: makeDefault ? 'true' : 'false',
            verifiedStatus: mode === 'wa_web' ? 'ready' : 'unverified',
          },
          isActive: true,
        })
        .returning();

      await db
        .update(integrations)
        .set({
          isEnabled: true,
          status: mode === 'wa_web' && integ.status === 'not_configured' ? 'verified' : integ.status,
          updatedAt: new Date(),
        })
        .where(eq(integrations.id, integ.id));

      await logAudit({
        tenantId,
        userId: req.currentUser!.id,
        action: 'whatsapp_number_added',
        module: 'whatsapp',
        entityType: 'integration_account',
        entityId: created.id,
        newValues: { label: cleanLabel, phoneNumber: cleanPhone, mode },
        req,
      });

      return res.status(201).json({
        number: {
          id: created.id,
          label: created.accountName,
          phoneNumber: created.externalAccountId,
          phoneNumberId: created.pageId || '',
          mode,
          isDefault: makeDefault,
          isActive: created.isActive,
        },
      });
    } catch (err) {
      console.error('Add WhatsApp number error:', err);
      return res.status(500).json({ error: 'Failed to add WhatsApp number.' });
    }
  }
);

// PATCH /api/whatsapp/numbers/:id — Update or set default WhatsApp number
router.patch(
  '/numbers/:id',
  requireAuth,
  requireActiveSubscription,
  requirePermission('integrations:manage'),
  async (req: AuthRequest, res) => {
    try {
      const tenantId = req.currentUser!.tenantId;
      const accountId = Number(req.params.id);
      if (!accountId || accountId < 0) return res.status(400).json({ error: 'Invalid WhatsApp number ID.' });

      const integ = await ensureWhatsAppIntegration(tenantId);
      const [existing] = await db
        .select()
        .from(integrationAccounts)
        .where(and(eq(integrationAccounts.id, accountId), eq(integrationAccounts.integrationId, integ.id)))
        .limit(1);

      if (!existing) return res.status(404).json({ error: 'WhatsApp number not found.' });

      const body = req.body as Record<string, unknown>;
      const prevMeta = (existing.fieldMappingJson || {}) as Record<string, string>;
      const nextMeta: Record<string, string> = { ...prevMeta };

      if (body.mode === 'cloud_api' || body.mode === 'wa_web') nextMeta.mode = body.mode;
      if (body.wabaId !== undefined) nextMeta.wabaId = String(body.wabaId || '').trim();
      if (body.defaultCountryCode !== undefined) {
        nextMeta.defaultCountryCode = String(body.defaultCountryCode || '91').replace(/\D/g, '') || '91';
      }

      if (body.isDefault === true) {
        const allAccs = await db
          .select()
          .from(integrationAccounts)
          .where(eq(integrationAccounts.integrationId, integ.id));
        for (const a of allAccs) {
          if (a.id !== accountId) {
            const m = { ...((a.fieldMappingJson || {}) as Record<string, string>), isDefault: 'false' };
            await db.update(integrationAccounts).set({ fieldMappingJson: m }).where(eq(integrationAccounts.id, a.id));
          }
        }
        nextMeta.isDefault = 'true';
      }

      const updates: Record<string, unknown> = {
        fieldMappingJson: nextMeta,
        updatedAt: new Date(),
      };
      if (body.label !== undefined && String(body.label).trim()) updates.accountName = String(body.label).trim();
      if (body.phoneNumber !== undefined && String(body.phoneNumber).trim()) {
        updates.externalAccountId = String(body.phoneNumber).trim();
      }
      if (body.phoneNumberId !== undefined) updates.pageId = String(body.phoneNumberId || '').trim() || null;
      if (body.isActive !== undefined) updates.isActive = Boolean(body.isActive);
      if (typeof body.accessToken === 'string' && body.accessToken.trim() && !body.accessToken.includes('••')) {
        updates.accessTokenEncrypted = encryptSecret(body.accessToken.trim());
      }

      const [updated] = await db
        .update(integrationAccounts)
        .set(updates)
        .where(eq(integrationAccounts.id, accountId))
        .returning();

      return res.json({ number: updated });
    } catch (err) {
      console.error('Update WhatsApp number error:', err);
      return res.status(500).json({ error: 'Failed to update WhatsApp number.' });
    }
  }
);

// POST /api/whatsapp/numbers/:id/verify — Real Meta Graph API check for Cloud API number
router.post(
  '/numbers/:id/verify',
  requireAuth,
  requireActiveSubscription,
  requirePermission('integrations:manage'),
  async (req: AuthRequest, res) => {
    try {
      const tenantId = req.currentUser!.tenantId;
      const accountId = Number(req.params.id);
      const integ = await ensureWhatsAppIntegration(tenantId);

      const [acc] = await db
        .select()
        .from(integrationAccounts)
        .where(and(eq(integrationAccounts.id, accountId), eq(integrationAccounts.integrationId, integ.id)))
        .limit(1);
      if (!acc) return res.status(404).json({ error: 'WhatsApp number not found.' });

      const meta = (acc.fieldMappingJson || {}) as Record<string, string>;
      if (meta.mode !== 'cloud_api') {
        return res.json({ verified: true, message: 'WhatsApp Web / Business App number is active and ready for click-to-send.' });
      }
      const token = acc.accessTokenEncrypted ? decryptSecret(acc.accessTokenEncrypted) : '';
      if (!acc.pageId || !token) {
        return res.status(400).json({ error: 'Meta Phone Number ID and Access Token are required to verify Cloud API.' });
      }

      const resp = await fetch(`https://graph.facebook.com/v21.0/${encodeURIComponent(acc.pageId)}`, {
        headers: { Authorization: `Bearer ${token}` },
      });
      const data = (await resp.json().catch(() => ({}))) as {
        id?: string;
        display_phone_number?: string;
        verified_name?: string;
        error?: { message?: string };
      };

      if (resp.ok && data.id) {
        const nextMeta = { ...meta, verifiedStatus: 'verified' };
        await db
          .update(integrationAccounts)
          .set({
            fieldMappingJson: nextMeta,
            externalAccountId: data.display_phone_number || acc.externalAccountId,
            updatedAt: new Date(),
          })
          .where(eq(integrationAccounts.id, acc.id));

        return res.json({
          verified: true,
          message: `Verified Meta Cloud API (${data.verified_name || data.display_phone_number || data.id})`,
        });
      }

      const nextMeta = { ...meta, verifiedStatus: 'error' };
      await db.update(integrationAccounts).set({ fieldMappingJson: nextMeta }).where(eq(integrationAccounts.id, acc.id));
      return res.status(400).json({
        verified: false,
        error: data.error?.message || `Meta Graph API returned HTTP ${resp.status}`,
      });
    } catch (err: any) {
      console.error('Verify WhatsApp number error:', err);
      return res.status(500).json({ error: err?.message || 'Verification failed.' });
    }
  }
);

// DELETE /api/whatsapp/numbers/:id — Remove a configured WhatsApp number
router.delete(
  '/numbers/:id',
  requireAuth,
  requireActiveSubscription,
  requirePermission('integrations:manage'),
  async (req: AuthRequest, res) => {
    try {
      const tenantId = req.currentUser!.tenantId;
      const accountId = Number(req.params.id);
      const integ = await ensureWhatsAppIntegration(tenantId);

      const [existing] = await db
        .select()
        .from(integrationAccounts)
        .where(and(eq(integrationAccounts.id, accountId), eq(integrationAccounts.integrationId, integ.id)))
        .limit(1);
      if (!existing) return res.status(404).json({ error: 'WhatsApp number not found.' });

      await db.delete(integrationAccounts).where(eq(integrationAccounts.id, accountId));
      await logAudit({
        tenantId,
        userId: req.currentUser!.id,
        action: 'whatsapp_number_deleted',
        module: 'whatsapp',
        entityType: 'integration_account',
        entityId: accountId,
        oldValues: { label: existing.accountName, phoneNumber: existing.externalAccountId },
        req,
      });

      return res.json({ success: true });
    } catch (err) {
      console.error('Delete WhatsApp number error:', err);
      return res.status(500).json({ error: 'Failed to remove WhatsApp number.' });
    }
  }
);

// POST /api/whatsapp/templates — Add or update reusable WhatsApp message template
router.post('/templates', requireAuth, requireActiveSubscription, async (req: AuthRequest, res) => {
  try {
    const tenantId = req.currentUser!.tenantId;
    const { name, category = 'General', body, metaTemplateName, languageCode = 'en_US' } = req.body as Partial<WhatsAppTemplateItem>;
    if (!name?.trim() || !body?.trim()) {
      return res.status(400).json({ error: 'Template Name and Message Body are required.' });
    }

    const current = await getTenantWhatsAppTemplates(tenantId);
    const created: WhatsAppTemplateItem = {
      id: `tpl_${Date.now()}`,
      name: name.trim(),
      category: category.trim() || 'General',
      body: body.trim(),
      metaTemplateName: metaTemplateName?.trim() || undefined,
      languageCode: languageCode?.trim() || 'en_US',
    };
    const next = [created, ...current];

    await db
      .insert(systemSettings)
      .values({
        tenantId,
        key: 'whatsapp_templates',
        category: 'whatsapp',
        valueJson: next,
        description: 'Reusable CRM WhatsApp message templates',
        updatedById: req.currentUser!.id,
      })
      .onConflictDoUpdate({
        target: [systemSettings.tenantId, systemSettings.key],
        set: { valueJson: next, updatedById: req.currentUser!.id, updatedAt: new Date() },
      });

    return res.status(201).json({ template: created, templates: next });
  } catch (err) {
    console.error('Save WhatsApp template error:', err);
    return res.status(500).json({ error: 'Failed to save WhatsApp template.' });
  }
});

// DELETE /api/whatsapp/templates/:tplId
router.delete('/templates/:tplId', requireAuth, requireActiveSubscription, async (req: AuthRequest, res) => {
  try {
    const tenantId = req.currentUser!.tenantId;
    const tplId = req.params.tplId;
    const current = await getTenantWhatsAppTemplates(tenantId);
    const next = current.filter((t) => t.id !== tplId);

    await db
      .insert(systemSettings)
      .values({
        tenantId,
        key: 'whatsapp_templates',
        category: 'whatsapp',
        valueJson: next,
        description: 'Reusable CRM WhatsApp message templates',
        updatedById: req.currentUser!.id,
      })
      .onConflictDoUpdate({
        target: [systemSettings.tenantId, systemSettings.key],
        set: { valueJson: next, updatedById: req.currentUser!.id, updatedAt: new Date() },
      });

    return res.json({ templates: next });
  } catch (err) {
    console.error('Delete WhatsApp template error:', err);
    return res.status(500).json({ error: 'Failed to delete template.' });
  }
});

// POST /api/whatsapp/send — Send personalized WhatsApp message to one or multiple leads
router.post('/send', requireAuth, requireActiveSubscription, async (req: AuthRequest, res) => {
  try {
    const user = req.currentUser!;
    const tenantId = user.tenantId;
    const {
      leadIds,
      leadId,
      toNumber,
      saveNumberToLead = false,
      senderNumberId = null,
      message,
      templateName = null,
      metaTemplateName = null,
      languageCode = 'en_US',
    } = req.body as {
      leadIds?: number[];
      leadId?: number;
      toNumber?: string;
      saveNumberToLead?: boolean;
      senderNumberId?: number | null;
      message?: string;
      templateName?: string | null;
      metaTemplateName?: string | null;
      languageCode?: string | null;
    };

    const targetIds = Array.isArray(leadIds) && leadIds.length > 0 ? leadIds : leadId ? [Number(leadId)] : [];
    if (targetIds.length === 0) {
      return res.status(400).json({ error: 'Select at least one lead to send a WhatsApp message.' });
    }
    if (targetIds.length > 100) {
      return res.status(400).json({ error: 'Maximum 100 leads per WhatsApp dispatch batch.' });
    }
    if (!message || !message.trim()) {
      return res.status(400).json({ error: 'Message content is required.' });
    }

    const targetLeads = await db
      .select()
      .from(leads)
      .where(and(eq(leads.tenantId, tenantId), inArray(leads.id, targetIds)));

    if (targetLeads.length === 0) {
      return res.status(404).json({ error: 'No matching leads found in your organization.' });
    }

    for (const l of targetLeads) {
      if (!(await canAccessLead(user, l))) {
        return res.status(403).json({ error: `Forbidden: you do not have access to lead ${l.leadCode}.` });
      }
    }

    const results = [];
    for (const l of targetLeads) {
      const recipientPhone =
        targetLeads.length === 1 && toNumber && toNumber.trim()
          ? toNumber.trim()
          : l.whatsappNumber || l.primaryPhone;

      if (!recipientPhone || normalizePhone(recipientPhone).length < 7) {
        results.push({
          leadId: l.id,
          leadCode: l.leadCode,
          customerName: l.customerName,
          toNumber: recipientPhone || '',
          status: 'failed',
          errorMessage: 'Lead does not have a valid phone / WhatsApp number.',
          waLink: null,
        });
        continue;
      }

      if (targetLeads.length === 1 && saveNumberToLead && toNumber && toNumber.trim()) {
        await db
          .update(leads)
          .set({ whatsappNumber: toNumber.trim(), updatedAt: new Date() })
          .where(and(eq(leads.id, l.id), eq(leads.tenantId, tenantId)));
      }

      const personalized = interpolateTemplate(message.trim(), l, user.fullName);
      const dispatched = await dispatchWhatsAppMessageToTarget({
        tenantId,
        userId: user.id,
        leadId: l.id,
        toNumber: recipientPhone,
        message: personalized,
        senderNumberId,
        templateName,
        metaTemplateName,
        languageCode,
      });

      results.push({
        leadId: l.id,
        leadCode: l.leadCode,
        customerName: l.customerName,
        toNumber: recipientPhone,
        message: personalized,
        status: dispatched.log.status,
        modeUsed: dispatched.modeUsed,
        senderLabel: dispatched.senderLabel,
        waLink: dispatched.waLink,
        errorMessage: dispatched.errorMessage,
        logId: dispatched.log.id,
      });
    }

    await logAudit({
      tenantId,
      userId: user.id,
      action: 'whatsapp_messages_dispatched',
      module: 'whatsapp',
      newValues: {
        count: results.length,
        sentCount: results.filter((r) => r.status === 'sent').length,
        loggedCount: results.filter((r) => r.status === 'logged').length,
        failedCount: results.filter((r) => r.status === 'failed').length,
      },
      req,
    });

    return res.status(201).json({ results });
  } catch (err) {
    console.error('WhatsApp send error:', err);
    return res.status(500).json({ error: 'Failed to send WhatsApp message.' });
  }
});

export default router;
