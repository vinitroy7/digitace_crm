import { Router } from 'express';
import bcrypt from 'bcryptjs';
import { and, count, desc, eq, gte } from 'drizzle-orm';
import { db } from '../db/index.ts';
import { ensureSystemDefaults, provisionTenantDefaults } from '../db/seedDefaults.ts';
import {
  leads,
  roles,
  saasInvoices,
  subscriptionPlans,
  tenants,
  userRoles,
  userSessions,
  users,
} from '../db/schema.ts';
import { sha256, signAccessToken, signRefreshToken } from '../lib/crypto.ts';
import { AuthRequest, logAudit, requireAuth, resolveTenantContext } from '../middleware/auth.ts';
import { getUserProfilePayload } from './auth.ts';
import { generateDemoPresentationPptx } from '../services/demoDeckService.ts';

const router = Router();

function slugifyCompany(name: string): string {
  const base = name
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 36);
  const suffix = Math.random().toString(36).slice(2, 6);
  return `${base || 'org'}-${suffix}`;
}

// GET /api/saas/plans — Public Enterprise SaaS Pricing Catalog
router.get('/plans', async (_req, res) => {
  try {
    await ensureSystemDefaults();
    const plans = await db
      .select()
      .from(subscriptionPlans)
      .where(eq(subscriptionPlans.isActive, true))
      .orderBy(subscriptionPlans.sortOrder);
    return res.json({ plans });
  } catch (err) {
    console.error('Fetch SaaS plans error:', err);
    return res.status(500).json({ error: 'Failed to load subscription plans.' });
  }
});

// GET /api/saas/demo-deck.pptx — Download Digitace CRM Product Demo & Sales Presentation
router.get('/demo-deck.pptx', async (_req, res) => {
  try {
    const pptxBuffer = await generateDemoPresentationPptx();
    res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.presentationml.presentation');
    res.setHeader('Content-Disposition', 'attachment; filename="Digitace_CRM_Demo_Presentation.pptx"');
    return res.send(pptxBuffer);
  } catch (err) {
    console.error('Demo deck PPTX generation error:', err);
    return res.status(500).json({ error: 'Failed to generate demo presentation.' });
  }
});

