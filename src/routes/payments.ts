import { Router } from 'express';
import { and, asc, desc, eq, inArray, ne, or } from 'drizzle-orm';
import { db } from '../db/index.ts';
import {
  billingDocuments,
  billingItems,
  integrationLogs,
  integrations,
  leads,
  paymentLinks,
  paymentTransactions,
  subscriptionPlans,
  systemSettings,
  tenants,
  users,
} from '../db/schema.ts';
import {
  AuthRequest,
  canAccessLead,
  getAccessibleSubordinateIds,
  logAudit,
  requireActiveSubscription,
  requireAuth,
  requirePermission,
  resolveTenantContext,
} from '../middleware/auth.ts';
import {
  createRazorpayOrder,
  ensurePaymentTables,
  ensureTenantRazorpayIntegration,
  fetchAndCaptureRazorpayPayment,
  getOrCreateInvoicePaymentLink,
  getPlatformRazorpayConfig,
  getTenantRazorpayConfig,
  getTenantRazorpaySettings,
  saveKeyMaterialPatch,
  saveTenantRazorpaySettings,
  settleInvoicePaymentTransaction,
  settleSaasSubscriptionTransaction,
  verifyRazorpayCheckoutSignature,
  verifyRazorpayCredentials,
} from '../services/razorpayService.ts';

const router = Router();

function getPublicOrigin(req: AuthRequest): string {
  if (process.env.APP_URL) return process.env.APP_URL.replace(/\/+$/, '');
  const proto = req.headers['x-forwarded-proto']?.toString().split(',')[0] || req.protocol || 'https';
  const host = req.headers['x-forwarded-host']?.toString().split(',')[0] || req.headers.host || 'localhost:3000';
  return `${proto}://${host}`;
}

// ==========================================
// 1. PUBLIC CLIENT PAYMENT PORTAL ROUTES
// ==========================================

// GET /api/payments/public/:token — Fetch invoice summary & Razorpay checkout metadata for client payment link
router.get('/public/:token', async (req, res) => {
  try {
    await ensurePaymentTables();
    const token = String(req.params.token || '').trim();
    if (!token || token.length < 16) {
      return res.status(404).json({ error: 'Invalid or expired payment link.' });
    }

    const [link] = await db.select().from(paymentLinks).where(eq(paymentLinks.token, token)).limit(1);
    if (!link) {
      return res.status(404).json({ error: 'Payment link not found.' });
    }

    const isExpired = Boolean(link.expiresAt && new Date(link.expiresAt) < new Date() && link.status === 'active');
    const [tenantRow] = await db
      .select({
        id: tenants.id,
        companyName: tenants.companyName,
        website: tenants.website,
        gstin: tenants.gstin,
        phone: tenants.phone,
        billingEmail: tenants.billingEmail,
      })
      .from(tenants)
      .where(eq(tenants.id, link.tenantId))
      .limit(1);

    const [billingSetting] = await db
      .select({ valueJson: systemSettings.valueJson })
      .from(systemSettings)
      .where(and(eq(systemSettings.tenantId, link.tenantId), eq(systemSettings.key, 'billing_profile')))
      .limit(1);

    const bp = (billingSetting?.valueJson || {}) as Record<string, string>;
    const razorpay = await getTenantRazorpayConfig(link.tenantId);

    let docSummary: Record<string, unknown> | null = null;
    if (link.billingDocumentId) {
      const [doc] = await db
        .select()
        .from(billingDocuments)
        .where(eq(billingDocuments.id, link.billingDocumentId))
        .limit(1);
      if (doc) {
        const items = await db
          .select({
            itemName: billingItems.itemName,
            quantity: billingItems.quantity,
            rate: billingItems.rate,
            taxPercent: billingItems.taxPercent,
            lineTotal: billingItems.lineTotal,
          })
          .from(billingItems)
          .where(eq(billingItems.documentId, doc.id))
          .orderBy(asc(billingItems.sortOrder));

        const totalAmt = Number(doc.totalAmount || 0);
        const paidAmt = Number(doc.amountPaid || 0);
        const dueAmt = Math.max(0, Math.round((totalAmt - paidAmt) * 100) / 100);

        docSummary = {
          docCode: doc.docCode,
          docType: doc.docType,
          issueDate: doc.issueDate,
          dueDate: doc.dueDate,
          status: doc.status,
          customerName: doc.customerName,
          companyName: doc.companyName,
          billToGstin: doc.billToGstin,
          taxMode: doc.taxMode,
          taxableAmount: Number(doc.taxableAmount || 0),
          cgstAmount: Number(doc.cgstAmount || 0),
          sgstAmount: Number(doc.sgstAmount || 0),
          igstAmount: Number(doc.igstAmount || 0),
          totalAmount: totalAmt,
          amountPaid: paidAmt,
          amountDue: dueAmt,
          items: items.map((it) => ({
            itemName: it.itemName,
            quantity: Number(it.quantity),
            rate: Number(it.rate),
            taxPercent: Number(it.taxPercent),
            lineTotal: Number(it.lineTotal),
          })),
        };
      }
    }

    const [latestTx] = await db
      .select({
        razorpayPaymentId: paymentTransactions.razorpayPaymentId,
        paymentMethod: paymentTransactions.paymentMethod,
        paidAt: paymentTransactions.paidAt,
        amountInr: paymentTransactions.amountInr,
      })
      .from(paymentTransactions)
      .where(and(eq(paymentTransactions.paymentLinkId, link.id), eq(paymentTransactions.status, 'captured')))
      .orderBy(desc(paymentTransactions.paidAt))
      .limit(1);

    return res.json({
      paymentLink: {
        token: link.token,
        title: link.title,
        customerName: link.customerName,
        customerEmail: link.customerEmail,
        customerPhone: link.customerPhone,
        amountInr: Number(link.amountInr),
        currency: link.currency,
        status: isExpired ? 'expired' : link.status,
        expiresAt: link.expiresAt,
        paidAt: link.paidAt,
      },
      seller: {
        companyName: bp.companyLegalName || tenantRow?.companyName || 'Digitace CRM',
        gstin: bp.gstin || tenantRow?.gstin || '',
        address: [bp.addressLine1, bp.addressLine2, bp.cityStatePin].filter(Boolean).join(', '),
        email: bp.email || tenantRow?.billingEmail || '',
        phone: bp.phones || tenantRow?.phone || '',
        upiId: bp.upiId || '',
      },
      document: docSummary,
      gateway: {
        configured: razorpay.configured,
        keyId: razorpay.configured ? razorpay.keyId : '',
        mode: razorpay.mode,
        themeColor: razorpay.themeColor,
        businessDisplayName: razorpay.businessDisplayName || bp.companyLegalName || tenantRow?.companyName || 'Digitace CRM',
      },
      receipt: latestTx
        ? {
            paymentId: latestTx.razorpayPaymentId,
            method: latestTx.paymentMethod,
            paidAt: latestTx.paidAt,
            amountInr: Number(latestTx.amountInr),
          }
        : null,
    });
  } catch (err) {
    console.error('Public payment link fetch error:', err);
    return res.status(500).json({ error: 'Unable to load payment details.' });
  }
});

