import { relations } from 'drizzle-orm';
import {
  boolean,
  index,
  integer,
  jsonb,
  numeric,
  pgTable,
  serial,
  text,
  timestamp,
  uniqueIndex,
} from 'drizzle-orm/pg-core';

// 0. SaaS Multi-Tenancy & Subscriptions
export const subscriptionPlans = pgTable('subscription_plans', {
  id: serial('id').primaryKey(),
  slug: text('slug').notNull().unique(), // starter, growth, enterprise
  name: text('name').notNull(),
  tagline: text('tagline').notNull(),
  monthlyPriceInr: integer('monthly_price_inr').notNull(),
  annualMonthlyPriceInr: integer('annual_monthly_price_inr').notNull(),
  trialDays: integer('trial_days').default(30).notNull(),
  maxUsers: integer('max_users').default(5).notNull(), // -1 = unlimited
  maxLeadsPerMonth: integer('max_leads_per_month').default(2500).notNull(), // -1 = unlimited
  featuresJson: jsonb('features_json').$type<string[]>().default([]).notNull(),
  isPopular: boolean('is_popular').default(false).notNull(),
  sortOrder: integer('sort_order').default(1).notNull(),
  isActive: boolean('is_active').default(true).notNull(),
  createdAt: timestamp('created_at').defaultNow().notNull(),
});

export const tenants = pgTable(
  'tenants',
  {
    id: serial('id').primaryKey(),
    tenantCode: text('tenant_code').notNull().unique(), // DT-ORG-001
    companyName: text('company_name').notNull(),
    slug: text('slug').notNull().unique(),
    industry: text('industry'),
    companySize: text('company_size'),
    website: text('website'),
    gstin: text('gstin'),
    billingEmail: text('billing_email').notNull(),
    phone: text('phone'),
    planSlug: text('plan_slug').default('growth').notNull(),
    billingCycle: text('billing_cycle').default('monthly').notNull(), // monthly | annual
    subscriptionStatus: text('subscription_status').default('trialing').notNull(), // trialing | active | expired | suspended
    trialStartsAt: timestamp('trial_starts_at').defaultNow().notNull(),
    trialEndsAt: timestamp('trial_ends_at').notNull(),
    currentPeriodStart: timestamp('current_period_start'),
    currentPeriodEnd: timestamp('current_period_end'),
    maxUsers: integer('max_users').default(25).notNull(),
    maxLeadsPerMonth: integer('max_leads_per_month').default(25000).notNull(),
    isPlatformOwner: boolean('is_platform_owner').default(false).notNull(),
    ownerUserId: integer('owner_user_id'),
    createdAt: timestamp('created_at').defaultNow().notNull(),
    updatedAt: timestamp('updated_at').defaultNow().notNull(),
  },
  (table) => [
    index('tenants_status_idx').on(table.subscriptionStatus),
    index('tenants_plan_idx').on(table.planSlug),
  ]
);

export const saasInvoices = pgTable(
  'saas_invoices',
  {
    id: serial('id').primaryKey(),
    invoiceNumber: text('invoice_number').notNull().unique(),
    tenantId: integer('tenant_id')
      .references(() => tenants.id, { onDelete: 'cascade' })
      .notNull(),
    planSlug: text('plan_slug').notNull(),
    billingCycle: text('billing_cycle').notNull(),
    amountInr: numeric('amount_inr', { precision: 12, scale: 2 }).default('0').notNull(),
    gstAmountInr: numeric('gst_amount_inr', { precision: 12, scale: 2 }).default('0').notNull(),
    totalAmountInr: numeric('total_amount_inr', { precision: 12, scale: 2 }).default('0').notNull(),
    status: text('status').default('trial').notNull(), // trial | paid | pending
    periodStart: timestamp('period_start').notNull(),
    periodEnd: timestamp('period_end').notNull(),
    paymentMethod: text('payment_method').default('trial_activation').notNull(),
    paymentReference: text('payment_reference'),
    notes: text('notes'),
    createdAt: timestamp('created_at').defaultNow().notNull(),
  },
  (table) => [index('saas_invoices_tenant_idx').on(table.tenantId)]
);

// 1. Roles & Permissions
export const roles = pgTable('roles', {
  id: serial('id').primaryKey(),
  name: text('name').notNull(),
  slug: text('slug').notNull().unique(),
  description: text('description'),
  isSystem: boolean('is_system').default(true).notNull(),
  createdAt: timestamp('created_at').defaultNow().notNull(),
});

export const permissions = pgTable('permissions', {
  id: serial('id').primaryKey(),
  code: text('code').notNull().unique(),
  module: text('module').notNull(),
  name: text('name').notNull(),
  description: text('description'),
});

export const rolePermissions = pgTable(
  'role_permissions',
  {
    id: serial('id').primaryKey(),
    roleId: integer('role_id')
      .references(() => roles.id, { onDelete: 'cascade' })
      .notNull(),
    permissionId: integer('permission_id')
      .references(() => permissions.id, { onDelete: 'cascade' })
      .notNull(),
  },
  (table) => [uniqueIndex('role_perm_unique_idx').on(table.roleId, table.permissionId)]
);

// 2. Organization Structure: Departments & Teams
export const departments = pgTable(
  'departments',
  {
    id: serial('id').primaryKey(),
    tenantId: integer('tenant_id').references(() => tenants.id, { onDelete: 'cascade' }),
    name: text('name').notNull(),
    code: text('code').notNull(),
    description: text('description'),
    headUserId: integer('head_user_id'),
    isActive: boolean('is_active').default(true).notNull(),
    createdAt: timestamp('created_at').defaultNow().notNull(),
  },
  (table) => [
    uniqueIndex('departments_tenant_name_idx').on(table.tenantId, table.name),
    uniqueIndex('departments_tenant_code_idx').on(table.tenantId, table.code),
  ]
);

