import crypto from 'node:crypto';
import { Router } from 'express';
import bcrypt from 'bcryptjs';
import jwt from 'jsonwebtoken';
import { and, eq, isNull } from 'drizzle-orm';
import { db } from '../db/index.ts';
import { ensureSystemDefaults } from '../db/seedDefaults.ts';
import { permissions, rolePermissions, roles, systemSettings, userSessions, users } from '../db/schema.ts';
import {
  getJwtSecret,
  sha256,
  signAccessToken,
  signRefreshToken,
  verifyRefreshToken,
} from '../lib/crypto.ts';
import {
  getTenantEmailSecuritySettings,
  getTenantSmtpConfig,
  sendLoginConfirmationEmail,
  sendLoginVerificationCodeEmail,
} from '../services/mailerService.ts';
import { adminAuth } from '../lib/firebase-admin.ts';
import {
  assertUserCreatedBySuperAdmin,
  AuthRequest,
  getOrSyncFirebaseUser,
  logAudit,
  requireAuth,
  resolveTenantContext,
  UserNotProvisionedError,
} from '../middleware/auth.ts';

const router = Router();

export async function getUserProfilePayload(userRow: typeof users.$inferSelect) {
  let roleSlug = 'sales_executive';
  let roleName = 'Sales Executive';
  let permCodes: string[] = [];

  if (userRow.roleId) {
    const [roleRow] = await db.select().from(roles).where(eq(roles.id, userRow.roleId)).limit(1);
    if (roleRow) {
      roleSlug = roleRow.slug;
      roleName = roleRow.name;
      const rp = await db
        .select({ code: permissions.code })
        .from(rolePermissions)
        .innerJoin(permissions, eq(rolePermissions.permissionId, permissions.id))
        .where(eq(rolePermissions.roleId, roleRow.id));
      permCodes = rp.map((r) => r.code);
    }
  }

  const tenant = await resolveTenantContext(userRow.tenantId);

  return {
    id: userRow.id,
    tenantId: tenant.id,
    tenant,
    employeeCode: userRow.employeeCode,
    fullName: userRow.fullName,
    email: userRow.email,
    phone: userRow.phone,
    roleId: userRow.roleId,
    roleName,
    roleSlug,
    departmentId: userRow.departmentId,
    teamId: userRow.teamId,
    isActive: userRow.isActive,
    permissions: permCodes,
  };
}

function maskEmailAddress(email: string): string {
  const [local, domain] = email.split('@');
  if (!domain) return '***';
  const head = local.slice(0, 2);
  return `${head}${'*'.repeat(Math.max(2, local.length - 2))}@${domain}`;
}

interface LoginOtpChallengeRecord {
  challengeId: string;
  otpHash: string;
  expiresAt: number;
  attempts: number;
}

function timingSafeHexEquals(aHex: string, bHex: string): boolean {
  const a = Buffer.from(aHex, 'hex');
  const b = Buffer.from(bHex, 'hex');
  if (a.length !== b.length || a.length === 0) return false;
  return crypto.timingSafeEqual(a, b);
}

async function issueLoginSessionTokens(
  user: typeof users.$inferSelect,
  req: any
) {
  const profile = await getUserProfilePayload(user);
  const accessToken = signAccessToken({
    sub: user.id,
    email: user.email,
    roleSlug: profile.roleSlug,
  });

  const expiresAt = new Date(Date.now() + 7 * 24 * 60 * 60 * 1000);
  const [session] = await db
    .insert(userSessions)
    .values({
      userId: user.id,
      refreshTokenHash: 'pending',
      userAgent: req.headers['user-agent'] || null,
      ipAddress: req.ip || null,
      expiresAt,
    })
    .returning();

  const refreshToken = signRefreshToken({ sub: user.id, sessionId: session.id });
  await db
    .update(userSessions)
    .set({ refreshTokenHash: sha256(refreshToken) })
    .where(eq(userSessions.id, session.id));

  await db
    .update(users)
    .set({ failedLoginAttempts: 0, lockedUntil: null, lastLoginAt: new Date(), updatedAt: new Date() })
    .where(eq(users.id, user.id));

  return { accessToken, refreshToken, profile };
}

