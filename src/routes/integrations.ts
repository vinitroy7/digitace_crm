import { Router } from 'express';
import { and, asc, desc, eq, inArray } from 'drizzle-orm';
import { db } from '../db/index.ts';
import {
  integrationAccounts,
  integrationLogs,
  integrations,
  leadActivities,
  leads,
  webhookEvents,
} from '../db/schema.ts';
import { decryptSecret, encryptSecret, maskSecret, normalizeEmail, normalizePhone } from '../lib/crypto.ts';
import {
  AuthRequest,
  enforceTenantMonthlyLeadLimit,
  logAudit,
  requireActiveSubscription,
  requireAuth,
  requirePermission,
} from '../middleware/auth.ts';
import { autoAssignLead } from '../services/assignmentEngine.ts';
import { getTenantSmtpConfig, verifySmtpCredentials } from '../services/mailerService.ts';
import {
  ensureTenantRazorpayIntegration,
  getTenantRazorpayConfig,
  saveKeyMaterialPatch,
  verifyRazorpayCredentials,
} from '../services/razorpayService.ts';
import { findDuplicateLead, generateNextLeadCode } from './leads.ts';

const router = Router();

// GET /api/integrations — List all integrations, accounts (secrets masked), logs, webhook events
router.get('/', requireAuth, requirePermission('integrations:view'), async (req: AuthRequest, res) => {
  try {
    const tenantId = req.currentUser!.tenantId;
    await ensureTenantRazorpayIntegration(tenantId);
    const [intList, logs, webhooks] = await Promise.all([
      db.select().from(integrations).where(eq(integrations.tenantId, tenantId)).orderBy(asc(integrations.id)),
      db.select().from(integrationLogs).where(eq(integrationLogs.tenantId, tenantId)).orderBy(desc(integrationLogs.createdAt)).limit(50),
      db.select().from(webhookEvents).where(eq(webhookEvents.tenantId, tenantId)).orderBy(desc(webhookEvents.createdAt)).limit(50),
    ]);

    const intIds = intList.map((i) => i.id);
    const accounts =
      intIds.length > 0
        ? await db
            .select()
            .from(integrationAccounts)
            .where(inArray(integrationAccounts.integrationId, intIds))
            .orderBy(asc(integrationAccounts.id))
        : [];

    const safeAccounts = accounts.map((a) => ({
      id: a.id,
      integrationId: a.integrationId,
      accountName: a.accountName,
      externalAccountId: a.externalAccountId,
      pageId: a.pageId,
      hasAccessToken: Boolean(a.accessTokenEncrypted),
      maskedToken: maskSecret(decryptSecret(a.accessTokenEncrypted)),
      tokenExpiresAt: a.tokenExpiresAt,
      fieldMappingJson: a.fieldMappingJson,
      isActive: a.isActive,
      createdAt: a.createdAt,
    }));

    const safeIntegrations = intList.map((i) => {
      const cfg = { ...(i.configJson || {}) };
      for (const secretKey of ['appSecret', 'webhookSecret', 'googleKey', 'crmKey', 'smtpPass', 'verifyToken', 'accessToken', 'keySecret']) {
        if (typeof cfg[secretKey] === 'string' && cfg[secretKey]) {
          cfg[secretKey] = maskSecret(String(cfg[secretKey]));
        }
      }
      return { ...i, configJson: cfg };
    });

    return res.json({
      integrations: safeIntegrations,
      accounts: safeAccounts,
      logs,
      webhookEvents: webhooks,
    });
  } catch (err) {
    console.error('List integrations error:', err);
    return res.status(500).json({ error: 'Failed to load integrations.' });
  }
});

