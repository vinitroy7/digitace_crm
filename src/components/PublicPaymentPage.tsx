import React, { useCallback, useEffect, useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  CreditCard,
  Lock,
  Printer,
  ShieldCheck,
} from 'lucide-react';
import { openRazorpayCheckout } from '../lib/razorpayCheckout.ts';

interface PublicPayData {
  paymentLink: {
    token: string;
    title: string;
    customerName: string;
    customerEmail: string | null;
    customerPhone: string | null;
    amountInr: number;
    currency: string;
    status: string;
    expiresAt: string | null;
    paidAt: string | null;
  };
  seller: {
    companyName: string;
    gstin: string;
    address: string;
    email: string;
    phone: string;
    upiId: string;
  };
  document: {
    docCode: string;
    docType: string;
    issueDate: string;
    dueDate: string | null;
    status: string;
    customerName: string;
    companyName: string | null;
    billToGstin: string | null;
    taxMode: string;
    taxableAmount: number;
    cgstAmount: number;
    sgstAmount: number;
    igstAmount: number;
    totalAmount: number;
    amountPaid: number;
    amountDue: number;
    items: Array<{
      itemName: string;
      quantity: number;
      rate: number;
      taxPercent: number;
      lineTotal: number;
    }>;
  } | null;
  gateway: {
    configured: boolean;
    keyId: string;
    mode: 'test' | 'live';
    themeColor: string;
    businessDisplayName: string;
  };
  receipt: {
    paymentId: string | null;
    method: string | null;
    paidAt: string | null;
    amountInr: number;
  } | null;
}

