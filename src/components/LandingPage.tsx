import React, { useEffect, useState } from 'react';
import {
  ArrowRight,
  BarChart3,
  Bot,
  Building2,
  Check,
  FileText,
  Layers,
  Lock,
  PlugZap,
  Presentation,
  ShieldCheck,
  Users,
} from 'lucide-react';
import { SaasPlanOption } from './TrialSignupModal.tsx';

interface PlanRecord extends SaasPlanOption {
  id: number;
  featuresJson: string[];
  isPopular: boolean;
  sortOrder: number;
}

interface LandingPageProps {
  onOpenLogin: () => void;
  onStartTrial: (planSlug?: string) => void;
}

export function LandingPage({ onOpenLogin, onStartTrial }: LandingPageProps) {
  const [plans, setPlans] = useState<PlanRecord[]>([]);
  const [billingCycle, setBillingCycle] = useState<'monthly' | 'annual'>('monthly');

  useEffect(() => {
    fetch('/api/saas/plans')
      .then((r) => (r.ok ? r.json() : Promise.reject(new Error('Failed'))))
      .then((data) => {
        if (Array.isArray(data.plans)) {
          setPlans(data.plans);
        }
      })
      .catch(() => {
        // fallback handled smoothly if server restarts
      });
  }, []);

  return (
    <div className="min-h-screen bg-white text-slate-900">
      {/* 3-Zone Top Bar */}
      <header className="sticky top-0 z-40 bg-white/95 backdrop-blur-sm border-b border-slate-200">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 h-16 flex items-center justify-between gap-6">
          <a href="#top" className="flex items-center gap-3 shrink-0">
            <img
              src="/assets/aistudio/ChatGPT_Image_Nov_7__2026__09_57_11_PM_5558636f.png"
              alt="Digitace Tech Solutions"
              className="h-7 w-auto object-contain"
            />
            <span className="font-display font-bold text-sm text-slate-900 border-l border-slate-200 pl-3">
              Digitace CRM
            </span>
          </a>

          <nav className="hidden md:flex items-center gap-8 text-sm font-medium text-slate-600">
            <a href="#platform" className="hover:text-slate-900 transition-colors">
              Platform
            </a>
            <a href="#modules" className="hover:text-slate-900 transition-colors">
              Modules
            </a>
            <a href="#pricing" className="hover:text-slate-900 transition-colors">
              Pricing
            </a>
          </nav>

          <div className="flex items-center gap-3 shrink-0">
            <button
              type="button"
              onClick={onOpenLogin}
              className="px-3.5 py-2 text-sm font-medium text-slate-700 hover:text-slate-900 cursor-pointer"
            >
              Sign In
            </button>
            <button
              type="button"
              onClick={() => onStartTrial('growth')}
              className="px-4 py-2 rounded-lg bg-[#FF4638] hover:bg-[#E5382B] text-white text-sm font-medium transition-colors cursor-pointer"
            >
              Start 1-Month Free Trial
            </button>
          </div>
        </div>
      </header>

      {/* Hero Section */}
      <section id="top" className="pt-14 pb-16 lg:pt-20 lg:pb-24 border-b border-slate-200 bg-slate-50">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8">
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-12 items-center">
            <div className="lg:col-span-6 space-y-6">
              <p className="text-xs font-semibold uppercase tracking-widest text-[#FF4638]">
                Enterprise B2B Revenue & Lead Operating System
              </p>
              <h1 className="font-display text-4xl sm:text-5xl font-bold tracking-tight text-slate-900 leading-[1.1] text-balance">
                Capture every lead. Close deals faster. Bill GST in one workspace.
              </h1>
              <p className="text-base sm:text-lg text-slate-600 leading-relaxed max-w-xl">
                Built by Digitace Tech Solutions for high-velocity sales organizations. Unify Meta Ads, Google Ads, IndiaMART, Justdial, smart employee routing, Gemini AI scoring, and GST tax invoicing—starting with a full 30-day free trial.
              </p>

              <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-3 pt-1">
                <button
                  type="button"
                  onClick={() => onStartTrial('growth')}
                  className="inline-flex items-center justify-center gap-2 px-6 py-3 rounded-lg bg-[#FF4638] hover:bg-[#E5382B] text-white text-sm font-semibold transition-colors cursor-pointer"
                >
                  <span>Start 1-Month Free Trial</span>
                  <ArrowRight className="w-4 h-4" />
                </button>
                <button
                  type="button"
                  onClick={onOpenLogin}
                  className="inline-flex items-center justify-center gap-2 px-6 py-3 rounded-lg border border-slate-300 bg-white hover:bg-slate-100 text-slate-800 text-sm font-medium transition-colors cursor-pointer"
                >
                  <span>Employee Workspace Sign In</span>
                </button>
              </div>

              <div className="flex flex-wrap items-center gap-x-6 gap-y-2 text-xs text-slate-500 pt-2">
                <span className="flex items-center gap-1.5">
                  <Check className="w-3.5 h-3.5 text-emerald-600" />
                  30-day full-feature trial
                </span>
                <span className="flex items-center gap-1.5">
                  <Check className="w-3.5 h-3.5 text-emerald-600" />
                  No credit card required
                </span>
                <span className="flex items-center gap-1.5">
                  <Check className="w-3.5 h-3.5 text-emerald-600" />
                  Isolated PostgreSQL tenant
                </span>
                <a
                  href="/api/saas/demo-deck.pptx"
                  download="Digitace_CRM_Demo_Presentation.pptx"
                  className="inline-flex items-center gap-1.5 text-slate-700 hover:text-[#FF4638] font-medium underline underline-offset-2"
                >
                  <Presentation className="w-3.5 h-3.5 text-[#FF4638]" />
                  <span>Download Demo Deck (PPTX)</span>
                </a>
              </div>
            </div>

            <div className="lg:col-span-6">
              <div className="rounded-xl overflow-hidden border border-slate-200 bg-white shadow-xl">
                <img
                  src="/src/assets/images/saas_hero_workspace_1795085006624.jpg"
                  alt="Digitace CRM Executive Sales Operations Workspace"
                  className="w-full h-auto object-cover aspect-video"
                />
              </div>
            </div>
          </div>

          {/* Clean 4-column enterprise trust strip */}
          <div className="mt-14 pt-8 border-t border-slate-200 grid grid-cols-2 lg:grid-cols-4 gap-8">
            <div>
              <p className="font-display text-2xl font-bold text-slate-900 tabular-nums">30 Days</p>
              <p className="text-xs text-slate-500 mt-1">Unrestricted free enterprise trial</p>
            </div>
            <div>
              <p className="font-display text-2xl font-bold text-slate-900 tabular-nums">8 Roles</p>
              <p className="text-xs text-slate-500 mt-1">Strict Super-Admin employee governance</p>
            </div>
            <div>
              <p className="font-display text-2xl font-bold text-slate-900 tabular-nums">4 Doc Types</p>
              <p className="text-xs text-slate-500 mt-1">Quotation, Proforma, GST Tax Invoice & Credit Note</p>
            </div>
            <div>
              <p className="font-display text-2xl font-bold text-slate-900 tabular-nums">6+ Channels</p>
              <p className="text-xs text-slate-500 mt-1">Meta, Google, LinkedIn, IndiaMART, Justdial & Web API</p>
            </div>
          </div>
        </div>
      </section>

      {/* Platform Architecture Split */}
      <section id="platform" className="py-20 border-b border-slate-200">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 grid grid-cols-1 lg:grid-cols-12 gap-12 items-center">
          <div className="lg:col-span-5">
            <div className="rounded-xl overflow-hidden border border-slate-200 shadow-lg">
              <img
                src="/src/assets/images/saas_enterprise_team_1795085006511.jpg"
                alt="Enterprise revenue team collaborating with Digitace CRM"
                className="w-full h-auto object-cover aspect-[4/3]"
              />
            </div>
          </div>
          <div className="lg:col-span-7 space-y-6">
            <p className="text-xs font-semibold uppercase tracking-widest text-[#FF4638]">
              Built for Multi-Team Accountability
            </p>
            <h2 className="font-display text-3xl font-bold text-slate-900 leading-tight">
              Every customer workspace runs in complete database isolation with Super Admin security.
            </h2>
            <p className="text-sm sm:text-base text-slate-600 leading-relaxed">
              Unlike open sign-up tools where unverified accounts leak pipeline data, Digitace CRM locks employee provisioning strictly to your organization’s Super Admin—while giving managers real-time SLA follow-up alerts and deal forecasting.
            </p>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-5 pt-2">
              <div className="p-4 rounded-lg border border-slate-200 bg-slate-50/70">
                <div className="flex items-center gap-2 font-display font-semibold text-sm text-slate-900">
                  <Lock className="w-4 h-4 text-[#FF4638]" />
                  <span>Zero Unapproved Logins</span>
                </div>
                <p className="text-xs text-slate-600 mt-1.5 leading-relaxed">
                  Only employee credentials explicitly provisioned by your Super Admin can authenticate into your CRM workspace.
                </p>
              </div>
              <div className="p-4 rounded-lg border border-slate-200 bg-slate-50/70">
                <div className="flex items-center gap-2 font-display font-semibold text-sm text-slate-900">
                  <ShieldCheck className="w-4 h-4 text-[#FF4638]" />
                  <span>Automated SLA Escalations</span>
                </div>
                <p className="text-xs text-slate-600 mt-1.5 leading-relaxed">
                  Overdue follow-ups automatically escalate to Sales Managers and Team Leaders so high-intent leads never go cold.
                </p>
              </div>
            </div>
          </div>
        </div>
      </section>

      {/* Bento Modules Grid */}
      <section id="modules" className="py-20 bg-slate-50 border-b border-slate-200">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 space-y-12">
          <div className="max-w-2xl">
            <p className="text-xs font-semibold uppercase tracking-widest text-[#FF4638]">
              Complete Revenue Suite
            </p>
            <h2 className="font-display text-3xl font-bold text-slate-900 mt-2">
              Everything required from first enquiry to tax-compliant invoice.
            </h2>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-6">
            <div className="bg-white border border-slate-200 rounded-xl p-6 space-y-3">
              <PlugZap className="w-5 h-5 text-[#FF4638]" />
              <h3 className="font-display font-bold text-base text-slate-900">Omnichannel Lead Capture</h3>
              <p className="text-sm text-slate-600 leading-relaxed">
                Real-time webhooks & API sync for Meta Lead Ads, Google Ads, LinkedIn, IndiaMART, Justdial, and your website forms with instant deduplication.
              </p>
            </div>

            <div className="bg-white border border-slate-200 rounded-xl p-6 space-y-3">
              <Users className="w-5 h-5 text-[#FF4638]" />
              <h3 className="font-display font-bold text-base text-slate-900">Automated Lead Distribution</h3>
              <p className="text-sm text-slate-600 leading-relaxed">
                Route leads dynamically via Round-Robin, Weighted, Service-based, or Location-based rules with per-executive daily caps.
              </p>
            </div>

            <div className="bg-white border border-slate-200 rounded-xl p-6 space-y-3">
              <FileText className="w-5 h-5 text-[#FF4638]" />
              <h3 className="font-display font-bold text-base text-slate-900">GST Billing & Credit Notes</h3>
              <p className="text-sm text-slate-600 leading-relaxed">
                Create branded A4 Quotations, Proforma Invoices, CGST/SGST/IGST Tax Invoices, and Credit Notes without watermarks—plus 1-click Quote-to-Invoice conversion.
              </p>
            </div>

            <div className="bg-white border border-slate-200 rounded-xl p-6 space-y-3">
              <Bot className="w-5 h-5 text-[#FF4638]" />
              <h3 className="font-display font-bold text-base text-slate-900">Gemini AI Sales Intelligence</h3>
              <p className="text-sm text-slate-600 leading-relaxed">
                Score every lead automatically (Hot, Warm, Cold), summarize call history, draft tailored follow-ups, and analyze lost-deal patterns.
              </p>
            </div>

            <div className="bg-white border border-slate-200 rounded-xl p-6 space-y-3">
              <Layers className="w-5 h-5 text-[#FF4638]" />
              <h3 className="font-display font-bold text-base text-slate-900">Visual Pipeline & Excel Sync</h3>
              <p className="text-sm text-slate-600 leading-relaxed">
                Interactive Kanban deal stages with weighted revenue forecasting, bulk Excel/CSV import validation, and one-click filtered exports.
              </p>
            </div>

            <div className="bg-white border border-slate-200 rounded-xl p-6 space-y-3">
              <BarChart3 className="w-5 h-5 text-[#FF4638]" />
              <h3 className="font-display font-bold text-base text-slate-900">Executive Performance Analytics</h3>
              <p className="text-sm text-slate-600 leading-relaxed">
                Track source ROI, conversion trends, target vs achieved revenue per rep, and full immutable audit logs across your workspace.
              </p>
            </div>
          </div>
        </div>
      </section>

      {/* Enterprise SaaS Pricing Section */}
      <section id="pricing" className="py-20 bg-white border-b border-slate-200">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 space-y-10">
          <div className="flex flex-col md:flex-row md:items-end justify-between gap-6">
            <div>
              <p className="text-xs font-semibold uppercase tracking-widest text-[#FF4638]">
                Transparent Enterprise Pricing
              </p>
              <h2 className="font-display text-3xl font-bold text-slate-900 mt-2">
                Start free for 1 full month. Upgrade when your team scales.
              </h2>
              <p className="text-sm text-slate-600 mt-2">
                Every tier includes a full 30-day free trial with instant workspace provisioning. GST tax invoice provided on activation.
              </p>
            </div>

            {/* Monthly / Annual Billing Toggle */}
            <div className="inline-flex items-center p-1 rounded-lg border border-slate-200 bg-slate-100 self-start">
              <button
                type="button"
                onClick={() => setBillingCycle('monthly')}
                className={`px-4 py-1.5 rounded-md text-xs font-semibold transition-colors cursor-pointer ${
                  billingCycle === 'monthly' ? 'bg-white text-slate-900 shadow-xs' : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                Monthly
              </button>
              <button
                type="button"
                onClick={() => setBillingCycle('annual')}
                className={`px-4 py-1.5 rounded-md text-xs font-semibold transition-colors cursor-pointer ${
                  billingCycle === 'annual' ? 'bg-white text-slate-900 shadow-xs' : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                Annual (Save 20%)
              </button>
            </div>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-4 gap-5 items-stretch">
            {plans.map((plan) => {
              const isCustom = plan.monthlyPriceInr <= 0 || plan.slug === 'enterprise';
              const price =
                billingCycle === 'annual' ? plan.annualMonthlyPriceInr : plan.monthlyPriceInr;
              const badgeLabel = plan.isPopular
                ? 'Most recommended'
                : plan.slug === 'business'
                  ? 'For established businesses'
                  : null;
              return (
                <div
                  key={plan.slug}
                  className={`flex flex-col justify-between rounded-xl p-6 border ${
                    plan.isPopular
                      ? 'border-slate-900 bg-slate-900 text-white shadow-xl'
                      : 'border-slate-200 bg-white text-slate-900'
                  }`}
                >
                  <div className="space-y-4">
                    <div className="space-y-1">
                      <div className="min-h-[18px]">
                        {badgeLabel && (
                          <p
                            className={`text-[11px] font-semibold uppercase tracking-wider ${
                              plan.isPopular ? 'text-[#FF4638]' : 'text-slate-500'
                            }`}
                          >
                            {badgeLabel}
                          </p>
                        )}
                      </div>
                      <h3 className="font-display text-xl font-bold">{plan.name}</h3>
                      <p className={`text-xs ${plan.isPopular ? 'text-slate-300' : 'text-slate-500'}`}>
                        {plan.tagline}
                      </p>
                    </div>

                    <div className="pt-3 border-t border-current/10">
                      {isCustom ? (
                        <div className="flex items-baseline gap-1.5 min-h-[40px]">
                          <span className="font-display text-2xl font-bold">Custom Pricing</span>
                        </div>
                      ) : (
                        <div className="flex items-baseline gap-1.5 min-h-[40px]">
                          <span className="font-display text-3xl font-bold tabular-nums">
                            ₹{price.toLocaleString('en-IN')}
                          </span>
                          <span className={`text-xs ${plan.isPopular ? 'text-slate-300' : 'text-slate-500'}`}>
                            / month + GST
                          </span>
                        </div>
                      )}
                      <p className={`text-xs mt-1.5 font-medium ${plan.isPopular ? 'text-emerald-300' : 'text-emerald-700'}`}>
                        {plan.trialDays}-day free trial · Cancel anytime
                      </p>
                    </div>

                    <ul className="space-y-2 pt-3 border-t border-current/10 text-xs sm:text-sm">
                      {plan.featuresJson.map((feat) => (
                        <li key={feat} className="flex items-start gap-2">
                          <Check className="w-4 h-4 text-[#FF4638] shrink-0 mt-0.5" />
                          <span className={plan.isPopular ? 'text-slate-200' : 'text-slate-700'}>{feat}</span>
                        </li>
                      ))}
                    </ul>
                  </div>

                  <button
                    type="button"
                    onClick={() => onStartTrial(plan.slug)}
                    className={`mt-7 w-full py-2.5 px-4 rounded-lg text-sm font-semibold transition-colors cursor-pointer ${
                      plan.isPopular
                        ? 'bg-[#FF4638] hover:bg-[#E5382B] text-white'
                        : 'bg-slate-900 hover:bg-slate-800 text-white'
                    }`}
                  >
                    {isCustom ? 'Start 30-Day Trial / Contact Sales' : `Start ${plan.trialDays}-Day Free Trial`}
                  </button>
                </div>
              );
            })}
          </div>
        </div>
      </section>

      {/* Quiet Enterprise Footer */}
      <footer className="bg-slate-950 text-slate-400 py-12">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 flex flex-col sm:flex-row items-start sm:items-center justify-between gap-6">
          <div className="flex items-center gap-3">
            <div className="bg-white rounded-md px-2.5 py-1">
              <img
                src="/assets/aistudio/ChatGPT_Image_Nov_7__2026__09_57_11_PM_5558636f.png"
                alt="Digitace Tech Solutions"
                className="h-5 w-auto object-contain"
              />
            </div>
            <div className="text-xs">
              <p className="font-semibold text-white">Digitace Tech Solutions Pvt. Ltd.</p>
              <p className="text-slate-400">Enterprise CRM & Lead Management Platform</p>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-6 text-xs">
            <span className="flex items-center gap-1.5">
              <Building2 className="w-3.5 h-3.5" />
              www.digitacetechsolutions.com
            </span>
            <button
              type="button"
              onClick={() => onStartTrial('growth')}
              className="text-[#FF4638] hover:underline font-medium cursor-pointer"
            >
              Start 1-Month Free Trial
            </button>
          </div>
        </div>
      </footer>
    </div>
  );
}
