import { Router } from 'express';
import bcrypt from 'bcryptjs';
import { and, asc, eq } from 'drizzle-orm';
import { db } from '../db/index.ts';
import {
  assignmentRules,
  departments,
  permissions,
  rolePermissions,
  roles,
  teams,
  userRoles,
  users,
} from '../db/schema.ts';
import {
  AuthRequest,
  enforceTenantSeatLimit,
  logAudit,
  requireActiveSubscription,
  requireAuth,
  requirePermission,
} from '../middleware/auth.ts';
import {
  getTenantEmailSecuritySettings,
  sendEmployeeWelcomeEmail,
} from '../services/mailerService.ts';

const router = Router();

// GET /api/users/directory — Active employees & org metadata for dropdowns (tenant-scoped)
router.get('/directory', requireAuth, async (req: AuthRequest, res) => {
  try {
    const tenantId = req.currentUser!.tenantId;
    const [allUsers, allRoles, allDepts, allTeams] = await Promise.all([
      db
        .select({
          id: users.id,
          employeeCode: users.employeeCode,
          fullName: users.fullName,
          email: users.email,
          phone: users.phone,
          roleId: users.roleId,
          departmentId: users.departmentId,
          teamId: users.teamId,
          managerId: users.managerId,
          createdById: users.createdById,
          isActive: users.isActive,
          dailyLeadLimit: users.dailyLeadLimit,
          weightage: users.weightage,
          assignedServices: users.assignedServices,
          assignedLocations: users.assignedLocations,
          monthlyTarget: users.monthlyTarget,
          lastLoginAt: users.lastLoginAt,
          createdAt: users.createdAt,
        })
        .from(users)
        .where(eq(users.tenantId, tenantId))
        .orderBy(asc(users.id)),
      db.select().from(roles).orderBy(asc(roles.id)),
      db.select().from(departments).where(eq(departments.tenantId, tenantId)).orderBy(asc(departments.name)),
      db.select().from(teams).where(eq(teams.tenantId, tenantId)).orderBy(asc(teams.name)),
    ]);

    const roleMap = new Map(allRoles.map((r) => [r.id, r]));
    const deptMap = new Map(allDepts.map((d) => [d.id, d.name]));
    const teamMap = new Map(allTeams.map((t) => [t.id, t.name]));
    const userNameMap = new Map(allUsers.map((u) => [u.id, u.fullName]));

    const employees = allUsers.map((u) => ({
      ...u,
      monthlyTarget: Number(u.monthlyTarget || 0),
      roleName: u.roleId ? roleMap.get(u.roleId)?.name || 'Unassigned' : 'Unassigned',
      roleSlug: u.roleId ? roleMap.get(u.roleId)?.slug || '' : '',
      departmentName: u.departmentId ? deptMap.get(u.departmentId) || null : null,
      teamName: u.teamId ? teamMap.get(u.teamId) || null : null,
      createdByName: u.createdById ? userNameMap.get(u.createdById) || null : 'Workspace Founder',
    }));

    return res.json({ employees, roles: allRoles, departments: allDepts, teams: allTeams });
  } catch (err) {
    console.error('Directory fetch error:', err);
    return res.status(500).json({ error: 'Failed to load employee directory.' });
  }
});