export const teams = pgTable(
  'teams',
  {
    id: serial('id').primaryKey(),
    tenantId: integer('tenant_id').references(() => tenants.id, { onDelete: 'cascade' }),
    name: text('name').notNull(),
    departmentId: integer('department_id').references(() => departments.id, { onDelete: 'set null' }),
    leaderId: integer('leader_id'),
    isActive: boolean('is_active').default(true).notNull(),
    createdAt: timestamp('created_at').defaultNow().notNull(),
  },
  (table) => [index('teams_tenant_idx').on(table.tenantId)]
);

// 3. Users & Sessions
export const users = pgTable(
  'users',
  {
    id: serial('id').primaryKey(),
    tenantId: integer('tenant_id').references(() => tenants.id, { onDelete: 'cascade' }),
    uid: text('uid').unique(), // Firebase Auth UID (null for credential-only employees until linked)
    employeeCode: text('employee_code').unique(),
    fullName: text('full_name').notNull(),
    email: text('email').notNull().unique(),
    phone: text('phone'),
    passwordHash: text('password_hash'),
    roleId: integer('role_id').references(() => roles.id),
    departmentId: integer('department_id').references(() => departments.id, { onDelete: 'set null' }),
    teamId: integer('team_id').references(() => teams.id, { onDelete: 'set null' }),
    managerId: integer('manager_id'),
    createdById: integer('created_by_id'),
    isActive: boolean('is_active').default(true).notNull(),
    dailyLeadLimit: integer('daily_lead_limit').default(50).notNull(),
    weightage: integer('weightage').default(10).notNull(),
    assignedServices: jsonb('assigned_services').$type<string[]>().default([]).notNull(),
    assignedLocations: jsonb('assigned_locations').$type<string[]>().default([]).notNull(),
    monthlyTarget: numeric('monthly_target', { precision: 14, scale: 2 }).default('0').notNull(),
    failedLoginAttempts: integer('failed_login_attempts').default(0).notNull(),
    lockedUntil: timestamp('locked_until'),
    lastLoginAt: timestamp('last_login_at'),
    createdAt: timestamp('created_at').defaultNow().notNull(),
    updatedAt: timestamp('updated_at').defaultNow().notNull(),
  },
  (table) => [
    index('users_tenant_idx').on(table.tenantId),
    index('users_role_idx').on(table.roleId),
    index('users_team_idx').on(table.teamId),
    index('users_active_idx').on(table.isActive),
  ]
);

export const userRoles = pgTable(
  'user_roles',
  {
    id: serial('id').primaryKey(),
    userId: integer('user_id')
      .references(() => users.id, { onDelete: 'cascade' })
      .notNull(),
    roleId: integer('role_id')
      .references(() => roles.id, { onDelete: 'cascade' })
      .notNull(),
    assignedAt: timestamp('assigned_at').defaultNow().notNull(),
  },
  (table) => [uniqueIndex('user_role_unique_idx').on(table.userId, table.roleId)]
);

export const userSessions = pgTable(
  'user_sessions',
  {
    id: serial('id').primaryKey(),
    userId: integer('user_id')
      .references(() => users.id, { onDelete: 'cascade' })
      .notNull(),
    refreshTokenHash: text('refresh_token_hash').notNull(),
    userAgent: text('user_agent'),
    ipAddress: text('ip_address'),
    expiresAt: timestamp('expires_at').notNull(),
    revokedAt: timestamp('revoked_at'),
    createdAt: timestamp('created_at').defaultNow().notNull(),
  },
  (table) => [index('sessions_user_idx').on(table.userId)]
);

// 4. Lead Metadata: Sources, Statuses, Campaigns, Tags
export const leadSources = pgTable('lead_sources', {
  id: serial('id').primaryKey(),
  name: text('name').notNull().unique(),
  slug: text('slug').notNull().unique(),
  category: text('category').default('digital').notNull(),
  isActive: boolean('is_active').default(true).notNull(),
  createdAt: timestamp('created_at').defaultNow().notNull(),
});

export const leadStatuses = pgTable('lead_statuses', {
  id: serial('id').primaryKey(),
  name: text('name').notNull().unique(),
  slug: text('slug').notNull().unique(),
  color: text('color').default('#475569').notNull(),
  sortOrder: integer('sort_order').default(0).notNull(),
  isTerminal: boolean('is_terminal').default(false).notNull(),
  isWon: boolean('is_won').default(false).notNull(),
  isLost: boolean('is_lost').default(false).notNull(),
  isActive: boolean('is_active').default(true).notNull(),
  createdAt: timestamp('created_at').defaultNow().notNull(),
});

export const campaigns = pgTable('campaigns', {
  id: serial('id').primaryKey(),
  tenantId: integer('tenant_id').references(() => tenants.id, { onDelete: 'cascade' }),
  name: text('name').notNull(),
  platform: text('platform').notNull(),
  externalCampaignId: text('external_campaign_id'),
  budget: numeric('budget', { precision: 14, scale: 2 }).default('0'),
  startDate: timestamp('start_date'),
  endDate: timestamp('end_date'),
  isActive: boolean('is_active').default(true).notNull(),
  createdAt: timestamp('created_at').defaultNow().notNull(),
});

