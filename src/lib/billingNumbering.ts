export type BillingDocNumberType = 'quotation' | 'proforma_invoice' | 'tax_invoice' | 'credit_note';

export interface BillingNumberingConfig {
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
}

export function resolvePrefixTokens(prefix: string, date = new Date()): string {
  const yyyy = String(date.getFullYear());
  const yy = yyyy.slice(-2);
  const mm = String(date.getMonth() + 1).padStart(2, '0');
  const monthIdx = date.getMonth() + 1;
  const fyStartYear = monthIdx >= 4 ? date.getFullYear() : date.getFullYear() - 1;
  const fyEndShort = String(fyStartYear + 1).slice(-2);
  const fy = `${String(fyStartYear).slice(-2)}-${fyEndShort}`;

  return String(prefix || '')
    .replace(/\{YYYY\}/g, yyyy)
    .replace(/\{YY\}/g, yy)
    .replace(/\{MM\}/g, mm)
    .replace(/\{FY\}/g, fy);
}

export function formatDocNumberPreview(prefix: string, nextNumber: number, digits = 4, date = new Date()): string {
  const safeSeq = Math.max(1, Math.floor(Number(nextNumber) || 1));
  const safeDigits = Math.min(8, Math.max(1, Math.floor(Number(digits) || 4)));
  return `${resolvePrefixTokens(prefix, date)}${String(safeSeq).padStart(safeDigits, '0')}`;
}

export function getNextDocNumberPreviewForType(
  profile: Partial<BillingNumberingConfig> | null | undefined,
  docType: BillingDocNumberType
): string {
  const p = profile || {};
  switch (docType) {
    case 'tax_invoice':
      return formatDocNumberPreview(
        p.invoicePrefix ?? 'INV{YYYY}-',
        Number(p.invoiceNextNumber ?? 2720),
        Number(p.invoiceNumberDigits ?? 4)
      );
    case 'quotation':
      return formatDocNumberPreview(
        p.quotePrefix ?? 'QT{YYYY}-',
        Number(p.quoteNextNumber ?? 1001),
        Number(p.quoteNumberDigits ?? 4)
      );
    case 'proforma_invoice':
      return formatDocNumberPreview(
        p.proformaPrefix ?? 'PI{YYYY}-',
        Number(p.proformaNextNumber ?? 1001),
        Number(p.proformaNumberDigits ?? 4)
      );
    case 'credit_note':
      return formatDocNumberPreview(
        p.creditNotePrefix ?? 'CN{YYYY}-',
        Number(p.creditNoteNextNumber ?? 1001),
        Number(p.creditNoteNumberDigits ?? 4)
      );
  }
}