// POST /api/saas/start-trial — Self-Serve 1-Month (30-Day) Free Trial Organization Provisioning
router.post('/start-trial', async (req, res) => {
  try {
    await ensureSystemDefaults();
    const {
      companyName,
      fullName,
      email,
      password,
      phone,
      industry,
      companySize,
      website,
      gstin,
      planSlug,
    } = req.body as {
      companyName?: string;
      fullName?: string;
      email?: string;
      password?: string;
      phone?: string;
      industry?: string;
      companySize?: string;
      website?: string;
      gstin?: string;
      planSlug?: string;
    };

    if (!companyName || companyName.trim().length < 2) {
      return res.status(400).json({ error: 'Company / Organization name is required.' });
    }
    if (!fullName || fullName.trim().length < 2) {
      return res.status(400).json({ error: 'Your full name is required.' });
    }
    if (!email || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email.trim())) {
      return res.status(400).json({ error: 'Please enter a valid work email address.' });
    }
    if (!password || password.length < 8) {
      return res.status(400).json({ error: 'Password must be at least 8 characters long.' });
    }

    const normalizedEmail = email.trim().toLowerCase();
    const [existingUser] = await db.select({ id: users.id }).from(users).where(eq(users.email, normalizedEmail)).limit(1);
    if (existingUser) {
      return res.status(409).json({
        error: 'An account with this work email already exists. Please sign in or use another corporate email.',
      });
    }

    const targetPlanSlug = (planSlug || 'growth').trim().toLowerCase();
    const [plan] = await db
      .select()
      .from(subscriptionPlans)
      .where(and(eq(subscriptionPlans.slug, targetPlanSlug), eq(subscriptionPlans.isActive, true)))
      .limit(1);
    if (!plan) {
      return res.status(400).json({ error: 'Selected subscription plan not found.' });
    }

    const [superAdminRole] = await db.select().from(roles).where(eq(roles.slug, 'super_admin')).limit(1);
    if (!superAdminRole) {
      return res.status(500).json({ error: 'System role configuration error.' });
    }

    const now = new Date();
    const trialDays = plan.trialDays || 30;
    const trialEndsAt = new Date(now.getTime() + trialDays * 24 * 60 * 60 * 1000);
    const tenantSlug = slugifyCompany(companyName.trim());
    const randCode = Math.floor(1000 + Math.random() * 9000);
    const tenantCode = `DT-ORG-${randCode}`;

    const [newTenant] = await db
      .insert(tenants)
      .values({
        tenantCode,
        companyName: companyName.trim(),
        slug: tenantSlug,
        industry: industry?.trim() || null,
        companySize: companySize?.trim() || null,
        website: website?.trim() || null,
        gstin: gstin?.trim().toUpperCase() || null,
        billingEmail: normalizedEmail,
        phone: phone?.trim() || null,
        planSlug: plan.slug,
        billingCycle: 'monthly',
        subscriptionStatus: 'trialing',
        trialStartsAt: now,
        trialEndsAt,
        maxUsers: plan.maxUsers,
        maxLeadsPerMonth: plan.maxLeadsPerMonth,
        isPlatformOwner: false,
      })
      .returning();

    const passwordHash = await bcrypt.hash(password, 10);
    const employeeCode = `ORG${newTenant.id}-EMP-001`;

    const [ownerUser] = await db
      .insert(users)
      .values({
        tenantId: newTenant.id,
        employeeCode,
        fullName: fullName.trim(),
        email: normalizedEmail,
        phone: phone?.trim() || null,
        passwordHash,
        roleId: superAdminRole.id,
        isActive: true,
        dailyLeadLimit: 250,
        weightage: 10,
        monthlyTarget: '0',
        lastLoginAt: now,
      })
      .returning();

    await db.insert(userRoles).values({ userId: ownerUser.id, roleId: superAdminRole.id }).onConflictDoNothing();
    await db.update(tenants).set({ ownerUserId: ownerUser.id }).where(eq(tenants.id, newTenant.id));

    await provisionTenantDefaults({
      tenantId: newTenant.id,
      companyName: newTenant.companyName,
      email: normalizedEmail,
      phone: phone?.trim() || null,
      website: website?.trim() || null,
      gstin: gstin?.trim().toUpperCase() || null,
      isPrimaryOwnerTenant: false,
    });

    await db.insert(saasInvoices).values({
      invoiceNumber: `TRIAL-${newTenant.id}-${Date.now().toString().slice(-6)}`,
      tenantId: newTenant.id,
      planSlug: plan.slug,
      billingCycle: 'monthly',
      amountInr: '0.00',
      gstAmountInr: '0.00',
      totalAmountInr: '0.00',
      status: 'trial',
      periodStart: now,
      periodEnd: trialEndsAt,
      paymentMethod: '1_month_free_trial',
      notes: `${trialDays}-day enterprise free trial activated for ${plan.name} plan.`,
    });

    const profile = await getUserProfilePayload(ownerUser);
    const accessToken = signAccessToken({
      sub: ownerUser.id,
      email: ownerUser.email,
      roleSlug: profile.roleSlug,
    });

    const sessionExpiresAt = new Date(Date.now() + 7 * 24 * 60 * 60 * 1000);
    const [session] = await db
      .insert(userSessions)
      .values({
        userId: ownerUser.id,
        refreshTokenHash: 'pending',
        userAgent: req.headers['user-agent'] || null,
        ipAddress: req.ip || null,
        expiresAt: sessionExpiresAt,
      })
      .returning();

    const refreshToken = signRefreshToken({ sub: ownerUser.id, sessionId: session.id });
    await db
      .update(userSessions)
      .set({ refreshTokenHash: sha256(refreshToken) })
      .where(eq(userSessions.id, session.id));

    await logAudit({
      tenantId: newTenant.id,
      userId: ownerUser.id,
      action: 'trial_started',
      module: 'saas',
      entityType: 'tenant',
      entityId: newTenant.id,
      newValues: { planSlug: plan.slug, trialDays, trialEndsAt: trialEndsAt.toISOString() },
      req,
    });

    return res.status(201).json({
      accessToken,
      refreshToken,
      user: profile,
    });
  } catch (err) {
    console.error('Start trial error:', err);
    return res.status(500).json({ error: 'Failed to provision trial workspace. Please try again.' });
  }
});

