import crypto from 'node:crypto';
import { Request, Router } from 'express';
import { and, eq, or, sql } from 'drizzle-orm';
import { db } from '../db/index.ts';
import { ensureSystemDefaults } from '../db/seedDefaults.ts';
import {
  integrationAccounts,
  integrationLogs,
  integrations,
  leadActivities,
  leads,
  paymentTransactions,
  tenants,
  webhookEvents,
  whatsappLogs,
} from '../db/schema.ts';
import { decryptSecret, normalizeEmail, normalizePhone } from '../lib/crypto.ts';
import { enforceTenantMonthlyLeadLimit, resolveTenantContext } from '../middleware/auth.ts';
import { autoAssignLead } from '../services/assignmentEngine.ts';
import {
  ensurePaymentTables,
  getTenantRazorpayConfig,
  settleInvoicePaymentTransaction,
  settleSaasSubscriptionTransaction,
  verifyRazorpayWebhookSignature,
} from '../services/razorpayService.ts';
import { findDuplicateLead, generateNextLeadCode } from './leads.ts';

const router = Router();

async function resolveWebhookContext(
  req: Request,
  platform: string,
  matchConfig?: (cfg: Record<string, string>) => boolean
) {
  await ensureSystemDefaults();
  const tenantParam = req.query.tenant?.toString().trim();
  if (tenantParam) {
    const [t] = await db
      .select()
      .from(tenants)
      .where(or(eq(tenants.tenantCode, tenantParam), eq(tenants.slug, tenantParam)))
      .limit(1);
    if (t) {
      const [integ] = await db
        .select()
        .from(integrations)
        .where(and(eq(integrations.tenantId, t.id), eq(integrations.platform, platform)))
        .limit(1);
      return { tenantId: t.id, integration: integ || null };
    }
  }

  const platformIntegs = await db.select().from(integrations).where(eq(integrations.platform, platform));
  if (matchConfig) {
    const matched = platformIntegs.find((i) => matchConfig((i.configJson || {}) as Record<string, string>));
    if (matched && matched.tenantId) {
      return { tenantId: matched.tenantId, integration: matched };
    }
  }

  const [ownerTenant] = await db.select().from(tenants).where(eq(tenants.isPlatformOwner, true)).limit(1);
  const fallbackTenantId = ownerTenant?.id || platformIntegs[0]?.tenantId || 1;
  const fallbackInteg = platformIntegs.find((i) => i.tenantId === fallbackTenantId) || platformIntegs[0] || null;
  return { tenantId: fallbackTenantId, integration: fallbackInteg };
}

// 1. Meta Lead Ads Webhook Verification (GET)
router.get('/meta', async (req, res) => {
  const mode = req.query['hub.mode'];
  const token = String(req.query['hub.verify_token'] || '');
  const challenge = req.query['hub.challenge'];

  const { integration: metaInteg } = await resolveWebhookContext(req, 'meta_ads', (cfg) => Boolean(token && cfg.verifyToken === token));
  const cfg = (metaInteg?.configJson || {}) as Record<string, string>;
  const expectedToken = cfg.verifyToken || process.env.META_VERIFY_TOKEN;

  if (mode === 'subscribe' && expectedToken && token === expectedToken) {
    return res.status(200).send(challenge);
  }
  return res.status(403).json({ error: 'Meta webhook verification failed.' });
});