// POST /api/payments/public/:token/order — Create Razorpay Order for public client payment link
router.post('/public/:token/order', async (req, res) => {
  try {
    await ensurePaymentTables();
    const token = String(req.params.token || '').trim();
    const [link] = await db.select().from(paymentLinks).where(eq(paymentLinks.token, token)).limit(1);
    if (!link) return res.status(404).json({ error: 'Payment link not found.' });
    if (link.status !== 'active') {
      return res.status(400).json({ error: `This payment link is already ${link.status}.` });
    }
    if (link.expiresAt && new Date(link.expiresAt) < new Date()) {
      return res.status(400).json({ error: 'This payment link has expired.' });
    }

    const razorpay = await getTenantRazorpayConfig(link.tenantId);
    if (!razorpay.configured) {
      return res.status(400).json({
        error: 'Online payment gateway is not configured by the merchant yet.',
      });
    }

    let payableInr = Number(link.amountInr);
    let docCode = link.title;
    if (link.billingDocumentId) {
      const [doc] = await db
        .select()
        .from(billingDocuments)
        .where(eq(billingDocuments.id, link.billingDocumentId))
        .limit(1);
      if (doc) {
        docCode = doc.docCode;
        const remaining = Math.max(0, Math.round((Number(doc.totalAmount || 0) - Number(doc.amountPaid || 0)) * 100) / 100);
        if (remaining < 1) {
          return res.status(400).json({ error: 'This invoice is already paid in full.' });
        }
        payableInr = Math.min(payableInr, remaining);
      }
    }

    const receiptCode = `PL_${link.id}_${Date.now().toString().slice(-6)}`;
    const order = await createRazorpayOrder({
      keyId: razorpay.keyId,
      keySecret: razorpay.keySecret,
      amountInr: payableInr,
      currency: razorpay.currency || link.currency || 'INR',
      receipt: receiptCode,
      notes: {
        tenantId: String(link.tenantId),
        paymentLinkId: String(link.id),
        docCode: docCode.slice(0, 60),
      },
    });

    await db.insert(paymentTransactions).values({
      tenantId: link.tenantId,
      purpose: 'payment_link',
      billingDocumentId: link.billingDocumentId,
      paymentLinkId: link.id,
      leadId: link.leadId,
      gateway: 'razorpay',
      mode: razorpay.mode,
      receiptCode,
      razorpayOrderId: order.id,
      amountInr: payableInr.toFixed(2),
      currency: order.currency,
      status: 'created',
      payerName: link.customerName,
      payerEmail: link.customerEmail,
      payerPhone: link.customerPhone,
      metadataJson: { docCode, paymentLinkToken: link.token },
    });

    return res.json({
      orderId: order.id,
      amountPaise: order.amount,
      amountInr: payableInr,
      currency: order.currency,
      keyId: razorpay.keyId,
      mode: razorpay.mode,
      businessName: razorpay.businessDisplayName,
      themeColor: razorpay.themeColor,
      description: `Payment for ${docCode}`,
      prefill: {
        name: link.customerName,
        email: link.customerEmail || '',
        contact: link.customerPhone || '',
      },
    });
  } catch (err: any) {
    console.error('Public order creation error:', err);
    return res.status(400).json({ error: err?.message || 'Failed to initiate payment order.' });
  }
});

