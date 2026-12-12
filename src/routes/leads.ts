import { Router } from 'express';
import { and, asc, count, desc, eq, gte, ilike, inArray, lte, or, SQL } from 'drizzle-orm';
import * as XLSX from 'xlsx';
import { db } from '../db/index.ts';
import {
  callLogs,
  customFields,
  customFieldValues,
  deals,
  emailLogs,
  exportJobs,
  importJobs,
  leadActivities,
  leadAssignments,
  leadAttachments,
  leadFollowups,
  leadNotes,
  leads,
  leadSources,
  leadStatuses,
  leadTagRelations,
  leadTags,
  notifications,
  users,
  whatsappLogs,
} from '../db/schema.ts';
import { normalizeEmail, normalizePhone } from '../lib/crypto.ts';
import {
  AuthRequest,
  canAccessLead,
  enforceTenantMonthlyLeadLimit,
  getAccessibleSubordinateIds,
  logAudit,
  requireActiveSubscription,
  requireAuth,
  requirePermission,
} from '../middleware/auth.ts';
import { sendCrmEmail } from '../services/mailerService.ts';
import { autoAssignLead, AssignmentMethod } from '../services/assignmentEngine.ts';
import { dispatchWhatsAppMessageToTarget } from './whatsapp.ts';

const router = Router();

export async function generateNextLeadCode(tenantId?: number | null): Promise<string> {
  const year = new Date().getFullYear();
  const [{ value }] = await db
    .select({ value: count() })
    .from(leads)
    .where(tenantId ? eq(leads.tenantId, tenantId) : undefined);
  const [latest] = await db
    .select({ id: leads.id, leadCode: leads.leadCode })
    .from(leads)
    .where(tenantId ? eq(leads.tenantId, tenantId) : undefined)
    .orderBy(desc(leads.id))
    .limit(1);

  let seq = Number(value) + 1;
  if (latest?.leadCode) {
    const match = latest.leadCode.match(/(\d+)$/);
    if (match) {
      seq = Math.max(seq, Number(match[1]) + 1);
    }
  }
  const prefix = tenantId && tenantId > 1 ? `DT${tenantId}-${year}` : `DT-${year}`;
  for (let attempt = 0; attempt < 25; attempt++) {
    const candidate = `${prefix}-${String(seq + attempt).padStart(4, '0')}`;
    const [exists] = await db.select({ id: leads.id }).from(leads).where(eq(leads.leadCode, candidate)).limit(1);
    if (!exists) return candidate;
  }
  return `${prefix}-${Date.now().toString().slice(-6)}-${Math.floor(100 + Math.random() * 900)}`;
}

export async function findDuplicateLead(phone: string, email?: string | null, tenantId?: number | null) {
  const normPhone = normalizePhone(phone);
  const normEmail = normalizeEmail(email);

  const conditions = [];
  if (normPhone && normPhone.length >= 7) {
    conditions.push(eq(leads.normalizedPhone, normPhone));
  }
  if (normEmail) {
    conditions.push(eq(leads.normalizedEmail, normEmail));
  }

  if (conditions.length === 0) return null;

  const baseConds = [eq(leads.isDuplicate, false), or(...conditions)];
  if (tenantId) {
    baseConds.push(eq(leads.tenantId, tenantId));
  }

  const [dup] = await db
    .select()
    .from(leads)
    .where(and(...baseConds))
    .orderBy(asc(leads.id))
    .limit(1);

  return dup || null;
}

// GET /api/leads/meta — Lead statuses, sources, tags, custom fields, assignable users
router.get('/meta', requireAuth, async (req: AuthRequest, res) => {
  try {
    const tenantId = req.currentUser!.tenantId;
    const [statusesList, sourcesList, tagsList, customFieldsList, activeUsers] = await Promise.all([
      db.select().from(leadStatuses).where(eq(leadStatuses.isActive, true)).orderBy(asc(leadStatuses.sortOrder)),
      db.select().from(leadSources).where(eq(leadSources.isActive, true)).orderBy(asc(leadSources.name)),
      db.select().from(leadTags).orderBy(asc(leadTags.name)),
      db
        .select()
        .from(customFields)
        .where(and(eq(customFields.tenantId, tenantId), eq(customFields.isActive, true)))
        .orderBy(asc(customFields.sortOrder)),
      db
        .select({ id: users.id, fullName: users.fullName, email: users.email, roleId: users.roleId, teamId: users.teamId })
        .from(users)
        .where(and(eq(users.tenantId, tenantId), eq(users.isActive, true)))
        .orderBy(asc(users.fullName)),
    ]);

    return res.json({
      statuses: statusesList,
      sources: sourcesList,
      tags: tagsList,
      customFields: customFieldsList,
      employees: activeUsers,
    });
  } catch (err) {
    console.error('Lead meta error:', err);
    return res.status(500).json({ error: 'Failed to load lead metadata.' });
  }
});

