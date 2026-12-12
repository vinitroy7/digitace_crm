import { Router } from 'express';
import { and, desc, eq, ilike, inArray, isNull, or } from 'drizzle-orm';
import { db } from '../db/index.ts';
import {
  emailLogs,
  integrations,
  leadActivities,
  leads,
  systemSettings,
  users,
} from '../db/schema.ts';
import { encryptSecret, maskSecret, normalizeEmail } from '../lib/crypto.ts';
import {
  AuthRequest,
  canAccessLead,
  getAccessibleSubordinateIds,
  logAudit,
  requireActiveSubscription,
  requireAuth,
  requirePermission,
} from '../middleware/auth.ts';
import {
  getTenantEmailSecuritySettings,
  getTenantSmtpConfig,
  saveTenantEmailSecuritySettings,
  sendCrmEmail,
  verifySmtpCredentials,
} from '../services/mailerService.ts';

const router = Router();

export interface EmailTemplateItem {
  id: string;
  name: string;
  category: string;
  subject: string;
  body: string;
}

const DEFAULT_EMAIL_TEMPLATES: EmailTemplateItem[] = [
  {
    id: 'etpl_welcome',
    name: 'Welcome & Intro Deck',
    category: 'First Contact',
    subject: 'Thank you for connecting with us — {{service}}',
    body: 'Hi {{customer_name}},\n\nThank you for reaching out regarding {{service}} for {{company_name}}. I would love to schedule a brief 15-minute discovery call to understand your requirements and share a tailored walkthrough.\n\nPlease let me know a convenient time slot today or tomorrow.\n\nBest regards,\n{{owner_name}}',
  },
  {
    id: 'etpl_proposal',
    name: 'Proposal & Quotation Follow-up',
    category: 'Sales Follow-up',
    subject: 'Following up on proposal for {{company_name}} ({{lead_code}})',
    body: 'Hello {{customer_name}},\n\nI am checking in regarding the quotation we shared for {{company_name}} ({{service}}). Please let us know if you need any commercial revisions or technical clarifications.\n\nWarm regards,\n{{owner_name}}',
  },
  {
    id: 'etpl_meeting',
    name: 'Demo / Discovery Meeting Confirmation',
    category: 'Meeting',
    subject: 'Confirming our discussion — {{company_name}}',
    body: 'Hi {{customer_name}},\n\nLooking forward to our upcoming conversation about {{service}} for {{company_name}}. Feel free to reply to this email if you would like to add any agenda topics or team members.\n\nRegards,\n{{owner_name}}',
  },
  {
    id: 'etpl_billing',
    name: 'Invoice & Payment Reminder',
    category: 'Billing',
    subject: 'Payment Reminder — {{company_name}}',
    body: 'Dear {{customer_name}},\n\nThis is a polite reminder regarding your pending invoice with our accounts team for {{company_name}}. Kindly share payment confirmation or let us know if you need a revised copy.\n\nThank you,\n{{owner_name}}',
  },
  {
    id: 'etpl_nurture',
    name: 'Quarterly Check-in',
    category: 'Nurture',
    subject: 'Checking in — {{service}} plans at {{company_name}}',
    body: 'Hi {{customer_name}},\n\nHope business is going great at {{company_name}}! Wanted to check if you are revisiting your plans around {{service}} this month.\n\nBest regards,\n{{owner_name}}',
  },
];

function interpolateEmailText(
  text: string,
  lead: {
    customerName: string;
    companyName: string | null;
    leadCode: string;
    serviceInterestedIn: string | null;
    city: string | null;
  },
  senderName: string
): string {
  return text
    .replace(/\{\{\s*customer_name\s*\}\}/gi, lead.customerName || 'there')
    .replace(/\{\{\s*company_name\s*\}\}/gi, lead.companyName || 'your organization')
    .replace(/\{\{\s*lead_code\s*\}\}/gi, lead.leadCode || '')
    .replace(/\{\{\s*service\s*\}\}/gi, lead.serviceInterestedIn || 'our solutions')
    .replace(/\{\{\s*city\s*\}\}/gi, lead.city || '')
    .replace(/\{\{\s*owner_name\s*\}\}/gi, senderName || 'Sales Team');
}

