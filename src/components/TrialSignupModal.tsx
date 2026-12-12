import React, { useEffect, useState } from 'react';
import { ArrowRight, Building2, Check, Lock, Mail, Phone, ShieldCheck, User, X } from 'lucide-react';
import { useAuth } from '../context/AuthContext.tsx';

export interface SaasPlanOption {
  slug: string;
  name: string;
  tagline: string;
  monthlyPriceInr: number;
  annualMonthlyPriceInr: number;
  trialDays: number;
  maxUsers: number;
  maxLeadsPerMonth: number;
}

interface TrialSignupModalProps {
  open: boolean;
  defaultPlanSlug?: string;
  plans?: SaasPlanOption[];
  onClose: () => void;
  onSwitchToLogin?: () => void;
}

const FALLBACK_PLANS: SaasPlanOption[] = [
  {
    slug: 'starter',
    name: 'Starter',
    tagline: 'For small businesses getting started.',
    monthlyPriceInr: 999,
    annualMonthlyPriceInr: 799,
    trialDays: 30,
    maxUsers: -1,
    maxLeadsPerMonth: -1,
  },
  {
    slug: 'growth',
    name: 'Growth',
    tagline: 'For growing businesses and sales teams.',
    monthlyPriceInr: 1999,
    annualMonthlyPriceInr: 1599,
    trialDays: 30,
    maxUsers: -1,
    maxLeadsPerMonth: -1,
  },
  {
    slug: 'business',
    name: 'Business',
    tagline: 'For businesses managing multiple teams.',
    monthlyPriceInr: 3999,
    annualMonthlyPriceInr: 3199,
    trialDays: 30,
    maxUsers: -1,
    maxLeadsPerMonth: -1,
  },
  {
    slug: 'enterprise',
    name: 'Enterprise',
    tagline: 'For larger organizations.',
    monthlyPriceInr: 0,
    annualMonthlyPriceInr: 0,
    trialDays: 30,
    maxUsers: -1,
    maxLeadsPerMonth: -1,
  },
];

