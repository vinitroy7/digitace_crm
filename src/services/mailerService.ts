import nodemailer from 'nodemailer';
import { and, eq } from 'drizzle-orm';
import { db } from '../db/index.ts';
import { emailLogs, integrations, systemSettings, tenants } from '../db/schema.ts';
import { decryptSecret } from '../lib/crypto.ts';
import { PdfBillingDocument, PdfBillingProfile } from './billingPdfService.ts';

export interface ResolvedSmtpConfig {
  configured: boolean;
  source: 'tenant' | 'env' | 'none';
  host: string;
  port: number;
  secure: boolean;
  user: string;
  pass: string;
  from: string;
  fromName: string;
}

export interface EmailSecuritySettings {
  sendWelcomeEmailOnEmployeeAdd: boolean;
  requireLoginVerificationCode: boolean;
  sendLoginConfirmationAlert: boolean;
}

export const DEFAULT_EMAIL_SECURITY_SETTINGS: EmailSecuritySettings = {
  sendWelcomeEmailOnEmployeeAdd: true,
  requireLoginVerificationCode: true,
  sendLoginConfirmationAlert: true,
};

function unwrapSmtpPass(raw: string | undefined): string {
  if (!raw) return '';
  const parts = raw.split(':');
  if (parts.length === 3 && /^[0-9a-f]+$/i.test(parts[0]) && /^[0-9a-f]+$/i.test(parts[1])) {
    const dec = decryptSecret(raw);
    if (dec) return dec;
  }
  return raw;
}

export async function getTenantSmtpConfig(tenantId: number): Promise<ResolvedSmtpConfig> {
  const [row] = await db
    .select()
    .from(integrations)
    .where(and(eq(integrations.tenantId, tenantId), eq(integrations.platform, 'smtp_email')))
    .limit(1);

  const cfg = (row?.configJson || {}) as Record<string, string>;
  const pass = unwrapSmtpPass(cfg.smtpPass);
  if (cfg.smtpHost && cfg.smtpUser && pass) {
    const port = Number(cfg.smtpPort || 587) || 587;
    return {
      configured: true,
      source: 'tenant',
      host: cfg.smtpHost.trim(),
      port,
      secure: port === 465 || cfg.smtpSecure === 'true',
      user: cfg.smtpUser.trim(),
      pass,
      from: (cfg.smtpFrom || cfg.smtpUser).trim(),
      fromName: (cfg.smtpFromName || '').trim(),
    };
  }

  if (process.env.SMTP_HOST && process.env.SMTP_USER && process.env.SMTP_PASS) {
    const port = Number(process.env.SMTP_PORT || 587) || 587;
    return {
      configured: true,
      source: 'env',
      host: process.env.SMTP_HOST.trim(),
      port,
      secure: port === 465,
      user: process.env.SMTP_USER.trim(),
      pass: process.env.SMTP_PASS,
      from: (process.env.SMTP_FROM || process.env.SMTP_USER).trim(),
      fromName: (process.env.SMTP_FROM_NAME || '').trim(),
    };
  }

  return {
    configured: false,
    source: 'none',
    host: cfg.smtpHost || '',
    port: Number(cfg.smtpPort || 587) || 587,
    secure: false,
    user: cfg.smtpUser || '',
    pass: '',
    from: cfg.smtpFrom || process.env.SMTP_FROM || '',
    fromName: (cfg.smtpFromName || '').trim(),
  };
}

export async function getTenantEmailSecuritySettings(tenantId: number): Promise<EmailSecuritySettings> {
  const [row] = await db
    .select()
    .from(systemSettings)
    .where(and(eq(systemSettings.tenantId, tenantId), eq(systemSettings.key, 'email_security_settings')))
    .limit(1);

  if (row && row.valueJson && typeof row.valueJson === 'object') {
    const v = row.valueJson as Record<string, unknown>;
    return {
      sendWelcomeEmailOnEmployeeAdd:
        v.sendWelcomeEmailOnEmployeeAdd !== undefined
          ? Boolean(v.sendWelcomeEmailOnEmployeeAdd)
          : DEFAULT_EMAIL_SECURITY_SETTINGS.sendWelcomeEmailOnEmployeeAdd,
      requireLoginVerificationCode:
        v.requireLoginVerificationCode !== undefined
          ? Boolean(v.requireLoginVerificationCode)
          : DEFAULT_EMAIL_SECURITY_SETTINGS.requireLoginVerificationCode,
      sendLoginConfirmationAlert:
        v.sendLoginConfirmationAlert !== undefined
          ? Boolean(v.sendLoginConfirmationAlert)
          : DEFAULT_EMAIL_SECURITY_SETTINGS.sendLoginConfirmationAlert,
    };
  }
  return { ...DEFAULT_EMAIL_SECURITY_SETTINGS };
}