// 2. Meta Lead Ads Webhook Receiver (POST)
router.post('/meta', async (req, res) => {
  try {
    const body = req.body as Record<string, any>;
    const { tenantId, integration: metaInteg } = await resolveWebhookContext(req, 'meta_ads');
    const tenantSummary = await resolveTenantContext(tenantId);
    if (tenantSummary.isTrialExpired) {
      return res.status(402).json({ error: 'Tenant subscription expired or suspended.' });
    }

    const cfg = (metaInteg?.configJson || {}) as Record<string, string>;
    const appSecret = cfg.appSecret || process.env.META_APP_SECRET;

    let signatureValid = true;
    const sigHeader = req.headers['x-hub-signature-256']?.toString();
    if (appSecret) {
      if (!sigHeader) {
        signatureValid = false;
      } else {
        const expected = 'sha256=' + crypto.createHmac('sha256', appSecret).update(JSON.stringify(body)).digest('hex');
        signatureValid = sigHeader === expected;
      }
    }

    if (!signatureValid) {
      return res.status(401).json({ error: 'Invalid Meta X-Hub-Signature-256.' });
    }

    const entries = Array.isArray(body.entry) ? body.entry : [];
    let createdCount = 0;

    for (const entry of entries) {
      const changes = Array.isArray(entry.changes) ? entry.changes : [];
      for (const change of changes) {
        const val = change.value || {};
        const leadgenId = String(val.leadgen_id || entry.id || `${Date.now()}`);
        const eventId = `meta_${leadgenId}`;

        // Duplicate webhook check
        const [dupEvent] = await db
          .select()
          .from(webhookEvents)
          .where(
            and(
              eq(webhookEvents.tenantId, tenantId),
              eq(webhookEvents.platform, 'meta_ads'),
              eq(webhookEvents.eventId, eventId)
            )
          )
          .limit(1);
        if (dupEvent) continue;

        const [wh] = await db
          .insert(webhookEvents)
          .values({
            tenantId,
            platform: 'meta_ads',
            eventId,
            eventType: change.field || 'leadgen',
            signatureValid,
            payloadJson: body,
            status: 'received',
          })
          .returning();

        // Fetch full lead details from Graph API if page access token is configured
        let customerName = val.full_name || 'Meta Lead';
        let phone = val.phone_number || '';
        let email = val.email || null;
        let campaignName = val.campaign_name || null;
        let adSetName = val.adset_name || null;
        let adName = val.ad_name || null;

        if (val.leadgen_id && metaInteg) {
          const [acc] = await db
            .select()
            .from(integrationAccounts)
            .where(and(eq(integrationAccounts.integrationId, metaInteg.id), eq(integrationAccounts.pageId, String(val.page_id || ''))))
            .limit(1);

          if (acc?.accessTokenEncrypted) {
            const token = decryptSecret(acc.accessTokenEncrypted);
            const gResp = await fetch(
              `https://graph.facebook.com/v21.0/${val.leadgen_id}?fields=field_data,campaign_name,adset_name,ad_name&access_token=${encodeURIComponent(token)}`
            );
            if (gResp.ok) {
              const gJson = (await gResp.json()) as {
                field_data?: Array<{ name: string; values: string[] }>;
                campaign_name?: string;
                adset_name?: string;
                ad_name?: string;
              };
              const fMap = new Map((gJson.field_data || []).map((f) => [f.name.toLowerCase(), f.values?.[0] || '']));
              customerName = fMap.get('full_name') || customerName;
              phone = fMap.get('phone_number') || phone;
              email = fMap.get('email') || email;
              campaignName = gJson.campaign_name || campaignName;
              adSetName = gJson.adset_name || adSetName;
              adName = gJson.ad_name || adName;
            }
          }
        }

        if (!phone) {
          await db
            .update(webhookEvents)
            .set({ status: 'failed', errorMessage: 'Phone number missing in Meta lead payload', processedAt: new Date() })
            .where(eq(webhookEvents.id, wh.id));
          continue;
        }

        const dupLead = await findDuplicateLead(phone, email, tenantId);
        if (dupLead) {
          await db
            .update(webhookEvents)
            .set({ status: 'duplicate', leadId: dupLead.id, processedAt: new Date() })
            .where(eq(webhookEvents.id, wh.id));
          continue;
        }

        const quota = await enforceTenantMonthlyLeadLimit(tenantId, 1);
        if (!quota.allowed) {
          await db
            .update(webhookEvents)
            .set({ status: 'failed', errorMessage: quota.error || 'Monthly lead quota reached', processedAt: new Date() })
            .where(eq(webhookEvents.id, wh.id));
          continue;
        }

        const leadCode = await generateNextLeadCode(tenantId);
        const [created] = await db
          .insert(leads)
          .values({
            tenantId,
            leadCode,
            customerName,
            email,
            normalizedEmail: normalizeEmail(email) || null,
            primaryPhone: phone,
            normalizedPhone: normalizePhone(phone),
            sourceName: 'Meta Ads (Facebook / Instagram)',
            campaignName,
            adSetName,
            advertisementName: adName,
          })
          .returning();

        await db.insert(leadActivities).values({
          leadId: created.id,
          activityType: 'created',
          title: 'Lead Captured via Meta Lead Ads Webhook',
          description: `Leadgen ID: ${leadgenId}`,
        });

        await autoAssignLead({ leadId: created.id, tenantId });
        await db
          .update(webhookEvents)
          .set({ status: 'processed', leadId: created.id, processedAt: new Date() })
          .where(eq(webhookEvents.id, wh.id));
        createdCount++;
      }
    }

    if (metaInteg) {
      await db.insert(integrationLogs).values({
        tenantId,
        integrationId: metaInteg.id,
        platform: 'meta_ads',
        direction: 'inbound',
        status: 'success',
        recordsProcessed: entries.length,
        recordsCreated: createdCount,
      });
    }

    return res.json({ received: true, createdCount });
  } catch (err: any) {
    console.error('Meta webhook error:', err);
    return res.status(500).json({ error: err.message || 'Meta webhook processing failed.' });
  }
});