export function TrialSignupModal({
  open,
  defaultPlanSlug = 'growth',
  plans,
  onClose,
  onSwitchToLogin,
}: TrialSignupModalProps) {
  const { startTrial } = useAuth();
  const planOptions = plans && plans.length > 0 ? plans : FALLBACK_PLANS;

  const [selectedPlan, setSelectedPlan] = useState(defaultPlanSlug);
  const [companyName, setCompanyName] = useState('');
  const [fullName, setFullName] = useState('');
  const [email, setEmail] = useState('');
  const [phone, setPhone] = useState('');
  const [industry, setIndustry] = useState('IT & Software Services');
  const [gstin, setGstin] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState('');
  const [submitting, setSubmitting] = useState(false);

  useEffect(() => {
    if (defaultPlanSlug) {
      setSelectedPlan(defaultPlanSlug);
    }
  }, [defaultPlanSlug, open]);

  if (!open) return null;

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    if (password.length < 8) {
      setError('Password must be at least 8 characters.');
      return;
    }
    setSubmitting(true);
    try {
      await startTrial({
        companyName: companyName.trim(),
        fullName: fullName.trim(),
        email: email.trim(),
        phone: phone.trim() || undefined,
        industry: industry.trim() || undefined,
        gstin: gstin.trim() || undefined,
        password,
        planSlug: selectedPlan,
      });
      onClose();
    } catch (err: any) {
      setError(err.message || 'Unable to start trial workspace.');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 bg-slate-950/60 backdrop-blur-xs flex items-center justify-center p-4 overflow-y-auto"
      role="dialog"
      aria-modal="true"
      aria-labelledby="trial-modal-title"
    >
      <div className="bg-white border border-slate-200 rounded-xl shadow-2xl w-full max-w-2xl overflow-hidden my-8">
        <div className="px-6 py-5 border-b border-slate-200 flex items-start justify-between gap-4 bg-slate-50">
          <div>
            <p className="text-[11px] font-semibold uppercase tracking-wider text-[#FF4638]">
              1-Month Free Trial · 30 Days Full Access
            </p>
            <h2 id="trial-modal-title" className="font-display text-xl font-bold text-slate-900 mt-0.5">
              Launch your isolated Digitace CRM workspace
            </h2>
            <p className="text-xs text-slate-500 mt-1">
              You will be provisioned as Organization Super Admin to invite your team, capture leads, and issue GST invoices.
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="p-1.5 text-slate-400 hover:text-slate-700 rounded-lg cursor-pointer"
            aria-label="Close trial signup"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        <form onSubmit={handleSubmit} className="p-6 space-y-5">
          {error && (
            <div className="p-3 rounded-lg bg-red-50 border border-red-200 text-xs text-red-700">
              {error}
            </div>
          )}

          {/* Plan Selector */}
          <div>
            <label className="block text-xs font-semibold text-slate-700 mb-2">
              Choose Trial Plan (₹0 for 30 days)
            </label>
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-2.5">
              {planOptions.map((p) => {
                const active = selectedPlan === p.slug;
                const isCustom = p.monthlyPriceInr <= 0 || p.slug === 'enterprise';
                return (
                  <button
                    key={p.slug}
                    type="button"
                    onClick={() => setSelectedPlan(p.slug)}
                    className={`text-left p-3 rounded-lg border transition-colors cursor-pointer ${
                      active
                        ? 'border-[#FF4638] bg-[#FF4638]/5 ring-1 ring-[#FF4638]'
                        : 'border-slate-200 hover:border-slate-300 bg-white'
                    }`}
                  >
                    <div className="flex items-center justify-between">
                      <span className="font-display text-xs font-bold text-slate-900">{p.name}</span>
                      {active && <Check className="w-3.5 h-3.5 text-[#FF4638]" />}
                    </div>
                    <p className="text-xs font-semibold text-slate-800 mt-1 tabular-nums">
                      {isCustom ? 'Custom Pricing' : `₹${p.monthlyPriceInr.toLocaleString('en-IN')}/mo + GST`}
                    </p>
                    <p className="text-[11px] text-slate-500 mt-0.5 tabular-nums">
                      {p.maxUsers < 0 ? 'Unlimited users' : `Up to ${p.maxUsers} users`}
                    </p>
                  </button>
                );
              })}
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div>
              <label htmlFor="trial-company" className="block text-xs font-medium text-slate-700 mb-1">
                Company / Organization Name *
              </label>
              <div className="relative">
                <Building2 className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
                <input
                  id="trial-company"
                  type="text"
                  required
                  value={companyName}
                  onChange={(e) => setCompanyName(e.target.value)}
                  placeholder="Acme Tech Systems Pvt. Ltd."
                  className="w-full pl-9 pr-3 py-2 text-sm border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-[#FF4638]/20 focus:border-[#FF4638]"
                />
              </div>
            </div>

            <div>
              <label htmlFor="trial-fullname" className="block text-xs font-medium text-slate-700 mb-1">
                Your Full Name (Super Admin) *
              </label>
              <div className="relative">
                <User className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
                <input
                  id="trial-fullname"
                  type="text"
                  required
                  value={fullName}
                  onChange={(e) => setFullName(e.target.value)}
                  placeholder="Rohan Sharma"
                  className="w-full pl-9 pr-3 py-2 text-sm border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-[#FF4638]/20 focus:border-[#FF4638]"
                />
              </div>
            </div>

            <div>
              <label htmlFor="trial-email" className="block text-xs font-medium text-slate-700 mb-1">
                Work Email Address *
              </label>
              <div className="relative">
                <Mail className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
                <input
                  id="trial-email"
                  type="email"
                  required
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  placeholder="rohan@acmetech.in"
                  className="w-full pl-9 pr-3 py-2 text-sm border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-[#FF4638]/20 focus:border-[#FF4638]"
                />
              </div>
            </div>

            <div>
              <label htmlFor="trial-phone" className="block text-xs font-medium text-slate-700 mb-1">
                Phone / WhatsApp Number
              </label>
              <div className="relative">
                <Phone className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
                <input
                  id="trial-phone"
                  type="tel"
                  value={phone}
                  onChange={(e) => setPhone(e.target.value)}
                  placeholder="+91 98765 43210"
                  className="w-full pl-9 pr-3 py-2 text-sm border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-[#FF4638]/20 focus:border-[#FF4638]"
                />
              </div>
            </div>

            <div>
              <label htmlFor="trial-industry" className="block text-xs font-medium text-slate-700 mb-1">
                Industry
              </label>
              <select
                id="trial-industry"
                value={industry}
                onChange={(e) => setIndustry(e.target.value)}
                className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg bg-white focus:outline-none focus:ring-2 focus:ring-[#FF4638]/20 focus:border-[#FF4638]"
              >
                <option>IT & Software Services</option>
                <option>Manufacturing & Industrial</option>
                <option>Real Estate & Infrastructure</option>
                <option>Healthcare & Diagnostics</option>
                <option>EdTech & Training</option>
                <option>Financial Services & BFSI</option>
                <option>Digital Marketing Agency</option>
                <option>Other B2B Enterprise</option>
              </select>
            </div>

            <div>
              <label htmlFor="trial-gstin" className="block text-xs font-medium text-slate-700 mb-1">
                Company GSTIN (Optional)
              </label>
              <input
                id="trial-gstin"
                type="text"
                value={gstin}
                onChange={(e) => setGstin(e.target.value)}
                placeholder="27AABCU9603R1ZM"
                className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg uppercase focus:outline-none focus:ring-2 focus:ring-[#FF4638]/20 focus:border-[#FF4638]"
              />
            </div>
          </div>

          <div>
            <label htmlFor="trial-password" className="block text-xs font-medium text-slate-700 mb-1">
              Workspace Password (minimum 8 characters) *
            </label>
            <div className="relative">
              <Lock className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
              <input
                id="trial-password"
                type="password"
                required
                minLength={8}
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                placeholder="Create a strong password"
                className="w-full pl-9 pr-3 py-2 text-sm border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-[#FF4638]/20 focus:border-[#FF4638]"
              />
            </div>
          </div>

          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pt-2 border-t border-slate-100">
            <div className="flex items-center gap-2 text-[11px] text-slate-500">
              <ShieldCheck className="w-4 h-4 text-emerald-600 shrink-0" />
              <span>No card required · Isolated PostgreSQL tenant · Cancel anytime</span>
            </div>
            <button
              type="submit"
              disabled={submitting}
              className="inline-flex items-center justify-center gap-2 px-5 py-2.5 rounded-lg bg-[#FF4638] hover:bg-[#E5382B] text-white text-sm font-medium transition-colors disabled:opacity-60 cursor-pointer shrink-0"
            >
              <span>{submitting ? 'Provisioning Workspace...' : 'Start 30-Day Free Trial'}</span>
              <ArrowRight className="w-4 h-4" />
            </button>
          </div>

          {onSwitchToLogin && (
            <p className="text-center text-xs text-slate-500">
              Already have a Digitace CRM organization account?{' '}
              <button
                type="button"
                onClick={() => {
                  onClose();
                  onSwitchToLogin();
                }}
                className="text-[#FF4638] font-medium hover:underline cursor-pointer"
              >
                Sign in here
              </button>
            </p>
          )}
        </form>
      </div>
    </div>
  );
}
