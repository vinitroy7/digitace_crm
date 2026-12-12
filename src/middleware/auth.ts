import { Request, Response, NextFunction } from 'express';
import { and, count, eq, gte, inArray } from 'drizzle-orm';
import { adminAuth } from '../lib/firebase-admin.ts';
import { verifyAccessToken } from '../lib/crypto.ts';
import { db } from '../db/index.ts';
import { ensureSystemDefaults } from '../db/seedDefaults.ts';
import {
  auditLogs,
  leads,
  permissions,
  rolePermissions,
  roles,
  tenants,
  users,
} from '../db/schema.ts';

export class UserNotProvisionedError extends Error {
  constructor(message = 'Access denied. Login is only permitted for user accounts created by a Super Admin.') {
    super(message);
    this.name = 'UserNotProvisionedError';
  }
}

export interface TenantSummary {
  id: number;
  tenantCode: string;
  companyName: string;
  slug: string;
  planSlug: string;
  billingCycle: string;
  subscriptionStatus: string;
  trialStartsAt: string;
  trialEndsAt: string;
  currentPeriodEnd: string | null;
  daysRemaining: number;
  isTrialExpired: boolean;
  maxUsers: number;
  maxLeadsPerMonth: number;
  isPlatformOwner: boolean;
}

export interface AuthenticatedUser {
  id: number;
  tenantId: number;
  tenant: TenantSummary;
  uid: string | null;
  employeeCode: string | null;
  fullName: string;
  email: string;
  roleId: number | null;
  roleName: string;
  roleSlug: string;
  departmentId: number | null;
  teamId: number | null;
  managerId: number | null;
  isActive: boolean;
  permissions: string[];
}

export interface AuthRequest extends Request {
  currentUser?: AuthenticatedUser;
}

export async function resolveTenantContext(tenantId: number | null): Promise<TenantSummary> {
  let tenantRow = tenantId
    ? (await db.select().from(tenants).where(eq(tenants.id, tenantId)).limit(1))[0]
    : undefined;

  if (!tenantRow) {
    [tenantRow] = await db.select().from(tenants).where(eq(tenants.isPlatformOwner, true)).limit(1);
  }
  if (!tenantRow) {
    [tenantRow] = await db.select().from(tenants).limit(1);
  }

  const now = new Date();
  let status = tenantRow.subscriptionStatus;
  if (status === 'trialing' && !tenantRow.isPlatformOwner && tenantRow.trialEndsAt < now) {
    status = 'expired';
    await db
      .update(tenants)
      .set({ subscriptionStatus: 'expired', updatedAt: now })
      .where(eq(tenants.id, tenantRow.id));
  }

  const relevantEnd =
    status === 'active' && tenantRow.currentPeriodEnd ? tenantRow.currentPeriodEnd : tenantRow.trialEndsAt;
  const daysRemaining = Math.max(0, Math.ceil((relevantEnd.getTime() - now.getTime()) / (24 * 60 * 60 * 1000)));
  const isTrialExpired =
    !tenantRow.isPlatformOwner && (status === 'expired' || status === 'suspended' || (status === 'trialing' && tenantRow.trialEndsAt < now));

  return {
    id: tenantRow.id,
    tenantCode: tenantRow.tenantCode,
    companyName: tenantRow.companyName,
    slug: tenantRow.slug,
    planSlug: tenantRow.planSlug,
    billingCycle: tenantRow.billingCycle,
    subscriptionStatus: status,
    trialStartsAt: tenantRow.trialStartsAt.toISOString(),
    trialEndsAt: tenantRow.trialEndsAt.toISOString(),
    currentPeriodEnd: tenantRow.currentPeriodEnd ? tenantRow.currentPeriodEnd.toISOString() : null,
    daysRemaining,
    isTrialExpired,
    maxUsers: tenantRow.maxUsers,
    maxLeadsPerMonth: tenantRow.maxLeadsPerMonth,
    isPlatformOwner: tenantRow.isPlatformOwner,
  };
}