// POST /api/payments/public/:token/verify — Verify Razorpay Checkout signature & capture payment
router.post('/public/:token/verify', async (req, res) => {
  try {
    await ensurePaymentTables();
    const token = String(req.params.token || '').trim();
    const { razorpay_order_id, razorpay_payment_id, razorpay_signature } = req.body as {
      razorpay_order_id?: string;
      razorpay_payment_id?: string;
      razorpay_signature?: string;
    };

    if (!razorpay_order_id || !razorpay_payment_id || !razorpay_signature) {
      return res.status(400).json({ error: 'Missing Razorpay payment verification fields.' });
    }

    const [link] = await db.select().from(paymentLinks).where(eq(paymentLinks.token, token)).limit(1);
    if (!link) return res.status(404).json({ error: 'Payment link not found.' });

    const [txRow] = await db
      .select()
      .from(paymentTransactions)
      .where(
        and(
          eq(paymentTransactions.razorpayOrderId, razorpay_order_id),
          eq(paymentTransactions.paymentLinkId, link.id),
          eq(paymentTransactions.tenantId, link.tenantId)
        )
      )
      .limit(1);
    if (!txRow) {
      return res.status(404).json({ error: 'Matching payment order not found for this payment link.' });
    }

    const razorpay = await getTenantRazorpayConfig(link.tenantId);
    if (!razorpay.configured) {
      return res.status(400).json({ error: 'Razorpay gateway is not configured.' });
    }

    const sigValid = verifyRazorpayCheckoutSignature({
      orderId: razorpay_order_id,
      paymentId: razorpay_payment_id,
      signature: razorpay_signature,
      keySecret: razorpay.keySecret,
    });
    if (!sigValid) {
      return res.status(400).json({ error: 'Payment signature verification failed.' });
    }

    const paymentDetails = await fetchAndCaptureRazorpayPayment({
      keyId: razorpay.keyId,
      keySecret: razorpay.keySecret,
      paymentId: razorpay_payment_id,
      expectedAmountPaise: Math.round(Number(txRow.amountInr) * 100),
      expectedOrderId: razorpay_order_id,
      currency: txRow.currency,
    });

    const settled = await settleInvoicePaymentTransaction({
      razorpayOrderId: razorpay_order_id,
      razorpayPaymentId: razorpay_payment_id,
      razorpaySignature: razorpay_signature,
      signatureVerified: true,
      paymentMethod: paymentDetails.method || 'online',
      payerEmail: paymentDetails.email || link.customerEmail,
      payerPhone: paymentDetails.contact || link.customerPhone,
      payerName: link.customerName,
      paidAmountInr: Number(paymentDetails.amount) / 100,
    });

    return res.json({
      verified: true,
      alreadySettled: settled.alreadySettled,
      transaction: settled.transaction,
      documentStatus: settled.document?.status || 'Paid',
      amountPaid: Number(settled.document?.amountPaid || txRow.amountInr),
    });
  } catch (err: any) {
    console.error('Public payment verify error:', err);
    return res.status(400).json({ error: err?.message || 'Payment verification failed.' });
  }
});

// ==========================================
// 2. SAAS SUBSCRIPTION ONLINE PAYMENT ROUTES
// ==========================================

// GET /api/payments/saas/status — Check if Platform Razorpay is configured for SaaS upgrades
router.get('/saas/status', requireAuth, async (_req: AuthRequest, res) => {
  try {
    await ensurePaymentTables();
    const cfg = await getPlatformRazorpayConfig();
    return res.json({
      configured: cfg.configured,
      keyId: cfg.configured ? cfg.keyId : '',
      mode: cfg.mode,
      businessName: 'Digitace Tech Solutions Pvt. Ltd.',
      themeColor: '#FF4638',
    });
  } catch (err) {
    console.error('SaaS payment status error:', err);
    return res.status(500).json({ error: 'Failed to check online payment availability.' });
  }
});

