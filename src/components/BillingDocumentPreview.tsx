import React, { useEffect, useState } from 'react';
import QRCode from 'qrcode';
import { amountToInrWords } from '../lib/inrWords.ts';

export type BillingDocType = 'quotation' | 'proforma_invoice' | 'tax_invoice' | 'credit_note';

export interface BillingLineItem {
  id?: number;
  sortOrder?: number;
  itemName: string;
  description?: string | null;
  hsnSac?: string | null;
  quantity: number;
  rate: number;
  taxPercent: number;
  taxAmount: number;
  lineTotal: number;
}

export interface BillingDocRecord {
  id: number;
  docCode: string;
  docType: BillingDocType;
  leadId: number | null;
  leadCode?: string | null;
  dealId: number | null;
  convertedFromQuoteId: number | null;
  referenceDocId?: number | null;
  referenceDocCode?: string | null;
  reason?: string | null;
  customerName: string;
  companyName: string | null;
  billToAddress: string | null;
  billToCity: string | null;
  billToState: string | null;
  billToPincode: string | null;
  billToGstin: string | null;
  billToEmail: string | null;
  billToPhone: string | null;
  placeOfSupply: string;
  issueDate: string;
  dueDate: string | null;
  status: string;
  taxMode: 'intra_state' | 'inter_state';
  taxableAmount: number;
  cgstAmount: number;
  sgstAmount: number;
  igstAmount: number;
  totalAmount: number;
  amountPaid: number;
  notes: string | null;
  terms: string | null;
  createdByName?: string | null;
  items: BillingLineItem[];
}

export interface SellerBillingProfile {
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
  invoicePrefix?: string;
  invoiceNextNumber?: number;
  invoiceNumberDigits?: number;
  quotePrefix?: string;
  quoteNextNumber?: number;
  quoteNumberDigits?: number;
  proformaPrefix?: string;
  proformaNextNumber?: number;
  proformaNumberDigits?: number;
  creditNotePrefix?: string;
  creditNoteNextNumber?: number;
  creditNoteNumberDigits?: number;
  signatureImageUrl?: string;
  stampImageUrl?: string;
  signatoryName?: string;
  signatoryDesignation?: string;
}

function formatDocDate(val: string | null | undefined): string {
  if (!val) return '—';
  const d = new Date(val);
  if (Number.isNaN(d.getTime())) return '—';
  return d.toLocaleDateString('en-GB', {
    day: '2-digit',
    month: 'short',
    year: 'numeric',
  });
}

function formatInr(n: number): string {
  return Number(n || 0).toLocaleString('en-IN', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  });
}

function getHeadingCopy(docType: BillingDocType): { title: string; subtitle: string; codeLabel: string; dateLabel: string; dueLabel: string } {
  switch (docType) {
    case 'tax_invoice':
      return {
        title: 'TAX INVOICE',
        subtitle: 'ORIGINAL FOR RECIPIENT',
        codeLabel: 'Invoice #:',
        dateLabel: 'Invoice Date',
        dueLabel: 'Due Date',
      };
    case 'proforma_invoice':
      return {
        title: 'PROFORMA INVOICE',
        subtitle: 'ADVANCE PAYMENT REQUEST',
        codeLabel: 'Proforma #:',
        dateLabel: 'Proforma Date',
        dueLabel: 'Due Date',
      };
    case 'credit_note':
      return {
        title: 'CREDIT NOTE',
        subtitle: 'ORIGINAL FOR RECIPIENT',
        codeLabel: 'Credit Note #:',
        dateLabel: 'Credit Note Date',
        dueLabel: 'Ref. Invoice #:',
      };
    default:
      return {
        title: 'QUOTATION',
        subtitle: 'PROPOSAL & ESTIMATE',
        codeLabel: 'Quotation #:',
        dateLabel: 'Quotation Date',
        dueLabel: 'Valid Until',
      };
  }
}