async function buildAuthenticatedUser(userRow: typeof users.$inferSelect): Promise<AuthenticatedUser> {
  let roleSlug = 'sales_executive';
  let roleName = 'Sales Executive';
  let permCodes: string[] = [];

  if (userRow.roleId) {
    const [roleRow] = await db.select().from(roles).where(eq(roles.id, userRow.roleId)).limit(1);
    if (roleRow) {
      roleSlug = roleRow.slug;
      roleName = roleRow.name;
      const rpRows = await db
        .select({ code: permissions.code })
        .from(rolePermissions)
        .innerJoin(permissions, eq(rolePermissions.permissionId, permissions.id))
        .where(eq(rolePermissions.roleId, roleRow.id));
      permCodes = rpRows.map((r) => r.code);
    }
  }

  const tenant = await resolveTenantContext(userRow.tenantId);

  return {
    id: userRow.id,
    tenantId: tenant.id,
    tenant,
    uid: userRow.uid,
    employeeCode: userRow.employeeCode,
    fullName: userRow.fullName,
    email: userRow.email,
    roleId: userRow.roleId,
    roleName,
    roleSlug,
    departmentId: userRow.departmentId,
    teamId: userRow.teamId,
    managerId: userRow.managerId,
    isActive: userRow.isActive,
    permissions: permCodes,
  };
}

export async function assertUserCreatedBySuperAdmin(userRow: typeof users.$inferSelect): Promise<boolean> {
  if (userRow.roleId) {
    const [roleRow] = await db.select({ slug: roles.slug }).from(roles).where(eq(roles.id, userRow.roleId)).limit(1);
    if (roleRow?.slug === 'super_admin') {
      return true;
    }
  }
  if (!userRow.createdById) {
    return false;
  }
  const [creator] = await db
    .select({ roleId: users.roleId })
    .from(users)
    .where(eq(users.id, userRow.createdById))
    .limit(1);
  if (!creator?.roleId) return false;
  const [creatorRole] = await db
    .select({ slug: roles.slug })
    .from(roles)
    .where(eq(roles.id, creator.roleId))
    .limit(1);
  return creatorRole?.slug === 'super_admin';
}

export async function getOrSyncFirebaseUser(uid: string, email: string) {
  await ensureSystemDefaults();
  const normalized = email.trim().toLowerCase();

  // 1. Check by Firebase UID
  const [byUid] = await db.select().from(users).where(eq(users.uid, uid)).limit(1);
  if (byUid) {
    if (!(await assertUserCreatedBySuperAdmin(byUid))) {
      throw new UserNotProvisionedError();
    }
    return byUid;
  }

  // 2. Check by pre-provisioned corporate email created by Super Admin
  const [byEmail] = await db.select().from(users).where(eq(users.email, normalized)).limit(1);
  if (!byEmail) {
    throw new UserNotProvisionedError(
      'Access denied. Your account has not been created by a Super Admin. Contact your organization Super Admin or start a 1-month free trial workspace.'
    );
  }

  if (!(await assertUserCreatedBySuperAdmin(byEmail))) {
    throw new UserNotProvisionedError();
  }

  // Link Firebase UID on first authorized Google Sign-In
  const [updated] = await db
    .update(users)
    .set({ uid, lastLoginAt: new Date(), updatedAt: new Date() })
    .where(eq(users.id, byEmail.id))
    .returning();
  return updated;
}

export const requireAuth = async (req: AuthRequest, res: Response, next: NextFunction) => {
  try {
    await ensureSystemDefaults();
    const authHeader = req.headers.authorization;
    if (!authHeader || !authHeader.startsWith('Bearer ')) {
      return res.status(401).json({ error: 'Authentication required: missing Bearer token' });
    }

    const token = authHeader.slice('Bearer '.length).trim();
    if (!token) {
      return res.status(401).json({ error: 'Authentication required: empty token' });
    }

    let userRecord: typeof users.$inferSelect | undefined;

    // 1. Attempt internal CRM JWT verification first
    try {
      const payload = verifyAccessToken(token);
      const [found] = await db.select().from(users).where(eq(users.id, payload.sub)).limit(1);
      userRecord = found;
    } catch {
      // 2. Fallback to Firebase Admin ID Token verification (only for Super Admin-created users)
      try {
        const decoded = await adminAuth.verifyIdToken(token);
        const email = decoded.email;
        if (!email) {
          return res.status(401).json({ error: 'Firebase token does not include an email address' });
        }
        userRecord = await getOrSyncFirebaseUser(decoded.uid, email);
      } catch (fbErr) {
        if (fbErr instanceof UserNotProvisionedError) {
          return res.status(403).json({ error: fbErr.message });
        }
        return res.status(401).json({ error: 'Invalid or expired authentication token' });
      }
    }

    if (!userRecord) {
      return res.status(401).json({ error: 'User account not found' });
    }

    if (!(await assertUserCreatedBySuperAdmin(userRecord))) {
      return res.status(403).json({
        error: 'Access denied. Login is only permitted for user accounts created by a Super Admin.',
      });
    }

    if (!userRecord.isActive) {
      return res.status(403).json({ error: 'Account deactivated. Contact your Digitace CRM Administrator.' });
    }

    req.currentUser = await buildAuthenticatedUser(userRecord);
    next();
  } catch (err) {
    console.error('Auth middleware error:', err);
    return res.status(500).json({ error: 'Authentication verification failed' });
  }
};