export const leadTags = pgTable('lead_tags', {
  id: serial('id').primaryKey(),
  name: text('name').notNull().unique(),
  color: text('color').default('#334155').notNull(),
  createdAt: timestamp('created_at').defaultNow().notNull(),
});

// 5. Core Leads Table
export const leads = pgTable(
  'leads',
  {
    id: serial('id').primaryKey(),
    tenantId: integer('tenant_id').references(() => tenants.id, { onDelete: 'cascade' }),
    leadCode: text('lead_code').notNull().unique(),
    customerName: text('customer_name').notNull(),
    companyName: text('company_name'),
    email: text('email'),
    normalizedEmail: text('normalized_email'),
    primaryPhone: text('primary_phone').notNull(),
    normalizedPhone: text('normalized_phone').notNull(),
    alternatePhone: text('alternate_phone'),
    whatsappNumber: text('whatsapp_number'),
    website: text('website'),
    city: text('city'),
    state: text('state'),
    country: text('country').default('India'),
    industry: text('industry'),
    serviceInterestedIn: text('service_interested_in'),
    leadSourceId: integer('lead_source_id').references(() => leadSources.id, { onDelete: 'set null' }),
    sourceName: text('source_name').default('Manual Entry').notNull(),
    campaignId: integer('campaign_id').references(() => campaigns.id, { onDelete: 'set null' }),
    campaignName: text('campaign_name'),
    adSetName: text('ad_set_name'),
    advertisementName: text('advertisement_name'),
    landingPageUrl: text('landing_page_url'),
    utmSource: text('utm_source'),
    utmMedium: text('utm_medium'),
    utmCampaign: text('utm_campaign'),
    utmContent: text('utm_content'),
    utmTerm: text('utm_term'),
    leadBudget: numeric('lead_budget', { precision: 14, scale: 2 }),
    estimatedDealValue: numeric('estimated_deal_value', { precision: 14, scale: 2 }).default('0').notNull(),
    priority: text('priority').default('Medium').notNull(), // Low, Medium, High, Urgent
    statusId: integer('status_id').references(() => leadStatuses.id, { onDelete: 'set null' }),
    statusName: text('status_name').default('New').notNull(),
    assignedToId: integer('assigned_to_id').references(() => users.id, { onDelete: 'set null' }),
    salesManagerId: integer('sales_manager_id').references(() => users.id, { onDelete: 'set null' }),
    teamId: integer('team_id').references(() => teams.id, { onDelete: 'set null' }),
    createdById: integer('created_by_id').references(() => users.id, { onDelete: 'set null' }),
    lastContactDate: timestamp('last_contact_date'),
    nextFollowupDate: timestamp('next_followup_date'),
    notes: text('notes'),
    aiScore: integer('ai_score'),
    aiClassification: text('ai_classification'), // Hot, Warm, Cold
    aiSummary: text('ai_summary'),
    aiNextAction: text('ai_next_action'),
    aiAnalyzedAt: timestamp('ai_analyzed_at'),
    isDuplicate: boolean('is_duplicate').default(false).notNull(),
    duplicateOfLeadId: integer('duplicate_of_lead_id'),
    createdAt: timestamp('created_at').defaultNow().notNull(),
    updatedAt: timestamp('updated_at').defaultNow().notNull(),
  },
  (table) => [
    index('leads_tenant_idx').on(table.tenantId),
    index('leads_norm_phone_idx').on(table.normalizedPhone),
    index('leads_norm_email_idx').on(table.normalizedEmail),
    index('leads_assigned_idx').on(table.assignedToId),
    index('leads_status_idx').on(table.statusName),
    index('leads_source_idx').on(table.sourceName),
    index('leads_created_idx').on(table.createdAt),
  ]
);

export const leadTagRelations = pgTable(
  'lead_tag_relations',
  {
    id: serial('id').primaryKey(),
    leadId: integer('lead_id')
      .references(() => leads.id, { onDelete: 'cascade' })
      .notNull(),
    tagId: integer('tag_id')
      .references(() => leadTags.id, { onDelete: 'cascade' })
      .notNull(),
  },
  (table) => [uniqueIndex('lead_tag_unique_idx').on(table.leadId, table.tagId)]
);

export const leadAssignments = pgTable(
  'lead_assignments',
  {
    id: serial('id').primaryKey(),
    leadId: integer('lead_id')
      .references(() => leads.id, { onDelete: 'cascade' })
      .notNull(),
    fromUserId: integer('from_user_id').references(() => users.id, { onDelete: 'set null' }),
    toUserId: integer('to_user_id')
      .references(() => users.id, { onDelete: 'set null' })
      .notNull(),
    assignedById: integer('assigned_by_id').references(() => users.id, { onDelete: 'set null' }),
    method: text('method').default('manual').notNull(), // round_robin, weighted, service, location, team, manual
    reason: text('reason'),
    createdAt: timestamp('created_at').defaultNow().notNull(),
  },
  (table) => [index('lead_assign_lead_idx').on(table.leadId)]
);

export const leadActivities = pgTable(
  'lead_activities',
  {
    id: serial('id').primaryKey(),
    leadId: integer('lead_id')
      .references(() => leads.id, { onDelete: 'cascade' })
      .notNull(),
    userId: integer('user_id').references(() => users.id, { onDelete: 'set null' }),
    activityType: text('activity_type').notNull(), // created, status_change, assigned, note, followup, call, email, whatsapp, deal_update, ai_insight
    title: text('title').notNull(),
    description: text('description'),
    metadata: jsonb('metadata').$type<Record<string, unknown>>(),
    createdAt: timestamp('created_at').defaultNow().notNull(),
  },
  (table) => [index('lead_activity_lead_idx').on(table.leadId)]
);