// POST /api/auth/login — Employee Credential Login (bcrypt + optional Email OTP + JWT + Refresh Token Rotation)
router.post('/login', async (req, res) => {
  try {
    await ensureSystemDefaults();
    const { email, password } = req.body as { email?: string; password?: string };
    if (!email || !password) {
      return res.status(400).json({ error: 'Email and password are required.' });
    }

    const normalizedEmail = email.trim().toLowerCase();
    const [user] = await db.select().from(users).where(eq(users.email, normalizedEmail)).limit(1);

    if (!user || !user.passwordHash) {
      return res.status(401).json({ error: 'Invalid email or password.' });
    }

    if (!(await assertUserCreatedBySuperAdmin(user))) {
      return res.status(403).json({
        error: 'Access denied. Login is only permitted for user accounts created by a Super Admin.',
      });
    }

    if (!user.isActive) {
      return res.status(403).json({ error: 'Your account has been deactivated by an administrator.' });
    }

    if (user.lockedUntil && user.lockedUntil > new Date()) {
      const minsLeft = Math.ceil((user.lockedUntil.getTime() - Date.now()) / 60000);
      return res.status(429).json({ error: `Account temporarily locked due to failed attempts. Try again in ${minsLeft} minute(s).` });
    }

    const passwordValid = await bcrypt.compare(password, user.passwordHash);
    if (!passwordValid) {
      const attempts = (user.failedLoginAttempts || 0) + 1;
      const lockDate = attempts >= 5 ? new Date(Date.now() + 15 * 60 * 1000) : null;
      await db
        .update(users)
        .set({ failedLoginAttempts: attempts, lockedUntil: lockDate, updatedAt: new Date() })
        .where(eq(users.id, user.id));

      await logAudit({
        tenantId: user.tenantId,
        userId: user.id,
        action: 'login_failed',
        module: 'auth',
        entityType: 'user',
        entityId: user.id,
        newValues: { attempts, locked: Boolean(lockDate) },
        req,
      });

      return res.status(401).json({
        error: lockDate
          ? 'Too many failed attempts. Account locked for 15 minutes.'
          : 'Invalid email or password.',
      });
    }

    const profile = await getUserProfilePayload(user);
    const [smtp, emailSettings] = await Promise.all([
      getTenantSmtpConfig(profile.tenantId),
      getTenantEmailSecuritySettings(profile.tenantId),
    ]);

    if (emailSettings.requireLoginVerificationCode && smtp.configured) {
      const otpCode = String(crypto.randomInt(100000, 1000000));
      const challengeId = crypto.randomUUID();
      const otpRecord: LoginOtpChallengeRecord = {
        challengeId,
        otpHash: sha256(`${challengeId}:${otpCode}`),
        expiresAt: Date.now() + 10 * 60 * 1000,
        attempts: 0,
      };
      const otpKey = `login_otp_${user.id}`;

      await db
        .insert(systemSettings)
        .values({
          tenantId: profile.tenantId,
          key: otpKey,
          category: 'auth_otp',
          valueJson: otpRecord as unknown as Record<string, unknown>,
          description: 'Single-use login verification challenge',
          updatedById: user.id,
        })
        .onConflictDoUpdate({
          target: [systemSettings.tenantId, systemSettings.key],
          set: {
            valueJson: otpRecord as unknown as Record<string, unknown>,
            updatedById: user.id,
            updatedAt: new Date(),
          },
        });

      const mailRes = await sendLoginVerificationCodeEmail({
        tenantId: profile.tenantId,
        userId: user.id,
        fullName: user.fullName,
        email: user.email,
        companyName: profile.tenant.companyName,
        otpCode,
        ipAddress: req.ip || null,
        userAgent: String(req.headers['user-agent'] || ''),
      });

      if (mailRes.status !== 'sent') {
        await db
          .delete(systemSettings)
          .where(and(eq(systemSettings.tenantId, profile.tenantId), eq(systemSettings.key, otpKey)));
        await logAudit({
          tenantId: profile.tenantId,
          userId: user.id,
          action: 'login_otp_delivery_failed',
          module: 'auth',
          entityType: 'user',
          entityId: user.id,
          newValues: { error: mailRes.errorMessage },
          req,
        });
        return res.status(503).json({
          error: `Unable to send verification code email (${mailRes.errorMessage || 'SMTP error'}). Contact your administrator.`,
        });
      }

      const challengeToken = jwt.sign(
        { sub: user.id, tenantId: profile.tenantId, challengeId, type: 'login_otp' },
        getJwtSecret(),
        { expiresIn: '10m' }
      );

      await logAudit({
        tenantId: profile.tenantId,
        userId: user.id,
        action: 'login_otp_sent',
        module: 'auth',
        entityType: 'user',
        entityId: user.id,
        req,
      });

      return res.json({
        requiresVerification: true,
        challengeToken,
        emailMasked: maskEmailAddress(user.email),
        expiresInSeconds: 600,
      });
    }

    const { accessToken, refreshToken, profile: issuedProfile } = await issueLoginSessionTokens(user, req);

    await logAudit({
      tenantId: issuedProfile.tenantId,
      userId: user.id,
      action: 'login_success',
      module: 'auth',
      entityType: 'user',
      entityId: user.id,
      newValues: { verificationSkippedReason: !smtp.configured ? 'smtp_not_configured' : 'disabled_by_policy' },
      req,
    });

    if (smtp.configured && emailSettings.sendLoginConfirmationAlert) {
      void sendLoginConfirmationEmail({
        tenantId: issuedProfile.tenantId,
        userId: user.id,
        fullName: user.fullName,
        email: user.email,
        companyName: issuedProfile.tenant.companyName,
        ipAddress: req.ip || null,
        userAgent: String(req.headers['user-agent'] || ''),
        method: 'password',
      }).catch(() => {});
    }

    return res.json({
      accessToken,
      refreshToken,
      user: issuedProfile,
    });
  } catch (err) {
    console.error('Login error:', err);
    return res.status(500).json({ error: 'Login failed due to server error.' });
  }
});