// POST /api/users — Create employee with individual credentials (STRICTLY Super Admin Only + Seat Limit)
router.post('/', requireAuth, requireActiveSubscription, async (req: AuthRequest, res) => {
  try {
    if (req.currentUser!.roleSlug !== 'super_admin') {
      return res.status(403).json({ error: 'Only Super Admin can create new user accounts.' });
    }

    const tenantId = req.currentUser!.tenantId;
    const seatCheck = await enforceTenantSeatLimit(tenantId);
    if (!seatCheck.allowed) {
      return res.status(403).json({ error: seatCheck.error, code: 'SEAT_LIMIT_REACHED' });
    }

    const body = req.body as {
      fullName?: string;
      email?: string;
      phone?: string;
      password?: string;
      roleId?: number;
      departmentId?: number | null;
      teamId?: number | null;
      managerId?: number | null;
      dailyLeadLimit?: number;
      weightage?: number;
      assignedServices?: string[];
      assignedLocations?: string[];
      monthlyTarget?: number;
    };

    if (!body.fullName || !body.email || !body.password || !body.roleId) {
      return res.status(400).json({ error: 'Full Name, Email, Password, and Role are required.' });
    }
    if (body.password.length < 8) {
      return res.status(400).json({ error: 'Password must be at least 8 characters.' });
    }

    const email = body.email.trim().toLowerCase();
    const [existing] = await db.select({ id: users.id }).from(users).where(eq(users.email, email)).limit(1);
    if (existing) {
      return res.status(409).json({ error: 'An employee with this email already exists.' });
    }

    const tenantUsers = await db.select({ id: users.id }).from(users).where(eq(users.tenantId, tenantId));
    const seq = String(tenantUsers.length + 1).padStart(3, '0');
    const candidateCode =
      tenantId === 1 && req.currentUser!.tenant.isPlatformOwner
        ? `DT-EMP-${seq}`
        : `ORG${tenantId}-EMP-${seq}`;
    const [codeConflict] = await db
      .select({ id: users.id })
      .from(users)
      .where(eq(users.employeeCode, candidateCode))
      .limit(1);
    const employeeCode = codeConflict ? `ORG${tenantId}-EMP-${Date.now().toString().slice(-4)}` : candidateCode;

    const passwordHash = await bcrypt.hash(body.password, 10);

    const [created] = await db
      .insert(users)
      .values({
        tenantId,
        employeeCode,
        fullName: body.fullName.trim(),
        email,
        phone: body.phone?.trim() || null,
        passwordHash,
        roleId: Number(body.roleId),
        departmentId: body.departmentId ? Number(body.departmentId) : null,
        teamId: body.teamId ? Number(body.teamId) : null,
        managerId: body.managerId ? Number(body.managerId) : null,
        createdById: req.currentUser!.id,
        isActive: true,
        dailyLeadLimit: Number(body.dailyLeadLimit) || 50,
        weightage: Number(body.weightage) || 10,
        assignedServices: body.assignedServices || [],
        assignedLocations: body.assignedLocations || [],
        monthlyTarget: String(Number(body.monthlyTarget) || 0),
      })
      .returning();

    await db.insert(userRoles).values({ userId: created.id, roleId: Number(body.roleId) }).onConflictDoNothing();

    await logAudit({
      tenantId,
      userId: req.currentUser!.id,
      action: 'employee_created',
      module: 'users',
      entityType: 'user',
      entityId: created.id,
      newValues: { email, fullName: created.fullName, roleId: body.roleId },
      req,
    });

    const [roleRow] = await db.select().from(roles).where(eq(roles.id, Number(body.roleId))).limit(1);
    const emailSettings = await getTenantEmailSecuritySettings(tenantId);
    let welcomeEmail: {
      attempted: boolean;
      status: string;
      toEmail: string;
      errorMessage: string | null;
    } = {
      attempted: false,
      status: 'skipped',
      toEmail: email,
      errorMessage: null,
    };

    if (emailSettings.sendWelcomeEmailOnEmployeeAdd) {
      const origin = `${req.protocol}://${req.get('host')}`;
      const mailRes = await sendEmployeeWelcomeEmail({
        tenantId,
        userId: created.id,
        fullName: created.fullName,
        email,
        employeeCode: created.employeeCode,
        roleName: roleRow?.name || 'Employee',
        companyName: req.currentUser!.tenant.companyName,
        portalUrl: process.env.APP_URL || origin,
      });
      welcomeEmail = {
        attempted: true,
        status: mailRes.status,
        toEmail: email,
        errorMessage: mailRes.errorMessage,
      };
    }

    return res.status(201).json({ employee: created, welcomeEmail });
  } catch (err) {
    console.error('Create employee error:', err);
    return res.status(500).json({ error: 'Failed to create employee.' });
  }
});

