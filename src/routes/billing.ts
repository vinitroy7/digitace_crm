import { Router } from 'express';
import { asc, desc, eq, ilike, inArray, or, and } from 'drizzle-orm';
import * as XLSX from 'xlsx';
import { db } from '../db/index.ts';
import {
  billingDocuments,
  billingItems,
  leadActivities,
  leads,
  systemSettings,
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
} from '../middleware/auth.ts';
import { formatDocNumberPreview } from '../lib/billingNumbering.ts';
import { generateBillingDocumentPdf } from '../services/billingPdfService.ts';
import { getTenantSmtpConfig, sendBillingDocumentEmail } from '../services/mailerService.ts';
import {
  getOrCreateInvoicePaymentLink,
  getTenantRazorpayConfig,
  getTenantRazorpaySettings,
} from '../services/razorpayService.ts';

const router = Router();

export type BillingDocType = 'quotation' | 'proforma_invoice' | 'tax_invoice' | 'credit_note';

const VALID_DOC_TYPES: BillingDocType[] = [
  'quotation',
  'proforma_invoice',
  'tax_invoice',
  'credit_note',
];

function isValidDocType(val: string | undefined): val is BillingDocType {
  return Boolean(val && VALID_DOC_TYPES.includes(val as BillingDocType));
}

function docTypeLabel(docType: BillingDocType): string {
  switch (docType) {
    case 'quotation':
      return 'Quotation';
    case 'proforma_invoice':
      return 'Proforma Invoice';
    case 'tax_invoice':
      return 'Tax Invoice';
    case 'credit_note':
      return 'Credit Note';
  }
}

export interface BillingProfile {
  companyLegalName: string;
  addressLine1: string;
  addressLine2: string;
  cityStatePin: string;
  stateCode: string;
  gstin: string;
  pan: string;
  phones: string;
  email: string;
  website: string;
  bankName: string;
  accountHolder: string;
  accountNumber: string;
  ifscCode: string;
  branch: string;
  upiId: string;
  defaultPaymentTerms: string;
  defaultQuoteTerms: string;
  invoicePrefix: string;
  invoiceNextNumber: number;
  invoiceNumberDigits: number;
  quotePrefix: string;
  quoteNextNumber: number;
  quoteNumberDigits: number;
  proformaPrefix: string;
  proformaNextNumber: number;
  proformaNumberDigits: number;
  creditNotePrefix: string;
  creditNoteNextNumber: number;
  creditNoteNumberDigits: number;
  signatureImageUrl: string;
  stampImageUrl: string;
  signatoryName: string;
  signatoryDesignation: string;
}

const DEFAULT_BILLING_PROFILE: BillingProfile = {
  companyLegalName: 'DIGITACE TECH SOLUTIONS PRIVATE LIMITED',
  addressLine1: 'G 802, Amrapali Silicon City,',
  addressLine2: 'Sector 76, Noida',
  cityStatePin: 'Gautambuddha Nagar, UTTAR PRADESH, 201301',
  stateCode: '09-UTTAR PRADESH',
  gstin: '09AAHCD8006H1ZM',
  pan: 'AAHCD8006H',
  phones: '9205600434, 9205600437',
  email: 'vinit@digitacetechsolutions.com',
  website: 'www.digitacetechsolutions.com',
  bankName: 'Axis Bank',
  accountHolder: 'DIGITACE TECH SOLUTIONS PRIVATE LIMITED',
  accountNumber: '925020004318268',
  ifscCode: 'UTIB0003431',
  branch: 'Sector 78, Noida',
  upiId: 'digitacetech@axisbank',
  defaultPaymentTerms: '100% advance payment is required to initiate the project.',
  defaultQuoteTerms: 'Quotation valid for 15 days. 100% advance payment is required to initiate the project.',
  invoicePrefix: 'INV{YYYY}-',
  invoiceNextNumber: 2720,
  invoiceNumberDigits: 4,
  quotePrefix: 'QT{YYYY}-',
  quoteNextNumber: 1001,
  quoteNumberDigits: 4,
  proformaPrefix: 'PI{YYYY}-',
  proformaNextNumber: 1001,
  proformaNumberDigits: 4,
  creditNotePrefix: 'CN{YYYY}-',
  creditNoteNextNumber: 1001,
  creditNoteNumberDigits: 4,
  signatureImageUrl: '',
  stampImageUrl: '',
  signatoryName: '',
  signatoryDesignation: 'Authorized Signatory',
};

function normalizeProfilePatch(base: BillingProfile, patch: Partial<BillingProfile>): BillingProfile {
  const merged = { ...base, ...patch };
  const clampSeq = (v: unknown, fallback: number) => {
    const n = Math.floor(Number(v));
    return Number.isFinite(n) && n >= 1 ? n : fallback;
  };
  const clampDigits = (v: unknown, fallback: number) => {
    const n = Math.floor(Number(v));
    return Number.isFinite(n) ? Math.min(8, Math.max(1, n)) : fallback;
  };
  const sanitizeImage = (v: unknown) => {
    const s = typeof v === 'string' ? v.trim() : '';
    if (!s) return '';
    if (s.startsWith('data:image/') || s.startsWith('https://') || s.startsWith('http://') || s.startsWith('/assets/')) {
      return s;
    }
    return '';
  };

  return {
    ...merged,
    invoicePrefix: String(merged.invoicePrefix ?? 'INV{YYYY}-'),
    invoiceNextNumber: clampSeq(merged.invoiceNextNumber, 1),
    invoiceNumberDigits: clampDigits(merged.invoiceNumberDigits, 4),
    quotePrefix: String(merged.quotePrefix ?? 'QT{YYYY}-'),
    quoteNextNumber: clampSeq(merged.quoteNextNumber, 1),
    quoteNumberDigits: clampDigits(merged.quoteNumberDigits, 4),
    proformaPrefix: String(merged.proformaPrefix ?? 'PI{YYYY}-'),
    proformaNextNumber: clampSeq(merged.proformaNextNumber, 1),
    proformaNumberDigits: clampDigits(merged.proformaNumberDigits, 4),
    creditNotePrefix: String(merged.creditNotePrefix ?? 'CN{YYYY}-'),
    creditNoteNextNumber: clampSeq(merged.creditNoteNextNumber, 1),
    creditNoteNumberDigits: clampDigits(merged.creditNoteNumberDigits, 4),
    signatureImageUrl: sanitizeImage(merged.signatureImageUrl),
    stampImageUrl: sanitizeImage(merged.stampImageUrl),
    signatoryName: String(merged.signatoryName ?? '').trim(),
    signatoryDesignation: String(merged.signatoryDesignation ?? 'Authorized Signatory').trim() || 'Authorized Signatory',
  };
}

async function getBillingProfile(tenantId: number): Promise<BillingProfile> {
  const [row] = await db
    .select()
    .from(systemSettings)
    .where(and(eq(systemSettings.tenantId, tenantId), eq(systemSettings.key, 'billing_profile')))
    .limit(1);
  if (!row || !row.valueJson || typeof row.valueJson !== 'object') {
    return DEFAULT_BILLING_PROFILE;
  }
  return normalizeProfilePatch(DEFAULT_BILLING_PROFILE, row.valueJson as Partial<BillingProfile>);
}

interface RawLineItemInput {
  itemName: string;
  description?: string | null;
  hsnSac?: string | null;
  quantity?: number | string;
  rate?: number | string;
  taxPercent?: number | string;
}