// POST /api/payments/saas/create-order — Initiate Razorpay order for workspace SaaS subscription upgrade
router.post('/saas/create-order', requireAuth, async (req: AuthRequest, res) => {
  try {
    await ensurePaymentTables();
    if (!['super_admin', 'admin'].includes(req.currentUser!.roleSlug)) {
      return res.status(403).json({ error: 'Only Super Admin or Admin can purchase workspace subscriptions.' });
    }

    const platformCfg = await getPlatformRazorpayConfig();
    if (!platformCfg.configured) {
      return res.status(400).json({
        error: 'Online Razorpay checkout is not configured yet. Please configure Razorpay API keys in Online Payments > Gateway Setup.',
      });
    }

    const { planSlug, billingCycle, gstin, billingEmail } = req.body as {
      planSlug?: string;
      billingCycle?: 'monthly' | 'annual';
      gstin?: string;
      billingEmail?: string;
    };

    const tenantId = req.currentUser!.tenantId;
    const [currentTenant, tenantContactRows] = await Promise.all([
      resolveTenantContext(tenantId),
      db
        .select({ billingEmail: tenants.billingEmail, phone: tenants.phone })
        .from(tenants)
        .where(eq(tenants.id, tenantId))
        .limit(1),
    ]);
    const tenantContact = tenantContactRows[0];
    const targetSlug = (planSlug || currentTenant.planSlug || 'growth').toLowerCase();

    const [plan] = await db
      .select()
      .from(subscriptionPlans)
      .where(and(eq(subscriptionPlans.slug, targetSlug), eq(subscriptionPlans.isActive, true)))
      .limit(1);
    if (!plan) {
      return res.status(404).json({ error: 'Selected subscription plan not found.' });
    }
    if (plan.monthlyPriceInr <= 0) {
      return res.status(400).json({
        error: 'Enterprise uses custom pricing. Contact sales (+91 92056 00434) to activate your custom license.',
      });
    }

    const cycle = billingCycle === 'annual' ? 'annual' : 'monthly';
    const baseAmount = cycle === 'annual' ? plan.annualMonthlyPriceInr * 12 : plan.monthlyPriceInr;
    const gstAmount = Math.round(baseAmount * 0.18 * 100) / 100;
    const totalAmount = Math.round((baseAmount + gstAmount) * 100) / 100;

    const receiptCode = `SAAS_${tenantId}_${Date.now().toString().slice(-6)}`;
    const order = await createRazorpayOrder({
      keyId: platformCfg.keyId,
      keySecret: platformCfg.keySecret,
      amountInr: totalAmount,
      currency: 'INR',
      receipt: receiptCode,
      notes: {
        purpose: 'saas_subscription',
        tenantId: String(tenantId),
        planSlug: plan.slug,
        billingCycle: cycle,
      },
    });

    await db.insert(paymentTransactions).values({
      tenantId,
      purpose: 'saas_subscription',
      initiatedByUserId: req.currentUser!.id,
      gateway: 'razorpay',
      mode: platformCfg.mode,
      receiptCode,
      razorpayOrderId: order.id,
      amountInr: totalAmount.toFixed(2),
      currency: order.currency,
      status: 'created',
      payerName: currentTenant.companyName,
      payerEmail: billingEmail?.trim().toLowerCase() || req.currentUser!.email,
      metadataJson: {
        planSlug: plan.slug,
        planName: plan.name,
        billingCycle: cycle,
        baseAmountInr: baseAmount,
        gstAmountInr: gstAmount,
        gstin: gstin?.trim().toUpperCase() || '',
        billingEmail: billingEmail?.trim().toLowerCase() || tenantContact?.billingEmail || req.currentUser!.email,
      },
    });

    return res.json({
      orderId: order.id,
      amountPaise: order.amount,
      amountInr: totalAmount,
      currency: order.currency,
      keyId: platformCfg.keyId,
      mode: platformCfg.mode,
      businessName: 'Digitace Tech Solutions Pvt. Ltd.',
      description: `${plan.name} Plan (${cycle}) + 18% GST`,
      themeColor: '#FF4638',
      prefill: {
        name: req.currentUser!.fullName,
        email: billingEmail?.trim() || req.currentUser!.email,
        contact: tenantContact?.phone || '',
      },
    });
  } catch (err: any) {
    console.error('SaaS create order error:', err);
    return res.status(400).json({ error: err?.message || 'Failed to create subscription payment order.' });
  }
});

// POST /api/payments/saas/verify — Verify Razorpay Checkout & activate paid workspace subscription
router.post('/saas/verify', requireAuth, async (req: AuthRequest, res) => {
  try {
    await ensurePaymentTables();
    if (!['super_admin', 'admin'].includes(req.currentUser!.roleSlug)) {
      return res.status(403).json({ error: 'Only Super Admin or Admin can verify subscription payments.' });
    }

    const { razorpay_order_id, razorpay_payment_id, razorpay_signature } = req.body as {
      razorpay_order_id?: string;
      razorpay_payment_id?: string;
      razorpay_signature?: string;
    };

    if (!razorpay_order_id || !razorpay_payment_id || !razorpay_signature) {
      return res.status(400).json({ error: 'Missing Razorpay payment verification details.' });
    }

    const tenantId = req.currentUser!.tenantId;
    const [txRow] = await db
      .select()
      .from(paymentTransactions)
      .where(
        and(
          eq(paymentTransactions.razorpayOrderId, razorpay_order_id),
          eq(paymentTransactions.tenantId, tenantId),
          eq(paymentTransactions.purpose, 'saas_subscription')
        )
      )
      .limit(1);

    if (!txRow) {
      return res.status(404).json({ error: 'Subscription payment order not found.' });
    }

    const platformCfg = await getPlatformRazorpayConfig();
    if (!platformCfg.configured) {
      return res.status(400).json({ error: 'Platform Razorpay credentials are missing.' });
    }

    const sigValid = verifyRazorpayCheckoutSignature({
      orderId: razorpay_order_id,
      paymentId: razorpay_payment_id,
      signature: razorpay_signature,
      keySecret: platformCfg.keySecret,
    });
    if (!sigValid) {
      return res.status(400).json({ error: 'Payment signature verification failed.' });
    }

    const paymentDetails = await fetchAndCaptureRazorpayPayment({
      keyId: platformCfg.keyId,
      keySecret: platformCfg.keySecret,
      paymentId: razorpay_payment_id,
      expectedAmountPaise: Math.round(Number(txRow.amountInr) * 100),
      expectedOrderId: razorpay_order_id,
      currency: txRow.currency,
    });

    const settled = await settleSaasSubscriptionTransaction({
      razorpayOrderId: razorpay_order_id,
      razorpayPaymentId: razorpay_payment_id,
      razorpaySignature: razorpay_signature,
      signatureVerified: true,
      paymentMethod: paymentDetails.method || 'online',
      payerEmail: paymentDetails.email || req.currentUser!.email,
      payerPhone: paymentDetails.contact || null,
    });

    const updatedTenant = await resolveTenantContext(tenantId);
    await logAudit({
      tenantId,
      userId: req.currentUser!.id,
      action: 'saas_subscription_paid_razorpay',
      module: 'saas',
      entityType: 'tenant',
      entityId: tenantId,
      newValues: {
        razorpayOrderId: razorpay_order_id,
        razorpayPaymentId: razorpay_payment_id,
        invoiceNumber: settled.invoice?.invoiceNumber,
      },
      req,
    });

    return res.json({
      verified: true,
      tenant: updatedTenant,
      invoice: settled.invoice,
      transaction: settled.transaction,
    });
  } catch (err: any) {
    console.error('SaaS payment verify error:', err);
    return res.status(400).json({ error: err?.message || 'Subscription payment verification failed.' });
  }
});

