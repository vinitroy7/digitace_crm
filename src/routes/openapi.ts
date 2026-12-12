import { Router } from 'express';

const router = Router();

export const openApiSpec = {
  openapi: '3.0.3',
  info: {
    title: 'Digitace CRM — Enterprise Lead Management REST API',
    version: '1.0.0',
    description:
      'Complete REST API for Digitace Tech Solutions Pvt. Ltd. CRM including JWT/Firebase Auth, Lead Management, Automated Distribution, Follow-ups, Sales Pipeline, Ad Platform Webhooks, Universal Website Capture API, Reports, and Gemini AI Intelligence.',
    contact: {
      name: 'Digitace Tech Solutions Pvt. Ltd.',
      url: 'https://www.digitacetechsolutions.com',
    },
  },
  servers: [{ url: '/api', description: 'Primary CRM API Server' }],
  components: {
    securitySchemes: {
      BearerAuth: { type: 'http', scheme: 'bearer', bearerFormat: 'JWT / Firebase ID Token' },
      ApiKeyAuth: { type: 'apiKey', in: 'header', name: 'x-api-key' },
    },
  },
  paths: {
    '/auth/login': {
      post: {
        tags: ['Authentication'],
        summary: 'Authenticate employee with email & password (returns JWT + rotated refresh token)',
        responses: { '200': { description: 'Authenticated session' }, '401': { description: 'Invalid credentials' } },
      },
    },
    '/auth/firebase': {
      post: {
        tags: ['Authentication'],
        summary: 'Verify Firebase Google Sign-In ID token and sync employee profile',
        responses: { '200': { description: 'Synced user profile' } },
      },
    },
    '/auth/refresh': {
      post: {
        tags: ['Authentication'],
        summary: 'Rotate refresh token and issue new access JWT',
        responses: { '200': { description: 'New token pair' } },
      },
    },
    '/dashboard/metrics': {
      get: {
        tags: ['Dashboard'],
        security: [{ BearerAuth: [] }],
        summary: 'Fetch 17 dynamic KPIs, funnel, acquisition series, source & employee analytics',
        parameters: [
          { name: 'range', in: 'query', schema: { type: 'string', enum: ['today', 'yesterday', '7d', '30d', 'this_month', 'last_month', 'custom'] } },
        ],
        responses: { '200': { description: 'Dashboard metrics payload' } },
      },
    },
    '/leads': {
      get: {
        tags: ['Leads'],
        security: [{ BearerAuth: [] }],
        summary: 'List leads with search, filters, sorting, pagination, and RBAC ownership isolation',
        responses: { '200': { description: 'Paginated leads list' } },
      },
      post: {
        tags: ['Leads'],
        security: [{ BearerAuth: [] }],
        summary: 'Create a new lead with normalized duplicate detection and automated assignment',
        responses: { '201': { description: 'Lead created' }, '409': { description: 'Duplicate lead detected' } },
      },
    },
    '/leads/{id}': {
      get: {
        tags: ['Leads'],
        security: [{ BearerAuth: [] }],
        summary: 'Retrieve complete Lead 360 history, notes, calls, emails, WhatsApp, follow-ups, and deals',
        parameters: [{ name: 'id', in: 'path', required: true, schema: { type: 'integer' } }],
        responses: { '200': { description: 'Lead 360 profile' }, '403': { description: 'Forbidden' } },
      },
      patch: {
        tags: ['Leads'],
        security: [{ BearerAuth: [] }],
        summary: 'Update lead details and status',
        parameters: [{ name: 'id', in: 'path', required: true, schema: { type: 'integer' } }],
        responses: { '200': { description: 'Lead updated' } },
      },
    },
    '/followups': {
      get: {
        tags: ['Follow-ups'],
        security: [{ BearerAuth: [] }],
        summary: 'List follow-ups filtered by today, overdue, pending, or completed',
        responses: { '200': { description: 'Follow-ups list' } },
      },
      post: {
        tags: ['Follow-ups'],
        security: [{ BearerAuth: [] }],
        summary: 'Schedule a follow-up with reminder',
        responses: { '201': { description: 'Follow-up scheduled' } },
      },
    },
    '/followups/{id}/complete': {
      post: {
        tags: ['Follow-ups'],
        security: [{ BearerAuth: [] }],
        summary: 'Complete a follow-up (strictly requires outcome) and optionally schedule next follow-up',
        parameters: [{ name: 'id', in: 'path', required: true, schema: { type: 'integer' } }],
        responses: { '200': { description: 'Follow-up completed' }, '400': { description: 'Outcome missing' } },
      },
    },
    '/deals': {
      get: {
        tags: ['Sales Pipeline'],
        security: [{ BearerAuth: [] }],
        summary: 'Fetch Kanban stages and deals',
        responses: { '200': { description: 'Pipeline board data' } },
      },
      post: {
        tags: ['Sales Pipeline'],
        security: [{ BearerAuth: [] }],
        summary: 'Create a pipeline deal linked to a lead',
        responses: { '201': { description: 'Deal created' } },
      },
    },
    '/v1/leads': {
      post: {
        tags: ['Public Capture API'],
        security: [{ ApiKeyAuth: [] }],
        summary: 'Universal Website Contact Form lead capture endpoint with UTM, spam honeypot, deduplication, and auto-assignment',
        responses: { '201': { description: 'Lead captured' }, '401': { description: 'Invalid API key' } },
      },
    },
    '/webhooks/meta': {
      post: {
        tags: ['Webhooks'],
        summary: 'Meta Lead Ads Webhook receiver (X-Hub-Signature-256 verified)',
        responses: { '200': { description: 'Event processed' } },
      },
    },
    '/webhooks/google-ads': {
      post: {
        tags: ['Webhooks'],
        summary: 'Google Ads Lead Form Assets webhook receiver',
        responses: { '201': { description: 'Lead captured' } },
      },
    },
    '/webhooks/linkedin': {
      post: {
        tags: ['Webhooks'],
        summary: 'LinkedIn Lead Gen Forms webhook receiver',
        responses: { '201': { description: 'Lead captured' } },
      },
    },
    '/webhooks/justdial': {
      post: {
        tags: ['Webhooks'],
        summary: 'Justdial Partner Lead Delivery webhook receiver',
        responses: { '201': { description: 'Lead captured' } },
      },
    },
    '/ai/lead/{id}/analyze': {
      post: {
        tags: ['Gemini AI'],
        security: [{ BearerAuth: [] }],
        summary: 'Run Gemini AI scoring, Hot/Warm/Cold classification, summary, and next-action suggestion',
        parameters: [{ name: 'id', in: 'path', required: true, schema: { type: 'integer' } }],
        responses: { '200': { description: 'AI analysis generated' } },
      },
    },
    '/ai/assistant': {
      post: {
        tags: ['Gemini AI'],
        security: [{ BearerAuth: [] }],
        summary: 'Query RBAC-scoped Gemini AI Sales Assistant',
        responses: { '200': { description: 'Assistant response' } },
      },
    },
    '/reports/summary': {
      get: {
        tags: ['Reports'],
        security: [{ BearerAuth: [] }],
        summary: 'Fetch 14 dynamic analytics reports & employee leaderboard',
        responses: { '200': { description: 'Reports payload' } },
      },
    },
    '/billing': {
      get: {
        tags: ['Billing & GST Documents'],
        security: [{ BearerAuth: [] }],
        summary: 'List Quotations, Proforma Invoices, Tax Invoices, and Credit Notes with RBAC ownership isolation',
        responses: { '200': { description: 'Documents list' } },
      },
      post: {
        tags: ['Billing & GST Documents'],
        security: [{ BearerAuth: [] }],
        summary: 'Create a Quotation, Proforma Invoice, GST Tax Invoice, or Credit Note with CGST+SGST / IGST computation',
        responses: { '201': { description: 'Document created' } },
      },
    },
    '/billing/{id}/convert-to-proforma': {
      post: {
        tags: ['Billing & GST Documents'],
        security: [{ BearerAuth: [] }],
        summary: 'Convert a Quotation into a Proforma Invoice',
        parameters: [{ name: 'id', in: 'path', required: true, schema: { type: 'integer' } }],
        responses: { '201': { description: 'Proforma Invoice created' } },
      },
    },
    '/billing/{id}/convert-to-invoice': {
      post: {
        tags: ['Billing & GST Documents'],
        security: [{ BearerAuth: [] }],
        summary: 'Convert a Quotation or Proforma Invoice directly into a GST Tax Invoice',
        parameters: [{ name: 'id', in: 'path', required: true, schema: { type: 'integer' } }],
        responses: { '201': { description: 'Tax Invoice created' } },
      },
    },
  },
};

router.get('/openapi.json', (_req, res) => {
  res.json(openApiSpec);
});

export default router;
