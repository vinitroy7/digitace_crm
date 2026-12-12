import { Router } from 'express';
import { and, asc, count, desc, eq, ilike, or } from 'drizzle-orm';
import * as XLSX from 'xlsx';
import { db } from '../db/index.ts';
import {
  deals,
  dealStages,
  importJobs,
  leadActivities,
  leadNotes,
  leads,
  leadSources,
  leadStatuses,
  users,
} from '../db/schema.ts';
import { normalizeEmail, normalizePhone } from '../lib/crypto.ts';
import {
  AuthRequest,
  enforceTenantMonthlyLeadLimit,
  logAudit,
  requireActiveSubscription,
  requireAuth,
  requirePermission,
} from '../middleware/auth.ts';
import { autoAssignLead } from '../services/assignmentEngine.ts';

const router = Router();

export interface CrmPresetMeta {
  id: string;
  name: string;
  tagline: string;
  supportedFormats: string[];
  exportHint: string;
  detectKeywords: string[];
}

const CRM_PRESETS: CrmPresetMeta[] = [
  {
    id: 'zoho',
    name: 'Zoho CRM',
    tagline: 'Migrate Leads, Contacts & Potentials/Deals exported from Zoho CRM',
    supportedFormats: ['.csv', '.xlsx', '.xls'],
    exportHint: 'In Zoho CRM: Setup → Data Administration → Export → Choose Leads or Deals (CSV/XLS).',
    detectKeywords: ['lead owner', 'lead status', 'annual revenue', 'deal owner', 'closing date', 'lead source'],
  },
  {
    id: 'hubspot',
    name: 'HubSpot CRM',
    tagline: 'Migrate Contacts, Companies & Deals exported from HubSpot',
    supportedFormats: ['.csv', '.xlsx'],
    exportHint: 'In HubSpot: CRM → Contacts or Deals → Actions → Export view (CSV or XLSX).',
    detectKeywords: ['lifecycle stage', 'contact owner', 'lead status', 'deal stage', 'close date', 'record id'],
  },
  {
    id: 'salesforce',
    name: 'Salesforce',
    tagline: 'Migrate Salesforce Leads & Opportunities exports seamlessly',
    supportedFormats: ['.csv', '.xlsx'],
    exportHint: 'In Salesforce: Data Export or Reports → Export Details as CSV/Excel.',
    detectKeywords: ['lead status', 'rating', 'opportunity name', 'stage name', 'account name', 'owner full name'],
  },
  {
    id: 'pipedrive',
    name: 'Pipedrive',
    tagline: 'Migrate Pipedrive Persons, Organizations & Pipeline Deals',
    supportedFormats: ['.csv', '.xlsx', '.json'],
    exportHint: 'In Pipedrive: Tools & Apps → Export Data → Choose People or Deals (CSV/XLSX).',
    detectKeywords: ['person - name', 'deal - title', 'deal - value', 'deal - stage', 'organization - name', 'pipeline'],
  },
  {
    id: 'freshsales',
    name: 'Freshsales (Freshworks)',
    tagline: 'Migrate Freshsales Leads, Contacts & Sales Deals',
    supportedFormats: ['.csv', '.xlsx'],
    exportHint: 'In Freshsales: Leads / Deals List View → Export icon → Download CSV.',
    detectKeywords: ['work number', 'mobile number', 'territory', 'deal stage', 'expected close date'],
  },
  {
    id: 'leadsquared',
    name: 'LeadSquared',
    tagline: 'Migrate LeadSquared Prospect & Opportunity sheets',
    supportedFormats: ['.csv', '.xlsx'],
    exportHint: 'In LeadSquared: Leads → Manage Leads → Actions → Export Leads (CSV/XLSX).',
    detectKeywords: ['prospectstage', 'prospectid', 'mx_city', 'owneridname', 'leadstage'],
  },
  {
    id: 'generic',
    name: 'Excel / CSV / Custom CRM',
    tagline: 'Universal migration for spreadsheets, Tally/ERP exports, or custom JSON/CSV',
    supportedFormats: ['.xlsx', '.xls', '.csv', '.json'],
    exportHint: 'Upload any spreadsheet or JSON export containing customer names, phones/emails, or deals.',
    detectKeywords: [],
  },
];

const LEAD_TARGET_FIELDS = [
  { key: 'customerName', label: 'Customer / Full Name', required: true, hint: 'Full name (or combine First + Last Name below)' },
  { key: 'firstName', label: 'First Name (auto-combined)', required: false, hint: 'Combined with Last Name when Full Name is absent' },
  { key: 'lastName', label: 'Last Name (auto-combined)', required: false, hint: 'Combined with First Name' },
  { key: 'primaryPhone', label: 'Primary Phone', required: true, hint: 'Mobile or work phone' },
  { key: 'alternatePhone', label: 'Alternate Phone', required: false },
  { key: 'whatsappNumber', label: 'WhatsApp Number', required: false },
  { key: 'email', label: 'Email Address', required: false },
  { key: 'companyName', label: 'Company / Organization', required: false },
  { key: 'website', label: 'Website', required: false },
  { key: 'city', label: 'City', required: false },
  { key: 'state', label: 'State / Region', required: false },
  { key: 'country', label: 'Country', required: false },
  { key: 'industry', label: 'Industry', required: false },
  { key: 'serviceInterestedIn', label: 'Service / Product Interested', required: false },
  { key: 'sourceName', label: 'Lead Source', required: false },
  { key: 'campaignName', label: 'Campaign Name', required: false },
  { key: 'statusName', label: 'Lead Status / Stage', required: false },
  { key: 'priority', label: 'Priority / Rating', required: false },
  { key: 'leadBudget', label: 'Budget', required: false },
  { key: 'estimatedDealValue', label: 'Estimated Deal Value', required: false },
  { key: 'assignedTo', label: 'Assigned Owner (Name or Email)', required: false },
  { key: 'notes', label: 'Notes / Description', required: false },
  { key: 'createdAt', label: 'Original Created Date', required: false },
];

const DEAL_TARGET_FIELDS = [
  { key: 'title', label: 'Deal / Opportunity Title', required: true },
  { key: 'amount', label: 'Deal Value / Amount', required: false },
  { key: 'stageName', label: 'Pipeline Stage', required: false },
  { key: 'probability', label: 'Win Probability (%)', required: false },
  { key: 'expectedCloseDate', label: 'Expected Close Date', required: false },
  { key: 'customerName', label: 'Contact / Customer Name', required: false },
  { key: 'companyName', label: 'Company / Account Name', required: false },
  { key: 'email', label: 'Contact Email (for lead link)', required: false },
  { key: 'primaryPhone', label: 'Contact Phone (for lead link)', required: false },
  { key: 'owner', label: 'Deal Owner (Name or Email)', required: false },
  { key: 'lostReason', label: 'Lost Reason', required: false },
  { key: 'notes', label: 'Deal Notes / Next Step', required: false },
  { key: 'createdAt', label: 'Original Created Date', required: false },
];