function computeLineItemsAndTotals(items: RawLineItemInput[], placeOfSupply: string, sellerStateCode: string) {
  const normalizedSupply = (placeOfSupply || '').trim().toUpperCase();
  const sellerPrefix = (sellerStateCode || '09-UTTAR PRADESH').split('-')[0].trim().toUpperCase();
  const isIntraState =
    normalizedSupply.startsWith(`${sellerPrefix}-`) ||
    normalizedSupply.includes('UTTAR PRADESH') ||
    normalizedSupply === sellerPrefix;

  const taxMode: 'intra_state' | 'inter_state' = isIntraState ? 'intra_state' : 'inter_state';

  let taxableAmount = 0;
  let totalTax = 0;

  const computedItems = items
    .filter((item) => item.itemName && item.itemName.trim().length > 0)
    .map((item, idx) => {
      const qty = Math.max(0.01, Number(item.quantity ?? 1) || 1);
      const rate = Math.max(0, Number(item.rate ?? 0) || 0);
      const taxPercent = Math.max(0, Number(item.taxPercent ?? 18) || 0);
      const base = Math.round(qty * rate * 100) / 100;
      const taxAmount = Math.round(((base * taxPercent) / 100) * 100) / 100;
      const lineTotal = Math.round((base + taxAmount) * 100) / 100;

      taxableAmount += base;
      totalTax += taxAmount;

      return {
        sortOrder: idx + 1,
        itemName: item.itemName.trim(),
        description: item.description ? item.description.trim() : null,
        hsnSac: item.hsnSac ? item.hsnSac.trim() : null,
        quantity: qty.toFixed(2),
        rate: rate.toFixed(2),
        taxPercent: taxPercent.toFixed(2),
        taxAmount: taxAmount.toFixed(2),
        lineTotal: lineTotal.toFixed(2),
      };
    });

  taxableAmount = Math.round(taxableAmount * 100) / 100;
  totalTax = Math.round(totalTax * 100) / 100;
  const cgstAmount = taxMode === 'intra_state' ? Math.round((totalTax / 2) * 100) / 100 : 0;
  const sgstAmount = taxMode === 'intra_state' ? Math.round((totalTax - cgstAmount) * 100) / 100 : 0;
  const igstAmount = taxMode === 'inter_state' ? totalTax : 0;
  const totalAmount = Math.round((taxableAmount + totalTax) * 100) / 100;

  return {
    taxMode,
    taxableAmount: taxableAmount.toFixed(2),
    cgstAmount: cgstAmount.toFixed(2),
    sgstAmount: sgstAmount.toFixed(2),
    igstAmount: igstAmount.toFixed(2),
    totalAmount: totalAmount.toFixed(2),
    computedItems,
  };
}

function getNumberingKeys(docType: BillingDocType): {
  prefixKey: 'invoicePrefix' | 'quotePrefix' | 'proformaPrefix' | 'creditNotePrefix';
  nextKey: 'invoiceNextNumber' | 'quoteNextNumber' | 'proformaNextNumber' | 'creditNoteNextNumber';
  digitsKey: 'invoiceNumberDigits' | 'quoteNumberDigits' | 'proformaNumberDigits' | 'creditNoteNumberDigits';
} {
  switch (docType) {
    case 'tax_invoice':
      return { prefixKey: 'invoicePrefix', nextKey: 'invoiceNextNumber', digitsKey: 'invoiceNumberDigits' };
    case 'proforma_invoice':
      return { prefixKey: 'proformaPrefix', nextKey: 'proformaNextNumber', digitsKey: 'proformaNumberDigits' };
    case 'credit_note':
      return { prefixKey: 'creditNotePrefix', nextKey: 'creditNoteNextNumber', digitsKey: 'creditNoteNumberDigits' };
    default:
      return { prefixKey: 'quotePrefix', nextKey: 'quoteNextNumber', digitsKey: 'quoteNumberDigits' };
  }
}

async function generateDocCode(docType: BillingDocType, tenantId: number, userId?: number): Promise<string> {
  await db
    .insert(systemSettings)
    .values({
      tenantId,
      key: 'billing_profile',
      category: 'billing',
      valueJson: DEFAULT_BILLING_PROFILE,
      description: 'Seller tax, GSTIN, bank, numbering & signatory configuration',
    })
    .onConflictDoNothing();

  return db.transaction(async (tx) => {
    const [settingRow] = await tx
      .select()
      .from(systemSettings)
      .where(and(eq(systemSettings.tenantId, tenantId), eq(systemSettings.key, 'billing_profile')))
      .for('update')
      .limit(1);

    const profile = normalizeProfilePatch(
      DEFAULT_BILLING_PROFILE,
      (settingRow?.valueJson as Partial<BillingProfile>) || {}
    );
    const { prefixKey, nextKey, digitsKey } = getNumberingKeys(docType);
    const prefix = profile[prefixKey];
    const startSeq = Math.max(1, Number(profile[nextKey]) || 1);
    const digits = Number(profile[digitsKey]) || 4;

    let chosenCode = '';
    let usedSeq = startSeq;
    for (let i = 0; i < 100; i++) {
      const candidateSeq = startSeq + i;
      const candidate = formatDocNumberPreview(prefix, candidateSeq, digits);
      const [exists] = await tx
        .select({ id: billingDocuments.id })
        .from(billingDocuments)
        .where(and(eq(billingDocuments.tenantId, tenantId), eq(billingDocuments.docCode, candidate)))
        .limit(1);
      if (!exists) {
        chosenCode = candidate;
        usedSeq = candidateSeq;
        break;
      }
    }

    if (!chosenCode) {
      chosenCode = `${formatDocNumberPreview(prefix, startSeq, digits)}-${Date.now().toString().slice(-3)}`;
      usedSeq = startSeq;
    }

    const updatedProfile: BillingProfile = {
      ...profile,
      [nextKey]: usedSeq + 1,
    };

    await tx
      .update(systemSettings)
      .set({
        valueJson: updatedProfile,
        updatedById: userId ?? settingRow?.updatedById ?? null,
        updatedAt: new Date(),
      })
      .where(and(eq(systemSettings.tenantId, tenantId), eq(systemSettings.key, 'billing_profile')));

    return chosenCode;
  });
}

async function enrichDocument(doc: typeof billingDocuments.$inferSelect) {
  const [items, creatorRows, leadRows] = await Promise.all([
    db
      .select()
      .from(billingItems)
      .where(eq(billingItems.documentId, doc.id))
      .orderBy(asc(billingItems.sortOrder)),
    doc.createdById
      ? db.select({ id: users.id, fullName: users.fullName }).from(users).where(eq(users.id, doc.createdById)).limit(1)
      : Promise.resolve([]),
    doc.leadId
      ? db
          .select({ id: leads.id, leadCode: leads.leadCode, customerName: leads.customerName })
          .from(leads)
          .where(eq(leads.id, doc.leadId))
          .limit(1)
      : Promise.resolve([]),
  ]);

  return {
    ...doc,
    taxableAmount: Number(doc.taxableAmount || 0),
    cgstAmount: Number(doc.cgstAmount || 0),
    sgstAmount: Number(doc.sgstAmount || 0),
    igstAmount: Number(doc.igstAmount || 0),
    totalAmount: Number(doc.totalAmount || 0),
    amountPaid: Number(doc.amountPaid || 0),
    createdByName: creatorRows[0]?.fullName || null,
    leadCode: leadRows[0]?.leadCode || null,
    items: items.map((it) => ({
      ...it,
      quantity: Number(it.quantity),
      rate: Number(it.rate),
      taxPercent: Number(it.taxPercent),
      taxAmount: Number(it.taxAmount),
      lineTotal: Number(it.lineTotal),
    })),
  };
}

// GET /api/billing/profile — Seller GSTIN, PAN, Bank & UPI configuration
router.get('/profile', requireAuth, requirePermission('billing:view'), async (req: AuthRequest, res) => {
  try {
    const profile = await getBillingProfile(req.currentUser!.tenantId);
    return res.json({ profile });
  } catch (err) {
    console.error('Billing profile fetch error:', err);
    return res.status(500).json({ error: 'Failed to load billing profile.' });
  }
});

// PUT /api/billing/profile — Update Seller / Bank / UPI / Numbering / Signature & Stamp (Admin / Super Admin)
router.put('/profile', requireAuth, requireActiveSubscription, requirePermission('settings:manage'), async (req: AuthRequest, res) => {
  try {
    const tenantId = req.currentUser!.tenantId;
    const current = await getBillingProfile(tenantId);
    const updated = normalizeProfilePatch(current, req.body as Partial<BillingProfile>);

    if (updated.signatureImageUrl.length > 1_500_000 || updated.stampImageUrl.length > 1_500_000) {
      return res.status(400).json({ error: 'Signature or stamp image exceeds 1MB limit. Please upload a smaller image.' });
    }

    await db
      .insert(systemSettings)
      .values({
        tenantId,
        key: 'billing_profile',
        category: 'billing',
        valueJson: updated,
        description: 'Seller tax, GSTIN, bank, UPI, numbering & signatory details printed on Billing documents',
        updatedById: req.currentUser!.id,
      })
      .onConflictDoUpdate({
        target: [systemSettings.tenantId, systemSettings.key],
        set: {
          valueJson: updated,
          updatedById: req.currentUser!.id,
          updatedAt: new Date(),
        },
      });
    await logAudit({
      tenantId,
      userId: req.currentUser!.id,
      action: 'billing_profile_updated',
      module: 'billing',
      entityType: 'system_setting',
      entityId: 'billing_profile',
      req,
    });
    return res.json({ profile: updated });
  } catch (err) {
    console.error('Billing profile update error:', err);
    return res.status(500).json({ error: 'Failed to update billing profile.' });
  }
});

