import { Router } from 'express';
import bcrypt from 'bcryptjs';
import { and, asc, desc, eq, inArray } from 'drizzle-orm';
import { db } from '../db/index.ts';
import {
  apiKeys,
  auditLogs,
  customFields,
  deals,
  dealStages,
  leadActivities,
  leadFollowups,
  leads,
  leadSources,
  leadStatuses,
  notifications,
  roles,
  systemSettings,
  users,
} from '../db/schema.ts';
import { generateApiKey, normalizeEmail, normalizePhone } from '../lib/crypto.ts';
import {
  AuthRequest,
  logAudit,
  requireActiveSubscription,
  requireAuth,
  requirePermission,
} from '../middleware/auth.ts';

const router = Router();

// Notifications
router.get('/notifications', requireAuth, async (req: AuthRequest, res) => {
  try {
    const rows = await db
      .select()
      .from(notifications)
      .where(eq(notifications.userId, req.currentUser!.id))
      .orderBy(desc(notifications.createdAt))
      .limit(30);
    const unreadCount = rows.filter((n) => !n.isRead).length;
    return res.json({ notifications: rows, unreadCount });
  } catch (err) {
    console.error('Notifications error:', err);
    return res.status(500).json({ error: 'Failed to load notifications.' });
  }
});

router.post('/notifications/read', requireAuth, async (req: AuthRequest, res) => {
  try {
    const { id } = req.body as { id?: number };
    if (id) {
      await db
        .update(notifications)
        .set({ isRead: true, readAt: new Date() })
        .where(and(eq(notifications.id, Number(id)), eq(notifications.userId, req.currentUser!.id)));
    } else {
      await db
        .update(notifications)
        .set({ isRead: true, readAt: new Date() })
        .where(eq(notifications.userId, req.currentUser!.id));
    }
    return res.json({ success: true });
  } catch (err) {
    console.error('Mark notification read error:', err);
    return res.status(500).json({ error: 'Failed to mark notifications read.' });
  }
});

// System Settings
router.get('/settings', requireAuth, async (req: AuthRequest, res) => {
  try {
    const tenantId = req.currentUser!.tenantId;
    const [settings, cfList, sourcesList, statusesList] = await Promise.all([
      db.select().from(systemSettings).where(eq(systemSettings.tenantId, tenantId)).orderBy(asc(systemSettings.key)),
      db.select().from(customFields).where(eq(customFields.tenantId, tenantId)).orderBy(asc(customFields.sortOrder)),
      db.select().from(leadSources).orderBy(asc(leadSources.name)),
      db.select().from(leadStatuses).orderBy(asc(leadStatuses.sortOrder)),
    ]);
    return res.json({ settings, customFields: cfList, leadSources: sourcesList, leadStatuses: statusesList });
  } catch (err) {
    console.error('Get settings error:', err);
    return res.status(500).json({ error: 'Failed to load settings.' });
  }
});

router.put(
  '/settings/:key',
  requireAuth,
  requireActiveSubscription,
  requirePermission('settings:manage'),
  async (req: AuthRequest, res) => {
    try {
      const tenantId = req.currentUser!.tenantId;
      const key = req.params.key;
      const { valueJson, category = 'general', description } = req.body as {
        valueJson: unknown;
        category?: string;
        description?: string;
      };

      const [updated] = await db
        .insert(systemSettings)
        .values({
          tenantId,
          key,
          category,
          valueJson,
          description: description || null,
          updatedById: req.currentUser!.id,
        })
        .onConflictDoUpdate({
          target: [systemSettings.tenantId, systemSettings.key],
          set: { valueJson, updatedById: req.currentUser!.id, updatedAt: new Date() },
        })
        .returning();

      await logAudit({
        tenantId,
        userId: req.currentUser!.id,
        action: 'setting_updated',
        module: 'settings',
        entityType: 'system_setting',
        entityId: key,
        req,
      });

      return res.json({ setting: updated });
    } catch (err) {
      console.error('Update setting error:', err);
      return res.status(500).json({ error: 'Failed to save setting.' });
    }
  }
);