// POST /api/auth/verify-login-code — Verify 6-digit email OTP code and issue session tokens
router.post('/verify-login-code', async (req, res) => {
  try {
    const { challengeToken, code } = req.body as { challengeToken?: string; code?: string };
    const cleanCode = String(code || '').trim();
    if (!challengeToken || !cleanCode) {
      return res.status(400).json({ error: 'Verification challenge token and 6-digit code are required.' });
    }

    let decoded: { sub: number; tenantId: number; challengeId: string; type: string };
    try {
      decoded = jwt.verify(challengeToken, getJwtSecret()) as unknown as {
        sub: number;
        tenantId: number;
        challengeId: string;
        type: string;
      };
    } catch {
      return res.status(401).json({ error: 'Verification session expired. Please sign in again.' });
    }

    if (decoded.type !== 'login_otp' || !decoded.sub || !decoded.challengeId) {
      return res.status(401).json({ error: 'Invalid verification token.' });
    }

    const [user] = await db.select().from(users).where(eq(users.id, decoded.sub)).limit(1);
    if (!user || !user.isActive || !(await assertUserCreatedBySuperAdmin(user))) {
      return res.status(403).json({ error: 'Account inactive or unauthorized.' });
    }

    const otpKey = `login_otp_${user.id}`;
    const [otpRow] = await db
      .select()
      .from(systemSettings)
      .where(and(eq(systemSettings.tenantId, user.tenantId!), eq(systemSettings.key, otpKey)))
      .limit(1);

    const stored = otpRow?.valueJson as unknown as LoginOtpChallengeRecord | undefined;
    if (!stored || stored.challengeId !== decoded.challengeId || Date.now() > stored.expiresAt) {
      return res.status(401).json({ error: 'Verification code has expired or already been used. Please sign in again.' });
    }

    if (stored.attempts >= 5) {
      await db
        .delete(systemSettings)
        .where(and(eq(systemSettings.tenantId, user.tenantId!), eq(systemSettings.key, otpKey)));
      return res.status(429).json({ error: 'Too many invalid verification attempts. Please sign in again.' });
    }

    const candidateHash = sha256(`${decoded.challengeId}:${cleanCode}`);
    if (!timingSafeHexEquals(candidateHash, stored.otpHash)) {
      const nextAttempts = stored.attempts + 1;
      if (nextAttempts >= 5) {
        await db
          .delete(systemSettings)
          .where(and(eq(systemSettings.tenantId, user.tenantId!), eq(systemSettings.key, otpKey)));
        return res.status(429).json({ error: 'Too many invalid verification attempts. Please sign in again.' });
      }
      await db
        .update(systemSettings)
        .set({
          valueJson: { ...stored, attempts: nextAttempts } as unknown as Record<string, unknown>,
          updatedAt: new Date(),
        })
        .where(eq(systemSettings.id, otpRow!.id));

      return res.status(401).json({
        error: `Invalid verification code. ${5 - nextAttempts} attempt(s) remaining.`,
      });
    }

    // Consume OTP immediately (single-use)
    await db
      .delete(systemSettings)
      .where(and(eq(systemSettings.tenantId, user.tenantId!), eq(systemSettings.key, otpKey)));

    const { accessToken, refreshToken, profile } = await issueLoginSessionTokens(user, req);

    await logAudit({
      tenantId: profile.tenantId,
      userId: user.id,
      action: 'login_verified_success',
      module: 'auth',
      entityType: 'user',
      entityId: user.id,
      req,
    });

    const emailSettings = await getTenantEmailSecuritySettings(profile.tenantId);
    if (emailSettings.sendLoginConfirmationAlert) {
      void sendLoginConfirmationEmail({
        tenantId: profile.tenantId,
        userId: user.id,
        fullName: user.fullName,
        email: user.email,
        companyName: profile.tenant.companyName,
        ipAddress: req.ip || null,
        userAgent: String(req.headers['user-agent'] || ''),
        method: 'password_otp',
      }).catch(() => {});
    }

    return res.json({
      accessToken,
      refreshToken,
      user: profile,
    });
  } catch (err) {
    console.error('Verify login code error:', err);
    return res.status(500).json({ error: 'Verification failed due to server error.' });
  }
});