// 3. Google Ads Lead Form Webhook Receiver
router.post('/google-ads', async (req, res) => {
  try {
    const body = req.body as Record<string, any>;
    const { tenantId, integration: gInteg } = await resolveWebhookContext(
      req,
      'google_ads',
      (cfg) => Boolean(body.google_key && cfg.googleKey === body.google_key)
    );
    const tenantSummary = await resolveTenantContext(tenantId);
    if (tenantSummary.isTrialExpired) {
      return res.status(402).json({ error: 'Tenant subscription expired or suspended.' });
    }

    const cfg = (gInteg?.configJson || {}) as Record<string, string>;
    const expectedKey = cfg.googleKey || process.env.GOOGLE_ADS_WEBHOOK_KEY;

    if (expectedKey && body.google_key !== expectedKey) {
      return res.status(401).json({ error: 'Invalid google_key in Google Ads webhook.' });
    }

    const eventId = `gads_${body.lead_id || Date.now()}`;
    const [dupEv] = await db
      .select()
      .from(webhookEvents)
      .where(
        and(
          eq(webhookEvents.tenantId, tenantId),
          eq(webhookEvents.platform, 'google_ads'),
          eq(webhookEvents.eventId, eventId)
        )
      )
      .limit(1);
    if (dupEv) return res.json({ status: 'duplicate_event' });

    const [wh] = await db
      .insert(webhookEvents)
      .values({
        tenantId,
        platform: 'google_ads',
        eventId,
        eventType: 'lead_form_submission',
        signatureValid: true,
        payloadJson: body,
        status: 'received',
      })
      .returning();

    const cols = Array.isArray(body.user_column_data) ? body.user_column_data : [];
    const colMap = new Map<string, string>();
    for (const c of cols) {
      colMap.set(String(c.column_id || c.column_name || '').toUpperCase(), String(c.string_value || ''));
    }

    const customerName = colMap.get('FULL_NAME') || `${colMap.get('FIRST_NAME') || ''} ${colMap.get('LAST_NAME') || ''}`.trim() || 'Google Ads Lead';
    const phone = colMap.get('PHONE_NUMBER') || body.phone || '';
    const email = colMap.get('EMAIL') || body.email || null;

    if (!phone) {
      await db.update(webhookEvents).set({ status: 'failed', errorMessage: 'Missing PHONE_NUMBER', processedAt: new Date() }).where(eq(webhookEvents.id, wh.id));
      return res.status(400).json({ error: 'Missing PHONE_NUMBER in Google Ads payload.' });
    }

    const dupLead = await findDuplicateLead(phone, email, tenantId);
    if (dupLead) {
      await db.update(webhookEvents).set({ status: 'duplicate', leadId: dupLead.id, processedAt: new Date() }).where(eq(webhookEvents.id, wh.id));
      return res.json({ status: 'duplicate_lead', leadId: dupLead.id });
    }

    const quota = await enforceTenantMonthlyLeadLimit(tenantId, 1);
    if (!quota.allowed) {
      await db.update(webhookEvents).set({ status: 'failed', errorMessage: quota.error || 'Lead quota reached', processedAt: new Date() }).where(eq(webhookEvents.id, wh.id));
      return res.status(403).json({ error: quota.error });
    }

    const leadCode = await generateNextLeadCode(tenantId);
    const [created] = await db
      .insert(leads)
      .values({
        tenantId,
        leadCode,
        customerName,
        companyName: colMap.get('COMPANY_NAME') || null,
        email,
        normalizedEmail: normalizeEmail(email) || null,
        primaryPhone: phone,
        normalizedPhone: normalizePhone(phone),
        city: colMap.get('CITY') || null,
        sourceName: 'Google Ads',
        campaignName: body.campaign_id ? `Campaign ${body.campaign_id}` : null,
      })
      .returning();

    await autoAssignLead({ leadId: created.id, tenantId });
    await db.update(webhookEvents).set({ status: 'processed', leadId: created.id, processedAt: new Date() }).where(eq(webhookEvents.id, wh.id));

    if (gInteg) {
      await db.insert(integrationLogs).values({
        tenantId,
        integrationId: gInteg.id,
        platform: 'google_ads',
        direction: 'inbound',
        status: 'success',
        recordsProcessed: 1,
        recordsCreated: 1,
      });
    }

    return res.status(201).json({ status: 'created', leadCode });
  } catch (err: any) {
    console.error('Google Ads webhook error:', err);
    return res.status(500).json({ error: err.message });
  }
});