export async function saveTenantEmailSecuritySettings(
  tenantId: number,
  updatedById: number,
  patch: Partial<EmailSecuritySettings>
): Promise<EmailSecuritySettings> {
  const current = await getTenantEmailSecuritySettings(tenantId);
  const next: EmailSecuritySettings = {
    sendWelcomeEmailOnEmployeeAdd:
      patch.sendWelcomeEmailOnEmployeeAdd !== undefined
        ? Boolean(patch.sendWelcomeEmailOnEmployeeAdd)
        : current.sendWelcomeEmailOnEmployeeAdd,
    requireLoginVerificationCode:
      patch.requireLoginVerificationCode !== undefined
        ? Boolean(patch.requireLoginVerificationCode)
        : current.requireLoginVerificationCode,
    sendLoginConfirmationAlert:
      patch.sendLoginConfirmationAlert !== undefined
        ? Boolean(patch.sendLoginConfirmationAlert)
        : current.sendLoginConfirmationAlert,
  };

  await db
    .insert(systemSettings)
    .values({
      tenantId,
      key: 'email_security_settings',
      category: 'email',
      valueJson: next as unknown as Record<string, unknown>,
      description: 'Email automation & login OTP verification settings',
      updatedById,
    })
    .onConflictDoUpdate({
      target: [systemSettings.tenantId, systemSettings.key],
      set: {
        valueJson: next as unknown as Record<string, unknown>,
        updatedById,
        updatedAt: new Date(),
      },
    });

  return next;
}

export async function verifySmtpCredentials(cfg: {
  host: string;
  port: number;
  user: string;
  pass: string;
}) {
  const transporter = nodemailer.createTransport({
    host: cfg.host,
    port: cfg.port,
    secure: cfg.port === 465,
    auth: {
      user: cfg.user,
      pass: cfg.pass,
    },
    connectionTimeout: 8000,
    greetingTimeout: 8000,
  });
  await transporter.verify();
}

export function escapeHtml(str: string): string {
  return String(str || '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function buildBrandedHtml(params: {
  orgName: string;
  subtitle: string;
  bodyText: string;
  highlightBoxHtml?: string;
  footerNote?: string;
}) {
  const safeBody = escapeHtml(params.bodyText).replace(/\n/g, '<br/>');
  return `
  <div style="font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif; color: #0F172A; max-width: 620px; margin: 0 auto; border: 1px solid #E2E8F0; border-radius: 8px; overflow: hidden;">
    <div style="background: #0F172A; color: #FFFFFF; padding: 18px 24px;">
      <div style="font-size: 16px; font-weight: 700;">${escapeHtml(params.orgName)}</div>
      <div style="font-size: 12px; color: #CBD5E1; margin-top: 2px;">${escapeHtml(params.subtitle)}</div>
    </div>
    <div style="padding: 24px; background: #FFFFFF; font-size: 14px; line-height: 1.65; color: #334155;">
      <p style="margin-top: 0;">${safeBody}</p>
      ${params.highlightBoxHtml || ''}
    </div>
    <div style="padding: 12px 24px; background: #F8FAFC; border-top: 1px solid #E2E8F0; font-size: 11px; color: #64748B;">
      ${escapeHtml(params.footerNote || `${params.orgName} · Powered by Digitace CRM`)}
    </div>
  </div>`;
}

