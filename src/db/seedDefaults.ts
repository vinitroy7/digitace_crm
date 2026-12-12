import bcrypt from 'bcryptjs';
import { count, eq, isNull } from 'drizzle-orm';
import { db } from './index.ts';
import {
  apiKeys,
  assignmentRules,
  auditLogs,
  billingDocuments,
  campaigns,
  customFields,
  deals,
  dealStages,
  departments,
  exportJobs,
  importJobs,
  integrationLogs,
  integrations,
  leadFollowups,
  leads,
  leadSources,
  leadStatuses,
  permissions,
  rolePermissions,
  roles,
  subscriptionPlans,
  systemSettings,
  teams,
  tenants,
  userRoles,
  users,
  webhookEvents,
} from './schema.ts';
import { ensurePaymentTables } from '../services/razorpayService.ts';

let defaultsPromise: Promise<void> | null = null;

export const SAAS_PLANS = [
  {
    slug: 'starter',
    name: 'Starter',
    tagline: 'For small businesses getting started.',
    monthlyPriceInr: 999,
    annualMonthlyPriceInr: 799,
    trialDays: 30,
    maxUsers: -1,
    maxLeadsPerMonth: -1,
    isPopular: false,
    sortOrder: 1,
    featuresJson: [
      'Unlimited users',
      'Lead management',
      'Sales pipeline',
      'Follow-up reminders',
      'Basic reports',
      'Excel/CSV import & export',
    ],
  },
  {
    slug: 'growth',
    name: 'Growth',
    tagline: 'For growing businesses and sales teams.',
    monthlyPriceInr: 1999,
    annualMonthlyPriceInr: 1599,
    trialDays: 30,
    maxUsers: -1,
    maxLeadsPerMonth: -1,
    isPopular: true,
    sortOrder: 2,
    featuresJson: [
      'Everything in Starter',
      'Unlimited users',
      'Omnichannel lead capture',
      'Automated lead distribution',
      'GST quotations and invoices',
      'Credit notes',
      'Advanced sales pipeline',
      'Performance analytics',
    ],
  },
  {
    slug: 'business',
    name: 'Business',
    tagline: 'For businesses managing multiple teams.',
    monthlyPriceInr: 3999,
    annualMonthlyPriceInr: 3199,
    trialDays: 30,
    maxUsers: -1,
    maxLeadsPerMonth: -1,
    isPopular: false,
    sortOrder: 3,
    featuresJson: [
      'Everything in Growth',
      'Advanced lead routing',
      'Multiple sales teams',
      'Advanced reports',
      'Custom pipeline stages',
      'Integration support',
      'Audit logs',
      'Priority support',
    ],
  },
  {
    slug: 'enterprise',
    name: 'Enterprise',
    tagline: 'For larger organizations.',
    monthlyPriceInr: 0,
    annualMonthlyPriceInr: 0,
    trialDays: 30,
    maxUsers: -1,
    maxLeadsPerMonth: -1,
    isPopular: false,
    sortOrder: 4,
    featuresJson: [
      'Everything in Business',
      'Custom workflows',
      'Dedicated onboarding',
      'Custom API integrations',
      'Advanced permissions',
      'Dedicated account support',
    ],
  },
];

export const SYSTEM_ROLES = [
  { name: 'Super Admin', slug: 'super_admin', description: 'Full unrestricted system control, integrations, security, and settings' },
  { name: 'Admin', slug: 'admin', description: 'Manage employees, departments, leads, distribution rules, and reports' },
  { name: 'Sales Manager', slug: 'sales_manager', description: 'Oversee sales teams, assign leads, track conversions, and escalations' },
  { name: 'Team Leader', slug: 'team_leader', description: 'Lead team executives, monitor team follow-ups, and reassign team leads' },
  { name: 'Sales Executive', slug: 'sales_executive', description: 'Manage assigned leads, follow-ups, call logs, and personal pipeline' },
  { name: 'Lead Generator', slug: 'lead_generator', description: 'Create, import, and qualify inbound leads' },
  { name: 'Marketing Manager', slug: 'marketing_manager', description: 'Manage ad campaigns, lead sources, integrations, and attribution analytics' },
  { name: 'Accounts / Management Viewer', slug: 'accounts_viewer', description: 'Read-only access to revenue, deals, and executive performance reports' },
];

