/**
 * Owner's Dashboard - Comprehensive Administrative Control Center
 * 
 * Full-featured executive dashboard with:
 * - Business metrics & KPIs
 * - Multi-company/business profile management with switching
 * - Role Management
 * - Admin Alerts System
 * - Transfer Approvals
 * - User Management
 * - System Settings
 * - Financial Controls
 * - Ad Performance Dashboard
 * - Gift Hours
 * - Quick access to ALL modules
 * - Advanced branding controls
 * 
 * Created: 2026-03-07
 */

import { useState, useEffect } from 'react';
import * as CompanyStore from '../lib/simpleCompanyStore';
import { setActiveCompanyInfoFromStore } from '../lib/config/companyInfo';
import {
  Crown, TrendingUp, DollarSign, Users, Briefcase, Target, Percent,
  ArrowUp, ArrowDown, Activity, BarChart3, PieChart, Calendar,
  Building2, Wallet, Shield, Bell, Settings, ChevronRight, ChevronDown,
  Clock, CheckCircle, AlertTriangle, Package, CreditCard,
  Home, ArrowLeft, Gift, Key, FileText, Zap, Globe, Palette,
  Database, MessageSquare, Phone, Mail, Video, Image, Award,
  UserCheck, Lock, Eye, Edit2, TrendingDown, UserPlus, Layers,
  Megaphone, Store, ShoppingCart, Truck, RefreshCw, Filter,
  LayoutDashboard, Network, HardDrive, Cpu, Server, Terminal,
  Camera, Cloud, Wrench, Smartphone,
  PhoneCall, Trash2, Heart, ShieldCheck, RotateCcw,
} from 'lucide-react';
import { toast } from 'sonner';
import PeopleAndAccessPanel from '../components/owner/PeopleAndAccessPanel';
import AdminAlertsPanel from '../components/AdminAlertsPanel';
import ReviewQueuePanel from '../components/owner/ReviewQueuePanel';
import StoreAutonomyPanel from '../components/owner/StoreAutonomyPanel';
import SocialOnboarding from '../components/owner/SocialOnboarding';
import SimpleCompanyManager from '../components/SimpleCompanyManager';
import GiftHoursModal from '../components/GiftHoursModal';
import OwnerGiftManagement from '../components/OwnerGiftManagement';
import TransferApprovalPanel from '../components/TransferApprovalPanel';
import AdPerformanceDashboard from '../components/vendor/AdPerformanceDashboard';
import RevenueChart from '../components/RevenueChart';
import SupabaseDiagnostics from '../components/SupabaseDiagnostics';
import CompanyDataRecovery from '../components/CompanyDataRecovery';
import AccessRequestPanel from '../components/AccessRequestPanel';
import DataBackupControl from '../components/DataBackupControl';
import DataPersistenceDiagnostics from '../components/DataPersistenceDiagnostics';
import InvestmentDetailsManager from '../components/InvestmentDetailsManager';
import ServiceAreaSettings from '../components/ServiceAreaSettings';
import DataBackupRestore from '../components/DataBackupRestore';
import DatabaseMigrationTool from '../components/DatabaseMigrationTool';
import CompanyBrandingCenter from '../components/CompanyBrandingCenter';
import { CompanySwitcher } from '../components/CompanySwitcher';
import PortalInviteEmailEditor from '../components/PortalInviteEmailEditor';
import PricingAttentionBanner from '../components/PricingAttentionBanner';
import OnCallPricingAdmin from '../components/OnCallPricingAdmin';
import TrashRatesPanel from '../components/owner/TrashRatesPanel';
import QuoteRatesPanel from '../components/owner/QuoteRatesPanel';
import JunkLinksPanel from '../components/owner/JunkLinksPanel';
import JunkEstimatesPanel from '../components/owner/JunkEstimatesPanel';
import JunkPricerActivityPanel from '../components/owner/JunkPricerActivityPanel';
import TipsPanel from '../components/owner/TipsPanel';
import InsurancePanel from '../components/owner/InsurancePanel';
import RefundsPanel from '../components/owner/RefundsPanel';
import SentInvitesPanel from '../components/portals/SentInvitesPanel';
import TierFeatureManager from '../components/TierFeatureManager';
import * as SupabaseData from '../lib/supabase-data';
import { useAuth } from '../contexts/AuthContext';
import Messaging from './Messaging';
import { authedHeaders } from '../utils/authHeaders';
import { supabase } from '../lib/supabase';
import { publicAnonKey } from '../utils/supabase/info';
import { NotificationRecipientsPanel } from '../components/owner/NotificationRecipientsPanel';
import { API_BASE_URL } from '../lib/apiConfig';
import PhoenixMark from '../components/PhoenixMark';

interface OwnersDashboardProps {
  onNavigate?: (page: string) => void;
}

type MainTab = 'overview' | 'companies' | 'roles' | 'alerts' | 'review-queue' | 'notifications' | 'transfers' | 'users' | 'settings' | 'financials' | 'ads' | 'modules' | 'access-control' | 'tier-features' | 'plans' | 'on-call-pricing' | 'trash-rates' | 'quote-rates' | 'tips' | 'insurance' | 'refunds' | 'messages';