export async function sendCrmEmail(params: {
  tenantId: number;
  to: string;
  cc?: string;
  replyTo?: string;
  subject: string;
  body: string;
  subtitle?: string;
  highlightBoxHtml?: string;
  leadId?: number | null;
  userId?: number | null;
  redactedLogBody?: string;
  logOnUnconfigured?: boolean;
}): Promise<{
  status: 'sent' | 'failed' | 'logged';
  smtpConfigured: boolean;
  provider: string;
  messageId: string | null;
  errorMessage: string | null;
  logId: number | null;
}> {
  const smtp = await getTenantSmtpConfig(params.tenantId);
  const [tenantRow] = await db
    .select({ companyName: tenants.companyName })
    .from(tenants)
    .where(eq(tenants.id, params.tenantId))
    .limit(1);
  const orgName = smtp.fromName || tenantRow?.companyName || 'Digitace CRM';

  if (!smtp.configured) {
    let logId: number | null = null;
    if (params.logOnUnconfigured !== false) {
      const [row] = await db
        .insert(emailLogs)
        .values({
          leadId: params.leadId ?? null,
          userId: params.userId ?? null,
          toEmail: params.to.trim(),
          subject: params.subject,
          body: params.redactedLogBody || params.body,
          provider: 'crm_draft_log',
          status: 'logged',
          errorMessage: 'SMTP is not configured for this workspace.',
        })
        .returning();
      logId = row?.id || null;
    }
    return {
      status: 'logged',
      smtpConfigured: false,
      provider: 'crm_draft_log',
      messageId: null,
      errorMessage: 'Outbound SMTP email is not configured yet. Configure SMTP in Email Settings.',
      logId,
    };
  }

  try {
    const transporter = nodemailer.createTransport({
      host: smtp.host,
      port: smtp.port,
      secure: smtp.secure,
      auth: {
        user: smtp.user,
        pass: smtp.pass,
      },
      connectionTimeout: 12000,
      greetingTimeout: 12000,
    });

    const html = buildBrandedHtml({
      orgName,
      subtitle: params.subtitle || params.subject,
      bodyText: params.body,
      highlightBoxHtml: params.highlightBoxHtml,
    });

    const info = await transporter.sendMail({
      from: `"${orgName.replace(/"/g, '')}" <${smtp.from}>`,
      replyTo: params.replyTo || smtp.from,
      to: params.to.trim(),
      cc: params.cc?.trim() || undefined,
      subject: params.subject,
      text: params.body,
      html,
    });

    const [row] = await db
      .insert(emailLogs)
      .values({
        leadId: params.leadId ?? null,
        userId: params.userId ?? null,
        toEmail: params.to.trim(),
        subject: params.subject,
        body: params.redactedLogBody || params.body,
        provider: 'smtp',
        providerMessageId: info.messageId || null,
        status: 'sent',
        deliveredAt: new Date(),
      })
      .returning();

    return {
      status: 'sent',
      smtpConfigured: true,
      provider: 'smtp',
      messageId: info.messageId || null,
      errorMessage: null,
      logId: row?.id || null,
    };
  } catch (err: any) {
    const errMsg = err?.message || 'Failed to dispatch email via SMTP.';
    const [row] = await db
      .insert(emailLogs)
      .values({
        leadId: params.leadId ?? null,
        userId: params.userId ?? null,
        toEmail: params.to.trim(),
        subject: params.subject,
        body: params.redactedLogBody || params.body,
        provider: 'smtp',
        status: 'failed',
        errorMessage: errMsg,
      })
      .returning();

    return {
      status: 'failed',
      smtpConfigured: true,
      provider: 'smtp',
      messageId: null,
      errorMessage: errMsg,
      logId: row?.id || null,
    };
  }
}

export async function sendEmployeeWelcomeEmail(params: {
  tenantId: number;
  userId: number;
  fullName: string;
  email: string;
  employeeCode: string | null;
  roleName: string;
  companyName: string;
  portalUrl?: string;
}) {
  const portalUrl = params.portalUrl || process.env.APP_URL || '';
  const body = `Hello ${params.fullName},\n\nWelcome to ${params.companyName}! Your Digitace CRM employee account has been created by your administrator.\n\nYou can sign in using your email address (${params.email}) with the initial password provided by your Super Admin or via Google Workspace Sign-In.\n\nPlease update your password after your first sign-in for security.`;

  const highlightBoxHtml = `
    <div style="margin: 18px 0; padding: 14px 16px; background: #F8FAFC; border: 1px solid #E2E8F0; border-radius: 6px; font-size: 13px;">
      <div><strong>Organization:</strong> ${escapeHtml(params.companyName)}</div>
      <div><strong>Employee Code:</strong> ${escapeHtml(params.employeeCode || 'Assigned')}</div>
      <div><strong>Role:</strong> ${escapeHtml(params.roleName)}</div>
      <div><strong>Login Email:</strong> ${escapeHtml(params.email)}</div>
      ${portalUrl ? `<div style="margin-top: 8px;"><a href="${escapeHtml(portalUrl)}" style="color: #FF4638; font-weight: 600; text-decoration: none;">Open Digitace CRM Portal →</a></div>` : ''}
    </div>`;

  return sendCrmEmail({
    tenantId: params.tenantId,
    userId: params.userId,
    to: params.email,
    subject: `Welcome to ${params.companyName} — Your CRM Account is Ready`,
    subtitle: 'Employee Onboarding & Account Access',
    body,
    highlightBoxHtml,
  });
}

