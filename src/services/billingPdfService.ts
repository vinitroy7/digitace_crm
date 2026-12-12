import fs from 'node:fs';
import path from 'node:path';
import PDFDocument from 'pdfkit';
import QRCode from 'qrcode';
import { amountToInrWords } from '../lib/inrWords.ts';

export interface PdfBillingLineItem {
  itemName: string;
  description?: string | null;
  hsnSac?: string | null;
  quantity: number;
  rate: number;
  taxPercent: number;
  taxAmount: number;
  lineTotal: number;
}

export interface PdfBillingDocument {
  id: number;
  docCode: string;
  docType: 'quotation' | 'proforma_invoice' | 'tax_invoice' | 'credit_note';
  referenceDocCode?: string | null;
  reason?: string | null;
  customerName: string;
  companyName?: string | null;
  billToAddress?: string | null;
  billToCity?: string | null;
  billToState?: string | null;
  billToPincode?: string | null;
  billToGstin?: string | null;
  billToEmail?: string | null;
  billToPhone?: string | null;
  placeOfSupply: string;
  issueDate: Date | string;
  dueDate?: Date | string | null;
  status: string;
  taxMode: string;
  taxableAmount: number;
  cgstAmount: number;
  sgstAmount: number;
  igstAmount: number;
  totalAmount: number;
  amountPaid: number;
  notes?: string | null;
  terms?: string | null;
  items: PdfBillingLineItem[];
}

export interface PdfBillingProfile {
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
  signatureImageUrl?: string;
  stampImageUrl?: string;
  signatoryName?: string;
  signatoryDesignation?: string;
}

function fmtMoney(n: number): string {
  return Number(n || 0).toLocaleString('en-IN', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  });
}

function fmtDate(val: Date | string | null | undefined): string {
  if (!val) return '-';
  const d = new Date(val);
  if (Number.isNaN(d.getTime())) return '-';
  return d.toLocaleDateString('en-GB', {
    day: '2-digit',
    month: 'short',
    year: 'numeric',
  });
}

function decodeImageBuffer(src: string | undefined): Buffer | null {
  if (!src) return null;
  const trimmed = src.trim();
  if (trimmed.startsWith('data:image/')) {
    const match = trimmed.match(/^data:image\/(png|jpeg|jpg);base64,(.+)$/i);
    if (!match) return null;
    try {
      return Buffer.from(match[2], 'base64');
    } catch {
      return null;
    }
  }
  if (trimmed.startsWith('/assets/')) {
    const localPath = path.resolve(process.cwd(), 'public', trimmed.slice(1));
    if (fs.existsSync(localPath)) {
      return fs.readFileSync(localPath);
    }
  }
  return null;
}

function getHeadingMeta(docType: PdfBillingDocument['docType']) {
  switch (docType) {
    case 'tax_invoice':
      return {
        title: 'TAX INVOICE',
        subtitle: 'ORIGINAL FOR RECIPIENT',
        codeLabel: 'Invoice #:',
        dateLabel: 'Invoice Date:',
        dueLabel: 'Due Date:',
      };
    case 'proforma_invoice':
      return {
        title: 'PROFORMA INVOICE',
        subtitle: 'ADVANCE PAYMENT REQUEST',
        codeLabel: 'Proforma #:',
        dateLabel: 'Proforma Date:',
        dueLabel: 'Due Date:',
      };
    case 'credit_note':
      return {
        title: 'CREDIT NOTE',
        subtitle: 'ORIGINAL FOR RECIPIENT',
        codeLabel: 'Credit Note #:',
        dateLabel: 'Credit Note Date:',
        dueLabel: 'Ref. Invoice #:',
      };
    default:
      return {
        title: 'QUOTATION',
        subtitle: 'PROPOSAL & ESTIMATE',
        codeLabel: 'Quotation #:',
        dateLabel: 'Quotation Date:',
        dueLabel: 'Valid Until:',
      };
  }
}