// GET /api/leads — Search, Filter, Sort, Paginate with strict RBAC & tenant scoping
router.get('/', requireAuth, async (req: AuthRequest, res) => {
  try {
    const user = req.currentUser!;
    const tenantId = user.tenantId;
    const {
      search,
      status,
      source,
      priority,
      assignedToId,
      city,
      service,
      campaign,
      from,
      to,
      sortBy = 'createdAt',
      sortDir = 'desc',
      page = '1',
      limit = '25',
    } = req.query as Record<string, string | undefined>;

    const allowedIds = await getAccessibleSubordinateIds(user);
    const conditions: Array<SQL | undefined> = [eq(leads.tenantId, tenantId)];

    if (allowedIds.length > 0) {
      if (user.roleSlug === 'lead_generator') {
        conditions.push(or(inArray(leads.assignedToId, allowedIds), eq(leads.createdById, user.id)));
      } else if (user.roleSlug === 'sales_manager' || user.roleSlug === 'team_leader') {
        conditions.push(
          or(
            inArray(leads.assignedToId, allowedIds),
            eq(leads.salesManagerId, user.id),
            user.teamId ? eq(leads.teamId, user.teamId) : eq(leads.assignedToId, user.id)
          )
        );
      } else {
        conditions.push(inArray(leads.assignedToId, allowedIds));
      }
    }

    if (search && search.trim()) {
      const q = `%${search.trim()}%`;
      conditions.push(
        or(
          ilike(leads.leadCode, q),
          ilike(leads.customerName, q),
          ilike(leads.companyName, q),
          ilike(leads.email, q),
          ilike(leads.primaryPhone, q),
          ilike(leads.city, q),
          ilike(leads.serviceInterestedIn, q)
        )
      );
    }

    if (status && status !== 'all') conditions.push(eq(leads.statusName, status));
    if (source && source !== 'all') conditions.push(eq(leads.sourceName, source));
    if (priority && priority !== 'all') conditions.push(eq(leads.priority, priority));
    if (assignedToId && assignedToId !== 'all') {
      if (assignedToId === 'unassigned') {
        conditions.push(eq(leads.assignedToId, null as unknown as number));
      } else {
        conditions.push(eq(leads.assignedToId, Number(assignedToId)));
      }
    }
    if (city) conditions.push(ilike(leads.city, `%${city}%`));
    if (service) conditions.push(ilike(leads.serviceInterestedIn, `%${service}%`));
    if (campaign) conditions.push(ilike(leads.campaignName, `%${campaign}%`));
    if (from) conditions.push(gte(leads.createdAt, new Date(from)));
    if (to) {
      const endD = new Date(to);
      endD.setHours(23, 59, 59, 999);
      conditions.push(lte(leads.createdAt, endD));
    }

    const pageNum = Math.max(1, Number(page) || 1);
    const limitNum = Math.min(100, Math.max(1, Number(limit) || 25));
    const offset = (pageNum - 1) * limitNum;

    const orderCol =
      sortBy === 'priority'
        ? leads.priority
        : sortBy === 'status'
          ? leads.statusName
          : sortBy === 'value'
            ? leads.estimatedDealValue
            : leads.createdAt;
    const orderExpr = sortDir === 'asc' ? asc(orderCol) : desc(orderCol);

    const whereClause = conditions.length > 0 ? and(...conditions) : undefined;

    const [rows, totalRows, allUsers] = await Promise.all([
      db.select().from(leads).where(whereClause).orderBy(orderExpr).limit(limitNum).offset(offset),
      db.select({ total: count() }).from(leads).where(whereClause),
      db.select({ id: users.id, fullName: users.fullName }).from(users).where(eq(users.tenantId, tenantId)),
    ]);

    const userMap = new Map(allUsers.map((u) => [u.id, u.fullName]));
    const enriched = rows.map((l) => ({
      ...l,
      assignedToName: l.assignedToId ? userMap.get(l.assignedToId) || null : null,
      salesManagerName: l.salesManagerId ? userMap.get(l.salesManagerId) || null : null,
    }));

    return res.json({
      leads: enriched,
      pagination: {
        page: pageNum,
        limit: limitNum,
        total: Number(totalRows[0]?.total || 0),
        totalPages: Math.ceil(Number(totalRows[0]?.total || 0) / limitNum),
      },
    });
  } catch (err) {
    console.error('List leads error:', err);
    return res.status(500).json({ error: 'Failed to load leads.' });
  }
});

// POST /api/leads — Create Lead manually with Duplicate Detection, Quota & Auto-Assignment
router.post('/', requireAuth, requireActiveSubscription, requirePermission('leads:create'), async (req: AuthRequest, res) => {
  try {
    const user = req.currentUser!;
    const tenantId = user.tenantId;
    const quota = await enforceTenantMonthlyLeadLimit(tenantId, 1);
    if (!quota.allowed) {
      return res.status(403).json({ error: quota.error, code: 'LEAD_QUOTA_REACHED' });
    }

    const body = req.body as Record<string, unknown>;
    const customerName = String(body.customerName || '').trim();
    const primaryPhone = String(body.primaryPhone || '').trim();
    const email = body.email ? String(body.email).trim() : null;

    if (!customerName || !primaryPhone) {
      return res.status(400).json({ error: 'Customer Name and Primary Phone Number are required.' });
    }

    const normPhone = normalizePhone(primaryPhone);
    const normEmail = normalizeEmail(email);
    const allowDuplicate = Boolean(body.allowDuplicate);

    const duplicateOf = await findDuplicateLead(primaryPhone, email, tenantId);
    if (duplicateOf && !allowDuplicate) {
      return res.status(409).json({
        error: `Duplicate lead detected (${duplicateOf.leadCode} — ${duplicateOf.customerName}).`,
        duplicateLead: {
          id: duplicateOf.id,
          leadCode: duplicateOf.leadCode,
          customerName: duplicateOf.customerName,
          primaryPhone: duplicateOf.primaryPhone,
          email: duplicateOf.email,
        },
      });
    }

    const leadCode = await generateNextLeadCode(tenantId);
    const statusName = duplicateOf ? 'Duplicate Lead' : String(body.statusName || 'New');
    const [statusRow] = await db.select().from(leadStatuses).where(eq(leadStatuses.name, statusName)).limit(1);
    const sourceName = String(body.sourceName || 'Manual Entry');
    const [sourceRow] = await db.select().from(leadSources).where(eq(leadSources.name, sourceName)).limit(1);

    // Sales Executive creating a lead gets assigned to themselves unless manager assigns otherwise
    let initialAssignedId: number | null = body.assignedToId ? Number(body.assignedToId) : null;
    if (!initialAssignedId && user.roleSlug === 'sales_executive') {
      initialAssignedId = user.id;
    }

    const [created] = await db
      .insert(leads)
      .values({
        tenantId,
        leadCode,
        customerName,
        companyName: body.companyName ? String(body.companyName).trim() : null,
        email,
        normalizedEmail: normEmail || null,
        primaryPhone,
        normalizedPhone: normPhone,
        alternatePhone: body.alternatePhone ? String(body.alternatePhone).trim() : null,
        whatsappNumber: body.whatsappNumber ? String(body.whatsappNumber).trim() : primaryPhone,
        website: body.website ? String(body.website).trim() : null,
        city: body.city ? String(body.city).trim() : null,
        state: body.state ? String(body.state).trim() : null,
        country: body.country ? String(body.country).trim() : 'India',
        industry: body.industry ? String(body.industry).trim() : null,
        serviceInterestedIn: body.serviceInterestedIn ? String(body.serviceInterestedIn).trim() : null,
        leadSourceId: sourceRow?.id ?? null,
        sourceName,
        campaignName: body.campaignName ? String(body.campaignName).trim() : null,
        adSetName: body.adSetName ? String(body.adSetName).trim() : null,
        advertisementName: body.advertisementName ? String(body.advertisementName).trim() : null,
        landingPageUrl: body.landingPageUrl ? String(body.landingPageUrl).trim() : null,
        utmSource: body.utmSource ? String(body.utmSource).trim() : null,
        utmMedium: body.utmMedium ? String(body.utmMedium).trim() : null,
        utmCampaign: body.utmCampaign ? String(body.utmCampaign).trim() : null,
        utmContent: body.utmContent ? String(body.utmContent).trim() : null,
        utmTerm: body.utmTerm ? String(body.utmTerm).trim() : null,
        leadBudget: body.leadBudget ? String(Number(body.leadBudget) || 0) : null,
        estimatedDealValue: String(Number(body.estimatedDealValue) || 0),
        priority: String(body.priority || 'Medium'),
        statusId: statusRow?.id ?? null,
        statusName,
        assignedToId: initialAssignedId,
        createdById: user.id,
        notes: body.notes ? String(body.notes).trim() : null,
        isDuplicate: Boolean(duplicateOf),
        duplicateOfLeadId: duplicateOf?.id ?? null,
      })
      .returning();

    await db.insert(leadActivities).values({
      leadId: created.id,
      userId: user.id,
      activityType: 'created',
      title: 'Lead Created',
      description: `Created by ${user.fullName} from ${sourceName}`,
    });

    // Save custom field values if provided
    if (body.customFields && typeof body.customFields === 'object') {
      const cfMap = body.customFields as Record<string, string>;
      for (const [cfIdStr, val] of Object.entries(cfMap)) {
        const cfId = Number(cfIdStr);
        if (cfId && val !== undefined) {
          await db
            .insert(customFieldValues)
            .values({ customFieldId: cfId, leadId: created.id, value: String(val) })
            .onConflictDoUpdate({
              target: [customFieldValues.customFieldId, customFieldValues.leadId],
              set: { value: String(val), updatedAt: new Date() },
            });
        }
      }
    }

    // Auto-assign if requested or unassigned and not duplicate
    if (!created.isDuplicate) {
      if (initialAssignedId) {
        await autoAssignLead({
          leadId: created.id,
          assignedById: user.id,
          manualToUserId: initialAssignedId,
          reason: 'Assigned during lead creation',
        });
      } else if (body.autoAssign !== false) {
        await autoAssignLead({
          leadId: created.id,
          assignedById: user.id,
          preferredMethod: (body.assignmentMethod as AssignmentMethod) || undefined,
        });
      }
    }

    const [fresh] = await db.select().from(leads).where(eq(leads.id, created.id)).limit(1);
    await logAudit({
      tenantId,
      userId: user.id,
      action: 'lead_created',
      module: 'leads',
      entityType: 'lead',
      entityId: created.id,
      newValues: { leadCode: created.leadCode, customerName },
      req,
    });

    return res.status(201).json({ lead: fresh });
  } catch (err) {
    console.error('Create lead error:', err);
    return res.status(500).json({ error: 'Failed to create lead.' });
  }
});