// GET /api/saas/subscription — Current Workspace Subscription, Quotas & Billing History
router.get('/subscription', requireAuth, async (req: AuthRequest, res) => {
  try {
    const tenant = await resolveTenantContext(req.currentUser!.tenantId);
    const plans = await db
      .select()
      .from(subscriptionPlans)
      .where(eq(subscriptionPlans.isActive, true))
      .orderBy(subscriptionPlans.sortOrder);

    const currentPlan = plans.find((p) => p.slug === tenant.planSlug) || plans[0] || null;

    const now = new Date();
    const monthStart = new Date(now.getFullYear(), now.getMonth(), 1);

    const [[{ value: activeUsersRaw }], [{ value: totalUsersRaw }], [{ value: leadsThisMonthRaw }], [{ value: totalLeadsRaw }]] =
      await Promise.all([
        db.select({ value: count() }).from(users).where(and(eq(users.tenantId, tenant.id), eq(users.isActive, true))),
        db.select({ value: count() }).from(users).where(eq(users.tenantId, tenant.id)),
        db.select({ value: count() }).from(leads).where(and(eq(leads.tenantId, tenant.id), gte(leads.createdAt, monthStart))),
        db.select({ value: count() }).from(leads).where(eq(leads.tenantId, tenant.id)),
      ]);

    const invoices = await db
      .select()
      .from(saasInvoices)
      .where(eq(saasInvoices.tenantId, tenant.id))
      .orderBy(desc(saasInvoices.createdAt));

    return res.json({
      tenant,
      currentPlan,
      plans,
      usage: {
        activeUsers: Number(activeUsersRaw || 0),
        totalUsers: Number(totalUsersRaw || 0),
        maxUsers: tenant.maxUsers,
        leadsThisMonth: Number(leadsThisMonthRaw || 0),
        totalLeads: Number(totalLeadsRaw || 0),
        maxLeadsPerMonth: tenant.maxLeadsPerMonth,
      },
      invoices,
    });
  } catch (err) {
    console.error('Get subscription error:', err);
    return res.status(500).json({ error: 'Failed to load workspace subscription details.' });
  }
});