// POST /api/auth/resend-login-code — Issue a fresh 6-digit login verification code
router.post('/resend-login-code', async (req, res) => {
  try {
    const { challengeToken } = req.body as { challengeToken?: string };
    if (!challengeToken) {
      return res.status(400).json({ error: 'Verification session token is required.' });
    }

    let decoded: { sub: number; tenantId: number; challengeId: string; type: string };
    try {
      decoded = jwt.verify(challengeToken, getJwtSecret()) as unknown as {
        sub: number;
        tenantId: number;
        challengeId: string;
        type: string;
      };
    } catch {
      return res.status(401).json({ error: 'Verification session expired. Please sign in again.' });
    }

    if (decoded.type !== 'login_otp' || !decoded.sub) {
      return res.status(401).json({ error: 'Invalid verification token.' });
    }

    const [user] = await db.select().from(users).where(eq(users.id, decoded.sub)).limit(1);
    if (!user || !user.isActive) {
      return res.status(403).json({ error: 'Account inactive or not found.' });
    }

    const profile = await getUserProfilePayload(user);
    const otpCode = String(crypto.randomInt(100000, 1000000));
    const newChallengeId = crypto.randomUUID();
    const otpRecord: LoginOtpChallengeRecord = {
      challengeId: newChallengeId,
      otpHash: sha256(`${newChallengeId}:${otpCode}`),
      expiresAt: Date.now() + 10 * 60 * 1000,
      attempts: 0,
    };
    const otpKey = `login_otp_${user.id}`;

    await db
      .insert(systemSettings)
      .values({
        tenantId: profile.tenantId,
        key: otpKey,
        category: 'auth_otp',
        valueJson: otpRecord as unknown as Record<string, unknown>,
        description: 'Single-use login verification challenge',
        updatedById: user.id,
      })
      .onConflictDoUpdate({
        target: [systemSettings.tenantId, systemSettings.key],
        set: {
          valueJson: otpRecord as unknown as Record<string, unknown>,
          updatedById: user.id,
          updatedAt: new Date(),
        },
      });

    const mailRes = await sendLoginVerificationCodeEmail({
      tenantId: profile.tenantId,
      userId: user.id,
      fullName: user.fullName,
      email: user.email,
      companyName: profile.tenant.companyName,
      otpCode,
      ipAddress: req.ip || null,
      userAgent: String(req.headers['user-agent'] || ''),
    });

    if (mailRes.status !== 'sent') {
      return res.status(503).json({ error: mailRes.errorMessage || 'Failed to resend verification email.' });
    }

    const newChallengeToken = jwt.sign(
      { sub: user.id, tenantId: profile.tenantId, challengeId: newChallengeId, type: 'login_otp' },
      getJwtSecret(),
      { expiresIn: '10m' }
    );

    return res.json({
      challengeToken: newChallengeToken,
      emailMasked: maskEmailAddress(user.email),
      expiresInSeconds: 600,
    });
  } catch (err) {
    console.error('Resend login code error:', err);
    return res.status(500).json({ error: 'Failed to resend verification code.' });
  }
});