// 4. LinkedIn Lead Gen Webhook Receiver
router.post('/linkedin', async (req, res) => {
  try {
    const body = req.body as Record<string, any>;
    const { tenantId } = await resolveWebhookContext(req, 'linkedin_ads');
    const tenantSummary = await resolveTenantContext(tenantId);
    if (tenantSummary.isTrialExpired) {
      return res.status(402).json({ error: 'Tenant subscription expired or suspended.' });
    }

    const eventId = `li_${body.leadGenFormResponse || body.id || Date.now()}`;
    const [dupEv] = await db
      .select()
      .from(webhookEvents)
      .where(
        and(
          eq(webhookEvents.tenantId, tenantId),
          eq(webhookEvents.platform, 'linkedin_ads'),
          eq(webhookEvents.eventId, eventId)
        )
      )
      .limit(1);
    if (dupEv) return res.json({ status: 'duplicate' });

    const [wh] = await db
      .insert(webhookEvents)
      .values({
        tenantId,
        platform: 'linkedin_ads',
        eventId,
        eventType: 'lead_gen_form',
        signatureValid: true,
        payloadJson: body,
        status: 'received',
      })
      .returning();

    const phone = String(body.phone || body.phoneNumber || '');
    const email = body.email || body.emailAddress || null;
    if (!phone) {
      await db.update(webhookEvents).set({ status: 'failed', errorMessage: 'Missing phone', processedAt: new Date() }).where(eq(webhookEvents.id, wh.id));
      return res.status(400).json({ error: 'Phone required.' });
    }

    const dupLead = await findDuplicateLead(phone, email, tenantId);
    if (dupLead) {
      await db.update(webhookEvents).set({ status: 'duplicate', leadId: dupLead.id, processedAt: new Date() }).where(eq(webhookEvents.id, wh.id));
      return res.json({ status: 'duplicate_lead', leadId: dupLead.id });
    }

    const quota = await enforceTenantMonthlyLeadLimit(tenantId, 1);
    if (!quota.allowed) {
      await db.update(webhookEvents).set({ status: 'failed', errorMessage: quota.error || 'Lead quota reached', processedAt: new Date() }).where(eq(webhookEvents.id, wh.id));
      return res.status(403).json({ error: quota.error });
    }

    const leadCode = await generateNextLeadCode(tenantId);
    const [created] = await db
      .insert(leads)
      .values({
        tenantId,
        leadCode,
        customerName: body.fullName || `${body.firstName || ''} ${body.lastName || ''}`.trim() || 'LinkedIn Prospect',
        companyName: body.companyName || null,
        email,
        normalizedEmail: normalizeEmail(email) || null,
        primaryPhone: phone,
        normalizedPhone: normalizePhone(phone),
        sourceName: 'LinkedIn Ads',
        campaignName: body.campaignName || null,
      })
      .returning();

    await autoAssignLead({ leadId: created.id, tenantId });
    await db.update(webhookEvents).set({ status: 'processed', leadId: created.id, processedAt: new Date() }).where(eq(webhookEvents.id, wh.id));
    return res.status(201).json({ status: 'created', leadCode });
  } catch (err: any) {
    console.error('LinkedIn webhook error:', err);
    return res.status(500).json({ error: err.message });
  }
});