// GET /api/billing/import-template — Download sample .xlsx template for bulk importing old invoices / quotes / CN / PI
router.get('/import-template', requireAuth, requirePermission('settings:manage'), (_req: AuthRequest, res) => {
  const sampleRows = [
    {
      DocType: 'tax_invoice',
      DocumentNumber: 'INV2025-1840',
      IssueDate: '2025-11-18',
      DueDate: '2025-12-03',
      CustomerName: 'Rajesh Sharma',
      CompanyName: 'Technocraft Electro System',
      CustomerGSTIN: '09AUVPG7406M3ZU',
      PlaceOfSupply: '09-UTTAR PRADESH',
      Address: '271/2, Sector 2, Madhavpuram, Delhi Road',
      City: 'Meerut',
      State: 'UTTAR PRADESH',
      Pincode: '250002',
      Phone: '9837011223',
      Email: 'accounts@technocraft.example',
      Status: 'Paid',
      AmountPaid: 42480,
      ItemName: 'Enterprise CRM Annual License',
      ItemDescription: '12-month cloud subscription and onboarding',
      HSN_SAC: '998314',
      Quantity: 1,
      Rate: 36000,
      GSTPercent: 18,
      ReferenceDocNumber: '',
      Reason: '',
      Notes: 'Migrated historical FY2025-26 invoice',
    },
    {
      DocType: 'tax_invoice',
      DocumentNumber: 'INV2025-1840',
      IssueDate: '2025-11-18',
      DueDate: '2025-12-03',
      CustomerName: 'Rajesh Sharma',
      CompanyName: 'Technocraft Electro System',
      CustomerGSTIN: '09AUVPG7406M3ZU',
      PlaceOfSupply: '09-UTTAR PRADESH',
      Address: '271/2, Sector 2, Madhavpuram, Delhi Road',
      City: 'Meerut',
      State: 'UTTAR PRADESH',
      Pincode: '250002',
      Phone: '9837011223',
      Email: 'accounts@technocraft.example',
      Status: 'Paid',
      AmountPaid: 42480,
      ItemName: 'Dedicated Server Setup',
      ItemDescription: 'One-time deployment',
      HSN_SAC: '998315',
      Quantity: 1,
      Rate: 5000,
      GSTPercent: 18,
      ReferenceDocNumber: '',
      Reason: '',
      Notes: '',
    },
    {
      DocType: 'proforma_invoice',
      DocumentNumber: 'PI2025-0412',
      IssueDate: '2025-12-10',
      DueDate: '2025-12-25',
      CustomerName: 'Ananya Verma',
      CompanyName: 'Apex Industrial Pvt Ltd',
      CustomerGSTIN: '27AABCA9876K1Z5',
      PlaceOfSupply: '27-MAHARASHTRA',
      Address: 'Plot 44, MIDC Chakan',
      City: 'Pune',
      State: 'MAHARASHTRA',
      Pincode: '410501',
      Phone: '9820445566',
      Email: 'finance@apexindustrial.example',
      Status: 'Issued',
      AmountPaid: 0,
      ItemName: 'Custom Portal Development',
      ItemDescription: 'Milestone 1 advance',
      HSN_SAC: '998314',
      Quantity: 1,
      Rate: 50000,
      GSTPercent: 18,
      ReferenceDocNumber: '',
      Reason: '',
      Notes: 'Inter-state IGST 18% applied',
    },
  ];

  const wb = XLSX.utils.book_new();
  const ws = XLSX.utils.json_to_sheet(sampleRows);
  XLSX.utils.book_append_sheet(wb, ws, 'Old_Invoices_Template');
  const buf = XLSX.write(wb, { type: 'buffer', bookType: 'xlsx' });
  res.setHeader('Content-Disposition', 'attachment; filename="digitace_bulk_old_invoices_template.xlsx"');
  res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
  return res.send(buf);
});

function normalizeHeaderKey(key: string): string {
  return String(key || '')
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]/g, '');
}

function getRowField(normRow: Record<string, unknown>, aliases: string[]): string {
  for (const a of aliases) {
    const val = normRow[a];
    if (val !== undefined && val !== null && String(val).trim() !== '') {
      return String(val).trim();
    }
  }
  return '';
}

function parseFlexibleDate(val: unknown, fallback = new Date()): Date {
  if (val instanceof Date && !Number.isNaN(val.getTime())) return val;
  if (typeof val === 'number' && Number.isFinite(val) && val > 20000 && val < 80000) {
    // Excel serial date
    const utcDays = Math.floor(val - 25569);
    const d = new Date(utcDays * 86400 * 1000);
    if (!Number.isNaN(d.getTime())) return d;
  }
  const s = String(val ?? '').trim();
  if (!s) return fallback;
  const ddmmyyyy = s.match(/^(\d{1,2})[\/\-](\d{1,2})[\/\-](\d{4})$/);
  if (ddmmyyyy) {
    const day = Number(ddmmyyyy[1]);
    const month = Number(ddmmyyyy[2]);
    const year = Number(ddmmyyyy[3]);
    if (month >= 1 && month <= 12 && day >= 1 && day <= 31) {
      const parsed = new Date(Date.UTC(year, month - 1, day));
      if (!Number.isNaN(parsed.getTime())) return parsed;
    }
  }
  const d = new Date(s);
  return Number.isNaN(d.getTime()) ? fallback : d;
}

function normalizeImportedDocType(raw: string, fallback: BillingDocType): BillingDocType {
  const s = String(raw || '')
    .trim()
    .toLowerCase()
    .replace(/[\s-]+/g, '_');
  if (s === 'quotation' || s === 'quote' || s === 'qt') return 'quotation';
  if (s === 'proforma_invoice' || s === 'proforma' || s === 'pi' || s === 'performa' || s === 'performa_invoice') {
    return 'proforma_invoice';
  }
  if (s === 'credit_note' || s === 'creditnote' || s === 'cn') return 'credit_note';
  if (s === 'tax_invoice' || s === 'invoice' || s === 'inv') return 'tax_invoice';
  return fallback;
}