// GET /api/leads/import/template — Download sample .xlsx template
router.get('/import/template', requireAuth, (_req: AuthRequest, res) => {
  const sampleRows = [
    {
      CustomerName: 'Rohan Sharma',
      CompanyName: 'Apex Logistics Pvt Ltd',
      Email: 'rohan@apexlogistics.in',
      PrimaryPhone: '+91 9820112233',
      AlternatePhone: '',
      WhatsAppNumber: '+91 9820112233',
      City: 'Mumbai',
      State: 'Maharashtra',
      Country: 'India',
      Industry: 'Logistics',
      ServiceInterestedIn: 'Enterprise CRM / ERP Implementation',
      LeadSource: 'Excel / CSV Import',
      CampaignName: 'Q4 Enterprise Outreach',
      LeadBudget: '250000',
      EstimatedDealValue: '250000',
      Priority: 'High',
      Notes: 'Requested demo for 35 sales reps',
    },
  ];
  const wb = XLSX.utils.book_new();
  const ws = XLSX.utils.json_to_sheet(sampleRows);
  XLSX.utils.book_append_sheet(wb, ws, 'Leads_Template');
  const buf = XLSX.write(wb, { type: 'buffer', bookType: 'xlsx' });
  res.setHeader('Content-Disposition', 'attachment; filename="digitace_leads_import_template.xlsx"');
  res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
  return res.send(buf);
});

// POST /api/leads/import/preview — Parse uploaded .xlsx/.csv file (base64) and validate/deduplicate
router.post('/import/preview', requireAuth, requirePermission('leads:import'), async (req: AuthRequest, res) => {
  try {
    const { fileName, fileBase64 } = req.body as { fileName?: string; fileBase64?: string };
    if (!fileBase64) {
      return res.status(400).json({ error: 'Uploaded file data is required.' });
    }

    const base64Clean = fileBase64.includes(',') ? fileBase64.split(',')[1] : fileBase64;
    const buffer = Buffer.from(base64Clean, 'base64');
    const wb = XLSX.read(buffer, { type: 'buffer' });
    const firstSheet = wb.SheetNames[0];
    if (!firstSheet) {
      return res.status(400).json({ error: 'Spreadsheet contains no sheets.' });
    }
    const rawRows = XLSX.utils.sheet_to_json<Record<string, unknown>>(wb.Sheets[firstSheet], { defval: '' });
    const headers = rawRows.length > 0 ? Object.keys(rawRows[0]) : [];

    return res.json({
      fileName: fileName || 'import.xlsx',
      headers,
      totalRows: rawRows.length,
      rows: rawRows.slice(0, 500),
    });
  } catch (err) {
    console.error('Import preview error:', err);
    return res.status(400).json({ error: 'Unable to parse Excel/CSV file.' });
  }
});

// POST /api/leads/import/validate — Validate mapped rows against existing DB
router.post('/import/validate', requireAuth, requirePermission('leads:import'), async (req: AuthRequest, res) => {
  try {
    const { rows } = req.body as { rows: Array<Record<string, string>> };
    if (!Array.isArray(rows)) {
      return res.status(400).json({ error: 'Rows array required.' });
    }

    const existingLeads = await db
      .select({ id: leads.id, leadCode: leads.leadCode, normalizedPhone: leads.normalizedPhone, normalizedEmail: leads.normalizedEmail })
      .from(leads)
      .where(eq(leads.tenantId, req.currentUser!.tenantId));

    const phoneSet = new Map(existingLeads.map((l) => [l.normalizedPhone, l.leadCode]));
    const emailSet = new Map(
      existingLeads.filter((l) => l.normalizedEmail).map((l) => [l.normalizedEmail!, l.leadCode])
    );

    const seenPhones = new Set<string>();
    const validated = rows.map((r, idx) => {
      const customerName = String(r.customerName || '').trim();
      const primaryPhone = String(r.primaryPhone || '').trim();
      const email = String(r.email || '').trim();
      const normPhone = normalizePhone(primaryPhone);
      const normEmail = normalizeEmail(email);

      const errors: string[] = [];
      if (!customerName) errors.push('Missing customer name');
      if (!normPhone || normPhone.length < 8) errors.push('Invalid phone number');
      if (email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) errors.push('Invalid email format');

      let duplicateCode: string | null = null;
      if (normPhone && phoneSet.has(normPhone)) duplicateCode = phoneSet.get(normPhone)!;
      if (!duplicateCode && normEmail && emailSet.has(normEmail)) duplicateCode = emailSet.get(normEmail)!;
      if (!duplicateCode && normPhone && seenPhones.has(normPhone)) duplicateCode = 'IN_FILE_DUPLICATE';
      if (normPhone) seenPhones.add(normPhone);

      return {
        rowIndex: idx,
        ...r,
        status: errors.length > 0 ? 'invalid' : duplicateCode ? 'duplicate' : 'valid',
        errors,
        duplicateCode,
      };
    });

    return res.json({ validated });
  } catch (err) {
    console.error('Import validate error:', err);
    return res.status(500).json({ error: 'Validation failed.' });
  }
});