// ==========================================
// 3. CRM WORKSPACE PAYMENT GATEWAY & INVOICE COLLECTION
// ==========================================

// GET /api/payments/overview — Gateway setup status, webhook URL, transactions, payment links & collectable invoices
router.get('/overview', requireAuth, requirePermission('billing:view'), async (req: AuthRequest, res) => {
  try {
    await ensurePaymentTables();
    const user = req.currentUser!;
    const tenantId = user.tenantId;
    await ensureTenantRazorpayIntegration(tenantId);

    const [gateway, settings, allowedIds] = await Promise.all([
      getTenantRazorpayConfig(tenantId),
      getTenantRazorpaySettings(tenantId),
      getAccessibleSubordinateIds(user),
    ]);

    const txRows = await db
      .select()
      .from(paymentTransactions)
      .where(eq(paymentTransactions.tenantId, tenantId))
      .orderBy(desc(paymentTransactions.createdAt))
      .limit(100);

    const linkRows = await db
      .select()
      .from(paymentLinks)
      .where(eq(paymentLinks.tenantId, tenantId))
      .orderBy(desc(paymentLinks.createdAt))
      .limit(100);

    const docConditions = [
      eq(billingDocuments.tenantId, tenantId),
      or(eq(billingDocuments.docType, 'tax_invoice'), eq(billingDocuments.docType, 'proforma_invoice'), eq(billingDocuments.docType, 'quotation'))!,
      ne(billingDocuments.status, 'Cancelled'),
    ];
    if (allowedIds.length > 0) {
      const accessibleLeads = await db
        .select({ id: leads.id })
        .from(leads)
        .where(and(eq(leads.tenantId, tenantId), inArray(leads.assignedToId, allowedIds)));
      const accessibleLeadIds = accessibleLeads.map((l) => l.id);
      if (accessibleLeadIds.length > 0) {
        docConditions.push(
          or(inArray(billingDocuments.createdById, allowedIds), inArray(billingDocuments.leadId, accessibleLeadIds))!
        );
      } else {
        docConditions.push(inArray(billingDocuments.createdById, allowedIds));
      }
    }

    const docs = await db
      .select()
      .from(billingDocuments)
      .where(and(...docConditions))
      .orderBy(desc(billingDocuments.createdAt))
      .limit(120);

    const docMap = new Map(docs.map((d) => [d.id, d]));
    const origin = getPublicOrigin(req);

    const enrichedTx = txRows.map((tx) => {
      const doc = tx.billingDocumentId ? docMap.get(tx.billingDocumentId) : null;
      return {
        ...tx,
        amountInr: Number(tx.amountInr || 0),
        docCode: doc?.docCode || (tx.metadataJson?.docCode as string) || null,
        docType: doc?.docType || null,
      };
    });

    const enrichedLinks = linkRows.map((l) => {
      const doc = l.billingDocumentId ? docMap.get(l.billingDocumentId) : null;
      return {
        ...l,
        amountInr: Number(l.amountInr || 0),
        docCode: doc?.docCode || null,
        docType: doc?.docType || null,
        shareUrl: `${origin}/?pay=${l.token}`,
      };
    });

    const collectableDocs = docs
      .map((d) => {
        const total = Number(d.totalAmount || 0);
        const paid = Number(d.amountPaid || 0);
        const due = Math.max(0, Math.round((total - paid) * 100) / 100);
        return {
          id: d.id,
          docCode: d.docCode,
          docType: d.docType,
          customerName: d.customerName,
          companyName: d.companyName,
          billToEmail: d.billToEmail,
          billToPhone: d.billToPhone,
          status: d.status,
          issueDate: d.issueDate,
          totalAmount: total,
          amountPaid: paid,
          amountDue: due,
        };
      })
      .filter((d) => d.amountDue >= 1);

    const capturedTx = enrichedTx.filter((t) => t.status === 'captured');
    const totalCollectedInr = capturedTx.reduce((sum, t) => sum + t.amountInr, 0);

    return res.json({
      gateway: {
        configured: gateway.configured,
        source: gateway.source,
        status: gateway.status,
        isEnabled: gateway.isEnabled,
        keyId: gateway.keyId,
        mode: gateway.mode,
        currency: gateway.currency,
        businessDisplayName: gateway.businessDisplayName,
        themeColor: gateway.themeColor,
        hasKeySecret: gateway.hasKeySecret,
        maskedKeySecret: gateway.maskedKeySecret,
        hasWebhookSecret: gateway.hasWebhookSecret,
        maskedWebhookSecret: gateway.maskedWebhookSecret,
        lastSyncAt: gateway.lastSyncAt,
        lastError: gateway.lastError,
      },
      settings,
      webhookUrl: `${origin}/api/webhooks/razorpay`,
      transactions: enrichedTx,
      paymentLinks: enrichedLinks,
      collectableDocs,
      stats: {
        totalCollectedInr,
        capturedCount: capturedTx.length,
        pendingCount: enrichedTx.filter((t) => t.status === 'created').length,
        failedCount: enrichedTx.filter((t) => t.status === 'failed').length,
        activeLinksCount: enrichedLinks.filter((l) => l.status === 'active').length,
      },
    });
  } catch (err) {
    console.error('Payments overview error:', err);
    return res.status(500).json({ error: 'Failed to load online payments workspace.' });
  }
});