// POST /api/billing/import-old — Bulk import historical invoices, quotations, proforma invoices & credit notes (.xlsx / .csv)
router.post('/import-old', requireAuth, requireActiveSubscription, requirePermission('settings:manage'), async (req: AuthRequest, res) => {
  try {
    const user = req.currentUser!;
    const tenantId = user.tenantId;
    const {
      fileName,
      fileBase64,
      defaultDocType = 'tax_invoice',
      duplicatePolicy = 'skip',
    } = req.body as {
      fileName?: string;
      fileBase64?: string;
      defaultDocType?: BillingDocType;
      duplicatePolicy?: 'skip' | 'error';
    };

    if (!fileBase64) {
      return res.status(400).json({ error: 'Please select an Excel (.xlsx/.xls) or CSV file to upload.' });
    }

    const fallbackDocType: BillingDocType = isValidDocType(defaultDocType) ? defaultDocType : 'tax_invoice';
    const base64Clean = fileBase64.includes(',') ? fileBase64.split(',')[1] : fileBase64;
    const buffer = Buffer.from(base64Clean, 'base64');
    const wb = XLSX.read(buffer, { type: 'buffer', cellDates: true });
    const firstSheet = wb.SheetNames[0];
    if (!firstSheet) {
      return res.status(400).json({ error: 'Uploaded spreadsheet contains no sheets.' });
    }

    const rawRows = XLSX.utils.sheet_to_json<Record<string, unknown>>(wb.Sheets[firstSheet], { defval: '' });
    if (rawRows.length === 0) {
      return res.status(400).json({ error: 'Uploaded file has no data rows.' });
    }
    if (rawRows.length > 2000) {
      return res.status(400).json({ error: 'Maximum 2,000 rows per bulk upload. Please split into smaller batches.' });
    }

    const profile = await getBillingProfile(tenantId);

    interface GroupedDocInput {
      rowNumbers: number[];
      docType: BillingDocType;
      docCode: string;
      issueDate: Date;
      dueDate: Date | null;
      customerName: string;
      companyName: string | null;
      billToGstin: string | null;
      placeOfSupply: string;
      billToAddress: string | null;
      billToCity: string | null;
      billToState: string | null;
      billToPincode: string | null;
      billToPhone: string | null;
      billToEmail: string | null;
      status: string;
      amountPaid: number | null;
      referenceDocCode: string | null;
      reason: string | null;
      notes: string | null;
      items: RawLineItemInput[];
    }

    const groupedDocs: GroupedDocInput[] = [];
    const docByCodeMap = new Map<string, GroupedDocInput>();
    const rowErrors: Array<{ row: number; docCode?: string; error: string }> = [];
    let lastDoc: GroupedDocInput | null = null;

    rawRows.forEach((raw, idx) => {
      const rowNum = idx + 2;
      const norm: Record<string, unknown> = {};
      for (const [k, v] of Object.entries(raw)) {
        norm[normalizeHeaderKey(k)] = v;
      }

      const rawDocCode = getRowField(norm, ['documentnumber', 'doccode', 'invoicenumber', 'invoiceno', 'invno', 'docno', 'number', 'quotationno', 'cnno', 'pino']);
      const rawCustomer = getRowField(norm, ['customername', 'customer', 'clientname', 'partyname', 'buyername', 'contactname']);
      const rawCompany = getRowField(norm, ['companyname', 'company', 'entityname', 'businessname']);
      const itemName = getRowField(norm, ['itemname', 'item', 'servicename', 'productname', 'description', 'particulars']);

      // Support multi-line continuation rows where DocumentNumber & CustomerName are left blank after the parent row
      if (!rawDocCode && !rawCustomer && itemName && lastDoc) {
        lastDoc.rowNumbers.push(rowNum);
        lastDoc.items.push({
          itemName,
          description: getRowField(norm, ['itemdescription', 'desc', 'details']) || null,
          hsnSac: getRowField(norm, ['hsnsac', 'hsn', 'sac']) || null,
          quantity: getRowField(norm, ['quantity', 'qty']) || 1,
          rate: getRowField(norm, ['rate', 'unitprice', 'price', 'amount', 'taxableamount']) || 0,
          taxPercent: getRowField(norm, ['gstpercent', 'gst', 'taxpercent', 'taxrate', 'tax']) || 18,
        });
        return;
      }

      const customerName = rawCustomer || rawCompany;
      if (!customerName) {
        rowErrors.push({ row: rowNum, docCode: rawDocCode || undefined, error: 'Missing CustomerName or CompanyName.' });
        return;
      }

      const lineItem: RawLineItemInput = {
        itemName: itemName || 'Historical Service / Supply',
        description: getRowField(norm, ['itemdescription', 'desc', 'details']) || null,
        hsnSac: getRowField(norm, ['hsnsac', 'hsn', 'sac']) || null,
        quantity: getRowField(norm, ['quantity', 'qty']) || 1,
        rate: getRowField(norm, ['rate', 'unitprice', 'price', 'amount', 'taxableamount']) || 0,
        taxPercent: getRowField(norm, ['gstpercent', 'gst', 'taxpercent', 'taxrate', 'tax']) || 18,
      };

      if (rawDocCode && docByCodeMap.has(rawDocCode)) {
        const existingGroup = docByCodeMap.get(rawDocCode)!;
        existingGroup.rowNumbers.push(rowNum);
        existingGroup.items.push(lineItem);
        lastDoc = existingGroup;
        return;
      }

      const docType = normalizeImportedDocType(
        getRowField(norm, ['doctype', 'type', 'documenttype']),
        fallbackDocType
      );
      const rawIssueDate = norm['issuedate'] ?? norm['invoicedate'] ?? norm['date'] ?? '';
      const rawDueDate = norm['duedate'] ?? norm['validuntil'] ?? '';
      const issueDate = parseFlexibleDate(rawIssueDate, new Date());
      const dueDate = rawDueDate ? parseFlexibleDate(rawDueDate, issueDate) : docType === 'credit_note' ? null : issueDate;
      const defaultStatus = docType === 'quotation' ? 'Sent' : docType === 'tax_invoice' ? 'Paid' : 'Issued';
      const status = getRowField(norm, ['status']) || defaultStatus;
      const rawPaid = getRowField(norm, ['amountpaid', 'paidamount', 'paid']);
      const amountPaid = rawPaid !== '' ? Math.max(0, Number(rawPaid) || 0) : null;

      const group: GroupedDocInput = {
        rowNumbers: [rowNum],
        docType,
        docCode: rawDocCode,
        issueDate,
        dueDate,
        customerName,
        companyName: rawCompany || null,
        billToGstin: getRowField(norm, ['customergstin', 'gstin', 'partygstin']).toUpperCase() || null,
        placeOfSupply: getRowField(norm, ['placeofsupply', 'pos', 'supplystate']) || profile.stateCode,
        billToAddress: getRowField(norm, ['address', 'billingaddress', 'street']) || null,
        billToCity: getRowField(norm, ['city']) || null,
        billToState: getRowField(norm, ['state']) || null,
        billToPincode: getRowField(norm, ['pincode', 'pin', 'zip']) || null,
        billToPhone: getRowField(norm, ['phone', 'mobile', 'contactno']) || null,
        billToEmail: getRowField(norm, ['email']) || null,
        status,
        amountPaid,
        referenceDocCode: getRowField(norm, ['referencedocnumber', 'refinvoiceno', 'referenceinvoice', 'refdoc']) || null,
        reason: getRowField(norm, ['reason', 'creditreason']) || null,
        notes: getRowField(norm, ['notes', 'remarks']) || null,
        items: [lineItem],
      };

      groupedDocs.push(group);
      if (rawDocCode) {
        docByCodeMap.set(rawDocCode, group);
      }
      lastDoc = group;
    });

    const existingDocs = await db
      .select({ docCode: billingDocuments.docCode })
      .from(billingDocuments)
      .where(eq(billingDocuments.tenantId, tenantId));
    const existingCodeSet = new Set(existingDocs.map((d) => d.docCode.trim().toLowerCase()));

    const skippedDuplicates: string[] = [];
    const importedDocs: Array<{ id: number; docCode: string; docType: string; totalAmount: number }> = [];

    for (const g of groupedDocs) {
      if (g.docCode && existingCodeSet.has(g.docCode.toLowerCase())) {
        if (duplicatePolicy === 'error') {
          rowErrors.push({
            row: g.rowNumbers[0],
            docCode: g.docCode,
            error: `Duplicate document number "${g.docCode}" already exists.`,
          });
          continue;
        }
        skippedDuplicates.push(g.docCode);
        continue;
      }

      const finalCode = g.docCode || (await generateDocCode(g.docType, tenantId, user.id));
      const totals = computeLineItemsAndTotals(g.items, g.placeOfSupply, profile.stateCode);
      if (totals.computedItems.length === 0) {
        rowErrors.push({ row: g.rowNumbers[0], docCode: finalCode, error: 'No valid line items found.' });
        continue;
      }

      const totalNum = Number(totals.totalAmount);
      const paidValue =
        g.amountPaid !== null
          ? Math.min(totalNum, g.amountPaid)
          : g.status.toLowerCase() === 'paid'
            ? totalNum
            : 0;

      const defaultTerms =
        g.docType === 'quotation'
          ? profile.defaultQuoteTerms
          : g.docType === 'credit_note'
            ? 'Credit note issued against referenced invoice.'
            : profile.defaultPaymentTerms;

      try {
        const [created] = await db
          .insert(billingDocuments)
          .values({
            tenantId,
            docCode: finalCode,
            docType: g.docType,
            referenceDocCode: g.referenceDocCode,
            reason: g.reason,
            createdById: user.id,
            customerName: g.customerName,
            companyName: g.companyName,
            billToAddress: g.billToAddress,
            billToCity: g.billToCity,
            billToState: g.billToState,
            billToPincode: g.billToPincode,
            billToGstin: g.billToGstin,
            billToEmail: g.billToEmail,
            billToPhone: g.billToPhone,
            placeOfSupply: g.placeOfSupply,
            issueDate: g.issueDate,
            dueDate: g.dueDate,
            status: g.status,
            taxMode: totals.taxMode,
            taxableAmount: totals.taxableAmount,
            cgstAmount: totals.cgstAmount,
            sgstAmount: totals.sgstAmount,
            igstAmount: totals.igstAmount,
            totalAmount: totals.totalAmount,
            amountPaid: paidValue.toFixed(2),
            notes: g.notes,
            terms: defaultTerms,
            createdAt: g.issueDate,
          })
          .returning();

        await db.insert(billingItems).values(
          totals.computedItems.map((it) => ({
            documentId: created.id,
            ...it,
          }))
        );

        existingCodeSet.add(finalCode.toLowerCase());
        importedDocs.push({
          id: created.id,
          docCode: created.docCode,
          docType: created.docType,
          totalAmount: Number(created.totalAmount),
        });
      } catch (insertErr: any) {
        rowErrors.push({
          row: g.rowNumbers[0],
          docCode: finalCode,
          error: insertErr?.code === '23505' ? `Document number "${finalCode}" already exists.` : 'Failed to save document.',
        });
      }
    }

    await logAudit({
      tenantId,
      userId: user.id,
      action: 'billing_bulk_old_imported',
      module: 'billing',
      entityType: 'billing_import',
      newValues: {
        fileName: fileName || 'bulk_import.xlsx',
        importedCount: importedDocs.length,
        skippedDuplicates: skippedDuplicates.length,
        errorCount: rowErrors.length,
      },
      req,
    });

    return res.json({
      fileName: fileName || 'bulk_import.xlsx',
      importedCount: importedDocs.length,
      skippedDuplicates,
      errorCount: rowErrors.length,
      errors: rowErrors,
      importedDocs: importedDocs.slice(0, 50),
    });
  } catch (err) {
    console.error('Bulk old invoice import error:', err);
    return res.status(500).json({ error: 'Failed to process bulk invoice import file.' });
  }
});

