import React, { useEffect, useState } from 'react';
import {
  AlertTriangle,
  ArrowRightLeft,
  BarChart3,
  Bell,
  CalendarClock,
  CreditCard,
  FileText,
  Kanban,
  LayoutDashboard,
  LogOut,
  Mail,
  Menu,
  MessageSquare,
  PlugZap,
  Settings,
  Sparkles,
  Users,
  Wallet,
  X,
} from 'lucide-react';
import { AuthProvider, useAuth } from './context/AuthContext.tsx';
import { LandingPage } from './components/LandingPage.tsx';
import { TrialSignupModal, SaasPlanOption } from './components/TrialSignupModal.tsx';
import { SubscriptionView } from './components/SubscriptionView.tsx';
import { LoginView } from './components/LoginView.tsx';
import { DashboardView } from './components/DashboardView.tsx';
import { LeadsView } from './components/LeadsView.tsx';
import { PipelineView } from './components/PipelineView.tsx';
import { BillingPrefill, BillingView } from './components/BillingView.tsx';
import { FollowupsView } from './components/FollowupsView.tsx';
import { IntegrationsView } from './components/IntegrationsView.tsx';
import { ReportsView } from './components/ReportsView.tsx';
import { AiAssistantView } from './components/AiAssistantView.tsx';
import { AdminView } from './components/AdminView.tsx';
import { MigrationView } from './components/MigrationView.tsx';
import { WhatsAppView } from './components/WhatsAppView.tsx';
import { EmailView } from './components/EmailView.tsx';
import { PaymentsView } from './components/PaymentsView.tsx';
import { PublicPaymentPage } from './components/PublicPaymentPage.tsx';