export const requireActiveSubscription = (req: AuthRequest, res: Response, next: NextFunction) => {
  const user = req.currentUser;
  if (!user) {
    return res.status(401).json({ error: 'Unauthorized' });
  }
  if (user.tenant.isPlatformOwner) {
    return next();
  }
  if (user.tenant.subscriptionStatus === 'suspended') {
    return res.status(402).json({
      error: 'Workspace suspended. Please contact Digitace CRM billing support to reactivate your account.',
      code: 'SUBSCRIPTION_SUSPENDED',
    });
  }
  if (user.tenant.subscriptionStatus === 'expired' || user.tenant.isTrialExpired) {
    return res.status(402).json({
      error: 'Your 1-month (30-day) free trial has ended. Activate a subscription plan under Subscription & Plan to continue editing CRM records.',
      code: 'SUBSCRIPTION_REQUIRED',
    });
  }
  return next();
};

export async function enforceTenantSeatLimit(tenantId: number): Promise<{
  allowed: boolean;
  activeCount: number;
  maxUsers: number;
  error?: string;
}> {
  const tenant = await resolveTenantContext(tenantId);
  const [{ value: activeCountRaw }] = await db
    .select({ value: count() })
    .from(users)
    .where(and(eq(users.tenantId, tenant.id), eq(users.isActive, true)));
  const activeCount = Number(activeCountRaw || 0);
  if (tenant.isPlatformOwner || tenant.maxUsers < 0) {
    return { allowed: true, activeCount, maxUsers: tenant.maxUsers };
  }
  if (activeCount >= tenant.maxUsers) {
    return {
      allowed: false,
      activeCount,
      maxUsers: tenant.maxUsers,
      error: `Seat limit reached (${activeCount}/${tenant.maxUsers} active users on your ${tenant.planSlug} plan). Upgrade your plan in Subscription & Plan to add more employees.`,
    };
  }
  return { allowed: true, activeCount, maxUsers: tenant.maxUsers };
}

export async function enforceTenantMonthlyLeadLimit(
  tenantId: number,
  additionalCount = 1
): Promise<{
  allowed: boolean;
  monthCount: number;
  maxLeadsPerMonth: number;
  error?: string;
}> {
  const tenant = await resolveTenantContext(tenantId);
  const now = new Date();
  const monthStart = new Date(now.getFullYear(), now.getMonth(), 1);
  const [{ value: monthCountRaw }] = await db
    .select({ value: count() })
    .from(leads)
    .where(and(eq(leads.tenantId, tenant.id), gte(leads.createdAt, monthStart)));
  const monthCount = Number(monthCountRaw || 0);
  if (tenant.isPlatformOwner || tenant.maxLeadsPerMonth < 0) {
    return { allowed: true, monthCount, maxLeadsPerMonth: tenant.maxLeadsPerMonth };
  }
  if (monthCount + additionalCount > tenant.maxLeadsPerMonth) {
    return {
      allowed: false,
      monthCount,
      maxLeadsPerMonth: tenant.maxLeadsPerMonth,
      error: `Monthly lead quota reached (${monthCount}/${tenant.maxLeadsPerMonth} leads this month on your ${tenant.planSlug} plan). Upgrade your plan to capture additional leads.`,
    };
  }
  return { allowed: true, monthCount, maxLeadsPerMonth: tenant.maxLeadsPerMonth };
}

export const requirePermission = (permissionCode: string) => {
  return (req: AuthRequest, res: Response, next: NextFunction) => {
    const user = req.currentUser;
    if (!user) {
      return res.status(401).json({ error: 'Unauthorized' });
    }
    if (user.roleSlug === 'super_admin' || user.permissions.includes(permissionCode)) {
      return next();
    }
    return res.status(403).json({ error: `Forbidden: missing permission '${permissionCode}'` });
  };
};