// 5. Justdial Partner Lead Delivery Webhook
router.post('/justdial', async (req, res) => {
  try {
    const body = req.body as Record<string, any>;
    const secretHdr = req.headers['x-justdial-secret']?.toString() || body.secret?.toString() || '';
    const { tenantId, integration: jdInteg } = await resolveWebhookContext(
      req,
      'justdial',
      (cfg) => Boolean(secretHdr && cfg.webhookSecret === secretHdr)
    );
    const tenantSummary = await resolveTenantContext(tenantId);
    if (tenantSummary.isTrialExpired) {
      return res.status(402).json({ error: 'Tenant subscription expired or suspended.' });
    }

    const cfg = (jdInteg?.configJson || {}) as Record<string, string>;
    if (cfg.webhookSecret && req.headers['x-justdial-secret'] !== cfg.webhookSecret && body.secret !== cfg.webhookSecret) {
      return res.status(401).json({ error: 'Unauthorized Justdial webhook secret.' });
    }

    const eventId = `jd_${body.leadid || body.leadId || Date.now()}`;
    const phone = String(body.mobile || body.phone || body.contact || '');
    const email = body.email || null;
    if (!phone) return res.status(400).json({ error: 'Phone number missing.' });

    const [wh] = await db
      .insert(webhookEvents)
      .values({
        tenantId,
        platform: 'justdial',
        eventId,
        eventType: 'justdial_enquiry',
        signatureValid: true,
        payloadJson: body,
        status: 'received',
      })
      .onConflictDoNothing()
      .returning();

    if (!wh) return res.json({ status: 'duplicate_event' });

    const dup = await findDuplicateLead(phone, email, tenantId);
    if (dup) {
      await db.update(webhookEvents).set({ status: 'duplicate', leadId: dup.id, processedAt: new Date() }).where(eq(webhookEvents.id, wh.id));
      return res.json({ status: 'duplicate_lead', leadId: dup.id });
    }

    const quota = await enforceTenantMonthlyLeadLimit(tenantId, 1);
    if (!quota.allowed) {
      await db.update(webhookEvents).set({ status: 'failed', errorMessage: quota.error || 'Lead quota reached', processedAt: new Date() }).where(eq(webhookEvents.id, wh.id));
      return res.status(403).json({ error: quota.error });
    }

    const leadCode = await generateNextLeadCode(tenantId);
    const [created] = await db
      .insert(leads)
      .values({
        tenantId,
        leadCode,
        customerName: body.name || 'Justdial Enquiry',
        companyName: body.company || null,
        email,
        normalizedEmail: normalizeEmail(email) || null,
        primaryPhone: phone,
        normalizedPhone: normalizePhone(phone),
        city: body.city || null,
        state: body.state || null,
        serviceInterestedIn: body.category || body.searcharea || null,
        sourceName: 'Justdial',
        notes: body.remarks || body.message || null,
      })
      .returning();

    await autoAssignLead({ leadId: created.id, tenantId });
    await db.update(webhookEvents).set({ status: 'processed', leadId: created.id, processedAt: new Date() }).where(eq(webhookEvents.id, wh.id));

    return res.status(201).json({ status: 'created', leadCode });
  } catch (err: any) {
    console.error('Justdial webhook error:', err);
    return res.status(500).json({ error: err.message });
  }
});