async function ensureSmtpIntegration(tenantId: number) {
  let [integ] = await db
    .select()
    .from(integrations)
    .where(and(eq(integrations.tenantId, tenantId), eq(integrations.platform, 'smtp_email')))
    .limit(1);

  if (!integ) {
    [integ] = await db
      .insert(integrations)
      .values({
        tenantId,
        platform: 'smtp_email',
        displayName: 'SMTP / Gmail Outbound Email',
        authType: 'smtp',
        isEnabled: false,
        status: 'not_configured',
        configJson: {},
      })
      .returning();
  }
  return integ;
}

async function getTenantEmailTemplates(tenantId: number): Promise<EmailTemplateItem[]> {
  const [row] = await db
    .select()
    .from(systemSettings)
    .where(and(eq(systemSettings.tenantId, tenantId), eq(systemSettings.key, 'email_templates')))
    .limit(1);

  if (row && Array.isArray(row.valueJson)) {
    return row.valueJson as EmailTemplateItem[];
  }
  return DEFAULT_EMAIL_TEMPLATES;
}

// GET /api/email/overview — SMTP config status, security policies, templates, leads & email logs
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
          ilike(leads.email, q),
          ilike(leads.leadCode, q)
        )!
      );
    }

    const [smtpInteg, smtpResolved, securitySettings, templates, leadRows, tenantUsers, allTenantLeads] =
      await Promise.all([
        ensureSmtpIntegration(tenantId),
        getTenantSmtpConfig(tenantId),
        getTenantEmailSecuritySettings(tenantId),
        getTenantEmailTemplates(tenantId),
        db
          .select({
            id: leads.id,
            leadCode: leads.leadCode,
            customerName: leads.customerName,
            companyName: leads.companyName,
            email: leads.email,
            primaryPhone: leads.primaryPhone,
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
        db.select({ id: users.id, fullName: users.fullName, email: users.email }).from(users).where(eq(users.tenantId, tenantId)),
        db
          .select({ id: leads.id, customerName: leads.customerName, leadCode: leads.leadCode, companyName: leads.companyName })
          .from(leads)
          .where(eq(leads.tenantId, tenantId)),
      ]);

    const userMap = new Map(tenantUsers.map((u) => [u.id, u]));
    const leadMap = new Map(allTenantLeads.map((l) => [l.id, l]));

    const authorizedLeadIds =
      allowedIds.length > 0 ? leadRows.map((l) => l.id) : allTenantLeads.map((l) => l.id);
    const canSeeOrgSystemMails = user.roleSlug === 'super_admin' || user.roleSlug === 'admin';
    const tenantUserIds = canSeeOrgSystemMails ? tenantUsers.map((u) => u.id) : [user.id];

    const logScopeConds = [];
    if (authorizedLeadIds.length > 0) {
      logScopeConds.push(inArray(emailLogs.leadId, authorizedLeadIds));
    }
    if (tenantUserIds.length > 0) {
      logScopeConds.push(and(isNull(emailLogs.leadId), inArray(emailLogs.userId, tenantUserIds))!);
    }

    const logRows =
      logScopeConds.length > 0
        ? await db
            .select()
            .from(emailLogs)
            .where(or(...logScopeConds)!)
            .orderBy(desc(emailLogs.createdAt))
            .limit(100)
        : [];

    return res.json({
      smtp: {
        configured: smtpResolved.configured,
        source: smtpResolved.source,
        status: smtpInteg.status,
        host: smtpResolved.host,
        port: String(smtpResolved.port || 587),
        secure: smtpResolved.secure,
        user: smtpResolved.user,
        from: smtpResolved.from,
        fromName: smtpResolved.fromName,
        hasPassword: Boolean(smtpResolved.pass),
        maskedPass: smtpResolved.pass ? maskSecret(smtpResolved.pass) : '',
      },
      securitySettings,
      templates,
      leads: leadRows.map((l) => ({
        ...l,
        assignedToName: l.assignedToId ? userMap.get(l.assignedToId)?.fullName || null : null,
      })),
      logs: logRows.map((log) => {
        const lInfo = log.leadId ? leadMap.get(log.leadId) : undefined;
        const uInfo = log.userId ? userMap.get(log.userId) : undefined;
        return {
          ...log,
          category: log.leadId ? 'lead' : 'system',
          customerName: lInfo?.customerName || uInfo?.fullName || 'System Notification',
          leadCode: lInfo?.leadCode || (log.leadId ? '' : 'AUTH/HR'),
          senderName: uInfo?.fullName || 'CRM System',
        };
      }),
      stats: {
        smtpConfigured: smtpResolved.configured,
        totalEmails: logRows.length,
        sentViaSmtp: logRows.filter((m) => m.status === 'sent' || m.status === 'delivered').length,
        loggedDrafts: logRows.filter((m) => m.status === 'logged').length,
        failed: logRows.filter((m) => m.status === 'failed').length,
      },
    });
  } catch (err) {
    console.error('Email overview error:', err);
    return res.status(500).json({ error: 'Failed to load email workspace.' });
  }
});