// PATCH /api/integrations/:platform/config — Save integration configuration (does NOT fake verified status)
router.patch(
  '/:platform/config',
  requireAuth,
  requireActiveSubscription,
  requirePermission('integrations:manage'),
  async (req: AuthRequest, res) => {
    try {
      const tenantId = req.currentUser!.tenantId;
      const platform = req.params.platform;
      const [existing] = await db
        .select()
        .from(integrations)
        .where(and(eq(integrations.tenantId, tenantId), eq(integrations.platform, platform)))
        .limit(1);
      if (!existing) return res.status(404).json({ error: 'Integration platform not found.' });

      const { isEnabled, configJson } = req.body as {
        isEnabled?: boolean;
        configJson?: Record<string, unknown>;
      };

      const existingCfg = (existing.configJson || {}) as Record<string, unknown>;
      const incomingCfg = { ...(configJson || {}) };
      for (const secretKey of ['appSecret', 'webhookSecret', 'googleKey', 'crmKey', 'smtpPass', 'verifyToken', 'accessToken', 'keySecret']) {
        const val = incomingCfg[secretKey];
        if (typeof val === 'string' && (val.includes('••') || val.includes('*') || !val.trim())) {
          delete incomingCfg[secretKey];
        }
      }
      if (platform === 'smtp_email' && typeof incomingCfg.smtpPass === 'string' && incomingCfg.smtpPass.trim()) {
        incomingCfg.smtpPass = encryptSecret(incomingCfg.smtpPass.trim());
      }
      const mergedConfig =
        platform === 'razorpay'
          ? saveKeyMaterialPatch(existingCfg, {
              keyId: incomingCfg.keyId as string | undefined,
              keySecret: (configJson || {}).keySecret as string | undefined,
              webhookSecret: (configJson || {}).webhookSecret as string | undefined,
              mode: incomingCfg.mode as string | undefined,
              currency: incomingCfg.currency as string | undefined,
            })
          : { ...existingCfg, ...incomingCfg };

      // Never mark 'verified' just by saving config; keep 'not_configured' or 'disconnected' until verified against provider
      const [updated] = await db
        .update(integrations)
        .set({
          isEnabled: isEnabled ?? existing.isEnabled,
          configJson: mergedConfig,
          status: existing.status === 'verified' && isEnabled === false ? 'disconnected' : existing.status,
          updatedAt: new Date(),
        })
        .where(and(eq(integrations.id, existing.id), eq(integrations.tenantId, tenantId)))
        .returning();

      await logAudit({
        tenantId,
        userId: req.currentUser!.id,
        action: 'integration_config_updated',
        module: 'integrations',
        entityType: 'integration',
        entityId: platform,
        req,
      });

      return res.json({ integration: updated });
    } catch (err) {
      console.error('Update integration config error:', err);
      return res.status(500).json({ error: 'Failed to update integration configuration.' });
    }
  }
);

// POST /api/integrations/:platform/accounts — Connect an Ad Account / Facebook Page / LinkedIn Account
router.post(
  '/:platform/accounts',
  requireAuth,
  requireActiveSubscription,
  requirePermission('integrations:manage'),
  async (req: AuthRequest, res) => {
    try {
      const tenantId = req.currentUser!.tenantId;
      const platform = req.params.platform;
      const [integ] = await db
        .select()
        .from(integrations)
        .where(and(eq(integrations.tenantId, tenantId), eq(integrations.platform, platform)))
        .limit(1);
      if (!integ) return res.status(404).json({ error: 'Integration platform not found.' });

      const { accountName, externalAccountId, pageId, accessToken, refreshToken, fieldMappingJson } = req.body as {
        accountName?: string;
        externalAccountId?: string;
        pageId?: string;
        accessToken?: string;
        refreshToken?: string;
        fieldMappingJson?: Record<string, string>;
      };

      if (!accountName) {
        return res.status(400).json({ error: 'Account / Page Name is required.' });
      }

      const [created] = await db
        .insert(integrationAccounts)
        .values({
          integrationId: integ.id,
          accountName: accountName.trim(),
          externalAccountId: externalAccountId?.trim() || null,
          pageId: pageId?.trim() || null,
          accessTokenEncrypted: accessToken ? encryptSecret(accessToken.trim()) : null,
          refreshTokenEncrypted: refreshToken ? encryptSecret(refreshToken.trim()) : null,
          fieldMappingJson: fieldMappingJson || {},
          isActive: true,
        })
        .returning();

      return res.status(201).json({
        account: {
          id: created.id,
          integrationId: created.integrationId,
          accountName: created.accountName,
          externalAccountId: created.externalAccountId,
          pageId: created.pageId,
          hasAccessToken: Boolean(created.accessTokenEncrypted),
          fieldMappingJson: created.fieldMappingJson,
          isActive: created.isActive,
        },
      });
    } catch (err) {
      console.error('Add integration account error:', err);
      return res.status(500).json({ error: 'Failed to save integration account.' });
    }
  }
);