export const requireAnyPermission = (...permissionCodes: string[]) => {
  return (req: AuthRequest, res: Response, next: NextFunction) => {
    const user = req.currentUser;
    if (!user) {
      return res.status(401).json({ error: 'Unauthorized' });
    }
    if (
      user.roleSlug === 'super_admin' ||
      permissionCodes.some((code) => user.permissions.includes(code))
    ) {
      return next();
    }
    return res.status(403).json({ error: 'Forbidden: insufficient permissions' });
  };
};

export async function getAccessibleSubordinateIds(user: AuthenticatedUser): Promise<number[]> {
  if (['super_admin', 'admin', 'marketing_manager', 'accounts_viewer'].includes(user.roleSlug)) {
    return [];
  }
  if (user.roleSlug === 'sales_manager' || user.roleSlug === 'team_leader') {
    const allUsers = await db
      .select({ id: users.id, managerId: users.managerId, teamId: users.teamId })
      .from(users)
      .where(eq(users.tenantId, user.tenantId));
    const ids = new Set<number>([user.id]);
    for (const u of allUsers) {
      if (u.managerId === user.id || (user.teamId && u.teamId === user.teamId)) {
        ids.add(u.id);
      }
    }
    return Array.from(ids);
  }
  return [user.id];
}

export async function canAccessLead(
  user: AuthenticatedUser,
  lead: {
    tenantId?: number | null;
    assignedToId: number | null;
    salesManagerId: number | null;
    teamId: number | null;
    createdById: number | null;
  }
): Promise<boolean> {
  if (lead.tenantId && lead.tenantId !== user.tenantId) {
    return false;
  }

  if (
    user.roleSlug === 'super_admin' ||
    user.roleSlug === 'admin' ||
    user.roleSlug === 'marketing_manager' ||
    user.roleSlug === 'accounts_viewer' ||
    user.permissions.includes('leads:view_all')
  ) {
    return true;
  }

  if (user.roleSlug === 'sales_manager' || user.roleSlug === 'team_leader') {
    if (lead.assignedToId === user.id || lead.salesManagerId === user.id || lead.createdById === user.id) {
      return true;
    }
    if (user.teamId && lead.teamId === user.teamId) {
      return true;
    }
    const allowedIds = await getAccessibleSubordinateIds(user);
    return lead.assignedToId !== null && allowedIds.includes(lead.assignedToId);
  }

  if (user.roleSlug === 'lead_generator') {
    return lead.createdById === user.id || lead.assignedToId === user.id;
  }

  // Sales Executive: strict isolation to assigned leads only
  return lead.assignedToId === user.id;
}

export async function logAudit(params: {
  tenantId?: number | null;
  userId?: number | null;
  action: string;
  module: string;
  entityType?: string;
  entityId?: string | number;
  oldValues?: Record<string, unknown>;
  newValues?: Record<string, unknown>;
  req?: Request;
}) {
  try {
    const authReq = params.req as AuthRequest | undefined;
    const resolvedTenantId = params.tenantId ?? authReq?.currentUser?.tenantId ?? null;
    await db.insert(auditLogs).values({
      tenantId: resolvedTenantId,
      userId: params.userId ?? null,
      action: params.action,
      module: params.module,
      entityType: params.entityType ?? null,
      entityId: params.entityId !== undefined ? String(params.entityId) : null,
      oldValues: params.oldValues ?? null,
      newValues: params.newValues ?? null,
      ipAddress: params.req?.ip || params.req?.headers['x-forwarded-for']?.toString() || null,
      userAgent: params.req?.headers['user-agent'] || null,
    });
  } catch (err) {
    console.error('Audit log insert failed:', err);
  }
}

export async function getManagerIds(tenantId?: number | null): Promise<number[]> {
  const mgrRoles = await db
    .select({ id: roles.id })
    .from(roles)
    .where(inArray(roles.slug, ['super_admin', 'admin', 'sales_manager']));
  if (mgrRoles.length === 0) return [];
  const roleIds = mgrRoles.map((r) => r.id);
  const whereClause = tenantId
    ? and(eq(users.tenantId, tenantId), inArray(users.roleId, roleIds))
    : inArray(users.roleId, roleIds);
  const mgrUsers = await db.select({ id: users.id }).from(users).where(whereClause);
  return mgrUsers.map((u) => u.id);
}