export async function sendLoginVerificationCodeEmail(params: {
  tenantId: number;
  userId: number;
  fullName: string;
  email: string;
  companyName: string;
  otpCode: string;
  ipAddress?: string | null;
  userAgent?: string | null;
}) {
  const body = `Hello ${params.fullName},\n\nA new sign-in attempt was initiated for your ${params.companyName} CRM account. Enter the 6-digit verification code below to confirm this login (valid for 10 minutes).\n\nIf you did not try to sign in, ignore this email and contact your administrator immediately.`;

  const highlightBoxHtml = `
    <div style="margin: 20px 0; padding: 18px; background: #F8FAFC; border: 1px solid #E2E8F0; border-radius: 8px; text-align: center;">
      <div style="font-size: 11px; text-transform: uppercase; letter-spacing: 0.08em; color: #64748B;">Login Verification Code</div>
      <div style="font-size: 30px; font-weight: 700; letter-spacing: 0.25em; color: #0F172A; font-family: monospace; margin-top: 6px;">${escapeHtml(params.otpCode)}</div>
      <div style="font-size: 11px; color: #64748B; margin-top: 8px;">Expires in 10 minutes · Single-use code</div>
    </div>
    <div style="font-size: 12px; color: #64748B;">
      ${params.ipAddress ? `<div><strong>IP Address:</strong> ${escapeHtml(params.ipAddress)}</div>` : ''}
      ${params.userAgent ? `<div><strong>Device:</strong> ${escapeHtml(params.userAgent.slice(0, 120))}</div>` : ''}
    </div>`;

  return sendCrmEmail({
    tenantId: params.tenantId,
    userId: params.userId,
    to: params.email,
    subject: `${params.companyName} — Login Verification Code`,
    subtitle: 'Login Confirmation & Security Code',
    body,
    highlightBoxHtml,
    redactedLogBody: 'Login verification code dispatched to user email (code redacted for security).',
    logOnUnconfigured: false,
  });
}

export async function sendLoginConfirmationEmail(params: {
  tenantId: number;
  userId: number;
  fullName: string;
  email: string;
  companyName: string;
  ipAddress?: string | null;
  userAgent?: string | null;
  method: 'password_otp' | 'password' | 'google_sso';
}) {
  const timeStr = new Date().toUTCString();
  const methodLabel =
    params.method === 'password_otp'
      ? 'Email + Verification Code'
      : params.method === 'google_sso'
      ? 'Google Workspace SSO'
      : 'Email & Password';

  const body = `Hello ${params.fullName},\n\nThis is a confirmation that your ${params.companyName} Digitace CRM account was signed into just now.\n\nIf this was you, no further action is needed. If you do not recognize this sign-in, reset your password immediately and alert your administrator.`;

  const highlightBoxHtml = `
    <div style="margin: 18px 0; padding: 14px 16px; background: #F8FAFC; border: 1px solid #E2E8F0; border-radius: 6px; font-size: 13px;">
      <div><strong>Account:</strong> ${escapeHtml(params.email)}</div>
      <div><strong>Method:</strong> ${escapeHtml(methodLabel)}</div>
      <div><strong>Time:</strong> ${escapeHtml(timeStr)}</div>
      ${params.ipAddress ? `<div><strong>IP Address:</strong> ${escapeHtml(params.ipAddress)}</div>` : ''}
      ${params.userAgent ? `<div><strong>Device:</strong> ${escapeHtml(params.userAgent.slice(0, 120))}</div>` : ''}
    </div>`;

  return sendCrmEmail({
    tenantId: params.tenantId,
    userId: params.userId,
    to: params.email,
    subject: `Login Confirmation — ${params.companyName} CRM`,
    subtitle: 'New Sign-In Confirmation',
    body,
    highlightBoxHtml,
    logOnUnconfigured: false,
  });
}

function docLabel(docType: PdfBillingDocument['docType']): string {
  switch (docType) {
    case 'tax_invoice':
      return 'Tax Invoice';
    case 'proforma_invoice':
      return 'Proforma Invoice';
    case 'credit_note':
      return 'Credit Note';
    default:
      return 'Quotation';
  }
}

