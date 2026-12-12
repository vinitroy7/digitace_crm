import React, { useCallback, useEffect, useState } from 'react';
import {
  AlertTriangle,
  Building2,
  Check,
  CheckCircle2,
  CreditCard,
  Lock,
  ShieldCheck,
  Users,
} from 'lucide-react';
import { useAuth } from '../context/AuthContext.tsx';
import { openRazorpayCheckout } from '../lib/razorpayCheckout.ts';

interface PlanRow {
  id: number;
  slug: string;
  name: string;
  tagline: string;
  monthlyPriceInr: number;
  annualMonthlyPriceInr: number;
  trialDays: number;
  maxUsers: number;
  maxLeadsPerMonth: number;
  featuresJson: string[];
  isPopular: boolean;
}

interface SaasInvoiceRow {
  id: number;
  invoiceNumber: string;
  planSlug: string;
  billingCycle: string;
  amountInr: string;
  gstAmountInr: string;
  totalAmountInr: string;
  status: string;
  periodStart: string;
  periodEnd: string;
  paymentMethod: string;
  paymentReference: string | null;
  notes: string | null;
  createdAt: string;
}

interface PlatformTenantRow {
  id: number;
  tenantCode: string;
  companyName: string;
  slug: string;
  billingEmail: string;
  planSlug: string;
  billingCycle: string;
  subscriptionStatus: string;
  daysRemaining: number;
  activeUserCount: number;
  leadCount: number;
  mrrInr: number;
  isPlatformOwner: boolean;
  createdAt: string;
}