export function PublicPaymentPage({ token }: { token: string }) {
  const [data, setData] = useState<PublicPayData | null>(null);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [successMsg, setSuccessMsg] = useState('');

  const loadData = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      const res = await fetch(`/api/payments/public/${encodeURIComponent(token)}`);
      const json = await res.json();
      if (!res.ok) {
        setError(json.error || 'Payment link not found.');
        setData(null);
      } else {
        setData(json);
      }
    } catch {
      setError('Unable to reach payment server.');
    } finally {
      setLoading(false);
    }
  }, [token]);

  useEffect(() => {
    loadData();
  }, [loadData]);

  const handlePayNow = async () => {
    if (!data) return;
    setBusy(true);
    setError('');
    setSuccessMsg('');
    try {
      const orderRes = await fetch(`/api/payments/public/${encodeURIComponent(token)}/order`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
      });
      const orderJson = await orderRes.json();
      if (!orderRes.ok) {
        throw new Error(orderJson.error || 'Unable to start Razorpay checkout.');
      }

      await openRazorpayCheckout({
        key: orderJson.keyId,
        amount: orderJson.amountPaise,
        currency: orderJson.currency || 'INR',
        name: orderJson.businessName || data.seller.companyName,
        description: orderJson.description || data.paymentLink.title,
        order_id: orderJson.orderId,
        prefill: orderJson.prefill,
        theme: { color: orderJson.themeColor || '#FF4638' },
        handler: async (rzpRes) => {
          try {
            const verifyRes = await fetch(`/api/payments/public/${encodeURIComponent(token)}/verify`, {
              method: 'POST',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify(rzpRes),
            });
            const verifyJson = await verifyRes.json();
            if (!verifyRes.ok) {
              throw new Error(verifyJson.error || 'Payment verification failed.');
            }
            setSuccessMsg(`Payment received successfully! Reference ID: ${rzpRes.razorpay_payment_id}`);
            await loadData();
          } catch (vErr: any) {
            setError(vErr?.message || 'Payment verification failed.');
          } finally {
            setBusy(false);
          }
        },
        modal: {
          ondismiss: () => setBusy(false),
        },
      });
    } catch (err: any) {
      setError(err?.message || 'Failed to launch Razorpay Checkout.');
      setBusy(false);
    }
  };

  if (loading) {
    return (
      <div className="min-h-screen bg-slate-50 flex items-center justify-center p-6 text-sm text-slate-500">
        Loading secure invoice payment details...
      </div>
    );
  }

  if (!data) {
    return (
      <div className="min-h-screen bg-slate-50 flex items-center justify-center p-6">
        <div className="max-w-md w-full bg-white border border-slate-200 rounded-2xl p-8 text-center space-y-3">
          <AlertTriangle className="w-10 h-10 text-red-500 mx-auto" />
          <h1 className="font-display text-lg font-bold text-slate-900">Payment Link Unavailable</h1>
          <p className="text-sm text-slate-600">{error || 'This payment link is invalid or has expired.'}</p>
        </div>
      </div>
    );
  }

  const doc = data.document;
  const dueAmount = doc ? doc.amountDue : data.paymentLink.amountInr;
  const isPaid = data.paymentLink.status === 'paid' || (doc && doc.amountDue < 1);
  const isCancelledOrExpired = data.paymentLink.status === 'cancelled' || data.paymentLink.status === 'expired';

  return (
    <div className="min-h-screen bg-slate-100 py-8 px-4 sm:px-6">
      <div className="max-w-2xl mx-auto space-y-4">
        <div className="bg-white border border-slate-200 rounded-2xl overflow-hidden shadow-xs">
          {/* Header */}
          <div className="bg-slate-900 text-white px-6 py-5 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div>
              <p className="text-xs text-slate-400 uppercase tracking-wider">Online Invoice Payment</p>
              <h1 className="font-display text-lg font-bold">{data.seller.companyName}</h1>
              {data.seller.gstin && <p className="text-xs text-slate-300 font-mono">GSTIN: {data.seller.gstin}</p>}
            </div>
            <div className="text-left sm:text-right">
              <span className="inline-flex items-center gap-1.5 text-xs font-medium text-emerald-300">
                <Lock className="w-3.5 h-3.5" /> Secured by Razorpay
              </span>
              {doc && <p className="font-mono text-sm font-bold mt-1">{doc.docCode}</p>}
            </div>
          </div>

          <div className="p-6 space-y-5">
            {successMsg && (
              <div className="p-4 rounded-xl bg-emerald-50 border border-emerald-200 text-emerald-800 text-xs flex items-start gap-2.5">
                <CheckCircle2 className="w-4 h-4 shrink-0 mt-0.5" />
                <div>
                  <p className="font-semibold">Payment Confirmed</p>
                  <p className="mt-0.5">{successMsg}</p>
                </div>
              </div>
            )}

            {error && (
              <div className="p-4 rounded-xl bg-red-50 border border-red-200 text-red-700 text-xs flex items-start gap-2.5">
                <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
                <span>{error}</span>
              </div>
            )}

            {/* Bill To & Amount Card */}
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 bg-slate-50 border border-slate-200 rounded-xl p-4 text-xs">
              <div className="space-y-1">
                <p className="text-slate-500 font-medium">Billed To</p>
                <p className="font-bold text-slate-900 text-sm">{doc?.companyName || doc?.customerName || data.paymentLink.customerName}</p>
                {doc?.billToGstin && <p className="font-mono text-slate-600">GSTIN: {doc.billToGstin}</p>}
                {data.paymentLink.customerEmail && <p className="text-slate-600">{data.paymentLink.customerEmail}</p>}
              </div>
              <div className="sm:text-right space-y-1 tabular-nums">
                <p className="text-slate-500 font-medium">{isPaid ? 'Amount Paid' : 'Payable Balance Due'}</p>
                <p className="font-display text-2xl font-bold text-slate-900">
                  ₹{(isPaid && doc ? doc.totalAmount : dueAmount).toLocaleString('en-IN', { minimumFractionDigits: 2 })}
                </p>
                {doc && (
                  <p className="text-[11px] text-slate-500">
                    Total: ₹{doc.totalAmount.toLocaleString('en-IN', { minimumFractionDigits: 2 })} · Paid: ₹
                    {doc.amountPaid.toLocaleString('en-IN', { minimumFractionDigits: 2 })}
                  </p>
                )}
              </div>
            </div>

            {/* Line Items */}
            {doc && doc.items.length > 0 && (
              <div className="border border-slate-200 rounded-xl overflow-hidden text-xs">
                <table className="w-full text-left">
                  <thead className="bg-slate-50 border-b border-slate-200 text-slate-500">
                    <tr>
                      <th className="py-2.5 px-3 font-medium">Item / Service</th>
                      <th className="py-2.5 px-3 font-medium text-right">Qty</th>
                      <th className="py-2.5 px-3 font-medium text-right">GST</th>
                      <th className="py-2.5 px-3 font-medium text-right">Amount</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {doc.items.map((it, idx) => (
                      <tr key={idx}>
                        <td className="py-2.5 px-3 font-medium text-slate-900">{it.itemName}</td>
                        <td className="py-2.5 px-3 text-right tabular-nums text-slate-600">{it.quantity}</td>
                        <td className="py-2.5 px-3 text-right tabular-nums text-slate-600">{it.taxPercent}%</td>
                        <td className="py-2.5 px-3 text-right font-semibold tabular-nums text-slate-900">
                          ₹{it.lineTotal.toLocaleString('en-IN', { minimumFractionDigits: 2 })}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}

            {/* Payment State */}
            {isPaid ? (
              <div className="p-5 rounded-xl bg-emerald-50 border border-emerald-200 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
                <div className="flex items-start gap-3">
                  <CheckCircle2 className="w-6 h-6 text-emerald-600 shrink-0 mt-0.5" />
                  <div className="text-xs text-emerald-900 space-y-1">
                    <p className="font-bold text-sm">Invoice Paid in Full</p>
                    {data.receipt?.paymentId && (
                      <p className="font-mono">Razorpay Payment ID: {data.receipt.paymentId}</p>
                    )}
                    {data.receipt?.paidAt && (
                      <p className="text-emerald-700">
                        Captured on {new Date(data.receipt.paidAt).toLocaleString()}
                        {data.receipt.method ? ` via ${data.receipt.method.toUpperCase()}` : ''}
                      </p>
                    )}
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => window.print()}
                  className="px-4 py-2 bg-white border border-emerald-300 text-emerald-800 rounded-lg text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer self-start"
                >
                  <Printer className="w-3.5 h-3.5" />
                  Print Receipt
                </button>
              </div>
            ) : isCancelledOrExpired ? (
              <div className="p-4 rounded-xl bg-amber-50 border border-amber-200 text-amber-800 text-xs">
                This payment link is <strong>{data.paymentLink.status}</strong>. Please contact {data.seller.companyName} for a new link.
              </div>
            ) : !data.gateway.configured ? (
              <div className="p-4 rounded-xl bg-amber-50 border border-amber-200 text-amber-900 text-xs space-y-1.5">
                <p className="font-semibold">Online card/UPI gateway is awaiting activation by {data.seller.companyName}.</p>
                {data.seller.upiId && (
                  <p>
                    You can transfer directly to UPI ID: <strong className="font-mono">{data.seller.upiId}</strong>
                  </p>
                )}
              </div>
            ) : (
              <div className="space-y-3">
                <button
                  type="button"
                  disabled={busy}
                  onClick={handlePayNow}
                  className="w-full py-3.5 px-5 rounded-xl bg-[#FF4638] hover:bg-[#E5382B] text-white font-display font-bold text-sm flex items-center justify-center gap-2 cursor-pointer disabled:opacity-60"
                >
                  <CreditCard className="w-4 h-4" />
                  <span>
                    {busy
                      ? 'Opening Razorpay Checkout...'
                      : `Pay ₹${dueAmount.toLocaleString('en-IN', { minimumFractionDigits: 2 })} Online via Razorpay`}
                  </span>
                </button>
                <div className="flex items-center justify-center gap-2 text-[11px] text-slate-500">
                  <ShieldCheck className="w-3.5 h-3.5 text-emerald-600" />
                  <span>
                    Supports UPI, Credit/Debit Cards, NetBanking & Wallets ({data.gateway.mode === 'test' ? 'Test Mode' : 'Live Mode'})
                  </span>
                </div>
              </div>
            )}
          </div>
        </div>

        <p className="text-center text-[11px] text-slate-500">
          Questions? Contact {data.seller.companyName} {data.seller.email ? `· ${data.seller.email}` : ''}{' '}
          {data.seller.phone ? `· ${data.seller.phone}` : ''}
        </p>
      </div>
    </div>
  );
}