export async function generateBillingDocumentPdf(
  docData: PdfBillingDocument,
  profile: PdfBillingProfile
): Promise<Buffer> {
  const isInvoice = docData.docType === 'tax_invoice';
  const isProforma = docData.docType === 'proforma_invoice';
  const isCreditNote = docData.docType === 'credit_note';
  const heading = getHeadingMeta(docData.docType);
  const amountDue = Math.max(0, Number(docData.totalAmount || 0) - Number(docData.amountPaid || 0));

  let qrBuffer: Buffer | null = null;
  if (!isCreditNote) {
    try {
      const upiAmt = amountDue > 0 ? amountDue : Number(docData.totalAmount || 0);
      const upiUri = `upi://pay?pa=${encodeURIComponent(profile.upiId || 'digitacetech@axisbank')}&pn=${encodeURIComponent(
        profile.companyLegalName || 'DIGITACE TECH SOLUTIONS PRIVATE LIMITED'
      )}&am=${upiAmt.toFixed(2)}&cu=INR&tn=${encodeURIComponent(docData.docCode)}`;
      qrBuffer = await QRCode.toBuffer(upiUri, {
        width: 140,
        margin: 1,
        color: { dark: '#0F172A', light: '#FFFFFF' },
      });
    } catch {
      qrBuffer = null;
    }
  }

  const logoPath = path.resolve(
    process.cwd(),
    'public/assets/aistudio/ChatGPT_Image_Nov_7__2026__09_57_11_PM_5558636f.png'
  );
  const logoBuffer = fs.existsSync(logoPath) ? fs.readFileSync(logoPath) : null;
  const stampBuffer = decodeImageBuffer(profile.stampImageUrl);
  const signatureBuffer = decodeImageBuffer(profile.signatureImageUrl);

  return new Promise((resolve, reject) => {
    const pdf = new PDFDocument({
      size: 'A4',
      margin: 36,
      info: {
        Title: `${heading.title} ${docData.docCode}`,
        Author: profile.companyLegalName || 'Digitace CRM',
      },
    });

    const chunks: Buffer[] = [];
    pdf.on('data', (chunk: Buffer) => chunks.push(chunk));
    pdf.on('end', () => resolve(Buffer.concat(chunks)));
    pdf.on('error', (err) => reject(err));

    const left = 36;
    const right = pdf.page.width - 36;
    const contentWidth = right - left;
    let y = 34;

    // 1. Top Header: Logo + Document Heading
    if (logoBuffer) {
      try {
        pdf.image(logoBuffer, left, y, { fit: [155, 40] });
      } catch {
        pdf.font('Helvetica-Bold').fontSize(13).fillColor('#0F172A').text(profile.companyLegalName, left, y + 6);
      }
    } else {
      pdf.font('Helvetica-Bold').fontSize(13).fillColor('#0F172A').text(profile.companyLegalName, left, y + 6);
    }

    pdf.font('Helvetica-Bold').fontSize(15).fillColor('#0F172A').text(heading.title, left, y + 2, {
      width: contentWidth,
      align: 'right',
    });
    pdf.font('Helvetica').fontSize(8).fillColor('#475569').text(heading.subtitle, left, y + 21, {
      width: contentWidth,
      align: 'right',
      characterSpacing: 1.2,
    });

    y += 50;
    pdf.moveTo(left, y).lineTo(right, y).lineWidth(0.8).strokeColor('#CBD5E1').stroke();
    y += 12;

    // 2. Seller Entity & Contact Block
    const sellerLeftWidth = 300;
    const sellerStartY = y;
    pdf.font('Helvetica-Bold').fontSize(9.5).fillColor('#0F172A').text(profile.companyLegalName || '', left, y, {
      width: sellerLeftWidth,
    });
    y = pdf.y + 2;
    pdf.font('Helvetica').fontSize(8.5).fillColor('#334155');
    if (profile.addressLine1) {
      pdf.text(profile.addressLine1, left, y, { width: sellerLeftWidth });
      y = pdf.y + 1;
    }
    if (profile.addressLine2) {
      pdf.text(profile.addressLine2, left, y, { width: sellerLeftWidth });
      y = pdf.y + 1;
    }
    if (profile.cityStatePin) {
      pdf.text(profile.cityStatePin, left, y, { width: sellerLeftWidth });
      y = pdf.y + 2;
    }
    if (profile.gstin) {
      pdf.font('Helvetica-Bold').text('GSTIN: ', left, y, { continued: true }).font('Helvetica').text(profile.gstin);
      y = pdf.y + 1;
    }
    if (profile.pan) {
      pdf.font('Helvetica-Bold').text('PAN: ', left, y, { continued: true }).font('Helvetica').text(profile.pan);
      y = pdf.y + 1;
    }

    const contactX = left + 320;
    let cy = sellerStartY;
    const contactRows = [
      ['Phone', profile.phones],
      ['Email', profile.email],
      ['Website', profile.website],
    ];
    for (const [k, v] of contactRows) {
      if (!v) continue;
      pdf.font('Helvetica-Bold').fontSize(8.5).fillColor('#1E293B').text(k, contactX, cy, { width: 52 });
      pdf.font('Helvetica').fontSize(8.5).fillColor('#334155').text(v, contactX + 54, cy, { width: right - (contactX + 54) });
      cy = Math.max(cy + 13, pdf.y + 2);
    }

    y = Math.max(y, cy) + 10;

    // 3. Bill To & Details Shaded Box
    const boxTop = y;
    const colSplitX = left + 305;
    const billToLines: string[] = [];
    if (docData.companyName && docData.customerName && docData.companyName !== docData.customerName) {
      billToLines.push(`Attn: ${docData.customerName}`);
    }
    if (docData.billToAddress) billToLines.push(docData.billToAddress);
    const cityLine = [docData.billToCity, docData.billToState, docData.billToPincode].filter(Boolean).join(', ');
    if (cityLine) billToLines.push(cityLine);
    if (docData.billToGstin) billToLines.push(`GSTIN: ${docData.billToGstin}`);
    const contactLine = [docData.billToPhone, docData.billToEmail].filter(Boolean).join(' · ');
    if (contactLine) billToLines.push(contactLine);

    const estimatedLeftH = 44 + billToLines.length * 12;
    const detailRows: Array<[string, string]> = [
      [heading.codeLabel, docData.docCode],
      [heading.dateLabel, fmtDate(docData.issueDate)],
      [heading.dueLabel, isCreditNote ? docData.referenceDocCode || '-' : fmtDate(docData.dueDate)],
      ['Place of Supply:', docData.placeOfSupply || '-'],
    ];
    if (isCreditNote && docData.reason) {
      detailRows.push(['Reason:', docData.reason]);
    }
    const estimatedRightH = 30 + detailRows.length * 14;
    const boxHeight = Math.max(82, estimatedLeftH, estimatedRightH);

    pdf.rect(left, boxTop, contentWidth, boxHeight).fillAndStroke('#F4F7FA', '#CBD5E1');
    pdf.moveTo(colSplitX, boxTop + 8).lineTo(colSplitX, boxTop + boxHeight - 8).lineWidth(0.6).strokeColor('#CBD5E1').stroke();

    // Bill To text
    let by = boxTop + 10;
    pdf.font('Helvetica-Bold').fontSize(8.5).fillColor('#0F172A').text(isCreditNote ? 'Credit To (Party)' : 'Bill to', left + 12, by);
    by += 13;
    pdf.font('Helvetica-Bold').fontSize(9).fillColor('#0F172A').text((docData.companyName || docData.customerName).toUpperCase(), left + 12, by, {
      width: 280,
    });
    by = pdf.y + 2;
    pdf.font('Helvetica').fontSize(8.2).fillColor('#334155');
    for (const line of billToLines) {
      pdf.text(line, left + 12, by, { width: 280 });
      by = pdf.y + 1.5;
    }

    // Details text
    let dy = boxTop + 10;
    pdf.font('Helvetica-Bold').fontSize(8.5).fillColor('#0F172A').text('Details', colSplitX + 14, dy);
    dy += 14;
    for (const [label, value] of detailRows) {
      pdf.font('Helvetica-Bold').fontSize(8.2).fillColor('#1E293B').text(label, colSplitX + 14, dy, { width: 88 });
      pdf.font('Helvetica').fontSize(8.2).fillColor('#0F172A').text(value, colSplitX + 104, dy, {
        width: right - (colSplitX + 112),
      });
      dy = Math.max(dy + 13, pdf.y + 2);
    }

    y = boxTop + boxHeight + 16;

    // 4. Line Items Table
    const cols = {
      idx: { x: left, w: 24 },
      item: { x: left + 26, w: 224 },
      qty: { x: left + 252, w: 38 },
      rate: { x: left + 292, w: 72 },
      tax: { x: left + 366, w: 82 },
      amt: { x: left + 450, w: contentWidth - 450 },
    };

    const drawTableHeader = (topY: number) => {
      pdf.rect(left, topY, contentWidth, 22).fill('#F8FAFC');
      pdf.moveTo(left, topY).lineTo(right, topY).lineWidth(0.7).strokeColor('#CBD5E1').stroke();
      pdf.moveTo(left, topY + 22).lineTo(right, topY + 22).lineWidth(0.7).strokeColor('#CBD5E1').stroke();
      pdf.font('Helvetica-Bold').fontSize(8.2).fillColor('#1E293B');
      pdf.text('#', cols.idx.x + 4, topY + 7, { width: cols.idx.w });
      pdf.text('Item', cols.item.x, topY + 7, { width: cols.item.w });
      pdf.text('Qty', cols.qty.x, topY + 7, { width: cols.qty.w, align: 'right' });
      pdf.text('Rate / Item', cols.rate.x, topY + 7, { width: cols.rate.w, align: 'right' });
      pdf.text('Tax Amount', cols.tax.x, topY + 7, { width: cols.tax.w, align: 'right' });
      pdf.text('Amount', cols.amt.x, topY + 7, { width: cols.amt.w - 4, align: 'right' });
      return topY + 26;
    };

    y = drawTableHeader(y);

    for (let i = 0; i < docData.items.length; i++) {
      const item = docData.items[i];
      if (y > pdf.page.height - 180) {
        pdf.addPage();
        y = drawTableHeader(36);
      }

      const rowStartY = y;
      pdf.font('Helvetica').fontSize(8.5).fillColor('#334155').text(String(i + 1), cols.idx.x + 4, rowStartY, { width: cols.idx.w });

      pdf.font('Helvetica-Bold').fontSize(8.5).fillColor('#0F172A').text(item.itemName, cols.item.x, rowStartY, {
        width: cols.item.w,
      });
      let itemEndY = pdf.y;
      if (item.description) {
        pdf.font('Helvetica').fontSize(7.6).fillColor('#64748B').text(item.description, cols.item.x, itemEndY + 1, {
          width: cols.item.w,
        });
        itemEndY = pdf.y;
      }
      if (item.hsnSac) {
        pdf.font('Helvetica').fontSize(7.2).fillColor('#94A3B8').text(`HSN/SAC: ${item.hsnSac}`, cols.item.x, itemEndY + 1, {
          width: cols.item.w,
        });
        itemEndY = pdf.y;
      }

      const qtyText = Number(item.quantity) % 1 === 0 ? String(Number(item.quantity)) : Number(item.quantity).toFixed(2);
      pdf.font('Helvetica').fontSize(8.5).fillColor('#1E293B');
      pdf.text(qtyText, cols.qty.x, rowStartY, { width: cols.qty.w, align: 'right' });
      pdf.text(fmtMoney(item.rate), cols.rate.x, rowStartY, { width: cols.rate.w, align: 'right' });
      pdf.text(`${fmtMoney(item.taxAmount)} (${Number(item.taxPercent)}%)`, cols.tax.x, rowStartY, {
        width: cols.tax.w,
        align: 'right',
      });
      pdf.font('Helvetica-Bold').fillColor('#0F172A').text(fmtMoney(item.lineTotal), cols.amt.x, rowStartY, {
        width: cols.amt.w - 4,
        align: 'right',
      });

      y = Math.max(itemEndY, rowStartY + 14) + 6;
      pdf.moveTo(left, y).lineTo(right, y).lineWidth(0.4).strokeColor('#E2E8F0').stroke();
      y += 6;
    }

    if (y > pdf.page.height - 230) {
      pdf.addPage();
      y = 36;
    }

    // 5. Tax Summary & Totals
    const uniqueTaxRates = Array.from(new Set(docData.items.map((it) => Number(it.taxPercent))));
    const singleRate = uniqueTaxRates.length === 1 ? uniqueTaxRates[0] : null;
    const halfLabel = singleRate !== null ? ` ${(singleRate / 2).toFixed(1)}%` : '';
    const fullLabel = singleRate !== null ? ` ${singleRate.toFixed(1)}%` : '';

    const summaryLabelX = right - 220;
    const summaryValX = right - 105;

    const addSummaryRow = (label: string, val: string, bold = false, color = '#1E293B') => {
      pdf.font(bold ? 'Helvetica-Bold' : 'Helvetica').fontSize(8.8).fillColor(color);
      pdf.text(label, summaryLabelX, y, { width: 110, align: 'right' });
      pdf.text(val, summaryValX, y, { width: 101, align: 'right' });
      y += 14;
    };

    y += 4;
    addSummaryRow('Taxable Amount', `Rs. ${fmtMoney(docData.taxableAmount)}`);
    if (docData.taxMode === 'intra_state') {
      addSummaryRow(`CGST${halfLabel}`, `Rs. ${fmtMoney(docData.cgstAmount)}`);
      addSummaryRow(`SGST${halfLabel}`, `Rs. ${fmtMoney(docData.sgstAmount)}`);
    } else {
      addSummaryRow(`IGST${fullLabel}`, `Rs. ${fmtMoney(docData.igstAmount)}`);
    }

    // Total Bar
    y += 2;
    pdf.moveTo(left, y).lineTo(right, y).lineWidth(1.4).strokeColor('#0F172A').stroke();
    y += 7;
    pdf.font('Helvetica-Bold').fontSize(10.5).fillColor('#0F172A');
    pdf.text(isCreditNote ? 'Credit Total' : 'Total', summaryLabelX, y, { width: 110, align: 'right' });
    pdf.text(`Rs. ${fmtMoney(docData.totalAmount)}`, summaryValX, y, { width: 101, align: 'right' });
    y += 19;
    pdf.moveTo(left, y).lineTo(right, y).lineWidth(1.4).strokeColor('#0F172A').stroke();
    y += 8;

    // Amount in Words
    pdf.font('Helvetica').fontSize(8).fillColor('#334155').text('Total amount (in words): ', left, y, {
      width: contentWidth,
      align: 'right',
      continued: true,
    });
    pdf.font('Helvetica-Bold').fillColor('#0F172A').text(amountToInrWords(docData.totalAmount));
    y = pdf.y + 8;

    // Amount Paid / Due
    pdf.moveTo(left, y).lineTo(right, y).lineWidth(0.5).strokeColor('#E2E8F0').stroke();
    y += 7;
    addSummaryRow(
      isCreditNote ? 'Total Credit Value:' : isInvoice ? 'Amount Payable:' : isProforma ? 'Proforma Payable:' : 'Estimated Total:',
      `Rs. ${fmtMoney(docData.totalAmount)}`,
      true
    );
    if ((isInvoice || isProforma) && Number(docData.amountPaid) > 0) {
      addSummaryRow('Amount Paid:', `Rs. ${fmtMoney(docData.amountPaid)}`, false, '#047857');
    }
    addSummaryRow(
      isCreditNote ? 'Net Credit Adjusted:' : isInvoice ? 'Total Amount Due:' : isProforma ? 'Proforma Due:' : 'Quoted Net:',
      `Rs. ${fmtMoney(isInvoice || isProforma ? amountDue : docData.totalAmount)}`,
      true,
      '#0F172A'
    );

    if (y > pdf.page.height - 175) {
      pdf.addPage();
      y = 36;
    } else {
      y += 10;
    }

    // 6. Bottom 3-Column Footer: UPI / Credit Ref | Bank Details | Stamp & Signature
    pdf.moveTo(left, y).lineTo(right, y).lineWidth(0.7).strokeColor('#CBD5E1').stroke();
    y += 12;
    const footerStartY = y;

    // Column 1: UPI QR or Credit Ref
    if (isCreditNote) {
      pdf.font('Helvetica-Bold').fontSize(8.5).fillColor('#0F172A').text('Credit Reference', left, footerStartY);
      pdf.font('Helvetica').fontSize(8).fillColor('#334155').text(`Orig. Invoice: ${docData.referenceDocCode || 'N/A'}`, left, footerStartY + 14, { width: 120 });
      pdf.text(`Reason: ${docData.reason || 'Billing Adjustment'}`, left, footerStartY + 26, { width: 120 });
    } else {
      pdf.font('Helvetica-Bold').fontSize(8.5).fillColor('#0F172A').text('Pay using UPI', left, footerStartY);
      if (qrBuffer) {
        pdf.image(qrBuffer, left, footerStartY + 13, { width: 78, height: 78 });
      }
      pdf.font('Helvetica').fontSize(7.5).fillColor('#475569').text(profile.upiId || '', left, footerStartY + 95, { width: 115 });
    }

    // Column 2: Bank Details
    const bankX = left + 135;
    let bky = footerStartY;
    pdf.font('Helvetica-Bold').fontSize(8.5).fillColor('#0F172A').text('Bank Details', bankX, bky);
    bky += 14;
    const bankRows = [
      ['Bank:', profile.bankName],
      ['Acc. Holder:', profile.accountHolder],
      ['Account #:', profile.accountNumber],
      ['IFSC Code:', profile.ifscCode],
      ['Branch:', profile.branch],
    ];
    for (const [lbl, val] of bankRows) {
      if (!val) continue;
      pdf.font('Helvetica').fontSize(7.8).fillColor('#475569').text(lbl, bankX, bky, { width: 58 });
      pdf.font('Helvetica-Bold').fontSize(7.8).fillColor('#0F172A').text(val, bankX + 60, bky, { width: 145 });
      bky = Math.max(bky + 12, pdf.y + 1.5);
    }

    // Column 3: Company Stamp & Authorized Signatory
    const sigBoxW = 165;
    const sigX = right - sigBoxW;
    pdf.font('Helvetica-Bold').fontSize(8.2).fillColor('#0F172A').text(`For ${profile.companyLegalName}`, sigX, footerStartY, {
      width: sigBoxW,
      align: 'right',
    });

    const imgAreaY = footerStartY + 16;
    if (stampBuffer) {
      try {
        pdf.image(stampBuffer, sigX + 10, imgAreaY, { fit: [64, 52] });
      } catch {
        // Ignore unsupported image bytes cleanly
      }
    }
    if (signatureBuffer) {
      try {
        pdf.image(signatureBuffer, right - 88, imgAreaY + 4, { fit: [84, 44] });
      } catch {
        // Ignore unsupported image bytes cleanly
      }
    }

    const sigLineY = footerStartY + 76;
    pdf.moveTo(right - 135, sigLineY).lineTo(right, sigLineY).lineWidth(0.7).strokeColor('#94A3B8').stroke();
    let sy = sigLineY + 4;
    if (profile.signatoryName) {
      pdf.font('Helvetica-Bold').fontSize(8).fillColor('#0F172A').text(profile.signatoryName, sigX, sy, {
        width: sigBoxW,
        align: 'right',
      });
      sy = pdf.y + 1;
    }
    pdf.font('Helvetica-Bold').fontSize(7.8).fillColor('#334155').text(profile.signatoryDesignation || 'Authorized Signatory', sigX, sy, {
      width: sigBoxW,
      align: 'right',
    });

    y = Math.max(footerStartY + 112, bky + 10);

    // 7. Terms & Notes
    if (docData.terms || docData.notes) {
      if (y > pdf.page.height - 95) {
        pdf.addPage();
        y = 36;
      }
      pdf.moveTo(left, y).lineTo(right, y).lineWidth(0.5).strokeColor('#E2E8F0').stroke();
      y += 10;
      pdf.font('Helvetica-Bold').fontSize(8.5).fillColor('#0F172A').text('Notes & Terms', left, y);
      y = pdf.y + 3;
      pdf.font('Helvetica').fontSize(7.8).fillColor('#334155');
      if (docData.terms) {
        pdf.text(docData.terms, left, y, { width: contentWidth });
        y = pdf.y + 3;
      }
      if (docData.notes) {
        pdf.fillColor('#475569').text(docData.notes, left, y, { width: contentWidth });
      }
    }

    // Bottom Page Footer (No Watermark)
    const bottomY = pdf.page.height - 40;
    pdf.moveTo(left, bottomY - 6).lineTo(right, bottomY - 6).lineWidth(0.5).strokeColor('#E2E8F0').stroke();
    pdf.font('Helvetica').fontSize(7.5).fillColor('#64748B').text(
      `${profile.companyLegalName}${profile.website ? ` · ${profile.website}` : ''}`,
      left,
      bottomY,
      { width: contentWidth / 2 }
    );
    pdf.text('Digitally generated document', left, bottomY, {
      width: contentWidth,
      align: 'right',
    });

    pdf.end();
  });
}