export const leadNotes = pgTable(
  'lead_notes',
  {
    id: serial('id').primaryKey(),
    leadId: integer('lead_id')
      .references(() => leads.id, { onDelete: 'cascade' })
      .notNull(),
    userId: integer('user_id').references(() => users.id, { onDelete: 'set null' }),
    content: text('content').notNull(),
    isInternal: boolean('is_internal').default(true).notNull(),
    createdAt: timestamp('created_at').defaultNow().notNull(),
  },
  (table) => [index('lead_notes_lead_idx').on(table.leadId)]
);

export const leadFollowups = pgTable(
  'lead_followups',
  {
    id: serial('id').primaryKey(),
    tenantId: integer('tenant_id').references(() => tenants.id, { onDelete: 'cascade' }),
    leadId: integer('lead_id')
      .references(() => leads.id, { onDelete: 'cascade' })
      .notNull(),
    assignedToId: integer('assigned_to_id')
      .references(() => users.id, { onDelete: 'cascade' })
      .notNull(),
    createdById: integer('created_by_id').references(() => users.id, { onDelete: 'set null' }),
    followupType: text('followup_type').notNull(), // Phone Call, WhatsApp, Email, Video Meeting, Physical Meeting, Other
    scheduledAt: timestamp('scheduled_at').notNull(),
    reminderAt: timestamp('reminder_at'),
    status: text('status').default('Pending').notNull(), // Pending, Completed, Overdue, Cancelled
    outcome: text('outcome'),
    outcomeNotes: text('outcome_notes'),
    completedAt: timestamp('completed_at'),
    escalatedToManager: boolean('escalated_to_manager').default(false).notNull(),
    escalatedAt: timestamp('escalated_at'),
    createdAt: timestamp('created_at').defaultNow().notNull(),
    updatedAt: timestamp('updated_at').defaultNow().notNull(),
  },
  (table) => [
    index('followups_tenant_idx').on(table.tenantId),
    index('followups_lead_idx').on(table.leadId),
    index('followups_user_status_idx').on(table.assignedToId, table.status),
    index('followups_scheduled_idx').on(table.scheduledAt),
  ]
);

export const leadAttachments = pgTable(
  'lead_attachments',
  {
    id: serial('id').primaryKey(),
    leadId: integer('lead_id')
      .references(() => leads.id, { onDelete: 'cascade' })
      .notNull(),
    uploadedById: integer('uploaded_by_id').references(() => users.id, { onDelete: 'set null' }),
    fileName: text('file_name').notNull(),
    mimeType: text('mime_type').notNull(),
    fileSize: integer('file_size').notNull(),
    storagePath: text('storage_path').notNull(),
    createdAt: timestamp('created_at').defaultNow().notNull(),
  },
  (table) => [index('lead_attach_lead_idx').on(table.leadId)]
);

// 6. Sales Pipeline & Deals
export const dealStages = pgTable('deal_stages', {
  id: serial('id').primaryKey(),
  name: text('name').notNull().unique(),
  slug: text('slug').notNull().unique(),
  sortOrder: integer('sort_order').default(0).notNull(),
  defaultProbability: integer('default_probability').default(10).notNull(),
  isWon: boolean('is_won').default(false).notNull(),
  isLost: boolean('is_lost').default(false).notNull(),
});

export const deals = pgTable(
  'deals',
  {
    id: serial('id').primaryKey(),
    tenantId: integer('tenant_id').references(() => tenants.id, { onDelete: 'cascade' }),
    dealCode: text('deal_code').notNull().unique(),
    leadId: integer('lead_id')
      .references(() => leads.id, { onDelete: 'cascade' })
      .notNull(),
    title: text('title').notNull(),
    amount: numeric('amount', { precision: 14, scale: 2 }).default('0').notNull(),
    stageId: integer('stage_id').references(() => dealStages.id, { onDelete: 'set null' }),
    stageName: text('stage_name').default('New').notNull(),
    probability: integer('probability').default(10).notNull(),
    expectedCloseDate: timestamp('expected_close_date'),
    ownerId: integer('owner_id').references(() => users.id, { onDelete: 'set null' }),
    notes: text('notes'),
    lostReason: text('lost_reason'),
    wonAt: timestamp('won_at'),
    lostAt: timestamp('lost_at'),
    createdAt: timestamp('created_at').defaultNow().notNull(),
    updatedAt: timestamp('updated_at').defaultNow().notNull(),
  },
  (table) => [
    index('deals_tenant_idx').on(table.tenantId),
    index('deals_lead_idx').on(table.leadId),
    index('deals_stage_idx').on(table.stageName),
    index('deals_owner_idx').on(table.ownerId),
  ]
);

// 7. Integrations & Webhooks
export const integrations = pgTable(
  'integrations',
  {
    id: serial('id').primaryKey(),
    tenantId: integer('tenant_id').references(() => tenants.id, { onDelete: 'cascade' }),
    platform: text('platform').notNull(), // meta_ads, google_ads, linkedin_ads, justdial, indiamart, whatsapp_cloud, smtp_email, website_api
    displayName: text('display_name').notNull(),
    authType: text('auth_type').notNull(), // oauth2, api_key, webhook, smtp
    isEnabled: boolean('is_enabled').default(false).notNull(),
    status: text('status').default('not_configured').notNull(), // not_configured, verified, error, disconnected
    lastSyncAt: timestamp('last_sync_at'),
    lastError: text('last_error'),
    configJson: jsonb('config_json').$type<Record<string, unknown>>().default({}).notNull(),
    createdAt: timestamp('created_at').defaultNow().notNull(),
    updatedAt: timestamp('updated_at').defaultNow().notNull(),
  },
  (table) => [uniqueIndex('integrations_tenant_platform_idx').on(table.tenantId, table.platform)]
);