export function SubscriptionView() {
  const { user, apiFetch, refreshProfile } = useAuth();
  const [loading, setLoading] = useState(true);
  const [plans, setPlans] = useState<PlanRow[]>([]);
  const [invoices, setInvoices] = useState<SaasInvoiceRow[]>([]);
  const [usage, setUsage] = useState({
    activeUsers: 0,
    totalUsers: 0,
    maxUsers: 25,
    leadsThisMonth: 0,
    totalLeads: 0,
    maxLeadsPerMonth: 25000,
  });

  const [billingCycle, setBillingCycle] = useState<'monthly' | 'annual'>(
    user?.tenant?.billingCycle === 'annual' ? 'annual' : 'monthly'
  );
  const [selectedPlanSlug, setSelectedPlanSlug] = useState(user?.tenant?.planSlug || 'growth');
  const [gstin, setGstin] = useState('');
  const [billingEmail, setBillingEmail] = useState(user?.email || '');
  const [paymentMethod, setPaymentMethod] = useState('upi_corporate_transfer');
  const [paymentRef, setPaymentRef] = useState('');
  const [actionMsg, setActionMsg] = useState('');
  const [actionError, setActionError] = useState('');
  const [busy, setBusy] = useState(false);
  const [saasGateway, setSaasGateway] = useState<{
    configured: boolean;
    keyId: string;
    mode: string;
    businessName: string;
    themeColor: string;
  } | null>(null);
  const [showManualFallback, setShowManualFallback] = useState(false);

  // Platform Owner SaaS Console state
  const [platformTenants, setPlatformTenants] = useState<PlatformTenantRow[]>([]);
  const [platformSummary, setPlatformSummary] = useState<{
    totalTenants: number;
    trialingTenants: number;
    activeTenants: number;
    expiredTenants: number;
    estimatedMrrInr: number;
  } | null>(null);

  const isPlatformSuperAdmin = Boolean(user?.tenant?.isPlatformOwner && user?.roleSlug === 'super_admin');
  const canManageSubscription = user?.roleSlug === 'super_admin' || user?.roleSlug === 'admin';

  const loadSubscription = useCallback(async () => {
    setLoading(true);
    try {
      const [res, gwRes] = await Promise.all([
        apiFetch('/api/saas/subscription'),
        apiFetch('/api/payments/saas/status'),
      ]);
      if (res.ok) {
        const data = await res.json();
        setPlans(data.plans || []);
        setInvoices(data.invoices || []);
        if (data.usage) setUsage(data.usage);
        if (data.tenant?.planSlug) setSelectedPlanSlug(data.tenant.planSlug);
      }
      if (gwRes.ok) {
        setSaasGateway(await gwRes.json());
      }

      if (isPlatformSuperAdmin) {
        const pRes = await apiFetch('/api/saas/platform/tenants');
        if (pRes.ok) {
          const pData = await pRes.json();
          setPlatformTenants(pData.tenants || []);
          setPlatformSummary(pData.summary || null);
        }
      }
    } finally {
      setLoading(false);
    }
  }, [apiFetch, isPlatformSuperAdmin]);

  useEffect(() => {
    loadSubscription();
  }, [loadSubscription]);

  const handleSwitchPlan = async (planSlug: string) => {
    setActionError('');
    setActionMsg('');
    setBusy(true);
    try {
      const res = await apiFetch('/api/saas/subscription/switch-plan', {
        method: 'POST',
        body: JSON.stringify({ planSlug, billingCycle }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Failed to switch plan');
      setSelectedPlanSlug(planSlug);
      await refreshProfile();
      await loadSubscription();
      setActionMsg(`Workspace plan updated to ${planSlug.toUpperCase()} (${billingCycle}).`);
    } catch (err: any) {
      setActionError(err.message || 'Unable to switch plan.');
    } finally {
      setBusy(false);
    }
  };

  const handlePaySaasOnline = async () => {
    setActionError('');
    setActionMsg('');
    setBusy(true);
    try {
      const orderRes = await apiFetch('/api/payments/saas/create-order', {
        method: 'POST',
        body: JSON.stringify({
          planSlug: selectedPlanSlug,
          billingCycle,
          gstin: gstin || undefined,
          billingEmail: billingEmail || undefined,
        }),
      });
      const order = await orderRes.json();
      if (!orderRes.ok) {
        throw new Error(order.error || 'Failed to initiate Razorpay checkout.');
      }

      await openRazorpayCheckout({
        key: order.keyId,
        amount: order.amountPaise,
        currency: order.currency,
        name: order.businessName,
        description: order.description,
        order_id: order.orderId,
        prefill: order.prefill,
        theme: { color: order.themeColor || '#FF4638' },
        handler: async (checkoutResult) => {
          try {
            const verifyRes = await apiFetch('/api/payments/saas/verify', {
              method: 'POST',
              body: JSON.stringify(checkoutResult),
            });
            const verifyData = await verifyRes.json();
            if (!verifyRes.ok) {
              throw new Error(verifyData.error || 'Payment verification failed.');
            }

            await refreshProfile();
            await loadSubscription();
            setActionMsg(
              `Online payment captured! Subscription activated and GST Tax Invoice ${verifyData.invoice?.invoiceNumber || ''} issued.`
            );
          } catch (vErr: any) {
            setActionError(vErr?.message || 'Payment verification failed.');
          } finally {
            setBusy(false);
          }
        },
        modal: {
          ondismiss: () => setBusy(false),
        },
      });
    } catch (err: any) {
      setActionError(err?.message || 'Online payment could not be completed.');
      setBusy(false);
    }
  };

  const handleActivatePaid = async (e: React.FormEvent) => {
    e.preventDefault();
    setActionError('');
    setActionMsg('');
    setBusy(true);
    try {
      const res = await apiFetch('/api/saas/subscription/activate', {
        method: 'POST',
        body: JSON.stringify({
          planSlug: selectedPlanSlug,
          billingCycle,
          paymentMethod,
          paymentReference: paymentRef,
          gstin: gstin || undefined,
          billingEmail: billingEmail || undefined,
        }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Activation failed');
      await refreshProfile();
      await loadSubscription();
      setPaymentRef('');
      setActionMsg(
        `Enterprise subscription activated! GST Tax Invoice ${data.invoice?.invoiceNumber || ''} issued.`
      );
    } catch (err: any) {
      setActionError(err.message || 'Failed to activate subscription.');
    } finally {
      setBusy(false);
    }
  };

  const handlePlatformTenantAction = async (
    tenantId: number,
    payload: { subscriptionStatus?: string; extendTrialDays?: number }
  ) => {
    setActionError('');
    setActionMsg('');
    const res = await apiFetch(`/api/saas/platform/tenants/${tenantId}`, {
      method: 'PATCH',
      body: JSON.stringify(payload),
    });
    const data = await res.json();
    if (!res.ok) {
      setActionError(data.error || 'Failed to update customer workspace');
      return;
    }
    setActionMsg(`Updated customer organization ${data.tenant?.companyName || ''}.`);
    loadSubscription();
  };

  if (loading || !user) {
    return <div className="p-6 text-sm text-slate-500">Loading subscription & plan details...</div>;
  }

  const t = user.tenant;
  const activePlan = plans.find((p) => p.slug === selectedPlanSlug) || plans[0];
  const baseAmt = activePlan
    ? billingCycle === 'annual'
      ? activePlan.annualMonthlyPriceInr * 12
      : activePlan.monthlyPriceInr
    : 0;
  const gstAmt = Math.round(baseAmt * 0.18);
  const totalAmt = baseAmt + gstAmt;

  const seatPct = usage.maxUsers > 0 ? Math.min(100, Math.round((usage.activeUsers / usage.maxUsers) * 100)) : 12;
  const leadPct =
    usage.maxLeadsPerMonth > 0
      ? Math.min(100, Math.round((usage.leadsThisMonth / usage.maxLeadsPerMonth) * 100))
      : 8;

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <h1 className="font-display text-2xl font-bold text-slate-900">Subscription & Plan</h1>
          <p className="text-sm text-slate-500 mt-0.5">
            Organization <span className="font-semibold text-slate-700">{t.companyName}</span> ({t.tenantCode})
          </p>
        </div>

        <div className="inline-flex items-center p-1 rounded-lg border border-slate-200 bg-slate-100 self-start">
          <button
            type="button"
            onClick={() => setBillingCycle('monthly')}
            className={`px-3.5 py-1.5 rounded-md text-xs font-semibold cursor-pointer ${
              billingCycle === 'monthly' ? 'bg-white text-slate-900 shadow-xs' : 'text-slate-600'
            }`}
          >
            Monthly
          </button>
          <button
            type="button"
            onClick={() => setBillingCycle('annual')}
            className={`px-3.5 py-1.5 rounded-md text-xs font-semibold cursor-pointer ${
              billingCycle === 'annual' ? 'bg-white text-slate-900 shadow-xs' : 'text-slate-600'
            }`}
          >
            Annual (20% Off)
          </button>
        </div>
      </div>

      {actionMsg && (
        <div className="p-3.5 rounded-lg bg-emerald-50 border border-emerald-200 text-sm text-emerald-800 flex items-center gap-2">
          <CheckCircle2 className="w-4 h-4 shrink-0" />
          <span>{actionMsg}</span>
        </div>
      )}

      {actionError && (
        <div className="p-3.5 rounded-lg bg-red-50 border border-red-200 text-sm text-red-700 flex items-center gap-2">
          <AlertTriangle className="w-4 h-4 shrink-0" />
          <span>{actionError}</span>
        </div>
      )}

      {/* Workspace Status & Usage Summary */}
      <div className="grid grid-cols-1 lg:grid-cols-3 gap-4">
        <div className="bg-white border border-slate-200 rounded-xl p-5 space-y-2">
          <div className="flex items-center justify-between">
            <span className="text-xs font-medium text-slate-500">Current Subscription</span>
            <span
              className={`text-xs font-semibold uppercase tracking-wide ${
                t.isTrialExpired
                  ? 'text-red-600'
                  : t.subscriptionStatus === 'active'
                    ? 'text-emerald-700'
                    : 'text-amber-700'
              }`}
            >
              {t.isPlatformOwner ? 'Platform Owner' : t.subscriptionStatus}
            </span>
          </div>
          <p className="font-display text-2xl font-bold text-slate-900 capitalize">{t.planSlug} Plan</p>
          <p className="text-xs text-slate-600 tabular-nums">
            {t.isPlatformOwner
              ? 'Full unrestricted internal Digitace Tech Solutions workspace.'
              : t.isTrialExpired
                ? 'Your 30-day free trial has ended. Activate a plan below to unlock CRM edits.'
                : `${t.daysRemaining} days remaining (${t.subscriptionStatus === 'active' ? 'current period' : '1-month free trial'} ends ${new Date(
                    t.subscriptionStatus === 'active' && t.currentPeriodEnd ? t.currentPeriodEnd : t.trialEndsAt
                  ).toLocaleDateString()})`}
          </p>
        </div>

        <div className="bg-white border border-slate-200 rounded-xl p-5 space-y-3">
          <div className="flex items-center justify-between text-xs">
            <span className="font-medium text-slate-500 flex items-center gap-1.5">
              <Users className="w-3.5 h-3.5 text-slate-400" />
              Active Team Seats
            </span>
            <span className="font-semibold text-slate-900 tabular-nums">
              {usage.activeUsers} / {usage.maxUsers < 0 ? 'Unlimited' : usage.maxUsers}
            </span>
          </div>
          <div className="h-2 rounded-full bg-slate-100 overflow-hidden">
            <div className="h-full bg-slate-900 rounded-full" style={{ width: `${seatPct}%` }} />
          </div>
          <p className="text-[11px] text-slate-500">
            Total provisioned employees (including inactive): {usage.totalUsers}
          </p>
        </div>

        <div className="bg-white border border-slate-200 rounded-xl p-5 space-y-3">
          <div className="flex items-center justify-between text-xs">
            <span className="font-medium text-slate-500 flex items-center gap-1.5">
              <Building2 className="w-3.5 h-3.5 text-slate-400" />
              Monthly Lead Capture Quota
            </span>
            <span className="font-semibold text-slate-900 tabular-nums">
              {usage.leadsThisMonth.toLocaleString('en-IN')} /{' '}
              {usage.maxLeadsPerMonth < 0 ? 'Unlimited' : usage.maxLeadsPerMonth.toLocaleString('en-IN')}
            </span>
          </div>
          <div className="h-2 rounded-full bg-slate-100 overflow-hidden">
            <div className="h-full bg-[#FF4638] rounded-full" style={{ width: `${leadPct}%` }} />
          </div>
          <p className="text-[11px] text-slate-500 tabular-nums">
            Total all-time workspace leads: {usage.totalLeads.toLocaleString('en-IN')}
          </p>
        </div>
      </div>

      {/* Plan Comparison & Switcher */}
      <div className="bg-white border border-slate-200 rounded-xl p-6 space-y-5">
        <div>
          <h2 className="font-display text-base font-bold text-slate-900">Choose or Switch Enterprise Plan</h2>
          <p className="text-xs text-slate-500 mt-0.5">
            Switch freely during your 30-day free trial or upgrade seat & monthly lead limits anytime.
          </p>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-4 gap-4">
          {plans.map((p) => {
            const isCurrent = t.planSlug === p.slug;
            const isSelected = selectedPlanSlug === p.slug;
            const isCustom = p.monthlyPriceInr <= 0 || p.slug === 'enterprise';
            const unitPrice = billingCycle === 'annual' ? p.annualMonthlyPriceInr : p.monthlyPriceInr;
            return (
              <div
                key={p.slug}
                onClick={() => setSelectedPlanSlug(p.slug)}
                className={`p-5 rounded-xl border transition-colors cursor-pointer flex flex-col justify-between ${
                  isSelected
                    ? 'border-[#FF4638] bg-[#FF4638]/5'
                    : 'border-slate-200 bg-white hover:border-slate-300'
                }`}
              >
                <div className="space-y-3">
                  <div className="flex items-center justify-between">
                    <h3 className="font-display font-bold text-base text-slate-900">{p.name}</h3>
                    {isCurrent && (
                      <span className="text-[11px] font-semibold text-emerald-700">Current Tier</span>
                    )}
                  </div>
                  <p className="text-xs text-slate-500">{p.tagline}</p>
                  {isCustom ? (
                    <p className="font-display text-xl font-bold text-slate-900">Custom Pricing</p>
                  ) : (
                    <p className="font-display text-2xl font-bold text-slate-900 tabular-nums">
                      ₹{unitPrice.toLocaleString('en-IN')}
                      <span className="text-xs font-normal text-slate-500"> / mo + GST</span>
                    </p>
                  )}
                  <ul className="space-y-1.5 text-xs text-slate-700 pt-2 border-t border-slate-200/80">
                    {p.featuresJson.map((f) => (
                      <li key={f} className="flex items-start gap-2">
                        <Check className="w-3.5 h-3.5 text-[#FF4638] shrink-0 mt-0.5" />
                        <span>{f}</span>
                      </li>
                    ))}
                  </ul>
                </div>

                {canManageSubscription && !t.isPlatformOwner && (
                  <button
                    type="button"
                    disabled={busy || (isCurrent && t.billingCycle === billingCycle)}
                    onClick={(e) => {
                      e.stopPropagation();
                      handleSwitchPlan(p.slug);
                    }}
                    className={`mt-4 w-full py-2 px-3 rounded-lg text-xs font-semibold transition-colors cursor-pointer disabled:opacity-50 ${
                      isCurrent
                        ? 'bg-slate-200 text-slate-700'
                        : 'bg-slate-900 hover:bg-slate-800 text-white'
                    }`}
                  >
                    {isCurrent ? 'Selected on Trial / Plan' : `Switch to ${p.name}`}
                  </button>
                )}
              </div>
            );
          })}
        </div>
      </div>

      {/* Paid Enterprise License Activation (Non-Platform Owner Tenants) */}
      {canManageSubscription && !t.isPlatformOwner && activePlan && (
        activePlan.monthlyPriceInr <= 0 ? (
          <div className="bg-white border border-slate-200 rounded-xl p-6 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
            <div className="space-y-1">
              <h2 className="font-display text-base font-bold text-slate-900 flex items-center gap-2">
                <CreditCard className="w-4 h-4 text-[#FF4638]" />
                <span>Enterprise Custom Licensing</span>
              </h2>
              <p className="text-xs text-slate-600">
                Enterprise plans include custom workflows, dedicated onboarding, and custom API integrations with tailored annual/monthly agreements.
              </p>
              <p className="text-xs font-medium text-slate-800">
                Contact Digitace Tech Solutions: +91 92056 00434 · sales@digitacetechsolutions.com
              </p>
            </div>
            <button
              type="button"
              onClick={() => handleSwitchPlan('business')}
              className="px-4 py-2 rounded-lg bg-slate-900 hover:bg-slate-800 text-white text-xs font-semibold shrink-0 cursor-pointer"
            >
              Or Activate Business (₹3,999/mo)
            </button>
          </div>
        ) : (
        <form onSubmit={handleActivatePaid} className="bg-white border border-slate-200 rounded-xl p-6 space-y-5">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 border-b border-slate-100 pb-4">
            <div>
              <h2 className="font-display text-base font-bold text-slate-900 flex items-center gap-2">
                <CreditCard className="w-4 h-4 text-[#FF4638]" />
                <span>Activate Paid License & Generate GST Tax Invoice</span>
              </h2>
              <p className="text-xs text-slate-500 mt-0.5">
                Selected: {activePlan.name} ({billingCycle === 'annual' ? 'Annual 12 Months' : 'Monthly 30 Days'})
              </p>
            </div>
            <div className="text-right tabular-nums">
              <p className="text-xs text-slate-500">
                Base: ₹{baseAmt.toLocaleString('en-IN')} + 18% GST: ₹{gstAmt.toLocaleString('en-IN')}
              </p>
              <p className="font-display text-xl font-bold text-slate-900">
                Total: ₹{totalAmt.toLocaleString('en-IN')}
              </p>
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">Billing Email</label>
              <input
                type="email"
                value={billingEmail}
                onChange={(e) => setBillingEmail(e.target.value)}
                placeholder="accounts@company.com"
                className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">Company GSTIN (for Tax Credit)</label>
              <input
                type="text"
                value={gstin}
                onChange={(e) => setGstin(e.target.value)}
                placeholder="27AABCU9603R1ZM"
                className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg uppercase"
              />
            </div>
          </div>

          {saasGateway?.configured ? (
            <div className="p-4 rounded-xl bg-slate-50 border border-slate-200 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
              <div className="space-y-1">
                <p className="text-xs font-semibold text-slate-900 flex items-center gap-1.5">
                  <Lock className="w-3.5 h-3.5 text-emerald-600" />
                  <span>Instant Online Checkout via Razorpay ({saasGateway.mode.toUpperCase()} Mode)</span>
                </p>
                <p className="text-[11px] text-slate-500">
                  Pay safely using UPI, Corporate Cards, NetBanking, or Wallets. Your GST invoice is generated immediately.
                </p>
              </div>
              <button
                type="button"
                disabled={busy}
                onClick={handlePaySaasOnline}
                className="px-5 py-2.5 rounded-lg bg-[#FF4638] hover:bg-[#E5382B] text-white text-sm font-semibold cursor-pointer disabled:opacity-60 shrink-0"
              >
                {busy
                  ? 'Opening Checkout...'
                  : `Pay ₹${totalAmt.toLocaleString('en-IN')} Online via Razorpay`}
              </button>
            </div>
          ) : (
            <div className="p-3.5 rounded-xl bg-amber-50 border border-amber-200 text-xs text-amber-800">
              Online card/UPI checkout activates automatically once Razorpay API keys are saved under{' '}
              <strong>Online Payments</strong>. You can still record an offline NEFT/UPI transfer below.
            </div>
          )}

          {(!saasGateway?.configured || showManualFallback) && (
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 pt-2 border-t border-slate-100">
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">Offline Payment Method</label>
                <select
                  value={paymentMethod}
                  onChange={(e) => setPaymentMethod(e.target.value)}
                  className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg bg-white"
                >
                  <option value="upi_corporate_transfer">Corporate UPI / NEFT / RTGS</option>
                  <option value="corporate_card">Corporate Credit / Debit Card</option>
                  <option value="netbanking">NetBanking</option>
                </select>
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">UTR / Transaction Reference</label>
                <input
                  type="text"
                  value={paymentRef}
                  onChange={(e) => setPaymentRef(e.target.value)}
                  placeholder="Optional UTR / Order Ref"
                  className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg"
                />
              </div>
            </div>
          )}

          <div className="flex flex-wrap items-center justify-between gap-3">
            {saasGateway?.configured ? (
              <button
                type="button"
                onClick={() => setShowManualFallback((v) => !v)}
                className="text-xs font-medium text-slate-500 hover:text-slate-800 underline cursor-pointer"
              >
                {showManualFallback ? 'Hide manual UTR entry' : 'Or record offline UTR / bank transfer manually'}
              </button>
            ) : (
              <span />
            )}
            {(!saasGateway?.configured || showManualFallback) && (
              <button
                type="submit"
                disabled={busy}
                className="px-5 py-2.5 rounded-lg bg-slate-900 hover:bg-slate-800 text-white text-sm font-semibold cursor-pointer disabled:opacity-60"
              >
                {busy ? 'Activating...' : `Record Offline Payment & Activate (₹${totalAmt.toLocaleString('en-IN')})`}
              </button>
            )}
          </div>
        </form>
        )
      )}

      {/* SaaS Billing History */}
      <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
        <div className="px-6 py-4 border-b border-slate-200">
          <h2 className="font-display text-base font-bold text-slate-900">SaaS Billing & Trial Ledger</h2>
        </div>
        <div className="overflow-x-auto">
          <table className="w-full text-left text-xs">
            <thead className="bg-slate-50 border-b border-slate-200 text-slate-500">
              <tr>
                <th className="px-5 py-3 font-semibold">Invoice #</th>
                <th className="px-5 py-3 font-semibold">Plan</th>
                <th className="px-5 py-3 font-semibold">Cycle</th>
                <th className="px-5 py-3 font-semibold">Period</th>
                <th className="px-5 py-3 font-semibold">Status</th>
                <th className="px-5 py-3 font-semibold text-right">Total (INR)</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {invoices.length === 0 ? (
                <tr>
                  <td colSpan={6} className="px-5 py-8 text-center text-slate-400">
                    No SaaS billing entries yet.
                  </td>
                </tr>
              ) : (
                invoices.map((inv) => (
                  <tr key={inv.id} className="hover:bg-slate-50/70">
                    <td className="px-5 py-3 font-mono font-medium text-slate-900">{inv.invoiceNumber}</td>
                    <td className="px-5 py-3 capitalize text-slate-700">{inv.planSlug}</td>
                    <td className="px-5 py-3 capitalize text-slate-600">{inv.billingCycle}</td>
                    <td className="px-5 py-3 text-slate-600 tabular-nums">
                      {new Date(inv.periodStart).toLocaleDateString()} – {new Date(inv.periodEnd).toLocaleDateString()}
                    </td>
                    <td className="px-5 py-3 capitalize font-semibold text-slate-800">{inv.status}</td>
                    <td className="px-5 py-3 text-right font-semibold text-slate-900 tabular-nums">
                      ₹{Number(inv.totalAmountInr).toLocaleString('en-IN')}
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </div>

      {/* Platform Owner SaaS Console */}
      {isPlatformSuperAdmin && platformSummary && (
        <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
          <div className="px-6 py-4 border-b border-slate-200 flex flex-col sm:flex-row sm:items-center justify-between gap-3 bg-slate-900 text-white">
            <div className="flex items-center gap-2.5">
              <ShieldCheck className="w-5 h-5 text-[#FF4638]" />
              <div>
                <h2 className="font-display text-base font-bold">
                  Platform Owner Console — Customer SaaS Organizations
                </h2>
                <p className="text-xs text-slate-300">
                  Manage active customer trials, paid subscriptions, and recurring MRR across all tenants.
                </p>
              </div>
            </div>
            <div className="flex items-center gap-6 text-xs tabular-nums">
              <div>
                <span className="text-slate-400">Organizations</span>
                <p className="font-bold text-sm">{platformSummary.totalTenants}</p>
              </div>
              <div>
                <span className="text-slate-400">Trialing</span>
                <p className="font-bold text-sm text-amber-300">{platformSummary.trialingTenants}</p>
              </div>
              <div>
                <span className="text-slate-400">Paid Active</span>
                <p className="font-bold text-sm text-emerald-300">{platformSummary.activeTenants}</p>
              </div>
              <div>
                <span className="text-slate-400">Est. MRR</span>
                <p className="font-bold text-sm">₹{platformSummary.estimatedMrrInr.toLocaleString('en-IN')}</p>
              </div>
            </div>
          </div>

          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead className="bg-slate-50 border-b border-slate-200 text-slate-500">
                <tr>
                  <th className="px-5 py-3 font-semibold">Tenant</th>
                  <th className="px-5 py-3 font-semibold">Plan</th>
                  <th className="px-5 py-3 font-semibold">Status</th>
                  <th className="px-5 py-3 font-semibold text-right">Users</th>
                  <th className="px-5 py-3 font-semibold text-right">Leads</th>
                  <th className="px-5 py-3 font-semibold text-right">Days Left</th>
                  <th className="px-5 py-3 font-semibold text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {platformTenants.map((pt) => (
                  <tr key={pt.id} className="hover:bg-slate-50">
                    <td className="px-5 py-3">
                      <p className="font-semibold text-slate-900">{pt.companyName}</p>
                      <p className="text-[11px] text-slate-500 font-mono">
                        {pt.tenantCode} · {pt.billingEmail}
                      </p>
                    </td>
                    <td className="px-5 py-3 capitalize font-medium text-slate-800">{pt.planSlug}</td>
                    <td className="px-5 py-3 capitalize font-semibold text-slate-800">
                      {pt.isPlatformOwner ? 'Platform Owner' : pt.subscriptionStatus}
                    </td>
                    <td className="px-5 py-3 text-right tabular-nums">{pt.activeUserCount}</td>
                    <td className="px-5 py-3 text-right tabular-nums">{pt.leadCount}</td>
                    <td className="px-5 py-3 text-right tabular-nums">
                      {pt.isPlatformOwner ? '∞' : `${pt.daysRemaining}d`}
                    </td>
                    <td className="px-5 py-3 text-right">
                      {pt.isPlatformOwner ? (
                        <span className="text-[11px] text-slate-400">Owner Org</span>
                      ) : (
                        <div className="inline-flex items-center gap-1.5">
                          <button
                            type="button"
                            onClick={() => handlePlatformTenantAction(pt.id, { extendTrialDays: 30 })}
                            className="px-2 py-1 rounded border border-slate-300 hover:bg-slate-100 text-[11px] font-medium cursor-pointer"
                          >
                            +30d Trial
                          </button>
                          <button
                            type="button"
                            onClick={() => handlePlatformTenantAction(pt.id, { subscriptionStatus: 'active' })}
                            className="px-2 py-1 rounded border border-emerald-300 text-emerald-700 hover:bg-emerald-50 text-[11px] font-medium cursor-pointer"
                          >
                            Activate
                          </button>
                          <button
                            type="button"
                            onClick={() => handlePlatformTenantAction(pt.id, { subscriptionStatus: 'suspended' })}
                            className="px-2 py-1 rounded border border-red-200 text-red-700 hover:bg-red-50 text-[11px] font-medium cursor-pointer"
                          >
                            Suspend
                          </button>
                        </div>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}
    </div>
  );
}