export const SYSTEM_PERMISSIONS = [
  { code: 'dashboard:view', module: 'Dashboard', name: 'View Dashboard' },
  { code: 'leads:view_all', module: 'Leads', name: 'View All Leads' },
  { code: 'leads:view_team', module: 'Leads', name: 'View Team Leads' },
  { code: 'leads:view_own', module: 'Leads', name: 'View Assigned Leads' },
  { code: 'leads:create', module: 'Leads', name: 'Create Leads' },
  { code: 'leads:edit', module: 'Leads', name: 'Edit Leads' },
  { code: 'leads:delete', module: 'Leads', name: 'Delete Leads' },
  { code: 'leads:assign', module: 'Leads', name: 'Assign & Reassign Leads' },
  { code: 'leads:import', module: 'Leads', name: 'Import Leads' },
  { code: 'leads:export', module: 'Leads', name: 'Export Leads' },
  { code: 'followups:manage', module: 'Follow-ups', name: 'Manage Follow-ups' },
  { code: 'pipeline:view', module: 'Pipeline', name: 'View Sales Pipeline' },
  { code: 'pipeline:manage', module: 'Pipeline', name: 'Update Deals & Stages' },
  { code: 'billing:view', module: 'Billing', name: 'View Quotations & Tax Invoices' },
  { code: 'billing:manage', module: 'Billing', name: 'Create & Manage Quotations & Tax Invoices' },
  { code: 'integrations:view', module: 'Integrations', name: 'View Integrations' },
  { code: 'integrations:manage', module: 'Integrations', name: 'Configure Integrations & API Keys' },
  { code: 'reports:view', module: 'Reports', name: 'View Reports & Analytics' },
  { code: 'reports:export', module: 'Reports', name: 'Export Reports' },
  { code: 'ai:use', module: 'AI Assistant', name: 'Use Gemini AI Features' },
  { code: 'users:manage', module: 'Admin', name: 'Manage Employees & Roles' },
  { code: 'settings:manage', module: 'Admin', name: 'Manage System Settings & Audit Logs' },
];

const ROLE_PERMISSION_MAP: Record<string, string[]> = {
  super_admin: SYSTEM_PERMISSIONS.map((p) => p.code),
  admin: [
    'dashboard:view', 'leads:view_all', 'leads:create', 'leads:edit', 'leads:delete',
    'leads:assign', 'leads:import', 'leads:export', 'followups:manage',
    'pipeline:view', 'pipeline:manage', 'billing:view', 'billing:manage',
    'integrations:view', 'integrations:manage',
    'reports:view', 'reports:export', 'ai:use', 'users:manage', 'settings:manage',
  ],
  sales_manager: [
    'dashboard:view', 'leads:view_team', 'leads:create', 'leads:edit', 'leads:assign',
    'leads:import', 'leads:export', 'followups:manage', 'pipeline:view', 'pipeline:manage',
    'billing:view', 'billing:manage',
    'reports:view', 'reports:export', 'ai:use',
  ],
  team_leader: [
    'dashboard:view', 'leads:view_team', 'leads:create', 'leads:edit', 'leads:assign',
    'followups:manage', 'pipeline:view', 'pipeline:manage',
    'billing:view', 'billing:manage', 'reports:view', 'ai:use',
  ],
  sales_executive: [
    'dashboard:view', 'leads:view_own', 'leads:create', 'leads:edit',
    'followups:manage', 'pipeline:view', 'pipeline:manage',
    'billing:view', 'billing:manage', 'ai:use',
  ],
  lead_generator: [
    'dashboard:view', 'leads:view_own', 'leads:create', 'leads:edit',
    'leads:import', 'followups:manage', 'ai:use',
  ],
  marketing_manager: [
    'dashboard:view', 'leads:view_all', 'leads:export', 'integrations:view',
    'integrations:manage', 'reports:view', 'reports:export', 'ai:use',
  ],
  accounts_viewer: [
    'dashboard:view', 'leads:view_all', 'pipeline:view', 'billing:view', 'reports:view', 'reports:export',
  ],
};

