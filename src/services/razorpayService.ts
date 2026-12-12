import crypto from 'node:crypto';
import { and, eq } from 'drizzle-orm';
import { db, pool } from '../db/index.ts';
import {
  billingDocuments,
  integrations,
  leadActivities,
  notifications,
  paymentLinks,
  paymentTransactions,
  saasInvoices,
  subscriptionPlans,
  systemSettings,
  tenants,
} from '../db/schema.ts';
import { decryptSecret, encryptSecret, maskSecret } from '../lib/crypto.ts';

let ensureTablesPromise: Promise<void> | null = null;

export async function ensurePaymentTables(): Promise<void> {
  if (!ensureTablesPromise) {
    ensureTablesPromise = (async () => {
      const checkRes = await pool.query(
        `SELECT to_regclass('public.payment_links') AS pl, to_regclass('public.payment_transactions') AS pt`
      );
      if (checkRes.rows[0]?.pl && checkRes.rows[0]?.pt) {
        return;
      }
      await pool.query(`
        CREATE TABLE IF NOT EXISTS payment_links (
          id SERIAL PRIMARY KEY,
          tenant_id INTEGER NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
          billing_document_id INTEGER REFERENCES billing_documents(id) ON DELETE CASCADE,
          lead_id INTEGER REFERENCES leads(id) ON DELETE SET NULL,
          created_by_id INTEGER REFERENCES users(id) ON DELETE SET NULL,
          token TEXT NOT NULL UNIQUE,
          title TEXT NOT NULL,
          customer_name TEXT NOT NULL,
          customer_email TEXT,
          customer_phone TEXT,
          amount_inr NUMERIC(14, 2) NOT NULL,
          currency TEXT NOT NULL DEFAULT 'INR',
          status TEXT NOT NULL DEFAULT 'active',
          razorpay_payment_link_id TEXT,
          razorpay_short_url TEXT,
          expires_at TIMESTAMP,
          paid_at TIMESTAMP,
          created_at TIMESTAMP NOT NULL DEFAULT NOW(),
          updated_at TIMESTAMP NOT NULL DEFAULT NOW()
        );
        CREATE INDEX IF NOT EXISTS payment_links_tenant_idx ON payment_links(tenant_id);
        CREATE INDEX IF NOT EXISTS payment_links_doc_idx ON payment_links(billing_document_id);

        CREATE TABLE IF NOT EXISTS payment_transactions (
          id SERIAL PRIMARY KEY,
          tenant_id INTEGER NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
          purpose TEXT NOT NULL,
          billing_document_id INTEGER REFERENCES billing_documents(id) ON DELETE SET NULL,
          payment_link_id INTEGER REFERENCES payment_links(id) ON DELETE SET NULL,
          saas_invoice_id INTEGER REFERENCES saas_invoices(id) ON DELETE SET NULL,
          lead_id INTEGER REFERENCES leads(id) ON DELETE SET NULL,
          initiated_by_user_id INTEGER REFERENCES users(id) ON DELETE SET NULL,
          gateway TEXT NOT NULL DEFAULT 'razorpay',
          mode TEXT NOT NULL DEFAULT 'test',
          receipt_code TEXT NOT NULL,
          razorpay_order_id TEXT UNIQUE,
          razorpay_payment_id TEXT UNIQUE,
          razorpay_signature TEXT,
          amount_inr NUMERIC(14, 2) NOT NULL,
          currency TEXT NOT NULL DEFAULT 'INR',
          status TEXT NOT NULL DEFAULT 'created',
          payment_method TEXT,
          payer_name TEXT,
          payer_email TEXT,
          payer_phone TEXT,
          signature_verified BOOLEAN NOT NULL DEFAULT FALSE,
          webhook_verified BOOLEAN NOT NULL DEFAULT FALSE,
          failure_reason TEXT,
          metadata_json JSONB NOT NULL DEFAULT '{}'::jsonb,
          paid_at TIMESTAMP,
          created_at TIMESTAMP NOT NULL DEFAULT NOW(),
          updated_at TIMESTAMP NOT NULL DEFAULT NOW()
        );
        CREATE INDEX IF NOT EXISTS payment_tx_tenant_idx ON payment_transactions(tenant_id);
        CREATE INDEX IF NOT EXISTS payment_tx_doc_idx ON payment_transactions(billing_document_id);
        CREATE INDEX IF NOT EXISTS payment_tx_status_idx ON payment_transactions(status);
      `);
    })().catch((err) => {
      ensureTablesPromise = null;
      throw err;
    });
  }
  return ensureTablesPromise;
}