// PATCH /api/payments/settings — Save Razorpay Key ID, encrypted Key Secret, Webhook Secret & checkout preferences
router.patch(
  '/settings',
  requireAuth,
  requireActiveSubscription,
  requirePermission('integrations:manage'),
  async (req: AuthRequest, res) => {
    try {
      await ensurePaymentTables();
      const user = req.currentUser!;
      const tenantId = user.tenantId;
      await ensureTenantRazorpayIntegration(tenantId);

      const {
        keyId,
        keySecret,
        webhookSecret,
        mode,
        currency,
        autoAttachPayLinkOnInvoiceEmail,
        defaultCurrency,
        businessDisplayName,
        themeColor,
      } = req.body as {
        keyId?: string;
        keySecret?: string;
        webhookSecret?: string;
        mode?: string;
        currency?: string;
        autoAttachPayLinkOnInvoiceEmail?: boolean;
        defaultCurrency?: string;
        businessDisplayName?: string;
        themeColor?: string;
      };

      if (keyId && keyId.trim() && !keyId.trim().startsWith('rzp_')) {
        return res.status(400).json({
          error: 'Invalid Razorpay Key ID format. Key IDs start with rzp_test_ or rzp_live_.',
        });
      }

      const [integ] = await db
        .select()
        .from(integrations)
        .where(and(eq(integrations.tenantId, tenantId), eq(integrations.platform, 'razorpay')))
        .limit(1);

      const existingCfg = (integ?.configJson || {}) as Record<string, unknown>;
      const nextCfg = saveKeyMaterialPatch(existingCfg, {
        keyId,
        keySecret,
        webhookSecret,
        mode,
        currency: currency || defaultCurrency,
      });

      const keyChanged =
        (keyId !== undefined && String(keyId).trim() !== String(existingCfg.keyId || '')) ||
        Boolean(keySecret && !keySecret.includes('••') && !keySecret.includes('*'));

      if (integ) {
        await db
          .update(integrations)
          .set({
            configJson: nextCfg,
            isEnabled: Boolean(nextCfg.keyId && nextCfg.keySecret),
            status: keyChanged ? 'not_configured' : integ.status,
            lastError: keyChanged ? null : integ.lastError,
            updatedAt: new Date(),
          })
          .where(eq(integrations.id, integ.id));
      }

      const settings = await saveTenantRazorpaySettings(tenantId, user.id, {
        autoAttachPayLinkOnInvoiceEmail,
        defaultCurrency: currency || defaultCurrency,
        businessDisplayName,
        themeColor,
      });

      const updatedGateway = await getTenantRazorpayConfig(tenantId);

      await logAudit({
        tenantId,
        userId: user.id,
        action: 'razorpay_settings_updated',
        module: 'payments',
        entityType: 'integration',
        entityId: 'razorpay',
        newValues: { keyId: updatedGateway.keyId, mode: updatedGateway.mode, hasKeySecret: updatedGateway.hasKeySecret },
        req,
      });

      return res.json({
        gateway: {
          configured: updatedGateway.configured,
          source: updatedGateway.source,
          status: updatedGateway.status,
          isEnabled: updatedGateway.isEnabled,
          keyId: updatedGateway.keyId,
          mode: updatedGateway.mode,
          currency: updatedGateway.currency,
          businessDisplayName: updatedGateway.businessDisplayName,
          themeColor: updatedGateway.themeColor,
          hasKeySecret: updatedGateway.hasKeySecret,
          maskedKeySecret: updatedGateway.maskedKeySecret,
          hasWebhookSecret: updatedGateway.hasWebhookSecret,
          maskedWebhookSecret: updatedGateway.maskedWebhookSecret,
          lastSyncAt: updatedGateway.lastSyncAt,
          lastError: updatedGateway.lastError,
        },
        settings,
      });
    } catch (err) {
      console.error('Update Razorpay settings error:', err);
      return res.status(500).json({ error: 'Failed to save Razorpay gateway settings.' });
    }
  }
);

// POST /api/payments/test — Live API credential test against Razorpay API
router.post(
  '/test',
  requireAuth,
  requireActiveSubscription,
  requirePermission('integrations:manage'),
  async (req: AuthRequest, res) => {
    try {
      await ensurePaymentTables();
      const user = req.currentUser!;
      const tenantId = user.tenantId;
      await ensureTenantRazorpayIntegration(tenantId);

      const cfg = await getTenantRazorpayConfig(tenantId);
      const [integ] = await db
        .select()
        .from(integrations)
        .where(and(eq(integrations.tenantId, tenantId), eq(integrations.platform, 'razorpay')))
        .limit(1);

      const result = await verifyRazorpayCredentials({
        keyId: cfg.keyId,
        keySecret: cfg.keySecret,
      });

      if (integ) {
        await db
          .update(integrations)
          .set({
            status: result.verified ? 'verified' : 'error',
            isEnabled: result.verified,
            lastSyncAt: result.verified ? new Date() : integ.lastSyncAt,
            lastError: result.verified ? null : result.message,
            updatedAt: new Date(),
          })
          .where(eq(integrations.id, integ.id));

        await db.insert(integrationLogs).values({
          tenantId,
          integrationId: integ.id,
          platform: 'razorpay',
          direction: 'sync',
          status: result.verified ? 'success' : 'failed',
          errorMessage: result.verified ? null : result.message,
          payloadSample: { action: 'verify_razorpay', mode: result.mode, keyId: cfg.keyId },
        });
      }

      return res.status(result.verified ? 200 : 400).json(result);
    } catch (err: any) {
      console.error('Test Razorpay error:', err);
      return res.status(500).json({ verified: false, error: err?.message || 'Razorpay connection test failed.' });
    }
  }
);