export function BillingDocumentPreview({
  doc,
  profile,
}: {
  doc: BillingDocRecord;
  profile: SellerBillingProfile;
}) {
  const [qrDataUrl, setQrDataUrl] = useState<string>('');
  const isInvoice = doc.docType === 'tax_invoice';
  const isProforma = doc.docType === 'proforma_invoice';
  const isCreditNote = doc.docType === 'credit_note';
  const heading = getHeadingCopy(doc.docType);
  const amountDue = Math.max(0, Number(doc.totalAmount || 0) - Number(doc.amountPaid || 0));

  useEffect(() => {
    if (isCreditNote) {
      setQrDataUrl('');
      return;
    }
    const upiPayAmount = amountDue > 0 ? amountDue : doc.totalAmount;
    const upiUri = `upi://pay?pa=${encodeURIComponent(profile.upiId || 'digitacetech@axisbank')}&pn=${encodeURIComponent(
      profile.companyLegalName || 'DIGITACE TECH SOLUTIONS PRIVATE LIMITED'
    )}&am=${upiPayAmount.toFixed(2)}&cu=INR&tn=${encodeURIComponent(doc.docCode)}`;
    QRCode.toDataURL(upiUri, {
      width: 140,
      margin: 1,
      color: { dark: '#0F172A', light: '#FFFFFF' },
    })
      .then((url) => setQrDataUrl(url))
      .catch(() => setQrDataUrl(''));
  }, [doc.docCode, doc.totalAmount, amountDue, profile.upiId, profile.companyLegalName, isCreditNote]);

  const uniqueTaxRates = Array.from(new Set(doc.items.map((it) => Number(it.taxPercent))));
  const singleRate = uniqueTaxRates.length === 1 ? uniqueTaxRates[0] : null;
  const halfRateLabel = singleRate !== null ? `${(singleRate / 2).toFixed(1)}%` : '';
  const fullRateLabel = singleRate !== null ? `${singleRate.toFixed(1)}%` : '';

  const cityStatePin = [doc.billToCity, doc.billToState, doc.billToPincode].filter(Boolean).join(', ');

  return (
    <div
      className="bg-white text-slate-900 w-full max-w-[820px] mx-auto px-8 py-8 sm:px-10 sm:py-9 border border-slate-200 print-only-container select-text"
      style={{ fontFamily: 'DM Sans, ui-sans-serif, system-ui, sans-serif' }}
    >
      {/* Top Header: Digitace Logo + Document Heading */}
      <div className="flex items-start justify-between gap-6 pb-5 border-b border-slate-200">
        <div>
          <img
            src="/assets/aistudio/ChatGPT_Image_Nov_7__2026__09_57_11_PM_5558636f.png"
            alt="Digitace Tech Solutions"
            className="h-11 w-auto object-contain"
          />
        </div>
        <div className="text-right">
          <h2 className="font-display text-lg font-extrabold tracking-wide text-slate-900 uppercase">
            {heading.title}
          </h2>
          <p className="text-[10px] font-medium tracking-[0.22em] text-slate-600 uppercase mt-0.5">
            {heading.subtitle}
          </p>
        </div>
      </div>

      {/* Seller Entity & Contact Block */}
      <div className="grid grid-cols-1 sm:grid-cols-12 gap-4 py-5 text-[11.5px] leading-relaxed">
        <div className="sm:col-span-7 space-y-0.5 text-slate-700">
          <p className="font-bold text-slate-900 text-[12.5px] tracking-tight">
            {profile.companyLegalName}
          </p>
          <p>{profile.addressLine1}</p>
          <p>{profile.addressLine2}</p>
          <p>{profile.cityStatePin}</p>
          <p className="pt-0.5">
            <span className="font-medium text-slate-800">GSTIN:</span> {profile.gstin}
          </p>
          <p>
            <span className="font-medium text-slate-800">PAN:</span> {profile.pan}
          </p>
        </div>
        <div className="sm:col-span-5 sm:pl-6 flex flex-col justify-start">
          <table className="w-full text-[11.5px]">
            <tbody className="align-top">
              <tr>
                <td className="font-semibold text-slate-800 pr-4 py-0.5 w-20">Phone</td>
                <td className="text-slate-700 py-0.5 tabular-nums">{profile.phones}</td>
              </tr>
              <tr>
                <td className="font-semibold text-slate-800 pr-4 py-0.5">Email</td>
                <td className="text-slate-700 py-0.5 break-all">{profile.email}</td>
              </tr>
              <tr>
                <td className="font-semibold text-slate-800 pr-4 py-0.5">Website</td>
                <td className="text-slate-700 py-0.5">{profile.website}</td>
              </tr>
            </tbody>
          </table>
        </div>
      </div>

      {/* Bill To & Document Metadata Split Box */}
      <div className="grid grid-cols-1 sm:grid-cols-12 bg-[#F4F7FA] rounded-sm border border-slate-200/80 px-5 py-4 text-[11.5px] leading-relaxed">
        <div className="sm:col-span-7 sm:pr-6 sm:border-r sm:border-slate-200/90 space-y-0.5">
          <p className="font-bold text-slate-900 mb-1">
            {isCreditNote ? 'Credit To (Party)' : 'Bill to'}
          </p>
          <p className="font-bold text-slate-900 uppercase">
            {doc.companyName || doc.customerName}
          </p>
          {doc.companyName && doc.customerName && doc.companyName !== doc.customerName && (
            <p className="text-slate-700">Attn: {doc.customerName}</p>
          )}
          {doc.billToAddress && <p className="text-slate-700 whitespace-pre-line">{doc.billToAddress}</p>}
          {cityStatePin && <p className="text-slate-700">{cityStatePin}</p>}
          {doc.billToGstin && (
            <p className="text-slate-800 pt-0.5">
              <span className="font-medium">GSTIN:</span> {doc.billToGstin}
            </p>
          )}
          {(doc.billToPhone || doc.billToEmail) && (
            <p className="text-slate-600 text-[11px] pt-0.5">
              {[doc.billToPhone, doc.billToEmail].filter(Boolean).join(' · ')}
            </p>
          )}
        </div>

        <div className="sm:col-span-5 sm:pl-6 pt-3 sm:pt-0">
          <p className="font-bold text-slate-900 mb-1">Details</p>
          <table className="w-full text-[11.5px]">
            <tbody>
              <tr>
                <td className="font-semibold text-slate-800 py-0.5 pr-3">{heading.codeLabel}</td>
                <td className="text-slate-900 font-semibold py-0.5 tabular-nums">{doc.docCode}</td>
              </tr>
              <tr>
                <td className="font-semibold text-slate-800 py-0.5 pr-3">{heading.dateLabel}</td>
                <td className="text-slate-800 py-0.5 tabular-nums">{formatDocDate(doc.issueDate)}</td>
              </tr>
              <tr>
                <td className="font-semibold text-slate-800 py-0.5 pr-3">{heading.dueLabel}</td>
                <td className="text-slate-800 py-0.5 tabular-nums font-medium">
                  {isCreditNote ? doc.referenceDocCode || '—' : formatDocDate(doc.dueDate)}
                </td>
              </tr>
              <tr>
                <td className="font-semibold text-slate-800 py-0.5 pr-3">Place of Supply:</td>
                <td className="text-slate-800 py-0.5">{doc.placeOfSupply}</td>
              </tr>
              {isCreditNote && doc.reason && (
                <tr>
                  <td className="font-semibold text-slate-800 py-0.5 pr-3">Reason:</td>
                  <td className="text-slate-800 py-0.5">{doc.reason}</td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      </div>

      {/* Line Items Table */}
      <div className="mt-5">
        <table className="w-full border-collapse text-[11.5px]">
          <thead>
            <tr className="border-t border-b border-slate-300 bg-slate-50/70 text-slate-800">
              <th className="py-2 px-2 text-left font-semibold w-8">#</th>
              <th className="py-2 px-2 text-left font-semibold">Item</th>
              <th className="py-2 px-2 text-right font-semibold w-14">Qty</th>
              <th className="py-2 px-2 text-right font-semibold w-28">Rate / Item</th>
              <th className="py-2 px-2 text-right font-semibold w-32">Tax Amount</th>
              <th className="py-2 px-2 text-right font-semibold w-28">Amount</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-200/80">
            {doc.items.map((item, index) => (
              <tr key={item.id ?? index} className="align-top">
                <td className="py-2.5 px-2 text-slate-700 tabular-nums">{index + 1}</td>
                <td className="py-2.5 px-2">
                  <p className="font-semibold text-slate-900">{item.itemName}</p>
                  {item.description && (
                    <p className="text-[10.5px] text-slate-500 mt-0.5 whitespace-pre-line">{item.description}</p>
                  )}
                  {item.hsnSac && (
                    <p className="text-[10px] text-slate-400 mt-0.5 font-mono">HSN/SAC: {item.hsnSac}</p>
                  )}
                </td>
                <td className="py-2.5 px-2 text-right text-slate-800 tabular-nums">
                  {Number(item.quantity) % 1 === 0 ? Number(item.quantity) : Number(item.quantity).toFixed(2)}
                </td>
                <td className="py-2.5 px-2 text-right text-slate-800 tabular-nums">
                  {formatInr(item.rate)}
                </td>
                <td className="py-2.5 px-2 text-right text-slate-800 tabular-nums">
                  {formatInr(item.taxAmount)} ({Number(item.taxPercent)}%)
                </td>
                <td className="py-2.5 px-2 text-right font-medium text-slate-900 tabular-nums">
                  {formatInr(item.lineTotal)}
                </td>
              </tr>
            ))}
          </tbody>
        </table>

        {/* Tax Breakdown */}
        <div className="border-t border-slate-200 pt-2.5 pb-2 flex justify-end">
          <table className="w-full sm:w-72 text-[11.5px]">
            <tbody>
              <tr>
                <td className="py-1 text-right text-slate-700 pr-6">Taxable Amount</td>
                <td className="py-1 text-right font-medium text-slate-900 tabular-nums w-28">
                  ₹{formatInr(doc.taxableAmount)}
                </td>
              </tr>
              {doc.taxMode === 'intra_state' ? (
                <>
                  <tr>
                    <td className="py-1 text-right text-slate-700 pr-6">CGST {halfRateLabel}</td>
                    <td className="py-1 text-right font-medium text-slate-900 tabular-nums">
                      ₹{formatInr(doc.cgstAmount)}
                    </td>
                  </tr>
                  <tr>
                    <td className="py-1 text-right text-slate-700 pr-6">SGST {halfRateLabel}</td>
                    <td className="py-1 text-right font-medium text-slate-900 tabular-nums">
                      ₹{formatInr(doc.sgstAmount)}
                    </td>
                  </tr>
                </>
              ) : (
                <tr>
                  <td className="py-1 text-right text-slate-700 pr-6">IGST {fullRateLabel}</td>
                  <td className="py-1 text-right font-medium text-slate-900 tabular-nums">
                    ₹{formatInr(doc.igstAmount)}
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>

        {/* Bold Total Bar */}
        <div className="border-t-2 border-b-2 border-slate-900 py-2 flex items-center justify-end gap-10">
          <span className="font-display font-bold text-sm text-slate-900">
            {isCreditNote ? 'Credit Total' : 'Total'}
          </span>
          <span className="font-display font-bold text-base text-slate-900 tabular-nums w-28 text-right">
            ₹{formatInr(doc.totalAmount)}
          </span>
        </div>

        {/* Amount in Words */}
        <p className="text-right text-[11px] text-slate-700 pt-2">
          Total amount (in words): <span className="font-medium text-slate-900">{amountToInrWords(doc.totalAmount)}</span>
        </p>

        {/* Amount Payable / Credit Value */}
        <div className="mt-2 pt-2 border-t border-slate-200 flex justify-end">
          <table className="w-full sm:w-80 text-[11.5px]">
            <tbody>
              <tr>
                <td className="py-1 text-right font-semibold text-slate-800 pr-6">
                  {isCreditNote
                    ? 'Total Credit Value:'
                    : isInvoice
                      ? 'Amount Payable:'
                      : isProforma
                        ? 'Proforma Payable:'
                        : 'Estimated Total Payable:'}
                </td>
                <td className="py-1 text-right font-semibold text-slate-900 tabular-nums w-28">
                  ₹{formatInr(doc.totalAmount)}
                </td>
              </tr>
              {(isInvoice || isProforma) && Number(doc.amountPaid) > 0 && (
                <tr>
                  <td className="py-1 text-right text-emerald-700 pr-6">Amount Paid:</td>
                  <td className="py-1 text-right font-medium text-emerald-700 tabular-nums">
                    ₹{formatInr(doc.amountPaid)}
                  </td>
                </tr>
              )}
              <tr>
                <td className="py-1.5 text-right font-bold text-slate-900 pr-6 border-t border-slate-200">
                  {isCreditNote
                    ? 'Net Credit Adjusted:'
                    : isInvoice
                      ? 'Total Amount Due:'
                      : isProforma
                        ? 'Proforma Amount Due:'
                        : 'Quoted Net Amount:'}
                </td>
                <td className="py-1.5 text-right font-bold text-slate-900 tabular-nums border-t border-slate-200">
                  ₹{formatInr(isInvoice || isProforma ? amountDue : doc.totalAmount)}
                </td>
              </tr>
            </tbody>
          </table>
        </div>
      </div>

      {/* Bottom 3-Column Footer: Pay via UPI / Credit Summary | Bank Details | Authorized Signatory */}
      <div className="mt-6 pt-5 border-t border-slate-200 grid grid-cols-1 sm:grid-cols-12 gap-5 items-start text-[11.5px]">
        {isCreditNote ? (
          <div className="sm:col-span-3 space-y-1">
            <p className="font-bold text-slate-900">Credit Reference</p>
            <p className="text-slate-700">
              Orig. Invoice: <span className="font-mono font-semibold text-slate-900">{doc.referenceDocCode || 'N/A'}</span>
            </p>
            <p className="text-slate-700">
              Reason: <span className="font-medium text-slate-900">{doc.reason || 'Billing Adjustment'}</span>
            </p>
            <p className="text-[10.5px] text-slate-500 pt-1">
              GST credit eligible for adjustment against original Tax Invoice.
            </p>
          </div>
        ) : (
          <div className="sm:col-span-3 space-y-1.5">
            <p className="font-bold text-slate-900">Pay using UPI</p>
            {qrDataUrl ? (
              <img
                src={qrDataUrl}
                alt={`UPI QR for ${doc.docCode}`}
                className="w-28 h-28 border border-slate-200 p-1 bg-white rounded-sm"
              />
            ) : (
              <div className="w-28 h-28 border border-slate-200 flex items-center justify-center text-[10px] text-slate-400">
                QR Loading...
              </div>
            )}
            <p className="text-[10px] text-slate-500 font-mono">{profile.upiId}</p>
          </div>
        )}

        {/* Bank Details */}
        <div className="sm:col-span-5 space-y-1">
          <p className="font-bold text-slate-900 mb-1.5">Bank Details</p>
          <table className="w-full text-[11px] leading-snug">
            <tbody>
              <tr>
                <td className="text-slate-600 pr-2 py-0.5 w-28">Bank:</td>
                <td className="font-bold text-slate-900 py-0.5">{profile.bankName}</td>
              </tr>
              <tr>
                <td className="text-slate-600 pr-2 py-0.5">Account Holder:</td>
                <td className="font-bold text-slate-900 py-0.5">{profile.accountHolder}</td>
              </tr>
              <tr>
                <td className="text-slate-600 pr-2 py-0.5">Account #:</td>
                <td className="font-bold text-slate-900 py-0.5 font-mono tabular-nums">{profile.accountNumber}</td>
              </tr>
              <tr>
                <td className="text-slate-600 pr-2 py-0.5">IFSC Code:</td>
                <td className="font-bold text-slate-900 py-0.5 font-mono">{profile.ifscCode}</td>
              </tr>
              <tr>
                <td className="text-slate-600 pr-2 py-0.5">Branch:</td>
                <td className="font-bold text-slate-900 py-0.5">{profile.branch}</td>
              </tr>
            </tbody>
          </table>
        </div>

        {/* Company Stamp & Authorized Signatory */}
        <div className="sm:col-span-4 flex flex-col items-end justify-between h-full min-h-[145px]">
          <p className="font-semibold text-[11px] text-slate-900 text-right">
            For {profile.companyLegalName}
          </p>

          <div className="my-2 flex items-center justify-end gap-3 min-h-[72px]">
            {profile.stampImageUrl ? (
              <img
                src={profile.stampImageUrl}
                alt="Company Stamp"
                referrerPolicy="no-referrer"
                className="max-h-20 max-w-[96px] w-auto object-contain"
              />
            ) : (profile.companyLegalName || '').toUpperCase().includes('DIGITACE') ? (
              <svg width="64" height="64" viewBox="0 0 80 80" className="text-slate-700" aria-label="Company Seal">
                <circle cx="40" cy="40" r="35" fill="none" stroke="currentColor" strokeWidth="1.8" />
                <circle cx="40" cy="40" r="24" fill="none" stroke="currentColor" strokeWidth="1" />
                <defs>
                  <path id="sealTop" d="M 12,40 A 28,28 0 1,1 68,40" />
                  <path id="sealBottom" d="M 68,42 A 28,28 0 1,1 12,42" />
                </defs>
                <text fontSize="6.7" fontWeight="700" fill="currentColor" letterSpacing="0.8">
                  <textPath href="#sealTop" startOffset="50%" textAnchor="middle">
                    DIGITACE TECH SOLUTIONS
                  </textPath>
                </text>
                <text fontSize="6.2" fontWeight="600" fill="currentColor" letterSpacing="0.7">
                  <textPath href="#sealBottom" startOffset="50%" textAnchor="middle">
                    PRIVATE LIMITED
                  </textPath>
                </text>
                <text x="40" y="42" textAnchor="middle" fontSize="7.5" fontWeight="700" fill="currentColor">
                  NOIDA
                </text>
              </svg>
            ) : null}

            {profile.signatureImageUrl && (
              <img
                src={profile.signatureImageUrl}
                alt="Authorized Signature"
                referrerPolicy="no-referrer"
                className="max-h-14 max-w-[140px] w-auto object-contain"
              />
            )}
          </div>

          <div className="pt-1 border-t border-slate-300 w-44 text-right">
            {profile.signatoryName && (
              <p className="font-semibold text-[11px] text-slate-900 leading-tight">{profile.signatoryName}</p>
            )}
            <p className="font-semibold text-[10.5px] text-slate-700">
              {profile.signatoryDesignation || 'Authorized Signatory'}
            </p>
          </div>
        </div>
      </div>

      {/* Notes & Payment Terms */}
      {(doc.terms || doc.notes) && (
        <div className="mt-5 pt-4 border-t border-slate-200 text-[11.5px] space-y-2">
          <p className="font-bold text-slate-900">Notes</p>
          {doc.terms && (
            <div>
              <p className="text-slate-700 font-medium">
                {isCreditNote ? 'Credit Note Terms:' : 'Payment Terms:'}
              </p>
              <p className="text-slate-700 whitespace-pre-line mt-0.5">{doc.terms}</p>
            </div>
          )}
          {doc.notes && <p className="text-slate-600 whitespace-pre-line">{doc.notes}</p>}
        </div>
      )}

      {/* Clean Watermark-Free Footer */}
      <div className="mt-8 pt-3 border-t border-slate-200 flex items-center justify-between text-[10px] text-slate-500">
        <span>
          {profile.companyLegalName} · {profile.website}
        </span>
        <span className="tabular-nums">Page 1 / 1 · Digitally generated document</span>
      </div>
    </div>
  );
}