export const DEFAULT_LEAD_STATUSES = [
  { name: 'New', slug: 'new', color: '#2563EB', sortOrder: 1, isTerminal: false, isWon: false, isLost: false },
  { name: 'Assigned', slug: 'assigned', color: '#4F46E5', sortOrder: 2, isTerminal: false, isWon: false, isLost: false },
  { name: 'Not Contacted', slug: 'not_contacted', color: '#64748B', sortOrder: 3, isTerminal: false, isWon: false, isLost: false },
  { name: 'Contacted', slug: 'contacted', color: '#0284C7', sortOrder: 4, isTerminal: false, isWon: false, isLost: false },
  { name: 'Interested', slug: 'interested', color: '#0D9488', sortOrder: 5, isTerminal: false, isWon: false, isLost: false },
  { name: 'Follow-up Required', slug: 'followup_required', color: '#D97706', sortOrder: 6, isTerminal: false, isWon: false, isLost: false },
  { name: 'Qualified', slug: 'qualified', color: '#059669', sortOrder: 7, isTerminal: false, isWon: false, isLost: false },
  { name: 'Meeting Scheduled', slug: 'meeting_scheduled', color: '#7C3AED', sortOrder: 8, isTerminal: false, isWon: false, isLost: false },
  { name: 'Proposal Sent', slug: 'proposal_sent', color: '#9333EA', sortOrder: 9, isTerminal: false, isWon: false, isLost: false },
  { name: 'Negotiation', slug: 'negotiation', color: '#EA580C', sortOrder: 10, isTerminal: false, isWon: false, isLost: false },
  { name: 'Converted / Won', slug: 'converted_won', color: '#16A34A', sortOrder: 11, isTerminal: true, isWon: true, isLost: false },
  { name: 'Lost', slug: 'lost', color: '#DC2626', sortOrder: 12, isTerminal: true, isWon: false, isLost: true },
  { name: 'Not Interested', slug: 'not_interested', color: '#991B1B', sortOrder: 13, isTerminal: true, isWon: false, isLost: true },
  { name: 'Invalid Lead', slug: 'invalid_lead', color: '#6B7280', sortOrder: 14, isTerminal: true, isWon: false, isLost: true },
  { name: 'Duplicate Lead', slug: 'duplicate_lead', color: '#9CA3AF', sortOrder: 15, isTerminal: true, isWon: false, isLost: false },
];

export const DEFAULT_LEAD_SOURCES = [
  { name: 'Website Contact Form', slug: 'website', category: 'inbound' },
  { name: 'Meta Ads (Facebook / Instagram)', slug: 'meta_ads', category: 'paid_ads' },
  { name: 'Google Ads', slug: 'google_ads', category: 'paid_ads' },
  { name: 'LinkedIn Ads', slug: 'linkedin_ads', category: 'paid_ads' },
  { name: 'Justdial', slug: 'justdial', category: 'marketplace' },
  { name: 'IndiaMART', slug: 'indiamart', category: 'marketplace' },
  { name: 'Referral', slug: 'referral', category: 'organic' },
  { name: 'Direct / Inbound Call', slug: 'direct_call', category: 'inbound' },
  { name: 'Manual Entry', slug: 'manual', category: 'manual' },
  { name: 'Excel / CSV Import', slug: 'import', category: 'import' },
];

export const DEFAULT_DEAL_STAGES = [
  { name: 'New', slug: 'new', sortOrder: 1, defaultProbability: 10, isWon: false, isLost: false },
  { name: 'Contacted', slug: 'contacted', sortOrder: 2, defaultProbability: 20, isWon: false, isLost: false },
  { name: 'Interested', slug: 'interested', sortOrder: 3, defaultProbability: 35, isWon: false, isLost: false },
  { name: 'Qualified', slug: 'qualified', sortOrder: 4, defaultProbability: 50, isWon: false, isLost: false },
  { name: 'Meeting', slug: 'meeting', sortOrder: 5, defaultProbability: 60, isWon: false, isLost: false },
  { name: 'Proposal', slug: 'proposal', sortOrder: 6, defaultProbability: 75, isWon: false, isLost: false },
  { name: 'Negotiation', slug: 'negotiation', sortOrder: 7, defaultProbability: 85, isWon: false, isLost: false },
  { name: 'Won', slug: 'won', sortOrder: 8, defaultProbability: 100, isWon: true, isLost: false },
  { name: 'Lost', slug: 'lost', sortOrder: 9, defaultProbability: 0, isWon: false, isLost: true },
];

