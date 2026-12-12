import 'dotenv/config';
import cors from 'cors';
import express from 'express';
import rateLimit from 'express-rate-limit';
import helmet from 'helmet';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createServer as createViteServer } from 'vite';

import adminRoutes from './src/routes/admin.ts';
import aiRoutes from './src/routes/ai.ts';
import authRoutes from './src/routes/auth.ts';
import billingRoutes from './src/routes/billing.ts';
import dashboardRoutes from './src/routes/dashboard.ts';
import dealsRoutes from './src/routes/deals.ts';
import emailRoutes from './src/routes/email.ts';
import followupsRoutes from './src/routes/followups.ts';
import integrationsRoutes from './src/routes/integrations.ts';
import leadsRoutes from './src/routes/leads.ts';
import migrationRoutes from './src/routes/migration.ts';
import openApiRoutes from './src/routes/openapi.ts';
import paymentsRoutes from './src/routes/payments.ts';
import publicLeadsApiRoutes from './src/routes/publicLeadsApi.ts';
import reportsRoutes from './src/routes/reports.ts';
import saasRoutes from './src/routes/saas.ts';
import usersRoutes from './src/routes/users.ts';
import webhooksRoutes from './src/routes/webhooks.ts';
import whatsappRoutes from './src/routes/whatsapp.ts';
import { runFollowupEscalationSweep } from './src/services/followupService.ts';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

async function startServer() {
  const app = express();
  const PORT = Number(process.env.PORT || 3000);

  app.set('trust proxy', 1);

  // Security headers compatible with embedded iframes & Vite
  app.use(
    helmet({
      contentSecurityPolicy: false,
      crossOriginEmbedderPolicy: false,
      frameguard: false,
    })
  );

  // Allow CORS for external website forms hitting /api/v1/leads and same-origin requests
  app.use(
    cors({
      origin: true,
      credentials: true,
    })
  );

  app.use(
    express.json({
      limit: '25mb',
      verify: (req, _res, buf) => {
        (req as any).rawBody = buf;
      },
    })
  );
  app.use(express.urlencoded({ extended: true, limit: '25mb' }));

  // Rate limiting on auth endpoints
  const authLimiter = rateLimit({
    windowMs: 15 * 60 * 1000,
    max: 60,
    standardHeaders: true,
    legacyHeaders: false,
    message: { error: 'Too many authentication requests. Please try again later.' },
  });

  // Healthcheck
  app.get('/api/health', (_req, res) => {
    res.json({ status: 'ok', service: 'digitace-crm', timestamp: new Date().toISOString() });
  });

  // Mount CRM REST APIs
  app.use('/api/auth', authLimiter, authRoutes);
  app.use('/api/saas', saasRoutes);
  app.use('/api/dashboard', dashboardRoutes);
  app.use('/api/leads', leadsRoutes);
  app.use('/api/migration', migrationRoutes);
  app.use('/api/followups', followupsRoutes);
  app.use('/api/deals', dealsRoutes);
  app.use('/api/billing', billingRoutes);
  app.use('/api/payments', paymentsRoutes);
  app.use('/api/users', usersRoutes);
  app.use('/api/integrations', integrationsRoutes);
  app.use('/api/email', emailRoutes);
  app.use('/api/whatsapp', whatsappRoutes);
  app.use('/api/webhooks', webhooksRoutes);
  app.use('/api/v1', publicLeadsApiRoutes);
  app.use('/api/reports', reportsRoutes);
  app.use('/api/ai', aiRoutes);
  app.use('/api/admin', adminRoutes);
  app.use('/api/docs', openApiRoutes);

  // Scheduled background follow-up reminder & escalation job (every 15 minutes)
  setInterval(() => {
    runFollowupEscalationSweep().catch((err) => {
      console.error('Scheduled followup escalation error:', err);
    });
  }, 15 * 60 * 1000);

  // Vite dev middleware vs Production static bundle
  if (process.env.NODE_ENV !== 'production') {
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distPath = path.resolve(__dirname, 'dist');
    app.use(express.static(distPath));
    app.get('*', (_req, res) => {
      res.sendFile(path.join(distPath, 'index.html'));
    });
  }

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`Digitace CRM Server listening on http://0.0.0.0:${PORT}`);
  });
}

startServer().catch((err) => {
  console.error('Failed to start Digitace CRM Server:', err);
  process.exit(1);
});