// POST /api/payments/invoice/:id/order — Create Razorpay Order to collect invoice payment inside CRM
router.post(
  '/invoice/:id/order',
  requireAuth,
  requireActiveSubscription,
  requirePermission('billing:manage'),
  async (req: AuthRequest, res) => {
    try {
      await ensurePaymentTables();
      const id = Number(req.params.id);
      if (!Number.isInteger(id)) return res.status(400).json({ error: 'Invalid billing document ID.' });

      const user = req.currentUser!;
      const tenantId = user.tenantId;
      const [doc] = await db
        .select()
        .from(billingDocuments)
        .where(and(eq(billingDocuments.id, id), eq(billingDocuments.tenantId, tenantId)))
        .limit(1);
      if (!doc) return res.status(404).json({ error: 'Billing document not found.' });
      if (doc.docType === 'credit_note') {
        return res.status(400).json({ error: 'Online payments cannot be collected against a Credit Note.' });
      }

      const allowedIds = await getAccessibleSubordinateIds(user);
      if (allowedIds.length > 0 && doc.createdById && !allowedIds.includes(doc.createdById)) {
        if (doc.leadId) {
          const [lead] = await db.select().from(leads).where(eq(leads.id, doc.leadId)).limit(1);
          if (!lead || !(await canAccessLead(user, lead))) {
            return res.status(403).json({ error: 'Forbidden' });
          }
        } else {
          return res.status(403).json({ error: 'Forbidden' });
        }
      }

      const razorpay = await getTenantRazorpayConfig(tenantId);
      if (!razorpay.configured) {
        return res.status(400).json({
          error: 'Razorpay payment gateway is not configured yet. Set up your Key ID & Key Secret under Online Payments.',
        });
      }

      const total = Number(doc.totalAmount || 0);
      const paid = Number(doc.amountPaid || 0);
      const remaining = Math.max(0, Math.round((total - paid) * 100) / 100);
      if (remaining < 1) {
        return res.status(400).json({ error: 'This document is already paid in full.' });
      }

      const requestedAmt = req.body?.amountInr ? Number(req.body.amountInr) : remaining;
      const payableInr =
        Number.isFinite(requestedAmt) && requestedAmt >= 1 ? Math.min(remaining, Math.round(requestedAmt * 100) / 100) : remaining;

      const receiptCode = `INV_${doc.id}_${Date.now().toString().slice(-6)}`;
      const order = await createRazorpayOrder({
        keyId: razorpay.keyId,
        keySecret: razorpay.keySecret,
        amountInr: payableInr,
        currency: razorpay.currency || 'INR',
        receipt: receiptCode,
        notes: {
          tenantId: String(tenantId),
          billingDocumentId: String(doc.id),
          docCode: doc.docCode,
        },
      });

      await db.insert(paymentTransactions).values({
        tenantId,
        purpose: 'invoice_payment',
        billingDocumentId: doc.id,
        leadId: doc.leadId,
        initiatedByUserId: user.id,
        gateway: 'razorpay',
        mode: razorpay.mode,
        receiptCode,
        razorpayOrderId: order.id,
        amountInr: payableInr.toFixed(2),
        currency: order.currency,
        status: 'created',
        payerName: doc.companyName || doc.customerName,
        payerEmail: doc.billToEmail,
        payerPhone: doc.billToPhone,
        metadataJson: { docCode: doc.docCode, docType: doc.docType },
      });

      return res.json({
        orderId: order.id,
        amountPaise: order.amount,
        amountInr: payableInr,
        currency: order.currency,
        keyId: razorpay.keyId,
        mode: razorpay.mode,
        businessName: razorpay.businessDisplayName,
        themeColor: razorpay.themeColor,
        description: `${doc.docCode} — ${doc.companyName || doc.customerName}`,
        prefill: {
          name: doc.customerName,
          email: doc.billToEmail || '',
          contact: doc.billToPhone || '',
        },
      });
    } catch (err: any) {
      console.error('Create invoice payment order error:', err);
      return res.status(400).json({ error: err?.message || 'Failed to initiate Razorpay payment.' });
    }
  }
);