// PATCH /api/email/settings — Save SMTP configuration and email security automation settings
router.patch(
  '/settings',
  requireAuth,
  requireActiveSubscription,
  requirePermission('integrations:manage'),
  async (req: AuthRequest, res) => {
    try {
      const tenantId = req.currentUser!.tenantId;
      const {
        smtpHost,
        smtpPort,
        smtpSecure,
        smtpUser,
        smtpPass,
        smtpFrom,
        smtpFromName,
        sendWelcomeEmailOnEmployeeAdd,
        requireLoginVerificationCode,
        sendLoginConfirmationAlert,
      } = req.body as Record<string, unknown>;

      const integ = await ensureSmtpIntegration(tenantId);
      const prevCfg = (integ.configJson || {}) as Record<string, string>;
      const nextCfg: Record<string, string> = { ...prevCfg };

      if (smtpHost !== undefined) nextCfg.smtpHost = String(smtpHost || '').trim();
      if (smtpPort !== undefined) nextCfg.smtpPort = String(Number(smtpPort) || 587);
      if (smtpSecure !== undefined) nextCfg.smtpSecure = smtpSecure ? 'true' : 'false';
      if (smtpUser !== undefined) nextCfg.smtpUser = String(smtpUser || '').trim();
      if (smtpFrom !== undefined) nextCfg.smtpFrom = String(smtpFrom || '').trim();
      if (smtpFromName !== undefined) nextCfg.smtpFromName = String(smtpFromName || '').trim();
      if (
        typeof smtpPass === 'string' &&
        smtpPass.trim() &&
        !smtpPass.includes('••') &&
        !smtpPass.includes('*')
      ) {
        nextCfg.smtpPass = encryptSecret(smtpPass.trim());
      }

      const hasSmtpFields = Boolean(nextCfg.smtpHost && nextCfg.smtpUser && nextCfg.smtpPass);
      await db
        .update(integrations)
        .set({
          isEnabled: hasSmtpFields,
          configJson: nextCfg,
          status: hasSmtpFields ? (integ.status === 'verified' ? 'verified' : 'configured') : 'not_configured',
          updatedAt: new Date(),
        })
        .where(eq(integrations.id, integ.id));

      const securitySettings = await saveTenantEmailSecuritySettings(tenantId, req.currentUser!.id, {
        sendWelcomeEmailOnEmployeeAdd:
          sendWelcomeEmailOnEmployeeAdd !== undefined ? Boolean(sendWelcomeEmailOnEmployeeAdd) : undefined,
        requireLoginVerificationCode:
          requireLoginVerificationCode !== undefined ? Boolean(requireLoginVerificationCode) : undefined,
        sendLoginConfirmationAlert:
          sendLoginConfirmationAlert !== undefined ? Boolean(sendLoginConfirmationAlert) : undefined,
      });

      await logAudit({
        tenantId,
        userId: req.currentUser!.id,
        action: 'email_settings_updated',
        module: 'email',
        newValues: {
          smtpHost: nextCfg.smtpHost || '',
          smtpUser: nextCfg.smtpUser || '',
          securitySettings,
        },
        req,
      });

      return res.json({
        success: true,
        smtpConfigured: hasSmtpFields,
        securitySettings,
      });
    } catch (err) {
      console.error('Save email settings error:', err);
      return res.status(500).json({ error: 'Failed to save email settings.' });
    }
  }
);