// PATCH /api/users/:id — Update employee details, role, active status, targets, password reset
router.patch('/:id', requireAuth, requireActiveSubscription, requirePermission('users:manage'), async (req: AuthRequest, res) => {
  try {
    const id = Number(req.params.id);
    const tenantId = req.currentUser!.tenantId;
    const [existing] = await db
      .select()
      .from(users)
      .where(and(eq(users.id, id), eq(users.tenantId, tenantId)))
      .limit(1);
    if (!existing) return res.status(404).json({ error: 'Employee not found.' });

    if (req.currentUser!.roleSlug !== 'super_admin') {
      if (existing.roleId) {
        const [targetRole] = await db.select().from(roles).where(eq(roles.id, existing.roleId)).limit(1);
        if (targetRole?.slug === 'super_admin') {
          return res.status(403).json({ error: 'Only Super Admin can modify a Super Admin account.' });
        }
      }
      if (req.body?.roleId !== undefined) {
        const [newRole] = await db.select().from(roles).where(eq(roles.id, Number(req.body.roleId))).limit(1);
        if (newRole?.slug === 'super_admin') {
          return res.status(403).json({ error: 'Only Super Admin can assign the Super Admin role.' });
        }
      }
    }

    const body = req.body as Record<string, unknown>;
    if (!existing.isActive && body.isActive === true) {
      const seatCheck = await enforceTenantSeatLimit(tenantId);
      if (!seatCheck.allowed) {
        return res.status(403).json({ error: seatCheck.error, code: 'SEAT_LIMIT_REACHED' });
      }
    }

    const updates: Record<string, unknown> = { updatedAt: new Date() };

    if (body.fullName !== undefined) updates.fullName = String(body.fullName).trim();
    if (body.phone !== undefined) updates.phone = body.phone ? String(body.phone).trim() : null;
    if (body.roleId !== undefined) updates.roleId = Number(body.roleId);
    if (body.departmentId !== undefined) updates.departmentId = body.departmentId ? Number(body.departmentId) : null;
    if (body.teamId !== undefined) updates.teamId = body.teamId ? Number(body.teamId) : null;
    if (body.managerId !== undefined) updates.managerId = body.managerId ? Number(body.managerId) : null;
    if (body.isActive !== undefined) updates.isActive = Boolean(body.isActive);
    if (body.dailyLeadLimit !== undefined) updates.dailyLeadLimit = Number(body.dailyLeadLimit) || 50;
    if (body.weightage !== undefined) updates.weightage = Number(body.weightage) || 10;
    if (body.assignedServices !== undefined) updates.assignedServices = body.assignedServices;
    if (body.assignedLocations !== undefined) updates.assignedLocations = body.assignedLocations;
    if (body.monthlyTarget !== undefined) updates.monthlyTarget = String(Number(body.monthlyTarget) || 0);
    if (body.newPassword && String(body.newPassword).length >= 8) {
      updates.passwordHash = await bcrypt.hash(String(body.newPassword), 10);
      updates.failedLoginAttempts = 0;
      updates.lockedUntil = null;
    }

    const [updated] = await db
      .update(users)
      .set(updates)
      .where(and(eq(users.id, id), eq(users.tenantId, tenantId)))
      .returning();

    await logAudit({
      tenantId,
      userId: req.currentUser!.id,
      action: 'employee_updated',
      module: 'users',
      entityType: 'user',
      entityId: id,
      oldValues: { isActive: existing.isActive, roleId: existing.roleId },
      newValues: { isActive: updated.isActive, roleId: updated.roleId },
      req,
    });

    return res.json({ employee: updated });
  } catch (err) {
    console.error('Update employee error:', err);
    return res.status(500).json({ error: 'Failed to update employee.' });
  }
});

// DELETE /api/users/:id — Super Admin only (tenant-scoped)
router.delete('/:id', requireAuth, requireActiveSubscription, async (req: AuthRequest, res) => {
  try {
    if (req.currentUser!.roleSlug !== 'super_admin') {
      return res.status(403).json({ error: 'Only Super Admin can permanently delete user accounts.' });
    }
    const id = Number(req.params.id);
    const tenantId = req.currentUser!.tenantId;
    if (id === req.currentUser!.id) {
      return res.status(400).json({ error: 'You cannot delete your own active account.' });
    }
    await db.delete(users).where(and(eq(users.id, id), eq(users.tenantId, tenantId)));
    await logAudit({
      tenantId,
      userId: req.currentUser!.id,
      action: 'employee_deleted',
      module: 'users',
      entityType: 'user',
      entityId: id,
      req,
    });
    return res.json({ success: true });
  } catch (err) {
    console.error('Delete user error:', err);
    return res.status(500).json({ error: 'Failed to delete user.' });
  }
});

// Roles & Permissions Matrix (Platform Owner Super Admin only for global mutation, read allowed for users:manage)
router.get('/roles/matrix', requireAuth, requirePermission('users:manage'), async (_req: AuthRequest, res) => {
  try {
    const [allRoles, allPerms, mappings] = await Promise.all([
      db.select().from(roles).orderBy(asc(roles.id)),
      db.select().from(permissions).orderBy(asc(permissions.id)),
      db.select().from(rolePermissions),
    ]);
    return res.json({ roles: allRoles, permissions: allPerms, rolePermissions: mappings });
  } catch (err) {
    console.error('Role matrix error:', err);
    return res.status(500).json({ error: 'Failed to load role matrix.' });
  }
});

router.put('/roles/:roleId/permissions', requireAuth, async (req: AuthRequest, res) => {
  try {
    if (req.currentUser!.roleSlug !== 'super_admin' || !req.currentUser!.tenant.isPlatformOwner) {
      return res.status(403).json({ error: 'Only Platform Super Admin can modify global role permissions.' });
    }
    const roleId = Number(req.params.roleId);
    const { permissionIds } = req.body as { permissionIds: number[] };

    await db.delete(rolePermissions).where(eq(rolePermissions.roleId, roleId));
    for (const permId of permissionIds || []) {
      await db.insert(rolePermissions).values({ roleId, permissionId: permId }).onConflictDoNothing();
    }

    await logAudit({
      tenantId: req.currentUser!.tenantId,
      userId: req.currentUser!.id,
      action: 'role_permissions_updated',
      module: 'users',
      entityType: 'role',
      entityId: roleId,
      newValues: { permissionCount: (permissionIds || []).length },
      req,
    });

    return res.json({ success: true });
  } catch (err) {
    console.error('Update role permissions error:', err);
    return res.status(500).json({ error: 'Failed to update role permissions.' });
  }
});