export const integrationAccounts = pgTable('integration_accounts', {
  id: serial('id').primaryKey(),
  integrationId: integer('integration_id')
    .references(() => integrations.id, { onDelete: 'cascade' })
    .notNull(),
  accountName: text('account_name').notNull(),
  externalAccountId: text('external_account_id'),
  pageId: text('page_id'),
  accessTokenEncrypted: text('access_token_encrypted'),
  refreshTokenEncrypted: text('refresh_token_encrypted'),
  tokenExpiresAt: timestamp('token_expires_at'),
  fieldMappingJson: jsonb('field_mapping_json').$type<Record<string, string>>().default({}).notNull(),
  isActive: boolean('is_active').default(true).notNull(),
  createdAt: timestamp('created_at').defaultNow().notNull(),
  updatedAt: timestamp('updated_at').defaultNow().notNull(),
});

export const integrationLogs = pgTable(
  'integration_logs',
  {
    id: serial('id').primaryKey(),
    tenantId: integer('tenant_id').references(() => tenants.id, { onDelete: 'cascade' }),
    integrationId: integer('integration_id').references(() => integrations.id, { onDelete: 'set null' }),
    accountId: integer('account_id').references(() => integrationAccounts.id, { onDelete: 'set null' }),
    platform: text('platform').notNull(),
    direction: text('direction').default('inbound').notNull(), // inbound, outbound, sync
    status: text('status').notNull(), // success, partial, failed
    recordsProcessed: integer('records_processed').default(0).notNull(),
    recordsCreated: integer('records_created').default(0).notNull(),
    recordsDuplicate: integer('records_duplicate').default(0).notNull(),
    errorMessage: text('error_message'),
    payloadSample: jsonb('payload_sample').$type<Record<string, unknown>>(),
    createdAt: timestamp('created_at').defaultNow().notNull(),
  },
  (table) => [index('int_logs_platform_idx').on(table.platform), index('int_logs_tenant_idx').on(table.tenantId)]
);

export const webhookEvents = pgTable(
  'webhook_events',
  {
    id: serial('id').primaryKey(),
    tenantId: integer('tenant_id').references(() => tenants.id, { onDelete: 'cascade' }),
    platform: text('platform').notNull(),
    eventId: text('event_id').notNull(),
    eventType: text('event_type').notNull(),
    signatureValid: boolean('signature_valid').default(false).notNull(),
    payloadJson: jsonb('payload_json').$type<Record<string, unknown>>().notNull(),
    status: text('status').default('received').notNull(), // received, processed, duplicate, failed
    errorMessage: text('error_message'),
    leadId: integer('lead_id').references(() => leads.id, { onDelete: 'set null' }),
    processedAt: timestamp('processed_at'),
    createdAt: timestamp('created_at').defaultNow().notNull(),
  },
  (table) => [uniqueIndex('webhook_platform_event_idx').on(table.tenantId, table.platform, table.eventId)]
);

// 8. Import & Export Jobs
export const importJobs = pgTable('import_jobs', {
  id: serial('id').primaryKey(),
  tenantId: integer('tenant_id').references(() => tenants.id, { onDelete: 'cascade' }),
  userId: integer('user_id').references(() => users.id, { onDelete: 'set null' }),
  fileName: text('file_name').notNull(),
  totalRows: integer('total_rows').default(0).notNull(),
  importedCount: integer('imported_count').default(0).notNull(),
  duplicateCount: integer('duplicate_count').default(0).notNull(),
  invalidCount: integer('invalid_count').default(0).notNull(),
  status: text('status').default('completed').notNull(),
  summaryJson: jsonb('summary_json').$type<Record<string, unknown>>(),
  createdAt: timestamp('created_at').defaultNow().notNull(),
});

export const exportJobs = pgTable('export_jobs', {
  id: serial('id').primaryKey(),
  tenantId: integer('tenant_id').references(() => tenants.id, { onDelete: 'cascade' }),
  userId: integer('user_id').references(() => users.id, { onDelete: 'set null' }),
  format: text('format').notNull(),
  filtersJson: jsonb('filters_json').$type<Record<string, unknown>>(),
  recordCount: integer('record_count').default(0).notNull(),
  createdAt: timestamp('created_at').defaultNow().notNull(),
});

// 9. Notifications & Communication Logs
export const notifications = pgTable(
  'notifications',
  {
    id: serial('id').primaryKey(),
    userId: integer('user_id')
      .references(() => users.id, { onDelete: 'cascade' })
      .notNull(),
    type: text('type').notNull(),
    title: text('title').notNull(),
    message: text('message').notNull(),
    linkUrl: text('link_url'),
    entityType: text('entity_type'),
    entityId: integer('entity_id'),
    isRead: boolean('is_read').default(false).notNull(),
    readAt: timestamp('read_at'),
    createdAt: timestamp('created_at').defaultNow().notNull(),
  },
  (table) => [index('notif_user_read_idx').on(table.userId, table.isRead)]
);