// POST /api/email/test — Verify SMTP credentials and optionally send a live test email
router.post(
  '/test',
  requireAuth,
  requireActiveSubscription,
  requirePermission('integrations:manage'),
  async (req: AuthRequest, res) => {
    try {
      const tenantId = req.currentUser!.tenantId;
      const { testToEmail } = req.body as { testToEmail?: string };
      const smtp = await getTenantSmtpConfig(tenantId);

      if (!smtp.configured) {
        return res.status(400).json({ error: 'Please save SMTP Host, Username, and Password first.' });
      }

      await verifySmtpCredentials({
        host: smtp.host,
        port: smtp.port,
        user: smtp.user,
        pass: smtp.pass,
      });

      const integ = await ensureSmtpIntegration(tenantId);
      await db
        .update(integrations)
        .set({
          isEnabled: true,
          status: 'verified',
          lastSyncAt: new Date(),
          lastError: null,
          updatedAt: new Date(),
        })
        .where(eq(integrations.id, integ.id));

      if (testToEmail && testToEmail.trim()) {
        const sent = await sendCrmEmail({
          tenantId,
          userId: req.currentUser!.id,
          to: testToEmail.trim(),
          subject: 'Digitace CRM — SMTP Test Email Confirmed',
          subtitle: 'SMTP Connection Verified',
          body: `Hello ${req.currentUser!.fullName},\n\nYour organization's outbound SMTP email connection (${smtp.host}) is verified and active. Employee welcome emails, login verification codes, and lead emails are ready for delivery.`,
        });
        if (sent.status !== 'sent') {
          return res.status(400).json({ error: sent.errorMessage || 'SMTP verified but test delivery failed.' });
        }
        return res.json({ verified: true, message: `SMTP verified and test email sent to ${testToEmail.trim()}.` });
      }

      return res.json({ verified: true, message: `Verified SMTP connection to ${smtp.host} (${smtp.user}).` });
    } catch (err: any) {
      return res.status(400).json({ error: err?.message || 'SMTP verification failed.' });
    }
  }
);

// POST /api/email/templates & DELETE /api/email/templates/:tplId
router.post('/templates', requireAuth, requireActiveSubscription, async (req: AuthRequest, res) => {
  try {
    const tenantId = req.currentUser!.tenantId;
    const { name, category = 'General', subject, body } = req.body as Partial<EmailTemplateItem>;
    if (!name?.trim() || !subject?.trim() || !body?.trim()) {
      return res.status(400).json({ error: 'Template Name, Subject, and Message Body are required.' });
    }
    const current = await getTenantEmailTemplates(tenantId);
    const created: EmailTemplateItem = {
      id: `etpl_${Date.now()}`,
      name: name.trim(),
      category: category.trim() || 'General',
      subject: subject.trim(),
      body: body.trim(),
    };
    const next = [created, ...current];

    await db
      .insert(systemSettings)
      .values({
        tenantId,
        key: 'email_templates',
        category: 'email',
        valueJson: next,
        description: 'Reusable CRM email templates',
        updatedById: req.currentUser!.id,
      })
      .onConflictDoUpdate({
        target: [systemSettings.tenantId, systemSettings.key],
        set: { valueJson: next, updatedById: req.currentUser!.id, updatedAt: new Date() },
      });

    return res.status(201).json({ template: created, templates: next });
  } catch (err) {
    console.error('Save email template error:', err);
    return res.status(500).json({ error: 'Failed to save email template.' });
  }
});

