import fs from 'node:fs';
import path from 'node:path';
import PptxGenJS from 'pptxgenjs';

const COLOR = {
  navy: '0F172A',
  navyDeep: '020617',
  navyLight: '1E293B',
  coral: 'FF4638',
  coralDark: 'E5382B',
  coralSoft: 'FFF1F0',
  slate900: '0F172A',
  slate700: '334155',
  slate600: '475569',
  slate500: '64748B',
  slate300: 'CBD5E1',
  slate200: 'E2E8F0',
  slate100: 'F1F5F9',
  surface: 'F8FAFC',
  white: 'FFFFFF',
  emerald: '059669',
  emeraldSoft: 'ECFDF5',
  amber: 'D97706',
  amberSoft: 'FFFBEB',
  blue: '1D4ED8',
  blueSoft: 'EFF6FF',
};

const FONT_HEAD = 'Calibri';
const FONT_BODY = 'Calibri';

function resolveExistingAsset(relPath: string): string | null {
  const full = path.resolve(process.cwd(), relPath);
  return fs.existsSync(full) ? full : null;
}

function addSlideChrome(
  slide: PptxGenJS.Slide,
  pptx: PptxGenJS,
  options: {
    eyebrow: string;
    title: string;
    subtitle?: string;
    slideNum: number;
    totalSlides: number;
    logoPath: string | null;
  },
) {
  // Top thin coral accent line
  slide.addShape(pptx.ShapeType.rect, {
    x: 0,
    y: 0,
    w: 13.333,
    h: 0.06,
    fill: { color: COLOR.coral },
    line: { color: COLOR.coral, width: 0 },
  });

  // Eyebrow label
  slide.addText(options.eyebrow.toUpperCase(), {
    x: 0.65,
    y: 0.28,
    w: 8.5,
    h: 0.24,
    fontFace: FONT_BODY,
    fontSize: 9.5,
    bold: true,
    color: COLOR.coral,
    charSpacing: 1.5,
  });

  // Main slide title
  slide.addText(options.title, {
    x: 0.65,
    y: 0.52,
    w: 9.6,
    h: 0.45,
    fontFace: FONT_HEAD,
    fontSize: 22,
    bold: true,
    color: COLOR.slate900,
  });

  if (options.subtitle) {
    slide.addText(options.subtitle, {
      x: 0.65,
      y: 0.96,
      w: 10.5,
      h: 0.28,
      fontFace: FONT_BODY,
      fontSize: 11.5,
      color: COLOR.slate500,
    });
  }

  // Right brand logo in header
  if (options.logoPath) {
    slide.addImage({
      path: options.logoPath,
      x: 11.15,
      y: 0.34,
      w: 1.55,
      h: 0.48,
      sizing: { type: 'contain', w: 1.55, h: 0.48 },
    });
  }

  // Header divider line
  slide.addShape(pptx.ShapeType.line, {
    x: 0.65,
    y: 1.32,
    w: 12.03,
    h: 0,
    line: { color: COLOR.slate200, width: 1 },
  });

  // Quiet footer
  slide.addShape(pptx.ShapeType.line, {
    x: 0.65,
    y: 7.02,
    w: 12.03,
    h: 0,
    line: { color: COLOR.slate200, width: 0.75 },
  });

  slide.addText('Digitace Tech Solutions Pvt. Ltd.  |  Digitace CRM — Enterprise Revenue & GST Billing OS', {
    x: 0.65,
    y: 7.08,
    w: 9.2,
    h: 0.26,
    fontFace: FONT_BODY,
    fontSize: 9,
    color: COLOR.slate500,
  });

  slide.addText(`${options.slideNum} / ${options.totalSlides}`, {
    x: 11.3,
    y: 7.08,
    w: 1.38,
    h: 0.26,
    align: 'right',
    fontFace: FONT_BODY,
    fontSize: 9,
    bold: true,
    color: COLOR.slate600,
  });
}

function addCard(
  slide: PptxGenJS.Slide,
  pptx: PptxGenJS,
  opts: {
    x: number;
    y: number;
    w: number;
    h: number;
    fill?: string;
    border?: string;
    accentTop?: string;
  },
) {
  slide.addShape(pptx.ShapeType.roundRect, {
    x: opts.x,
    y: opts.y,
    w: opts.w,
    h: opts.h,
    rectRadius: 0.08,
    fill: { color: opts.fill || COLOR.white },
    line: { color: opts.border || COLOR.slate200, width: 1 },
  });
  if (opts.accentTop) {
    slide.addShape(pptx.ShapeType.rect, {
      x: opts.x + 0.08,
      y: opts.y,
      w: opts.w - 0.16,
      h: 0.05,
      fill: { color: opts.accentTop },
      line: { color: opts.accentTop, width: 0 },
    });
  }
}