// POST /api/leads/import/commit — Commit selected valid records
router.post('/import/commit', requireAuth, requireActiveSubscription, requirePermission('leads:import'), async (req: AuthRequest, res) => {
  try {
    const user = req.currentUser!;
    const tenantId = user.tenantId;
    const { fileName, rows, autoAssign = true } = req.body as {
      fileName: string;
      rows: Array<Record<string, string>>;
      autoAssign?: boolean;
    };

    let importedCount = 0;
    let duplicateCount = 0;
    let invalidCount = 0;

    for (const r of rows) {
      const customerName = String(r.customerName || '').trim();
      const primaryPhone = String(r.primaryPhone || '').trim();
      const email = String(r.email || '').trim() || null;
      const normPhone = normalizePhone(primaryPhone);

      if (!customerName || !normPhone || normPhone.length < 8) {
        invalidCount++;
        continue;
      }

      const dup = await findDuplicateLead(primaryPhone, email, tenantId);
      if (dup) {
        duplicateCount++;
        continue;
      }

      const quota = await enforceTenantMonthlyLeadLimit(tenantId, 1);
      if (!quota.allowed) {
        return res.status(403).json({
          error: `${quota.error} (${importedCount} leads imported before limit reached.)`,
          code: 'LEAD_QUOTA_REACHED',
        });
      }

      const leadCode = await generateNextLeadCode(tenantId);
      const [created] = await db
        .insert(leads)
        .values({
          tenantId,
          leadCode,
          customerName,
          companyName: r.companyName || null,
          email,
          normalizedEmail: normalizeEmail(email) || null,
          primaryPhone,
          normalizedPhone: normPhone,
          alternatePhone: r.alternatePhone || null,
          whatsappNumber: r.whatsappNumber || primaryPhone,
          city: r.city || null,
          state: r.state || null,
          country: r.country || 'India',
          industry: r.industry || null,
          serviceInterestedIn: r.serviceInterestedIn || null,
          sourceName: r.sourceName || 'Excel / CSV Import',
          campaignName: r.campaignName || null,
          leadBudget: r.leadBudget ? String(Number(r.leadBudget) || 0) : null,
          estimatedDealValue: String(Number(r.estimatedDealValue) || 0),
          priority: r.priority || 'Medium',
          statusName: 'New',
          notes: r.notes || null,
          createdById: user.id,
        })
        .returning();

      await db.insert(leadActivities).values({
        leadId: created.id,
        userId: user.id,
        activityType: 'created',
        title: 'Lead Imported',
        description: `Imported from ${fileName || 'spreadsheet'}`,
      });

      if (autoAssign) {
        await autoAssignLead({ leadId: created.id, assignedById: user.id });
      }

      importedCount++;
    }

    const [job] = await db
      .insert(importJobs)
      .values({
        tenantId,
        userId: user.id,
        fileName: fileName || 'import.xlsx',
        totalRows: rows.length,
        importedCount,
        duplicateCount,
        invalidCount,
        status: 'completed',
        summaryJson: { autoAssign },
      })
      .returning();

    await logAudit({
      tenantId,
      userId: user.id,
      action: 'leads_imported',
      module: 'import_export',
      entityType: 'import_job',
      entityId: job.id,
      newValues: { importedCount, duplicateCount, invalidCount },
      req,
    });

    return res.json({ job });
  } catch (err) {
    console.error('Import commit error:', err);
    return res.status(500).json({ error: 'Import failed.' });
  }
});

// GET /api/leads/import/history
router.get('/import/history', requireAuth, async (req: AuthRequest, res) => {
  try {
    const tenantId = req.currentUser!.tenantId;
    const jobs = await db.select().from(importJobs).where(eq(importJobs.tenantId, tenantId)).orderBy(desc(importJobs.createdAt)).limit(50);
    const exportsList = await db.select().from(exportJobs).where(eq(exportJobs.tenantId, tenantId)).orderBy(desc(exportJobs.createdAt)).limit(50);
    return res.json({ importJobs: jobs, exportJobs: exportsList });
  } catch (err) {
    console.error('Import history error:', err);
    return res.status(500).json({ error: 'Failed to load import/export history.' });
  }
});

// GET /api/leads/export/file — Export filtered leads to .xlsx or .csv (RBAC permission check)
router.get('/export/file', requireAuth, requirePermission('leads:export'), async (req: AuthRequest, res) => {
  try {
    const user = req.currentUser!;
    const {
      format = 'xlsx',
      status,
      source,
      assignedToId,
      campaign,
      city,
      service,
      from,
      to,
    } = req.query as Record<string, string | undefined>;

    const tenantId = user.tenantId;
    const allowedIds = await getAccessibleSubordinateIds(user);
    const conditions = [eq(leads.tenantId, tenantId)];
    if (allowedIds.length > 0) conditions.push(inArray(leads.assignedToId, allowedIds));
    if (status && status !== 'all') conditions.push(eq(leads.statusName, status));
    if (source && source !== 'all') conditions.push(eq(leads.sourceName, source));
    if (assignedToId && assignedToId !== 'all') conditions.push(eq(leads.assignedToId, Number(assignedToId)));
    if (campaign) conditions.push(ilike(leads.campaignName, `%${campaign}%`));
    if (city) conditions.push(ilike(leads.city, `%${city}%`));
    if (service) conditions.push(ilike(leads.serviceInterestedIn, `%${service}%`));
    if (from) conditions.push(gte(leads.createdAt, new Date(from)));
    if (to) conditions.push(lte(leads.createdAt, new Date(to)));

    const rows = await db
      .select()
      .from(leads)
      .where(and(...conditions))
      .orderBy(desc(leads.createdAt));

    const allUsers = await db.select({ id: users.id, fullName: users.fullName }).from(users).where(eq(users.tenantId, tenantId));
    const userMap = new Map(allUsers.map((u) => [u.id, u.fullName]));

    const exportData = rows.map((l) => ({
      LeadID: l.leadCode,
      CustomerName: l.customerName,
      CompanyName: l.companyName || '',
      Email: l.email || '',
      PrimaryPhone: l.primaryPhone,
      WhatsApp: l.whatsappNumber || '',
      City: l.city || '',
      State: l.state || '',
      Country: l.country || '',
      ServiceInterestedIn: l.serviceInterestedIn || '',
      LeadSource: l.sourceName,
      CampaignName: l.campaignName || '',
      Status: l.statusName,
      Priority: l.priority,
      EstimatedDealValue: Number(l.estimatedDealValue || 0),
      AssignedEmployee: l.assignedToId ? userMap.get(l.assignedToId) || '' : 'Unassigned',
      CreatedDate: l.createdAt.toISOString(),
    }));

    await db.insert(exportJobs).values({
      tenantId,
      userId: user.id,
      format,
      filtersJson: { status, source, assignedToId, campaign, city, service, from, to },
      recordCount: exportData.length,
    });

    await logAudit({
      tenantId,
      userId: user.id,
      action: 'leads_exported',
      module: 'import_export',
      newValues: { format, recordCount: exportData.length },
      req,
    });

    const wb = XLSX.utils.book_new();
    const ws = XLSX.utils.json_to_sheet(exportData);
    XLSX.utils.book_append_sheet(wb, ws, 'Leads');

    if (format === 'csv') {
      const csv = XLSX.utils.sheet_to_csv(ws);
      res.setHeader('Content-Disposition', 'attachment; filename="digitace_leads_export.csv"');
      res.setHeader('Content-Type', 'text/csv');
      return res.send(csv);
    }

    const buf = XLSX.write(wb, { type: 'buffer', bookType: 'xlsx' });
    res.setHeader('Content-Disposition', 'attachment; filename="digitace_leads_export.xlsx"');
    res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
    return res.send(buf);
  } catch (err) {
    console.error('Export error:', err);
    return res.status(500).json({ error: 'Export failed.' });
  }
});