function CrmWorkspace() {
  const { user, loading, logout, apiFetch, hasPermission } = useAuth();
  const [authScreen, setAuthScreen] = useState<'landing' | 'login'>('landing');
  const [trialModalOpen, setTrialModalOpen] = useState(false);
  const [trialDefaultPlan, setTrialDefaultPlan] = useState('growth');
  const [publicPlans, setPublicPlans] = useState<SaasPlanOption[]>([]);

  const [activeTab, setActiveTab] = useState('dashboard');
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const [selectedLeadId, setSelectedLeadId] = useState<number | null>(null);
  const [billingPrefill, setBillingPrefill] = useState<BillingPrefill | null>(null);

  const [notifications, setNotifications] = useState<any[]>([]);
  const [unreadCount, setUnreadCount] = useState(0);
  const [showNotifPanel, setShowNotifPanel] = useState(false);

  useEffect(() => {
    if (!user) {
      fetch('/api/saas/plans')
        .then((r) => (r.ok ? r.json() : null))
        .then((data) => {
          if (data && Array.isArray(data.plans)) {
            setPublicPlans(data.plans);
          }
        })
        .catch(() => {});
    }
  }, [user]);

  const loadNotifications = async () => {
    if (!user) return;
    const res = await apiFetch('/api/admin/notifications');
    if (res.ok) {
      const j = await res.json();
      setNotifications(j.notifications || []);
      setUnreadCount(j.unreadCount || 0);
    }
  };

  useEffect(() => {
    if (user) {
      loadNotifications();
      const timer = setInterval(loadNotifications, 60000);
      return () => clearInterval(timer);
    }
  }, [user?.id]);

  const markNotificationsRead = async (id?: number) => {
    await apiFetch('/api/admin/notifications/read', {
      method: 'POST',
      body: JSON.stringify(id ? { id } : {}),
    });
    loadNotifications();
  };

  if (loading) {
    return (
      <div className="min-h-screen bg-slate-50 flex items-center justify-center">
        <div className="text-center space-y-3">
          <img
            src="/assets/aistudio/ChatGPT_Image_Nov_7__2026__09_57_11_PM_5558636f.png"
            alt="Digitace Tech Solutions"
            className="h-9 w-auto object-contain mx-auto"
          />
          <p className="text-sm text-slate-500">Loading Digitace CRM...</p>
        </div>
      </div>
    );
  }

  const openTrialModal = (planSlug = 'growth') => {
    setTrialDefaultPlan(planSlug);
    setTrialModalOpen(true);
  };

  if (!user) {
    return (
      <>
        {authScreen === 'login' ? (
          <LoginView
            onBackToLanding={() => setAuthScreen('landing')}
            onOpenTrialSignup={() => openTrialModal('growth')}
          />
        ) : (
          <LandingPage
            onOpenLogin={() => setAuthScreen('login')}
            onStartTrial={openTrialModal}
          />
        )}
        <TrialSignupModal
          open={trialModalOpen}
          defaultPlanSlug={trialDefaultPlan}
          plans={publicPlans}
          onClose={() => setTrialModalOpen(false)}
          onSwitchToLogin={() => setAuthScreen('login')}
        />
      </>
    );
  }

  const navItems = [
    { id: 'dashboard', label: 'Dashboard', icon: LayoutDashboard, visible: true },
    { id: 'leads', label: 'Leads', icon: Users, visible: true },
    {
      id: 'migration',
      label: 'CRM Migration',
      icon: ArrowRightLeft,
      visible: hasPermission('leads:import') || user.roleSlug === 'super_admin',
    },
    { id: 'whatsapp', label: 'WhatsApp Messaging', icon: MessageSquare, visible: true },
    { id: 'email', label: 'Email Messaging', icon: Mail, visible: true },
    { id: 'pipeline', label: 'Sales Pipeline', icon: Kanban, visible: hasPermission('pipeline:view') },
    {
      id: 'billing',
      label: 'Billing & Invoices',
      icon: FileText,
      visible: hasPermission('billing:view') || user.roleSlug === 'super_admin',
    },
    {
      id: 'payments',
      label: 'Online Payments',
      icon: Wallet,
      visible:
        hasPermission('billing:view') ||
        hasPermission('integrations:manage') ||
        user.roleSlug === 'super_admin',
    },
    { id: 'followups', label: 'Follow-ups', icon: CalendarClock, visible: true },
    { id: 'reports', label: 'Reports', icon: BarChart3, visible: hasPermission('reports:view') },
    { id: 'integrations', label: 'Integrations', icon: PlugZap, visible: hasPermission('integrations:view') },
    { id: 'ai', label: 'AI Assistant', icon: Sparkles, visible: hasPermission('ai:use') },
    {
      id: 'subscription',
      label: 'Subscription & Plan',
      icon: CreditCard,
      visible: user.roleSlug === 'super_admin' || user.roleSlug === 'admin',
    },
    {
      id: 'admin',
      label: 'Administration',
      icon: Settings,
      visible: hasPermission('users:manage') || hasPermission('settings:manage') || user.roleSlug === 'super_admin',
    },
  ].filter((item) => item.visible);

  const openLeadInModule = (leadId: number) => {
    setSelectedLeadId(leadId);
    setActiveTab('leads');
  };

  const handleCreateBillingFromLead = (
    docType: 'quotation' | 'proforma_invoice' | 'tax_invoice' | 'credit_note',
    leadId: number
  ) => {
    setSelectedLeadId(null);
    setBillingPrefill({ docType, leadId });
    setActiveTab('billing');
  };

  return (
    <div className="min-h-screen bg-slate-50 flex">
      {/* Desktop Sidebar */}
      <aside className="hidden lg:flex lg:w-64 lg:flex-col bg-slate-900 text-slate-200 shrink-0 no-print">
        <div className="h-16 px-4 border-b border-slate-800 flex items-center gap-3">
          <div className="bg-white rounded-lg px-2.5 py-1.5 flex items-center justify-center shrink-0">
            <img
              src="/assets/aistudio/ChatGPT_Image_Nov_7__2026__09_57_11_PM_5558636f.png"
              alt="Digitace Tech Solutions"
              className="h-5 w-auto object-contain"
            />
          </div>
          <div className="min-w-0">
            <p className="font-display font-bold text-xs text-white truncate">{user.tenant.companyName}</p>
            <p className="text-[10px] text-slate-400 truncate capitalize">
              {user.tenant.planSlug} · {user.tenant.isPlatformOwner ? 'Owner Org' : user.tenant.subscriptionStatus}
            </p>
          </div>
        </div>

        <nav className="flex-1 p-3 space-y-1 overflow-y-auto">
          {navItems.map((item) => {
            const Icon = item.icon;
            const active = activeTab === item.id;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => setActiveTab(item.id)}
                className={`w-full flex items-center gap-3 px-3.5 py-2.5 rounded-lg text-xs font-medium transition-colors cursor-pointer ${
                  active
                    ? 'bg-[#FF4638] text-white'
                    : 'text-slate-300 hover:bg-slate-800 hover:text-white'
                }`}
              >
                <Icon className="w-4 h-4 shrink-0" />
                <span className="truncate">{item.label}</span>
              </button>
            );
          })}
        </nav>

        <div className="p-4 border-t border-slate-800 space-y-3">
          {!user.tenant.isPlatformOwner && user.tenant.subscriptionStatus === 'trialing' && (
            <button
              type="button"
              onClick={() => setActiveTab('subscription')}
              className="w-full text-left p-2.5 rounded-lg bg-slate-800 hover:bg-slate-700/80 border border-slate-700 transition-colors cursor-pointer"
            >
              <p className="text-[11px] font-semibold text-white tabular-nums">
                {user.tenant.daysRemaining} days left in Free Trial
              </p>
              <p className="text-[10px] text-slate-400 mt-0.5">Manage plan & upgrade →</p>
            </button>
          )}
          <div className="text-xs">
            <p className="font-semibold text-white truncate">{user.fullName}</p>
            <p className="text-[11px] text-slate-400 truncate">{user.roleName}</p>
          </div>
          <button
            type="button"
            onClick={logout}
            className="w-full flex items-center gap-2 px-3 py-2 text-xs text-slate-300 hover:text-white hover:bg-slate-800 rounded-lg transition-colors cursor-pointer"
          >
            <LogOut className="w-3.5 h-3.5" />
            <span>Sign Out</span>
          </button>
        </div>
      </aside>

      {/* Mobile Drawer */}
      {mobileMenuOpen && (
        <div className="fixed inset-0 z-50 lg:hidden bg-slate-900/60 flex">
          <aside className="w-64 bg-slate-900 text-slate-200 flex flex-col h-full">
            <div className="h-16 px-4 border-b border-slate-800 flex items-center justify-between">
              <div className="bg-white rounded-md px-2 py-1">
                <img
                  src="/assets/aistudio/ChatGPT_Image_Nov_7__2026__09_57_11_PM_5558636f.png"
                  alt="Digitace Tech Solutions"
                  className="h-5 w-auto object-contain"
                />
              </div>
              <button type="button" onClick={() => setMobileMenuOpen(false)} className="text-slate-400">
                <X className="w-5 h-5" />
              </button>
            </div>
            <nav className="flex-1 p-3 space-y-1">
              {navItems.map((item) => {
                const Icon = item.icon;
                return (
                  <button
                    key={item.id}
                    type="button"
                    onClick={() => {
                      setActiveTab(item.id);
                      setMobileMenuOpen(false);
                    }}
                    className={`w-full flex items-center gap-3 px-3.5 py-2.5 rounded-lg text-xs font-medium ${
                      activeTab === item.id ? 'bg-[#FF4638] text-white' : 'text-slate-300'
                    }`}
                  >
                    <Icon className="w-4 h-4" />
                    <span>{item.label}</span>
                  </button>
                );
              })}
            </nav>
            <div className="p-4 border-t border-slate-800">
              <button
                type="button"
                onClick={logout}
                className="w-full flex items-center gap-2 px-3 py-2 text-xs text-slate-300"
              >
                <LogOut className="w-3.5 h-3.5" /> Sign Out
              </button>
            </div>
          </aside>
        </div>
      )}

      {/* Main Content Shell */}
      <div className="flex-1 flex flex-col min-w-0">
        {/* Top Bar */}
        <header className="h-16 bg-white border-b border-slate-200 px-4 sm:px-6 flex items-center justify-between gap-4 no-print">
          <div className="flex items-center gap-3">
            <button
              type="button"
              onClick={() => setMobileMenuOpen(true)}
              className="lg:hidden p-2 text-slate-600 hover:text-slate-900"
            >
              <Menu className="w-5 h-5" />
            </button>
            <div className="text-xs text-slate-500 flex items-center gap-2">
              <span className="font-medium text-slate-900">Digitace CRM</span>
              <span aria-hidden="true">/</span>
              <span className="capitalize">{navItems.find((n) => n.id === activeTab)?.label || activeTab}</span>
            </div>
          </div>

          <div className="flex items-center gap-3 relative">
            <button
              type="button"
              onClick={() => {
                setShowNotifPanel((v) => !v);
                loadNotifications();
              }}
              className="relative p-2 text-slate-600 hover:text-slate-900 border border-slate-200 rounded-lg cursor-pointer"
              aria-label="Notifications"
            >
              <Bell className="w-4 h-4" />
              {unreadCount > 0 && (
                <span className="absolute -top-1 -right-1 px-1.5 min-w-[18px] h-[18px] rounded-full bg-[#FF4638] text-white text-[10px] font-bold flex items-center justify-center tabular-nums">
                  {unreadCount}
                </span>
              )}
            </button>

            {showNotifPanel && (
              <div className="absolute right-0 top-12 w-80 sm:w-96 bg-white border border-slate-200 rounded-xl shadow-lg z-40 p-4 space-y-3">
                <div className="flex items-center justify-between border-b border-slate-100 pb-2">
                  <h4 className="font-display text-xs font-bold text-slate-900">Notifications</h4>
                  <button
                    type="button"
                    onClick={() => markNotificationsRead()}
                    className="text-[11px] text-[#FF4638] hover:underline cursor-pointer"
                  >
                    Mark all read
                  </button>
                </div>
                <div className="max-h-72 overflow-y-auto space-y-2 text-xs">
                  {notifications.length === 0 ? (
                    <p className="text-slate-400 py-4 text-center">No notifications yet.</p>
                  ) : (
                    notifications.map((n) => (
                      <div
                        key={n.id}
                        onClick={() => {
                          markNotificationsRead(n.id);
                          if (n.entityType === 'lead' && n.entityId) {
                            openLeadInModule(n.entityId);
                            setShowNotifPanel(false);
                          }
                        }}
                        className={`p-2.5 rounded-lg border cursor-pointer ${
                          n.isRead ? 'border-slate-100 bg-white' : 'border-[#FF4638]/30 bg-[#FF4638]/5'
                        }`}
                      >
                        <p className="font-semibold text-slate-900">{n.title}</p>
                        <p className="text-slate-600 mt-0.5">{n.message}</p>
                        <p className="text-[10px] text-slate-400 mt-1 tabular-nums">
                          {new Date(n.createdAt).toLocaleString()}
                        </p>
                      </div>
                    ))
                  )}
                </div>
              </div>
            )}

            <div className="hidden sm:block text-right text-xs">
              <p className="font-semibold text-slate-900">{user.fullName}</p>
              <p className="text-[11px] text-slate-500">{user.roleName}</p>
            </div>
          </div>
        </header>

        {/* Active Module Viewport */}
        <main className="flex-1 p-4 sm:p-6 lg:p-8 max-w-[1600px] w-full mx-auto space-y-5">
          {user.tenant.isTrialExpired && (
            <div className="p-4 rounded-xl bg-red-50 border border-red-200 flex flex-col sm:flex-row sm:items-center justify-between gap-3 no-print">
              <div className="flex items-start gap-3">
                <AlertTriangle className="w-5 h-5 text-red-600 shrink-0 mt-0.5" />
                <div className="text-xs text-red-800">
                  <p className="font-bold text-sm text-red-900">
                    Your 1-month free trial has ended
                  </p>
                  <p className="mt-0.5">
                    CRM data remains safely stored in read-only mode. Activate an enterprise plan to resume creating leads, editing deals, and issuing GST invoices.
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setActiveTab('subscription')}
                className="px-4 py-2 rounded-lg bg-[#FF4638] hover:bg-[#E5382B] text-white text-xs font-semibold shrink-0 cursor-pointer"
              >
                Activate Subscription →
              </button>
            </div>
          )}
          {activeTab === 'dashboard' && (
            <DashboardView onNavigate={setActiveTab} onOpenLead={openLeadInModule} />
          )}
          {activeTab === 'leads' && (
            <LeadsView
              initialLeadId={selectedLeadId}
              onClearInitialLead={() => setSelectedLeadId(null)}
              onCreateBillingDoc={handleCreateBillingFromLead}
              onOpenMigration={() => setActiveTab('migration')}
            />
          )}
          {activeTab === 'migration' && <MigrationView onNavigate={setActiveTab} />}
          {activeTab === 'whatsapp' && <WhatsAppView onOpenLead={openLeadInModule} />}
          {activeTab === 'email' && <EmailView onOpenLead={openLeadInModule} />}
          {activeTab === 'pipeline' && <PipelineView onOpenLead={openLeadInModule} />}
          {activeTab === 'billing' && (
            <BillingView
              prefill={billingPrefill}
              onClearPrefill={() => setBillingPrefill(null)}
            />
          )}
          {activeTab === 'payments' && <PaymentsView />}
          {activeTab === 'followups' && <FollowupsView onOpenLead={openLeadInModule} />}
          {activeTab === 'reports' && <ReportsView />}
          {activeTab === 'integrations' && <IntegrationsView />}
          {activeTab === 'ai' && <AiAssistantView />}
          {activeTab === 'subscription' && <SubscriptionView />}
          {activeTab === 'admin' && <AdminView />}
        </main>
      </div>
    </div>
  );
}

export default function App() {
  const payToken =
    typeof window !== 'undefined' ? new URLSearchParams(window.location.search).get('pay') : null;
  if (payToken) {
    return <PublicPaymentPage token={payToken} />;
  }

  return (
    <AuthProvider>
      <CrmWorkspace />
    </AuthProvider>
  );
}