// POST /api/saas/subscription/switch-plan — Switch plan tier during trial or active term
router.post('/subscription/switch-plan', requireAuth, async (req: AuthRequest, res) => {
  try {
    if (!['super_admin', 'admin'].includes(req.currentUser!.roleSlug)) {
      return res.status(403).json({ error: 'Only Super Admin or Admin can modify subscription plans.' });
    }

    const { planSlug, billingCycle } = req.body as { planSlug?: string; billingCycle?: string };
    if (!planSlug) {
      return res.status(400).json({ error: 'planSlug is required.' });
    }

    const [plan] = await db
      .select()
      .from(subscriptionPlans)
      .where(and(eq(subscriptionPlans.slug, planSlug), eq(subscriptionPlans.isActive, true)))
      .limit(1);
    if (!plan) {
      return res.status(404).json({ error: 'Subscription plan not found.' });
    }

    const tenantId = req.currentUser!.tenantId;
    const [{ value: activeUsersRaw }] = await db
      .select({ value: count() })
      .from(users)
      .where(and(eq(users.tenantId, tenantId), eq(users.isActive, true)));
    const activeUsers = Number(activeUsersRaw || 0);

    if (plan.maxUsers >= 0 && activeUsers > plan.maxUsers) {
      return res.status(400).json({
        error: `Cannot switch to ${plan.name} (max ${plan.maxUsers} seats) while your workspace has ${activeUsers} active users. Deactivate extra users first.`,
      });
    }

    const cycle = billingCycle === 'annual' ? 'annual' : 'monthly';
    await db
      .update(tenants)
      .set({
        planSlug: plan.slug,
        billingCycle: cycle,
        maxUsers: plan.maxUsers,
        maxLeadsPerMonth: plan.maxLeadsPerMonth,
        updatedAt: new Date(),
      })
      .where(eq(tenants.id, tenantId));

    const updatedTenant = await resolveTenantContext(tenantId);
    await logAudit({
      tenantId,
      userId: req.currentUser!.id,
      action: 'plan_switched',
      module: 'saas',
      entityType: 'tenant',
      entityId: tenantId,
      newValues: { planSlug: plan.slug, billingCycle: cycle },
      req,
    });

    return res.json({ tenant: updatedTenant });
  } catch (err) {
    console.error('Switch plan error:', err);
    return res.status(500).json({ error: 'Failed to switch subscription plan.' });
  }
});

// POST /api/saas/subscription/activate — Upgrade / Convert Trial to Active Paid Subscription with GST Invoice
router.post('/subscription/activate', requireAuth, async (req: AuthRequest, res) => {
  try {
    if (!['super_admin', 'admin'].includes(req.currentUser!.roleSlug)) {
      return res.status(403).json({ error: 'Only Super Admin or Admin can activate a paid subscription.' });
    }

    const { planSlug, billingCycle, paymentMethod, paymentReference, gstin, billingEmail } = req.body as {
      planSlug?: string;
      billingCycle?: 'monthly' | 'annual';
      paymentMethod?: string;
      paymentReference?: string;
      gstin?: string;
      billingEmail?: string;
    };

    const tenantId = req.currentUser!.tenantId;
    const currentTenant = await resolveTenantContext(tenantId);
    const targetSlug = (planSlug || currentTenant.planSlug || 'growth').toLowerCase();

    const [plan] = await db
      .select()
      .from(subscriptionPlans)
      .where(and(eq(subscriptionPlans.slug, targetSlug), eq(subscriptionPlans.isActive, true)))
      .limit(1);
    if (!plan) {
      return res.status(404).json({ error: 'Selected plan not found.' });
    }

    const [{ value: activeUsersRaw }] = await db
      .select({ value: count() })
      .from(users)
      .where(and(eq(users.tenantId, tenantId), eq(users.isActive, true)));
    const activeUsers = Number(activeUsersRaw || 0);

    if (plan.maxUsers >= 0 && activeUsers > plan.maxUsers) {
      return res.status(400).json({
        error: `Cannot activate ${plan.name} (max ${plan.maxUsers} seats) with ${activeUsers} active users.`,
      });
    }

    if (plan.monthlyPriceInr <= 0) {
      return res.status(400).json({
        error: 'Enterprise uses custom pricing. Contact Digitace Tech Solutions sales (+91 92056 00434) to activate your custom license.',
      });
    }

    const cycle = billingCycle === 'annual' ? 'annual' : 'monthly';
    const baseAmount = cycle === 'annual' ? plan.annualMonthlyPriceInr * 12 : plan.monthlyPriceInr;
    const gstAmount = Math.round(baseAmount * 0.18 * 100) / 100;
    const totalAmount = Math.round((baseAmount + gstAmount) * 100) / 100;

    const now = new Date();
    const periodDays = cycle === 'annual' ? 365 : 30;
    const periodEnd = new Date(now.getTime() + periodDays * 24 * 60 * 60 * 1000);

    await db
      .update(tenants)
      .set({
        planSlug: plan.slug,
        billingCycle: cycle,
        subscriptionStatus: 'active',
        currentPeriodStart: now,
        currentPeriodEnd: periodEnd,
        maxUsers: plan.maxUsers,
        maxLeadsPerMonth: plan.maxLeadsPerMonth,
        ...(gstin !== undefined ? { gstin: gstin.trim().toUpperCase() || null } : {}),
        ...(billingEmail ? { billingEmail: billingEmail.trim().toLowerCase() } : {}),
        updatedAt: now,
      })
      .where(eq(tenants.id, tenantId));

    const invCode = `SAAS-${now.getFullYear()}-${tenantId}-${Date.now().toString().slice(-5)}`;
    const [invoice] = await db
      .insert(saasInvoices)
      .values({
        invoiceNumber: invCode,
        tenantId,
        planSlug: plan.slug,
        billingCycle: cycle,
        amountInr: baseAmount.toFixed(2),
        gstAmountInr: gstAmount.toFixed(2),
        totalAmountInr: totalAmount.toFixed(2),
        status: 'paid',
        periodStart: now,
        periodEnd,
        paymentMethod: paymentMethod || 'upi_corporate_transfer',
        paymentReference: paymentReference?.trim() || `TXN-${Date.now().toString().slice(-8)}`,
        notes: `${plan.name} (${cycle}) enterprise license + 18% GST`,
      })
      .returning();

    const updatedTenant = await resolveTenantContext(tenantId);
    await logAudit({
      tenantId,
      userId: req.currentUser!.id,
      action: 'subscription_activated',
      module: 'saas',
      entityType: 'tenant',
      entityId: tenantId,
      newValues: { planSlug: plan.slug, billingCycle: cycle, totalAmount, invoiceNumber: invCode },
      req,
    });

    return res.json({ tenant: updatedTenant, invoice });
  } catch (err) {
    console.error('Activate subscription error:', err);
    return res.status(500).json({ error: 'Failed to activate subscription.' });
  }
});