// POST /api/leads/bulk-update
router.post('/bulk-update', requireAuth, requireActiveSubscription, requirePermission('leads:edit'), async (req: AuthRequest, res) => {
  try {
    const user = req.currentUser!;
    const tenantId = user.tenantId;
    const { leadIds, statusName, priority } = req.body as {
      leadIds: number[];
      statusName?: string;
      priority?: string;
    };
    if (!Array.isArray(leadIds) || leadIds.length === 0) {
      return res.status(400).json({ error: 'leadIds array is required.' });
    }

    const targetLeads = await db
      .select()
      .from(leads)
      .where(and(eq(leads.tenantId, tenantId), inArray(leads.id, leadIds)));
    for (const l of targetLeads) {
      if (!(await canAccessLead(user, l))) {
        return res.status(403).json({ error: `Unauthorized to update lead ${l.leadCode}` });
      }
    }

    const updates: Record<string, unknown> = { updatedAt: new Date() };
    if (statusName) updates.statusName = statusName;
    if (priority) updates.priority = priority;

    await db
      .update(leads)
      .set(updates)
      .where(and(eq(leads.tenantId, tenantId), inArray(leads.id, leadIds)));

    for (const l of targetLeads) {
      await db.insert(leadActivities).values({
        leadId: l.id,
        userId: user.id,
        activityType: 'status_change',
        title: 'Bulk Lead Update',
        description: `Updated ${statusName ? `status to ${statusName}` : ''} ${priority ? `priority to ${priority}` : ''}`.trim(),
      });
    }

    return res.json({ updatedCount: targetLeads.length });
  } catch (err) {
    console.error('Bulk update error:', err);
    return res.status(500).json({ error: 'Bulk update failed.' });
  }
});

// POST /api/leads/bulk-assign
router.post('/bulk-assign', requireAuth, requireActiveSubscription, requirePermission('leads:assign'), async (req: AuthRequest, res) => {
  try {
    const user = req.currentUser!;
    const tenantId = user.tenantId;
    const { leadIds, toUserId, method = 'manual' } = req.body as {
      leadIds: number[];
      toUserId?: number;
      method?: AssignmentMethod;
    };
    if (!Array.isArray(leadIds) || leadIds.length === 0) {
      return res.status(400).json({ error: 'leadIds array is required.' });
    }

    const validLeads = await db
      .select({ id: leads.id })
      .from(leads)
      .where(and(eq(leads.tenantId, tenantId), inArray(leads.id, leadIds)));
    const validIds = new Set(validLeads.map((l) => l.id));

    const results = [];
    for (const id of leadIds) {
      if (!validIds.has(id)) continue;
      const r = await autoAssignLead({
        leadId: id,
        assignedById: user.id,
        manualToUserId: toUserId,
        preferredMethod: method,
        reason: 'Bulk lead assignment',
      });
      results.push({ leadId: id, ...r });
    }

    return res.json({ results });
  } catch (err) {
    console.error('Bulk assign error:', err);
    return res.status(500).json({ error: 'Bulk assignment failed.' });
  }
});

// POST /api/leads/bulk-delete — Permanently delete selected leads within tenant & authorized scope
router.post('/bulk-delete', requireAuth, requireActiveSubscription, requirePermission('leads:delete'), async (req: AuthRequest, res) => {
  try {
    const user = req.currentUser!;
    const tenantId = user.tenantId;
    const { leadIds } = req.body as { leadIds?: number[] };

    if (!Array.isArray(leadIds) || leadIds.length === 0) {
      return res.status(400).json({ error: 'leadIds array is required.' });
    }
    const cleanIds = Array.from(new Set(leadIds.map((x) => Number(x)).filter((x) => Number.isInteger(x) && x > 0)));
    if (cleanIds.length === 0) {
      return res.status(400).json({ error: 'No valid lead IDs provided.' });
    }
    if (cleanIds.length > 500) {
      return res.status(400).json({ error: 'Maximum 500 leads can be deleted in a single batch.' });
    }

    const targetLeads = await db
      .select()
      .from(leads)
      .where(and(eq(leads.tenantId, tenantId), inArray(leads.id, cleanIds)));

    if (targetLeads.length === 0) {
      return res.status(404).json({ error: 'No matching leads found in your organization.' });
    }

    for (const l of targetLeads) {
      if (!(await canAccessLead(user, l))) {
        return res.status(403).json({ error: `Forbidden: you do not have permission to delete lead ${l.leadCode}.` });
      }
    }

    const idsToDelete = targetLeads.map((l) => l.id);

    await db.transaction(async (tx) => {
      await tx
        .update(leads)
        .set({ duplicateOfLeadId: null })
        .where(and(eq(leads.tenantId, tenantId), inArray(leads.duplicateOfLeadId, idsToDelete)));
      await tx
        .delete(leads)
        .where(and(eq(leads.tenantId, tenantId), inArray(leads.id, idsToDelete)));
    });

    await logAudit({
      tenantId,
      userId: user.id,
      action: 'leads_bulk_deleted',
      module: 'leads',
      entityType: 'lead',
      newValues: {
        deletedCount: idsToDelete.length,
        leadCodes: targetLeads.slice(0, 25).map((l) => l.leadCode),
      },
      req,
    });

    return res.json({ success: true, deletedCount: idsToDelete.length });
  } catch (err) {
    console.error('Bulk delete leads error:', err);
    return res.status(500).json({ error: 'Bulk lead deletion failed.' });
  }
});