const LEAD_HEADER_ALIASES: Record<string, string[]> = {
  customerName: ['customername', 'fullname', 'name', 'leadname', 'contactname', 'personname', 'clientname', 'prospectname', 'customer'],
  firstName: ['firstname', 'fname', 'givenname'],
  lastName: ['lastname', 'lname', 'surname', 'familyname'],
  primaryPhone: ['primaryphone', 'phone', 'phonenumber', 'mobile', 'mobilenumber', 'cell', 'cellphone', 'workphone', 'work', 'contactnumber', 'personphone', 'telephone'],
  alternatePhone: ['alternatephone', 'altphone', 'secondaryphone', 'homephone', 'otherphone', 'phone2'],
  whatsappNumber: ['whatsapp', 'whatsappnumber', 'wa', 'wanumber'],
  email: ['email', 'emailaddress', 'primaryemail', 'workemail', 'personemail', 'mail'],
  companyName: ['companyname', 'company', 'organization', 'organizationname', 'accountname', 'org', 'businessname', 'firm'],
  website: ['website', 'websiteurl', 'url', 'domain', 'companywebsite'],
  city: ['city', 'town', 'mxcity', 'mailingcity', 'billingcity', 'personcity'],
  state: ['state', 'province', 'region', 'mxstate', 'mailingstate'],
  country: ['country', 'countryregion', 'nation'],
  industry: ['industry', 'sector', 'vertical', 'businesstype'],
  serviceInterestedIn: ['serviceinterestedin', 'service', 'product', 'interest', 'requirement', 'solution', 'productinterest', 'mxrequirement'],
  sourceName: ['sourcename', 'leadsource', 'source', 'origin', 'channel', 'originaltrafficSource', 'originaltrafficsource', 'utmsource'],
  campaignName: ['campaignname', 'campaign', 'utmcampaign', 'adcampaign'],
  statusName: ['statusname', 'leadstatus', 'status', 'lifecyclestage', 'prospectstage', 'leadstage', 'stage'],
  priority: ['priority', 'rating', 'leadscoretier', 'urgency', 'hotwarmcold'],
  leadBudget: ['leadbudget', 'budget'],
  estimatedDealValue: ['estimateddealvalue', 'dealvalue', 'annualrevenue', 'revenue', 'expectedrevenue', 'value', 'amount', 'estvalue'],
  assignedTo: ['assignedto', 'leadowner', 'contactowner', 'owner', 'ownername', 'ownerfullname', 'owneridname', 'salesrep', 'assignee', 'assignedemployee'],
  notes: ['notes', 'description', 'comments', 'remarks', 'leadnotes', 'mxnotes', 'summary'],
  createdAt: ['createdat', 'createddate', 'createdtime', 'createdon', 'created', 'dateadded'],
};

const DEAL_HEADER_ALIASES: Record<string, string[]> = {
  title: ['title', 'dealtitle', 'dealname', 'opportunityname', 'opportunity', 'potentialname', 'subject', 'name'],
  amount: ['amount', 'dealvalue', 'value', 'deal amount', 'dealamount', 'revenue', 'expectedrevenue', 'price', 'total'],
  stageName: ['stagename', 'dealstage', 'stage', 'pipelinestage', 'salesstage', 'status'],
  probability: ['probability', 'winprobability', 'prob'],
  expectedCloseDate: ['expectedclosedate', 'closedate', 'closingdate', 'targetclosedate', 'expectedclose'],
  customerName: ['customername', 'contactname', 'personname', 'primarycontact', 'contact', 'leadname', 'fullname'],
  companyName: ['companyname', 'accountname', 'organizationname', 'company', 'organization', 'clientcompany'],
  email: ['email', 'contactemail', 'personemail', 'emailaddress'],
  primaryPhone: ['primaryphone', 'phone', 'contactphone', 'mobile', 'personphone', 'phonenumber'],
  owner: ['owner', 'dealowner', 'opportunityowner', 'assignedto', 'ownername', 'ownerfullname', 'salesrep'],
  lostReason: ['lostreason', 'reasonlost', 'closereason'],
  notes: ['notes', 'description', 'nextstep', 'comments', 'summary'],
  createdAt: ['createdat', 'createddate', 'createdtime', 'createdon', 'created'],
};

function normKey(s: string): string {
  return s.toLowerCase().replace(/[^a-z0-9]/g, '');
}

function parseMoney(raw: unknown): number {
  if (typeof raw === 'number' && Number.isFinite(raw)) return Math.max(0, raw);
  const str = String(raw ?? '').replace(/[^0-9.-]/g, '');
  const n = Number(str);
  return Number.isFinite(n) && n >= 0 ? n : 0;
}

function parseDateSafe(raw: unknown): Date | null {
  if (!raw) return null;
  if (raw instanceof Date && !Number.isNaN(raw.getTime())) return raw;
  if (typeof raw === 'number' && raw > 20000 && raw < 80000) {
    // Excel serial date
    const utcDays = Math.floor(raw - 25569);
    const d = new Date(utcDays * 86400 * 1000);
    return Number.isNaN(d.getTime()) ? null : d;
  }
  const s = String(raw).trim();
  if (!s) return null;
  const d = new Date(s);
  if (Number.isNaN(d.getTime())) return null;
  const y = d.getFullYear();
  if (y < 1995 || y > 2100) return null;
  return d;
}