// GET /api/billing — List quotations, proforma invoices, tax invoices & credit notes (RBAC & tenant scoped)
router.get('/', requireAuth, requirePermission('billing:view'), async (req: AuthRequest, res) => {
  try {
    const user = req.currentUser!;
    const tenantId = user.tenantId;
    const { docType, status, leadId, search } = req.query as Record<string, string | undefined>;
    const allowedIds = await getAccessibleSubordinateIds(user);

    const conditions = [eq(billingDocuments.tenantId, tenantId)];
    if (isValidDocType(docType)) {
      conditions.push(eq(billingDocuments.docType, docType));
    }
    if (status && status !== 'all') {
      conditions.push(eq(billingDocuments.status, status));
    }
    if (leadId) {
      conditions.push(eq(billingDocuments.leadId, Number(leadId)));
    }
    if (search && search.trim()) {
      const q = `%${search.trim()}%`;
      conditions.push(
        or(
          ilike(billingDocuments.docCode, q),
          ilike(billingDocuments.customerName, q),
          ilike(billingDocuments.companyName, q),
          ilike(billingDocuments.billToGstin, q),
          ilike(billingDocuments.referenceDocCode, q)
        )!
      );
    }

    if (allowedIds.length > 0) {
      const accessibleLeadRows = await db
        .select({ id: leads.id })
        .from(leads)
        .where(and(eq(leads.tenantId, tenantId), inArray(leads.assignedToId, allowedIds)));
      const accessibleLeadIds = accessibleLeadRows.map((l) => l.id);
      if (accessibleLeadIds.length > 0) {
        conditions.push(
          or(
            inArray(billingDocuments.createdById, allowedIds),
            inArray(billingDocuments.leadId, accessibleLeadIds)
          )!
        );
      } else {
        conditions.push(inArray(billingDocuments.createdById, allowedIds));
      }
    }

    const docs = await db
      .select()
      .from(billingDocuments)
      .where(and(...conditions))
      .orderBy(desc(billingDocuments.createdAt));

    const docIds = docs.map((d) => d.id);
    const allItems =
      docIds.length > 0
        ? await db
            .select()
            .from(billingItems)
            .where(inArray(billingItems.documentId, docIds))
            .orderBy(asc(billingItems.sortOrder))
        : [];

    const allCreators = await db
      .select({ id: users.id, fullName: users.fullName })
      .from(users)
      .where(eq(users.tenantId, tenantId));
    const userMap = new Map(allCreators.map((u) => [u.id, u.fullName]));

    const itemsByDoc = new Map<number, typeof allItems>();
    for (const item of allItems) {
      const list = itemsByDoc.get(item.documentId) || [];
      list.push(item);
      itemsByDoc.set(item.documentId, list);
    }

    const enriched = docs.map((d) => ({
      ...d,
      taxableAmount: Number(d.taxableAmount || 0),
      cgstAmount: Number(d.cgstAmount || 0),
      sgstAmount: Number(d.sgstAmount || 0),
      igstAmount: Number(d.igstAmount || 0),
      totalAmount: Number(d.totalAmount || 0),
      amountPaid: Number(d.amountPaid || 0),
      createdByName: d.createdById ? userMap.get(d.createdById) || null : null,
      items: (itemsByDoc.get(d.id) || []).map((it) => ({
        ...it,
        quantity: Number(it.quantity),
        rate: Number(it.rate),
        taxPercent: Number(it.taxPercent),
        taxAmount: Number(it.taxAmount),
        lineTotal: Number(it.lineTotal),
      })),
    }));

    const profile = await getBillingProfile(tenantId);
    return res.json({ documents: enriched, profile });
  } catch (err) {
    console.error('List billing documents error:', err);
    return res.status(500).json({ error: 'Failed to load billing documents.' });
  }
});

// GET /api/billing/smtp-status — Check whether organization outbound SMTP email is configured
router.get('/smtp-status', requireAuth, requirePermission('billing:view'), async (req: AuthRequest, res) => {
  try {
    const smtp = await getTenantSmtpConfig(req.currentUser!.tenantId);
    return res.json({
      configured: smtp.configured,
      source: smtp.source,
      fromEmail: smtp.from,
      host: smtp.host,
    });
  } catch (err) {
    console.error('SMTP status check error:', err);
    return res.status(500).json({ error: 'Failed to check SMTP configuration.' });
  }
});

// GET /api/billing/:id/pdf — Download watermark-free PDF for Tax Invoice, Quotation, Proforma Invoice, or Credit Note
router.get('/:id/pdf', requireAuth, requirePermission('billing:view'), async (req: AuthRequest, res) => {
  try {
    const id = Number(req.params.id);
    if (!Number.isFinite(id)) return res.status(400).json({ error: 'Invalid document ID.' });

    const tenantId = req.currentUser!.tenantId;
    const [doc] = await db
      .select()
      .from(billingDocuments)
      .where(and(eq(billingDocuments.id, id), eq(billingDocuments.tenantId, tenantId)))
      .limit(1);
    if (!doc) return res.status(404).json({ error: 'Document not found.' });

    const allowedIds = await getAccessibleSubordinateIds(req.currentUser!);
    if (allowedIds.length > 0 && doc.createdById && !allowedIds.includes(doc.createdById)) {
      if (doc.leadId) {
        const [lead] = await db.select().from(leads).where(eq(leads.id, doc.leadId)).limit(1);
        if (!lead || !(await canAccessLead(req.currentUser!, lead))) {
          return res.status(403).json({ error: 'Forbidden' });
        }
      } else {
        return res.status(403).json({ error: 'Forbidden' });
      }
    }

    const [enriched, profile] = await Promise.all([enrichDocument(doc), getBillingProfile(tenantId)]);
    const pdfBuffer = await generateBillingDocumentPdf(
      { ...enriched, docType: enriched.docType as BillingDocType },
      profile
    );
    const safeFilename = `${enriched.docCode.replace(/[^a-zA-Z0-9_-]/g, '_')}.pdf`;

    res.setHeader('Content-Type', 'application/pdf');
    res.setHeader('Content-Disposition', `attachment; filename="${safeFilename}"`);
    return res.send(pdfBuffer);
  } catch (err) {
    console.error('Billing PDF generation error:', err);
    return res.status(500).json({ error: 'Failed to generate PDF document.' });
  }
});