export interface RazorpayGatewaySettings {
  autoAttachPayLinkOnInvoiceEmail: boolean;
  defaultCurrency: string;
  businessDisplayName: string;
  themeColor: string;
}

export const DEFAULT_RAZORPAY_SETTINGS: RazorpayGatewaySettings = {
  autoAttachPayLinkOnInvoiceEmail: true,
  defaultCurrency: 'INR',
  businessDisplayName: '',
  themeColor: '#FF4638',
};

export interface ResolvedRazorpayConfig {
  configured: boolean;
  source: 'tenant' | 'env' | 'none';
  status: string;
  isEnabled: boolean;
  keyId: string;
  keySecret: string;
  webhookSecret: string;
  mode: 'test' | 'live';
  currency: string;
  businessDisplayName: string;
  themeColor: string;
  hasKeySecret: boolean;
  maskedKeySecret: string;
  hasWebhookSecret: boolean;
  maskedWebhookSecret: string;
  lastSyncAt: Date | null;
  lastError: string | null;
}

function unwrapEncryptedSecret(raw: string | undefined): string {
  if (!raw) return '';
  const parts = raw.split(':');
  if (parts.length === 3 && /^[0-9a-f]+$/i.test(parts[0]) && /^[0-9a-f]+$/i.test(parts[1])) {
    const dec = decryptSecret(raw);
    if (dec) return dec;
  }
  return raw;
}

export function inferRazorpayMode(keyId: string, explicitMode?: string): 'test' | 'live' {
  if (keyId.startsWith('rzp_live_')) return 'live';
  if (keyId.startsWith('rzp_test_')) return 'test';
  return explicitMode === 'live' ? 'live' : 'test';
}

export async function ensureTenantRazorpayIntegration(tenantId: number) {
  await db
    .insert(integrations)
    .values({
      tenantId,
      platform: 'razorpay',
      displayName: 'Razorpay Online Payment Gateway',
      authType: 'api_key',
      isEnabled: false,
      status: 'not_configured',
      configJson: {},
    })
    .onConflictDoNothing();
}

export async function getTenantRazorpaySettings(tenantId: number): Promise<RazorpayGatewaySettings> {
  const [row] = await db
    .select()
    .from(systemSettings)
    .where(and(eq(systemSettings.tenantId, tenantId), eq(systemSettings.key, 'razorpay_settings')))
    .limit(1);

  if (row && row.valueJson && typeof row.valueJson === 'object') {
    const v = row.valueJson as Record<string, unknown>;
    return {
      autoAttachPayLinkOnInvoiceEmail:
        v.autoAttachPayLinkOnInvoiceEmail !== undefined
          ? Boolean(v.autoAttachPayLinkOnInvoiceEmail)
          : DEFAULT_RAZORPAY_SETTINGS.autoAttachPayLinkOnInvoiceEmail,
      defaultCurrency: String(v.defaultCurrency || 'INR').toUpperCase(),
      businessDisplayName: String(v.businessDisplayName || '').trim(),
      themeColor: /^#[0-9A-Fa-f]{6}$/.test(String(v.themeColor || '')) ? String(v.themeColor) : '#FF4638',
    };
  }
  return { ...DEFAULT_RAZORPAY_SETTINGS };
}