// GET /api/leads/:id — Full Lead 360 View
router.get('/:id', requireAuth, async (req: AuthRequest, res) => {
  try {
    const id = Number(req.params.id);
    if (!id) return res.status(400).json({ error: 'Invalid lead ID.' });

    const tenantId = req.currentUser!.tenantId;
    const [lead] = await db
      .select()
      .from(leads)
      .where(and(eq(leads.id, id), eq(leads.tenantId, tenantId)))
      .limit(1);
    if (!lead) return res.status(404).json({ error: 'Lead not found.' });

    if (!(await canAccessLead(req.currentUser!, lead))) {
      return res.status(403).json({ error: 'Forbidden: you do not have access to this lead.' });
    }

    const [
      notesList,
      activitiesList,
      assignmentsList,
      followupsList,
      callsList,
      emailsList,
      waList,
      attachList,
      tagLinks,
      cfValues,
      allUsers,
      leadDeals,
    ] = await Promise.all([
      db.select().from(leadNotes).where(eq(leadNotes.leadId, id)).orderBy(desc(leadNotes.createdAt)),
      db.select().from(leadActivities).where(eq(leadActivities.leadId, id)).orderBy(desc(leadActivities.createdAt)),
      db.select().from(leadAssignments).where(eq(leadAssignments.leadId, id)).orderBy(desc(leadAssignments.createdAt)),
      db.select().from(leadFollowups).where(eq(leadFollowups.leadId, id)).orderBy(desc(leadFollowups.scheduledAt)),
      db.select().from(callLogs).where(eq(callLogs.leadId, id)).orderBy(desc(callLogs.calledAt)),
      db.select().from(emailLogs).where(eq(emailLogs.leadId, id)).orderBy(desc(emailLogs.createdAt)),
      db.select().from(whatsappLogs).where(eq(whatsappLogs.leadId, id)).orderBy(desc(whatsappLogs.createdAt)),
      db.select().from(leadAttachments).where(eq(leadAttachments.leadId, id)).orderBy(desc(leadAttachments.createdAt)),
      db
        .select({ tagId: leadTags.id, name: leadTags.name, color: leadTags.color })
        .from(leadTagRelations)
        .innerJoin(leadTags, eq(leadTagRelations.tagId, leadTags.id))
        .where(eq(leadTagRelations.leadId, id)),
      db.select().from(customFieldValues).where(eq(customFieldValues.leadId, id)),
      db.select({ id: users.id, fullName: users.fullName }).from(users).where(eq(users.tenantId, tenantId)),
      db.select().from(deals).where(eq(deals.leadId, id)),
    ]);

    const userMap = new Map(allUsers.map((u) => [u.id, u.fullName]));

    return res.json({
      lead: {
        ...lead,
        assignedToName: lead.assignedToId ? userMap.get(lead.assignedToId) || null : null,
      },
      notes: notesList.map((n) => ({ ...n, authorName: n.userId ? userMap.get(n.userId) || 'Staff' : 'System' })),
      activities: activitiesList.map((a) => ({ ...a, actorName: a.userId ? userMap.get(a.userId) || 'Staff' : 'System' })),
      assignments: assignmentsList.map((a) => ({
        ...a,
        fromUserName: a.fromUserId ? userMap.get(a.fromUserId) || null : null,
        toUserName: userMap.get(a.toUserId) || `User #${a.toUserId}`,
        assignedByName: a.assignedById ? userMap.get(a.assignedById) || 'Auto' : 'Auto Engine',
      })),
      followups: followupsList.map((f) => ({
        ...f,
        assignedToName: userMap.get(f.assignedToId) || `User #${f.assignedToId}`,
      })),
      calls: callsList.map((c) => ({ ...c, userName: c.userId ? userMap.get(c.userId) || 'Staff' : 'Staff' })),
      emails: emailsList,
      whatsappMessages: waList,
      attachments: attachList,
      tags: tagLinks,
      customFieldValues: cfValues,
      deals: leadDeals,
    });
  } catch (err) {
    console.error('Get lead detail error:', err);
    return res.status(500).json({ error: 'Failed to load lead details.' });
  }
});

// PATCH /api/leads/:id — Update Lead fields
router.patch('/:id', requireAuth, requireActiveSubscription, requirePermission('leads:edit'), async (req: AuthRequest, res) => {
  try {
    const id = Number(req.params.id);
    const user = req.currentUser!;
    const tenantId = user.tenantId;
    const [existing] = await db
      .select()
      .from(leads)
      .where(and(eq(leads.id, id), eq(leads.tenantId, tenantId)))
      .limit(1);
    if (!existing) return res.status(404).json({ error: 'Lead not found.' });

    if (!(await canAccessLead(user, existing))) {
      return res.status(403).json({ error: 'Forbidden: you cannot modify this lead.' });
    }

    const body = req.body as Record<string, unknown>;
    const updates: Record<string, unknown> = { updatedAt: new Date() };

    const editableTextFields = [
      'customerName', 'companyName', 'email', 'primaryPhone', 'alternatePhone',
      'whatsappNumber', 'website', 'city', 'state', 'country', 'industry',
      'serviceInterestedIn', 'sourceName', 'campaignName', 'adSetName',
      'advertisementName', 'landingPageUrl', 'utmSource', 'utmMedium',
      'utmCampaign', 'utmContent', 'utmTerm', 'priority', 'statusName', 'notes',
    ];

    for (const field of editableTextFields) {
      if (body[field] !== undefined) {
        const val = body[field];
        if (field === 'customerName' && (!val || !String(val).trim())) {
          return res.status(400).json({ error: 'Customer Name cannot be empty.' });
        }
        if (field === 'primaryPhone' && (!val || !String(val).trim())) {
          return res.status(400).json({ error: 'Primary Phone cannot be empty.' });
        }
        updates[field] = typeof val === 'string' ? (val.trim() || null) : val;
      }
    }
    if (updates.customerName) updates.customerName = String(updates.customerName);
    if (updates.primaryPhone) updates.primaryPhone = String(updates.primaryPhone);

    if (body.primaryPhone !== undefined) {
      updates.normalizedPhone = normalizePhone(String(body.primaryPhone));
    }
    if (body.email !== undefined) {
      updates.normalizedEmail = normalizeEmail(String(body.email || '')) || null;
    }
    if (body.estimatedDealValue !== undefined) {
      updates.estimatedDealValue = String(Number(body.estimatedDealValue) || 0);
    }
    if (body.leadBudget !== undefined) {
      updates.leadBudget = body.leadBudget ? String(Number(body.leadBudget) || 0) : null;
    }

    if (body.statusName !== undefined) {
      const [statusRow] = await db.select().from(leadStatuses).where(eq(leadStatuses.name, String(body.statusName))).limit(1);
      updates.statusId = statusRow?.id ?? existing.statusId;
    }
    if (body.sourceName !== undefined) {
      const [sourceRow] = await db.select().from(leadSources).where(eq(leadSources.name, String(body.sourceName))).limit(1);
      updates.leadSourceId = sourceRow?.id ?? existing.leadSourceId;
    }

    if (body.assignedToId !== undefined) {
      const hasAssignPerm = user.roleSlug === 'super_admin' || user.permissions.includes('leads:assign');
      if (!hasAssignPerm) {
        return res.status(403).json({ error: 'Forbidden: missing leads:assign permission to reassign lead.' });
      }
      const nextAssignedId = body.assignedToId ? Number(body.assignedToId) : null;
      if (nextAssignedId !== existing.assignedToId) {
        if (nextAssignedId) {
          const [assignee] = await db
            .select({ id: users.id, fullName: users.fullName })
            .from(users)
            .where(and(eq(users.id, nextAssignedId), eq(users.tenantId, tenantId), eq(users.isActive, true)))
            .limit(1);
          if (!assignee) {
            return res.status(400).json({ error: 'Selected owner does not belong to your active organization.' });
          }
          await db.insert(leadAssignments).values({
            leadId: id,
            fromUserId: existing.assignedToId,
            toUserId: assignee.id,
            assignedById: user.id,
            method: 'manual',
            reason: 'Updated via Lead Management edit',
          });
        }
        updates.assignedToId = nextAssignedId;
      }
    }

    const [updated] = await db
      .update(leads)
      .set(updates)
      .where(and(eq(leads.id, id), eq(leads.tenantId, tenantId)))
      .returning();

    if (body.customFields && typeof body.customFields === 'object') {
      const cfMap = body.customFields as Record<string, string>;
      for (const [cfIdStr, val] of Object.entries(cfMap)) {
        const cfId = Number(cfIdStr);
        if (cfId && val !== undefined) {
          await db
            .insert(customFieldValues)
            .values({ customFieldId: cfId, leadId: id, value: String(val) })
            .onConflictDoUpdate({
              target: [customFieldValues.customFieldId, customFieldValues.leadId],
              set: { value: String(val), updatedAt: new Date() },
            });
        }
      }
    }

    if (body.statusName && body.statusName !== existing.statusName) {
      await db.insert(leadActivities).values({
        leadId: id,
        userId: user.id,
        activityType: 'status_change',
        title: `Status changed: ${existing.statusName} → ${body.statusName}`,
        description: `Updated by ${user.fullName}`,
      });

      if (existing.assignedToId && existing.assignedToId !== user.id) {
        await db.insert(notifications).values({
          userId: existing.assignedToId,
          type: body.statusName === 'Converted / Won' ? 'lead_converted' : 'status_changed',
          title: `Lead Status Updated: ${existing.customerName}`,
          message: `${existing.leadCode} moved to ${body.statusName} by ${user.fullName}.`,
          linkUrl: `/leads?leadId=${id}`,
          entityType: 'lead',
          entityId: id,
        });
      }
    } else {
      await db.insert(leadActivities).values({
        leadId: id,
        userId: user.id,
        activityType: 'updated',
        title: 'Lead Details Updated',
        description: `Edited by ${user.fullName}`,
      });
    }

    await logAudit({
      tenantId,
      userId: user.id,
      action: 'lead_updated',
      module: 'leads',
      entityType: 'lead',
      entityId: id,
      oldValues: { statusName: existing.statusName, estimatedDealValue: existing.estimatedDealValue },
      newValues: { statusName: updated.statusName, estimatedDealValue: updated.estimatedDealValue },
      req,
    });

    return res.json({ lead: updated });
  } catch (err) {
    console.error('Update lead error:', err);
    return res.status(500).json({ error: 'Failed to update lead.' });
  }
});