// POST /api/billing/:id/email — Mail Tax Invoice / Quotation / Proforma / Credit Note PDF to client
router.post('/:id/email', requireAuth, requireActiveSubscription, requirePermission('billing:manage'), async (req: AuthRequest, res) => {
  try {
    const id = Number(req.params.id);
    if (!Number.isFinite(id)) return res.status(400).json({ error: 'Invalid document ID.' });

    const user = req.currentUser!;
    const tenantId = user.tenantId;
    const { to, cc, subject, message, attachPdf = true } = req.body as {
      to?: string;
      cc?: string;
      subject?: string;
      message?: string;
      attachPdf?: boolean;
    };

    const recipientEmail = String(to || '').trim();
    if (!recipientEmail || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(recipientEmail.split(',')[0].trim())) {
      return res.status(400).json({ error: 'A valid recipient client email address is required.' });
    }

    const [doc] = await db
      .select()
      .from(billingDocuments)
      .where(and(eq(billingDocuments.id, id), eq(billingDocuments.tenantId, tenantId)))
      .limit(1);
    if (!doc) return res.status(404).json({ error: 'Document not found.' });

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

    const [enriched, profile] = await Promise.all([enrichDocument(doc), getBillingProfile(tenantId)]);
    const typedDoc = { ...enriched, docType: enriched.docType as BillingDocType };
    const pdfBuffer = attachPdf ? await generateBillingDocumentPdf(typedDoc, profile) : null;

    const label = docTypeLabel(typedDoc.docType);
    const finalSubject =
      String(subject || '').trim() || `${label} ${typedDoc.docCode} from ${profile.companyLegalName}`;
    const finalMessage =
      String(message || '').trim() ||
      `Dear ${typedDoc.customerName},\n\nPlease find attached ${label} ${typedDoc.docCode} for ₹${Number(
        typedDoc.totalAmount || 0
      ).toLocaleString('en-IN', { minimumFractionDigits: 2 })}.\n\nRegards,\n${profile.companyLegalName}`;

    let paymentUrl: string | null = null;
    try {
      const remaining = Number(typedDoc.totalAmount || 0) - Number(typedDoc.amountPaid || 0);
      if (typedDoc.docType !== 'credit_note' && remaining >= 1) {
        const [rzpCfg, rzpSettings] = await Promise.all([
          getTenantRazorpayConfig(tenantId),
          getTenantRazorpaySettings(tenantId),
        ]);
        if (rzpCfg.configured && rzpSettings.autoAttachPayLinkOnInvoiceEmail) {
          const link = await getOrCreateInvoicePaymentLink({
            tenantId,
            billingDocumentId: id,
            createdById: user.id,
          });
          const origin =
            process.env.APP_URL?.replace(/\/+$/, '') ||
            `${req.headers['x-forwarded-proto']?.toString().split(',')[0] || req.protocol || 'https'}://${
              req.headers['x-forwarded-host']?.toString().split(',')[0] || req.headers.host || 'localhost:3000'
            }`;
          paymentUrl = `${origin}/?pay=${link.token}`;
        }
      }
    } catch (linkErr) {
      console.warn('Optional payment link attach skipped:', linkErr);
    }

    const sendInfo = await sendBillingDocumentEmail({
      tenantId,
      to: recipientEmail,
      cc: cc ? String(cc).trim() : undefined,
      subject: finalSubject,
      message: finalMessage,
      doc: typedDoc,
      profile,
      pdfBuffer,
      paymentUrl,
    });

    const docUpdates: Record<string, unknown> = { updatedAt: new Date() };
    if (!doc.billToEmail) {
      docUpdates.billToEmail = recipientEmail.split(',')[0].trim();
    }
    if (doc.docType === 'quotation' && doc.status === 'Draft') {
      docUpdates.status = 'Sent';
    }
    if (Object.keys(docUpdates).length > 1) {
      await db
        .update(billingDocuments)
        .set(docUpdates)
        .where(and(eq(billingDocuments.id, id), eq(billingDocuments.tenantId, tenantId)));
    }

    if (doc.leadId) {
      await db.insert(leadActivities).values({
        leadId: doc.leadId,
        userId: user.id,
        activityType: 'billing_emailed',
        title: `${label} Emailed: ${doc.docCode}`,
        description: `Sent to ${recipientEmail}${attachPdf ? ' with PDF attachment' : ''}`,
      });
    }

    await logAudit({
      tenantId,
      userId: user.id,
      action: 'billing_document_emailed',
      module: 'billing',
      entityType: doc.docType,
      entityId: doc.id,
      newValues: { docCode: doc.docCode, to: recipientEmail, cc: cc || null, messageId: sendInfo.messageId },
      req,
    });

    return res.json({
      sent: true,
      to: recipientEmail,
      messageId: sendInfo.messageId,
      from: sendInfo.from,
    });
  } catch (err: any) {
    console.error('Email billing document error:', err);
    return res.status(400).json({ error: err?.message || 'Failed to email document to client.' });
  }
});

// GET /api/billing/:id — Fetch single billing document with line items & profile
router.get('/:id', requireAuth, requirePermission('billing:view'), async (req: AuthRequest, res) => {
  try {
    const id = Number(req.params.id);
    if (!Number.isFinite(id)) return res.status(400).json({ error: 'Invalid document ID.' });

    const tenantId = req.currentUser!.tenantId;
    const [doc] = await db
      .select()
      .from(billingDocuments)
      .where(and(eq(billingDocuments.id, id), eq(billingDocuments.tenantId, tenantId)))
      .limit(1);
    if (!doc) return res.status(404).json({ error: 'Document not found.' });

    const allowedIds = await getAccessibleSubordinateIds(req.currentUser!);
    if (allowedIds.length > 0 && doc.createdById && !allowedIds.includes(doc.createdById)) {
      if (doc.leadId) {
        const [lead] = await db.select().from(leads).where(eq(leads.id, doc.leadId)).limit(1);
        if (!lead || !(await canAccessLead(req.currentUser!, lead))) {
          return res.status(403).json({ error: 'Forbidden' });
        }
      } else {
        return res.status(403).json({ error: 'Forbidden' });
      }
    }

    const [enriched, profile] = await Promise.all([enrichDocument(doc), getBillingProfile(tenantId)]);
    return res.json({ document: enriched, profile });
  } catch (err) {
    console.error('Get billing document error:', err);
    return res.status(500).json({ error: 'Failed to load document.' });
  }
});