function mapVendorLeadStatus(rawStatus: string, validStatuses: string[]): string {
  const s = rawStatus.trim().toLowerCase();
  if (!s) return 'New';
  const exact = validStatuses.find((v) => v.toLowerCase() === s);
  if (exact) return exact;

  if (s.includes('won') || s === 'customer' || s === 'evangelist' || s.includes('converted') || s === 'closed won') {
    return 'Converted / Won';
  }
  if (s.includes('not contacted') || s === 'open' || s === 'untouched' || s === 'uncontacted') {
    return 'Not Contacted';
  }
  if (s.includes('junk') || s.includes('invalid') || s.includes('spam') || s.includes('bad timing')) {
    return 'Invalid Lead';
  }
  if (s.includes('not interested') || s.includes('unqualified') || s.includes('disqualified')) {
    return 'Not Interested';
  }
  if (s.includes('lost') || s === 'closed lost') {
    return 'Lost';
  }
  if (s.includes('negotiation') || s.includes('decision') || s.includes('review')) {
    return 'Negotiation';
  }
  if (s.includes('proposal') || s.includes('quote') || s.includes('presentation')) {
    return 'Proposal Sent';
  }
  if (s.includes('meeting') || s.includes('demo') || s.includes('appointment') || s.includes('scheduled')) {
    return 'Meeting Scheduled';
  }
  if (s.includes('follow') || s.includes('nurtur') || s.includes('callback')) {
    return 'Follow-up Required';
  }
  if (s.includes('qualified') || s === 'sql' || s.includes('sales qualified')) {
    return 'Qualified';
  }
  if (s.includes('interest') || s === 'warm' || s === 'hot' || s === 'mql' || s.includes('marketing qualified')) {
    return 'Interested';
  }
  if (s.includes('contact') || s.includes('working') || s.includes('attempt') || s.includes('in progress')) {
    return 'Contacted';
  }
  if (s.includes('assign')) {
    return 'Assigned';
  }
  return 'New';
}

function mapVendorDealStage(rawStage: string, stages: Array<{ id?: number; name: string; defaultProbability: number; isWon: boolean; isLost: boolean }>) {
  const s = rawStage.trim().toLowerCase();
  const findByName = (name: string) => stages.find((st) => st.name.toLowerCase() === name.toLowerCase());
  const exact = stages.find((st) => st.name.toLowerCase() === s);
  if (exact) return exact;

  if (s.includes('won') || s === 'closed won') return findByName('Won') || stages[0];
  if (s.includes('lost') || s === 'closed lost' || s.includes('cancel')) return findByName('Lost') || stages[0];
  if (s.includes('negotiat') || s.includes('contract') || s.includes('decision')) return findByName('Negotiation') || stages[0];
  if (s.includes('propos') || s.includes('quote') || s.includes('present')) return findByName('Proposal') || stages[0];
  if (s.includes('meet') || s.includes('demo') || s.includes('appoint')) return findByName('Meeting') || stages[0];
  if (s.includes('qualif') || s.includes('need analysis') || s.includes('discovery')) return findByName('Qualified') || stages[0];
  if (s.includes('interest') || s.includes('evaluat')) return findByName('Interested') || stages[0];
  if (s.includes('contact') || s.includes('reach')) return findByName('Contacted') || stages[0];
  return findByName('New') || stages[0];
}

function mapVendorPriority(raw: string): 'Low' | 'Medium' | 'High' | 'Urgent' {
  const p = raw.trim().toLowerCase();
  if (p.includes('urgent') || p.includes('critical') || p === 'p0') return 'Urgent';
  if (p.includes('high') || p === 'hot' || p === 'p1') return 'High';
  if (p.includes('low') || p === 'cold' || p === 'p3') return 'Low';
  return 'Medium';
}

function detectSourceCrm(headers: string[], requested: string): string {
  if (requested && requested !== 'auto') return requested;
  const lowerHeaders = headers.map((h) => h.trim().toLowerCase());
  let bestId = 'generic';
  let bestScore = 0;

  for (const preset of CRM_PRESETS) {
    if (preset.id === 'generic') continue;
    let score = 0;
    for (const kw of preset.detectKeywords) {
      if (lowerHeaders.some((h) => h.includes(kw))) {
        score++;
      }
    }
    if (score > bestScore) {
      bestScore = score;
      bestId = preset.id;
    }
  }
  return bestScore > 0 ? bestId : 'generic';
}

function autoMapColumns(headers: string[], entityType: 'leads' | 'deals'): Record<string, string> {
  const aliases = entityType === 'deals' ? DEAL_HEADER_ALIASES : LEAD_HEADER_ALIASES;
  const normalizedHeaders = headers.map((h) => ({ raw: h, norm: normKey(h) }));
  const mapping: Record<string, string> = {};
  const usedHeaders = new Set<string>();

  for (const targetKey of Object.keys(aliases)) {
    mapping[targetKey] = '';
  }

  // Pass 1: Exact normalized match across ALL target fields first
  for (const [targetKey, aliasList] of Object.entries(aliases)) {
    const matched = normalizedHeaders.find(
      (h) => !usedHeaders.has(h.raw) && aliasList.some((a) => h.norm === normKey(a))
    );
    if (matched) {
      mapping[targetKey] = matched.raw;
      usedHeaders.add(matched.raw);
    }
  }

  // Pass 2: Suffix match only on remaining unmapped fields (for prefixed vendor headers like "Deal - Stage", "Person - Email")
  for (const [targetKey, aliasList] of Object.entries(aliases)) {
    if (mapping[targetKey]) continue;
    const matched = normalizedHeaders.find(
      (h) =>
        !usedHeaders.has(h.raw) &&
        aliasList.some((a) => {
          const na = normKey(a);
          return na.length >= 5 && h.norm.endsWith(na);
        })
    );
    if (matched) {
      mapping[targetKey] = matched.raw;
      usedHeaders.add(matched.raw);
    }
  }

  return mapping;
}

function parseUploadedFile(fileName: string, fileBase64: string): Record<string, unknown>[] {
  const base64Clean = fileBase64.includes(',') ? fileBase64.split(',')[1] : fileBase64;
  const buffer = Buffer.from(base64Clean, 'base64');
  const lower = fileName.toLowerCase();

  if (lower.endsWith('.json')) {
    const text = buffer.toString('utf8');
    const parsed = JSON.parse(text);
    const arr = Array.isArray(parsed)
      ? parsed
      : Array.isArray(parsed?.data)
        ? parsed.data
        : Array.isArray(parsed?.records)
          ? parsed.records
          : Array.isArray(parsed?.leads)
            ? parsed.leads
            : Array.isArray(parsed?.deals)
              ? parsed.deals
              : [];
    return arr
      .filter((item: unknown) => item && typeof item === 'object')
      .map((item: Record<string, unknown>) => {
        const flat: Record<string, unknown> = {};
        for (const [k, v] of Object.entries(item)) {
          flat[k] = v && typeof v === 'object' ? JSON.stringify(v) : (v ?? '');
        }
        return flat;
      });
  }

  const wb = XLSX.read(buffer, { type: 'buffer' });
  const firstSheet = wb.SheetNames[0];
  if (!firstSheet) return [];
  return XLSX.utils.sheet_to_json<Record<string, unknown>>(wb.Sheets[firstSheet], { defval: '' });
}