// 6. WhatsApp Cloud API Webhook Verification (GET) & Status/Inbound Messages (POST)
router.get('/whatsapp', async (req, res) => {
  const mode = req.query['hub.mode'];
  const token = String(req.query['hub.verify_token'] || '');
  const challenge = req.query['hub.challenge'];

  const { integration: waInteg } = await resolveWebhookContext(
    req,
    'whatsapp_cloud',
    (cfg) => Boolean(token && cfg.verifyToken === token)
  );
  const cfg = (waInteg?.configJson || {}) as Record<string, string>;
  const expectedToken = cfg.verifyToken || process.env.WHATSAPP_VERIFY_TOKEN || process.env.META_VERIFY_TOKEN;

  if (mode === 'subscribe' && expectedToken && token === expectedToken) {
    return res.status(200).send(challenge);
  }
  return res.status(403).json({ error: 'WhatsApp webhook verification failed.' });
});

router.post('/whatsapp', async (req, res) => {
  try {
    const body = req.body as Record<string, any>;
    const entries = Array.isArray(body.entry) ? body.entry : [];
    for (const entry of entries) {
      for (const change of entry.changes || []) {
        const val = change.value || {};
        for (const st of val.statuses || []) {
          if (st.id && st.status) {
            const updates: Record<string, unknown> = { status: st.status };
            if (st.status === 'delivered') updates.deliveredAt = new Date();
            if (st.status === 'read') updates.readAt = new Date();
            await db.update(whatsappLogs).set(updates).where(eq(whatsappLogs.providerMessageId, st.id));
          }
        }
        // Resolve tenant if Meta includes phone_number_id metadata
        let scopedTenantId: number | null = null;
        const phoneNumberId = val.metadata?.phone_number_id ? String(val.metadata.phone_number_id) : '';
        if (phoneNumberId) {
          const [acc] = await db
            .select({ tenantId: integrations.tenantId })
            .from(integrationAccounts)
            .innerJoin(integrations, eq(integrationAccounts.integrationId, integrations.id))
            .where(and(eq(integrationAccounts.pageId, phoneNumberId), eq(integrations.platform, 'whatsapp_cloud')))
            .limit(1);
          if (acc) scopedTenantId = acc.tenantId;
        }
        for (const msg of val.messages || []) {
          const fromPhone = String(msg.from || '');
          const textBody = msg.text?.body || `[${msg.type || 'media'} message]`;
          const norm = normalizePhone(fromPhone);
          if (norm && norm.length >= 7) {
            const phoneMatch = or(
              eq(leads.normalizedPhone, norm),
              sql`regexp_replace(coalesce(${leads.whatsappNumber}, ''), '[^0-9]', '', 'g') like ${'%' + norm}`
            )!;
            const whereClause = scopedTenantId ? and(eq(leads.tenantId, scopedTenantId), phoneMatch) : phoneMatch;
            const [matchedLead] = await db
              .select({ id: leads.id })
              .from(leads)
              .where(whereClause)
              .limit(1);
            if (matchedLead) {
              await db.insert(whatsappLogs).values({
                leadId: matchedLead.id,
                toNumber: fromPhone,
                message: textBody,
                providerMessageId: msg.id || null,
                status: 'received',
              });
              await db.insert(leadActivities).values({
                leadId: matchedLead.id,
                activityType: 'whatsapp',
                title: 'Inbound WhatsApp Reply',
                description: `${fromPhone}: ${String(textBody).slice(0, 140)}`,
              });
            }
          }
        }
      }
    }
    return res.json({ received: true });
  } catch (err) {
    console.error('WhatsApp webhook error:', err);
    return res.status(500).json({ error: 'WhatsApp webhook error.' });
  }
});