export async function sendBillingDocumentEmail(params: {
  tenantId: number;
  to: string;
  cc?: string;
  subject: string;
  message: string;
  doc: PdfBillingDocument;
  profile: PdfBillingProfile;
  pdfBuffer?: Buffer | null;
  paymentUrl?: string | null;
}) {
  const smtp = await getTenantSmtpConfig(params.tenantId);
  if (!smtp.configured) {
    throw new Error(
      'Outbound SMTP email is not configured yet. Configure SMTP under Email Messaging > Settings or set SMTP_* env vars.'
    );
  }

  const transporter = nodemailer.createTransport({
    host: smtp.host,
    port: smtp.port,
    secure: smtp.secure,
    auth: {
      user: smtp.user,
      pass: smtp.pass,
    },
    connectionTimeout: 12000,
    greetingTimeout: 12000,
  });

  const label = docLabel(params.doc.docType);
  const amountFmt = Number(params.doc.totalAmount || 0).toLocaleString('en-IN', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  });
  const fromHeader = `"${(params.profile.companyLegalName || 'Digitace CRM').replace(/"/g, '')}" <${smtp.from}>`;
  const safeBodyHtml = escapeHtml(params.message).replace(/\n/g, '<br/>');
  const safePaymentUrl =
    params.paymentUrl && /^https?:\/\//i.test(params.paymentUrl) ? params.paymentUrl : null;

  const html = `
  <div style="font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif; color: #0F172A; max-width: 620px; margin: 0 auto; border: 1px solid #E2E8F0; border-radius: 8px; overflow: hidden;">
    <div style="background: #0F172A; color: #FFFFFF; padding: 18px 24px;">
      <div style="font-size: 16px; font-weight: 700;">${escapeHtml(params.profile.companyLegalName)}</div>
      <div style="font-size: 12px; color: #CBD5E1; margin-top: 2px;">${escapeHtml(label)} · ${escapeHtml(params.doc.docCode)}</div>
    </div>
    <div style="padding: 24px; background: #FFFFFF; font-size: 14px; line-height: 1.6; color: #334155;">
      <p style="margin-top: 0;">${safeBodyHtml}</p>
      <div style="margin: 20px 0; padding: 14px 16px; background: #F8FAFC; border: 1px solid #E2E8F0; border-radius: 6px; font-size: 13px;">
        <div><strong>Document #:</strong> ${escapeHtml(params.doc.docCode)}</div>
        <div><strong>Customer:</strong> ${escapeHtml(params.doc.companyName || params.doc.customerName)}</div>
        <div><strong>Total Amount:</strong> ₹${amountFmt}</div>
        ${params.profile.upiId && params.doc.docType !== 'credit_note' ? `<div><strong>UPI ID:</strong> ${escapeHtml(params.profile.upiId)}</div>` : ''}
      </div>
      ${
        safePaymentUrl
          ? `<div style="margin: 20px 0; text-align: center;">
              <a href="${escapeHtml(safePaymentUrl)}" style="display: inline-block; background: #FF4638; color: #FFFFFF; font-weight: 700; text-decoration: none; padding: 12px 24px; border-radius: 8px; font-size: 14px;">
                Pay Online via Razorpay →
              </a>
              <div style="font-size: 11px; color: #64748B; margin-top: 8px;">Supports UPI, Credit/Debit Cards & NetBanking</div>
            </div>`
          : ''
      }
      <p style="margin-bottom: 0; font-size: 12px; color: #64748B;">
        ${params.pdfBuffer ? 'The PDF copy is attached to this email.' : ''}
      </p>
    </div>
    <div style="padding: 12px 24px; background: #F8FAFC; border-top: 1px solid #E2E8F0; font-size: 11px; color: #64748B;">
      ${escapeHtml(params.profile.companyLegalName)} · ${escapeHtml(params.profile.email)} ${params.profile.website ? `· ${escapeHtml(params.profile.website)}` : ''}
    </div>
  </div>`;

  const textBody = safePaymentUrl
    ? `${params.message}\n\nPay Online (Razorpay — UPI / Card / NetBanking): ${safePaymentUrl}`
    : params.message;

  const attachments = params.pdfBuffer
    ? [
        {
          filename: `${params.doc.docCode.replace(/[^a-zA-Z0-9_-]/g, '_')}.pdf`,
          content: params.pdfBuffer,
          contentType: 'application/pdf',
        },
      ]
    : [];

  const info = await transporter.sendMail({
    from: fromHeader,
    replyTo: params.profile.email || smtp.from,
    to: params.to,
    cc: params.cc || undefined,
    subject: params.subject,
    text: textBody,
    html,
    attachments,
  });

  return {
    messageId: info.messageId,
    accepted: info.accepted,
    from: smtp.from,
  };
}