// GET /api/migration/presets — CRM presets, target fields, statuses, stages, employees, and past migration jobs
router.get('/presets', requireAuth, requirePermission('leads:import'), async (req: AuthRequest, res) => {
  try {
    const tenantId = req.currentUser!.tenantId;
    const [statusesList, sourcesList, stagesList, employeesList, historyList] = await Promise.all([
      db.select().from(leadStatuses).where(eq(leadStatuses.isActive, true)).orderBy(asc(leadStatuses.sortOrder)),
      db.select().from(leadSources).where(eq(leadSources.isActive, true)).orderBy(asc(leadSources.name)),
      db.select().from(dealStages).orderBy(asc(dealStages.sortOrder)),
      db
        .select({ id: users.id, fullName: users.fullName, email: users.email })
        .from(users)
        .where(and(eq(users.tenantId, tenantId), eq(users.isActive, true)))
        .orderBy(asc(users.fullName)),
      db
        .select()
        .from(importJobs)
        .where(eq(importJobs.tenantId, tenantId))
        .orderBy(desc(importJobs.createdAt))
        .limit(20),
    ]);

    return res.json({
      sources: CRM_PRESETS,
      leadFields: LEAD_TARGET_FIELDS,
      dealFields: DEAL_TARGET_FIELDS,
      statuses: statusesList,
      leadSources: sourcesList,
      dealStages: stagesList,
      employees: employeesList,
      history: historyList,
    });
  } catch (err) {
    console.error('Migration presets error:', err);
    return res.status(500).json({ error: 'Failed to load CRM migration configuration.' });
  }
});

// GET /api/migration/template/:entity — Download sample migration template for Leads or Deals
router.get('/template/:entity', requireAuth, requirePermission('leads:import'), (req: AuthRequest, res) => {
  const entity = req.params.entity === 'deals' ? 'deals' : 'leads';
  const source = String(req.query.source || 'generic');
  const format = req.query.format === 'csv' ? 'csv' : 'xlsx';

  const rows =
    entity === 'deals'
      ? [
          {
            'Deal Name': 'Enterprise CRM Rollout - Horizon FinTech',
            Amount: '450000',
            'Deal Stage': 'Proposal',
            'Win Probability': '75',
            'Expected Close Date': '2026-12-30',
            'Contact Name': 'Ananya Deshmukh',
            'Company Name': 'Horizon FinTech Pvt Ltd',
            Email: 'ananya@horizonfintech.in',
            Phone: '+91 9811223344',
            'Deal Owner': req.currentUser!.email,
            Notes: 'Migrated active deal with signed NDA',
          },
        ]
      : source === 'hubspot'
        ? [
            {
              'First Name': 'Vikram',
              'Last Name': 'Mehta',
              'Phone Number': '+91 9820445566',
              Email: 'vikram@mehtabuilders.in',
              Company: 'Mehta Infra Projects',
              City: 'Pune',
              State: 'Maharashtra',
              'Lifecycle Stage': 'Sales Qualified Lead',
              'Lead Status': 'Qualified',
              'Contact owner': req.currentUser!.email,
              'Annual Revenue': '320000',
              Notes: 'Migrated from HubSpot CRM',
            },
          ]
        : [
            {
              'Customer Name': 'Vikram Mehta',
              Company: 'Mehta Infra Projects',
              'Primary Phone': '+91 9820445566',
              Email: 'vikram@mehtabuilders.in',
              City: 'Pune',
              State: 'Maharashtra',
              Country: 'India',
              'Service Interested In': 'Enterprise CRM / ERP Implementation',
              'Lead Source': 'Referral',
              'Lead Status': 'Qualified',
              Priority: 'High',
              'Estimated Deal Value': '320000',
              'Lead Owner': req.currentUser!.fullName,
              Notes: 'Migrated from previous CRM',
            },
          ];

  const wb = XLSX.utils.book_new();
  const ws = XLSX.utils.json_to_sheet(rows);
  XLSX.utils.book_append_sheet(wb, ws, entity === 'deals' ? 'Deals_Migration' : 'Leads_Migration');

  if (format === 'csv') {
    const csv = XLSX.utils.sheet_to_csv(ws);
    res.setHeader('Content-Disposition', `attachment; filename="digitace_migration_${entity}.csv"`);
    res.setHeader('Content-Type', 'text/csv');
    return res.send(csv);
  }

  const buf = XLSX.write(wb, { type: 'buffer', bookType: 'xlsx' });
  res.setHeader('Content-Disposition', `attachment; filename="digitace_migration_${entity}.xlsx"`);
  res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
  return res.send(buf);
});

// POST /api/migration/parse — Upload CSV/XLSX/JSON and auto-map columns
router.post('/parse', requireAuth, requirePermission('leads:import'), async (req: AuthRequest, res) => {
  try {
    const {
      fileName = 'crm_export.csv',
      fileBase64,
      sourceCrm = 'auto',
      entityType = 'leads',
    } = req.body as {
      fileName?: string;
      fileBase64?: string;
      sourceCrm?: string;
      entityType?: 'leads' | 'deals';
    };

    if (!fileBase64) {
      return res.status(400).json({ error: 'Uploaded CRM export file data is required.' });
    }

    const rawRows = parseUploadedFile(fileName, fileBase64);
    if (rawRows.length === 0) {
      return res.status(400).json({ error: 'The uploaded file contains 0 data rows.' });
    }

    const headers = Object.keys(rawRows[0]);
    const detectedSourceCrm = detectSourceCrm(headers, sourceCrm);
    const autoMapping = autoMapColumns(headers, entityType === 'deals' ? 'deals' : 'leads');
    const cappedRows = rawRows.slice(0, 2000);

    return res.json({
      fileName,
      entityType: entityType === 'deals' ? 'deals' : 'leads',
      detectedSourceCrm,
      headers,
      totalRows: rawRows.length,
      truncated: rawRows.length > 2000,
      autoMapping,
      previewRows: cappedRows.slice(0, 15),
      rows: cappedRows,
    });
  } catch (err) {
    console.error('Migration parse error:', err);
    return res.status(400).json({ error: 'Could not read the uploaded file. Please export as CSV, Excel (.xlsx/.xls), or JSON.' });
  }
});

interface PreparedLeadRow {
  rowIndex: number;
  customerName: string;
  companyName: string | null;
  email: string | null;
  normalizedEmail: string | null;
  primaryPhone: string;
  normalizedPhone: string;
  alternatePhone: string | null;
  whatsappNumber: string | null;
  website: string | null;
  city: string | null;
  state: string | null;
  country: string;
  industry: string | null;
  serviceInterestedIn: string | null;
  sourceName: string;
  campaignName: string | null;
  statusName: string;
  priority: 'Low' | 'Medium' | 'High' | 'Urgent';
  leadBudget: string | null;
  estimatedDealValue: string;
  assignedToId: number | null;
  assignedToName: string | null;
  notes: string | null;
  createdAt: Date | null;
  validationStatus: 'valid' | 'update_existing' | 'duplicate' | 'invalid';
  errors: string[];
  duplicateLeadId: number | null;
  duplicateLeadCode: string | null;
}