router.delete('/templates/:tplId', requireAuth, requireActiveSubscription, async (req: AuthRequest, res) => {
  try {
    const tenantId = req.currentUser!.tenantId;
    const current = await getTenantEmailTemplates(tenantId);
    const next = current.filter((t) => t.id !== req.params.tplId);

    await db
      .insert(systemSettings)
      .values({
        tenantId,
        key: 'email_templates',
        category: 'email',
        valueJson: next,
        description: 'Reusable CRM email templates',
        updatedById: req.currentUser!.id,
      })
      .onConflictDoUpdate({
        target: [systemSettings.tenantId, systemSettings.key],
        set: { valueJson: next, updatedById: req.currentUser!.id, updatedAt: new Date() },
      });

    return res.json({ templates: next });
  } catch (err) {
    console.error('Delete email template error:', err);
    return res.status(500).json({ error: 'Failed to delete email template.' });
  }
});

// POST /api/email/send — Send personalized emails to one or multiple leads from the Email Panel
router.post('/send', requireAuth, requireActiveSubscription, async (req: AuthRequest, res) => {
  try {
    const user = req.currentUser!;
    const tenantId = user.tenantId;
    const {
      leadIds,
      leadId,
      toEmail,
      saveEmailToLead = false,
      cc,
      subject,
      body,
    } = req.body as {
      leadIds?: number[];
      leadId?: number;
      toEmail?: string;
      saveEmailToLead?: boolean;
      cc?: string;
      subject?: string;
      body?: string;
    };

    const targetIds = Array.isArray(leadIds) && leadIds.length > 0 ? leadIds : leadId ? [Number(leadId)] : [];
    if (targetIds.length === 0) {
      return res.status(400).json({ error: 'Select at least one lead to send an email.' });
    }
    if (targetIds.length > 100) {
      return res.status(400).json({ error: 'Maximum 100 leads per email dispatch batch.' });
    }
    if (!subject?.trim() || !body?.trim()) {
      return res.status(400).json({ error: 'Subject and Email Body are required.' });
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
      const recipientEmail =
        targetLeads.length === 1 && toEmail && toEmail.trim() ? toEmail.trim() : l.email || '';

      if (!recipientEmail || !recipientEmail.includes('@')) {
        results.push({
          leadId: l.id,
          leadCode: l.leadCode,
          customerName: l.customerName,
          toEmail: recipientEmail,
          status: 'failed',
          errorMessage: 'Lead does not have a valid email address.',
        });
        continue;
      }

      if (targetLeads.length === 1 && saveEmailToLead && toEmail && toEmail.trim()) {
        await db
          .update(leads)
          .set({
            email: toEmail.trim(),
            normalizedEmail: normalizeEmail(toEmail.trim()),
            updatedAt: new Date(),
          })
          .where(and(eq(leads.id, l.id), eq(leads.tenantId, tenantId)));
      }

      const finalSubject = interpolateEmailText(subject.trim(), l, user.fullName);
      const finalBody = interpolateEmailText(body.trim(), l, user.fullName);

      const dispatched = await sendCrmEmail({
        tenantId,
        userId: user.id,
        leadId: l.id,
        to: recipientEmail,
        cc,
        replyTo: user.email,
        subject: finalSubject,
        subtitle: `CRM Communication · ${l.leadCode}`,
        body: finalBody,
      });

      await db.update(leads).set({ lastContactDate: new Date(), updatedAt: new Date() }).where(eq(leads.id, l.id));

      await db.insert(leadActivities).values({
        leadId: l.id,
        userId: user.id,
        activityType: 'email',
        title:
          dispatched.status === 'sent'
            ? `Email Sent: ${finalSubject}`
            : dispatched.status === 'failed'
            ? `Email Failed: ${finalSubject}`
            : `Email Logged: ${finalSubject}`,
        description: `To: ${recipientEmail} (${dispatched.status})${dispatched.errorMessage ? ` — ${dispatched.errorMessage}` : ''}`,
      });

      results.push({
        leadId: l.id,
        leadCode: l.leadCode,
        customerName: l.customerName,
        toEmail: recipientEmail,
        subject: finalSubject,
        status: dispatched.status,
        smtpConfigured: dispatched.smtpConfigured,
        errorMessage: dispatched.errorMessage,
        logId: dispatched.logId,
      });
    }

    await logAudit({
      tenantId,
      userId: user.id,
      action: 'emails_dispatched_to_leads',
      module: 'email',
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
    console.error('Send lead email error:', err);
    return res.status(500).json({ error: 'Failed to dispatch emails.' });
  }
});

export default router;