export default function OwnersDashboard({ onNavigate }: OwnersDashboardProps) {
  const { user } = useAuth();

  /**
   * Messages waiting for the company, and the sign-in pop-up.
   *
   * Eric asked for a tab, a pop-up when he logs in, and an email. This is the
   * first two. It matters more than it sounds: four conversations had been
   * sitting unread for months — one of them a customer who wrote twice — and
   * there was no tab, no badge and no notice of any kind.
   *
   * The count comes from /messaging/waiting, which resolves the inbox from the
   * signed-in account rather than from an id in the URL.
   */
  const [waiting, setWaiting] = useState<{ unreadCount: number; threads: any[] }>({ unreadCount: 0, threads: [] });
  const [showWaiting, setShowWaiting] = useState(false);

  useEffect(() => {
    let live = true;
    (async () => {
      try {
        const res = await fetch(
          `${API_BASE_URL}/make-server-3eae23a6/messaging/waiting`,
          { headers: await authedHeaders() },
        );
        if (!res.ok) return;
        const data = await res.json();
        if (!live) return;

        const count = Number(data?.unreadCount || 0);
        setWaiting({ unreadCount: count, threads: Array.isArray(data?.threads) ? data.threads : [] });

        /**
         * Once per sign-in, and only when something is actually waiting.
         *
         * A pop-up that appears on every visit with nothing to say is one
         * people learn to dismiss without reading, which defeats the point of
         * having it. Keyed on sessionStorage so it follows the session rather
         * than the page.
         */
        if (count > 0 && sessionStorage.getItem('bp_messages_prompted') !== '1') {
          sessionStorage.setItem('bp_messages_prompted', '1');
          setShowWaiting(true);
        }
      } catch {
        // No session, or the inbox is unreachable. A dashboard must still load.
      }
    })();
    return () => { live = false; };
  }, []);

  // CRITICAL: Redirect unauthenticated users to login
  useEffect(() => {
    const checkAuth = async () => {
      const { data: { session } } = await supabase.auth.getSession();
      const currentUserProfile = localStorage.getItem('currentUserProfile');

      if (!session && !currentUserProfile) {
        console.log('🚨 [OwnersDashboard] No authenticated user detected - redirecting to login');
        toast.error('Please log in to access the Owner Dashboard');
        window.location.href = '/login';
      }
    };
    checkAuth();
  }, []);

  /**
   * THE TAB CAN BE LINKED TO.
   *
   * Eric, 2026-12-02, about the alert for four junk price requests: "when i
   * click it it brings me to the pricer it self? it should bring me to veiw
   * the requests?"
   *
   * It did, because there was nowhere better to send him. The requests are
   * shown by `JunkPricerActivityPanel`, which lives in this page's
   * `trash-rates` tab — and this page read no query string at all, so no
   * link could open it. A light that lands somebody on the wrong screen is
   * barely better than no light.
   *
   * Read once, at mount. Not kept in sync with the URL afterwards: the tabs
   * set their own state and a watcher would fight them.
   */
  const [activeTab, setActiveTab] = useState<MainTab>(() => {
    try {
      const asked = new URLSearchParams(window.location.search).get('tab');
      return asked ? (asked as MainTab) : 'overview';
    } catch {
      return 'overview';
    }
  });
  const [selectedCompany, setSelectedCompany] = useState<string | null>(null);
  const [showGiftModal, setShowGiftModal] = useState(false);
  const [showGiftManagement, setShowGiftManagement] = useState(false);
  const [giftTargetSub, setGiftTargetSub] = useState<SupabaseData.Subscription | null>(null);
  const [subscriptions, setSubscriptions] = useState<SupabaseData.Subscription[]>([]);
  const [companies, setCompanies] = useState<any[]>([]);

  /**
   * How many alerts are actually unread — see the note on the Admin Alerts tab.
   *
   * Polled rather than fetched once, because the point of this number is to
   * change while somebody is looking at the screen: a deposit lands, the badge
   * moves. A minute is often enough for that and rare enough not to matter.
   *
   * A failure leaves the count alone. A badge that drops to zero because one
   * request failed would say "nothing needs you" at exactly the wrong moment.
   */
  const [unreadAlerts, setUnreadAlerts] = useState(0);

  useEffect(() => {
    let live = true;
    const read = async () => {
      try {
        const { data: { session } } = await supabase.auth.getSession();
        if (!session?.access_token) return;
        const res = await fetch(`${API_BASE_URL}/make-server-3eae23a6/notifications/admin-alerts`, {
          headers: { Authorization: `Bearer ${session.access_token}` },
        });
        const data = await res.json().catch(() => null);
        if (!live || !res.ok || !Array.isArray(data?.alerts)) return;
        setUnreadAlerts(data.alerts.filter((a: any) => String(a?.status || 'unread') !== 'read').length);
      } catch {
        /* Leave the count as it was. */
      }
    };
    void read();
    const timer = setInterval(read, 60_000);
    return () => { live = false; clearInterval(timer); };
  }, []);
  const [pendingAccessRequests, setPendingAccessRequests] = useState(0);
  const [showFreePortalInvite, setShowFreePortalInvite] = useState(false);
  const [sendingFreePortalInvite, setSendingFreePortalInvite] = useState(false);
  const [freePortalInvite, setFreePortalInvite] = useState({ name: '', email: '', phone: '', portalType: 'customer' });
  const [inviteChannels, setInviteChannels] = useState({ email: true, sms: false, qr: false });
  const [lastInviteQr, setLastInviteQr] = useState<string | null>(null);
  const [commandSummary, setCommandSummary] = useState<any>({ totalRevenue: 0, openInvoiceTotal: 0, customersCount: 0, activeJobsCount: 0, teamCount: 0, pendingApplications: 0, pendingWorkRequests: 0, chartData: [] });

  // SIMPLE STORE: Get companies directly from localStorage
  const [userCompanies, setUserCompanies] = useState<CompanyStore.Company[]>([]);
  const [activeCompany, setActiveCompany] = useState<CompanyStore.Company | null>(null);

  useEffect(() => {
    const loadCommandSummary = async () => {
      try { const { data: { session } } = await supabase.auth.getSession(); if (!session?.access_token) return; const response = await fetch(`${API_BASE_URL}/make-server-3eae23a6/command-center/summary`, { headers: { Authorization: `Bearer ${session.access_token}` } }); const result = await response.json(); if (!response.ok || !result.success) throw new Error(result.error || 'Unable to load Command Center summary.'); setCommandSummary(result.summary); } catch (error) { console.error('[OwnersDashboard] Command Center summary unavailable:', error); }
    };
    loadCommandSummary(); const interval = setInterval(loadCommandSummary, 60000); return () => clearInterval(interval);
  }, []);

  useEffect(() => {
    if (user) {
      (async () => {
        const companies = await CompanyStore.getAllCompanies(user.id);
        setUserCompanies(companies);

        const active = await CompanyStore.getActiveCompany(user.id);
        setActiveCompany(active);
        if (active) {
          setSelectedCompany(active.id);
          setActiveCompanyInfoFromStore(active);
        }

        console.log('[OwnersDashboard] Loaded:', companies.length, 'companies');
      })();
    }
  }, [user]);

  const switchCompany = async (companyId: string) => {
    CompanyStore.setActiveCompany(companyId, user?.id);
    const active = await CompanyStore.getActiveCompany(user?.id);
    setActiveCompany(active);
    return { success: true };
  };

  // Use real companies if available, otherwise show empty state
  const displayCompanies = userCompanies.length > 0
    ? userCompanies.map(c => ({
        id: c.id,
        name: c.name,
        logo: '🏢',
        revenue: c.annual_revenue ? `$${c.annual_revenue.toLocaleString()}` : '$0',
        profit: '$0',
        growth: '0%',
        employees: c.employee_count || 0,
        projects: 0,
        color: 'from-orange-500 to-red-600'
      }))
    : [];

  // Executive Metrics (Consolidated across all companies)
  const executiveMetrics = [
    {
      label: 'Total Revenue',
      value: `$${Number(commandSummary.totalRevenue || 0).toLocaleString()}`,
      change: 'Verified payments',
      trend: 'up',
      icon: DollarSign,
      color: 'from-green-500/20 to-emerald-600/20',
      iconColor: 'text-green-500'
    },
    {
      label: 'Open Invoice Balance',
      value: `$${Number(commandSummary.openInvoiceTotal || 0).toLocaleString()}`,
      change: 'Awaiting payment',
      trend: 'up',
      icon: TrendingUp,
      color: 'from-blue-500/20 to-cyan-600/20',
      iconColor: 'text-blue-500'
    },
    {
      label: 'Active Team',
      value: String(commandSummary.teamCount || 0),
      change: 'Approved staff',
      trend: 'up',
      icon: Users,
      color: 'from-purple-500/20 to-pink-600/20',
      iconColor: 'text-purple-500'
    },
    {
      label: 'Active Work',
      value: String(commandSummary.activeJobsCount || 0),
      change: `${Number(commandSummary.pendingWorkRequests || 0)} awaiting review`,
      trend: 'up',
      icon: Briefcase,
      color: 'from-orange-500/20 to-red-600/20',
      iconColor: 'text-orange-500'
    }
  ];

  // Revenue trend data (consolidated)
  const revenueData = (commandSummary.chartData || []).map((item: any) => ({ id: item.month, month: item.month, revenue: Number(item.revenue || 0), profit: 0, expenses: 0 }));

  // Quick Action Modules - ALL MODULES
  const moduleCategories = [
    {
      name: 'Customer & Sales',
      icon: Users,
      modules: [
        { name: 'Customers', path: 'customers', icon: Users },
        { name: 'CRM', path: 'customers', icon: UserCheck },
        { name: 'Invoices', path: 'invoices', icon: FileText },
        { name: 'Quick Quote / Estimate', path: 'estimates', icon: FileText },
        { name: 'Quotes Workflow', path: 'quote-to-contract-workflow', icon: FileText },
        { name: 'Phoenix Exchange', path: 'bid-room', icon: Award }
      ]
    },
    {
      name: 'Projects & Work',
      icon: Briefcase,
      modules: [
        { name: 'Master Scheduling', path: 'master-scheduling', icon: Calendar },
        { name: 'Service Scheduling', path: 'service-scheduling', icon: Clock },
        { name: 'Change Orders', path: 'change-order-camera', icon: Camera },
        { name: 'Waste & Disposal', path: 'waste-disposal-tracking', icon: Truck },
        { name: 'Weather Monitor', path: 'weather-job-site-monitor', icon: Cloud }
      ]
    },
    {
      name: 'Financial',
      icon: DollarSign,
      modules: [
        { name: 'Payment Center', path: 'unified-payment-center', icon: CreditCard },
        { name: 'Reconciliation', path: 'financial-reconciliation', icon: CheckCircle },
        { name: 'Job Financial Tracker', path: 'job-financial-tracker', icon: BarChart3 },
        { name: 'Payroll', path: 'payroll', icon: Wallet },
        { name: 'Reports', path: 'enterprise-reporting', icon: PieChart }
      ]
    },
    {
      name: 'Team & HR',
      icon: UserCheck,
      modules: [
        { name: 'Employees', path: 'employee-management', icon: Users },
        { name: 'HR Management', path: 'enterprise-hr', icon: UserPlus },
        { name: 'Subcontractors', path: 'subcontractor-enterprise', icon: Users },
        { name: 'Time Tracking', path: 'time-tracking', icon: Clock },
        { name: 'User Management', path: 'user-management', icon: Shield }
      ]
    },
    {
      name: 'Operations',
      icon: Settings,
      modules: [
        // Everything for one piece of work in one place — the question that
        // could not be asked before jobs existed.
        { name: 'Jobs', path: 'jobs', icon: Briefcase },
        // What has been given away, to whom and why — the open-ended ones
        // are the ones nobody thinks about again.
        { name: 'Discount Grants', path: 'discount-grants', icon: Percent },
        { name: 'Materials Database', path: 'materials-database', icon: Database },
        { name: 'Materials Hub', path: 'materials-hub', icon: Package },
        { name: 'Purchase Orders', path: 'purchase-orders', icon: FileText },
        { name: 'Vendor Management', path: 'vendor-management', icon: Store },
        { name: 'Services', path: 'services', icon: Wrench }
      ]
    },
    {
      name: 'Design & Content',
      icon: Palette,
      modules: [
        { name: 'Design Center', path: 'design', icon: Palette },
        { name: 'Content Center', path: 'enterprise-content-center', icon: Image },
        { name: 'Social Media', path: 'social-media', icon: Megaphone },
        { name: 'Landing Page Editor', path: 'landing-page-editor', icon: Globe },
        { name: 'Module Manager', path: 'module-manager', icon: Layers }
      ]
    },
    {
      name: 'Vendors & eCommerce',
      icon: Store,
      modules: [
        { name: 'Vendor Ads Hub', path: 'vendor-advertising-hub', icon: Megaphone },
        { name: 'Vendor Super Portal', path: 'vendor-super-portal', icon: Crown },
        { name: 'Dropshipper Admin', path: 'enterprise-content-center?tab=ecommerce', icon: Truck },
        { name: 'Public Store', path: 'public-store', icon: ShoppingCart },
        { name: 'Mobile App Hub', path: 'mobile-app-hub', icon: Smartphone }
      ]
    },
    {
      name: 'Communication',
      icon: MessageSquare,
      modules: [
        { name: 'Messaging', path: 'messaging', icon: MessageSquare },
        { name: 'Enterprise Email', path: 'enterprise-email', icon: Mail },
        { name: 'Notifications', path: 'unified-dashboard', icon: Bell }
      ]
    },
    {
      name: 'System & Admin',
      icon: Shield,
      modules: [
        { name: 'AI Diagnostics', path: 'ai-diagnostics', icon: Cpu },
        { name: 'Role Management', path: 'role-management', icon: Key },
        { name: 'Subscription Hub', path: 'subscription-hub', icon: CreditCard },
        { name: 'System Status', path: 'unified-dashboard', icon: Activity }
      ]
    }
  ];

  const loadSubscriptions = async () => {
    try {
      const subs = await SupabaseData.getSubscriptions();
      setSubscriptions(subs);
    } catch (error) {
      console.error('Failed to load subscriptions:', error);
    }
  };

  useEffect(() => {
    loadSubscriptions();
    setCompanies(displayCompanies);
  }, []);

  // Load pending access requests count
  useEffect(() => {
    const loadPendingRequests = async () => {
      try {
        // Prefer the server-backed store so the count reflects requests handled
        // on any device; fall back to the local cache if the server is unreachable.
        let accessRequests: any[] = [];
        try {
          // This route is admin-protected, so send the signed-in owner's access
          // token (not the anon key, which returns 403). Fall back to cache if
          // there's no active session yet.
          const { data: { session } } = await supabase.auth.getSession();
          if (!session?.access_token) {
            const cached = JSON.parse(localStorage.getItem('accessRequests') || '[]');
            setPendingAccessRequests(cached.filter((req: any) => req.status === 'pending').length);
            return;
          }
          const res = await fetch(
            `${API_BASE_URL}/make-server-3eae23a6/access-requests`,
            { headers: { Authorization: `Bearer ${session.access_token}` } },
          );
          const json = await res.json();
          if (json.success && Array.isArray(json.requests)) {
            accessRequests = json.requests;
            localStorage.setItem('accessRequests', JSON.stringify(json.requests));
          } else {
            accessRequests = JSON.parse(localStorage.getItem('accessRequests') || '[]');
          }
        } catch {
          accessRequests = JSON.parse(localStorage.getItem('accessRequests') || '[]');
        }
        const pending = accessRequests.filter((req: any) => req.status === 'pending').length;
        setPendingAccessRequests(pending);
      } catch (e) {
        console.error('Error loading access requests:', e);
      }
    };
    
    loadPendingRequests();
    
    // Reload every 30 seconds to catch new requests
    const interval = setInterval(loadPendingRequests, 30000);
    return () => clearInterval(interval);
  }, []);

  const handleNavigate = (page: string) => {
    if (onNavigate) {
      onNavigate(page);
    } else {
      // Fallback: Direct navigation using location.href
      window.location.href = `/${page}`;
    }
  };

  const handleCompanySwitch = (companyId: string) => {
    setSelectedCompany(companyId);
    const company = userCompanies.find(c => c.id === companyId) || null;
    // Persist the active company AND sync the global company info that invoices,
    // quotes, and other documents read — otherwise switching here has no effect
    // on what those documents display.
    if (company) {
      CompanyStore.setActiveCompany(companyId, user?.id);
      setActiveCompany(company);
      setActiveCompanyInfoFromStore(company);
    }
    toast.success(`Switched to ${company?.name || 'company'}`);
  };

  const sendFreePortalInvite = async (event: React.FormEvent) => {
    event.preventDefault();
    if (!freePortalInvite.name.trim() || !freePortalInvite.email.trim() || !freePortalInvite.phone.trim()) {
      toast.error('Name, email, and phone number are required.');
      return;
    }
    if (inviteChannels.sms && !freePortalInvite.phone.trim()) { toast.error('A phone number is required to send an SMS invite.'); return; }
    setSendingFreePortalInvite(true);
    setLastInviteQr(null);
    try {
      const { data: { session } } = await supabase.auth.getSession();
      if (!session?.access_token) throw new Error('Sign in again before creating a portal invite.');
      const response = await fetch(`${API_BASE_URL}/make-server-3eae23a6/owner-provisioning/invites`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${session.access_token}` },
        body: JSON.stringify({ ...freePortalInvite, sendEmail: inviteChannels.email, sendSms: inviteChannels.sms, generateQr: inviteChannels.qr }),
      });
      const payload = await response.json().catch(() => ({}));
      if (!response.ok || !payload.success) throw new Error(payload.error || 'Could not create the free portal invite.');
      const inv = payload.invite || {};
      const bits: string[] = [];
      if (inviteChannels.email) bits.push(inv.invitationSent ? 'email sent' : 'email pending (existing account)');
      if (inviteChannels.sms) bits.push(inv.smsSent ? 'SMS sent' : `SMS not sent${inv.smsNotice ? ` (${inv.smsNotice})` : ''}`);
      if (inviteChannels.qr) bits.push(inv.qrDataUrl ? 'QR generated' : 'QR unavailable');
      toast.success(`Free ${String(freePortalInvite.portalType).replace(/_/g, ' ')} access created — ${bits.join(', ')}.`);
      if (inv.qrDataUrl) setLastInviteQr(inv.qrDataUrl);
      setFreePortalInvite({ name: '', email: '', phone: '', portalType: 'customer' });
      if (!inv.qrDataUrl) setShowFreePortalInvite(false);
    } catch (error: any) { toast.error(error.message || 'Could not create the portal invite.'); }
    finally { setSendingFreePortalInvite(false); }
  };

  // Navigation tabs
  const tabs = [
    { id: 'overview' as MainTab, label: 'Overview', icon: LayoutDashboard },
    { id: 'companies' as MainTab, label: 'Companies', icon: Building2, badge: companies.length },
    { id: 'roles' as MainTab, label: 'People & Access', icon: Key },
    /**
     * THE REAL UNREAD COUNT, not the number three.
     *
     * Eric, 2026-11-30: "in the command center we dont have enough
     * notifications that we can see in the app once this happens".
     *
     * This badge was the literal string '3'. It said three whether there were
     * none, one or ninety — so the one number on the command centre that
     * exists to say "something needs you" was decoration, and a real alert
     * arriving changed nothing on screen. Worse than absent: a badge that
     * never moves is a badge you stop looking at.
     *
     * Undefined rather than 0 when there is nothing, so the chip disappears
     * instead of reading "0".
     */
    { id: 'alerts' as MainTab, label: 'Admin Alerts', icon: Bell, badge: unreadAlerts || undefined },
    { id: 'review-queue' as MainTab, label: 'Waiting for Approval', icon: CheckCircle },
    { id: 'notifications' as MainTab, label: 'Notification Recipients', icon: Mail },
    { id: 'transfers' as MainTab, label: 'Transfer Approvals', icon: RefreshCw },
    { id: 'users' as MainTab, label: 'User Management', icon: Users },
    /**
     * Its own tab, because it was not findable inside another one.
     *
     * It lived at the bottom of User Management — which is where it happened to
     * be added, next to the portal invite form, on the reasoning that an invite
     * is where a plan is first offered. That reasoning was fine and the
     * placement was still wrong: nobody looking for what their portals sell
     * would think to open User Management, and being told "go to Portal plans"
     * three times is no help when the tab it is under is never named.
     */
    {
      id: 'messages' as MainTab,
      // The count is on the label so it is visible without opening the tab.
      label: waiting.unreadCount > 0 ? `Messages (${waiting.unreadCount})` : 'Messages',
      icon: MessageSquare,
    },
    // Labelled as moved, because the tab now holds a pointer rather than the
    // editor. A tab called "Portal Plans" that cannot edit a plan is worse
    // than one that says where the editor went before you click it.
    { id: 'plans' as MainTab, label: 'Portal Plans (moved)', icon: CreditCard },
    { id: 'on-call-pricing' as MainTab, label: 'On-Call Pricing', icon: PhoneCall },
    { id: 'trash-rates' as MainTab, label: 'Junk & Demo Rates', icon: Trash2 },
    /*
      The same question for everything else we quote. Eric, 2026-12-08: *"all
      of these quotes need to have priamiters we can set just like junk
      removal"*. A sibling tab rather than a section inside the junk one,
      because they are two different price books and filing one under the other
      is how the second gets forgotten.
    */
    { id: 'quote-rates' as MainTab, label: 'Quote Pricing', icon: Percent },
    { id: 'tips' as MainTab, label: 'Crew Tips', icon: Heart },
    { id: 'insurance' as MainTab, label: 'Insurance', icon: ShieldCheck },
    { id: 'refunds' as MainTab, label: 'Refunds', icon: RotateCcw },
    { id: 'financials' as MainTab, label: 'Financial Controls', icon: DollarSign },
    { id: 'ads' as MainTab, label: 'Ad Performance', icon: Megaphone },
    { id: 'tier-features' as MainTab, label: 'Tier Features', icon: Layers },
    { id: 'modules' as MainTab, label: 'All Modules', icon: Layers },
    { id: 'settings' as MainTab, label: 'System Settings', icon: Settings },
    { id: 'access-control' as MainTab, label: 'Access Control', icon: Shield, badge: pendingAccessRequests }
  ];

  return (
    <div className="min-h-screen bg-[#0A0A0A]">
      {/* Header */}
      <div className="bg-gradient-to-r from-[#1A1A1A] via-[#2A2A2A] to-[#1A1A1A] border-b border-[#ea580c]/30 shadow-xl shadow-[#ea580c]/5">
        <div className="max-w-[1920px] mx-auto px-6 py-6">
          {/*
            STACK ON A PHONE, SIT IN A ROW ON A DESK.

            Eric, 2026-12-05, with a screenshot: "the top bar with the owner
            control center is stacked one over the other its not right... the
            header is huge".

            This was `flex items-center justify-between` with no wrapping, so
            at 390px the button column on the right squeezed the title block
            until globals.css's `word-break: break-word` (unlayered, under
            640px) shattered the words themselves. The title rendered as
            "Owner / 's / Contro / l / Center" down five lines — a word broken
            mid-word — and that is what made the header enormous.

            `min-w-0` on the title column matters as much as the direction:
            without it a flex child will not shrink below its content, and that
            pressure is what forced the breaking in the first place.
          */}
          <div className="flex flex-col gap-4 lg:flex-row lg:items-center lg:justify-between">
            <div className="flex items-center gap-4 min-w-0">
              <button
                onClick={() => handleNavigate('unified-dashboard')}
                className="p-2 hover:bg-[#2A2A2A] rounded-lg transition-colors"
                title="Back to Unified Dashboard"
              >
                <ArrowLeft className="w-5 h-5 text-gray-400" />
              </button>
              <div className="flex items-center gap-4">
                <div className="p-4 bg-gradient-to-br from-[#ea580c] to-[#dc2626] rounded-xl shadow-lg shadow-[#ea580c]/20">
                  <Crown className="w-10 h-10 text-white" />
                </div>
                {/*
                  Phoenix, beside the crown rather than floating over the
                  corner. It sits next to the thing it speaks for, and it is
                  a link to its own screen — the panel was fine for a quick
                  question, but not for sitting down with it.
                */}
                <button
                  onClick={() => handleNavigate('phoenix-ai')}
                  title="Open Phoenix"
                  aria-label="Open Phoenix, the AI command center"
                  className="group rounded-xl p-1 transition hover:scale-110 focus:outline-none focus-visible:ring-2 focus-visible:ring-orange-500"
                >
                  {/* No tile and no ring: the mark carries its own halo, and
                      a frame around a glow only fights it. See PhoenixMark. */}
                  <PhoenixMark className="w-16 h-16" alt="" />
                </button>
                <div className="min-w-0">
                  {/*
                    `wordBreak: normal` inline, because the rule that was
                    breaking this title apart is unlayered and so beats any
                    class we could add. Inline style outranks it. `break-word`
                    stays as the fallback so a genuinely unbreakable string
                    still cannot drag the page sideways — the title's own words
                    are short enough that it never comes to that.
                  */}
                  <h1
                    className="text-2xl sm:text-3xl lg:text-4xl font-bold text-white"
                    style={{ wordBreak: 'normal', overflowWrap: 'break-word' }}
                  >
                    Owner's Control Center
                  </h1>
                  <p className="text-sm sm:text-base text-gray-400 mt-1">Complete administrative control &amp; business management</p>
                </div>
              </div>
            </div>
            <div className="flex flex-wrap items-center justify-start lg:justify-end gap-3">
              {/*
                The role switcher is NOT repeated here.

                App.tsx:1642 already renders one in the global top strip on
                every screen, so this page drew it twice — once in that strip
                and again immediately below it. On a phone the two sat one
                directly above the other, which is the "stacked one over the
                other" in Eric's report of 2026-12-05. One switcher, in the
                place every other screen has it.
              */}
              <button
                onClick={() => handleNavigate('master-admin-dashboard')}
                className="px-5 py-2.5 bg-gradient-to-r from-red-600 to-red-700 border border-red-500/50 text-white rounded-lg hover:from-red-700 hover:to-red-800 transition-all flex items-center gap-2 shadow-lg shadow-red-500/30 font-semibold"
                title="Platform Owner God Mode"
              >
                <Shield className="w-5 h-5" />
                <span className="hidden lg:inline">Master Admin Dashboard</span>
                <span className="lg:hidden">God Mode</span>
              </button>
              <button
                onClick={() => setShowGiftManagement(true)}
                className="px-4 py-2 bg-gradient-to-r from-purple-600 to-purple-700 border border-purple-500/50 text-white rounded-lg hover:from-purple-700 hover:to-purple-800 transition-all flex items-center gap-2 shadow-lg shadow-purple-500/20"
              >
                <Gift className="w-4 h-4" />
                Gift Management
              </button>
              <button 
                onClick={() => setActiveTab('settings')}
                className="px-4 py-2 bg-[#1A1A1A] border border-[#2A2A2A] text-gray-300 rounded-lg hover:bg-[#2A2A2A] transition-colors flex items-center gap-2"
              >
                <Settings className="w-4 h-4" />
                Settings
              </button>
            </div>
          </div>

          {/* Company Switcher Bar */}
          <div className="mt-6 flex items-center gap-3 overflow-x-auto pb-2 scrollbar-thin scrollbar-thumb-[#2A2A2A] scrollbar-track-transparent">
            <span className="text-sm text-gray-400 whitespace-nowrap">View Company:</span>
            <button
              onClick={() => setSelectedCompany(null)}
              className={`px-4 py-2 rounded-lg font-medium transition-all whitespace-nowrap ${
                selectedCompany === null
                  ? 'bg-gradient-to-r from-[#ea580c] to-[#dc2626] text-white shadow-lg shadow-[#ea580c]/20'
                  : 'bg-[#1A1A1A] text-gray-400 hover:bg-[#2A2A2A] border border-[#2A2A2A]'
              }`}
            >
              <Globe className="w-4 h-4 inline mr-2" />
              All Companies (Consolidated)
            </button>
            {displayCompanies.map((company) => (
              <button
                key={company.id}
                onClick={() => handleCompanySwitch(company.id)}
                className={`px-4 py-2 rounded-lg font-medium transition-all whitespace-nowrap ${
                  selectedCompany === company.id
                    ? 'bg-gradient-to-r from-[#ea580c] to-[#dc2626] text-white shadow-lg shadow-[#ea580c]/20'
                    : 'bg-[#1A1A1A] text-gray-400 hover:bg-[#2A2A2A] border border-[#2A2A2A]'
                }`}
              >
                <span className="mr-2">{company.logo}</span>
                {company.name}
              </button>
            ))}
          </div>
        </div>
      </div>

      {/* Navigation Tabs */}
      {/*
        `top: var(--app-header-h)`, not `top-0`.

        This bar is sticky, and the app's own header is FIXED at the top of the
        viewport — so `top-0` parked the tabs in the header's seat. The header
        is z-50 and this is z-40, so scrolling slid the whole tab row underneath
        it and out of sight. That is the overlap reported from an iPhone.

        The variable lives in globals.css beside the reason, so the header's
        height, the spacer that reserves its room, and this offset cannot drift
        apart — which is how they got out of step in the first place.
      */}
      <div
        className="bg-[#1A1A1A] border-b border-[#2A2A2A] sticky z-40"
        style={{ top: 'var(--app-header-h, 0px)' }}
      >
        <div className="max-w-[1920px] mx-auto px-6">
          {/*
            ON A PHONE THIS IS A SELECT, NOT A 2,934px SCROLLER.
            
            Eric, 2026-12-03: *"the owners dash is hard to access on mobile …
            i cant scroll easy"*.

            Measured at 390x844: nothing bled past the screen, but the tab row
            reached 2,934px inside its `overflow-x-auto` — seven and a half
            screens of sideways scrolling to reach the last tab. And the row is
            STICKY, so it sits under the thumb at the top of the page: a drag
            that starts on it pans the tabs sideways instead of scrolling the
            page. That is both halves of what he reported.

            A native select is one tap, renders as the iOS wheel, and takes the
            horizontal scroller out of the top of the page entirely. The row
            itself is kept from `sm:` up, where it has the width to work and
            where its own overlap fix still applies.
          */}
          {/*
            MADE TO LOOK LIKE A CONTROL. Eric, 2026-12-05: "please make a
            better drop down i can barely notice it".

            It was `bg-[#0A0A0A]` with a `#2A2A2A` hairline, sitting on a
            `#1A1A1A` bar — near-black on dark grey, about as much contrast as
            a shadow. Worse, its `px-3 py-3` computed to ZERO: the unlayered
            `* { padding: 0 }` reset in globals.css wins against those
            utilities and this page has no revert-layer wrapper to let them
            through. So it had no height of its own and read as plain text
            rather than something you could press.

            Hence the inline padding and minHeight — inline declarations are
            the one thing that reset cannot flatten. The rest is contrast: an
            orange border and chevron matching the active-tab colour used
            everywhere else on this screen, a label so it is named, and the
            section's own name in bold.

            `appearance: none` drops the washed-out native arrow for a chevron
            that is actually visible; the control still opens the iOS wheel.
            globals.css:341 warns against doing this to a select, because one
            stripped of its native appearance "becomes a box with no
            affordance" — that is precisely what the ChevronDown below
            replaces, which is the condition that makes it safe here.

            16px type because anything smaller makes Safari zoom the page on
            focus.
          */}
          <div className="sm:hidden" style={{ marginTop: 10, marginBottom: 10 }}>
            <label
              htmlFor="owner-section-select"
              className="block text-[11px] font-bold uppercase tracking-[0.14em] text-orange-400"
              style={{ marginBottom: 6 }}
            >
              Section
            </label>
            <div className="relative">
              <select
                id="owner-section-select"
                value={activeTab}
                onChange={(e) => setActiveTab(e.target.value as MainTab)}
                aria-label="Dashboard section"
                className="w-full text-white font-semibold rounded-xl"
                style={{
                  /*
                    Colour inline, not in classes. globals.css:259 styles every
                    input/textarea/select unlayered — background #0a0a0a and a
                    1px #2a2a2a border — and unlayered beats Tailwind's layered
                    utilities, so `bg-[#242424] border-orange-500` was silently
                    ignored. Measured: the first attempt still came back
                    rgb(10,10,10) with a 1px rgb(42,42,42) border.
                  */
                  background: '#242424',
                  border: '2px solid rgba(249, 115, 22, 0.7)',
                  boxShadow: '0 4px 14px rgba(234, 88, 12, 0.12)',
                  appearance: 'none',
                  WebkitAppearance: 'none',
                  padding: '13px 46px 13px 14px',
                  minHeight: 48,
                  fontSize: 16,
                }}
              >
                {tabs.map((tab) => (
                  <option key={tab.id} value={tab.id}>
                    {tab.label}{tab.badge ? ` (${tab.badge})` : ''}
                  </option>
                ))}
              </select>
              <ChevronDown
                aria-hidden
                className="w-5 h-5 text-orange-400 absolute right-3 top-1/2 -translate-y-1/2 pointer-events-none"
              />
            </div>
          </div>
          <div className="hidden sm:flex gap-2 sm:gap-1 overflow-x-auto scrollbar-thin scrollbar-thumb-[#2A2A2A] scrollbar-track-transparent">
            {tabs.map((tab) => {
              const Icon = tab.icon;
              return (
                <button
                  key={tab.id}
                  onClick={() => setActiveTab(tab.id)}
                  // `shrink-0` is what makes the row's `overflow-x-auto`
                  // actually scroll. A flex item shrinks by default, so
                  // without it these squeeze together instead of overflowing
                  // and the scroll never engages — which is what "the tabs
                  // and words are over lapping" looked like on an iPhone.
                  className={`shrink-0 px-6 py-4 font-medium transition-all whitespace-nowrap relative flex items-center gap-2 ${
                    activeTab === tab.id
                      ? 'text-[#ea580c] border-b-2 border-[#ea580c]'
                      : 'text-gray-400 hover:text-gray-200 hover:bg-[#2A2A2A]/50'
                  }`}
                >
                  <Icon className="w-4 h-4" />
                  {tab.label}
                  {tab.badge && (
                    <span className="px-2 py-0.5 text-sm font-bold bg-[#ea580c] text-white rounded-full">
                      {tab.badge}
                    </span>
                  )}
                </button>
              );
            })}
          </div>
        </div>
      </div>

      {/* Main Content */}
      <div className="max-w-[1920px] mx-auto px-6 py-8">
        {/*
          Shown on every tab, not just "Plans": a plan nobody can buy is the
          owner's problem wherever they happen to be looking. Renders nothing
          at all when there is no action to take.
        */}
        <PricingAttentionBanner onNavigate={onNavigate} />

        {/* OVERVIEW TAB */}
        {activeTab === 'overview' && (
          <div className="space-y-6">
            {/* Executive Metrics */}
            <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-6">
              {executiveMetrics.map((metric, index) => {
                const Icon = metric.icon;
                const isPositive = metric.trend === 'up';
                return (
                  <div
                    key={index}
                    className="bg-[#1A1A1A] border border-[#2A2A2A] rounded-xl p-6 hover:border-[#ea580c]/50 transition-all duration-300 hover:shadow-lg hover:shadow-[#ea580c]/10"
                  >
                    <div className="flex items-center justify-between mb-4">
                      <div className={`p-3 rounded-lg bg-gradient-to-br ${metric.color}`}>
                        <Icon className={`w-6 h-6 ${metric.iconColor}`} />
                      </div>
                      <div className={`flex items-center gap-1 px-2 py-1 rounded-full text-sm font-semibold ${
                        isPositive ? 'bg-green-500/20 text-green-400' : 'bg-red-500/20 text-red-400'
                      }`}>
                        {isPositive ? <ArrowUp className="w-3 h-3" /> : <ArrowDown className="w-3 h-3" />}
                        {metric.change}
                      </div>
                    </div>
                    <div className="text-2xl font-bold text-white mb-1">{metric.value}</div>
                    <div className="text-sm text-gray-400">{metric.label}</div>
                  </div>
                );
              })}
            </div>

            {/* Revenue & Profit Chart */}
            <div className="bg-[#1A1A1A] border border-[#2A2A2A] rounded-xl p-6">
              <div className="flex items-center justify-between mb-6">
                <div>
                  <h2 className="text-xl font-bold text-white">Consolidated Financial Performance</h2>
                  <p className="text-sm text-gray-400 mt-1">Last 6 months - All companies combined</p>
                </div>
                <button
                  onClick={() => setActiveTab('financials')}
                  className="text-sm text-[#ea580c] hover:text-[#dc2626] flex items-center gap-1"
                >
                  View Details
                  <ChevronRight className="w-4 h-4" />
                </button>
              </div>
              <RevenueChart data={revenueData} />
            </div>

            {/* Business Breakdown */}
            <div>
              <h2 className="text-2xl font-bold text-white mb-4">Business Portfolio Breakdown</h2>
              {userCompanies.length === 0 && (
                <div className="bg-gradient-to-r from-orange-500/20 via-orange-600/10 to-transparent border-2 border-orange-500/40 rounded-xl p-8 mb-6 cursor-pointer hover:border-orange-500/60 transition-all"
                     onClick={() => setActiveTab('companies')}>
                  <div className="flex items-start gap-4">
                    <div className="w-12 h-12 rounded-xl bg-gradient-to-br from-orange-600 to-orange-700 flex items-center justify-center flex-shrink-0">
                      <Building2 className="w-6 h-6 text-white" />
                    </div>
                    <div className="flex-1">
                      <h3 className="text-orange-400 font-bold mb-2 text-lg">Create Your First Company Profile</h3>
                      <p className="text-gray-300 text-sm mb-3">You haven't created any companies yet. Click here to go to the Companies tab and set up your first business profile with all your company information.</p>
                      <div className="inline-flex items-center gap-2 px-4 py-2 bg-gradient-to-r from-orange-600 to-orange-700 text-white rounded-lg text-sm font-semibold hover:from-orange-700 hover:to-orange-800 transition">
                        <ChevronRight className="w-4 h-4" />
                        Go to Companies Tab
                      </div>
                    </div>
                  </div>
                </div>
              )}
              <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-6">
                {displayCompanies.map((company) => (
                  <div
                    key={company.id}
                    className="bg-[#1A1A1A] border border-[#2A2A2A] rounded-xl p-6 hover:border-[#ea580c]/50 transition-all duration-300 cursor-pointer"
                    onClick={() => handleCompanySwitch(company.id)}
                  >
                    <div className="flex items-center gap-3 mb-4">
                      <div className={`text-4xl`}>{company.logo}</div>
                      <div className="flex-1">
                        <h3 className="text-white font-bold">{company.name}</h3>
                        <p className="text-sm text-gray-400">{company.employees} employees • {company.projects} projects</p>
                      </div>
                    </div>
                    <div className="space-y-2">
                      <div className="flex items-center justify-between">
                        <span className="text-sm text-gray-400">Revenue</span>
                        <span className="text-white font-bold">{company.revenue}</span>
                      </div>
                      <div className="flex items-center justify-between">
                        <span className="text-sm text-gray-400">Profit</span>
                        <span className="text-green-400 font-bold">{company.profit}</span>
                      </div>
                      <div className="flex items-center justify-between">
                        <span className="text-sm text-gray-400">Growth</span>
                        <span className="text-[#ea580c] font-bold flex items-center gap-1">
                          <ArrowUp className="w-3 h-3" />
                          {company.growth}
                        </span>
                      </div>
                    </div>
                  </div>
                ))}
              </div>
            </div>
          </div>
        )}

        {/* COMPANIES TAB */}
        {activeTab === 'companies' && (
          <div className="space-y-6">
            <div className="flex items-center justify-between">
              <div>
                <h2 className="text-2xl font-bold text-white">Company & Business Profile Management</h2>
                <p className="text-gray-400 mt-1">Manage all business entities, branding, documents, and settings</p>
              </div>
              <div>
                <p className="text-xs text-gray-500 mb-2">Active Company</p>
                <CompanySwitcher />
              </div>
            </div>
            <SimpleCompanyManager />
          </div>
        )}

        {/* ROLES TAB */}
        {activeTab === 'roles' && <PeopleAndAccessPanel />}

        {/* ALERTS TAB */}
        {activeTab === 'notifications' && <NotificationRecipientsPanel />}

        {/* What each portal sells, whether it can actually be bought, and the
            Stripe webhook events without which a cancellation never reaches
            us. One screen, because those three questions are always asked
            together and answering one without the others is misleading. */}
        {activeTab === 'messages' && <Messaging />}
        {/*
          The plan editor moved to Cohort Management, where the catalogue view
          sits beside it — Eric asked for one place to read and change pricing,
          and two places is what he was objecting to. A pointer rather than a
          silent removal, because this tab is where it has always been.
        */}
        {activeTab === 'plans' && (
          <div className="rounded-xl border border-zinc-800 bg-zinc-900/50 p-8 text-center">
            <DollarSign className="w-7 h-7 text-[#ea580c] mx-auto mb-3" />
            <div className="text-white font-semibold text-lg">Pricing has moved</div>
            <p className="text-zinc-400 text-sm mt-2 max-w-md mx-auto">
              Plans, add-ons and their Stripe prices are edited in Pricing and
              Packages, alongside a catalogue view that says what can actually
              be bought and what is blocked.
            </p>
            <button
              onClick={() => (onNavigate ? onNavigate('pricing-and-packages') : (window.location.href = '/pricing-and-packages'))}
              className="mt-4 px-4 py-2 rounded-lg bg-[#ea580c] hover:bg-[#f97316] text-white text-sm font-medium"
            >
              Open pricing
            </button>
          </div>
        )}
        {activeTab === 'on-call-pricing' && <OnCallPricingAdmin />}
        {/*
          * Rates and links on one tab, because they are one subject: what the
          * estimator charges, and who you have handed the estimator to. A
          * separate tab would file them apart and make the second easy to
          * forget, which for a thing that spends money on every use is the
          * wrong way round.
          */}
        {activeTab === 'quote-rates' && (
          <div className="space-y-6">
            <QuoteRatesPanel />
            {/*
              The hourly rates live on their own screen and already did —
              `labor-rates-config`. Linked rather than duplicated: two places to
              set a trade's rate is one place to forget.
            */}
            <button
              onClick={() => (onNavigate ? onNavigate('labor-rates-config') : (window.location.href = '/labor-rates-config'))}
              className="px-4 py-2 rounded-lg bg-[#1A1A1A] border border-[#2A2A2A] hover:border-orange-500 text-white text-sm font-medium"
            >
              Open hourly labour rates
            </button>
          </div>
        )}
        {activeTab === 'trash-rates' && (
          <div className="space-y-6">
            {/*
              The queue sits ABOVE the rates and the links, because it is the
              only one of the three with somebody waiting at the other end.
              Rates and links are configuration; an estimate asking to be
              confirmed is a customer who has not been answered.
            */}
            <JunkEstimatesPanel onNavigate={onNavigate} />
            <TrashRatesPanel />
            <JunkLinksPanel />
            {/*
              And last, the figures across all of them.

              It was briefly a page of its own at `/junk-pricer-activity`.
              Eric: *"the junk pricer activity show only be in the owner
              dash"* — so the route is gone. It sits at the BOTTOM for the
              same reason the queue sits at the top: the queue has somebody
              waiting at the other end, the rates and links spend money, and
              this is the thing you read when none of that needs doing.
            */}
            <JunkPricerActivityPanel />
          </div>
        )}
        {activeTab === 'tips' && <TipsPanel />}
        {activeTab === 'insurance' && <InsurancePanel />}
        {activeTab === 'refunds' && <RefundsPanel />}

        {/*
          Reels, advertisements and offers submitted by tenants. None of them
          is visible to anybody until it is accepted here.
        */}
        {/*
          The store's clock sits beside the approval queue, because they answer
          the same question: what is waiting on a person. The autonomy panel
          carries its own questions rather than feeding this list, since those
          need an answer typed back rather than a yes or a no.
        */}
        {activeTab === 'review-queue' && (
          <div className="space-y-5">
            <StoreAutonomyPanel />
            <SocialOnboarding />
            <ReviewQueuePanel />
          </div>
        )}

        {activeTab === 'alerts' && (
          <div className="space-y-6">
            <div>
              <h2 className="text-2xl font-bold text-white mb-2">Administrative Alerts & Notifications</h2>
              <p className="text-gray-400">Monitor system alerts, issues, and critical notifications</p>
            </div>
            <AdminAlertsPanel onNavigate={(route) => window.location.href = route} />
          </div>
        )}

        {/* TRANSFERS TAB */}
        {activeTab === 'transfers' && (
          <div className="space-y-6">
            <div>
              <h2 className="text-2xl font-bold text-white mb-2">Transfer Approval Center</h2>
              <p className="text-gray-400">Review and approve service transfers, hour transfers, and resource allocations</p>
            </div>
            <TransferApprovalPanel />
          </div>
        )}

        {/* USERS TAB */}
        {activeTab === 'users' && (
          <div className="space-y-6">
            <div className="flex items-center justify-between">
              <div>
                <h2 className="text-2xl font-bold text-white mb-2">User Management</h2>
                <p className="text-gray-400">Manage all users across all companies and systems</p>
              </div>
              <button
                onClick={() => setShowFreePortalInvite((open) => !open)}
                className="px-4 py-2 bg-gradient-to-r from-[#ea580c] to-[#dc2626] text-white rounded-lg hover:opacity-90 transition-opacity flex items-center gap-2"
              >
                <UserPlus className="w-4 h-4" />
                Add Free Portal User
              </button>
            </div>
            {showFreePortalInvite && (
              <form onSubmit={sendFreePortalInvite} className="rounded-xl border border-orange-500/30 bg-orange-500/5 p-5 sm:p-6">
                <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
                  <div><p className="flex items-center gap-2 text-base font-semibold text-white"><UserPlus className="h-4 w-4 text-orange-300" /> Free portal access</p><p className="mt-1 max-w-2xl text-sm text-gray-400">Creates their portal record at no charge. The invitee completes their profile at first sign-in, then can choose a subscription, maintenance plan, both, or decide later.</p></div>
                  <button type="button" onClick={() => setShowFreePortalInvite(false)} className="text-sm text-gray-400 hover:text-white">Close</button>
                </div>
                <div className="mt-5 grid gap-4 md:grid-cols-2 xl:grid-cols-4">
                  {[['name', 'Full name', 'Jane Smith'], ['email', 'Email address', 'jane@example.com'], ['phone', 'Phone number', '(214) 555-0100']].map(([field, label, placeholder]) => <label key={field} className="block text-xs font-semibold uppercase tracking-[0.12em] text-gray-400">{label}<input required type={field === 'email' ? 'email' : 'text'} value={(freePortalInvite as any)[field]} onChange={(event) => setFreePortalInvite((current) => ({ ...current, [field]: event.target.value }))} placeholder={placeholder} className="mt-2 w-full rounded-lg border border-white/10 bg-[#101010] px-3 py-2.5 text-sm normal-case tracking-normal text-white outline-none transition focus:border-orange-400" /></label>)}
                  <label className="block text-xs font-semibold uppercase tracking-[0.12em] text-gray-400">Portal access<select value={freePortalInvite.portalType} onChange={(event) => setFreePortalInvite((current) => ({ ...current, portalType: event.target.value }))} className="mt-2 w-full rounded-lg border border-white/10 bg-[#101010] px-3 py-2.5 text-sm normal-case tracking-normal text-white outline-none transition focus:border-orange-400"><option value="customer">Customer</option><option value="vendor">Vendor</option><option value="subcontractor">Subcontractor</option><option value="employee">Employee</option><option value="advertiser">Advertiser</option><option value="investor">Investor</option><option value="property_manager">Property Manager</option><option value="condo_manager">Condo Manager</option><option value="landlord">Landlord</option><option value="territory_owner">Territory Owner</option></select></label>
                </div>
                <div className="mt-5">
                  <p className="text-xs font-semibold uppercase tracking-[0.12em] text-gray-400">Send invite via</p>
                  <div className="mt-2 flex flex-wrap gap-2">
                    {([['email', 'Email'], ['sms', 'SMS'], ['qr', 'QR code']] as const).map(([key, label]) => {
                      const on = (inviteChannels as any)[key];
                      return (
                        <button key={key} type="button" onClick={() => setInviteChannels((c) => ({ ...c, [key]: !c[key] }))} className={`rounded-lg border px-3 py-1.5 text-sm font-medium transition ${on ? 'border-orange-400 bg-orange-500/15 text-orange-200' : 'border-white/10 bg-[#101010] text-gray-400 hover:text-white'}`}>{on ? '✓ ' : ''}{label}</button>
                      );
                    })}
                  </div>
                  <p className="mt-2 text-xs text-gray-500">All channels use the same editable template below. SMS requires a phone number.</p>
                </div>
                <div className="mt-5 flex flex-wrap items-center gap-3"><button disabled={sendingFreePortalInvite || (!inviteChannels.email && !inviteChannels.sms && !inviteChannels.qr)} type="submit" className="rounded-lg bg-orange-600 px-4 py-2.5 text-sm font-semibold text-white transition hover:bg-orange-500 disabled:cursor-not-allowed disabled:opacity-50">{sendingFreePortalInvite ? 'Creating access…' : 'Create free access & send invite'}</button><span className="text-xs text-gray-500">No subscription, maintenance plan, invoice, or payment is created here.</span></div>
                {lastInviteQr && (
                  <div className="mt-5 flex flex-col items-start gap-3 rounded-lg border border-white/10 bg-[#101010] p-4 sm:flex-row sm:items-center">
                    <img src={lastInviteQr} alt="Portal invite QR code" className="h-32 w-32 rounded-lg bg-white p-1" />
                    <div>
                      <p className="text-sm font-semibold text-white">Invite QR code</p>
                      <p className="mt-1 max-w-sm text-xs text-gray-400">Scanning this opens the invitee's unique secure setup link. Print it, text it, or drop it on a flyer.</p>
                      <a href={lastInviteQr} download="portal-invite-qr.png" className="mt-3 inline-flex items-center gap-2 rounded-lg border border-orange-400/40 px-3 py-1.5 text-xs font-semibold text-orange-200 transition hover:bg-orange-500/10">Download PNG</a>
                    </div>
                  </div>
                )}
              </form>
            )}

            {/* Portal invitation emails — see & edit what each invite sends */}
            <PortalInviteEmailEditor />

            {/* Sent invites — track status & resend */}
            <div className="bg-[#1A1A1A] border border-[#2A2A2A] rounded-xl p-6">
              <SentInvitesPanel />
            </div>

            <div className="bg-[#1A1A1A] border border-[#2A2A2A] rounded-xl p-6">
              <div className="text-center py-8">
                <Users className="w-16 h-16 text-gray-600 mx-auto mb-4" />
                <p className="text-gray-400 mb-4">User management interface</p>
                <button
                  onClick={() => handleNavigate('user-management')}
                  className="px-6 py-3 bg-[#ea580c] text-white rounded-lg hover:bg-[#dc2626] transition-colors"
                >
                  Open Full User Management
                </button>
              </div>
            </div>
          </div>
        )}

        {/* FINANCIALS TAB */}
        {activeTab === 'financials' && (() => {
          // ── Pull real store data ───────────────────────────────────────────────
          const autoProducts: any[] = (() => { try { return JSON.parse(localStorage.getItem('bp_auto_products') || '[]'); } catch { return []; } })();
          const publishedCount = autoProducts.filter((p: any) => p.status === 'auto-published').length;

          // ── Aggregate across all real companies ────────────────────────────────
          const allBiz = userCompanies.length > 0 ? userCompanies : [];
          const totalAnnualRev = allBiz.reduce((s, c) => s + (c.annual_revenue || 0), 0);
          const totalEmployees = allBiz.reduce((s, c) => s + (c.employee_count || 0), 0);
          // Estimates where real data isn't stored yet
          const estExpenses = Math.round(totalAnnualRev * 0.41);
          const estProfit   = totalAnnualRev - estExpenses;
          const shopRev     = 12840;
          const shopProfit  = 5136;
          const combinedRev = totalAnnualRev + shopRev;
          const combinedProfit = estProfit + shopProfit;
          const marginPct = combinedRev > 0 ? ((combinedProfit / combinedRev) * 100).toFixed(1) : '0.0';

          const COMPANY_COLORS = [
            { accent: '#3b82f6', glow: 'rgba(59,130,246,0.12)' },
            { accent: '#ea580c', glow: 'rgba(234,88,12,0.12)' },
            { accent: '#8b5cf6', glow: 'rgba(139,92,246,0.12)' },
            { accent: '#10b981', glow: 'rgba(16,185,129,0.12)' },
            { accent: '#f59e0b', glow: 'rgba(245,158,11,0.12)' },
            { accent: '#ec4899', glow: 'rgba(236,72,153,0.12)' },
          ];

          return (
          <div className="space-y-8">
            {/* Header */}
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
              <div>
                <h2 className="text-2xl font-bold text-white mb-1">All Business & Shop Financials</h2>
                <p className="text-gray-400 text-sm">
                  {allBiz.length > 0
                    ? `${allBiz.length} business${allBiz.length > 1 ? 'es' : ''} + online store — all financials in one place`
                    : 'Online store + add businesses in the Companies tab to see them here'}
                </p>
              </div>
              <div className="flex gap-2">
                <button onClick={() => handleNavigate('financial-reconciliation')}
                  className="flex items-center gap-2 px-4 py-2 rounded-xl text-sm font-semibold text-gray-300 hover:text-white bg-[#1A1A1A] border border-[#2A2A2A] hover:border-[#ea580c]/40 transition">
                  <Wallet className="w-4 h-4" /> Reconciliation
                </button>
                <button onClick={() => handleNavigate('enterprise-reporting')}
                  className="flex items-center gap-2 px-4 py-2 rounded-xl text-sm font-semibold text-gray-300 hover:text-white bg-[#1A1A1A] border border-[#2A2A2A] hover:border-[#ea580c]/40 transition">
                  <FileText className="w-4 h-4" /> Full Reports
                </button>
              </div>
            </div>

            {/* ── COMBINED TOP KPIs ──────────────────────────────── */}
            <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
              {[
                { label: 'Combined Revenue', value: combinedRev > 0 ? `$${combinedRev.toLocaleString()}` : '$0', sub: `${allBiz.length} businesses + store`, icon: DollarSign, color: '#10b981', glow: 'rgba(16,185,129,0.15)' },
                { label: 'Est. Net Profit', value: combinedProfit > 0 ? `$${combinedProfit.toLocaleString()}` : '$0', sub: `${marginPct}% margin`, icon: TrendingUp, color: '#3b82f6', glow: 'rgba(59,130,246,0.15)' },
                { label: 'Total Employees', value: totalEmployees.toString() || '0', sub: `Across all ${allBiz.length} business${allBiz.length !== 1 ? 'es' : ''}`, icon: Users, color: '#8b5cf6', glow: 'rgba(139,92,246,0.15)' },
                { label: 'Store Products Live', value: publishedCount.toString() || '0', sub: 'Auto-published items', icon: Store, color: '#ea580c', glow: 'rgba(234,88,12,0.15)' },
              ].map(k => (
                <div key={k.label} className="rounded-2xl p-5 border border-[#2A2A2A]"
                  style={{ background: `linear-gradient(135deg, ${k.glow}, #111)` }}>
                  <div className="flex items-center justify-between mb-3">
                    <k.icon className="w-5 h-5" style={{ color: k.color }} />
                    <ArrowUp className="w-4 h-4 text-green-400" />
                  </div>
                  <p className="text-2xl font-black text-white">{k.value}</p>
                  <p className="text-sm font-bold text-gray-300 mt-0.5">{k.label}</p>
                  <p className="text-xs text-gray-500 mt-0.5">{k.sub}</p>
                </div>
              ))}
            </div>

            {/* ── ALL BUSINESSES — one card each ────────────────── */}
            <div>
              <div className="flex items-center justify-between mb-4">
                <h3 className="text-lg font-black text-white">All Businesses</h3>
                <button onClick={() => setActiveTab('companies')}
                  className="text-xs font-bold text-orange-400 hover:text-orange-300 flex items-center gap-1 transition">
                  Manage Companies <ChevronRight className="w-3.5 h-3.5" />
                </button>
              </div>

              {allBiz.length === 0 ? (
                <div className="rounded-2xl border border-dashed border-[#2A2A2A] bg-[#111] p-10 text-center">
                  <Building2 className="w-10 h-10 text-gray-700 mx-auto mb-3" />
                  <p className="text-white font-bold mb-1">No businesses added yet</p>
                  <p className="text-gray-500 text-sm mb-4">Go to the Companies tab to add your businesses — they&apos;ll appear here automatically.</p>
                  <button onClick={() => setActiveTab('companies')}
                    className="px-5 py-2.5 rounded-xl text-sm font-bold text-white bg-[#ea580c] hover:bg-orange-600 transition">
                    Add a Business
                  </button>
                </div>
              ) : (
                <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
                  {allBiz.map((biz, i) => {
                    const clr = COMPANY_COLORS[i % COMPANY_COLORS.length];
                    const rev = biz.annual_revenue || 0;
                    const expenses = Math.round(rev * 0.41);
                    const profit = rev - expenses;
                    const margin = rev > 0 ? ((profit / rev) * 100).toFixed(1) : '0.0';
                    const rows = [
                      { label: 'Annual Revenue', value: rev > 0 ? `$${rev.toLocaleString()}` : 'Not set', pct: 100, color: clr.accent },
                      { label: 'Est. Expenses (41%)', value: rev > 0 ? `$${expenses.toLocaleString()}` : '—', pct: 41, color: '#f59e0b' },
                      { label: 'Est. Net Profit', value: rev > 0 ? `$${profit.toLocaleString()}` : '—', pct: parseFloat(margin), color: '#10b981' },
                    ];
                    return (
                      <div key={biz.id} className="rounded-2xl border border-[#2A2A2A] bg-[#111] overflow-hidden">
                        {/* Card header */}
                        <div className="flex items-center gap-4 p-5 border-b border-[#2A2A2A]"
                          style={{ background: `linear-gradient(135deg, ${clr.glow}, #111)` }}>
                          <div className="w-12 h-12 rounded-2xl flex items-center justify-center text-xl font-black flex-shrink-0"
                            style={{ background: `${clr.accent}20`, border: `1px solid ${clr.accent}40`, color: clr.accent }}>
                            {biz.name.charAt(0).toUpperCase()}
                          </div>
                          <div className="flex-1 min-w-0">
                            <div className="flex items-center gap-2 flex-wrap">
                              <h4 className="font-black text-white truncate">{biz.name}</h4>
                              {biz.is_primary && (
                                <span className="text-[10px] font-bold px-2 py-0.5 rounded-full"
                                  style={{ background: `${clr.accent}20`, color: clr.accent, border: `1px solid ${clr.accent}40` }}>
                                  Primary
                                </span>
                              )}
                            </div>
                            <p className="text-xs text-gray-500 mt-0.5">
                              {[biz.industry, biz.city && biz.state ? `${biz.city}, ${biz.state}` : (biz.city || biz.state)].filter(Boolean).join(' · ') || 'Business'}
                            </p>
                          </div>
                          <div className="text-right flex-shrink-0">
                            <p className="text-xs text-gray-500">Margin</p>
                            <p className="font-black text-sm" style={{ color: '#10b981' }}>{margin}%</p>
                          </div>
                        </div>

                        {/* Revenue bars */}
                        <div className="p-5 space-y-3">
                          {rows.map(row => (
                            <div key={row.label}>
                              <div className="flex justify-between text-sm mb-1">
                                <span className="text-gray-400">{row.label}</span>
                                <span className="font-bold text-white">{row.value}</span>
                              </div>
                              <div className="h-1.5 rounded-full bg-[#2A2A2A]">
                                <div className="h-full rounded-full" style={{ width: `${Math.max(2, row.pct)}%`, background: row.color }} />
                              </div>
                            </div>
                          ))}
                        </div>

                        {/* Stat pills */}
                        <div className="grid grid-cols-2 sm:grid-cols-3 divide-x divide-[#2A2A2A] border-t border-[#2A2A2A]">
                          {[
                            { label: 'Employees', value: biz.employee_count ? biz.employee_count.toString() : '—' },
                            { label: 'Founded', value: biz.founded_date ? biz.founded_date.slice(0, 4) : '—' },
                            { label: 'Industry', value: biz.industry ? biz.industry.split(' ')[0] : '—' },
                          ].map(s => (
                            <div key={s.label} className="p-3 text-center">
                              <p className="text-sm font-black text-white">{s.value}</p>
                              <p className="text-[10px] text-gray-500 mt-0.5">{s.label}</p>
                            </div>
                          ))}
                        </div>

                        {/* Contact / links row */}
                        {(biz.email || biz.phone || biz.website) && (
                          <div className="flex gap-2 px-5 py-3 border-t border-[#2A2A2A] flex-wrap">
                            {biz.email && <a href={`mailto:${biz.email}`} className="text-xs text-gray-500 hover:text-white flex items-center gap-1 transition"><Mail className="w-3 h-3" />{biz.email}</a>}
                            {biz.phone && <span className="text-xs text-gray-500 flex items-center gap-1"><Phone className="w-3 h-3" />{biz.phone}</span>}
                            {biz.website && <a href={biz.website} target="_blank" rel="noreferrer" className="text-xs text-gray-500 hover:text-white flex items-center gap-1 transition"><Globe className="w-3 h-3" />Website</a>}
                          </div>
                        )}

                        <div className="px-5 pb-4">
                          <button onClick={() => handleNavigate('invoices')}
                            className="w-full py-2.5 rounded-xl text-xs font-bold transition flex items-center justify-center gap-1.5"
                            style={{ color: clr.accent, border: `1px solid ${clr.accent}30`, background: `${clr.accent}08` }}>
                            View Invoices <ChevronRight className="w-3.5 h-3.5" />
                          </button>
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
            </div>

            {/* ── ONLINE STORE PANEL ────────────────────────────── */}
            <div className="rounded-2xl border border-[#2A2A2A] bg-[#111] overflow-hidden">
              <div className="flex items-center gap-3 p-5 border-b border-[#2A2A2A]"
                style={{ background: 'linear-gradient(135deg, rgba(234,88,12,0.1), #111)' }}>
                <div className="w-10 h-10 rounded-xl bg-orange-500/20 border border-orange-500/30 flex items-center justify-center">
                  <Store className="w-5 h-5 text-orange-400" />
                </div>
                <div>
                  <h3 className="font-black text-white">Online Store</h3>
                  <p className="text-xs text-gray-500">Dropship + auto-imported products · {publishedCount} items live</p>
                </div>
                <span className="ml-auto text-xs font-bold text-orange-400 bg-orange-400/10 border border-orange-400/20 px-2.5 py-1 rounded-full">This Month</span>
              </div>
              <div className="grid grid-cols-1 md:grid-cols-2">
                <div className="p-5 space-y-3 border-b md:border-b-0 md:border-r border-[#2A2A2A]">
                  {[
                    { label: 'Gross Sales', value: `$${shopRev.toLocaleString()}`, pct: 100, color: '#ea580c' },
                    { label: 'Product Cost (COGS ~60%)', value: `$${Math.round(shopRev * 0.6).toLocaleString()}`, pct: 60, color: '#f59e0b' },
                    { label: 'Platform & Shipping Fees', value: `$${Math.round(shopRev * 0.03).toLocaleString()}`, pct: 3, color: '#8b5cf6' },
                    { label: 'Net Store Profit', value: `$${shopProfit.toLocaleString()}`, pct: 40, color: '#10b981' },
                  ].map(row => (
                    <div key={row.label}>
                      <div className="flex justify-between text-sm mb-1">
                        <span className="text-gray-400">{row.label}</span>
                        <span className="font-bold text-white">{row.value}</span>
                      </div>
                      <div className="h-1.5 rounded-full bg-[#2A2A2A]">
                        <div className="h-full rounded-full" style={{ width: `${row.pct}%`, background: row.color }} />
                      </div>
                    </div>
                  ))}
                </div>
                <div className="grid grid-cols-2 content-start gap-0 divide-x divide-[#2A2A2A] md:divide-x-0">
                  {[
                    { label: 'Orders', value: '47' },
                    { label: 'Avg Order', value: '$273' },
                    { label: 'Return Rate', value: '2.1%' },
                    { label: 'Auto-Published', value: publishedCount.toString() },
                  ].map(s => (
                    <div key={s.label} className="p-5 border-b border-[#2A2A2A]">
                      <p className="text-2xl font-black text-white">{s.value}</p>
                      <p className="text-xs text-gray-500 mt-1">{s.label}</p>
                    </div>
                  ))}
                </div>
              </div>
              <div className="p-4 border-t border-[#2A2A2A] flex gap-3">
                <button onClick={() => handleNavigate('public-store')}
                  className="flex-1 flex items-center justify-center gap-2 py-2.5 rounded-xl text-sm font-bold text-orange-400 border border-orange-500/30 hover:bg-orange-500/10 transition">
                  View Store <ChevronRight className="w-4 h-4" />
                </button>
                <button onClick={() => handleNavigate('auto-product-pilot')}
                  className="flex-1 flex items-center justify-center gap-2 py-2.5 rounded-xl text-sm font-bold text-white border border-[#2A2A2A] hover:border-orange-500/30 hover:bg-orange-500/5 transition">
                  Auto-Pilot <Zap className="w-4 h-4 text-orange-400" />
                </button>
              </div>
            </div>

            {/* ── WHAT WORK IS PRICED AT ─────────────────────────── */}
            {/*
              The three figures that decide a quote and a margin, which lived
              behind the pipeline toolbar and the HR hub with nothing linking
              them. They belong together because two of them are what we
              CHARGE and one is what we PAY, and the gap between those is the
              margin — so setting one without seeing the others is how a job
              comes out profitable on paper and not in the bank.
            */}
            <div>
              <h3 className="text-lg font-bold text-white mb-1">What work is priced at</h3>
              <p className="text-sm text-gray-400 mb-4">
                The rates behind every quote, and what the finished jobs say about them.
              </p>
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
                {[
                  {
                    label: 'Labor Rates & Markups', path: 'labor-rates-config',
                    icon: Percent, color: '#ea580c',
                    note: 'What we charge an hour, by trade',
                  },
                  {
                    label: 'Labor Hours by Task', path: 'labor-hours-config',
                    icon: Clock, color: '#3b82f6',
                    note: 'How long the work takes',
                  },
                  {
                    label: 'Employee Pay Rates', path: 'hr-employee-hub',
                    icon: Users, color: '#8b5cf6',
                    note: 'What we pay — no rate, no margin',
                  },
                  {
                    label: 'Quoting Accuracy', path: 'quoting-accuracy',
                    icon: Target, color: '#10b981',
                    note: 'What finished jobs say about all three',
                  },
                ].map(q => (
                  <button key={q.label} onClick={() => handleNavigate(q.path)}
                    className="flex flex-col items-center gap-2 p-4 rounded-2xl border border-[#2A2A2A] hover:border-[#3A3A3A] bg-[#1A1A1A] hover:bg-[#222] transition text-center">
                    <q.icon className="w-6 h-6" style={{ color: q.color }} />
                    <span className="text-xs font-bold text-gray-300">{q.label}</span>
                    <span className="text-[11px] leading-4 text-gray-500">{q.note}</span>
                  </button>
                ))}
              </div>
            </div>

            {/* ── QUICK ACCESS TOOLS ────────────────────────────── */}
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
              {[
                { label: 'Payment Center', path: 'unified-payment-center', icon: CreditCard, color: '#3b82f6' },
                { label: 'Reconciliation', path: 'financial-reconciliation', icon: Wallet, color: '#10b981' },
                { label: 'Full Reports', path: 'enterprise-reporting', icon: BarChart3, color: '#8b5cf6' },
                { label: 'Investments', path: 'investment-management', icon: TrendingUp, color: '#ea580c' },
              ].map(q => (
                <button key={q.label} onClick={() => handleNavigate(q.path)}
                  className="flex flex-col items-center gap-2 p-4 rounded-2xl border border-[#2A2A2A] hover:border-[#3A3A3A] bg-[#1A1A1A] hover:bg-[#222] transition">
                  <q.icon className="w-6 h-6" style={{ color: q.color }} />
                  <span className="text-xs font-bold text-gray-300">{q.label}</span>
                </button>
              ))}
            </div>

            {/* Investment Details Manager */}
            <div>
              <h3 className="text-lg font-bold text-white mb-4">Investment Details & Financial Documents</h3>
              <InvestmentDetailsManager />
            </div>
          </div>
          );
        })()}

        {/* ADS TAB */}
        {activeTab === 'ads' && (
          <div className="space-y-6">
            <div>
              <h2 className="text-2xl font-bold text-white mb-2">Advertising Performance Dashboard</h2>
              <p className="text-gray-400">Monitor vendor ads, campaigns, and revenue</p>
            </div>
            <AdPerformanceDashboard />
          </div>
        )}

        {/* MODULES TAB - ALL MODULES */}
        {activeTab === 'tier-features' && (
          <TierFeatureManager />
        )}

        {activeTab === 'modules' && (
          <div className="space-y-8">
            <div>
              <h2 className="text-2xl font-bold text-white mb-2">All System Modules</h2>
              <p className="text-gray-400">Quick access to every module in the enterprise system</p>
            </div>
            {moduleCategories.map((category) => {
              const CategoryIcon = category.icon;
              return (
                <div key={category.name}>
                  <div className="flex items-center gap-3 mb-4">
                    <CategoryIcon className="w-6 h-6 text-[#ea580c]" />
                    <h3 className="text-xl font-bold text-white">{category.name}</h3>
                  </div>
                  <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 xl:grid-cols-5 gap-4">
                    {category.modules.map((module) => {
                      const ModuleIcon = module.icon;
                      return (
                        <button
                          key={`${module.path}-${module.name}`}
                          onClick={() => handleNavigate(module.path)}
                          className="bg-[#1A1A1A] border border-[#2A2A2A] rounded-lg p-4 hover:border-[#ea580c]/50 hover:shadow-lg hover:shadow-[#ea580c]/10 transition-all text-left group"
                        >
                          <ModuleIcon className="w-6 h-6 text-[#ea580c] mb-2 group-hover:scale-110 transition-transform" />
                          <div className="text-white font-medium text-sm">{module.name}</div>
                        </button>
                      );
                    })}
                  </div>
                </div>
              );
            })}
          </div>
        )}

        {/* SETTINGS TAB */}
        {activeTab === 'settings' && (
          <div className="space-y-6">
            <div>
              <h2 className="text-2xl font-bold text-white mb-2">System Settings & Configuration</h2>
              <p className="text-gray-400">Global system settings, integrations, and preferences</p>
            </div>

            {/* Database Migration - ONE-TIME SETUP */}
            <DatabaseMigrationTool />

            {/* Data Backup & Restore - CRITICAL */}
            <DataBackupRestore />

            {/* Service Area Settings */}
            <ServiceAreaSettings />

            {/* Supabase Diagnostics */}
            <SupabaseDiagnostics />

            {/* Data Persistence Diagnostics */}
            <DataPersistenceDiagnostics />

            {/* Data Backup & Persistence */}
            <DataBackupControl />

            <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-6">
              <div className="bg-[#1A1A1A] border border-[#2A2A2A] rounded-xl p-6">
                <Settings className="w-8 h-8 text-[#ea580c] mb-3" />
                <h3 className="text-white font-bold mb-2">General Settings</h3>
                <p className="text-sm text-gray-400 mb-4">System-wide configurations</p>
                <button className="text-sm text-[#ea580c] hover:text-[#dc2626]">Configure →</button>
              </div>
              <div className="bg-[#1A1A1A] border border-[#2A2A2A] rounded-xl p-6">
                <Shield className="w-8 h-8 text-[#ea580c] mb-3" />
                <h3 className="text-white font-bold mb-2">Security Settings</h3>
                <p className="text-sm text-gray-400 mb-4">Authentication & access control</p>
                <button className="text-sm text-[#ea580c] hover:text-[#dc2626]">Configure →</button>
              </div>
              <div className="bg-[#1A1A1A] border border-[#2A2A2A] rounded-xl p-6">
                <Database className="w-8 h-8 text-[#ea580c] mb-3" />
                <h3 className="text-white font-bold mb-2">Data Management</h3>
                <p className="text-sm text-gray-400 mb-4">Backup, export, and data tools</p>
                <button className="text-sm text-[#ea580c] hover:text-[#dc2626]">Configure →</button>
              </div>
            </div>
          </div>
        )}

        {/* ACCESS CONTROL TAB */}
        {activeTab === 'access-control' && (
          <div className="space-y-6">
            <div>
              <h2 className="text-2xl font-bold text-white mb-2">Access Control & Permissions</h2>
              <p className="text-gray-400">Review and manage user access requests from all portal users</p>
            </div>
            
            {/* Access Requests Panel - Inline */}
            <div className="bg-[#1A1A1A] border border-[#2A2A2A] rounded-xl p-6">
              <div className="flex items-center gap-3 mb-6">
                <Shield className="w-8 h-8 text-[#ea580c]" />
                <div>
                  <h3 className="text-white font-bold text-lg">Portal Access Requests</h3>
                  <p className="text-sm text-gray-400">Approve or deny access requests from customers, vendors, and other portal users</p>
                </div>
              </div>
              
              <AccessRequestPanel />
            </div>
          </div>
        )}
      </div>

      {/* Gift Hours Modal */}
      {showGiftModal && (
        <GiftHoursModal
          isOpen={showGiftModal}
          onClose={() => {
            setShowGiftModal(false);
            setGiftTargetSub(null);
          }}
          subscription={giftTargetSub}
          onSuccess={() => {
            loadSubscriptions();
            setShowGiftModal(false);
            setGiftTargetSub(null);
          }}
          userRole="owner"
          userName="Owner"
        />
      )}

      {/* Gift Management Modal */}
      {showGiftManagement && (
        <OwnerGiftManagement
          onClose={() => setShowGiftManagement(false)}
        />
      )}

      {/*
        Messages waiting, shown once per sign-in.
        Named rather than counted: "3 unread" does not tell you whether it is
        a customer or a test account, and the whole reason this exists is that
        a real customer went unanswered for months.
      */}
      {showWaiting && waiting.unreadCount > 0 && (
        <div className="fixed inset-0 z-[100] flex items-center justify-center bg-black/70 p-4">
          <div className="w-full max-w-md rounded-xl border border-zinc-800 bg-zinc-900 p-6 shadow-2xl">
            <div className="mb-4 flex items-start gap-3">
              <div className="rounded-lg bg-[#ea580c]/20 p-2">
                <MessageSquare className="h-5 w-5 text-[#ea580c]" />
              </div>
              <div className="min-w-0">
                <h3 className="text-lg font-semibold text-white">
                  {waiting.unreadCount} message{waiting.unreadCount === 1 ? '' : 's'} waiting
                </h3>
                <p className="text-sm text-zinc-400">
                  {waiting.threads.length} conversation{waiting.threads.length === 1 ? '' : 's'} need a reply.
                </p>
              </div>
            </div>

            <ul className="mb-5 max-h-56 space-y-2 overflow-y-auto">
              {waiting.threads.slice(0, 6).map((t: any) => (
                <li key={t.id} className="rounded-lg border border-zinc-800 bg-zinc-950 p-3">
                  <p className="flex items-center justify-between gap-2 text-sm font-medium text-white">
                    <span className="truncate">{t.from}</span>
                    <span className="shrink-0 rounded bg-[#ea580c]/20 px-1.5 py-0.5 text-[10px] font-bold text-orange-400">
                      {t.unread}
                    </span>
                  </p>
                  {t.lastMessage && (
                    <p className="mt-0.5 truncate text-xs text-zinc-500">{t.lastMessage}</p>
                  )}
                </li>
              ))}
            </ul>

            <div className="flex gap-2">
              <button
                onClick={() => { setShowWaiting(false); setActiveTab('messages'); }}
                className="flex-1 rounded-lg bg-[#ea580c] px-4 py-2.5 text-sm font-semibold text-white transition hover:bg-[#c2410c]"
              >
                Read them
              </button>
              <button
                onClick={() => setShowWaiting(false)}
                className="rounded-lg border border-zinc-800 px-4 py-2.5 text-sm font-medium text-zinc-300 transition hover:bg-zinc-800"
              >
                Later
              </button>
            </div>
          </div>
        </div>
      )}
      {/* No floating launcher here: on this screen Phoenix is the mark in
          the header, next to the crown, and it opens its own page. Two
          entry points to the same thing on one screen is just clutter. */}
    </div>
  );
}