function buildOwnerLookup(empRows: Array<{ id: number; fullName: string; email: string }>) {
  const byEmail = new Map<string, { id: number; name: string }>();
  const byName = new Map<string, { id: number; name: string }>();
  for (const e of empRows) {
    byEmail.set(e.email.trim().toLowerCase(), { id: e.id, name: e.fullName });
    byName.set(e.fullName.trim().toLowerCase(), { id: e.id, name: e.fullName });
  }
  return {
    resolve(raw: string, fallbackOwnerId: number | null): { id: number | null; name: string | null } {
      const clean = raw.trim().toLowerCase();
      if (clean) {
        const hit = byEmail.get(clean) || byName.get(clean);
        if (hit) return hit;
      }
      if (fallbackOwnerId) {
        const fb = empRows.find((e) => e.id === fallbackOwnerId);
        if (fb) return { id: fb.id, name: fb.fullName };
      }
      return { id: null, name: null };
    },
  };
}

// POST /api/migration/dry-run — Validate, normalize, deduplicate, and match owners/statuses before migrating
router.post('/dry-run', requireAuth, requirePermission('leads:import'), async (req: AuthRequest, res) => {
  try {
    const user = req.currentUser!;
    const tenantId = user.tenantId;
    const {
      entityType = 'leads',
      sourceCrm = 'generic',
      mapping = {},
      defaultOwnerId = null,
      defaultSourceName = 'Excel / CSV Import',
      duplicateStrategy = 'skip',
      saveUnmappedToNotes = true,
      rows = [],
    } = req.body as {
      entityType?: 'leads' | 'deals';
      sourceCrm?: string;
      mapping?: Record<string, string>;
      defaultOwnerId?: number | null;
      defaultSourceName?: string;
      duplicateStrategy?: 'skip' | 'update_existing' | 'allow_duplicate';
      saveUnmappedToNotes?: boolean;
      rows?: Array<Record<string, unknown>>;
    };

    if (!Array.isArray(rows) || rows.length === 0) {
      return res.status(400).json({ error: 'No rows provided for validation.' });
    }

    const [statusesRows, stagesRows, empRows, existingLeads] = await Promise.all([
      db.select({ name: leadStatuses.name }).from(leadStatuses).where(eq(leadStatuses.isActive, true)),
      db.select().from(dealStages).orderBy(asc(dealStages.sortOrder)),
      db
        .select({ id: users.id, fullName: users.fullName, email: users.email })
        .from(users)
        .where(and(eq(users.tenantId, tenantId), eq(users.isActive, true))),
      db
        .select({
          id: leads.id,
          leadCode: leads.leadCode,
          customerName: leads.customerName,
          companyName: leads.companyName,
          normalizedPhone: leads.normalizedPhone,
          normalizedEmail: leads.normalizedEmail,
        })
        .from(leads)
        .where(eq(leads.tenantId, tenantId)),
    ]);

    const ownerLookup = buildOwnerLookup(empRows);
    const validStatusNames = statusesRows.map((s) => s.name);
    const mappedColumns = new Set(Object.values(mapping).filter(Boolean));

    const phoneMap = new Map<string, { id: number; leadCode: string }>();
    const emailMap = new Map<string, { id: number; leadCode: string }>();
    for (const l of existingLeads) {
      if (l.normalizedPhone && l.normalizedPhone.length >= 7 && !phoneMap.has(l.normalizedPhone)) {
        phoneMap.set(l.normalizedPhone, { id: l.id, leadCode: l.leadCode });
      }
      if (l.normalizedEmail && !emailMap.has(l.normalizedEmail)) {
        emailMap.set(l.normalizedEmail, { id: l.id, leadCode: l.leadCode });
      }
    }

    if (entityType === 'deals') {
      const preparedDeals = rows.map((raw, idx) => {
        const read = (field: string) => {
          const col = mapping[field];
          return col ? String(raw[col] ?? '').trim() : '';
        };
        const title = read('title');
        const amount = parseMoney(read('amount'));
        const stage = mapVendorDealStage(read('stageName') || 'New', stagesRows);
        const probRaw = Number(read('probability'));
        const probability = Number.isFinite(probRaw) && probRaw >= 0 && probRaw <= 100 ? probRaw : stage.defaultProbability;
        const expectedCloseDate = parseDateSafe(read('expectedCloseDate'));
        const customerName = read('customerName');
        const companyName = read('companyName');
        const email = read('email');
        const primaryPhone = read('primaryPhone');
        const normPhone = normalizePhone(primaryPhone);
        const normEmail = normalizeEmail(email);
        const owner = ownerLookup.resolve(read('owner'), defaultOwnerId ? Number(defaultOwnerId) : user.id);

        const matchedLead =
          (normPhone && normPhone.length >= 7 ? phoneMap.get(normPhone) : undefined) ||
          (normEmail ? emailMap.get(normEmail) : undefined) ||
          existingLeads.find(
            (l) =>
              (customerName && l.customerName.toLowerCase() === customerName.toLowerCase()) ||
              (companyName && l.companyName && l.companyName.toLowerCase() === companyName.toLowerCase())
          );

        const errors: string[] = [];
        if (!title) errors.push('Missing Deal / Opportunity Title');
        if (!matchedLead && !customerName && !companyName && !email && !primaryPhone) {
          errors.push('Include Contact Name, Company, Email, or Phone to link/create the Deal customer');
        }

        return {
          rowIndex: idx,
          title,
          amount,
          stageName: stage.name,
          probability,
          expectedCloseDate: expectedCloseDate ? expectedCloseDate.toISOString() : null,
          customerName: customerName || companyName || email || title,
          companyName: companyName || null,
          email: email || null,
          primaryPhone: primaryPhone || null,
          ownerId: owner.id,
          ownerName: owner.name || 'Current User',
          lostReason: read('lostReason') || null,
          notes: read('notes') || null,
          matchedLeadCode: matchedLead?.leadCode || null,
          willAutoCreateLead: !matchedLead,
          validationStatus: errors.length > 0 ? ('invalid' as const) : ('valid' as const),
          errors,
        };
      });

      const validCount = preparedDeals.filter((d) => d.validationStatus === 'valid').length;
      const invalidCount = preparedDeals.filter((d) => d.validationStatus === 'invalid').length;
      const linkedExistingCount = preparedDeals.filter((d) => d.validationStatus === 'valid' && !d.willAutoCreateLead).length;
      const autoCreateLeadCount = preparedDeals.filter((d) => d.validationStatus === 'valid' && d.willAutoCreateLead).length;

      return res.json({
        entityType: 'deals',
        sourceCrm,
        summary: {
          total: preparedDeals.length,
          valid: validCount,
          updateExisting: 0,
          duplicates: 0,
          invalid: invalidCount,
          linkedExistingLeads: linkedExistingCount,
          willAutoCreateLeads: autoCreateLeadCount,
        },
        rows: preparedDeals,
      });
    }

    // Leads Dry Run
    const seenPhonesInFile = new Set<string>();
    const seenEmailsInFile = new Set<string>();

    const preparedLeads: PreparedLeadRow[] = rows.map((raw, idx) => {
      const read = (field: string) => {
        const col = mapping[field];
        return col ? String(raw[col] ?? '').trim() : '';
      };

      const fullName = read('customerName');
      const combinedName = [read('firstName'), read('lastName')].filter(Boolean).join(' ').trim();
      const customerName = fullName || combinedName;

      const rawPhone = read('primaryPhone') || read('whatsappNumber') || read('alternatePhone');
      const normPhone = normalizePhone(rawPhone);
      const email = read('email') || null;
      const normEmail = normalizeEmail(email) || null;

      const errors: string[] = [];
      if (!customerName) errors.push('Missing Customer Name');
      if (!normPhone || normPhone.length < 7) errors.push('Missing or invalid Phone Number (min 7 digits)');
      if (email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) errors.push('Invalid Email format');

      let dup: { id: number; leadCode: string } | null = null;
      let inFileDup = false;
      if (normPhone && phoneMap.has(normPhone)) dup = phoneMap.get(normPhone)!;
      if (!dup && normEmail && emailMap.has(normEmail)) dup = emailMap.get(normEmail)!;
      if (!dup && normPhone && seenPhonesInFile.has(normPhone)) inFileDup = true;
      if (!dup && normEmail && seenEmailsInFile.has(normEmail)) inFileDup = true;

      if (normPhone && normPhone.length >= 7) seenPhonesInFile.add(normPhone);
      if (normEmail) seenEmailsInFile.add(normEmail);

      let validationStatus: PreparedLeadRow['validationStatus'] = 'valid';
      if (errors.length > 0) {
        validationStatus = 'invalid';
      } else if (dup) {
        validationStatus =
          duplicateStrategy === 'update_existing'
            ? 'update_existing'
            : duplicateStrategy === 'allow_duplicate'
              ? 'valid'
              : 'duplicate';
      } else if (inFileDup) {
        validationStatus = duplicateStrategy === 'allow_duplicate' ? 'valid' : 'duplicate';
      }

      const owner = ownerLookup.resolve(read('assignedTo'), defaultOwnerId ? Number(defaultOwnerId) : null);
      const statusName = mapVendorLeadStatus(read('statusName') || 'New', validStatusNames);
      const priority = mapVendorPriority(read('priority') || 'Medium');

      let noteText = read('notes');
      if (saveUnmappedToNotes) {
        const extraParts: string[] = [];
        for (const [col, val] of Object.entries(raw)) {
          if (!mappedColumns.has(col) && String(val ?? '').trim()) {
            extraParts.push(`${col}: ${String(val).trim()}`);
          }
        }
        if (extraParts.length > 0) {
          noteText = [noteText, `[Migrated ${sourceCrm.toUpperCase()} fields] ${extraParts.join(' | ')}`]
            .filter(Boolean)
            .join('\n');
        }
      }

      return {
        rowIndex: idx,
        customerName,
        companyName: read('companyName') || null,
        email,
        normalizedEmail: normEmail,
        primaryPhone: rawPhone,
        normalizedPhone: normPhone,
        alternatePhone: read('alternatePhone') || null,
        whatsappNumber: read('whatsappNumber') || rawPhone || null,
        website: read('website') || null,
        city: read('city') || null,
        state: read('state') || null,
        country: read('country') || 'India',
        industry: read('industry') || null,
        serviceInterestedIn: read('serviceInterestedIn') || null,
        sourceName: read('sourceName') || defaultSourceName || 'Excel / CSV Import',
        campaignName: read('campaignName') || null,
        statusName,
        priority,
        leadBudget: read('leadBudget') ? String(parseMoney(read('leadBudget'))) : null,
        estimatedDealValue: String(parseMoney(read('estimatedDealValue'))),
        assignedToId: owner.id,
        assignedToName: owner.name,
        notes: noteText || null,
        createdAt: parseDateSafe(read('createdAt')),
        validationStatus,
        errors,
        duplicateLeadId: dup?.id ?? null,
        duplicateLeadCode: dup?.leadCode ?? (inFileDup ? 'IN_FILE_DUPLICATE' : null),
      };
    });

    const newCreateCount = preparedLeads.filter((r) => r.validationStatus === 'valid').length;
    const quota = await enforceTenantMonthlyLeadLimit(tenantId, newCreateCount);

    return res.json({
      entityType: 'leads',
      sourceCrm,
      quota,
      summary: {
        total: preparedLeads.length,
        valid: newCreateCount,
        updateExisting: preparedLeads.filter((r) => r.validationStatus === 'update_existing').length,
        duplicates: preparedLeads.filter((r) => r.validationStatus === 'duplicate').length,
        invalid: preparedLeads.filter((r) => r.validationStatus === 'invalid').length,
      },
      rows: preparedLeads,
    });
  } catch (err) {
    console.error('Migration dry-run error:', err);
    return res.status(500).json({ error: 'Migration validation failed.' });
  }
});