// POST /api/auth/firebase — Verify Google Sign-In ID Token and sync Cloud SQL user
router.post('/firebase', async (req, res) => {
  try {
    await ensureSystemDefaults();
    const { idToken } = req.body as { idToken?: string };
    if (!idToken) {
      return res.status(400).json({ error: 'Firebase idToken is required.' });
    }

    const decoded = await adminAuth.verifyIdToken(idToken);
    if (!decoded.email) {
      return res.status(400).json({ error: 'Google account has no email address.' });
    }

    const userRow = await getOrSyncFirebaseUser(decoded.uid, decoded.email);
    if (!userRow.isActive) {
      return res.status(403).json({ error: 'Account deactivated. Contact your administrator.' });
    }

    const profile = await getUserProfilePayload(userRow);
    await logAudit({
      tenantId: profile.tenantId,
      userId: userRow.id,
      action: 'firebase_login',
      module: 'auth',
      entityType: 'user',
      entityId: userRow.id,
      req,
    });

    const [smtp, emailSettings] = await Promise.all([
      getTenantSmtpConfig(profile.tenantId),
      getTenantEmailSecuritySettings(profile.tenantId),
    ]);
    if (smtp.configured && emailSettings.sendLoginConfirmationAlert) {
      void sendLoginConfirmationEmail({
        tenantId: profile.tenantId,
        userId: userRow.id,
        fullName: userRow.fullName,
        email: userRow.email,
        companyName: profile.tenant.companyName,
        ipAddress: req.ip || null,
        userAgent: String(req.headers['user-agent'] || ''),
        method: 'google_sso',
      }).catch(() => {});
    }

    return res.json({ user: profile });
  } catch (err) {
    if (err instanceof UserNotProvisionedError) {
      return res.status(403).json({ error: err.message });
    }
    console.error('Firebase auth sync error:', err);
    return res.status(401).json({ error: 'Invalid Firebase authentication token.' });
  }
});