export const DEFAULT_INTEGRATIONS = [
  { platform: 'meta_ads', displayName: 'Meta Ads (Facebook & Instagram Lead Ads)', authType: 'oauth2' },
  { platform: 'google_ads', displayName: 'Google Ads Lead Form Assets', authType: 'webhook' },
  { platform: 'linkedin_ads', displayName: 'LinkedIn Lead Gen Forms', authType: 'oauth2' },
  { platform: 'justdial', displayName: 'Justdial Lead Delivery', authType: 'api_key' },
  { platform: 'indiamart', displayName: 'IndiaMART CRM Pull API', authType: 'api_key' },
  { platform: 'website_api', displayName: 'Website Universal Capture API', authType: 'api_key' },
  { platform: 'whatsapp_cloud', displayName: 'WhatsApp Business Cloud API', authType: 'oauth2' },
  { platform: 'smtp_email', displayName: 'SMTP / Gmail Outbound Email', authType: 'smtp' },
  { platform: 'razorpay', displayName: 'Razorpay Online Payment Gateway', authType: 'api_key' },
];

export async function provisionTenantDefaults(params: {
  tenantId: number;
  companyName: string;
  email: string;
  phone?: string | null;
  website?: string | null;
  gstin?: string | null;
  isPrimaryOwnerTenant?: boolean;
}) {
  const { tenantId, companyName, email, phone, website, gstin, isPrimaryOwnerTenant } = params;

  // Integrations
  const existingIntegs = await db
    .select({ platform: integrations.platform })
    .from(integrations)
    .where(eq(integrations.tenantId, tenantId));
  const existingPlatforms = new Set(existingIntegs.map((i) => i.platform));

  for (const integ of DEFAULT_INTEGRATIONS) {
    if (!existingPlatforms.has(integ.platform)) {
      await db
        .insert(integrations)
        .values({
          tenantId,
          platform: integ.platform,
          displayName: integ.displayName,
          authType: integ.authType,
          isEnabled: false,
          status: 'not_configured',
          configJson: {},
        })
        .onConflictDoNothing();
    }
  }

  // Departments & Teams
  const existingDepts = await db.select().from(departments).where(eq(departments.tenantId, tenantId));
  if (existingDepts.length === 0) {
    const [salesDept] = await db
      .insert(departments)
      .values({
        tenantId,
        name: 'Enterprise Sales',
        code: 'SALES',
        description: 'Core B2B and Enterprise Sales Department',
      })
      .returning();
    await db
      .insert(departments)
      .values({
        tenantId,
        name: 'Digital Marketing',
        code: 'MKT',
        description: 'Performance Marketing & Lead Generation',
      })
      .onConflictDoNothing();
    if (salesDept) {
      await db.insert(teams).values({
        tenantId,
        name: 'Inbound Growth Team',
        departmentId: salesDept.id,
      });
    }
  }

  // Default Assignment Rule
  const existingRules = await db.select().from(assignmentRules).where(eq(assignmentRules.tenantId, tenantId));
  if (existingRules.length === 0) {
    await db.insert(assignmentRules).values({
      tenantId,
      name: 'Default Round Robin Distribution',
      method: 'round_robin',
      isActive: true,
      priority: 1,
      configJson: { respectDailyLimit: true, skipInactive: true },
    });
  }

  // Default System Settings
  const existingSettings = await db
    .select({ key: systemSettings.key })
    .from(systemSettings)
    .where(eq(systemSettings.tenantId, tenantId));
  const existingKeys = new Set(existingSettings.map((s) => s.key));

  const billingProfileValue = isPrimaryOwnerTenant
    ? {
        companyLegalName: 'DIGITACE TECH SOLUTIONS PRIVATE LIMITED',
        addressLine1: 'G 802, Amrapali Silicon City,',
        addressLine2: 'Sector 76, Noida',
        cityStatePin: 'Gautambuddha Nagar, UTTAR PRADESH, 201301',
        stateCode: '09-UTTAR PRADESH',
        gstin: '09AAHCD8006H1ZM',
        pan: 'AAHCD8006H',
        phones: '9205600434, 9205600437',
        email: 'vinit@digitacetechsolutions.com',
        website: 'www.digitacetechsolutions.com',
        bankName: 'Axis Bank',
        accountHolder: 'DIGITACE TECH SOLUTIONS PRIVATE LIMITED',
        accountNumber: '925020004318268',
        ifscCode: 'UTIB0003431',
        branch: 'Sector 78, Noida',
        upiId: 'digitacetech@axisbank',
        defaultPaymentTerms: '100% advance payment is required to initiate the project.',
        defaultQuoteTerms: 'Quotation valid for 15 days. 100% advance payment is required to initiate the project.',
        invoicePrefix: 'INV{YYYY}-',
        invoiceNextNumber: 2720,
        invoiceNumberDigits: 4,
        quotePrefix: 'QT{YYYY}-',
        quoteNextNumber: 1001,
        quoteNumberDigits: 4,
        proformaPrefix: 'PI{YYYY}-',
        proformaNextNumber: 1001,
        proformaNumberDigits: 4,
        creditNotePrefix: 'CN{YYYY}-',
        creditNoteNextNumber: 1001,
        creditNoteNumberDigits: 4,
        signatureImageUrl: '',
        stampImageUrl: '',
        signatoryName: '',
        signatoryDesignation: 'Authorized Signatory',
      }
    : {
        companyLegalName: companyName.toUpperCase(),
        addressLine1: 'Corporate Office',
        addressLine2: '',
        cityStatePin: 'UTTAR PRADESH, 201301',
        stateCode: '09-UTTAR PRADESH',
        gstin: gstin || '',
        pan: '',
        phones: phone || '',
        email,
        website: website || '',
        bankName: '',
        accountHolder: companyName.toUpperCase(),
        accountNumber: '',
        ifscCode: '',
        branch: '',
        upiId: '',
        defaultPaymentTerms: '100% advance payment is required to initiate the project.',
        defaultQuoteTerms: 'Quotation valid for 15 days. 100% advance payment is required to initiate the project.',
        invoicePrefix: 'INV{YYYY}-',
        invoiceNextNumber: 1001,
        invoiceNumberDigits: 4,
        quotePrefix: 'QT{YYYY}-',
        quoteNextNumber: 1001,
        quoteNumberDigits: 4,
        proformaPrefix: 'PI{YYYY}-',
        proformaNextNumber: 1001,
        proformaNumberDigits: 4,
        creditNotePrefix: 'CN{YYYY}-',
        creditNoteNextNumber: 1001,
        creditNoteNumberDigits: 4,
        signatureImageUrl: '',
        stampImageUrl: '',
        signatoryName: '',
        signatoryDesignation: 'Authorized Signatory',
      };

  const defaultSettings = [
    {
      key: 'company_profile',
      category: 'general',
      valueJson: {
        companyName,
        productName: 'Digitace CRM',
        website: website || 'https://www.digitacetechsolutions.com',
        currency: 'INR',
        currencySymbol: '₹',
        timezone: 'Asia/Kolkata',
      },
      description: 'Organization branding and regional configuration',
    },
    {
      key: 'round_robin_cursor',
      category: 'assignment',
      valueJson: { lastUserId: 0 },
      description: 'Transactional cursor for fair Round Robin lead assignment',
    },
    {
      key: 'followup_rules',
      category: 'followups',
      valueJson: {
        reminderMinutesBefore: 30,
        escalateAfterHoursOverdue: 4,
        requireOutcomeToComplete: true,
      },
      description: 'Automated follow-up reminder and manager escalation thresholds',
    },
    {
      key: 'services_catalog',
      category: 'catalog',
      valueJson: [
        'Custom Web Application Development',
        'Enterprise CRM / ERP Implementation',
        'Mobile App Development (iOS & Android)',
        'Digital Marketing & Performance Ads',
        'Cloud Migration & DevOps',
        'AI Automation & Chatbot Solutions',
        'UI/UX Product Design',
      ],
      description: 'Service catalog for lead classification',
    },
    {
      key: 'billing_profile',
      category: 'billing',
      valueJson: billingProfileValue,
      description: 'Seller tax, GSTIN, bank & UPI details printed on Billing documents',
    },
  ];

  for (const s of defaultSettings) {
    if (!existingKeys.has(s.key)) {
      await db
        .insert(systemSettings)
        .values({ ...s, tenantId })
        .onConflictDoNothing();
    }
  }
}