// Departments & Teams Management (tenant-scoped)
router.post('/departments', requireAuth, requireActiveSubscription, requirePermission('users:manage'), async (req: AuthRequest, res) => {
  try {
    const { name, code, description } = req.body as { name?: string; code?: string; description?: string };
    if (!name || !code) return res.status(400).json({ error: 'Department name and code required.' });
    const [dept] = await db
      .insert(departments)
      .values({
        tenantId: req.currentUser!.tenantId,
        name: name.trim(),
        code: code.trim().toUpperCase(),
        description: description || null,
      })
      .returning();
    return res.status(201).json({ department: dept });
  } catch (err) {
    console.error('Create dept error:', err);
    return res.status(500).json({ error: 'Failed to create department.' });
  }
});

router.post('/teams', requireAuth, requireActiveSubscription, requirePermission('users:manage'), async (req: AuthRequest, res) => {
  try {
    const { name, departmentId, leaderId } = req.body as {
      name?: string;
      departmentId?: number | null;
      leaderId?: number | null;
    };
    if (!name) return res.status(400).json({ error: 'Team name required.' });
    const [team] = await db
      .insert(teams)
      .values({
        tenantId: req.currentUser!.tenantId,
        name: name.trim(),
        departmentId: departmentId ? Number(departmentId) : null,
        leaderId: leaderId ? Number(leaderId) : null,
      })
      .returning();
    return res.status(201).json({ team });
  } catch (err) {
    console.error('Create team error:', err);
    return res.status(500).json({ error: 'Failed to create team.' });
  }
});

// Assignment Rules Configuration (tenant-scoped)
router.get('/assignment-rules', requireAuth, async (req: AuthRequest, res) => {
  try {
    const rules = await db
      .select()
      .from(assignmentRules)
      .where(eq(assignmentRules.tenantId, req.currentUser!.tenantId))
      .orderBy(asc(assignmentRules.priority));
    return res.json({ rules });
  } catch (err) {
    console.error('Get assignment rules error:', err);
    return res.status(500).json({ error: 'Failed to load assignment rules.' });
  }
});

router.post('/assignment-rules', requireAuth, requireActiveSubscription, requirePermission('settings:manage'), async (req: AuthRequest, res) => {
  try {
    const tenantId = req.currentUser!.tenantId;
    const { name, method, priority = 1, isActive = true, configJson = {} } = req.body as {
      name?: string;
      method?: string;
      priority?: number;
      isActive?: boolean;
      configJson?: Record<string, unknown>;
    };
    if (!name || !method) return res.status(400).json({ error: 'Rule name and method are required.' });

    if (isActive) {
      await db.update(assignmentRules).set({ isActive: false }).where(eq(assignmentRules.tenantId, tenantId));
    }

    const [created] = await db
      .insert(assignmentRules)
      .values({ tenantId, name, method, priority, isActive, configJson })
      .returning();

    await logAudit({
      tenantId,
      userId: req.currentUser!.id,
      action: 'assignment_rule_created',
      module: 'assignment',
      entityType: 'assignment_rule',
      entityId: created.id,
      newValues: { name, method, isActive },
      req,
    });

    return res.status(201).json({ rule: created });
  } catch (err) {
    console.error('Create assignment rule error:', err);
    return res.status(500).json({ error: 'Failed to create assignment rule.' });
  }
});

router.patch('/assignment-rules/:id', requireAuth, requireActiveSubscription, requirePermission('settings:manage'), async (req: AuthRequest, res) => {
  try {
    const id = Number(req.params.id);
    const tenantId = req.currentUser!.tenantId;
    const { isActive, priority, configJson, method, name } = req.body as Record<string, unknown>;
    if (isActive === true) {
      await db.update(assignmentRules).set({ isActive: false }).where(eq(assignmentRules.tenantId, tenantId));
    }
    const updates: Record<string, unknown> = { updatedAt: new Date() };
    if (isActive !== undefined) updates.isActive = Boolean(isActive);
    if (priority !== undefined) updates.priority = Number(priority);
    if (configJson !== undefined) updates.configJson = configJson;
    if (method !== undefined) updates.method = method;
    if (name !== undefined) updates.name = name;

    const [updated] = await db
      .update(assignmentRules)
      .set(updates)
      .where(and(eq(assignmentRules.id, id), eq(assignmentRules.tenantId, tenantId)))
      .returning();

    if (!updated) return res.status(404).json({ error: 'Assignment rule not found.' });
    return res.json({ rule: updated });
  } catch (err) {
    console.error('Update assignment rule error:', err);
    return res.status(500).json({ error: 'Failed to update assignment rule.' });
  }
});

export default router;