// Custom Fields
router.post(
  '/custom-fields',
  requireAuth,
  requireActiveSubscription,
  requirePermission('settings:manage'),
  async (req: AuthRequest, res) => {
    try {
      const tenantId = req.currentUser!.tenantId;
      const { label, fieldType = 'text', optionsJson = [], isRequired = false } = req.body as {
        label?: string;
        fieldType?: string;
        optionsJson?: string[];
        isRequired?: boolean;
      };
      if (!label) return res.status(400).json({ error: 'Label is required.' });
      const fieldKey = label
        .trim()
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, '_');

      const [created] = await db
        .insert(customFields)
        .values({ tenantId, fieldKey, label: label.trim(), fieldType, optionsJson, isRequired })
        .returning();
      return res.status(201).json({ customField: created });
    } catch (err) {
      console.error('Custom field error:', err);
      return res.status(500).json({ error: 'Failed to create custom field.' });
    }
  }
);

// Lead Sources & Statuses Management
router.post(
  '/lead-sources',
  requireAuth,
  requireActiveSubscription,
  requirePermission('settings:manage'),
  async (req: AuthRequest, res) => {
    try {
      const { name, category = 'digital' } = req.body as { name?: string; category?: string };
      if (!name) return res.status(400).json({ error: 'Source name required.' });
      const slug = name.trim().toLowerCase().replace(/[^a-z0-9]+/g, '_');
      const [created] = await db
        .insert(leadSources)
        .values({ name: name.trim(), slug, category })
        .returning();
      return res.status(201).json({ source: created });
    } catch (err) {
      console.error('Create lead source error:', err);
      return res.status(500).json({ error: 'Failed to create lead source.' });
    }
  }
);

router.post(
  '/lead-statuses',
  requireAuth,
  requireActiveSubscription,
  requirePermission('settings:manage'),
  async (req: AuthRequest, res) => {
    try {
      const { name, color = '#475569', sortOrder = 99 } = req.body as {
        name?: string;
        color?: string;
        sortOrder?: number;
      };
      if (!name) return res.status(400).json({ error: 'Status name required.' });
      const slug = name.trim().toLowerCase().replace(/[^a-z0-9]+/g, '_');
      const [created] = await db
        .insert(leadStatuses)
        .values({ name: name.trim(), slug, color, sortOrder })
        .returning();
      return res.status(201).json({ status: created });
    } catch (err) {
      console.error('Create lead status error:', err);
      return res.status(500).json({ error: 'Failed to create lead status.' });
    }
  }
);

// API Keys Management (for Universal Website Lead Capture /api/v1/leads)
router.get('/api-keys', requireAuth, requirePermission('integrations:manage'), async (req: AuthRequest, res) => {
  try {
    const tenantId = req.currentUser!.tenantId;
    const keys = await db
      .select({
        id: apiKeys.id,
        name: apiKeys.name,
        keyPrefix: apiKeys.keyPrefix,
        scopes: apiKeys.scopes,
        allowedOrigins: apiKeys.allowedOrigins,
        rateLimitPerMin: apiKeys.rateLimitPerMin,
        isActive: apiKeys.isActive,
        lastUsedAt: apiKeys.lastUsedAt,
        createdAt: apiKeys.createdAt,
      })
      .from(apiKeys)
      .where(eq(apiKeys.tenantId, tenantId))
      .orderBy(desc(apiKeys.createdAt));
    return res.json({ apiKeys: keys });
  } catch (err) {
    console.error('List API keys error:', err);
    return res.status(500).json({ error: 'Failed to load API keys.' });
  }
});

router.post(
  '/api-keys',
  requireAuth,
  requireActiveSubscription,
  requirePermission('integrations:manage'),
  async (req: AuthRequest, res) => {
    try {
      const tenantId = req.currentUser!.tenantId;
      const { name, allowedOrigins = ['*'], rateLimitPerMin = 60 } = req.body as {
        name?: string;
        allowedOrigins?: string[];
        rateLimitPerMin?: number;
      };
      if (!name) return res.status(400).json({ error: 'API Key name is required.' });

      const { rawKey, prefix, hash } = generateApiKey();
      const [created] = await db
        .insert(apiKeys)
        .values({
          tenantId,
          name: name.trim(),
          keyPrefix: prefix,
          keyHash: hash,
          allowedOrigins,
          rateLimitPerMin,
          createdById: req.currentUser!.id,
        })
        .returning();

      await logAudit({
        tenantId,
        userId: req.currentUser!.id,
        action: 'api_key_created',
        module: 'security',
        entityType: 'api_key',
        entityId: created.id,
        req,
      });

      // Return rawKey strictly ONCE upon creation
      return res.status(201).json({ apiKey: created, rawKey });
    } catch (err) {
      console.error('Create API key error:', err);
      return res.status(500).json({ error: 'Failed to generate API key.' });
    }
  }
);