// POST /api/migration/execute — Commit CRM migration into Digitace CRM
router.post('/execute', requireAuth, requireActiveSubscription, requirePermission('leads:import'), async (req: AuthRequest, res) => {
  try {
    const user = req.currentUser!;
    const tenantId = user.tenantId;
    const {
      entityType = 'leads',
      sourceCrm = 'generic',
      fileName = 'crm_migration.csv',
      autoAssignUnmatched = true,
      rows = [],
    } = req.body as {
      entityType?: 'leads' | 'deals';
      sourceCrm?: string;
      fileName?: string;
      autoAssignUnmatched?: boolean;
      rows?: Array<Record<string, any>>;
    };

    if (!Array.isArray(rows) || rows.length === 0) {
      return res.status(400).json({ error: 'No validated migration rows provided.' });
    }

    const year = new Date().getFullYear();

    // Monotonic code counters within batch
    const [{ value: leadTotal }] = await db.select({ value: count() }).from(leads).where(eq(leads.tenantId, tenantId));
    const [latestLead] = await db
      .select({ leadCode: leads.leadCode })
      .from(leads)
      .where(eq(leads.tenantId, tenantId))
      .orderBy(desc(leads.id))
      .limit(1);
    let nextLeadSeq = Number(leadTotal) + 1;
    if (latestLead?.leadCode) {
      const m = latestLead.leadCode.match(/(\d+)$/);
      if (m) nextLeadSeq = Math.max(nextLeadSeq, Number(m[1]) + 1);
    }
    const leadPrefix = tenantId > 1 ? `DT${tenantId}-${year}` : `DT-${year}`;
    const allocLeadCode = async () => {
      while (true) {
        const cand = `${leadPrefix}-${String(nextLeadSeq++).padStart(4, '0')}`;
        const [ex] = await db.select({ id: leads.id }).from(leads).where(eq(leads.leadCode, cand)).limit(1);
        if (!ex) return cand;
      }
    };

    if (entityType === 'deals') {
      const [{ value: dealTotal }] = await db.select({ value: count() }).from(deals).where(eq(deals.tenantId, tenantId));
      const [latestDeal] = await db
        .select({ dealCode: deals.dealCode })
        .from(deals)
        .where(eq(deals.tenantId, tenantId))
        .orderBy(desc(deals.id))
        .limit(1);
      let nextDealSeq = Number(dealTotal) + 1;
      if (latestDeal?.dealCode) {
        const m = latestDeal.dealCode.match(/(\d+)$/);
        if (m) nextDealSeq = Math.max(nextDealSeq, Number(m[1]) + 1);
      }
      const dealPrefix = tenantId > 1 ? `DL${tenantId}-${year}` : `DL-${year}`;
      const allocDealCode = async () => {
        while (true) {
          const cand = `${dealPrefix}-${String(nextDealSeq++).padStart(4, '0')}`;
          const [ex] = await db.select({ id: deals.id }).from(deals).where(eq(deals.dealCode, cand)).limit(1);
          if (!ex) return cand;
        }
      };

      const stagesList = await db.select().from(dealStages);
      let importedCount = 0;
      let createdLeadsForDealsCount = 0;
      let invalidCount = 0;
      const skippedRows: Array<Record<string, unknown>> = [];

      for (const r of rows) {
        if (r.validationStatus === 'invalid' || !r.title) {
          invalidCount++;
          skippedRows.push({ ...r, skipReason: (r.errors || []).join('; ') || 'Invalid deal row' });
          continue;
        }

        const normPhone = r.primaryPhone ? normalizePhone(String(r.primaryPhone)) : '';
        const normEmail = r.email ? normalizeEmail(String(r.email)) : '';
        let linkedLeadId: number | null = null;

        const conds = [];
        if (normPhone && normPhone.length >= 7) conds.push(eq(leads.normalizedPhone, normPhone));
        if (normEmail) conds.push(eq(leads.normalizedEmail, normEmail));
        if (r.customerName) conds.push(ilike(leads.customerName, String(r.customerName)));

        if (conds.length > 0) {
          const [foundLead] = await db
            .select({ id: leads.id })
            .from(leads)
            .where(and(eq(leads.tenantId, tenantId), or(...conds)))
            .limit(1);
          if (foundLead) linkedLeadId = foundLead.id;
        }

        if (!linkedLeadId) {
          const quota = await enforceTenantMonthlyLeadLimit(tenantId, 1);
          if (!quota.allowed) {
            return res.status(403).json({ error: quota.error, code: 'LEAD_QUOTA_REACHED' });
          }
          const leadCode = await allocLeadCode();
          const [newLead] = await db
            .insert(leads)
            .values({
              tenantId,
              leadCode,
              customerName: String(r.customerName || r.companyName || r.title),
              companyName: r.companyName || null,
              email: r.email || null,
              normalizedEmail: normEmail || null,
              primaryPhone: r.primaryPhone || 'Not Provided',
              normalizedPhone: normPhone || '',
              sourceName: `Migration (${sourceCrm.toUpperCase()})`,
              statusName: r.stageName === 'Won' ? 'Converted / Won' : r.stageName === 'Lost' ? 'Lost' : 'Qualified',
              estimatedDealValue: String(Number(r.amount) || 0),
              assignedToId: r.ownerId ? Number(r.ownerId) : user.id,
              createdById: user.id,
            })
            .returning();
          linkedLeadId = newLead.id;
          createdLeadsForDealsCount++;
        }

        const stage = mapVendorDealStage(String(r.stageName || 'New'), stagesList);
        const dealCode = await allocDealCode();
        const createdAt = r.createdAt ? new Date(r.createdAt) : new Date();

        await db.insert(deals).values({
          tenantId,
          dealCode,
          leadId: linkedLeadId,
          title: String(r.title),
          amount: String(Number(r.amount) || 0),
          stageId: stage?.id ?? null,
          stageName: stage?.name || String(r.stageName || 'New'),
          probability: Number(r.probability ?? stage?.defaultProbability ?? 10),
          expectedCloseDate: r.expectedCloseDate ? new Date(r.expectedCloseDate) : null,
          ownerId: r.ownerId ? Number(r.ownerId) : user.id,
          notes: r.notes || null,
          lostReason: r.lostReason || null,
          wonAt: stage?.isWon ? createdAt : null,
          lostAt: stage?.isLost ? createdAt : null,
          createdAt: Number.isNaN(createdAt.getTime()) ? new Date() : createdAt,
        });

        importedCount++;
      }

      const [job] = await db
        .insert(importJobs)
        .values({
          tenantId,
          userId: user.id,
          fileName: `[${sourceCrm.toUpperCase()} Deals] ${fileName}`,
          totalRows: rows.length,
          importedCount,
          duplicateCount: 0,
          invalidCount,
          status: 'completed',
          summaryJson: { sourceCrm, entityType: 'deals', createdLeadsForDealsCount },
        })
        .returning();

      await logAudit({
        tenantId,
        userId: user.id,
        action: 'crm_migration_completed',
        module: 'import_export',
        entityType: 'import_job',
        entityId: job.id,
        newValues: { sourceCrm, entityType: 'deals', importedCount, createdLeadsForDealsCount, invalidCount },
        req,
      });

      return res.json({
        job,
        summary: {
          importedCount,
          updatedCount: 0,
          createdLeadsForDealsCount,
          duplicateCount: 0,
          invalidCount,
        },
        skippedRows,
      });
    }

    // Leads Execution
    const [statusRows, sourceRows] = await Promise.all([
      db.select().from(leadStatuses),
      db.select().from(leadSources),
    ]);
    const statusIdByName = new Map(statusRows.map((s) => [s.name.toLowerCase(), s.id]));
    const sourceIdByName = new Map(sourceRows.map((s) => [s.name.toLowerCase(), s.id]));

    let importedCount = 0;
    let updatedCount = 0;
    let duplicateCount = 0;
    let invalidCount = 0;
    const skippedRows: Array<Record<string, unknown>> = [];

    for (const r of rows) {
      if (r.validationStatus === 'invalid') {
        invalidCount++;
        skippedRows.push({ ...r, skipReason: (r.errors || []).join('; ') || 'Invalid row' });
        continue;
      }
      if (r.validationStatus === 'duplicate') {
        duplicateCount++;
        skippedRows.push({ ...r, skipReason: `Duplicate of ${r.duplicateLeadCode || 'existing lead'}` });
        continue;
      }

      if (r.validationStatus === 'update_existing' && r.duplicateLeadId) {
        const [existing] = await db
          .select()
          .from(leads)
          .where(and(eq(leads.id, Number(r.duplicateLeadId)), eq(leads.tenantId, tenantId)))
          .limit(1);

        if (existing) {
          const patch: Record<string, unknown> = { updatedAt: new Date() };
          if (!existing.companyName && r.companyName) patch.companyName = r.companyName;
          if (!existing.email && r.email) {
            patch.email = r.email;
            patch.normalizedEmail = normalizeEmail(r.email) || null;
          }
          if (!existing.city && r.city) patch.city = r.city;
          if (!existing.state && r.state) patch.state = r.state;
          if (!existing.industry && r.industry) patch.industry = r.industry;
          if (!existing.serviceInterestedIn && r.serviceInterestedIn) patch.serviceInterestedIn = r.serviceInterestedIn;
          if (Number(existing.estimatedDealValue || 0) === 0 && Number(r.estimatedDealValue || 0) > 0) {
            patch.estimatedDealValue = String(Number(r.estimatedDealValue));
          }
          if (r.notes) {
            patch.notes = existing.notes ? `${existing.notes}\n---\n${r.notes}` : r.notes;
          }

          await db.update(leads).set(patch).where(eq(leads.id, existing.id));
          if (r.notes) {
            await db.insert(leadNotes).values({
              leadId: existing.id,
              userId: user.id,
              content: String(r.notes),
              isInternal: true,
            });
          }
          await db.insert(leadActivities).values({
            leadId: existing.id,
            userId: user.id,
            activityType: 'updated',
            title: `Merged from ${sourceCrm.toUpperCase()} Migration`,
            description: `Missing fields & notes merged from ${fileName}`,
          });
          updatedCount++;
          continue;
        }
      }

      const quota = await enforceTenantMonthlyLeadLimit(tenantId, 1);
      if (!quota.allowed) {
        return res.status(403).json({
          error: `${quota.error} (${importedCount} leads migrated before plan limit reached.)`,
          code: 'LEAD_QUOTA_REACHED',
        });
      }

      const leadCode = await allocLeadCode();
      const statusName = String(r.statusName || 'New');
      const sourceName = String(r.sourceName || 'Excel / CSV Import');
      const createdAt = r.createdAt ? new Date(r.createdAt) : new Date();
      const safeCreatedAt = Number.isNaN(createdAt.getTime()) ? new Date() : createdAt;

      const [created] = await db
        .insert(leads)
        .values({
          tenantId,
          leadCode,
          customerName: String(r.customerName),
          companyName: r.companyName || null,
          email: r.email || null,
          normalizedEmail: r.email ? normalizeEmail(String(r.email)) || null : null,
          primaryPhone: String(r.primaryPhone),
          normalizedPhone: normalizePhone(String(r.primaryPhone)),
          alternatePhone: r.alternatePhone || null,
          whatsappNumber: r.whatsappNumber || String(r.primaryPhone),
          website: r.website || null,
          city: r.city || null,
          state: r.state || null,
          country: r.country || 'India',
          industry: r.industry || null,
          serviceInterestedIn: r.serviceInterestedIn || null,
          leadSourceId: sourceIdByName.get(sourceName.toLowerCase()) ?? null,
          sourceName,
          campaignName: r.campaignName || null,
          leadBudget: r.leadBudget ? String(Number(r.leadBudget) || 0) : null,
          estimatedDealValue: String(Number(r.estimatedDealValue) || 0),
          priority: r.priority || 'Medium',
          statusId: statusIdByName.get(statusName.toLowerCase()) ?? null,
          statusName,
          assignedToId: r.assignedToId ? Number(r.assignedToId) : null,
          createdById: user.id,
          notes: r.notes || null,
          createdAt: safeCreatedAt,
        })
        .returning();

      if (r.notes) {
        await db.insert(leadNotes).values({
          leadId: created.id,
          userId: user.id,
          content: String(r.notes),
          isInternal: true,
        });
      }

      await db.insert(leadActivities).values({
        leadId: created.id,
        userId: user.id,
        activityType: 'created',
        title: `Migrated from ${sourceCrm.toUpperCase()}`,
        description: `Imported via CRM Migration Wizard (${fileName})`,
      });

      if (!created.assignedToId && autoAssignUnmatched) {
        await autoAssignLead({
          leadId: created.id,
          assignedById: user.id,
          reason: `Auto-assigned during ${sourceCrm.toUpperCase()} CRM migration`,
        });
      }

      importedCount++;
    }

    const [job] = await db
      .insert(importJobs)
      .values({
        tenantId,
        userId: user.id,
        fileName: `[${sourceCrm.toUpperCase()} Leads] ${fileName}`,
        totalRows: rows.length,
        importedCount: importedCount + updatedCount,
        duplicateCount,
        invalidCount,
        status: 'completed',
        summaryJson: { sourceCrm, entityType: 'leads', importedCount, updatedCount },
      })
      .returning();

    await logAudit({
      tenantId,
      userId: user.id,
      action: 'crm_migration_completed',
      module: 'import_export',
      entityType: 'import_job',
      entityId: job.id,
      newValues: { sourceCrm, entityType: 'leads', importedCount, updatedCount, duplicateCount, invalidCount },
      req,
    });

    return res.json({
      job,
      summary: {
        importedCount,
        updatedCount,
        createdLeadsForDealsCount: 0,
        duplicateCount,
        invalidCount,
      },
      skippedRows,
    });
  } catch (err) {
    console.error('Migration execute error:', err);
    return res.status(500).json({ error: 'CRM migration execution failed.' });
  }
});

export default router;