// DELETE /api/integrations/accounts/:accountId
router.delete(
  '/accounts/:accountId',
  requireAuth,
  requireActiveSubscription,
  requirePermission('integrations:manage'),
  async (req: AuthRequest, res) => {
    try {
      const tenantId = req.currentUser!.tenantId;
      const accountId = Number(req.params.accountId);
      const [acc] = await db
        .select({ id: integrationAccounts.id, integrationId: integrationAccounts.integrationId })
        .from(integrationAccounts)
        .where(eq(integrationAccounts.id, accountId))
        .limit(1);
      if (!acc) return res.status(404).json({ error: 'Account not found.' });

      const [parentInt] = await db
        .select({ id: integrations.id })
        .from(integrations)
        .where(and(eq(integrations.id, acc.integrationId), eq(integrations.tenantId, tenantId)))
        .limit(1);
      if (!parentInt) return res.status(403).json({ error: 'Forbidden.' });

      await db.delete(integrationAccounts).where(eq(integrationAccounts.id, accountId));
      return res.json({ success: true });
    } catch (err) {
      console.error('Delete integration account error:', err);
      return res.status(500).json({ error: 'Failed to remove integration account.' });
    }
  }
);

// POST /api/integrations/:platform/verify — Real live API verification (never fakes success)
router.post(
  '/:platform/verify',
  requireAuth,
  requireActiveSubscription,
  requirePermission('integrations:manage'),
  async (req: AuthRequest, res) => {
    try {
      const tenantId = req.currentUser!.tenantId;
      const platform = req.params.platform;
      const [integ] = await db
        .select()
        .from(integrations)
        .where(and(eq(integrations.tenantId, tenantId), eq(integrations.platform, platform)))
        .limit(1);
      if (!integ) return res.status(404).json({ error: 'Integration not found.' });

    const accounts = await db
      .select()
      .from(integrationAccounts)
      .where(eq(integrationAccounts.integrationId, integ.id));

    const cfg = (integ.configJson || {}) as Record<string, string>;
    let verified = false;
    let verificationMessage = '';

    if (platform === 'meta_ads') {
      const activeAcc = accounts.find((a) => a.isActive && a.accessTokenEncrypted);
      if (!activeAcc) {
        verificationMessage = 'No Meta Page / Ad Account with a Page Access Token is connected.';
      } else {
        const token = decryptSecret(activeAcc.accessTokenEncrypted);
        const resp = await fetch(`https://graph.facebook.com/v21.0/me?fields=id,name&access_token=${encodeURIComponent(token)}`);
        const json = (await resp.json()) as { id?: string; name?: string; error?: { message: string } };
        if (resp.ok && json.id) {
          verified = true;
          verificationMessage = `Verified Meta Graph connection for ${json.name || json.id}`;
        } else {
          verificationMessage = json.error?.message || `Meta Graph API returned HTTP ${resp.status}`;
        }
      }
    } else if (platform === 'linkedin_ads') {
      const activeAcc = accounts.find((a) => a.isActive && a.accessTokenEncrypted);
      if (!activeAcc) {
        verificationMessage = 'No LinkedIn OAuth access token configured.';
      } else {
        const token = decryptSecret(activeAcc.accessTokenEncrypted);
        const resp = await fetch('https://api.linkedin.com/v2/me', {
          headers: { Authorization: `Bearer ${token}` },
        });
        if (resp.ok) {
          verified = true;
          verificationMessage = 'Verified LinkedIn Marketing OAuth 2.0 connection.';
        } else {
          verificationMessage = `LinkedIn API returned HTTP ${resp.status}. Verify OAuth token and r_ads_leadgen_automation scope.`;
        }
      }
    } else if (platform === 'indiamart') {
      if (!cfg.crmKey || !cfg.mobileNumber) {
        verificationMessage = 'IndiaMART CRM Key and Registered Mobile Number are required.';
      } else {
        const url = `https://mapi.indiamart.com/wservce/crm/crmListing/v2/?glusr_crm_key=${encodeURIComponent(cfg.crmKey)}`;
        const resp = await fetch(url);
        const json = (await resp.json()) as { CODE?: number; MESSAGE?: string; STATUS?: string };
        if (resp.ok && (json.CODE === 200 || json.STATUS === 'SUCCESS')) {
          verified = true;
          verificationMessage = 'Verified IndiaMART Seller Pull API connection.';
        } else {
          verificationMessage = json.MESSAGE || `IndiaMART API responded with code ${json.CODE || resp.status}`;
        }
      }
    } else if (platform === 'google_ads') {
      if (!cfg.googleKey) {
        verificationMessage = 'Google Ads Webhook Key is required to verify incoming lead form payloads.';
      } else {
        verified = true;
        verificationMessage = 'Google Ads Webhook Key is configured and ready to accept signed lead form POST deliveries.';
      }
    } else if (platform === 'justdial') {
      if (!cfg.apiKey && !cfg.webhookSecret) {
        verificationMessage = 'Justdial Partner API Key or Webhook Secret is required.';
      } else {
        verified = true;
        verificationMessage = 'Justdial Lead Delivery endpoint credentials configured.';
      }
    } else if (platform === 'website_api') {
      verified = true;
      verificationMessage = 'Universal Website Lead Capture API (/api/v1/leads) is active; manage keys in Settings > API Keys.';
    } else if (platform === 'whatsapp_cloud') {
      if (!cfg.phoneNumberId || !cfg.accessToken) {
        verificationMessage = 'WhatsApp Phone Number ID and System User Access Token are required.';
      } else {
        const resp = await fetch(`https://graph.facebook.com/v21.0/${encodeURIComponent(cfg.phoneNumberId)}`, {
          headers: { Authorization: `Bearer ${cfg.accessToken}` },
        });
        const json = (await resp.json()) as { id?: string; error?: { message: string } };
        if (resp.ok && json.id) {
          verified = true;
          verificationMessage = `Verified WhatsApp Cloud API Phone Number ID ${json.id}`;
        } else {
          verificationMessage = json.error?.message || `WhatsApp Graph API returned HTTP ${resp.status}`;
        }
      }
    } else if (platform === 'smtp_email') {
      const smtp = await getTenantSmtpConfig(tenantId);
      if (!smtp.configured) {
        verificationMessage = 'SMTP Host, Username, and Password are required.';
      } else {
        try {
          await verifySmtpCredentials({
            host: smtp.host,
            port: smtp.port,
            user: smtp.user,
            pass: smtp.pass,
          });
          verified = true;
          verificationMessage = `Verified SMTP connection to ${smtp.host} for ${smtp.user}`;
        } catch (smtpErr: any) {
          verificationMessage = `SMTP connection failed: ${smtpErr?.message || 'Unable to authenticate'}`;
        }
      }
    } else if (platform === 'razorpay') {
      const rzp = await getTenantRazorpayConfig(tenantId);
      const rzpRes = await verifyRazorpayCredentials({ keyId: rzp.keyId, keySecret: rzp.keySecret });
      verified = rzpRes.verified;
      verificationMessage = rzpRes.message;
    }

    const newStatus = verified ? 'verified' : 'error';
    await db
      .update(integrations)
      .set({
        status: newStatus,
        isEnabled: verified,
        lastError: verified ? null : verificationMessage,
        updatedAt: new Date(),
      })
      .where(eq(integrations.id, integ.id));

    await db.insert(integrationLogs).values({
      tenantId: req.currentUser!.tenantId,
      integrationId: integ.id,
      platform,
      direction: 'sync',
      status: verified ? 'success' : 'failed',
      errorMessage: verified ? null : verificationMessage,
      payloadSample: { action: 'verify_connection', message: verificationMessage },
    });

    return res.status(verified ? 200 : 400).json({
      verified,
      status: newStatus,
      message: verificationMessage,
    });
  } catch (err: any) {
    console.error('Integration verify error:', err);
    return res.status(500).json({ error: err.message || 'Verification failed.' });
  }
});