// POST /api/auth/refresh — Rotate Refresh Token and Issue New Access Token
router.post('/refresh', async (req, res) => {
  try {
    const { refreshToken } = req.body as { refreshToken?: string };
    if (!refreshToken) {
      return res.status(400).json({ error: 'Refresh token is required.' });
    }

    const payload = verifyRefreshToken(refreshToken);
    const tokenHash = sha256(refreshToken);

    const [session] = await db
      .select()
      .from(userSessions)
      .where(
        and(
          eq(userSessions.id, payload.sessionId),
          eq(userSessions.userId, payload.sub),
          eq(userSessions.refreshTokenHash, tokenHash),
          isNull(userSessions.revokedAt)
        )
      )
      .limit(1);

    if (!session || session.expiresAt < new Date()) {
      return res.status(401).json({ error: 'Refresh session expired or revoked.' });
    }

    const [user] = await db.select().from(users).where(eq(users.id, payload.sub)).limit(1);
    if (!user || !user.isActive || !(await assertUserCreatedBySuperAdmin(user))) {
      return res.status(403).json({ error: 'User account inactive or unauthorized.' });
    }

    // Revoke old session and create rotated replacement
    await db
      .update(userSessions)
      .set({ revokedAt: new Date() })
      .where(eq(userSessions.id, session.id));

    const profile = await getUserProfilePayload(user);
    const newAccessToken = signAccessToken({
      sub: user.id,
      email: user.email,
      roleSlug: profile.roleSlug,
    });

    const newExpiresAt = new Date(Date.now() + 7 * 24 * 60 * 60 * 1000);
    const [newSession] = await db
      .insert(userSessions)
      .values({
        userId: user.id,
        refreshTokenHash: 'pending',
        userAgent: req.headers['user-agent'] || null,
        ipAddress: req.ip || null,
        expiresAt: newExpiresAt,
      })
      .returning();

    const newRefreshToken = signRefreshToken({ sub: user.id, sessionId: newSession.id });
    await db
      .update(userSessions)
      .set({ refreshTokenHash: sha256(newRefreshToken) })
      .where(eq(userSessions.id, newSession.id));

    return res.json({
      accessToken: newAccessToken,
      refreshToken: newRefreshToken,
      user: profile,
    });
  } catch {
    return res.status(401).json({ error: 'Invalid refresh token.' });
  }
});

// POST /api/auth/logout
router.post('/logout', requireAuth, async (req: AuthRequest, res) => {
  try {
    const { refreshToken } = req.body as { refreshToken?: string };
    if (refreshToken) {
      await db
        .update(userSessions)
        .set({ revokedAt: new Date() })
        .where(eq(userSessions.refreshTokenHash, sha256(refreshToken)));
    }
    await logAudit({
      userId: req.currentUser?.id,
      action: 'logout',
      module: 'auth',
      req,
    });
    return res.json({ success: true });
  } catch (err) {
    console.error('Logout error:', err);
    return res.status(500).json({ error: 'Logout failed.' });
  }
});

// GET /api/auth/me
router.get('/me', requireAuth, async (req: AuthRequest, res) => {
  return res.json({ user: req.currentUser });
});

// POST /api/auth/change-password
router.post('/change-password', requireAuth, async (req: AuthRequest, res) => {
  try {
    const { currentPassword, newPassword } = req.body as { currentPassword?: string; newPassword?: string };
    if (!newPassword || newPassword.length < 8) {
      return res.status(400).json({ error: 'New password must be at least 8 characters.' });
    }

    const [user] = await db.select().from(users).where(eq(users.id, req.currentUser!.id)).limit(1);
    if (!user) return res.status(404).json({ error: 'User not found.' });

    if (user.passwordHash) {
      if (!currentPassword) {
        return res.status(400).json({ error: 'Current password is required.' });
      }
      const valid = await bcrypt.compare(currentPassword, user.passwordHash);
      if (!valid) {
        return res.status(400).json({ error: 'Current password is incorrect.' });
      }
    }

    const newHash = await bcrypt.hash(newPassword, 10);
    await db
      .update(users)
      .set({ passwordHash: newHash, updatedAt: new Date() })
      .where(eq(users.id, user.id));

    await logAudit({
      userId: user.id,
      action: 'password_changed',
      module: 'auth',
      entityType: 'user',
      entityId: user.id,
      req,
    });

    return res.json({ success: true });
  } catch (err) {
    console.error('Change password error:', err);
    return res.status(500).json({ error: 'Failed to update password.' });
  }
});

export default router;