// GET /api/saas/platform/tenants — Platform Owner Console: All Customer Organizations & MRR
router.get('/platform/tenants', requireAuth, async (req: AuthRequest, res) => {
  try {
    if (!req.currentUser!.tenant.isPlatformOwner || req.currentUser!.roleSlug !== 'super_admin') {
      return res.status(403).json({ error: 'Platform Owner Super Admin access required.' });
    }

    const allTenants = await db.select().from(tenants).orderBy(desc(tenants.createdAt));
    const plans = await db.select().from(subscriptionPlans);
    const planMap = new Map(plans.map((p) => [p.slug, p]));

    const userCounts = await db
      .select({ tenantId: users.tenantId, total: count() })
      .from(users)
      .groupBy(users.tenantId);
    const userCountMap = new Map(userCounts.map((u) => [u.tenantId, Number(u.total)]));

    const leadCounts = await db
      .select({ tenantId: leads.tenantId, total: count() })
      .from(leads)
      .groupBy(leads.tenantId);
    const leadCountMap = new Map(leadCounts.map((l) => [l.tenantId, Number(l.total)]));

    const enriched = allTenants.map((t) => {
      const plan = planMap.get(t.planSlug);
      const mrr =
        t.subscriptionStatus === 'active' && !t.isPlatformOwner && plan
          ? t.billingCycle === 'annual'
            ? plan.annualMonthlyPriceInr
            : plan.monthlyPriceInr
          : 0;
      const now = new Date();
      const end = t.subscriptionStatus === 'active' && t.currentPeriodEnd ? t.currentPeriodEnd : t.trialEndsAt;
      const daysRemaining = Math.max(0, Math.ceil((end.getTime() - now.getTime()) / (24 * 60 * 60 * 1000)));

      return {
        ...t,
        daysRemaining,
        activeUserCount: userCountMap.get(t.id) || 0,
        leadCount: leadCountMap.get(t.id) || 0,
        mrrInr: mrr,
      };
    });

    const summary = {
      totalTenants: enriched.length,
      trialingTenants: enriched.filter((t) => t.subscriptionStatus === 'trialing').length,
      activeTenants: enriched.filter((t) => t.subscriptionStatus === 'active').length,
      expiredTenants: enriched.filter((t) => t.subscriptionStatus === 'expired' || t.subscriptionStatus === 'suspended').length,
      estimatedMrrInr: enriched.reduce((sum, t) => sum + t.mrrInr, 0),
    };

    return res.json({ tenants: enriched, summary });
  } catch (err) {
    console.error('Platform tenants error:', err);
    return res.status(500).json({ error: 'Failed to load SaaS customer organizations.' });
  }
});