export const emailLogs = pgTable(
  'email_logs',
  {
    id: serial('id').primaryKey(),
    leadId: integer('lead_id').references(() => leads.id, { onDelete: 'cascade' }),
    userId: integer('user_id').references(() => users.id, { onDelete: 'set null' }),
    toEmail: text('to_email').notNull(),
    subject: text('subject').notNull(),
    body: text('body').notNull(),
    provider: text('provider').default('smtp').notNull(),
    providerMessageId: text('provider_message_id'),
    status: text('status').default('queued').notNull(), // queued, sent, delivered, failed, logged
    deliveredAt: timestamp('delivered_at'),
    errorMessage: text('error_message'),
    createdAt: timestamp('created_at').defaultNow().notNull(),
  },
  (table) => [index('email_logs_lead_idx').on(table.leadId)]
);

export const whatsappLogs = pgTable(
  'whatsapp_logs',
  {
    id: serial('id').primaryKey(),
    leadId: integer('lead_id').references(() => leads.id, { onDelete: 'cascade' }),
    userId: integer('user_id').references(() => users.id, { onDelete: 'set null' }),
    toNumber: text('to_number').notNull(),
    message: text('message').notNull(),
    templateName: text('template_name'),
    providerMessageId: text('provider_message_id'),
    status: text('status').default('logged').notNull(), // logged, sent, delivered, read, failed
    deliveredAt: timestamp('delivered_at'),
    readAt: timestamp('read_at'),
    errorMessage: text('error_message'),
    createdAt: timestamp('created_at').defaultNow().notNull(),
  },
  (table) => [index('wa_logs_lead_idx').on(table.leadId)]
);

export const callLogs = pgTable(
  'call_logs',
  {
    id: serial('id').primaryKey(),
    leadId: integer('lead_id').references(() => leads.id, { onDelete: 'cascade' }),
    userId: integer('user_id').references(() => users.id, { onDelete: 'set null' }),
    phoneNumber: text('phone_number').notNull(),
    direction: text('direction').default('outbound').notNull(), // outbound, inbound
    durationSeconds: integer('duration_seconds').default(0).notNull(),
    outcome: text('outcome').notNull(),
    recordingUrl: text('recording_url'),
    notes: text('notes'),
    calledAt: timestamp('called_at').defaultNow().notNull(),
    createdAt: timestamp('created_at').defaultNow().notNull(),
  },
  (table) => [index('call_logs_lead_idx').on(table.leadId)]
);

// 10. Governance, Security, API Keys, Custom Fields, Assignment Rules, Settings
export const auditLogs = pgTable(
  'audit_logs',
  {
    id: serial('id').primaryKey(),
    tenantId: integer('tenant_id').references(() => tenants.id, { onDelete: 'cascade' }),
    userId: integer('user_id').references(() => users.id, { onDelete: 'set null' }),
    action: text('action').notNull(),
    module: text('module').notNull(),
    entityType: text('entity_type'),
    entityId: text('entity_id'),
    oldValues: jsonb('old_values').$type<Record<string, unknown>>(),
    newValues: jsonb('new_values').$type<Record<string, unknown>>(),
    ipAddress: text('ip_address'),
    userAgent: text('user_agent'),
    createdAt: timestamp('created_at').defaultNow().notNull(),
  },
  (table) => [
    index('audit_tenant_idx').on(table.tenantId),
    index('audit_module_idx').on(table.module),
    index('audit_created_idx').on(table.createdAt),
  ]
);

export const apiKeys = pgTable(
  'api_keys',
  {
    id: serial('id').primaryKey(),
    tenantId: integer('tenant_id').references(() => tenants.id, { onDelete: 'cascade' }),
    name: text('name').notNull(),
    keyPrefix: text('key_prefix').notNull(),
    keyHash: text('key_hash').notNull().unique(),
    scopes: jsonb('scopes').$type<string[]>().default(['leads:create']).notNull(),
    allowedOrigins: jsonb('allowed_origins').$type<string[]>().default(['*']).notNull(),
    rateLimitPerMin: integer('rate_limit_per_min').default(60).notNull(),
    isActive: boolean('is_active').default(true).notNull(),
    lastUsedAt: timestamp('last_used_at'),
    createdById: integer('created_by_id').references(() => users.id, { onDelete: 'set null' }),
    createdAt: timestamp('created_at').defaultNow().notNull(),
  },
  (table) => [index('api_keys_tenant_idx').on(table.tenantId)]
);

export const customFields = pgTable(
  'custom_fields',
  {
    id: serial('id').primaryKey(),
    tenantId: integer('tenant_id').references(() => tenants.id, { onDelete: 'cascade' }),
    entityType: text('entity_type').default('lead').notNull(),
    fieldKey: text('field_key').notNull(),
    label: text('label').notNull(),
    fieldType: text('field_type').default('text').notNull(), // text, number, select, date, boolean
    optionsJson: jsonb('options_json').$type<string[]>().default([]).notNull(),
    isRequired: boolean('is_required').default(false).notNull(),
    isActive: boolean('is_active').default(true).notNull(),
    sortOrder: integer('sort_order').default(0).notNull(),
    createdAt: timestamp('created_at').defaultNow().notNull(),
  },
  (table) => [uniqueIndex('custom_fields_tenant_key_idx').on(table.tenantId, table.fieldKey)]
);

export const customFieldValues = pgTable(
  'custom_field_values',
  {
    id: serial('id').primaryKey(),
    customFieldId: integer('custom_field_id')
      .references(() => customFields.id, { onDelete: 'cascade' })
      .notNull(),
    leadId: integer('lead_id')
      .references(() => leads.id, { onDelete: 'cascade' })
      .notNull(),
    value: text('value'),
    updatedAt: timestamp('updated_at').defaultNow().notNull(),
  },
  (table) => [uniqueIndex('cfv_field_lead_idx').on(table.customFieldId, table.leadId)]
);