// DELETE /api/leads/:id
router.delete('/:id', requireAuth, requireActiveSubscription, requirePermission('leads:delete'), async (req: AuthRequest, res) => {
  try {
    const id = Number(req.params.id);
    const tenantId = req.currentUser!.tenantId;
    const [existing] = await db
      .select()
      .from(leads)
      .where(and(eq(leads.id, id), eq(leads.tenantId, tenantId)))
      .limit(1);
    if (!existing) return res.status(404).json({ error: 'Lead not found.' });

    if (!(await canAccessLead(req.currentUser!, existing))) {
      return res.status(403).json({ error: 'Forbidden.' });
    }

    await db.transaction(async (tx) => {
      await tx
        .update(leads)
        .set({ duplicateOfLeadId: null })
        .where(and(eq(leads.tenantId, tenantId), eq(leads.duplicateOfLeadId, id)));
      await tx.delete(leads).where(and(eq(leads.id, id), eq(leads.tenantId, tenantId)));
    });

    await logAudit({
      tenantId,
      userId: req.currentUser!.id,
      action: 'lead_deleted',
      module: 'leads',
      entityType: 'lead',
      entityId: id,
      oldValues: { leadCode: existing.leadCode, customerName: existing.customerName },
      req,
    });

    return res.json({ success: true });
  } catch (err) {
    console.error('Delete lead error:', err);
    return res.status(500).json({ error: 'Failed to delete lead.' });
  }
});

// POST /api/leads/:id/assign
router.post('/:id/assign', requireAuth, requireActiveSubscription, requirePermission('leads:assign'), async (req: AuthRequest, res) => {
  try {
    const id = Number(req.params.id);
    const tenantId = req.currentUser!.tenantId;
    const [lead] = await db
      .select()
      .from(leads)
      .where(and(eq(leads.id, id), eq(leads.tenantId, tenantId)))
      .limit(1);
    if (!lead) return res.status(404).json({ error: 'Lead not found.' });

    const { toUserId, method = 'manual', reason } = req.body as {
      toUserId?: number;
      method?: AssignmentMethod;
      reason?: string;
    };
    const result = await autoAssignLead({
      leadId: id,
      assignedById: req.currentUser!.id,
      manualToUserId: toUserId,
      preferredMethod: method,
      reason,
    });
    return res.json(result);
  } catch (err) {
    console.error('Assign lead error:', err);
    return res.status(500).json({ error: 'Failed to assign lead.' });
  }
});

// POST /api/leads/:id/notes
router.post('/:id/notes', requireAuth, requireActiveSubscription, async (req: AuthRequest, res) => {
  try {
    const id = Number(req.params.id);
    const [lead] = await db
      .select()
      .from(leads)
      .where(and(eq(leads.id, id), eq(leads.tenantId, req.currentUser!.tenantId)))
      .limit(1);
    if (!lead) return res.status(404).json({ error: 'Lead not found.' });
    if (!(await canAccessLead(req.currentUser!, lead))) return res.status(403).json({ error: 'Forbidden' });

    const { content, isInternal = true } = req.body as { content?: string; isInternal?: boolean };
    if (!content || !content.trim()) return res.status(400).json({ error: 'Note content required.' });

    const [note] = await db
      .insert(leadNotes)
      .values({ leadId: id, userId: req.currentUser!.id, content: content.trim(), isInternal })
      .returning();

    await db.insert(leadActivities).values({
      leadId: id,
      userId: req.currentUser!.id,
      activityType: 'note',
      title: 'Note Added',
      description: content.trim().slice(0, 140),
    });

    return res.status(201).json({ note });
  } catch (err) {
    console.error('Add note error:', err);
    return res.status(500).json({ error: 'Failed to save note.' });
  }
});

// POST /api/leads/:id/tags
router.post('/:id/tags', requireAuth, requireActiveSubscription, async (req: AuthRequest, res) => {
  try {
    const id = Number(req.params.id);
    const [lead] = await db
      .select()
      .from(leads)
      .where(and(eq(leads.id, id), eq(leads.tenantId, req.currentUser!.tenantId)))
      .limit(1);
    if (!lead) return res.status(404).json({ error: 'Lead not found.' });
    if (!(await canAccessLead(req.currentUser!, lead))) return res.status(403).json({ error: 'Forbidden' });

    const { name, color = '#334155' } = req.body as { name?: string; color?: string };
    if (!name || !name.trim()) return res.status(400).json({ error: 'Tag name required.' });

    const [tag] = await db
      .insert(leadTags)
      .values({ name: name.trim(), color })
      .onConflictDoUpdate({ target: leadTags.name, set: { color } })
      .returning();

    await db.insert(leadTagRelations).values({ leadId: id, tagId: tag.id }).onConflictDoNothing();
    return res.status(201).json({ tag });
  } catch (err) {
    console.error('Tag error:', err);
    return res.status(500).json({ error: 'Failed to attach tag.' });
  }
});