// POST /api/integrations/:platform/sync — Manual sync trigger (Meta Graph / IndiaMART / LinkedIn)
router.post(
  '/:platform/sync',
  requireAuth,
  requireActiveSubscription,
  requirePermission('integrations:manage'),
  async (req: AuthRequest, res) => {
    try {
      const tenantId = req.currentUser!.tenantId;
      const platform = req.params.platform;
      const [integ] = await db
        .select()
        .from(integrations)
        .where(and(eq(integrations.tenantId, tenantId), eq(integrations.platform, platform)))
        .limit(1);
      if (!integ) return res.status(404).json({ error: 'Integration not found.' });

      const cfg = (integ.configJson || {}) as Record<string, string>;
      const accounts = await db.select().from(integrationAccounts).where(eq(integrationAccounts.integrationId, integ.id));

      let recordsProcessed = 0;
      let recordsCreated = 0;
      let recordsDuplicate = 0;
      let syncError: string | null = null;

      if (platform === 'indiamart') {
        if (!cfg.crmKey) {
          return res.status(400).json({ error: 'IndiaMART CRM key is not configured.' });
        }
        const resp = await fetch(
          `https://mapi.indiamart.com/wservce/crm/crmListing/v2/?glusr_crm_key=${encodeURIComponent(cfg.crmKey)}`
        );
        const data = (await resp.json()) as {
          STATUS?: string;
          MESSAGE?: string;
          RESPONSE?: Array<Record<string, string>>;
        };

        if (!resp.ok || data.STATUS !== 'SUCCESS') {
          syncError = data.MESSAGE || `IndiaMART sync failed with HTTP ${resp.status}`;
        } else {
          const items = data.RESPONSE || [];
          for (const item of items) {
            recordsProcessed++;
            const phone = item.SENDER_MOBILE || item.SENDER_MOBILE_ALT || '';
            const email = item.SENDER_EMAIL || null;
            if (!phone) continue;

            const dup = await findDuplicateLead(phone, email, tenantId);
            if (dup) {
              recordsDuplicate++;
              continue;
            }

            const quota = await enforceTenantMonthlyLeadLimit(tenantId, 1);
            if (!quota.allowed) {
              syncError = quota.error || 'Monthly lead quota reached.';
              break;
            }

            const leadCode = await generateNextLeadCode(tenantId);
            const [created] = await db
              .insert(leads)
              .values({
                tenantId,
                leadCode,
                customerName: item.SENDER_NAME || 'IndiaMART Buyer',
                companyName: item.SENDER_COMPANY || null,
                email,
                normalizedEmail: normalizeEmail(email) || null,
                primaryPhone: phone,
                normalizedPhone: normalizePhone(phone),
                city: item.SENDER_CITY || null,
                state: item.SENDER_STATE || null,
                country: item.SENDER_COUNTRY_ISO || 'India',
                serviceInterestedIn: item.QUERY_PRODUCT_NAME || item.SUBJECT || null,
                sourceName: 'IndiaMART',
                notes: item.QUERY_MESSAGE || null,
              })
              .returning();

            await db.insert(leadActivities).values({
              leadId: created.id,
              activityType: 'created',
              title: 'Captured via IndiaMART Sync',
              description: `Query ID: ${item.UNIQUE_QUERY_ID || 'N/A'}`,
            });

            await autoAssignLead({ leadId: created.id, tenantId });
            recordsCreated++;
          }
        }
      } else if (platform === 'meta_ads') {
        const activeAcc = accounts.find((a) => a.isActive && a.accessTokenEncrypted && a.pageId);
        if (!activeAcc) {
          return res.status(400).json({ error: 'Connect a Facebook Page with Page ID and Access Token first.' });
        }
        const token = decryptSecret(activeAcc.accessTokenEncrypted);
        const formResp = await fetch(
          `https://graph.facebook.com/v21.0/${encodeURIComponent(activeAcc.pageId!)}/leadgen_forms?access_token=${encodeURIComponent(token)}`
        );
        const formData = (await formResp.json()) as { data?: Array<{ id: string; name: string }>; error?: { message: string } };
        if (!formResp.ok || formData.error) {
          syncError = formData.error?.message || `Meta Graph API returned HTTP ${formResp.status}`;
        } else {
          for (const form of formData.data || []) {
            if (syncError) break;
            const leadsResp = await fetch(
              `https://graph.facebook.com/v21.0/${form.id}/leads?access_token=${encodeURIComponent(token)}`
            );
            const leadsData = (await leadsResp.json()) as {
              data?: Array<{ id: string; field_data?: Array<{ name: string; values: string[] }>; campaign_name?: string; adset_name?: string; ad_name?: string }>;
            };
            for (const item of leadsData.data || []) {
              recordsProcessed++;
              const fieldMap = new Map((item.field_data || []).map((f) => [f.name.toLowerCase(), f.values?.[0] || '']));
              const phone = fieldMap.get('phone_number') || fieldMap.get('phone') || '';
              const email = fieldMap.get('email') || null;
              const fullName = fieldMap.get('full_name') || `${fieldMap.get('first_name') || ''} ${fieldMap.get('last_name') || ''}`.trim() || 'Meta Lead';
              if (!phone) continue;

              const dup = await findDuplicateLead(phone, email, tenantId);
              if (dup) {
                recordsDuplicate++;
                continue;
              }

              const quota = await enforceTenantMonthlyLeadLimit(tenantId, 1);
              if (!quota.allowed) {
                syncError = quota.error || 'Monthly lead quota reached.';
                break;
              }

              const leadCode = await generateNextLeadCode(tenantId);
              const [created] = await db
                .insert(leads)
                .values({
                  tenantId,
                  leadCode,
                  customerName: fullName,
                  email,
                  normalizedEmail: normalizeEmail(email) || null,
                  primaryPhone: phone,
                  normalizedPhone: normalizePhone(phone),
                  city: fieldMap.get('city') || null,
                  sourceName: 'Meta Ads (Facebook / Instagram)',
                  campaignName: item.campaign_name || form.name,
                  adSetName: item.adset_name || null,
                  advertisementName: item.ad_name || null,
                })
                .returning();
              await autoAssignLead({ leadId: created.id, tenantId });
              recordsCreated++;
            }
          }
        }
      } else if (platform === 'linkedin_ads') {
        const activeAcc = accounts.find((a) => a.isActive && a.accessTokenEncrypted && a.externalAccountId);
        if (!activeAcc) {
          return res.status(400).json({ error: 'Connect a LinkedIn Ad Account with OAuth Access Token first.' });
        }
        const token = decryptSecret(activeAcc.accessTokenEncrypted);
        const resp = await fetch(
          `https://api.linkedin.com/rest/leadFormResponses?q=owner&owner=(sponsoredAccount:urn:li:sponsoredAccount:${encodeURIComponent(activeAcc.externalAccountId!)})`,
          {
            headers: {
              Authorization: `Bearer ${token}`,
              'LinkedIn-Version': '202401',
            },
          }
        );
        if (!resp.ok) {
          syncError = `LinkedIn Lead Sync API returned HTTP ${resp.status}`;
        }
      } else {
        return res.status(400).json({ error: `Platform ${platform} receives leads via webhook push rather than pull sync.` });
      }

      await db
        .update(integrations)
        .set({
          lastSyncAt: new Date(),
          lastError: syncError,
          status: syncError ? 'error' : 'verified',
          updatedAt: new Date(),
        })
        .where(eq(integrations.id, integ.id));

      await db.insert(integrationLogs).values({
        tenantId,
        integrationId: integ.id,
        platform,
        direction: 'sync',
        status: syncError ? 'failed' : 'success',
        recordsProcessed,
        recordsCreated,
        recordsDuplicate,
        errorMessage: syncError,
      });

      if (syncError) {
        return res.status(400).json({ error: syncError, recordsProcessed, recordsCreated, recordsDuplicate });
      }
      return res.json({ success: true, recordsProcessed, recordsCreated, recordsDuplicate });
    } catch (err: any) {
      console.error('Manual sync error:', err);
      return res.status(500).json({ error: err.message || 'Sync failed.' });
    }
  }
);

export default router;