export async function saveTenantRazorpaySettings(
  tenantId: number,
  updatedById: number,
  patch: Partial<RazorpayGatewaySettings>
): Promise<RazorpayGatewaySettings> {
  const current = await getTenantRazorpaySettings(tenantId);
  const next: RazorpayGatewaySettings = {
    autoAttachPayLinkOnInvoiceEmail:
      patch.autoAttachPayLinkOnInvoiceEmail !== undefined
        ? Boolean(patch.autoAttachPayLinkOnInvoiceEmail)
        : current.autoAttachPayLinkOnInvoiceEmail,
    defaultCurrency: patch.defaultCurrency ? String(patch.defaultCurrency).toUpperCase() : current.defaultCurrency,
    businessDisplayName:
      patch.businessDisplayName !== undefined
        ? String(patch.businessDisplayName).trim()
        : current.businessDisplayName,
    themeColor:
      patch.themeColor && /^#[0-9A-Fa-f]{6}$/.test(patch.themeColor) ? patch.themeColor : current.themeColor,
  };

  await db
    .insert(systemSettings)
    .values({
      tenantId,
      key: 'razorpay_settings',
      category: 'payments',
      valueJson: next as unknown as Record<string, unknown>,
      description: 'Razorpay online checkout branding and invoice payment link automation settings',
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

export async function getTenantRazorpayConfig(
  tenantId: number,
  options?: { allowEnvFallback?: boolean }
): Promise<ResolvedRazorpayConfig> {
  await ensureTenantRazorpayIntegration(tenantId);

  const [[integ], [tenantRow], settings] = await Promise.all([
    db
      .select()
      .from(integrations)
      .where(and(eq(integrations.tenantId, tenantId), eq(integrations.platform, 'razorpay')))
      .limit(1),
    db.select({ companyName: tenants.companyName, isPlatformOwner: tenants.isPlatformOwner }).from(tenants).where(eq(tenants.id, tenantId)).limit(1),
    getTenantRazorpaySettings(tenantId),
  ]);

  const cfg = (integ?.configJson || {}) as Record<string, string>;
  const keyId = String(cfg.keyId || '').trim();
  const keySecret = unwrapEncryptedSecret(cfg.keySecret);
  const webhookSecret = unwrapEncryptedSecret(cfg.webhookSecret);

  if (keyId && keySecret) {
    return {
      configured: true,
      source: 'tenant',
      status: integ?.status || 'not_configured',
      isEnabled: Boolean(integ?.isEnabled),
      keyId,
      keySecret,
      webhookSecret,
      mode: inferRazorpayMode(keyId, cfg.mode),
      currency: String(cfg.currency || settings.defaultCurrency || 'INR').toUpperCase(),
      businessDisplayName: settings.businessDisplayName || tenantRow?.companyName || 'Digitace CRM',
      themeColor: settings.themeColor || '#FF4638',
      hasKeySecret: true,
      maskedKeySecret: maskSecret(keySecret),
      hasWebhookSecret: Boolean(webhookSecret),
      maskedWebhookSecret: webhookSecret ? maskSecret(webhookSecret) : '',
      lastSyncAt: integ?.lastSyncAt || null,
      lastError: integ?.lastError || null,
    };
  }

  const allowEnv = Boolean(options?.allowEnvFallback || tenantRow?.isPlatformOwner);
  const envKeyId = String(process.env.RAZORPAY_KEY_ID || '').trim();
  const envKeySecret = String(process.env.RAZORPAY_KEY_SECRET || '').trim();
  const envWebhookSecret = String(process.env.RAZORPAY_WEBHOOK_SECRET || '').trim();

  if (allowEnv && envKeyId && envKeySecret) {
    return {
      configured: true,
      source: 'env',
      status: 'verified',
      isEnabled: true,
      keyId: envKeyId,
      keySecret: envKeySecret,
      webhookSecret: envWebhookSecret,
      mode: inferRazorpayMode(envKeyId),
      currency: settings.defaultCurrency || 'INR',
      businessDisplayName: settings.businessDisplayName || tenantRow?.companyName || 'Digitace CRM',
      themeColor: settings.themeColor || '#FF4638',
      hasKeySecret: true,
      maskedKeySecret: maskSecret(envKeySecret),
      hasWebhookSecret: Boolean(envWebhookSecret),
      maskedWebhookSecret: envWebhookSecret ? maskSecret(envWebhookSecret) : '',
      lastSyncAt: integ?.lastSyncAt || null,
      lastError: null,
    };
  }

  return {
    configured: false,
    source: 'none',
    status: integ?.status || 'not_configured',
    isEnabled: false,
    keyId,
    keySecret: '',
    webhookSecret: '',
    mode: inferRazorpayMode(keyId, cfg.mode),
    currency: String(cfg.currency || settings.defaultCurrency || 'INR').toUpperCase(),
    businessDisplayName: settings.businessDisplayName || tenantRow?.companyName || 'Digitace CRM',
    themeColor: settings.themeColor || '#FF4638',
    hasKeySecret: false,
    maskedKeySecret: '',
    hasWebhookSecret: Boolean(webhookSecret),
    maskedWebhookSecret: webhookSecret ? maskSecret(webhookSecret) : '',
    lastSyncAt: integ?.lastSyncAt || null,
    lastError: integ?.lastError || null,
  };
}

export async function getPlatformRazorpayConfig(): Promise<ResolvedRazorpayConfig & { platformTenantId: number }> {
  const [ownerTenant] = await db.select().from(tenants).where(eq(tenants.isPlatformOwner, true)).limit(1);
  const platformTenantId = ownerTenant?.id || 1;
  const cfg = await getTenantRazorpayConfig(platformTenantId, { allowEnvFallback: true });
  return { ...cfg, platformTenantId };
}

function razorpayAuthHeader(keyId: string, keySecret: string): string {
  return 'Basic ' + Buffer.from(`${keyId}:${keySecret}`).toString('base64');
}

async function razorpayRequest<T>(
  path: string,
  opts: {
    method: 'GET' | 'POST';
    keyId: string;
    keySecret: string;
    body?: Record<string, unknown>;
  }
): Promise<{ ok: boolean; status: number; data: T & { error?: { description?: string; code?: string; reason?: string } } }> {
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 12000);
  try {
    const res = await fetch(`https://api.razorpay.com/v1${path}`, {
      method: opts.method,
      headers: {
        Authorization: razorpayAuthHeader(opts.keyId, opts.keySecret),
        'Content-Type': 'application/json',
      },
      body: opts.body ? JSON.stringify(opts.body) : undefined,
      signal: controller.signal,
    });
    const data = (await res.json().catch(() => ({}))) as T & {
      error?: { description?: string; code?: string; reason?: string };
    };
    return { ok: res.ok, status: res.status, data };
  } finally {
    clearTimeout(timeout);
  }
}

export async function verifyRazorpayCredentials(creds: {
  keyId: string;
  keySecret: string;
}): Promise<{ verified: boolean; mode: 'test' | 'live'; message: string }> {
  const mode = inferRazorpayMode(creds.keyId);
  if (!creds.keyId || !creds.keySecret) {
    return { verified: false, mode, message: 'Razorpay Key ID and Key Secret are required.' };
  }
  if (!creds.keyId.startsWith('rzp_')) {
    return { verified: false, mode, message: 'Invalid Key ID format. Razorpay Key ID starts with rzp_test_ or rzp_live_.' };
  }

  const resp = await razorpayRequest<{ items?: unknown[] }>('/orders?count=1', {
    method: 'GET',
    keyId: creds.keyId,
    keySecret: creds.keySecret,
  });

  if (resp.ok) {
    return {
      verified: true,
      mode,
      message: `Verified Razorpay ${mode === 'live' ? 'Live' : 'Test'} credentials (${creds.keyId}).`,
    };
  }

  return {
    verified: false,
    mode,
    message:
      resp.data?.error?.description ||
      `Razorpay authentication failed (HTTP ${resp.status}). Verify Key ID and Key Secret.`,
  };
}

export async function createRazorpayOrder(params: {
  keyId: string;
  keySecret: string;
  amountInr: number;
  currency?: string;
  receipt: string;
  notes?: Record<string, string>;
}): Promise<{ id: string; amount: number; currency: string; receipt: string; status: string }> {
  const amountPaise = Math.round(params.amountInr * 100);
  if (!Number.isFinite(amountPaise) || amountPaise < 100) {
    throw new Error('Minimum online payment amount supported by Razorpay is ₹1.00.');
  }

  const resp = await razorpayRequest<{
    id: string;
    amount: number;
    currency: string;
    receipt: string;
    status: string;
  }>('/orders', {
    method: 'POST',
    keyId: params.keyId,
    keySecret: params.keySecret,
    body: {
      amount: amountPaise,
      currency: params.currency || 'INR',
      receipt: params.receipt.slice(0, 40),
      notes: params.notes || {},
    },
  });

  if (!resp.ok || !resp.data?.id) {
    throw new Error(
      resp.data?.error?.description || `Razorpay order creation failed (HTTP ${resp.status}).`
    );
  }

  return resp.data;
}

export async function fetchAndCaptureRazorpayPayment(params: {
  keyId: string;
  keySecret: string;
  paymentId: string;
  expectedAmountPaise: number;
  expectedOrderId?: string;
  currency?: string;
}): Promise<{
  id: string;
  status: string;
  amount: number;
  currency: string;
  method?: string;
  email?: string;
  contact?: string;
  order_id?: string;
}> {
  const resp = await razorpayRequest<{
    id: string;
    status: string;
    amount: number;
    currency: string;
    method?: string;
    email?: string;
    contact?: string;
    order_id?: string;
  }>(`/payments/${encodeURIComponent(params.paymentId)}`, {
    method: 'GET',
    keyId: params.keyId,
    keySecret: params.keySecret,
  });

  if (!resp.ok || !resp.data?.id) {
    throw new Error(resp.data?.error?.description || 'Unable to verify payment status with Razorpay.');
  }

  const payment = resp.data;
  if (params.expectedOrderId && payment.order_id && payment.order_id !== params.expectedOrderId) {
    throw new Error('Payment order ID mismatch detected.');
  }
  if (Number(payment.amount) < params.expectedAmountPaise) {
    throw new Error('Paid amount is less than the expected order amount.');
  }

  if (payment.status === 'authorized') {
    const captureResp = await razorpayRequest<{
      id: string;
      status: string;
      amount: number;
      currency: string;
      method?: string;
      email?: string;
      contact?: string;
      order_id?: string;
    }>(`/payments/${encodeURIComponent(params.paymentId)}/capture`, {
      method: 'POST',
      keyId: params.keyId,
      keySecret: params.keySecret,
      body: {
        amount: payment.amount,
        currency: params.currency || payment.currency || 'INR',
      },
    });
    if (!captureResp.ok || captureResp.data?.status !== 'captured') {
      throw new Error(captureResp.data?.error?.description || 'Failed to capture authorized Razorpay payment.');
    }
    return captureResp.data;
  }

  if (payment.status !== 'captured') {
    throw new Error(`Payment is in "${payment.status}" state and has not been captured.`);
  }

  return payment;
}

export function verifyRazorpayCheckoutSignature(params: {
  orderId: string;
  paymentId: string;
  signature: string;
  keySecret: string;
}): boolean {
  if (!params.orderId || !params.paymentId || !params.signature || !params.keySecret) return false;
  const expectedHex = crypto
    .createHmac('sha256', params.keySecret)
    .update(`${params.orderId}|${params.paymentId}`)
    .digest('hex');
  const expectedBuf = Buffer.from(expectedHex, 'utf8');
  const providedBuf = Buffer.from(params.signature.trim(), 'utf8');
  if (expectedBuf.length !== providedBuf.length) return false;
  return crypto.timingSafeEqual(expectedBuf, providedBuf);
}

export function verifyRazorpayWebhookSignature(params: {
  rawBody: Buffer | string;
  signature: string;
  webhookSecret: string;
}): boolean {
  if (!params.rawBody || !params.signature || !params.webhookSecret) return false;
  const expectedHex = crypto
    .createHmac('sha256', params.webhookSecret)
    .update(params.rawBody)
    .digest('hex');
  const expectedBuf = Buffer.from(expectedHex, 'utf8');
  const providedBuf = Buffer.from(params.signature.trim(), 'utf8');
  if (expectedBuf.length !== providedBuf.length) return false;
  return crypto.timingSafeEqual(expectedBuf, providedBuf);
}

export function saveKeyMaterialPatch(
  existingCfg: Record<string, unknown>,
  patch: {
    keyId?: string;
    keySecret?: string;
    webhookSecret?: string;
    mode?: string;
    currency?: string;
  }
): Record<string, unknown> {
  const nextCfg: Record<string, unknown> = { ...existingCfg };
  if (patch.keyId !== undefined) {
    nextCfg.keyId = String(patch.keyId).trim();
  }
  if (typeof patch.keySecret === 'string' && patch.keySecret.trim() && !patch.keySecret.includes('••') && !patch.keySecret.includes('*')) {
    nextCfg.keySecret = encryptSecret(patch.keySecret.trim());
  }
  if (typeof patch.webhookSecret === 'string' && patch.webhookSecret.trim() && !patch.webhookSecret.includes('••') && !patch.webhookSecret.includes('*')) {
    nextCfg.webhookSecret = encryptSecret(patch.webhookSecret.trim());
  }
  if (patch.mode === 'live' || patch.mode === 'test') {
    nextCfg.mode = patch.mode;
  } else if (typeof nextCfg.keyId === 'string' && nextCfg.keyId) {
    nextCfg.mode = inferRazorpayMode(nextCfg.keyId);
  }
  if (patch.currency) {
    nextCfg.currency = String(patch.currency).trim().toUpperCase();
  }
  return nextCfg;
}

export async function settleInvoicePaymentTransaction(params: {
  razorpayOrderId: string;
  razorpayPaymentId: string;
  razorpaySignature?: string | null;
  signatureVerified?: boolean;
  webhookVerified?: boolean;
  paymentMethod?: string | null;
  payerEmail?: string | null;
  payerPhone?: string | null;
  payerName?: string | null;
  paidAmountInr?: number | null;
}) {
  await ensurePaymentTables();

  return db.transaction(async (tx) => {
    const [txRow] = await tx
      .select()
      .from(paymentTransactions)
      .where(eq(paymentTransactions.razorpayOrderId, params.razorpayOrderId))
      .for('update')
      .limit(1);

    if (!txRow) {
      return { found: false as const, alreadySettled: false as const, transaction: null, document: null };
    }

    if (txRow.status === 'captured') {
      if (params.webhookVerified && !txRow.webhookVerified) {
        await tx
          .update(paymentTransactions)
          .set({ webhookVerified: true, updatedAt: new Date() })
          .where(eq(paymentTransactions.id, txRow.id));
      }
      const [existingDoc] = txRow.billingDocumentId
        ? await tx.select().from(billingDocuments).where(eq(billingDocuments.id, txRow.billingDocumentId)).limit(1)
        : [];
      return { found: true as const, alreadySettled: true as const, transaction: txRow, document: existingDoc || null };
    }

    const now = new Date();
    const settledAmount = params.paidAmountInr && params.paidAmountInr > 0 ? params.paidAmountInr : Number(txRow.amountInr);

    const [updatedTx] = await tx
      .update(paymentTransactions)
      .set({
        status: 'captured',
        razorpayPaymentId: params.razorpayPaymentId,
        razorpaySignature: params.razorpaySignature || txRow.razorpaySignature,
        signatureVerified: Boolean(params.signatureVerified || txRow.signatureVerified),
        webhookVerified: Boolean(params.webhookVerified || txRow.webhookVerified),
        paymentMethod: params.paymentMethod || txRow.paymentMethod,
        payerEmail: params.payerEmail || txRow.payerEmail,
        payerPhone: params.payerPhone || txRow.payerPhone,
        payerName: params.payerName || txRow.payerName,
        paidAt: now,
        updatedAt: now,
      })
      .where(eq(paymentTransactions.id, txRow.id))
      .returning();

    let updatedDoc: typeof billingDocuments.$inferSelect | null = null;
    if (txRow.billingDocumentId) {
      const [docRow] = await tx
        .select()
        .from(billingDocuments)
        .where(and(eq(billingDocuments.id, txRow.billingDocumentId), eq(billingDocuments.tenantId, txRow.tenantId)))
        .for('update')
        .limit(1);

      if (docRow) {
        const total = Number(docRow.totalAmount || 0);
        const newPaid = Math.min(total, Math.round((Number(docRow.amountPaid || 0) + settledAmount) * 100) / 100);
        const nextStatus = newPaid >= total - 0.01 ? 'Paid' : 'Partially Paid';

        const [savedDoc] = await tx
          .update(billingDocuments)
          .set({
            amountPaid: newPaid.toFixed(2),
            status: nextStatus,
            updatedAt: now,
          })
          .where(eq(billingDocuments.id, docRow.id))
          .returning();
        updatedDoc = savedDoc;

        if (txRow.paymentLinkId) {
          await tx
            .update(paymentLinks)
            .set({
              status: nextStatus === 'Paid' ? 'paid' : 'active',
              paidAt: nextStatus === 'Paid' ? now : null,
              updatedAt: now,
            })
            .where(eq(paymentLinks.id, txRow.paymentLinkId));
        } else if (nextStatus === 'Paid') {
          await tx
            .update(paymentLinks)
            .set({ status: 'paid', paidAt: now, updatedAt: now })
            .where(and(eq(paymentLinks.billingDocumentId, docRow.id), eq(paymentLinks.status, 'active')));
        }

        if (docRow.leadId) {
          await tx.insert(leadActivities).values({
            leadId: docRow.leadId,
            userId: txRow.initiatedByUserId,
            activityType: 'payment_received',
            title: `Online Payment Received (${docRow.docCode})`,
            description: `₹${settledAmount.toLocaleString('en-IN', { minimumFractionDigits: 2 })} captured via Razorpay (${params.razorpayPaymentId}). Invoice status: ${nextStatus}.`,
            metadata: {
              razorpayOrderId: params.razorpayOrderId,
              razorpayPaymentId: params.razorpayPaymentId,
              method: params.paymentMethod || 'online',
              amountInr: settledAmount,
            },
          });
        }

        if (docRow.createdById) {
          await tx.insert(notifications).values({
            userId: docRow.createdById,
            type: 'payment_captured',
            title: `Payment Received: ${docRow.docCode}`,
            message: `₹${settledAmount.toLocaleString('en-IN')} paid online by ${docRow.companyName || docRow.customerName} via Razorpay.`,
            entityType: docRow.leadId ? 'lead' : 'billing_document',
            entityId: docRow.leadId || docRow.id,
          });
        }
      }
    }

    return { found: true as const, alreadySettled: false as const, transaction: updatedTx, document: updatedDoc };
  });
}

export async function settleSaasSubscriptionTransaction(params: {
  razorpayOrderId: string;
  razorpayPaymentId: string;
  razorpaySignature?: string | null;
  signatureVerified?: boolean;
  webhookVerified?: boolean;
  paymentMethod?: string | null;
  payerEmail?: string | null;
  payerPhone?: string | null;
}) {
  await ensurePaymentTables();

  return db.transaction(async (tx) => {
    const [txRow] = await tx
      .select()
      .from(paymentTransactions)
      .where(eq(paymentTransactions.razorpayOrderId, params.razorpayOrderId))
      .for('update')
      .limit(1);

    if (!txRow) {
      return { found: false as const, alreadySettled: false as const, transaction: null, invoice: null };
    }

    if (txRow.status === 'captured' && txRow.saasInvoiceId) {
      if (params.webhookVerified && !txRow.webhookVerified) {
        await tx
          .update(paymentTransactions)
          .set({ webhookVerified: true, updatedAt: new Date() })
          .where(eq(paymentTransactions.id, txRow.id));
      }
      const [existingInv] = await tx
        .select()
        .from(saasInvoices)
        .where(eq(saasInvoices.id, txRow.saasInvoiceId))
        .limit(1);
      return { found: true as const, alreadySettled: true as const, transaction: txRow, invoice: existingInv || null };
    }

    const meta = (txRow.metadataJson || {}) as Record<string, unknown>;
    const planSlug = String(meta.planSlug || 'growth');
    const billingCycle = meta.billingCycle === 'annual' ? 'annual' : 'monthly';
    const gstin = meta.gstin ? String(meta.gstin).trim().toUpperCase() : undefined;
    const billingEmail = meta.billingEmail ? String(meta.billingEmail).trim().toLowerCase() : undefined;

    const [plan] = await tx
      .select()
      .from(subscriptionPlans)
      .where(eq(subscriptionPlans.slug, planSlug))
      .limit(1);

    const now = new Date();
    const periodDays = billingCycle === 'annual' ? 365 : 30;
    const periodEnd = new Date(now.getTime() + periodDays * 24 * 60 * 60 * 1000);
    const totalAmount = Number(txRow.amountInr);
    const baseAmount = Number(meta.baseAmountInr || Math.round((totalAmount / 1.18) * 100) / 100);
    const gstAmount = Number(meta.gstAmountInr || Math.round((totalAmount - baseAmount) * 100) / 100);

    await tx
      .update(tenants)
      .set({
        planSlug,
        billingCycle,
        subscriptionStatus: 'active',
        currentPeriodStart: now,
        currentPeriodEnd: periodEnd,
        ...(plan ? { maxUsers: plan.maxUsers, maxLeadsPerMonth: plan.maxLeadsPerMonth } : {}),
        ...(gstin !== undefined ? { gstin: gstin || null } : {}),
        ...(billingEmail ? { billingEmail } : {}),
        updatedAt: now,
      })
      .where(eq(tenants.id, txRow.tenantId));

    const invCode = `SAAS-${now.getFullYear()}-${txRow.tenantId}-${Date.now().toString().slice(-5)}`;
    const [invoice] = await tx
      .insert(saasInvoices)
      .values({
        invoiceNumber: invCode,
        tenantId: txRow.tenantId,
        planSlug,
        billingCycle,
        amountInr: baseAmount.toFixed(2),
        gstAmountInr: gstAmount.toFixed(2),
        totalAmountInr: totalAmount.toFixed(2),
        status: 'paid',
        periodStart: now,
        periodEnd,
        paymentMethod: `razorpay_${params.paymentMethod || 'online'}`,
        paymentReference: params.razorpayPaymentId,
        notes: `${plan?.name || planSlug} (${billingCycle}) online Razorpay payment + 18% GST`,
      })
      .returning();

    const [updatedTx] = await tx
      .update(paymentTransactions)
      .set({
        status: 'captured',
        saasInvoiceId: invoice.id,
        razorpayPaymentId: params.razorpayPaymentId,
        razorpaySignature: params.razorpaySignature || txRow.razorpaySignature,
        signatureVerified: Boolean(params.signatureVerified || txRow.signatureVerified),
        webhookVerified: Boolean(params.webhookVerified || txRow.webhookVerified),
        paymentMethod: params.paymentMethod || txRow.paymentMethod,
        payerEmail: params.payerEmail || txRow.payerEmail,
        payerPhone: params.payerPhone || txRow.payerPhone,
        paidAt: now,
        updatedAt: now,
      })
      .where(eq(paymentTransactions.id, txRow.id))
      .returning();

    return { found: true as const, alreadySettled: false as const, transaction: updatedTx, invoice };
  });
}

export async function getOrCreateInvoicePaymentLink(params: {
  tenantId: number;
  billingDocumentId: number;
  createdById: number;
  amountInr?: number;
  expiresInDays?: number;
}): Promise<typeof paymentLinks.$inferSelect> {
  await ensurePaymentTables();

  const [doc] = await db
    .select()
    .from(billingDocuments)
    .where(and(eq(billingDocuments.id, params.billingDocumentId), eq(billingDocuments.tenantId, params.tenantId)))
    .limit(1);

  if (!doc) {
    throw new Error('Billing document not found.');
  }
  if (doc.docType === 'credit_note') {
    throw new Error('Payment links cannot be generated for Credit Notes.');
  }

  const remainingDue = Math.max(0, Math.round((Number(doc.totalAmount || 0) - Number(doc.amountPaid || 0)) * 100) / 100);
  const linkAmount = params.amountInr && params.amountInr > 0 ? Math.min(remainingDue || params.amountInr, params.amountInr) : remainingDue;
  if (linkAmount < 1) {
    throw new Error('This document has no remaining balance due (minimum ₹1.00).');
  }

  const [existingActive] = await db
    .select()
    .from(paymentLinks)
    .where(
      and(
        eq(paymentLinks.tenantId, params.tenantId),
        eq(paymentLinks.billingDocumentId, doc.id),
        eq(paymentLinks.status, 'active')
      )
    )
    .limit(1);

  if (existingActive && Math.abs(Number(existingActive.amountInr) - linkAmount) < 0.01) {
    return existingActive;
  }

  const token = crypto.randomBytes(24).toString('hex');
  const expiresAt = params.expiresInDays
    ? new Date(Date.now() + Math.max(1, params.expiresInDays) * 24 * 60 * 60 * 1000)
    : null;

  const [created] = await db
    .insert(paymentLinks)
    .values({
      tenantId: params.tenantId,
      billingDocumentId: doc.id,
      leadId: doc.leadId,
      createdById: params.createdById,
      token,
      title: `${doc.docCode} — ${doc.companyName || doc.customerName}`,
      customerName: doc.companyName || doc.customerName,
      customerEmail: doc.billToEmail,
      customerPhone: doc.billToPhone,
      amountInr: linkAmount.toFixed(2),
      currency: 'INR',
      status: 'active',
      expiresAt,
    })
    .returning();

  return created;
}