// POST /api/billing — Create Quotation, Proforma Invoice, Tax Invoice, or Credit Note
router.post('/', requireAuth, requireActiveSubscription, requirePermission('billing:manage'), async (req: AuthRequest, res) => {
  try {
    const user = req.currentUser!;
    const tenantId = user.tenantId;
    const body = req.body as {
      docType?: BillingDocType;
      docCode?: string;
      leadId?: number | null;
      dealId?: number | null;
      referenceDocId?: number | null;
      referenceDocCode?: string | null;
      reason?: string | null;
      customerName?: string;
      companyName?: string;
      billToAddress?: string;
      billToCity?: string;
      billToState?: string;
      billToPincode?: string;
      billToGstin?: string;
      billToEmail?: string;
      billToPhone?: string;
      placeOfSupply?: string;
      issueDate?: string;
      dueDate?: string;
      status?: string;
      amountPaid?: number;
      notes?: string;
      terms?: string;
      items?: RawLineItemInput[];
    };

    const docType: BillingDocType = isValidDocType(body.docType) ? body.docType : 'quotation';
    if (!body.customerName || !body.customerName.trim()) {
      return res.status(400).json({ error: 'Customer or Company Name is required.' });
    }
    if (!body.items || !Array.isArray(body.items) || body.items.length === 0) {
      return res.status(400).json({ error: 'At least one line item is required.' });
    }

    if (body.leadId) {
      const [lead] = await db
        .select()
        .from(leads)
        .where(and(eq(leads.id, Number(body.leadId)), eq(leads.tenantId, tenantId)))
        .limit(1);
      if (!lead) return res.status(404).json({ error: 'Linked lead not found.' });
      if (!(await canAccessLead(user, lead))) return res.status(403).json({ error: 'Forbidden' });
    }

    let resolvedRefCode = body.referenceDocCode?.trim() || null;
    if (body.referenceDocId && !resolvedRefCode) {
      const [refDoc] = await db
        .select({ docCode: billingDocuments.docCode })
        .from(billingDocuments)
        .where(and(eq(billingDocuments.id, Number(body.referenceDocId)), eq(billingDocuments.tenantId, tenantId)))
        .limit(1);
      if (refDoc) resolvedRefCode = refDoc.docCode;
    }

    const profile = await getBillingProfile(tenantId);
    const placeOfSupply = (body.placeOfSupply || profile.stateCode || '09-UTTAR PRADESH').trim();
    const totals = computeLineItemsAndTotals(body.items, placeOfSupply, profile.stateCode);
    if (totals.computedItems.length === 0) {
      return res.status(400).json({ error: 'At least one valid line item with a name is required.' });
    }

    const docCode = body.docCode?.trim() || (await generateDocCode(docType, tenantId, user.id));
    const defaultStatus = docType === 'quotation' ? 'Sent' : 'Issued';
    const defaultTerms =
      docType === 'quotation'
        ? profile.defaultQuoteTerms
        : docType === 'credit_note'
          ? 'Credit note issued against referenced invoice. Amount will be adjusted in ledger or refunded as per agreement.'
          : profile.defaultPaymentTerms;

    const [created] = await db
      .insert(billingDocuments)
      .values({
        tenantId,
        docCode,
        docType,
        leadId: body.leadId ? Number(body.leadId) : null,
        dealId: body.dealId ? Number(body.dealId) : null,
        referenceDocId: body.referenceDocId ? Number(body.referenceDocId) : null,
        referenceDocCode: resolvedRefCode,
        reason: body.reason?.trim() || null,
        createdById: user.id,
        customerName: body.customerName.trim(),
        companyName: body.companyName?.trim() || null,
        billToAddress: body.billToAddress?.trim() || null,
        billToCity: body.billToCity?.trim() || null,
        billToState: body.billToState?.trim() || null,
        billToPincode: body.billToPincode?.trim() || null,
        billToGstin: body.billToGstin?.trim().toUpperCase() || null,
        billToEmail: body.billToEmail?.trim() || null,
        billToPhone: body.billToPhone?.trim() || null,
        placeOfSupply,
        issueDate: body.issueDate ? new Date(body.issueDate) : new Date(),
        dueDate: body.dueDate ? new Date(body.dueDate) : new Date(),
        status: body.status?.trim() || defaultStatus,
        taxMode: totals.taxMode,
        taxableAmount: totals.taxableAmount,
        cgstAmount: totals.cgstAmount,
        sgstAmount: totals.sgstAmount,
        igstAmount: totals.igstAmount,
        totalAmount: totals.totalAmount,
        amountPaid: String(Math.max(0, Number(body.amountPaid ?? 0) || 0).toFixed(2)),
        notes: body.notes?.trim() || null,
        terms: body.terms !== undefined ? body.terms.trim() : defaultTerms,
      })
      .returning();

    await db.insert(billingItems).values(
      totals.computedItems.map((it) => ({
        documentId: created.id,
        ...it,
      }))
    );

    if (created.leadId) {
      await db.insert(leadActivities).values({
        leadId: created.leadId,
        userId: user.id,
        activityType: `${docType}_created`,
        title: `${docTypeLabel(docType)} Created: ${created.docCode}`,
        description: `Total ₹${Number(created.totalAmount).toLocaleString('en-IN')} (${created.status})`,
      });
    }

    await logAudit({
      tenantId,
      userId: user.id,
      action: `${docType}_created`,
      module: 'billing',
      entityType: docType,
      entityId: created.id,
      newValues: { docCode: created.docCode, totalAmount: created.totalAmount, referenceDocCode: resolvedRefCode },
      req,
    });

    const enriched = await enrichDocument(created);
    return res.status(201).json({ document: enriched, profile });
  } catch (err: any) {
    if (err?.code === '23505') {
      return res.status(409).json({ error: 'A document with that document number already exists.' });
    }
    console.error('Create billing document error:', err);
    return res.status(500).json({ error: 'Failed to create document.' });
  }
});

// PATCH /api/billing/:id — Update status, customer details, reference info, or line items
router.patch('/:id', requireAuth, requireActiveSubscription, requirePermission('billing:manage'), async (req: AuthRequest, res) => {
  try {
    const id = Number(req.params.id);
    const user = req.currentUser!;
    const tenantId = user.tenantId;
    const [existing] = await db
      .select()
      .from(billingDocuments)
      .where(and(eq(billingDocuments.id, id), eq(billingDocuments.tenantId, tenantId)))
      .limit(1);
    if (!existing) return res.status(404).json({ error: 'Document not found.' });

    const allowedIds = await getAccessibleSubordinateIds(user);
    if (allowedIds.length > 0 && existing.createdById && !allowedIds.includes(existing.createdById)) {
      return res.status(403).json({ error: 'Forbidden' });
    }

    const body = req.body as {
      customerName?: string;
      companyName?: string | null;
      billToAddress?: string | null;
      billToCity?: string | null;
      billToState?: string | null;
      billToPincode?: string | null;
      billToGstin?: string | null;
      billToEmail?: string | null;
      billToPhone?: string | null;
      referenceDocId?: number | null;
      referenceDocCode?: string | null;
      reason?: string | null;
      placeOfSupply?: string;
      issueDate?: string;
      dueDate?: string | null;
      status?: string;
      amountPaid?: number;
      notes?: string | null;
      terms?: string | null;
      items?: RawLineItemInput[];
    };

    const profile = await getBillingProfile(tenantId);
    const updates: Record<string, unknown> = { updatedAt: new Date() };

    if (body.customerName !== undefined) updates.customerName = body.customerName.trim();
    if (body.companyName !== undefined) updates.companyName = body.companyName?.trim() || null;
    if (body.billToAddress !== undefined) updates.billToAddress = body.billToAddress?.trim() || null;
    if (body.billToCity !== undefined) updates.billToCity = body.billToCity?.trim() || null;
    if (body.billToState !== undefined) updates.billToState = body.billToState?.trim() || null;
    if (body.billToPincode !== undefined) updates.billToPincode = body.billToPincode?.trim() || null;
    if (body.billToGstin !== undefined) updates.billToGstin = body.billToGstin?.trim().toUpperCase() || null;
    if (body.billToEmail !== undefined) updates.billToEmail = body.billToEmail?.trim() || null;
    if (body.billToPhone !== undefined) updates.billToPhone = body.billToPhone?.trim() || null;
    if (body.referenceDocId !== undefined) updates.referenceDocId = body.referenceDocId ? Number(body.referenceDocId) : null;
    if (body.referenceDocCode !== undefined) updates.referenceDocCode = body.referenceDocCode?.trim() || null;
    if (body.reason !== undefined) updates.reason = body.reason?.trim() || null;
    if (body.issueDate !== undefined) updates.issueDate = new Date(body.issueDate);
    if (body.dueDate !== undefined) updates.dueDate = body.dueDate ? new Date(body.dueDate) : null;
    if (body.status !== undefined) updates.status = body.status.trim();
    if (body.amountPaid !== undefined) updates.amountPaid = Math.max(0, Number(body.amountPaid) || 0).toFixed(2);
    if (body.notes !== undefined) updates.notes = body.notes?.trim() || null;
    if (body.terms !== undefined) updates.terms = body.terms?.trim() || null;

    const placeOfSupply = (body.placeOfSupply || existing.placeOfSupply || profile.stateCode).trim();
    updates.placeOfSupply = placeOfSupply;

    if (body.items && Array.isArray(body.items) && body.items.length > 0) {
      const totals = computeLineItemsAndTotals(body.items, placeOfSupply, profile.stateCode);
      if (totals.computedItems.length > 0) {
        updates.taxMode = totals.taxMode;
        updates.taxableAmount = totals.taxableAmount;
        updates.cgstAmount = totals.cgstAmount;
        updates.sgstAmount = totals.sgstAmount;
        updates.igstAmount = totals.igstAmount;
        updates.totalAmount = totals.totalAmount;

        await db.delete(billingItems).where(eq(billingItems.documentId, id));
        await db.insert(billingItems).values(
          totals.computedItems.map((it) => ({
            documentId: id,
            ...it,
          }))
        );
      }
    } else if (body.placeOfSupply && body.placeOfSupply !== existing.placeOfSupply) {
      const currentItems = await db.select().from(billingItems).where(eq(billingItems.documentId, id));
      const totals = computeLineItemsAndTotals(currentItems, placeOfSupply, profile.stateCode);
      updates.taxMode = totals.taxMode;
      updates.taxableAmount = totals.taxableAmount;
      updates.cgstAmount = totals.cgstAmount;
      updates.sgstAmount = totals.sgstAmount;
      updates.igstAmount = totals.igstAmount;
      updates.totalAmount = totals.totalAmount;
    }

    const [updated] = await db
      .update(billingDocuments)
      .set(updates)
      .where(and(eq(billingDocuments.id, id), eq(billingDocuments.tenantId, tenantId)))
      .returning();

    if (updated.status === 'Paid' && Number(updated.amountPaid) === 0) {
      await db
        .update(billingDocuments)
        .set({ amountPaid: updated.totalAmount })
        .where(and(eq(billingDocuments.id, id), eq(billingDocuments.tenantId, tenantId)));
      updated.amountPaid = updated.totalAmount;
    }

    const enriched = await enrichDocument(updated);
    return res.json({ document: enriched, profile });
  } catch (err) {
    console.error('Update billing document error:', err);
    return res.status(500).json({ error: 'Failed to update document.' });
  }
});