export const systemSettings = pgTable(
  'system_settings',
  {
    id: serial('id').primaryKey(),
    tenantId: integer('tenant_id').references(() => tenants.id, { onDelete: 'cascade' }),
    key: text('key').notNull(),
    category: text('category').default('general').notNull(),
    valueJson: jsonb('value_json').$type<unknown>().notNull(),
    description: text('description'),
    updatedById: integer('updated_by_id').references(() => users.id, { onDelete: 'set null' }),
    updatedAt: timestamp('updated_at').defaultNow().notNull(),
  },
  (table) => [uniqueIndex('system_settings_tenant_key_idx').on(table.tenantId, table.key)]
);

export const assignmentRules = pgTable(
  'assignment_rules',
  {
    id: serial('id').primaryKey(),
    tenantId: integer('tenant_id').references(() => tenants.id, { onDelete: 'cascade' }),
    name: text('name').notNull(),
    method: text('method').notNull(), // round_robin, weighted, service, location, team, manual
    isActive: boolean('is_active').default(true).notNull(),
    priority: integer('priority').default(1).notNull(),
    configJson: jsonb('config_json').$type<Record<string, unknown>>().default({}).notNull(),
    createdAt: timestamp('created_at').defaultNow().notNull(),
    updatedAt: timestamp('updated_at').defaultNow().notNull(),
  },
  (table) => [index('assign_rules_tenant_idx').on(table.tenantId)]
);

// 11. Quotations, Proforma Invoices, Tax Invoices & Credit Notes (Billing)
export const billingDocuments = pgTable(
  'billing_documents',
  {
    id: serial('id').primaryKey(),
    tenantId: integer('tenant_id').references(() => tenants.id, { onDelete: 'cascade' }),
    docCode: text('doc_code').notNull(), // QT2026-1001, PI2026-1001, INV2026-2719, CN2026-1001
    docType: text('doc_type').notNull(), // quotation | proforma_invoice | tax_invoice | credit_note
    leadId: integer('lead_id').references(() => leads.id, { onDelete: 'set null' }),
    dealId: integer('deal_id').references(() => deals.id, { onDelete: 'set null' }),
    convertedFromQuoteId: integer('converted_from_quote_id'),
    referenceDocId: integer('reference_doc_id'), // Original Tax Invoice for Credit Notes, or Quote/Proforma for Invoices
    referenceDocCode: text('reference_doc_code'),
    reason: text('reason'), // Credit Note reason (Sales Return, Rate Difference, etc.)
    createdById: integer('created_by_id').references(() => users.id, { onDelete: 'set null' }),
    customerName: text('customer_name').notNull(),
    companyName: text('company_name'),
    billToAddress: text('bill_to_address'),
    billToCity: text('bill_to_city'),
    billToState: text('bill_to_state'),
    billToPincode: text('bill_to_pincode'),
    billToGstin: text('bill_to_gstin'),
    billToEmail: text('bill_to_email'),
    billToPhone: text('bill_to_phone'),
    placeOfSupply: text('place_of_supply').default('09-UTTAR PRADESH').notNull(),
    issueDate: timestamp('issue_date').defaultNow().notNull(),
    dueDate: timestamp('due_date'),
    status: text('status').default('Draft').notNull(), // Quotation: Draft, Sent, Accepted, Converted, Declined | Invoice: Draft, Issued, Partially Paid, Paid, Cancelled
    taxMode: text('tax_mode').default('intra_state').notNull(), // intra_state (CGST+SGST) | inter_state (IGST)
    taxableAmount: numeric('taxable_amount', { precision: 14, scale: 2 }).default('0').notNull(),
    cgstAmount: numeric('cgst_amount', { precision: 14, scale: 2 }).default('0').notNull(),
    sgstAmount: numeric('sgst_amount', { precision: 14, scale: 2 }).default('0').notNull(),
    igstAmount: numeric('igst_amount', { precision: 14, scale: 2 }).default('0').notNull(),
    totalAmount: numeric('total_amount', { precision: 14, scale: 2 }).default('0').notNull(),
    amountPaid: numeric('amount_paid', { precision: 14, scale: 2 }).default('0').notNull(),
    notes: text('notes'),
    terms: text('terms'),
    createdAt: timestamp('created_at').defaultNow().notNull(),
    updatedAt: timestamp('updated_at').defaultNow().notNull(),
  },
  (table) => [
    uniqueIndex('billing_doc_tenant_code_uq').on(table.tenantId, table.docCode),
    index('billing_doc_tenant_idx').on(table.tenantId),
    index('billing_doc_type_idx').on(table.docType),
    index('billing_doc_lead_idx').on(table.leadId),
    index('billing_doc_creator_idx').on(table.createdById),
    index('billing_doc_issue_idx').on(table.issueDate),
  ]
);

export const billingItems = pgTable(
  'billing_items',
  {
    id: serial('id').primaryKey(),
    documentId: integer('document_id')
      .references(() => billingDocuments.id, { onDelete: 'cascade' })
      .notNull(),
    sortOrder: integer('sort_order').default(1).notNull(),
    itemName: text('item_name').notNull(),
    description: text('description'),
    hsnSac: text('hsn_sac'),
    quantity: numeric('quantity', { precision: 12, scale: 2 }).default('1').notNull(),
    rate: numeric('rate', { precision: 14, scale: 2 }).default('0').notNull(),
    taxPercent: numeric('tax_percent', { precision: 5, scale: 2 }).default('18').notNull(),
    taxAmount: numeric('tax_amount', { precision: 14, scale: 2 }).default('0').notNull(),
    lineTotal: numeric('line_total', { precision: 14, scale: 2 }).default('0').notNull(),
  },
  (table) => [index('billing_items_doc_idx').on(table.documentId)]
);