// POST /api/leads/:id/calls — Log Call Record
router.post('/:id/calls', requireAuth, requireActiveSubscription, async (req: AuthRequest, res) => {
  try {
    const id = Number(req.params.id);
    const [lead] = await db
      .select()
      .from(leads)
      .where(and(eq(leads.id, id), eq(leads.tenantId, req.currentUser!.tenantId)))
      .limit(1);
    if (!lead) return res.status(404).json({ error: 'Lead not found.' });
    if (!(await canAccessLead(req.currentUser!, lead))) return res.status(403).json({ error: 'Forbidden' });

    const { direction = 'outbound', durationSeconds = 0, outcome, notes } = req.body as {
      direction?: string;
      durationSeconds?: number;
      outcome?: string;
      notes?: string;
    };
    if (!outcome) return res.status(400).json({ error: 'Call outcome is required.' });

    const [call] = await db
      .insert(callLogs)
      .values({
        leadId: id,
        userId: req.currentUser!.id,
        phoneNumber: lead.primaryPhone,
        direction,
        durationSeconds: Number(durationSeconds) || 0,
        outcome,
        notes: notes || null,
      })
      .returning();

    await db.update(leads).set({ lastContactDate: new Date(), updatedAt: new Date() }).where(eq(leads.id, id));
    await db.insert(leadActivities).values({
      leadId: id,
      userId: req.currentUser!.id,
      activityType: 'call',
      title: `Call Logged (${direction})`,
      description: `Outcome: ${outcome} · Duration: ${durationSeconds}s${notes ? ` · ${notes}` : ''}`,
    });

    return res.status(201).json({ call });
  } catch (err) {
    console.error('Call log error:', err);
    return res.status(500).json({ error: 'Failed to log call.' });
  }
});

// POST /api/leads/:id/emails — Dispatch Email via Tenant SMTP (or log when SMTP is not configured)
router.post('/:id/emails', requireAuth, requireActiveSubscription, async (req: AuthRequest, res) => {
  try {
    const id = Number(req.params.id);
    const user = req.currentUser!;
    const tenantId = user.tenantId;
    const [lead] = await db
      .select()
      .from(leads)
      .where(and(eq(leads.id, id), eq(leads.tenantId, tenantId)))
      .limit(1);
    if (!lead) return res.status(404).json({ error: 'Lead not found.' });
    if (!(await canAccessLead(user, lead))) return res.status(403).json({ error: 'Forbidden' });

    const { subject, body, toEmail, cc, saveEmailToLead = false } = req.body as {
      subject?: string;
      body?: string;
      toEmail?: string;
      cc?: string;
      saveEmailToLead?: boolean;
    };
    const targetEmail = (toEmail?.trim() || lead.email || '').trim();
    if (!targetEmail || !targetEmail.includes('@') || !subject?.trim() || !body?.trim()) {
      return res.status(400).json({ error: 'A valid recipient email, subject, and body are required.' });
    }

    if (saveEmailToLead && toEmail?.trim()) {
      await db
        .update(leads)
        .set({
          email: targetEmail,
          normalizedEmail: normalizeEmail(targetEmail),
          updatedAt: new Date(),
        })
        .where(and(eq(leads.id, id), eq(leads.tenantId, tenantId)));
    }

    const dispatched = await sendCrmEmail({
      tenantId,
      userId: user.id,
      leadId: id,
      to: targetEmail,
      cc,
      replyTo: user.email,
      subject: subject.trim(),
      subtitle: `CRM Communication · ${lead.leadCode}`,
      body: body.trim(),
    });

    await db.update(leads).set({ lastContactDate: new Date(), updatedAt: new Date() }).where(eq(leads.id, id));

    const [emailLog] = dispatched.logId
      ? await db.select().from(emailLogs).where(eq(emailLogs.id, dispatched.logId)).limit(1)
      : [null];

    await db.insert(leadActivities).values({
      leadId: id,
      userId: user.id,
      activityType: 'email',
      title:
        dispatched.status === 'sent'
          ? `Email Sent: ${subject.trim()}`
          : dispatched.status === 'failed'
          ? `Email Failed: ${subject.trim()}`
          : `Email Recorded: ${subject.trim()}`,
      description: `To: ${targetEmail} (${dispatched.status})${dispatched.errorMessage ? ` — ${dispatched.errorMessage}` : ''}`,
    });

    return res.status(201).json({
      email: emailLog,
      status: dispatched.status,
      smtpConfigured: dispatched.smtpConfigured,
      errorMessage: dispatched.errorMessage,
    });
  } catch (err) {
    console.error('Email log error:', err);
    return res.status(500).json({ error: 'Failed to process email.' });
  }
});

// POST /api/leads/:id/whatsapp — Dispatch or Log WhatsApp Message using tenant's configured WhatsApp sender number
router.post('/:id/whatsapp', requireAuth, requireActiveSubscription, async (req: AuthRequest, res) => {
  try {
    const id = Number(req.params.id);
    const user = req.currentUser!;
    const tenantId = user.tenantId;
    const [lead] = await db
      .select()
      .from(leads)
      .where(and(eq(leads.id, id), eq(leads.tenantId, tenantId)))
      .limit(1);
    if (!lead) return res.status(404).json({ error: 'Lead not found.' });
    if (!(await canAccessLead(user, lead))) return res.status(403).json({ error: 'Forbidden' });

    const { message, toNumber, senderNumberId, saveNumberToLead, templateName } = req.body as {
      message?: string;
      toNumber?: string;
      senderNumberId?: number | null;
      saveNumberToLead?: boolean;
      templateName?: string | null;
    };
    const targetNum = (toNumber || lead.whatsappNumber || lead.primaryPhone || '').trim();
    if (!targetNum || !message || !message.trim()) {
      return res.status(400).json({ error: 'Phone number and message are required.' });
    }

    if (saveNumberToLead && toNumber && toNumber.trim()) {
      await db
        .update(leads)
        .set({ whatsappNumber: toNumber.trim(), updatedAt: new Date() })
        .where(and(eq(leads.id, id), eq(leads.tenantId, tenantId)));
    }

    const result = await dispatchWhatsAppMessageToTarget({
      tenantId,
      userId: user.id,
      leadId: id,
      toNumber: targetNum,
      message: message.trim(),
      senderNumberId,
      templateName,
    });

    return res.status(201).json({
      whatsapp: result.log,
      modeUsed: result.modeUsed,
      senderLabel: result.senderLabel,
      waLink: result.waLink,
      errorMessage: result.errorMessage,
    });
  } catch (err) {
    console.error('WhatsApp log error:', err);
    return res.status(500).json({ error: 'Failed to record WhatsApp message.' });
  }
});

export default router;