// POST /api/payments/invoice/:id/verify — Verify Razorpay Checkout signature & mark invoice paid
router.post(
  '/invoice/:id/verify',
  requireAuth,
  requireActiveSubscription,
  requirePermission('billing:manage'),
  async (req: AuthRequest, res) => {
    try {
      await ensurePaymentTables();
      const id = Number(req.params.id);
      const user = req.currentUser!;
      const tenantId = user.tenantId;
      const { razorpay_order_id, razorpay_payment_id, razorpay_signature } = req.body as {
        razorpay_order_id?: string;
        razorpay_payment_id?: string;
        razorpay_signature?: string;
      };

      if (!Number.isInteger(id) || !razorpay_order_id || !razorpay_payment_id || !razorpay_signature) {
        return res.status(400).json({ error: 'Missing Razorpay payment verification parameters.' });
      }

      const [txRow] = await db
        .select()
        .from(paymentTransactions)
        .where(
          and(
            eq(paymentTransactions.razorpayOrderId, razorpay_order_id),
            eq(paymentTransactions.billingDocumentId, id),
            eq(paymentTransactions.tenantId, tenantId)
          )
        )
        .limit(1);
      if (!txRow) {
        return res.status(404).json({ error: 'Payment order not found for this document.' });
      }

      const razorpay = await getTenantRazorpayConfig(tenantId);
      if (!razorpay.configured) {
        return res.status(400).json({ error: 'Razorpay gateway is not configured.' });
      }

      const sigValid = verifyRazorpayCheckoutSignature({
        orderId: razorpay_order_id,
        paymentId: razorpay_payment_id,
        signature: razorpay_signature,
        keySecret: razorpay.keySecret,
      });
      if (!sigValid) {
        return res.status(400).json({ error: 'Razorpay signature verification failed.' });
      }

      const paymentDetails = await fetchAndCaptureRazorpayPayment({
        keyId: razorpay.keyId,
        keySecret: razorpay.keySecret,
        paymentId: razorpay_payment_id,
        expectedAmountPaise: Math.round(Number(txRow.amountInr) * 100),
        expectedOrderId: razorpay_order_id,
        currency: txRow.currency,
      });

      const settled = await settleInvoicePaymentTransaction({
        razorpayOrderId: razorpay_order_id,
        razorpayPaymentId: razorpay_payment_id,
        razorpaySignature: razorpay_signature,
        signatureVerified: true,
        paymentMethod: paymentDetails.method || 'online',
        payerEmail: paymentDetails.email || txRow.payerEmail,
        payerPhone: paymentDetails.contact || txRow.payerPhone,
        payerName: txRow.payerName,
        paidAmountInr: Number(paymentDetails.amount) / 100,
      });

      await logAudit({
        tenantId,
        userId: user.id,
        action: 'invoice_payment_captured',
        module: 'payments',
        entityType: 'billing_document',
        entityId: id,
        newValues: {
          razorpayOrderId: razorpay_order_id,
          razorpayPaymentId: razorpay_payment_id,
          amountInr: txRow.amountInr,
        },
        req,
      });

      return res.json({
        verified: true,
        alreadySettled: settled.alreadySettled,
        transaction: settled.transaction,
        document: settled.document,
      });
    } catch (err: any) {
      console.error('Invoice payment verification error:', err);
      return res.status(400).json({ error: err?.message || 'Payment verification failed.' });
    }
  }
);

// POST /api/payments/invoice/:id/link — Generate a shareable tokenized online payment link for an invoice
router.post(
  '/invoice/:id/link',
  requireAuth,
  requireActiveSubscription,
  requirePermission('billing:manage'),
  async (req: AuthRequest, res) => {
    try {
      await ensurePaymentTables();
      const id = Number(req.params.id);
      if (!Number.isInteger(id)) return res.status(400).json({ error: 'Invalid document ID.' });

      const user = req.currentUser!;
      const tenantId = user.tenantId;
      const [doc] = await db
        .select()
        .from(billingDocuments)
        .where(and(eq(billingDocuments.id, id), eq(billingDocuments.tenantId, tenantId)))
        .limit(1);
      if (!doc) return res.status(404).json({ error: 'Billing document not found.' });

      const allowedIds = await getAccessibleSubordinateIds(user);
      if (allowedIds.length > 0 && doc.createdById && !allowedIds.includes(doc.createdById)) {
        if (doc.leadId) {
          const [lead] = await db.select().from(leads).where(eq(leads.id, doc.leadId)).limit(1);
          if (!lead || !(await canAccessLead(user, lead))) {
            return res.status(403).json({ error: 'Forbidden' });
          }
        } else {
          return res.status(403).json({ error: 'Forbidden' });
        }
      }

      const amountInr = req.body?.amountInr ? Number(req.body.amountInr) : undefined;
      const expiresInDays = req.body?.expiresInDays ? Number(req.body.expiresInDays) : 30;
      const link = await getOrCreateInvoicePaymentLink({
        tenantId,
        billingDocumentId: id,
        createdById: user.id,
        amountInr,
        expiresInDays,
      });

      const origin = getPublicOrigin(req);
      const shareUrl = `${origin}/?pay=${link.token}`;

      await logAudit({
        tenantId,
        userId: user.id,
        action: 'payment_link_generated',
        module: 'payments',
        entityType: 'payment_link',
        entityId: link.id,
        newValues: { docCode: doc.docCode, amountInr: link.amountInr },
        req,
      });

      return res.status(201).json({
        link: {
          ...link,
          amountInr: Number(link.amountInr),
          shareUrl,
        },
      });
    } catch (err: any) {
      console.error('Create payment link error:', err);
      return res.status(400).json({ error: err?.message || 'Failed to generate payment link.' });
    }
  }
);

// DELETE /api/payments/links/:linkId — Cancel an active payment link
router.delete(
  '/links/:linkId',
  requireAuth,
  requireActiveSubscription,
  requirePermission('billing:manage'),
  async (req: AuthRequest, res) => {
    try {
      await ensurePaymentTables();
      const linkId = Number(req.params.linkId);
      if (!Number.isInteger(linkId)) return res.status(400).json({ error: 'Invalid link ID.' });

      const tenantId = req.currentUser!.tenantId;
      const [updated] = await db
        .update(paymentLinks)
        .set({ status: 'cancelled', updatedAt: new Date() })
        .where(and(eq(paymentLinks.id, linkId), eq(paymentLinks.tenantId, tenantId)))
        .returning();
      if (!updated) return res.status(404).json({ error: 'Payment link not found.' });

      return res.json({ cancelled: true });
    } catch (err) {
      console.error('Cancel payment link error:', err);
      return res.status(500).json({ error: 'Failed to cancel payment link.' });
    }
  }
);

export default router;