// Drizzle Relations
export const rolesRelations = relations(roles, ({ many }) => ({
  users: many(users),
  rolePermissions: many(rolePermissions),
}));

export const usersRelations = relations(users, ({ one, many }) => ({
  role: one(roles, { fields: [users.roleId], references: [roles.id] }),
  department: one(departments, { fields: [users.departmentId], references: [departments.id] }),
  team: one(teams, { fields: [users.teamId], references: [teams.id] }),
  assignedLeads: many(leads),
}));

export const leadsRelations = relations(leads, ({ one, many }) => ({
  assignedTo: one(users, { fields: [leads.assignedToId], references: [users.id] }),
  source: one(leadSources, { fields: [leads.leadSourceId], references: [leadSources.id] }),
  status: one(leadStatuses, { fields: [leads.statusId], references: [leadStatuses.id] }),
  followups: many(leadFollowups),
  notesList: many(leadNotes),
  activities: many(leadActivities),
  deals: many(deals),
  billingDocuments: many(billingDocuments),
}));

export const billingDocumentsRelations = relations(billingDocuments, ({ one, many }) => ({
  lead: one(leads, { fields: [billingDocuments.leadId], references: [leads.id] }),
  deal: one(deals, { fields: [billingDocuments.dealId], references: [deals.id] }),
  createdBy: one(users, { fields: [billingDocuments.createdById], references: [users.id] }),
  items: many(billingItems),
}));

export const billingItemsRelations = relations(billingItems, ({ one }) => ({
  document: one(billingDocuments, { fields: [billingItems.documentId], references: [billingDocuments.id] }),
}));

// 12. Online Payments & Razorpay Payment Links / Transactions
export const paymentLinks = pgTable(
  'payment_links',
  {
    id: serial('id').primaryKey(),
    tenantId: integer('tenant_id')
      .references(() => tenants.id, { onDelete: 'cascade' })
      .notNull(),
    billingDocumentId: integer('billing_document_id').references(() => billingDocuments.id, { onDelete: 'cascade' }),
    leadId: integer('lead_id').references(() => leads.id, { onDelete: 'set null' }),
    createdById: integer('created_by_id').references(() => users.id, { onDelete: 'set null' }),
    token: text('token').notNull().unique(),
    title: text('title').notNull(),
    customerName: text('customer_name').notNull(),
    customerEmail: text('customer_email'),
    customerPhone: text('customer_phone'),
    amountInr: numeric('amount_inr', { precision: 14, scale: 2 }).notNull(),
    currency: text('currency').default('INR').notNull(),
    status: text('status').default('active').notNull(), // active | paid | cancelled | expired
    razorpayPaymentLinkId: text('razorpay_payment_link_id'),
    razorpayShortUrl: text('razorpay_short_url'),
    expiresAt: timestamp('expires_at'),
    paidAt: timestamp('paid_at'),
    createdAt: timestamp('created_at').defaultNow().notNull(),
    updatedAt: timestamp('updated_at').defaultNow().notNull(),
  },
  (table) => [
    index('payment_links_tenant_idx').on(table.tenantId),
    index('payment_links_doc_idx').on(table.billingDocumentId),
  ]
);

export const paymentTransactions = pgTable(
  'payment_transactions',
  {
    id: serial('id').primaryKey(),
    tenantId: integer('tenant_id')
      .references(() => tenants.id, { onDelete: 'cascade' })
      .notNull(),
    purpose: text('purpose').notNull(), // invoice_payment | saas_subscription | payment_link
    billingDocumentId: integer('billing_document_id').references(() => billingDocuments.id, { onDelete: 'set null' }),
    paymentLinkId: integer('payment_link_id').references(() => paymentLinks.id, { onDelete: 'set null' }),
    saasInvoiceId: integer('saas_invoice_id').references(() => saasInvoices.id, { onDelete: 'set null' }),
    leadId: integer('lead_id').references(() => leads.id, { onDelete: 'set null' }),
    initiatedByUserId: integer('initiated_by_user_id').references(() => users.id, { onDelete: 'set null' }),
    gateway: text('gateway').default('razorpay').notNull(),
    mode: text('mode').default('test').notNull(), // test | live
    receiptCode: text('receipt_code').notNull(),
    razorpayOrderId: text('razorpay_order_id').unique(),
    razorpayPaymentId: text('razorpay_payment_id').unique(),
    razorpaySignature: text('razorpay_signature'),
    amountInr: numeric('amount_inr', { precision: 14, scale: 2 }).notNull(),
    currency: text('currency').default('INR').notNull(),
    status: text('status').default('created').notNull(), // created | authorized | captured | failed | refunded
    paymentMethod: text('payment_method'),
    payerName: text('payer_name'),
    payerEmail: text('payer_email'),
    payerPhone: text('payer_phone'),
    signatureVerified: boolean('signature_verified').default(false).notNull(),
    webhookVerified: boolean('webhook_verified').default(false).notNull(),
    failureReason: text('failure_reason'),
    metadataJson: jsonb('metadata_json').$type<Record<string, unknown>>().default({}).notNull(),
    paidAt: timestamp('paid_at'),
    createdAt: timestamp('created_at').defaultNow().notNull(),
    updatedAt: timestamp('updated_at').defaultNow().notNull(),
  },
  (table) => [
    index('payment_tx_tenant_idx').on(table.tenantId),
    index('payment_tx_doc_idx').on(table.billingDocumentId),
    index('payment_tx_status_idx').on(table.status),
  ]
);