// PATCH /api/saas/platform/tenants/:id — Platform Owner Action: Extend Trial, Activate, or Suspend Tenant
router.patch('/platform/tenants/:id', requireAuth, async (req: AuthRequest, res) => {
  try {
    if (!req.currentUser!.tenant.isPlatformOwner || req.currentUser!.roleSlug !== 'super_admin') {
      return res.status(403).json({ error: 'Platform Owner Super Admin access required.' });
    }

    const targetId = Number(req.params.id);
    if (!Number.isInteger(targetId)) {
      return res.status(400).json({ error: 'Invalid tenant ID.' });
    }

    const [target] = await db.select().from(tenants).where(eq(tenants.id, targetId)).limit(1);
    if (!target) {
      return res.status(404).json({ error: 'Tenant organization not found.' });
    }
    if (target.isPlatformOwner) {
      return res.status(400).json({ error: 'Platform owner organization status cannot be suspended or modified here.' });
    }

    const { subscriptionStatus, planSlug, extendTrialDays } = req.body as {
      subscriptionStatus?: string;
      planSlug?: string;
      extendTrialDays?: number;
    };

    const updates: Partial<typeof tenants.$inferInsert> = { updatedAt: new Date() };

    if (planSlug) {
      const [plan] = await db.select().from(subscriptionPlans).where(eq(subscriptionPlans.slug, planSlug)).limit(1);
      if (!plan) return res.status(400).json({ error: 'Invalid planSlug.' });
      updates.planSlug = plan.slug;
      updates.maxUsers = plan.maxUsers;
      updates.maxLeadsPerMonth = plan.maxLeadsPerMonth;
    }

    if (extendTrialDays && Number(extendTrialDays) > 0) {
      const base = target.trialEndsAt > new Date() ? target.trialEndsAt : new Date();
      updates.trialEndsAt = new Date(base.getTime() + Number(extendTrialDays) * 24 * 60 * 60 * 1000);
      updates.subscriptionStatus = 'trialing';
    } else if (subscriptionStatus && ['trialing', 'active', 'expired', 'suspended'].includes(subscriptionStatus)) {
      updates.subscriptionStatus = subscriptionStatus;
      if (subscriptionStatus === 'active' && !target.currentPeriodEnd) {
        const now = new Date();
        updates.currentPeriodStart = now;
        updates.currentPeriodEnd = new Date(now.getTime() + 30 * 24 * 60 * 60 * 1000);
      }
    }

    const [updated] = await db.update(tenants).set(updates).where(eq(tenants.id, targetId)).returning();

    await logAudit({
      tenantId: req.currentUser!.tenantId,
      userId: req.currentUser!.id,
      action: 'platform_tenant_updated',
      module: 'saas',
      entityType: 'tenant',
      entityId: targetId,
      newValues: updates as Record<string, unknown>,
      req,
    });

    return res.json({ tenant: updated });
  } catch (err) {
    console.error('Update platform tenant error:', err);
    return res.status(500).json({ error: 'Failed to update customer organization.' });
  }
});

export default router;