async function runSeedDefaults() {
  await ensurePaymentTables();
  // 0. Ensure SaaS Subscription Plans
  for (const plan of SAAS_PLANS) {
    await db
      .insert(subscriptionPlans)
      .values(plan)
      .onConflictDoUpdate({
        target: subscriptionPlans.slug,
        set: {
          name: plan.name,
          tagline: plan.tagline,
          monthlyPriceInr: plan.monthlyPriceInr,
          annualMonthlyPriceInr: plan.annualMonthlyPriceInr,
          trialDays: plan.trialDays,
          maxUsers: plan.maxUsers,
          maxLeadsPerMonth: plan.maxLeadsPerMonth,
          featuresJson: plan.featuresJson,
          isPopular: plan.isPopular,
          sortOrder: plan.sortOrder,
        },
      });
  }

  // 1. Ensure Roles
  for (const r of SYSTEM_ROLES) {
    await db.insert(roles).values(r).onConflictDoNothing({ target: roles.slug });
  }

  // 2. Ensure Permissions
  for (const p of SYSTEM_PERMISSIONS) {
    await db.insert(permissions).values(p).onConflictDoNothing({ target: permissions.code });
  }

  // 3. Map Role Permissions
  const allRoles = await db.select().from(roles);
  const allPerms = await db.select().from(permissions);
  const permByCode = new Map(allPerms.map((p) => [p.code, p.id]));

  for (const role of allRoles) {
    const codes = ROLE_PERMISSION_MAP[role.slug] || [];
    for (const code of codes) {
      const permId = permByCode.get(code);
      if (permId) {
        await db.insert(rolePermissions).values({ roleId: role.id, permissionId: permId }).onConflictDoNothing();
      }
    }
  }

  // 4. Lead Statuses
  for (const st of DEFAULT_LEAD_STATUSES) {
    await db.insert(leadStatuses).values(st).onConflictDoNothing({ target: leadStatuses.slug });
  }

  // 5. Lead Sources
  for (const src of DEFAULT_LEAD_SOURCES) {
    await db.insert(leadSources).values(src).onConflictDoNothing({ target: leadSources.slug });
  }

  // 6. Deal Stages
  for (const ds of DEFAULT_DEAL_STAGES) {
    await db.insert(dealStages).values(ds).onConflictDoNothing({ target: dealStages.slug });
  }

  // 7. Ensure Primary Platform Owner Tenant (#1: Digitace Tech Solutions Pvt. Ltd.)
  let [primaryTenant] = await db
    .select()
    .from(tenants)
    .where(eq(tenants.slug, 'digitace-tech-solutions'))
    .limit(1);

  if (!primaryTenant) {
    const now = new Date();
    const nextYear = new Date(now.getTime() + 365 * 24 * 60 * 60 * 1000);
    [primaryTenant] = await db
      .insert(tenants)
      .values({
        tenantCode: 'DT-ORG-001',
        companyName: 'Digitace Tech Solutions Pvt. Ltd.',
        slug: 'digitace-tech-solutions',
        industry: 'Enterprise Software & Technology',
        companySize: '50-200',
        website: 'https://www.digitacetechsolutions.com',
        gstin: '09AAHCD8006H1ZM',
        billingEmail: 'admin@digitacetechsolutions.com',
        phone: '9205600434',
        planSlug: 'enterprise',
        billingCycle: 'annual',
        subscriptionStatus: 'active',
        trialStartsAt: now,
        trialEndsAt: nextYear,
        currentPeriodStart: now,
        currentPeriodEnd: nextYear,
        maxUsers: -1,
        maxLeadsPerMonth: -1,
        isPlatformOwner: true,
      })
      .returning();
  }

  // 8. Backfill existing legacy rows without tenantId to Primary Tenant
  const tid = primaryTenant.id;
  await Promise.all([
    db.update(users).set({ tenantId: tid }).where(isNull(users.tenantId)),
    db.update(departments).set({ tenantId: tid }).where(isNull(departments.tenantId)),
    db.update(teams).set({ tenantId: tid }).where(isNull(teams.tenantId)),
    db.update(leads).set({ tenantId: tid }).where(isNull(leads.tenantId)),
    db.update(deals).set({ tenantId: tid }).where(isNull(deals.tenantId)),
    db.update(leadFollowups).set({ tenantId: tid }).where(isNull(leadFollowups.tenantId)),
    db.update(billingDocuments).set({ tenantId: tid }).where(isNull(billingDocuments.tenantId)),
    db.update(campaigns).set({ tenantId: tid }).where(isNull(campaigns.tenantId)),
    db.update(apiKeys).set({ tenantId: tid }).where(isNull(apiKeys.tenantId)),
    db.update(customFields).set({ tenantId: tid }).where(isNull(customFields.tenantId)),
    db.update(assignmentRules).set({ tenantId: tid }).where(isNull(assignmentRules.tenantId)),
    db.update(systemSettings).set({ tenantId: tid }).where(isNull(systemSettings.tenantId)),
    db.update(integrations).set({ tenantId: tid }).where(isNull(integrations.tenantId)),
    db.update(integrationLogs).set({ tenantId: tid }).where(isNull(integrationLogs.tenantId)),
    db.update(webhookEvents).set({ tenantId: tid }).where(isNull(webhookEvents.tenantId)),
    db.update(importJobs).set({ tenantId: tid }).where(isNull(importJobs.tenantId)),
    db.update(exportJobs).set({ tenantId: tid }).where(isNull(exportJobs.tenantId)),
    db.update(auditLogs).set({ tenantId: tid }).where(isNull(auditLogs.tenantId)),
  ]);

  // 9. Provision any missing defaults on primary tenant
  await provisionTenantDefaults({
    tenantId: tid,
    companyName: primaryTenant.companyName,
    email: primaryTenant.billingEmail,
    phone: primaryTenant.phone,
    website: primaryTenant.website,
    gstin: primaryTenant.gstin,
    isPrimaryOwnerTenant: true,
  });

  // 10. Bootstrap initial Super Admin account if users table is empty
  const [{ value: userCount }] = await db.select({ value: count() }).from(users);
  if (Number(userCount) === 0) {
    const [superAdminRole] = await db.select().from(roles).where(eq(roles.slug, 'super_admin')).limit(1);
    if (superAdminRole) {
      const passwordHash = await bcrypt.hash('Digitace@2026', 10);
      const [created] = await db
        .insert(users)
        .values({
          tenantId: tid,
          employeeCode: 'DT-EMP-001',
          fullName: 'Digitace Super Admin',
          email: 'admin@digitacetechsolutions.com',
          passwordHash,
          roleId: superAdminRole.id,
          isActive: true,
          dailyLeadLimit: 100,
          weightage: 10,
          monthlyTarget: '500000',
        })
        .onConflictDoNothing({ target: users.email })
        .returning();

      if (created) {
        await db.insert(userRoles).values({ userId: created.id, roleId: superAdminRole.id }).onConflictDoNothing();
        await db.update(tenants).set({ ownerUserId: created.id }).where(eq(tenants.id, tid));
      }
    }
  } else if (!primaryTenant.ownerUserId) {
    const [firstUser] = await db
      .select({ id: users.id })
      .from(users)
      .where(eq(users.tenantId, tid))
      .limit(1);
    if (firstUser) {
      await db.update(tenants).set({ ownerUserId: firstUser.id }).where(eq(tenants.id, tid));
    }
  }
}

export async function ensureSystemDefaults(): Promise<void> {
  if (!defaultsPromise) {
    defaultsPromise = runSeedDefaults().catch((err) => {
      defaultsPromise = null;
      throw err;
    });
  }
  return defaultsPromise;
}