export async function generateDemoPresentationPptx(): Promise<Buffer> {
  const pptx = new PptxGenJS();
  pptx.layout = 'LAYOUT_WIDE'; // 13.333" x 7.5"
  pptx.author = 'Digitace Tech Solutions Pvt. Ltd.';
  pptx.company = 'Digitace Tech Solutions Pvt. Ltd.';
  pptx.subject = 'Digitace CRM — Enterprise Product Demo & Sales Presentation';
  pptx.title = 'Digitace CRM Product Demo & Presentation';

  const logoPath = resolveExistingAsset('public/assets/aistudio/ChatGPT_Image_Nov_7__2026__09_57_11_PM_5558636f.png');
  const heroPath = resolveExistingAsset('src/assets/images/saas_hero_workspace_1795085006624.jpg');
  const teamPath = resolveExistingAsset('src/assets/images/saas_enterprise_team_1795085006511.jpg');

  const TOTAL_SLIDES = 12;

  // =========================================================================
  // SLIDE 1: COVER SLIDE
  // =========================================================================
  {
    const s = pptx.addSlide();
    s.background = { color: COLOR.navy };

    // Coral left accent bar
    s.addShape(pptx.ShapeType.rect, {
      x: 0,
      y: 0,
      w: 0.14,
      h: 7.5,
      fill: { color: COLOR.coral },
      line: { color: COLOR.coral, width: 0 },
    });

    // White pill backing for crisp Digitace logo
    s.addShape(pptx.ShapeType.roundRect, {
      x: 0.75,
      y: 0.65,
      w: 2.65,
      h: 0.8,
      rectRadius: 0.08,
      fill: { color: COLOR.white },
      line: { color: COLOR.slate200, width: 0.5 },
    });
    if (logoPath) {
      s.addImage({
        path: logoPath,
        x: 0.9,
        y: 0.74,
        w: 2.35,
        h: 0.62,
        sizing: { type: 'contain', w: 2.35, h: 0.62 },
      });
    } else {
      s.addText('DIGITACE TECH SOLUTIONS', {
        x: 0.9,
        y: 0.85,
        w: 2.35,
        h: 0.4,
        fontFace: FONT_HEAD,
        fontSize: 13,
        bold: true,
        color: COLOR.navy,
      });
    }

    s.addText('PRODUCT DEMO & ENTERPRISE PRESENTATION', {
      x: 0.75,
      y: 1.85,
      w: 6.4,
      h: 0.3,
      fontFace: FONT_BODY,
      fontSize: 11,
      bold: true,
      color: COLOR.coral,
      charSpacing: 1.8,
    });

    s.addText('Digitace CRM', {
      x: 0.75,
      y: 2.2,
      w: 6.4,
      h: 0.85,
      fontFace: FONT_HEAD,
      fontSize: 42,
      bold: true,
      color: COLOR.white,
    });

    s.addText('Capture every lead. Close deals faster.\nBill GST in one unified workspace.', {
      x: 0.75,
      y: 3.12,
      w: 6.4,
      h: 0.95,
      fontFace: FONT_HEAD,
      fontSize: 20,
      bold: false,
      color: 'E2E8F0',
    });

    s.addText(
      'An enterprise B2B revenue operating system combining omnichannel lead capture, automated employee distribution, Kanban sales pipeline, Gemini AI scoring, and watermark-free GST invoicing — starting with a 30-day free trial.',
      {
        x: 0.75,
        y: 4.25,
        w: 6.3,
        h: 1.05,
        fontFace: FONT_BODY,
        fontSize: 12.5,
        color: '94A3B8',
      },
    );

    // 4 Highlight KPI chips at bottom-left
    const coverStats = [
      { v: '30 Days', l: 'Free Enterprise Trial' },
      { v: '8 Roles', l: 'Super-Admin RBAC' },
      { v: '4 Doc Types', l: 'Quote · PI · Tax Inv · CN' },
      { v: '6+ Channels', l: 'Ads & Portals Sync' },
    ];
    coverStats.forEach((st, idx) => {
      const cx = 0.75 + idx * 1.62;
      s.addShape(pptx.ShapeType.roundRect, {
        x: cx,
        y: 5.55,
        w: 1.5,
        h: 0.92,
        rectRadius: 0.06,
        fill: { color: COLOR.navyLight },
        line: { color: '334155', width: 1 },
      });
      s.addText(st.v, {
        x: cx + 0.1,
        y: 5.65,
        w: 1.3,
        h: 0.36,
        fontFace: FONT_HEAD,
        fontSize: 15,
        bold: true,
        color: COLOR.white,
      });
      s.addText(st.l, {
        x: cx + 0.1,
        y: 6.03,
        w: 1.3,
        h: 0.36,
        fontFace: FONT_BODY,
        fontSize: 9,
        color: 'CBD5E1',
      });
    });

    // Right Hero Image Frame
    s.addShape(pptx.ShapeType.roundRect, {
      x: 7.45,
      y: 1.35,
      w: 5.2,
      h: 4.75,
      rectRadius: 0.12,
      fill: { color: COLOR.navyLight },
      line: { color: '334155', width: 1.5 },
    });
    if (heroPath) {
      s.addImage({
        path: heroPath,
        x: 7.6,
        y: 1.5,
        w: 4.9,
        h: 3.4,
        sizing: { type: 'cover', w: 4.9, h: 3.4 },
      });
    }
    s.addText('ENTERPRISE SAAS ARCHITECTURE', {
      x: 7.65,
      y: 5.08,
      w: 4.8,
      h: 0.24,
      fontFace: FONT_BODY,
      fontSize: 9.5,
      bold: true,
      color: COLOR.coral,
      charSpacing: 1.2,
    });
    s.addText(
      'Isolated tenant workspace per organization · Super-Admin controlled user logins · Real-time PostgreSQL Cloud SQL persistence',
      {
        x: 7.65,
        y: 5.34,
        w: 4.8,
        h: 0.62,
        fontFace: FONT_BODY,
        fontSize: 10.5,
        color: 'CBD5E1',
      },
    );

    // Bottom footer bar
    s.addText('Digitace Tech Solutions Pvt. Ltd.   ·   www.digitacetechsolutions.com   ·   Plans from ₹999/month + GST', {
      x: 0.75,
      y: 6.92,
      w: 11.8,
      h: 0.3,
      fontFace: FONT_BODY,
      fontSize: 10,
      color: '94A3B8',
    });
  }

  // =========================================================================
  // SLIDE 2: EXECUTIVE SUMMARY — PROBLEM VS. SOLUTION
  // =========================================================================
  {
    const s = pptx.addSlide();
    s.background = { color: COLOR.surface };
    addSlideChrome(s, pptx, {
      eyebrow: 'Executive Overview',
      title: 'Why Growing Sales Teams Switch to Digitace CRM',
      subtitle: 'Eliminate fragmented spreadsheets, slow lead response, unverified logins, and disconnected billing tools.',
      slideNum: 2,
      totalSlides: TOTAL_SLIDES,
      logoPath,
    });

    // Left Column: Pain Points
    addCard(s, pptx, { x: 0.65, y: 1.55, w: 5.85, h: 5.2, fill: COLOR.white, border: COLOR.slate200, accentTop: COLOR.slate500 });
    s.addText('Common Revenue Bottlenecks', {
      x: 0.9,
      y: 1.75,
      w: 5.3,
      h: 0.36,
      fontFace: FONT_HEAD,
      fontSize: 16,
      bold: true,
      color: COLOR.slate900,
    });

    const pains = [
      ['Scattered Lead Sources', 'Enquiries from Meta, Google, IndiaMART, and Justdial sit in separate portals and CSVs, causing slow first-call turnaround.'],
      ['Missed Follow-Ups & Leakage', 'No automated SLA alerts when high-intent leads go uncontacted or executives miss scheduled callbacks.'],
      ['Unsecured Team Access', 'Open self-signup CRMs expose pipeline data to unverified users without Super-Admin governance.'],
      ['Disconnected Billing Tools', 'Sales reps recreate customer details in external tools to issue Quotations, Proforma Invoices, Tax Invoices, and Credit Notes.'],
      ['Zero Root-Cause Visibility', 'Managers lack real-time source ROI, employee target attainment, and AI insight into why deals were lost.'],
    ];

    pains.forEach(([head, desc], i) => {
      const py = 2.25 + i * 0.88;
      s.addShape(pptx.ShapeType.ellipse, {
        x: 0.92,
        y: py + 0.08,
        w: 0.14,
        h: 0.14,
        fill: { color: COLOR.slate500 },
        line: { color: COLOR.slate500, width: 0 },
      });
      s.addText(head, {
        x: 1.18,
        y: py,
        w: 5.05,
        h: 0.25,
        fontFace: FONT_HEAD,
        fontSize: 12,
        bold: true,
        color: COLOR.slate900,
      });
      s.addText(desc, {
        x: 1.18,
        y: py + 0.25,
        w: 5.05,
        h: 0.52,
        fontFace: FONT_BODY,
        fontSize: 10.2,
        color: COLOR.slate600,
      });
    });

    // Right Column: Digitace Solution
    addCard(s, pptx, { x: 6.83, y: 1.55, w: 5.85, h: 5.2, fill: COLOR.navy, border: COLOR.navy, accentTop: COLOR.coral });
    s.addText('The Digitace CRM Advantage', {
      x: 7.08,
      y: 1.75,
      w: 5.3,
      h: 0.36,
      fontFace: FONT_HEAD,
      fontSize: 16,
      bold: true,
      color: COLOR.white,
    });

    const wins = [
      ['Unified Omnichannel Capture', 'Instant API & webhook sync from Meta, Google, LinkedIn, IndiaMART, Justdial, and website forms with auto-deduplication.'],
      ['Automated Routing & SLA Escalation', 'Round-Robin, Weighted, Service & Location routing with automated overdue escalation to Managers & Team Leaders.'],
      ['Super-Admin Provisioned Security', 'Strict workspace isolation where only employee accounts created by your Super Admin can sign in.'],
      ['End-to-End GST Billing Suite', 'Watermark-free Quotations, Proforma Invoices, CGST/SGST/IGST Tax Invoices & Credit Notes with auto-prefix, signature, stamp & 1-click email PDF.'],
      ['Built-in Gemini AI Co-Pilot', 'Automated Hot/Warm/Cold lead scoring, executive summaries, smart follow-up drafts & lost-deal analysis.'],
    ];

    wins.forEach(([head, desc], i) => {
      const py = 2.25 + i * 0.88;
      s.addShape(pptx.ShapeType.ellipse, {
        x: 7.1,
        y: py + 0.08,
        w: 0.14,
        h: 0.14,
        fill: { color: COLOR.coral },
        line: { color: COLOR.coral, width: 0 },
      });
      s.addText(head, {
        x: 7.36,
        y: py,
        w: 5.05,
        h: 0.25,
        fontFace: FONT_HEAD,
        fontSize: 12,
        bold: true,
        color: COLOR.white,
      });
      s.addText(desc, {
        x: 7.36,
        y: py + 0.25,
        w: 5.05,
        h: 0.52,
        fontFace: FONT_BODY,
        fontSize: 10.2,
        color: 'CBD5E1',
      });
    });
  }

  // =========================================================================
  // SLIDE 3: OMNICHANNEL LEAD CAPTURE & INTEGRATIONS
  // =========================================================================
  {
    const s = pptx.addSlide();
    s.background = { color: COLOR.surface };
    addSlideChrome(s, pptx, {
      eyebrow: 'Module 01 · Acquisition',
      title: 'Omnichannel Lead Capture & Instant Deduplication',
      subtitle: 'Connect every ad network, B2B marketplace, and website form directly into your tenant pipeline.',
      slideNum: 3,
      totalSlides: TOTAL_SLIDES,
      logoPath,
    });

    const channels = [
      {
        tag: 'PAID SOCIAL',
        name: 'Meta Lead Ads',
        detail: 'Real-time webhook ingestion from Facebook & Instagram Lead Forms with campaign, ad-set & form attribution.',
        color: COLOR.blue,
      },
      {
        tag: 'PAID SEARCH',
        name: 'Google Ads & LinkedIn',
        detail: 'Capture high-intent search and B2B LinkedIn Lead Gen forms automatically with UTM & keyword mapping.',
        color: COLOR.coral,
      },
      {
        tag: 'B2B PORTALS',
        name: 'IndiaMART & Justdial',
        detail: 'Scheduled & webhook enquiry sync from IndiaMART CRM API and Justdial lead feeds with zero copy-pasting.',
        color: COLOR.amber,
      },
      {
        tag: 'WEBSITE API',
        name: 'Universal Capture Endpoint',
        detail: 'Secure X-API-Key REST webhook (POST /api/v1/leads) for landing pages, contact forms, and ERP integrations.',
        color: COLOR.emerald,
      },
      {
        tag: 'BULK MIGRATION',
        name: 'Excel & CSV Import Wizard',
        detail: 'Upload spreadsheets with dynamic column mapping, row validation, duplicate skip/merge, and import history logs.',
        color: COLOR.navy,
      },
      {
        tag: 'ENGAGEMENT',
        name: 'WhatsApp Cloud & SMTP Mail',
        detail: 'Send instant acknowledgements, proposal PDFs, and tax invoices directly from the lead or billing record.',
        color: COLOR.coral,
      },
    ];

    channels.forEach((ch, idx) => {
      const col = idx % 3;
      const row = Math.floor(idx / 3);
      const cx = 0.65 + col * 4.1;
      const cy = 1.55 + row * 2.15;

      addCard(s, pptx, { x: cx, y: cy, w: 3.85, h: 1.92, fill: COLOR.white, border: COLOR.slate200, accentTop: ch.color });
      s.addText(ch.tag, {
        x: cx + 0.22,
        y: cy + 0.2,
        w: 3.4,
        h: 0.22,
        fontFace: FONT_BODY,
        fontSize: 9,
        bold: true,
        color: ch.color,
        charSpacing: 1.2,
      });
      s.addText(ch.name, {
        x: cx + 0.22,
        y: cy + 0.44,
        w: 3.4,
        h: 0.34,
        fontFace: FONT_HEAD,
        fontSize: 15,
        bold: true,
        color: COLOR.slate900,
      });
      s.addText(ch.detail, {
        x: cx + 0.22,
        y: cy + 0.84,
        w: 3.4,
        h: 0.92,
        fontFace: FONT_BODY,
        fontSize: 10.5,
        color: COLOR.slate600,
      });
    });

    // Bottom banner strip
    addCard(s, pptx, { x: 0.65, y: 5.95, w: 12.03, h: 0.85, fill: COLOR.navy, border: COLOR.navy });
    s.addText('SMART DEDUPLICATION & AUDITABILITY', {
      x: 0.9,
      y: 6.06,
      w: 3.8,
      h: 0.22,
      fontFace: FONT_BODY,
      fontSize: 9.5,
      bold: true,
      color: COLOR.coral,
      charSpacing: 1.1,
    });
    s.addText(
      'Every inbound lead is normalized by phone & email to prevent duplicate rep outreach, encrypted with AES-256-GCM integration credentials, and logged in real-time Webhook & Integration Sync history.',
      {
        x: 0.9,
        y: 6.29,
        w: 11.5,
        h: 0.42,
        fontFace: FONT_BODY,
        fontSize: 10.5,
        color: 'E2E8F0',
      },
    );
  }

  // =========================================================================
  // SLIDE 4: INTELLIGENT LEAD DISTRIBUTION & 8-ROLE RBAC
  // =========================================================================
  {
    const s = pptx.addSlide();
    s.background = { color: COLOR.surface };
    addSlideChrome(s, pptx, {
      eyebrow: 'Module 02 · Governance & Routing',
      title: 'Automated Lead Distribution & 8-Role Enterprise Security',
      subtitle: 'Row-locked transactional assignment ensures fair distribution while Super-Admin provisioning locks access.',
      slideNum: 4,
      totalSlides: TOTAL_SLIDES,
      logoPath,
    });

    // Left: 5 Routing Strategies
    addCard(s, pptx, { x: 0.65, y: 1.55, w: 5.65, h: 5.2, fill: COLOR.white, border: COLOR.slate200, accentTop: COLOR.coral });
    s.addText('5 Transactional Lead Routing Engines', {
      x: 0.9,
      y: 1.74,
      w: 5.15,
      h: 0.35,
      fontFace: FONT_HEAD,
      fontSize: 15.5,
      bold: true,
      color: COLOR.slate900,
    });
    s.addText('Respects active employee status, daily lead capacity caps, and priority rules:', {
      x: 0.9,
      y: 2.1,
      w: 5.15,
      h: 0.26,
      fontFace: FONT_BODY,
      fontSize: 10,
      color: COLOR.slate500,
    });

    const strategies = [
      ['1. Round-Robin', 'Cycles evenly across eligible active executives using row-level cursor locking (zero race conditions).'],
      ['2. Weighted Capacity', 'Distributes proportionally by senior/junior rep weightage scores and daily quota limits.'],
      ['3. Service-Based', 'Routes specific product or service enquiries (e.g., Enterprise ERP vs. GST Setup) to domain specialists.'],
      ['4. Location / Geo', 'Matches city/state enquiries directly to regional sales teams and territory reps.'],
      ['5. Team & Manual Reassign', 'Assigns to sales pods or allows Managers / Team Leaders to bulk-reassign with full history audit.'],
    ];

    strategies.forEach(([title, body], idx) => {
      const sy = 2.48 + idx * 0.82;
      addCard(s, pptx, { x: 0.9, y: sy, w: 5.15, h: 0.72, fill: COLOR.surface, border: COLOR.slate200 });
      s.addText(title, {
        x: 1.06,
        y: sy + 0.08,
        w: 4.85,
        h: 0.22,
        fontFace: FONT_HEAD,
        fontSize: 11.5,
        bold: true,
        color: COLOR.coralDark,
      });
      s.addText(body, {
        x: 1.06,
        y: sy + 0.31,
        w: 4.85,
        h: 0.36,
        fontFace: FONT_BODY,
        fontSize: 9.8,
        color: COLOR.slate600,
      });
    });

    // Right: 8 Enterprise Roles & Super-Admin Lock
    addCard(s, pptx, { x: 6.55, y: 1.55, w: 6.13, h: 5.2, fill: COLOR.white, border: COLOR.slate200, accentTop: COLOR.navy });
    s.addText('8 Granular RBAC Roles (22+ Permissions)', {
      x: 6.8,
      y: 1.74,
      w: 5.6,
      h: 0.35,
      fontFace: FONT_HEAD,
      fontSize: 15.5,
      bold: true,
      color: COLOR.slate900,
    });
    s.addText('Login strictly restricted to employee accounts created by your organization’s Super Admin:', {
      x: 6.8,
      y: 2.1,
      w: 5.65,
      h: 0.26,
      fontFace: FONT_BODY,
      fontSize: 10,
      color: COLOR.slate500,
    });

    const roles = [
      ['Super Admin', 'Full system control, user creation, billing setup & audit logs'],
      ['Admin', 'Manage teams, leads, routing rules, billing & reports'],
      ['Sales Manager', 'Oversee teams, assign leads & receive SLA escalations'],
      ['Team Leader', 'Monitor pod follow-ups, pipeline & reassign team leads'],
      ['Sales Executive', 'Manage assigned leads, calls, follow-ups & quotes'],
      ['Lead Generator', 'Create, import & qualify inbound enquiries'],
      ['Marketing Manager', 'Campaigns, ad sources, integrations & ROI analytics'],
      ['Accounts Viewer', 'Read-only access to revenue, invoices & executive reports'],
    ];

    roles.forEach(([rName, rDesc], idx) => {
      const col = idx % 2;
      const row = Math.floor(idx / 2);
      const rx = 6.8 + col * 2.86;
      const ry = 2.48 + row * 0.92;
      addCard(s, pptx, { x: rx, y: ry, w: 2.74, h: 0.82, fill: COLOR.surface, border: COLOR.slate200 });
      s.addText(rName, {
        x: rx + 0.14,
        y: ry + 0.1,
        w: 2.46,
        h: 0.22,
        fontFace: FONT_HEAD,
        fontSize: 11,
        bold: true,
        color: COLOR.navy,
      });
      s.addText(rDesc, {
        x: rx + 0.14,
        y: ry + 0.33,
        w: 2.46,
        h: 0.42,
        fontFace: FONT_BODY,
        fontSize: 9.2,
        color: COLOR.slate600,
      });
    });

    s.addShape(pptx.ShapeType.roundRect, {
      x: 6.8,
      y: 6.18,
      w: 5.62,
      h: 0.42,
      rectRadius: 0.05,
      fill: { color: COLOR.coralSoft },
      line: { color: COLOR.coral, width: 0.75 },
    });
    s.addText('Zero Public Employee Sign-Ups: Only Super-Admin provisioned accounts can log in.', {
      x: 6.95,
      y: 6.26,
      w: 5.35,
      h: 0.26,
      fontFace: FONT_BODY,
      fontSize: 10,
      bold: true,
      color: COLOR.coralDark,
    });
  }

  // =========================================================================
  // SLIDE 5: VISUAL SALES PIPELINE & FOLLOW-UP AUTOMATION
  // =========================================================================
  {
    const s = pptx.addSlide();
    s.background = { color: COLOR.surface };
    addSlideChrome(s, pptx, {
      eyebrow: 'Module 03 · Pipeline & SLA Execution',
      title: 'Visual Kanban Sales Pipeline & Follow-Up Escalation',
      subtitle: 'Move deals smoothly from first contact to Closed Won with weighted revenue forecasting and call logging.',
      slideNum: 5,
      totalSlides: TOTAL_SLIDES,
      logoPath,
    });

    // Horizontal stage chevrons/pills across top
    const stages = [
      { name: 'New Lead', prob: '10%', color: COLOR.slate600 },
      { name: 'Qualified', prob: '35%', color: COLOR.blue },
      { name: 'Meeting', prob: '50%', color: COLOR.blue },
      { name: 'Proposal Sent', prob: '70%', color: COLOR.amber },
      { name: 'Negotiation', prob: '85%', color: COLOR.coral },
      { name: 'Closed Won', prob: '100%', color: COLOR.emerald },
    ];

    stages.forEach((st, idx) => {
      const sx = 0.65 + idx * 2.02;
      addCard(s, pptx, { x: sx, y: 1.55, w: 1.9, h: 0.9, fill: COLOR.white, border: COLOR.slate200, accentTop: st.color });
      s.addText(st.name, {
        x: sx + 0.12,
        y: cyStageTitle(),
        w: 1.66,
        h: 0.3,
        fontFace: FONT_HEAD,
        fontSize: 12,
        bold: true,
        color: COLOR.slate900,
      });
      s.addText(`Win Prob: ${st.prob}`, {
        x: sx + 0.12,
        y: 2.06,
        w: 1.66,
        h: 0.24,
        fontFace: FONT_BODY,
        fontSize: 10,
        bold: true,
        color: st.color,
      });
    });

    function cyStageTitle() {
      return 1.72;
    }

    // Three detailed workflow columns below
    const cols = [
      {
        title: 'Kanban Deal Board & Forecasting',
        accent: COLOR.navy,
        items: [
          'Drag-and-drop or 1-click stage transitions synced directly with Lead Status.',
          'Automatic Weighted Pipeline Calculation (Deal Value × Stage Probability).',
          'Mandatory Lost Reason capture feeding AI Root-Cause Analysis.',
          'Custom stage probabilities & order configurable per workspace.',
        ],
      },
      {
        title: 'Follow-Up Reminders & Call Logs',
        accent: COLOR.coral,
        items: [
          'Schedule Call, WhatsApp, Email, or Demo Meeting reminders on every lead.',
          'Log call duration, outcome (Connected, Busy, Callback, Not Reachable) & remarks.',
          'Personal Today / Pending / Overdue task workbench for every Sales Executive.',
          'Real-time in-app notifications upon assignment & upcoming reminders.',
        ],
      },
      {
        title: 'Automated Overdue SLA Sweeps',
        accent: COLOR.emerald,
        items: [
          'Background scheduler monitors overdue follow-ups across all active tenants.',
          'Automatically marks overdue tasks and triggers manager escalation alerts.',
          'Ensures zero hot prospects slip through the cracks during high lead volume.',
          'Complete timeline activity log recorded on every lead record.',
        ],
      },
    ];

    cols.forEach((c, idx) => {
      const cx = 0.65 + idx * 4.1;
      addCard(s, pptx, { x: cx, y: 2.7, w: 3.85, h: 4.05, fill: COLOR.white, border: COLOR.slate200, accentTop: c.accent });
      s.addText(c.title, {
        x: cx + 0.24,
        y: 2.95,
        w: 3.38,
        h: 0.38,
        fontFace: FONT_HEAD,
        fontSize: 14.5,
        bold: true,
        color: COLOR.slate900,
      });
      c.items.forEach((line, lIdx) => {
        const ly = 3.5 + lIdx * 0.78;
        s.addShape(pptx.ShapeType.rect, {
          x: cx + 0.24,
          y: ly + 0.08,
          w: 0.1,
          h: 0.1,
          fill: { color: c.accent },
          line: { color: c.accent, width: 0 },
        });
        s.addText(line, {
          x: cx + 0.44,
          y: ly,
          w: 3.18,
          h: 0.64,
          fontFace: FONT_BODY,
          fontSize: 10.8,
          color: COLOR.slate600,
        });
      });
    });
  }

  // =========================================================================
  // SLIDE 6: COMPLETE GST BILLING SUITE (WATERMARK-FREE)
  // =========================================================================
  {
    const s = pptx.addSlide();
    s.background = { color: COLOR.surface };
    addSlideChrome(s, pptx, {
      eyebrow: 'Module 04 · Revenue & Compliance',
      title: 'Watermark-Free GST Billing Suite & Client Delivery',
      subtitle: 'Issue branded A4 Quotations, Proforma Invoices, GST Tax Invoices, and Credit Notes — ready to download or email.',
      slideNum: 6,
      totalSlides: TOTAL_SLIDES,
      logoPath,
    });

    // Top 4 Document Types Flow
    const docTypes = [
      { badge: 'STAGE 1', title: 'Quotation', desc: 'Send itemized price proposals with HSN/SAC, tax split & validity terms.', color: COLOR.blue },
      { badge: 'STAGE 2', title: 'Proforma Invoice (PI)', desc: 'Advance payment request generated in 1 click from an approved quote.', color: COLOR.amber },
      { badge: 'STAGE 3', title: 'GST Tax Invoice', desc: 'Compliant A4 invoice without watermarks, UPI QR code & amount in words.', color: COLOR.emerald },
      { badge: 'STAGE 4', title: 'Credit Note', desc: 'Adjust returns, discounts, or cancellations linked to original invoice number.', color: COLOR.coral },
    ];

    docTypes.forEach((d, idx) => {
      const dx = 0.65 + idx * 3.07;
      addCard(s, pptx, { x: dx, y: 1.55, w: 2.84, h: 1.65, fill: COLOR.white, border: COLOR.slate200, accentTop: d.color });
      s.addText(d.badge, {
        x: dx + 0.18,
        y: 1.72,
        w: 2.48,
        h: 0.22,
        fontFace: FONT_BODY,
        fontSize: 9,
        bold: true,
        color: d.color,
        charSpacing: 1,
      });
      s.addText(d.title, {
        x: dx + 0.18,
        y: 1.96,
        w: 2.48,
        h: 0.32,
        fontFace: FONT_HEAD,
        fontSize: 14,
        bold: true,
        color: COLOR.slate900,
      });
      s.addText(d.desc, {
        x: dx + 0.18,
        y: 2.34,
        w: 2.48,
        h: 0.72,
        fontFace: FONT_BODY,
        fontSize: 10.2,
        color: COLOR.slate600,
      });
    });

    // Bottom 2 Detail Cards: Tenant-Wide Settings + PDF & Email Delivery
    addCard(s, pptx, { x: 0.65, y: 3.45, w: 5.88, h: 3.3, fill: COLOR.white, border: COLOR.slate200, accentTop: COLOR.navy });
    s.addText('Centralized Admin Billing Setup (For All Users)', {
      x: 0.9,
      y: 3.65,
      w: 5.4,
      h: 0.34,
      fontFace: FONT_HEAD,
      fontSize: 14.5,
      bold: true,
      color: COLOR.slate900,
    });
    const adminBillingFeatures = [
      ['Auto-Prefix & Sequence Numbering', 'Configure custom prefixes per document type with {YYYY} & {FY} tokens (e.g., INV-{FY}-0001) and next sequence control.'],
      ['Digital Signature & Company Stamp', 'Upload Authorized Signatory & Company Seal once in Settings — automatically rendered on every document for all staff.'],
      ['Bulk Old Invoice Migration', 'Import historical Tax Invoices, Quotations, PIs & Credit Notes via Excel/CSV template without re-entry.'],
      ['Auto CGST+SGST vs. IGST Engine', 'Computes intra-state or inter-state GST automatically based on Supplier & Place of Supply state codes.'],
    ];
    adminBillingFeatures.forEach(([h, t], idx) => {
      const y = 4.1 + idx * 0.64;
      s.addText(`• ${h}: `, {
        x: 0.9,
        y,
        w: 5.4,
        h: 0.22,
        fontFace: FONT_HEAD,
        fontSize: 10.8,
        bold: true,
        color: COLOR.slate900,
      });
      s.addText(t, {
        x: 1.04,
        y: y + 0.21,
        w: 5.26,
        h: 0.38,
        fontFace: FONT_BODY,
        fontSize: 9.8,
        color: COLOR.slate600,
      });
    });

    addCard(s, pptx, { x: 6.8, y: 3.45, w: 5.88, h: 3.3, fill: COLOR.navy, border: COLOR.navy, accentTop: COLOR.coral });
    s.addText('1-Click PDF Download & Direct Client Email', {
      x: 7.05,
      y: 3.65,
      w: 5.4,
      h: 0.34,
      fontFace: FONT_HEAD,
      fontSize: 14.5,
      bold: true,
      color: COLOR.white,
    });
    const deliveryFeatures = [
      ['Clean Server-Generated A4 PDF', 'Download pixel-accurate GST PDFs (with logo, bank details, UPI QR, signature & stamp) directly from any invoice row or preview.'],
      ['Email Document to Client with Attachment', 'Send Quotation, PI, Tax Invoice, or Credit Note directly via organization SMTP with custom Subject, Message & attached PDF.'],
      ['Watermark-Free Client Branding', '100% white-labeled output showing your company identity, GSTIN, PAN, and terms — zero third-party CRM watermarks.'],
      ['1-Click Document Conversion', 'Convert Quotation → Proforma Invoice → Tax Invoice or raise a linked Credit Note while preserving all line items.'],
    ];
    deliveryFeatures.forEach(([h, t], idx) => {
      const y = 4.1 + idx * 0.64;
      s.addText(`• ${h}`, {
        x: 7.05,
        y,
        w: 5.4,
        h: 0.22,
        fontFace: FONT_HEAD,
        fontSize: 10.8,
        bold: true,
        color: COLOR.coral,
      });
      s.addText(t, {
        x: 7.19,
        y: y + 0.21,
        w: 5.26,
        h: 0.38,
        fontFace: FONT_BODY,
        fontSize: 9.8,
        color: 'CBD5E1',
      });
    });
  }

  // =========================================================================
  // SLIDE 7: GEMINI AI SALES CO-PILOT
  // =========================================================================
  {
    const s = pptx.addSlide();
    s.background = { color: COLOR.surface };
    addSlideChrome(s, pptx, {
      eyebrow: 'Module 05 · AI Sales Intelligence',
      title: 'Built-In Gemini AI Co-Pilot for High-Velocity Closing',
      subtitle: 'Server-side Gemini integration scores leads, summarizes timelines, drafts personalized outreach, and diagnoses lost deals.',
      slideNum: 7,
      totalSlides: TOTAL_SLIDES,
      logoPath,
    });

    const aiCards = [
      {
        num: '01',
        title: 'AI Lead Priority Scoring',
        tag: 'HOT · WARM · COLD',
        desc: 'Analyzes enquiry context, deal value, response speed, and source channel to generate a 0–100 conversion score and actionable next-step reason.',
      },
      {
        num: '02',
        title: 'Executive Lead Briefings',
        tag: 'INSTANT CONTEXT',
        desc: 'Condenses dozens of call remarks, follow-up notes, and stage transitions into a crisp 3-bullet briefing before every sales call.',
      },
      {
        num: '03',
        title: 'Smart Follow-Up & Reply Drafts',
        tag: 'EMAIL & WHATSAPP',
        desc: 'Generates context-aware WhatsApp follow-ups and formal email proposals tailored to the customer’s industry and service interest.',
      },
      {
        num: '04',
        title: 'Lost Deal Root-Cause AI',
        tag: 'REVENUE RECOVERY',
        desc: 'Audits Closed Lost and Not Interested records to uncover pricing, competitor, and turnaround bottlenecks with executive recommendations.',
      },
    ];

    aiCards.forEach((c, idx) => {
      const col = idx % 2;
      const row = Math.floor(idx / 2);
      const cx = 0.65 + col * 6.15;
      const cy = 1.58 + row * 2.58;

      addCard(s, pptx, { x: cx, y: cy, w: 5.88, h: 2.34, fill: COLOR.white, border: COLOR.slate200, accentTop: COLOR.coral });

      s.addShape(pptx.ShapeType.roundRect, {
        x: cx + 0.24,
        y: cy + 0.24,
        w: 0.56,
        h: 0.56,
        rectRadius: 0.08,
        fill: { color: COLOR.navy },
        line: { color: COLOR.navy, width: 0 },
      });
      s.addText(c.num, {
        x: cx + 0.24,
        y: cy + 0.34,
        w: 0.56,
        h: 0.36,
        align: 'center',
        fontFace: FONT_HEAD,
        fontSize: 15,
        bold: true,
        color: COLOR.white,
      });

      s.addText(c.tag, {
        x: cx + 0.96,
        y: cy + 0.22,
        w: 4.6,
        h: 0.22,
        fontFace: FONT_BODY,
        fontSize: 9,
        bold: true,
        color: COLOR.coral,
        charSpacing: 1.2,
      });
      s.addText(c.title, {
        x: cx + 0.96,
        y: cy + 0.45,
        w: 4.6,
        h: 0.34,
        fontFace: FONT_HEAD,
        fontSize: 16,
        bold: true,
        color: COLOR.slate900,
      });
      s.addText(c.desc, {
        x: cx + 0.24,
        y: cy + 1.0,
        w: 5.4,
        h: 1.1,
        fontFace: FONT_BODY,
        fontSize: 11.5,
        color: COLOR.slate600,
      });
    });
  }

  // =========================================================================
  // SLIDE 8: REAL-TIME DASHBOARDS & 11+ ANALYTICAL REPORTS
  // =========================================================================
  {
    const s = pptx.addSlide();
    s.background = { color: COLOR.surface };
    addSlideChrome(s, pptx, {
      eyebrow: 'Module 06 · Performance & Analytics',
      title: 'Executive Dashboards, Leaderboards & 11+ Live Reports',
      subtitle: 'Filter any date window and export clean Excel (.xlsx), CSV, or Print/PDF reports with role-scoped visibility.',
      slideNum: 8,
      totalSlides: TOTAL_SLIDES,
      logoPath,
    });

    // Top 4 KPI summary cards
    const kpis = [
      { label: 'Total & Active Leads', val: 'Real-Time Funnel', sub: 'Daily, monthly & status mix' },
      { label: 'Conversion & Win Rate', val: 'Target Attainment', sub: 'Per-rep quota vs. closed revenue' },
      { label: 'Response Speed SLA', val: 'Avg Response (Hrs)', sub: 'Overdue follow-up escalation tracking' },
      { label: 'Source & Ad ROI', val: 'Channel Attribution', sub: 'Cost-free campaign & portal breakdown' },
    ];
    kpis.forEach((k, idx) => {
      const kx = 0.65 + idx * 3.07;
      addCard(s, pptx, { x: kx, y: 1.55, w: 2.84, h: 1.32, fill: COLOR.navy, border: COLOR.navy, accentTop: COLOR.coral });
      s.addText(k.label.toUpperCase(), {
        x: kx + 0.18,
        y: 1.72,
        w: 2.48,
        h: 0.22,
        fontFace: FONT_BODY,
        fontSize: 8.5,
        bold: true,
        color: '94A3B8',
        charSpacing: 0.8,
      });
      s.addText(k.val, {
        x: kx + 0.18,
        y: 1.98,
        w: 2.48,
        h: 0.34,
        fontFace: FONT_HEAD,
        fontSize: 14.5,
        bold: true,
        color: COLOR.white,
      });
      s.addText(k.sub, {
        x: kx + 0.18,
        y: 2.38,
        w: 2.48,
        h: 0.34,
        fontFace: FONT_BODY,
        fontSize: 9.8,
        color: 'CBD5E1',
      });
    });

    // Left: Report Directory Table
    addCard(s, pptx, { x: 0.65, y: 3.12, w: 7.45, h: 3.65, fill: COLOR.white, border: COLOR.slate200 });
    s.addText('Included Analytical Report Views & Exports', {
      x: 0.9,
      y: 3.3,
      w: 6.9,
      h: 0.34,
      fontFace: FONT_HEAD,
      fontSize: 14.5,
      bold: true,
      color: COLOR.slate900,
    });

    const reportList = [
      '1. Employee Performance Leaderboard & Monthly Target Attainment',
      '2. Source-Wise Lead & Revenue Report (with Bar Charts)',
      '3. Campaign-Wise Attribution & Pipeline Value',
      '4. Daily Lead Acquisition & Qualification Trend',
      '5. Monthly Revenue & Won Deal Velocity',
      '6. Team-Wise Pod Performance Comparison',
      '7. Service / Product Interest Breakdown',
      '8. City & Geographic Territory Report',
      '9. Lost Leads Audit + Gemini AI Root-Cause Summary',
      '10. Integration Sync & Webhook Health Report',
      '11. Bulk Excel/CSV Import & Export Audit History',
    ];
    reportList.forEach((r, idx) => {
      const col = idx < 6 ? 0 : 1;
      const row = idx < 6 ? idx : idx - 6;
      s.addText(r, {
        x: 0.9 + col * 3.58,
        y: 3.74 + row * 0.46,
        w: 3.45,
        h: 0.4,
        fontFace: FONT_BODY,
        fontSize: 10,
        color: COLOR.slate700,
      });
    });

    // Right: Team visual card
    addCard(s, pptx, { x: 8.35, y: 3.12, w: 4.33, h: 3.65, fill: COLOR.white, border: COLOR.slate200 });
    if (teamPath) {
      s.addImage({
        path: teamPath,
        x: 8.5,
        y: 3.26,
        w: 4.03,
        h: 2.25,
        sizing: { type: 'cover', w: 4.03, h: 2.25 },
      });
    }
    s.addText('Hierarchical Data Scoping', {
      x: 8.52,
      y: 5.62,
      w: 4.0,
      h: 0.28,
      fontFace: FONT_HEAD,
      fontSize: 12.5,
      bold: true,
      color: COLOR.slate900,
    });
    s.addText(
      'Sales Executives view personal KPIs, Team Leaders & Managers track their teams, and Admins/Accounts oversee organization-wide revenue.',
      {
        x: 8.52,
        y: 5.9,
        w: 4.0,
        h: 0.72,
        fontFace: FONT_BODY,
        fontSize: 10,
        color: COLOR.slate600,
      },
    );
  }

  // =========================================================================
  // SLIDE 9: ENTERPRISE ARCHITECTURE & SECURITY
  // =========================================================================
  {
    const s = pptx.addSlide();
    s.background = { color: COLOR.surface };
    addSlideChrome(s, pptx, {
      eyebrow: 'Architecture & Trust',
      title: 'Cloud-Native Multi-Tenant Architecture & Security',
      subtitle: 'Engineered for data isolation, cryptographic credential safety, and fast enterprise performance.',
      slideNum: 9,
      totalSlides: TOTAL_SLIDES,
      logoPath,
    });

    const pillars = [
      {
        title: 'Modern Full-Stack Stack',
        badge: 'TECHNOLOGY',
        color: COLOR.blue,
        bullets: [
          'Frontend: React 19 + TypeScript + Tailwind CSS',
          'Backend: Node.js + Express REST APIs',
          'Database: Cloud SQL PostgreSQL + Drizzle ORM',
          'AI Engine: Server-side Google Gemini SDK',
          'PDF & Docs: PDFKit & SheetJS (XLSX)',
        ],
      },
      {
        title: 'Strict Tenant & Auth Security',
        badge: 'ACCESS CONTROL',
        color: COLOR.coral,
        bullets: [
          'Tenant-isolated rows across every table (tenant_id)',
          'Super-Admin exclusive employee provisioning',
          'Bcrypt password hashing + JWT & Refresh rotation',
          'AES-256-GCM encryption for API & SMTP secrets',
          'Role-permission enforcement on every endpoint',
        ],
      },
      {
        title: 'Compliance & Deployment',
        badge: 'OPERATIONS',
        color: COLOR.emerald,
        bullets: [
          'Immutable Audit Logs (logins, edits, exports, billing)',
          'Rate limiting, Helmet headers & CORS hardening',
          'Automated SLA overdue background sweeps',
          'Workspace Subscription & Quota Management',
          'Production-ready Cloud & Docker deployment',
        ],
      },
    ];

    pillars.forEach((p, idx) => {
      const px = 0.65 + idx * 4.1;
      addCard(s, pptx, { x: px, y: 1.58, w: 3.85, h: 5.15, fill: COLOR.white, border: COLOR.slate200, accentTop: p.color });
      s.addText(p.badge, {
        x: px + 0.24,
        y: 1.82,
        w: 3.35,
        h: 0.22,
        fontFace: FONT_BODY,
        fontSize: 9,
        bold: true,
        color: p.color,
        charSpacing: 1.2,
      });
      s.addText(p.title, {
        x: px + 0.24,
        y: 2.08,
        w: 3.35,
        h: 0.36,
        fontFace: FONT_HEAD,
        fontSize: 15.5,
        bold: true,
        color: COLOR.slate900,
      });

      p.bullets.forEach((b, bIdx) => {
        const by = 2.7 + bIdx * 0.76;
        addCard(s, pptx, { x: px + 0.24, y: by, w: 3.37, h: 0.62, fill: COLOR.surface, border: COLOR.slate200 });
        s.addText(b, {
          x: px + 0.38,
          y: by + 0.11,
          w: 3.1,
          h: 0.4,
          fontFace: FONT_BODY,
          fontSize: 10.5,
          color: COLOR.slate700,
        });
      });
    });
  }

  // =========================================================================
  // SLIDE 10: LIVE PRODUCT DEMO SCRIPT (6-STEP WALKTHROUGH)
  // =========================================================================
  {
    const s = pptx.addSlide();
    s.background = { color: COLOR.surface };
    addSlideChrome(s, pptx, {
      eyebrow: 'Presenter Guide',
      title: 'Live 15-Minute Customer Demo Flow',
      subtitle: 'Follow this structured 6-step walkthrough when presenting Digitace CRM live to prospective clients.',
      slideNum: 10,
      totalSlides: TOTAL_SLIDES,
      logoPath,
    });

    const steps = [
      {
        step: 'STEP 01 · 2 MIN',
        title: 'Landing Page & 30-Day Trial Launch',
        detail: 'Show the transparent INR plans and click "Start 1-Month Free Trial" or sign in as Super Admin to demonstrate instant isolated workspace provisioning.',
      },
      {
        step: 'STEP 02 · 3 MIN',
        title: 'Lead Capture & Auto-Assignment',
        detail: 'Open Leads Workbench: create or import a lead via Excel/CSV, show source tags (Meta/IndiaMART), and demonstrate automated Round-Robin/Weighted routing.',
      },
      {
        step: 'STEP 03 · 2 MIN',
        title: 'Gemini AI Scoring & Follow-Up',
        detail: 'Open Lead Detail Drawer: click "AI Score & Brief" to score Hot/Warm/Cold, draft a WhatsApp/Email reply, and schedule a follow-up reminder.',
      },
      {
        step: 'STEP 04 · 2 MIN',
        title: 'Visual Kanban Pipeline',
        detail: 'Switch to Pipeline Board: move a deal card from Qualified → Proposal Sent → Won and watch weighted forecast KPIs update live.',
      },
      {
        step: 'STEP 05 · 4 MIN',
        title: 'GST Quotation → Tax Invoice & Email PDF',
        detail: 'Show Settings (Auto-Prefix, Signature/Stamp, Bulk Old Invoices), create a Quotation, convert to GST Tax Invoice without watermark, download PDF & email to client.',
      },
      {
        step: 'STEP 06 · 2 MIN',
        title: 'Reports, Roles & Audit Logs',
        detail: 'Open Reports (Employee Leaderboard, Source ROI, Excel Export) and Administration (8 RBAC roles, Super-Admin user creation, Audit Logs).',
      },
    ];

    steps.forEach((st, idx) => {
      const col = idx % 2;
      const row = Math.floor(idx / 2);
      const sx = 0.65 + col * 6.15;
      const sy = 1.56 + row * 1.76;

      addCard(s, pptx, { x: sx, y: sy, w: 5.88, h: 1.56, fill: COLOR.white, border: COLOR.slate200, accentTop: idx === 4 ? COLOR.coral : COLOR.navy });
      s.addText(st.step, {
        x: sx + 0.22,
        y: sy + 0.16,
        w: 5.4,
        h: 0.22,
        fontFace: FONT_BODY,
        fontSize: 9.5,
        bold: true,
        color: COLOR.coral,
        charSpacing: 1.2,
      });
      s.addText(st.title, {
        x: sx + 0.22,
        y: sy + 0.4,
        w: 5.4,
        h: 0.32,
        fontFace: FONT_HEAD,
        fontSize: 14,
        bold: true,
        color: COLOR.slate900,
      });
      s.addText(st.detail, {
        x: sx + 0.22,
        y: sy + 0.76,
        w: 5.4,
        h: 0.68,
        fontFace: FONT_BODY,
        fontSize: 10.4,
        color: COLOR.slate600,
      });
    });
  }

  // =========================================================================
  // SLIDE 11: SAAS PRICING & 1-MONTH FREE TRIAL
  // =========================================================================
  {
    const s = pptx.addSlide();
    s.background = { color: COLOR.surface };
    addSlideChrome(s, pptx, {
      eyebrow: 'Enterprise SaaS Plans',
      title: 'Simple, Transparent Pricing — Starting with a 1-Month Free Trial',
      subtitle: 'All plans include unlimited users during your 30-day free trial and 20% savings on annual billing.',
      slideNum: 11,
      totalSlides: TOTAL_SLIDES,
      logoPath,
    });

    const plans = [
      {
        badge: 'GETTING STARTED',
        name: 'Starter',
        price: '₹999',
        period: '/ month + GST',
        tagline: 'For small businesses getting started.',
        popular: false,
        features: [
          'Unlimited users',
          'Lead management',
          'Sales pipeline',
          'Follow-up reminders',
          'Basic reports',
          'Excel/CSV import & export',
        ],
      },
      {
        badge: 'MOST RECOMMENDED',
        name: 'Growth',
        price: '₹1,999',
        period: '/ month + GST',
        tagline: 'For growing businesses and sales teams.',
        popular: true,
        features: [
          'Everything in Starter',
          'Unlimited users',
          'Omnichannel lead capture',
          'Automated lead distribution',
          'GST quotations & invoices',
          'Credit notes',
          'Advanced sales pipeline',
          'Performance analytics',
        ],
      },
      {
        badge: 'ESTABLISHED TEAMS',
        name: 'Business',
        price: '₹3,999',
        period: '/ month + GST',
        tagline: 'For businesses managing multiple teams.',
        popular: false,
        features: [
          'Everything in Growth',
          'Advanced lead routing',
          'Multiple sales teams',
          'Advanced reports',
          'Custom pipeline stages',
          'Integration support',
          'Audit logs',
          'Priority support',
        ],
      },
      {
        badge: 'LARGE ORGANIZATIONS',
        name: 'Enterprise',
        price: 'Custom Pricing',
        period: 'Tailored SLA',
        tagline: 'For larger organizations.',
        popular: false,
        features: [
          'Everything in Business',
          'Custom workflows',
          'Dedicated onboarding',
          'Custom API integrations',
          'Advanced permissions',
          'Dedicated account support',
        ],
      },
    ];

    plans.forEach((p, idx) => {
      const px = 0.65 + idx * 3.06;
      const fill = p.popular ? COLOR.navy : COLOR.white;
      const border = p.popular ? COLOR.navy : COLOR.slate200;
      const textPrimary = p.popular ? COLOR.white : COLOR.slate900;
      const textMuted = p.popular ? 'CBD5E1' : COLOR.slate500;

      addCard(s, pptx, {
        x: px,
        y: 1.55,
        w: 2.86,
        h: 5.2,
        fill,
        border,
        accentTop: p.popular ? COLOR.coral : COLOR.slate300,
      });

      s.addText(p.badge, {
        x: px + 0.18,
        y: 1.72,
        w: 2.5,
        h: 0.2,
        fontFace: FONT_BODY,
        fontSize: 8.5,
        bold: true,
        color: p.popular ? COLOR.coral : COLOR.slate500,
        charSpacing: 1,
      });

      s.addText(p.name, {
        x: px + 0.18,
        y: 1.94,
        w: 2.5,
        h: 0.34,
        fontFace: FONT_HEAD,
        fontSize: 17,
        bold: true,
        color: textPrimary,
      });

      s.addText(p.tagline, {
        x: px + 0.18,
        y: 2.28,
        w: 2.5,
        h: 0.32,
        fontFace: FONT_BODY,
        fontSize: 9.5,
        color: textMuted,
      });

      s.addText(p.price, {
        x: px + 0.18,
        y: 2.68,
        w: 2.5,
        h: 0.4,
        fontFace: FONT_HEAD,
        fontSize: p.price === 'Custom Pricing' ? 18 : 23,
        bold: true,
        color: textPrimary,
      });

      s.addText(p.period, {
        x: px + 0.18,
        y: 3.08,
        w: 2.5,
        h: 0.22,
        fontFace: FONT_BODY,
        fontSize: 9.5,
        color: textMuted,
      });

      s.addText('30-day free trial included', {
        x: px + 0.18,
        y: 3.32,
        w: 2.5,
        h: 0.22,
        fontFace: FONT_BODY,
        fontSize: 9.5,
        bold: true,
        color: p.popular ? '6EE7B7' : COLOR.emerald,
      });

      s.addShape(pptx.ShapeType.line, {
        x: px + 0.18,
        y: 3.62,
        w: 2.5,
        h: 0,
        line: { color: p.popular ? '334155' : COLOR.slate200, width: 0.75 },
      });

      p.features.forEach((f, fIdx) => {
        s.addText(`✓  ${f}`, {
          x: px + 0.18,
          y: 3.74 + fIdx * 0.34,
          w: 2.5,
          h: 0.3,
          fontFace: FONT_BODY,
          fontSize: 9.8,
          color: p.popular ? 'E2E8F0' : COLOR.slate700,
        });
      });
    });
  }

  // =========================================================================
  // SLIDE 12: ONBOARDING ROADMAP & NEXT STEPS
  // =========================================================================
  {
    const s = pptx.addSlide();
    s.background = { color: COLOR.navy };

    s.addShape(pptx.ShapeType.rect, {
      x: 0,
      y: 0,
      w: 13.333,
      h: 0.08,
      fill: { color: COLOR.coral },
      line: { color: COLOR.coral, width: 0 },
    });

    // Logo badge
    s.addShape(pptx.ShapeType.roundRect, {
      x: 0.75,
      y: 0.6,
      w: 2.4,
      h: 0.72,
      rectRadius: 0.08,
      fill: { color: COLOR.white },
      line: { color: COLOR.slate200, width: 0.5 },
    });
    if (logoPath) {
      s.addImage({
        path: logoPath,
        x: 0.88,
        y: 0.68,
        w: 2.14,
        h: 0.56,
        sizing: { type: 'contain', w: 2.14, h: 0.56 },
      });
    }

    s.addText('NEXT STEPS & IMPLEMENTATION', {
      x: 0.75,
      y: 1.58,
      w: 8,
      h: 0.28,
      fontFace: FONT_BODY,
      fontSize: 10.5,
      bold: true,
      color: COLOR.coral,
      charSpacing: 1.5,
    });

    s.addText('Launch Your Team on Digitace CRM in 30 Minutes', {
      x: 0.75,
      y: 1.9,
      w: 11.5,
      h: 0.55,
      fontFace: FONT_HEAD,
      fontSize: 28,
      bold: true,
      color: COLOR.white,
    });

    const rollout = [
      {
        day: 'DAY 1 · INSTANT SETUP',
        title: 'Workspace & Billing Configuration',
        desc: 'Launch your 30-day free trial, configure auto-prefix sequences, upload company signature & stamp, and bulk-import existing invoices & leads.',
      },
      {
        day: 'WEEK 1 · CHANNELS & TEAM',
        title: 'Users, Routing & Ad Integrations',
        desc: 'Super Admin provisions employees across 8 roles, connects Meta/Google/IndiaMART/SMTP, and activates Round-Robin or Weighted routing.',
      },
      {
        day: 'WEEK 2+ · SCALE & ANALYTICS',
        title: 'AI Insights & Executive Reviews',
        desc: 'Track target attainment on Employee Leaderboards, review Gemini AI Lost-Deal Insights, and upgrade seamlessly with GST invoicing.',
      },
    ];

    rollout.forEach((r, idx) => {
      const rx = 0.75 + idx * 4.0;
      addCard(s, pptx, { x: rx, y: 2.78, w: 3.76, h: 2.45, fill: COLOR.navyLight, border: '334155', accentTop: COLOR.coral });
      s.addText(r.day, {
        x: rx + 0.22,
        y: 2.98,
        w: 3.3,
        h: 0.24,
        fontFace: FONT_BODY,
        fontSize: 9.5,
        bold: true,
        color: COLOR.coral,
        charSpacing: 1,
      });
      s.addText(r.title, {
        x: rx + 0.22,
        y: 3.26,
        w: 3.3,
        h: 0.38,
        fontFace: FONT_HEAD,
        fontSize: 15,
        bold: true,
        color: COLOR.white,
      });
      s.addText(r.desc, {
        x: rx + 0.22,
        y: 3.72,
        w: 3.3,
        h: 1.25,
        fontFace: FONT_BODY,
        fontSize: 10.8,
        color: 'CBD5E1',
      });
    });

    // Bottom Contact Card
    addCard(s, pptx, { x: 0.75, y: 5.55, w: 11.76, h: 1.25, fill: COLOR.white, border: COLOR.white });
    s.addText('Ready for a Live Demo or Custom Enterprise Deployment?', {
      x: 1.0,
      y: 5.72,
      w: 7.4,
      h: 0.34,
      fontFace: FONT_HEAD,
      fontSize: 16,
      bold: true,
      color: COLOR.slate900,
    });
    s.addText(
      'Digitace Tech Solutions Pvt. Ltd.   ·   Website: www.digitacetechsolutions.com   ·   Sales & Onboarding: +91 92056 00434',
      {
        x: 1.0,
        y: 6.14,
        w: 8.6,
        h: 0.36,
        fontFace: FONT_BODY,
        fontSize: 11.5,
        color: COLOR.slate600,
      },
    );

    s.addShape(pptx.ShapeType.roundRect, {
      x: 9.65,
      y: 5.82,
      w: 2.6,
      h: 0.68,
      rectRadius: 0.08,
      fill: { color: COLOR.coral },
      line: { color: COLOR.coral, width: 0 },
    });
    s.addText('Start 30-Day Free Trial', {
      x: 9.65,
      y: 5.95,
      w: 2.6,
      h: 0.4,
      align: 'center',
      fontFace: FONT_HEAD,
      fontSize: 13,
      bold: true,
      color: COLOR.white,
    });
  }

  const out = await pptx.write({ outputType: 'nodebuffer' });
  if (Buffer.isBuffer(out)) return out;
  if (out instanceof Uint8Array) return Buffer.from(out);
  if (out instanceof ArrayBuffer) return Buffer.from(new Uint8Array(out));
  throw new Error('Unexpected PPTX output type');
}