async function convertDocument(
  source: typeof billingDocuments.$inferSelect,
  targetType: 'proforma_invoice' | 'tax_invoice',
  userId: number,
  tenantId: number,
  req: AuthRequest
) {
  const sourceItems = await db
    .select()
    .from(billingItems)
    .where(eq(billingItems.documentId, source.id))
    .orderBy(asc(billingItems.sortOrder));

  const profile = await getBillingProfile(tenantId);
  const targetCode = await generateDocCode(targetType, tenantId, userId);
  const now = new Date();

  const [created] = await db
    .insert(billingDocuments)
    .values({
      tenantId,
      docCode: targetCode,
      docType: targetType,
      leadId: source.leadId,
      dealId: source.dealId,
      convertedFromQuoteId: source.docType === 'quotation' ? source.id : source.convertedFromQuoteId,
      referenceDocId: source.id,
      referenceDocCode: source.docCode,
      createdById: userId,
      customerName: source.customerName,
      companyName: source.companyName,
      billToAddress: source.billToAddress,
      billToCity: source.billToCity,
      billToState: source.billToState,
      billToPincode: source.billToPincode,
      billToGstin: source.billToGstin,
      billToEmail: source.billToEmail,
      billToPhone: source.billToPhone,
      placeOfSupply: source.placeOfSupply,
      issueDate: now,
      dueDate: now,
      status: 'Issued',
      taxMode: source.taxMode,
      taxableAmount: source.taxableAmount,
      cgstAmount: source.cgstAmount,
      sgstAmount: source.sgstAmount,
      igstAmount: source.igstAmount,
      totalAmount: source.totalAmount,
      amountPaid: '0.00',
      notes: source.notes,
      terms: profile.defaultPaymentTerms,
    })
    .returning();

  if (sourceItems.length > 0) {
    await db.insert(billingItems).values(
      sourceItems.map((it) => ({
        documentId: created.id,
        sortOrder: it.sortOrder,
        itemName: it.itemName,
        description: it.description,
        hsnSac: it.hsnSac,
        quantity: it.quantity,
        rate: it.rate,
        taxPercent: it.taxPercent,
        taxAmount: it.taxAmount,
        lineTotal: it.lineTotal,
      }))
    );
  }

  await db
    .update(billingDocuments)
    .set({ status: 'Converted', updatedAt: new Date() })
    .where(and(eq(billingDocuments.id, source.id), eq(billingDocuments.tenantId, tenantId)));

  if (created.leadId) {
    await db.insert(leadActivities).values({
      leadId: created.leadId,
      userId,
      activityType: `${targetType}_created`,
      title: `Converted ${docTypeLabel(source.docType as BillingDocType)} ${source.docCode} → ${docTypeLabel(
        targetType
      )} ${created.docCode}`,
      description: `Total ₹${Number(created.totalAmount).toLocaleString('en-IN')}`,
    });
  }

  await logAudit({
    tenantId,
    userId,
    action: `${source.docType}_converted_to_${targetType}`,
    module: 'billing',
    entityType: targetType,
    entityId: created.id,
    newValues: { fromDocId: source.id, fromDocCode: source.docCode, targetDocCode: created.docCode },
    req,
  });

  const enriched = await enrichDocument(created);
  return { document: enriched, profile };
}

// POST /api/billing/:id/convert-to-invoice — Convert Quotation or Proforma Invoice to Tax Invoice
router.post('/:id/convert-to-invoice', requireAuth, requireActiveSubscription, requirePermission('billing:manage'), async (req: AuthRequest, res) => {
  try {
    const id = Number(req.params.id);
    const tenantId = req.currentUser!.tenantId;
    const [source] = await db
      .select()
      .from(billingDocuments)
      .where(and(eq(billingDocuments.id, id), eq(billingDocuments.tenantId, tenantId)))
      .limit(1);
    if (!source) return res.status(404).json({ error: 'Document not found.' });
    if (source.docType !== 'quotation' && source.docType !== 'proforma_invoice') {
      return res.status(400).json({ error: 'Only Quotations or Proforma Invoices can be converted to a Tax Invoice.' });
    }

    const result = await convertDocument(source, 'tax_invoice', req.currentUser!.id, tenantId, req);
    return res.status(201).json({ invoice: result.document, document: result.document, profile: result.profile });
  } catch (err) {
    console.error('Convert to tax invoice error:', err);
    return res.status(500).json({ error: 'Failed to convert to tax invoice.' });
  }
});

// POST /api/billing/:id/convert-to-proforma — Convert Quotation to Proforma Invoice
router.post('/:id/convert-to-proforma', requireAuth, requireActiveSubscription, requirePermission('billing:manage'), async (req: AuthRequest, res) => {
  try {
    const id = Number(req.params.id);
    const tenantId = req.currentUser!.tenantId;
    const [source] = await db
      .select()
      .from(billingDocuments)
      .where(and(eq(billingDocuments.id, id), eq(billingDocuments.tenantId, tenantId)))
      .limit(1);
    if (!source) return res.status(404).json({ error: 'Document not found.' });
    if (source.docType !== 'quotation') {
      return res.status(400).json({ error: 'Only Quotations can be converted to a Proforma Invoice.' });
    }

    const result = await convertDocument(source, 'proforma_invoice', req.currentUser!.id, tenantId, req);
    return res.status(201).json({ proforma: result.document, document: result.document, profile: result.profile });
  } catch (err) {
    console.error('Convert to proforma invoice error:', err);
    return res.status(500).json({ error: 'Failed to convert to proforma invoice.' });
  }
});

// DELETE /api/billing/:id
router.delete('/:id', requireAuth, requireActiveSubscription, requirePermission('billing:manage'), async (req: AuthRequest, res) => {
  try {
    const id = Number(req.params.id);
    const user = req.currentUser!;
    const tenantId = user.tenantId;
    const [existing] = await db
      .select()
      .from(billingDocuments)
      .where(and(eq(billingDocuments.id, id), eq(billingDocuments.tenantId, tenantId)))
      .limit(1);
    if (!existing) return res.status(404).json({ error: 'Document not found.' });

    const allowedIds = await getAccessibleSubordinateIds(user);
    if (allowedIds.length > 0 && existing.createdById && !allowedIds.includes(existing.createdById)) {
      return res.status(403).json({ error: 'Forbidden' });
    }

    await db.delete(billingDocuments).where(and(eq(billingDocuments.id, id), eq(billingDocuments.tenantId, tenantId)));
    await logAudit({
      tenantId,
      userId: user.id,
      action: 'billing_document_deleted',
      module: 'billing',
      entityType: existing.docType,
      entityId: id,
      oldValues: { docCode: existing.docCode },
      req,
    });
    return res.json({ deleted: true });
  } catch (err) {
    console.error('Delete billing document error:', err);
    return res.status(500).json({ error: 'Failed to delete document.' });
  }
});

export default router;