// 7. Razorpay Payment Gateway Webhook Receiver (payment.captured, order.paid, payment.failed)
router.post('/razorpay', async (req, res) => {
  try {
    await ensurePaymentTables();
    const body = req.body as Record<string, any>;
    const eventType = String(body.event || '');
    const paymentEntity = body.payload?.payment?.entity || {};
    const orderEntity = body.payload?.order?.entity || {};
    const orderId = String(paymentEntity.order_id || orderEntity.id || '');
    const paymentId = String(paymentEntity.id || '');

    if (!orderId) {
      return res.json({ received: true, ignored: 'No order_id in payload' });
    }

    const [txRow] = await db
      .select()
      .from(paymentTransactions)
      .where(eq(paymentTransactions.razorpayOrderId, orderId))
      .limit(1);

    if (!txRow) {
      return res.json({ received: true, ignored: 'Unknown order_id' });
    }

    const cfgTenantId =
      txRow.purpose === 'saas_subscription'
        ? (await db.select({ id: tenants.id }).from(tenants).where(eq(tenants.isPlatformOwner, true)).limit(1))[0]?.id ||
          txRow.tenantId
        : txRow.tenantId;

    const razorpay = await getTenantRazorpayConfig(cfgTenantId, {
      allowEnvFallback: txRow.purpose === 'saas_subscription',
    });

    const sigHeader = req.headers['x-razorpay-signature']?.toString() || '';
    const rawBody: Buffer | string = (req as any).rawBody || JSON.stringify(body);
    if (!razorpay.webhookSecret) {
      return res.status(401).json({ error: 'Razorpay Webhook Secret is not configured for this merchant.' });
    }
    const signatureValid = verifyRazorpayWebhookSignature({
      rawBody,
      signature: sigHeader,
      webhookSecret: razorpay.webhookSecret,
    });
    if (!signatureValid) {
      return res.status(401).json({ error: 'Invalid x-razorpay-signature header.' });
    }

    const eventId = `rzp_${eventType}_${paymentId || orderId}`;
    await db
      .insert(webhookEvents)
      .values({
        tenantId: txRow.tenantId,
        platform: 'razorpay',
        eventId,
        eventType: eventType || 'payment.event',
        signatureValid,
        payloadJson: body,
        status: 'received',
      })
      .onConflictDoNothing();

    if (eventType === 'payment.captured' || eventType === 'order.paid') {
      if (txRow.purpose === 'saas_subscription') {
        await settleSaasSubscriptionTransaction({
          razorpayOrderId: orderId,
          razorpayPaymentId: paymentId,
          webhookVerified: signatureValid,
          paymentMethod: paymentEntity.method || 'online',
          payerEmail: paymentEntity.email || txRow.payerEmail,
          payerPhone: paymentEntity.contact || txRow.payerPhone,
        });
      } else {
        await settleInvoicePaymentTransaction({
          razorpayOrderId: orderId,
          razorpayPaymentId: paymentId,
          webhookVerified: signatureValid,
          paymentMethod: paymentEntity.method || 'online',
          payerEmail: paymentEntity.email || txRow.payerEmail,
          payerPhone: paymentEntity.contact || txRow.payerPhone,
          paidAmountInr: paymentEntity.amount ? Number(paymentEntity.amount) / 100 : Number(txRow.amountInr),
        });
      }

      await db
        .update(webhookEvents)
        .set({ status: 'processed', processedAt: new Date() })
        .where(
          and(
            eq(webhookEvents.tenantId, txRow.tenantId),
            eq(webhookEvents.platform, 'razorpay'),
            eq(webhookEvents.eventId, eventId)
          )
        );
    } else if (eventType === 'payment.failed') {
      await db
        .update(paymentTransactions)
        .set({
          status: 'failed',
          razorpayPaymentId: paymentId || txRow.razorpayPaymentId,
          failureReason: String(paymentEntity.error_description || paymentEntity.error_reason || 'Payment failed'),
          webhookVerified: signatureValid,
          updatedAt: new Date(),
        })
        .where(and(eq(paymentTransactions.id, txRow.id), eq(paymentTransactions.status, 'created')));
    }

    return res.json({ received: true, eventType, orderId });
  } catch (err) {
    console.error('Razorpay webhook error:', err);
    return res.status(500).json({ error: 'Razorpay webhook processing failed.' });
  }
});

export default router;