router.patch(
  '/api-keys/:id',
  requireAuth,
  requireActiveSubscription,
  requirePermission('integrations:manage'),
  async (req: AuthRequest, res) => {
    try {
      const id = Number(req.params.id);
      const { isActive } = req.body as { isActive: boolean };
      const [updated] = await db
        .update(apiKeys)
        .set({ isActive })
        .where(and(eq(apiKeys.id, id), eq(apiKeys.tenantId, req.currentUser!.tenantId)))
        .returning();
      if (!updated) return res.status(404).json({ error: 'API key not found.' });
      return res.json({ apiKey: updated });
    } catch (err) {
      console.error('Toggle API key error:', err);
      return res.status(500).json({ error: 'Failed to update API key.' });
    }
  }
);

// Audit Logs
router.get('/audit-logs', requireAuth, requirePermission('settings:manage'), async (req: AuthRequest, res) => {
  try {
    const tenantId = req.currentUser!.tenantId;
    const [logs, allUsers] = await Promise.all([
      db.select().from(auditLogs).where(eq(auditLogs.tenantId, tenantId)).orderBy(desc(auditLogs.createdAt)).limit(100),
      db
        .select({ id: users.id, fullName: users.fullName, email: users.email })
        .from(users)
        .where(eq(users.tenantId, tenantId)),
    ]);
    const userMap = new Map(allUsers.map((u) => [u.id, u]));
    return res.json({
      logs: logs.map((l) => ({
        ...l,
        actor: l.userId ? userMap.get(l.userId) || null : null,
      })),
    });
  } catch (err) {
    console.error('Audit logs error:', err);
    return res.status(500).json({ error: 'Failed to load audit logs.' });
  }
});

// Database Backup Export (JSON Snapshot for Self-Hosted Recovery)
router.get('/backup/export', requireAuth, async (req: AuthRequest, res) => {
  try {
    if (!['super_admin', 'admin'].includes(req.currentUser!.roleSlug)) {
      return res.status(403).json({ error: 'Forbidden.' });
    }
    const tenantId = req.currentUser!.tenantId;
    const [leadsData, dealsData, followupsData, settingsData] = await Promise.all([
      db.select().from(leads).where(eq(leads.tenantId, tenantId)),
      db.select().from(deals).where(eq(deals.tenantId, tenantId)),
      db.select().from(leadFollowups).where(eq(leadFollowups.tenantId, tenantId)),
      db.select().from(systemSettings).where(eq(systemSettings.tenantId, tenantId)),
    ]);

    const snapshot = {
      exportedAt: new Date().toISOString(),
      product: 'Digitace CRM',
      tenantCode: req.currentUser!.tenant.tenantCode,
      companyName: req.currentUser!.tenant.companyName,
      counts: {
        leads: leadsData.length,
        deals: dealsData.length,
        followups: followupsData.length,
      },
      data: {
        leads: leadsData,
        deals: dealsData,
        followups: followupsData,
        settings: settingsData,
      },
    };

    await logAudit({
      tenantId,
      userId: req.currentUser!.id,
      action: 'database_backup_exported',
      module: 'backup',
      req,
    });

    res.setHeader(
      'Content-Disposition',
      `attachment; filename="digitace_crm_backup_${req.currentUser!.tenant.tenantCode}_${new Date().toISOString().slice(0, 10)}.json"`
    );
    res.setHeader('Content-Type', 'application/json');
    return res.send(JSON.stringify(snapshot, null, 2));
  } catch (err) {
    console.error('Backup export error:', err);
    return res.status(500).json({ error: 'Backup export failed.' });
  }
});

// Isolated QA / Test Data Seeder (Super Admin trigger only — clearly separated per tenant)
router.post('/seed-qa-data', requireAuth, requireActiveSubscription, async (req: AuthRequest, res) => {
  try {
    if (req.currentUser!.roleSlug !== 'super_admin') {
      return res.status(403).json({ error: 'Only Super Admin can seed QA test user and lead records.' });
    }

    const tenantId = req.currentUser!.tenantId;
    const orgSuffix = tenantId > 1 ? `-${tenantId}` : '';
    const emailDomain = tenantId > 1 ? `org${tenantId}.digitacetechsolutions.com` : 'digitacetechsolutions.com';

    const allRoles = await db.select().from(roles);
    const roleBySlug = new Map(allRoles.map((r) => [r.slug, r.id]));
    const defaultPass = await bcrypt.hash('Digitace@2026', 10);

    const qaEmployees = [
      { fullName: 'Aarav Mehta', email: `aarav.mehta@${emailDomain}`, roleSlug: 'sales_manager', code: `DT-QA${orgSuffix}-002`, services: ['Enterprise CRM / ERP Implementation'], locations: ['Mumbai', 'Pune'] },
      { fullName: 'Priya Nair', email: `priya.nair@${emailDomain}`, roleSlug: 'sales_executive', code: `DT-QA${orgSuffix}-003`, services: ['Custom Web Application Development', 'UI/UX Product Design'], locations: ['Bengaluru', 'Hyderabad'] },
      { fullName: 'Vikram Joshi', email: `vikram.joshi@${emailDomain}`, roleSlug: 'sales_executive', code: `DT-QA${orgSuffix}-004`, services: ['Digital Marketing & Performance Ads', 'Cloud Migration & DevOps'], locations: ['Delhi', 'Gurugram'] },
    ];

    const createdUsers: Array<typeof users.$inferSelect> = [];
    for (const emp of qaEmployees) {
      const [u] = await db
        .insert(users)
        .values({
          tenantId,
          employeeCode: emp.code,
          fullName: emp.fullName,
          email: emp.email,
          passwordHash: defaultPass,
          roleId: roleBySlug.get(emp.roleSlug) || null,
          createdById: req.currentUser!.id,
          isActive: true,
          dailyLeadLimit: 40,
          weightage: 10,
          assignedServices: emp.services,
          assignedLocations: emp.locations,
          monthlyTarget: '350000',
        })
        .onConflictDoNothing({ target: users.email })
        .returning();
      if (u) createdUsers.push(u);
    }

    const execUsers = await db
      .select()
      .from(users)
      .where(and(eq(users.tenantId, tenantId), inArray(users.email, qaEmployees.map((e) => e.email))));

    const now = Date.now();
    const qaLeads = [
      { customerName: 'Siddharth Kulkarni', companyName: 'FinEdge Capital', email: 'siddharth@finedge.in', phone: '+91 9819001122', city: 'Mumbai', state: 'Maharashtra', service: 'Enterprise CRM / ERP Implementation', source: 'Meta Ads (Facebook / Instagram)', campaign: 'BFSI CRM Q4', status: 'Qualified', priority: 'High', value: '420000', offsetDays: 2 },
      { customerName: 'Ananya Deshmukh', companyName: 'MedCore Diagnostics', email: 'ananya@medcore.co.in', phone: '+91 9845012345', city: 'Bengaluru', state: 'Karnataka', service: 'Custom Web Application Development', source: 'Google Ads', campaign: 'Healthcare SaaS Search', status: 'Proposal Sent', priority: 'Urgent', value: '680000', offsetDays: 5 },
      { customerName: 'Rajeshwar Singh', companyName: 'Bharat Steel Works', email: 'rsingh@bharatsteel.com', phone: '+91 9811223344', city: 'Delhi', state: 'Delhi', service: 'Cloud Migration & DevOps', source: 'IndiaMART', campaign: 'Enterprise Infra', status: 'Negotiation', priority: 'High', value: '550000', offsetDays: 7 },
      { customerName: 'Neha Verma', companyName: 'Vastra Retail Group', email: 'neha@vastraretail.in', phone: '+91 9823445566', city: 'Pune', state: 'Maharashtra', service: 'Digital Marketing & Performance Ads', source: 'Website Contact Form', campaign: 'Inbound SEO', status: 'Converted / Won', priority: 'High', value: '320000', offsetDays: 10 },
      { customerName: 'Karthik Subramanian', companyName: 'NovaEd Tech', email: 'karthik@novaed.io', phone: '+91 9840112299', city: 'Chennai', state: 'Tamil Nadu', service: 'Mobile App Development (iOS & Android)', source: 'LinkedIn Ads', campaign: 'EdTech Founders', status: 'Interested', priority: 'Medium', value: '490000', offsetDays: 1 },
      { customerName: 'Meera Iyer', companyName: 'GreenGrid Energy', email: 'meera@greengrid.in', phone: '+91 9820998877', city: 'Ahmedabad', state: 'Gujarat', service: 'AI Automation & Chatbot Solutions', source: 'Justdial', campaign: 'CleanTech Leads', status: 'Lost', priority: 'Low', value: '180000', offsetDays: 14 },
    ];

    let leadsCreated = 0;
    const stages = await db.select().from(dealStages);
    const stageByName = new Map(stages.map((s) => [s.name, s]));

    for (let i = 0; i < qaLeads.length; i++) {
      const q = qaLeads[i];
      const existing = await db
        .select({ id: leads.id })
        .from(leads)
        .where(and(eq(leads.tenantId, tenantId), eq(leads.normalizedPhone, normalizePhone(q.phone))))
        .limit(1);
      if (existing.length > 0) continue;

      const assignee = execUsers[i % Math.max(execUsers.length, 1)] || req.currentUser!;
      const createdDate = new Date(now - q.offsetDays * 86400000);
      const leadCode = `DT${orgSuffix}-QA-${String(100 + i + 1)}`;

      const [createdLead] = await db
        .insert(leads)
        .values({
          tenantId,
          leadCode,
          customerName: q.customerName,
          companyName: q.companyName,
          email: q.email,
          normalizedEmail: normalizeEmail(q.email),
          primaryPhone: q.phone,
          normalizedPhone: normalizePhone(q.phone),
          whatsappNumber: q.phone,
          city: q.city,
          state: q.state,
          country: 'India',
          serviceInterestedIn: q.service,
          sourceName: q.source,
          campaignName: q.campaign,
          statusName: q.status,
          priority: q.priority,
          estimatedDealValue: q.value,
          assignedToId: assignee.id,
          createdById: req.currentUser!.id,
          notes: `QA Test Record — ${q.service} requirement for ${q.companyName}.`,
          createdAt: createdDate,
          updatedAt: createdDate,
        })
        .returning();

      await db.insert(leadActivities).values({
        leadId: createdLead.id,
        userId: req.currentUser!.id,
        activityType: 'created',
        title: 'QA Test Lead Created',
        description: `Seeded in QA test dataset (${q.source})`,
      });

      const stageName =
        q.status === 'Converted / Won'
          ? 'Won'
          : q.status === 'Lost'
            ? 'Lost'
            : q.status === 'Proposal Sent'
              ? 'Proposal'
              : q.status === 'Negotiation'
                ? 'Negotiation'
                : q.status === 'Qualified'
                  ? 'Qualified'
                  : 'Interested';
      const st = stageByName.get(stageName);

      await db.insert(deals).values({
        tenantId,
        dealCode: `DL${orgSuffix}-QA-${100 + i + 1}`,
        leadId: createdLead.id,
        title: `${q.companyName} — ${q.service}`,
        amount: q.value,
        stageId: st?.id ?? null,
        stageName,
        probability: st?.defaultProbability ?? 40,
        ownerId: assignee.id,
        lostReason: stageName === 'Lost' ? 'Budget deferred to next fiscal quarter' : null,
        wonAt: stageName === 'Won' ? new Date() : null,
        lostAt: stageName === 'Lost' ? new Date() : null,
      });

      if (!['Converted / Won', 'Lost'].includes(q.status)) {
        await db.insert(leadFollowups).values({
          tenantId,
          leadId: createdLead.id,
          assignedToId: assignee.id,
          createdById: req.currentUser!.id,
          followupType: i % 2 === 0 ? 'Phone Call' : 'Video Meeting',
          scheduledAt: new Date(now + (i === 0 ? -2 * 3600000 : 3 * 3600000)),
          status: i === 0 ? 'Overdue' : 'Pending',
        });
      }

      leadsCreated++;
    }

    await logAudit({
      tenantId,
      userId: req.currentUser!.id,
      action: 'qa_dataset_seeded',
      module: 'admin',
      newValues: { usersCreated: createdUsers.length, leadsCreated },
      req,
    });

    return res.json({ success: true, usersCreated: createdUsers.length, leadsCreated });
  } catch (err) {
    console.error('Seed QA error:', err);
    return res.status(500).json({ error: 'Failed to seed QA test records.' });
  }
});

export default router;
