import EmployeeReceipts from './EmployeeReceipts';
import WeekTimesheet, { isHoursOnly } from './WeekTimesheet';
import PortalFeatureGuide from './PortalFeatureGuide';
import { MessagesTab, MessagesBell, MessagesTabBadge, usePortalMessages } from './PortalMessagesSystem';
import MaintenancePlanTracker from './MaintenancePlanTracker';
import PlanBuilderTab from './PlanBuilderTab';
import InvestmentTab from './InvestmentTab';
import { useState, useEffect, useContext } from 'react';
import { toast } from 'sonner';
import TimeOffPanel from '../schedule/TimeOffPanel';

const TIME_API = `${API_BASE_URL}/make-server-3eae23a6/time-tracking`;
import {
  Briefcase, Bell, MessageSquare, Settings, Clock, Star,
  ArrowUpRight, ClipboardList, CheckCircle, Calendar,
  Target, FileText, Download, ChevronRight, Search, Filter,
  Home, BarChart3, Award, Sparkles, DollarSign, AlertTriangle,
  Receipt as ReceiptIcon, Shield, Truck, HardHat, Wrench,
  Users as UsersIcon, Building2, Package as PackageIcon,
} from 'lucide-react';
import { ChartContainer } from '../ChartContainer';
import { PrimaryButton } from '../ui/button/PrimaryButton';
import { SecondaryButton } from '../ui/button/SecondaryButton';
import { AreaChart, Area, XAxis, YAxis, CartesianGrid, Tooltip } from 'recharts';
import LogoMarquee from '../LogoMarquee';
import AdvertisingMarquee from '../AdvertisingMarquee';
import AdvertisingVideoReel from '../AdvertisingVideoReel';
import ReferralRewards from '../ReferralRewards';
import AddJobPhotosButton from '../AddJobPhotosButton';
import PortalSettings from './PortalSettings';
import { API_BASE_URL } from '../../lib/apiConfig';
import { useAuth } from '../../contexts/AuthContext';
import { NavigationContext } from '../../App';
import AdminAlertsPanel from '../AdminAlertsPanel';
import { ADMIN_SECTIONS, ADMIN_SECTION_GROUPS } from '../../lib/adminAccess';
import { UNDER_APP_HEADER } from '../../lib/underAppHeader';

/**
 * An icon per admin section, keyed by route.
 *
 * Kept here rather than in `adminAccess.ts` so that file stays free of
 * imports — it is policy, and the test imports it directly under node. Named
 * imports rather than a lookup into lucide's whole `icons` object, so the
 * bundle still carries only these.
 */
const SECTION_ICONS: Record<string, typeof Home> = {
  'admin-alerts': AlertTriangle,
  'work-request-hub': ClipboardList,
  'messages': MessageSquare,
  'work-board': Target,
  'master-schedule': Calendar,
  'admin-portal': Truck,
  'job-tracking-hub': HardHat,
  'pipeline': BarChart3,
  'service-scheduling': Calendar,
  'customers': UsersIcon,
  'unified-crm': UsersIcon,
  'reviews': Star,
  'portal-management': Building2,
  'quote-prep': FileText,
  'estimates': FileText,
  'invoices': ReceiptIcon,
  'purchase-orders': PackageIcon,
  'job-financial-tracker': DollarSign,
  'materials-center': PackageIcon,
  'supplier-management-hub': Truck,
  'pricing-settings': Wrench,
  'hr-employee-hub': UsersIcon,
  'time-tracking': Clock,
};

/**
 * WHICH TAB, IN THE URL.
 *
 * Eric, 2026-12-09: *"yes make the timesheet tab linkable"*. The portal always
 * opened on Dashboard, so "go to your timesheet and fix Tuesday" was four
 * sentences of directions and a sideways swipe on a phone. Now
 * `/employee-portal?tab=timesheet` opens on it, and it can be bookmarked or
 * texted to somebody.
 *
 * WHY THESE IDS LIVE HERE AND NOT ONLY IN THE ROW
 *
 * The row below carries labels, icons and the order they are shown in, which is
 * a different question from "what may `?tab=` say". An unknown value falls back
 * to Dashboard rather than rendering a portal with no body —
 * `tests/portalTabLinks` holds this list and the row to the same set of ids, so
 * a tab added to one and not the other is caught rather than quietly
 * unreachable by link.
 */
const TAB_IDS = [
  'dashboard', 'admin-alerts', 'admin-sections', 'schedule', 'tasks', 'timesheet',
  'receipts', 'documents', 'plan-tracker', 'plan-builder', 'performance',
  'messages', 'referrals', 'investments', 'guide',
] as const;
type TabId = typeof TAB_IDS[number];

/** The two an ordinary employee does not have, so a link cannot hand them one. */
const ADMIN_ONLY_TABS = new Set<TabId>(['admin-alerts', 'admin-sections']);

/**
 * The tab asked for by the address bar, or null.
 *
 * Wrapped because this runs on first render: a `window.location` that cannot be
 * read — a server render, a sandboxed frame — must cost the portal nothing more
 * than its default tab.
 */
function tabFromUrl(): TabId | null {
  try {
    const asked = new URLSearchParams(window.location.search).get('tab');
    return asked && (TAB_IDS as readonly string[]).includes(asked) ? asked as TabId : null;
  } catch {
    return null;
  }
}

export default function EmployeePortalView() {
  
  // Messages system
  const { unread: unreadMessages, clearUnread } = usePortalMessages('', '');
  const [activeTab, setActiveTab] = useState<TabId>(() => tabFromUrl() ?? 'dashboard');
  const [showPortalSettings, setShowPortalSettings] = useState(false);
  const [settingsSection, setSettingsSection] = useState<'account' | 'notifications'>('account');

  // Mock employee data — pulled from RoleSwitcher demo profile if present
  // ---------------------------------------------------------------------------
  // The time clock, and the hours behind it.
  //
  // `time-tracking.tsx` has had punch-in, punch-out, breaks, entries, approval
  // and payroll all along — this screen simply never called any of it. The Clock
  // In button had no handler and every figure below was a literal.
  //
  // Hours are billed to work orders, and a work order here is a work request.
  // The rule that governs the whole timesheet: the hours allocated across work
  // orders must equal the hours actually clocked. The server enforces that; this
  // screen's job is to make the gap visible while it is being corrected.
  // ---------------------------------------------------------------------------
  const { user, session, isAdmin } = useAuth();

  /*
   * THE URL FOLLOWS THE TAB.
   *
   * `replaceState` rather than `pushState`: somebody reading four tabs should
   * not have to press Back four times to leave the portal, and the only thing
   * this has to get right is that the address bar matches what is on screen
   * when they copy it. Dashboard drops the parameter instead of writing
   * `?tab=dashboard`, so the plain portal link stays the plain portal link.
   *
   * The pathname is left exactly as it is. `App.tsx` routes on pathname alone,
   * so rewriting it here would be navigating.
   */
  useEffect(() => {
    try {
      const url = new URL(window.location.href);
      if (activeTab === 'dashboard') url.searchParams.delete('tab');
      else url.searchParams.set('tab', activeTab);
      if (url.toString() !== window.location.href) {
        window.history.replaceState(window.history.state, '', url.toString());
      }
    } catch {
      /* An address bar we cannot write is not worth a broken portal. */
    }
  }, [activeTab]);

  /* Back and forward move between tabs, because the URL said they would.
     `App.tsx` listens for this too and re-reads the PATHNAME; a query-only
     change leaves it on this page, which is why the tab has to read it here. */
  useEffect(() => {
    const onPop = () => setActiveTab(tabFromUrl() ?? 'dashboard');
    window.addEventListener('popstate', onPop);
    return () => window.removeEventListener('popstate', onPop);
  }, []);

  /* A link to an administrator's tab, opened by somebody who is not one, lands
     on their dashboard. The tab bodies are already guarded on `isAdmin` — this
     is so the answer is a portal rather than a blank panel. */
  useEffect(() => {
    if (!isAdmin && ADMIN_ONLY_TABS.has(activeTab)) setActiveTab('dashboard');
  }, [isAdmin, activeTab]);
  /**
   * THE ADMIN BADGE ON AN EMPLOYEE'S DASHBOARD.
   *
   * Eric, 2026-12-05: *"an admin should have a employee dash board and then be
   * able to access any things the are allowed to from that spot ... they
   * should have all the admin alerts in that screen as a admion employee ...
   * they should have a button to bring them to each section they have access
   * to."*
   *
   * Before this, an administrator signing in landed on `owners-dashboard` —
   * the owner's control centre, twenty-one tabs with no role check in the
   * file. They now land here, on their own work: shifts, timesheet, the work
   * orders assigned to them. These two extra tabs are what makes them an
   * ADMIN employee rather than just an employee:
   *
   *   admin-alerts     the whole `AdminAlertsPanel`, the same one the owner
   *                    reads, badged with its own unread count
   *   admin-sections   a button to each section they may open, generated from
   *                    `ADMIN_SECTIONS` — the other half of the list that
   *                    `App.tsx` gates on, so the buttons cannot offer a page
   *                    the gate will refuse
   *
   * The owner sees them too. Nothing is taken from him; his own home is still
   * the Command Center, and when he opens his employee portal the alerts are
   * there rather than only on another screen.
   */
  const { navigate } = useContext(NavigationContext);
  const [adminAlertCount, setAdminAlertCount] = useState(0);
  const [employee, setEmployee] = useState<any>(null);
  const [activeEntry, setActiveEntry] = useState<any>(null);
  const [entries, setEntries] = useState<any[]>([]);
  const [myWorkOrders, setMyWorkOrders] = useState<any[]>([]);
  /**
   * TODAY'S APPOINTMENTS, AND THE JOB THIS SHIFT IS AGAINST.
   *
   * Eric, 2026-12-01: *"cant the portals attache the active jobs and clock in
   * and out"*. A crew booked through the pipeline is booked as one appointment
   * per person, and the server now returns those as `myDay` alongside the work
   * orders — so this screen can open on "you are at 14 Mill Street at 8am"
   * instead of a list somebody has to search.
   *
   * The job is chosen BEFORE punching in, which is what lets the whole shift
   * land on it automatically: punch-out seeds the allocation from the job the
   * entry was punched in against. The alternative — clock on now, split it
   * later — is the thing that leaves hours unassigned and payroll short.
   */
  const [myDay, setMyDay] = useState<any[]>([]);
  const [jobForShift, setJobForShift] = useState<string>('');
  const [clockBusy, setClockBusy] = useState(false);
  const [timeLoading, setTimeLoading] = useState(true);
  const [timeError, setTimeError] = useState<string | null>(null);
  // The entry being re-split, and the rows as they are being edited.
  const [editingEntryId, setEditingEntryId] = useState<string | null>(null);
  const [draftRows, setDraftRows] = useState<Array<{ workOrderId: string; hours: string; note: string }>>([]);
  const [savingRows, setSavingRows] = useState(false);

  // Ticks only while the clock is running. A punch card that shows a frozen
  // number is worse than one that shows none — the whole point is watching the
  // shift accumulate.
  const [nowTick, setNowTick] = useState(() => Date.now());
  useEffect(() => {
    if (!activeEntry?.punchIn) return;
    const id = setInterval(() => setNowTick(Date.now()), 1000);
    return () => clearInterval(id);
  }, [activeEntry?.punchIn]);

  const elapsed = (() => {
    if (!activeEntry?.punchIn) return null;
    const ms = Math.max(0, nowTick - new Date(activeEntry.punchIn).getTime());
    const h = Math.floor(ms / 3600000);
    const m = Math.floor((ms % 3600000) / 60000);
    const s = Math.floor((ms % 60000) / 1000);
    return { h, m, s, hours: Math.round((ms / 3600000) * 100) / 100 };
  })();

  /**
   * When to put the punch-out prompt up.
   *
   * The server decides everything that counts — what gets auto-closed and what
   * payroll will accept — in `shiftLimits.ts`. This number only decides when a
   * reminder appears, and it lives here so the reminder appears the moment the
   * running clock crosses eight rather than waiting for the next page load.
   * Being generous with it is harmless; nothing here shortens anybody's day.
   */
  const NUDGE_AFTER_HOURS = 8;
  const overdue = Boolean(activeEntry && elapsed && elapsed.hours >= NUDGE_AFTER_HOURS);

  const authHeaders = () => ({ Authorization: `Bearer ${session?.access_token || ''}`, 'Content-Type': 'application/json' });
  const employeeId = String(employee?.id || user?.id || '');

  const loadTime = async () => {
    if (!session?.access_token || !user?.id) { setTimeLoading(false); return; }
    setTimeError(null);
    try {
      const id = user.id;
      const [empRes, entRes, woRes] = await Promise.all([
        fetch(`${TIME_API}/employees/${encodeURIComponent(id)}`, { headers: authHeaders() }),
        fetch(`${TIME_API}/entries?employeeId=${encodeURIComponent(id)}`, { headers: authHeaders() }),
        fetch(`${TIME_API}/my-work-orders/${encodeURIComponent(id)}`, { headers: authHeaders() }),
      ]);
      const emp = await empRes.json().catch(() => ({}));
      const ent = await entRes.json().catch(() => ({}));
      const wos = await woRes.json().catch(() => ({}));
      setEmployee(emp?.employee || null);
      setActiveEntry(emp?.activeEntry || ent?.activeEntry || null);
      setEntries(Array.isArray(ent?.entries) ? ent.entries : []);
      setMyWorkOrders(Array.isArray(wos?.workOrders) ? wos.workOrders : []);
      const day = Array.isArray(wos?.myDay) ? wos.myDay : [];
      setMyDay(day);
      /* Pre-selected only when there is exactly one job today. Two jobs is a
         choice the person has to make — guessing would put somebody's morning
         on the wrong customer. */
      setJobForShift((chosen) => {
        if (chosen) return chosen;
        const ids: string[] = [...new Set<string>(day.map((a: any) => String(a.workRequestId || '')).filter(Boolean))];
        return ids.length === 1 ? ids[0] : '';
      });
    } catch (e: any) {
      setTimeError(e?.message || 'Could not load your time records.');
    } finally {
      setTimeLoading(false);
    }
  };
  useEffect(() => { void loadTime(); }, [session?.access_token, user?.id]);

  const punch = async (direction: 'in' | 'out') => {
    if (clockBusy || !employeeId) return;
    setClockBusy(true);
    try {
      const res = await fetch(`${TIME_API}/punch-${direction}`, {
        method: 'POST',
        headers: authHeaders(),
        /* The job rides along on the way in, so the hours are attached from the
           first minute rather than reconciled at the end of the week. */
        body: JSON.stringify(
          direction === 'in' && jobForShift
            ? { employeeId, workRequestId: jobForShift }
            : { employeeId },
        ),
      });
      const j = await res.json().catch(() => ({}));
      if (!res.ok || !j?.success) throw new Error(j?.error || `Could not punch ${direction}.`);
      toast.success(direction === 'in' ? 'Punched in.' : `Punched out — ${j.timeEntry?.totalHours ?? 0}h recorded.`);
      await loadTime();
    } catch (e: any) {
      toast.error(e?.message || `Could not punch ${direction}.`);
    } finally { setClockBusy(false); }
  };

  const beginEditing = (entry: any) => {
    setEditingEntryId(entry.id);
    setDraftRows(
      (Array.isArray(entry.allocations) && entry.allocations.length
        ? entry.allocations
        : [{ workOrderId: '', hours: String(entry.totalHours ?? ''), note: '' }]
      ).map((a: any) => ({ workOrderId: String(a.workOrderId || ''), hours: String(a.hours ?? ''), note: String(a.note || '') })),
    );
  };

  const draftTotal = draftRows.reduce((sum, r) => sum + (Number(r.hours) || 0), 0);
  const editingEntry = entries.find((e: any) => e.id === editingEntryId) || null;
  const entryTotal = Number(editingEntry?.totalHours || 0);
  // The number the whole screen turns on. Shown live so the gap is being closed
  // in front of the person, not discovered when Save is refused.
  const unallocated = Math.round((entryTotal - draftTotal) * 100) / 100;
  // Every row must name a work order and carry hours. A row with hours and no
  // work order still counts toward the total, so without this the seeded row
  // balanced at the full shift while the request it would send was empty.
  const rowsComplete = draftRows.length > 0 && draftRows.every((r) => r.workOrderId && Number(r.hours) > 0);
  // A partial split is a legitimate thing to save — you may be assigning a day
  // across three jobs and only know two of them so far. Only over-allocation is
  // refused, because billing more hours than were worked is never in progress,
  // it is just wrong.
  const canSave = rowsComplete && unallocated >= -0.01;
  // Balance is what payroll needs, not what saving needs.
  const balanced = Math.abs(unallocated) <= 0.01 && rowsComplete;

  const submitToPayroll = async (entryId: string) => {
    if (savingRows) return;
    setSavingRows(true);
    try {
      const res = await fetch(`${TIME_API}/entries/${encodeURIComponent(entryId)}/submit`, {
        method: 'POST', headers: authHeaders(),
      });
      const j = await res.json().catch(() => ({}));
      if (!res.ok || !j?.success) throw new Error(j?.error || 'Could not send this shift to payroll.');
      toast.success('Sent to payroll.');
      await loadTime();
    } catch (e: any) {
      toast.error(e?.message || 'Could not send this shift to payroll.');
    } finally { setSavingRows(false); }
  };

  const saveAllocations = async () => {
    if (!editingEntryId || savingRows || !canSave) return;
    setSavingRows(true);
    try {
      const res = await fetch(`${TIME_API}/entries/${encodeURIComponent(editingEntryId)}/allocations`, {
        method: 'PATCH', headers: authHeaders(),
        body: JSON.stringify({
          allocations: draftRows
            .filter((r) => r.workOrderId && Number(r.hours) > 0)
            .map((r) => ({ workOrderId: r.workOrderId, hours: Number(r.hours), note: r.note })),
        }),
      });
      const j = await res.json().catch(() => ({}));
      if (!res.ok || !j?.success) throw new Error(j?.error || 'Could not save the split.');
      toast.success('Hours split saved.');
      setEditingEntryId(null);
      await loadTime();
    } catch (e: any) {
      toast.error(e?.message || 'Could not save the split.');
    } finally { setSavingRows(false); }
  };

  /**
   * CORRECTING A SHIFT, AND WRITING UP A DAY NOBODY CLOCKED.
   *
   * Eric, 2026-12-09: *"in the eymployee portal can you please allow a screnn
   * for the clock in's to be ajusted and tied to a job by the eymployee"*.
   *
   * Tying hours to a job was already here — the split editor below. The TIMES
   * were not: until now only an administrator could move them, so the
   * auto-closed shift on this very screen told people to go and ask somebody
   * else to fix their own forgotten punch-out.
   *
   * Both forms send a local date and two HH:MM times, which is what the server
   * reads them back as (`readShiftWindow`). Anything cleverer with time zones
   * puts a New Hampshire evening on the wrong day.
   */
  const [editingTimesId, setEditingTimesId] = useState<string | null>(null);
  const [timesDraft, setTimesDraft] = useState({ date: '', start: '', finish: '', breakMinutes: '0', hours: '', reason: '' });
  const [savingTimes, setSavingTimes] = useState(false);
  const [addingDay, setAddingDay] = useState(false);
  const [dayDraft, setDayDraft] = useState({ date: '', start: '', finish: '', breakMinutes: '0', workRequestId: '', note: '' });

  const pad2 = (n: number) => String(n).padStart(2, '0');
  const dateInputValue = (iso?: string | Date) => {
    const d = iso instanceof Date ? iso : new Date(iso || '');
    return Number.isNaN(d.getTime()) ? '' : `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())}`;
  };
  const timeInputValue = (iso?: string) => {
    const d = new Date(iso || '');
    return Number.isNaN(d.getTime()) ? '' : `${pad2(d.getHours())}:${pad2(d.getMinutes())}`;
  };
  const todayInput = () => dateInputValue(new Date());

  const beginTimes = (entry: any) => {
    // One editor at a time. Both open on the same shift is two forms arguing
    // about the same hours.
    setEditingEntryId(null);
    setEditingTimesId(entry.id);
    setTimesDraft({
      date: dateInputValue(entry.punchIn),
      start: timeInputValue(entry.punchIn),
      /* An auto-closed shift's finish is a placeholder, so it is left blank
         rather than offered as a number that looks like a record. */
      finish: entry.needsReview ? '' : timeInputValue(entry.punchOut),
      breakMinutes: String(Number(entry.breakMinutes || 0)),
      /* A day entered as hours is corrected as hours — the server takes
         either, and offering two empty time boxes for a day that never had
         any is asking somebody to invent them. */
      hours: isHoursOnly(entry) ? String(Number(entry.totalHours || 0)) : '',
      reason: '',
    });
  };

  const saveTimes = async () => {
    if (!editingTimesId || savingTimes) return;
    setSavingTimes(true);
    try {
      const res = await fetch(`${TIME_API}/entries/${encodeURIComponent(editingTimesId)}/times`, {
        method: 'POST', headers: authHeaders(),
        /* Hours OR times, never both — the server reads whichever came and
           keeps the record honest about which kind of day it is. */
        body: JSON.stringify({
          date: timesDraft.date,
          reason: timesDraft.reason,
          ...(timesDraft.hours
            ? { hours: Number(timesDraft.hours) }
            : {
              start: timesDraft.start,
              finish: timesDraft.finish,
              breakMinutes: Number(timesDraft.breakMinutes) || 0,
            }),
        }),
      });
      const j = await res.json().catch(() => ({}));
      if (!res.ok || !j?.success) throw new Error(j?.error || 'Could not correct that shift.');
      toast.success(`Corrected — ${j.totalHours}h.`);
      /* The split was built against the old total, so say so rather than
         letting payroll refuse it later with no explanation. */
      if (j.splitNeedsRedoing) {
        toast.message('The hours split no longer adds up to this shift — split it again before payroll.');
      }
      setEditingTimesId(null);
      await loadTime();
    } catch (e: any) {
      toast.error(e?.message || 'Could not correct that shift.');
    } finally { setSavingTimes(false); }
  };

  const addMissedDay = async () => {
    if (savingTimes || !employeeId) return;
    setSavingTimes(true);
    try {
      const res = await fetch(`${TIME_API}/entries/manual`, {
        method: 'POST', headers: authHeaders(),
        body: JSON.stringify({
          employeeId,
          date: dayDraft.date,
          start: dayDraft.start,
          finish: dayDraft.finish,
          breakMinutes: Number(dayDraft.breakMinutes) || 0,
          workRequestId: dayDraft.workRequestId,
          note: dayDraft.note,
        }),
      });
      const j = await res.json().catch(() => ({}));
      if (!res.ok || !j?.success) throw new Error(j?.error || 'Could not add that day.');
      toast.success(`${j.entry?.totalHours ?? 0}h added — payroll has it to approve.`);
      setAddingDay(false);
      setDayDraft({ date: '', start: '', finish: '', breakMinutes: '0', workRequestId: '', note: '' });
      await loadTime();
    } catch (e: any) {
      toast.error(e?.message || 'Could not add that day.');
    } finally { setSavingTimes(false); }
  };

  const timesComplete = Boolean(
    timesDraft.date && (Number(timesDraft.hours) > 0 || (timesDraft.start && timesDraft.finish)),
  );
  const dayComplete = Boolean(dayDraft.date && dayDraft.start && dayDraft.finish);

  // One field style for both forms, and tall enough to hit on a phone.
  const timeField = 'mt-1 min-h-11 w-full rounded-lg border border-gray-700 bg-[#1a1a1a] px-3 text-sm text-white';
  const timeLabel = 'block text-xs font-semibold uppercase tracking-wide text-gray-500';

  const employeeInfo = {
    name: String(employee?.name || user?.user_metadata?.full_name || user?.email || 'Employee'),
    email: String(user?.email || ''),
    phone: String(employee?.phoneNumber || ''),
    position: String(employee?.role || 'Employee'),
    department: String(employee?.department || ''),
    employeeId: String(employee?.id || ''),
    hireDate: employee?.createdAt ? new Date(employee.createdAt).toLocaleDateString(undefined, { month: 'long', year: 'numeric' }) : '',
    manager: '',
    rating: null,
  };

  // Hours by week, counted from real shifts. The seven-week curve that used to
  // sit here (42, 40, 45, 38…) was drawn, and "overtime" was invented alongside
  // it. Anything past 40 in a week is shown as overtime; below that there is
  // none, which is arithmetic rather than a guess.
  const hoursData = (() => {
    const byWeek = new Map<string, { week: string; hours: number; overtime: number; sort: string }>();
    for (const e of entries) {
      if (!e?.punchIn) continue;
      const d = new Date(e.punchIn);
      if (Number.isNaN(d.getTime())) continue;
      const monday = new Date(d);
      monday.setDate(d.getDate() - ((d.getDay() + 6) % 7));
      const sort = monday.toISOString().slice(0, 10);
      const row = byWeek.get(sort) || { week: monday.toLocaleDateString(undefined, { month: 'short', day: 'numeric' }), hours: 0, overtime: 0, sort };
      row.hours += Number(e.totalHours || 0);
      byWeek.set(sort, row);
    }
    return [...byWeek.values()]
      .sort((a, b) => a.sort.localeCompare(b.sort))
      .slice(-8)
      .map((r) => ({ ...r, hours: Math.round(r.hours * 100) / 100, overtime: Math.max(0, Math.round((r.hours - 40) * 100) / 100) }));
  })();

  const thisWeekStart = (() => { const d = new Date(); d.setDate(d.getDate() - ((d.getDay() + 6) % 7)); d.setHours(0, 0, 0, 0); return d; })();
  const hoursThisWeek = Math.round(entries
    .filter((e: any) => e?.punchIn && new Date(e.punchIn) >= thisWeekStart)
    .reduce((s: number, e: any) => s + Number(e.totalHours || 0), 0) * 100) / 100;
  // The number that matters most on this screen: hours clocked but not yet
  // attributed to a job, and therefore not yet billable to anyone.
  const unbilledHours = Math.round(entries.reduce((s: number, e: any) => {
    const alloc = (Array.isArray(e.allocations) ? e.allocations : []).reduce((x: number, a: any) => x + Number(a.hours || 0), 0);
    return s + Math.max(0, Number(e.totalHours || 0) - alloc);
  }, 0) * 100) / 100;

  const stats = [
    { label: 'Hours This Week', value: String(hoursThisWeek), change: entries.length ? `${entries.length} shift${entries.length === 1 ? '' : 's'} recorded` : 'No shifts yet', trend: 'neutral', icon: Clock, color: 'blue' },
    { label: 'Unbilled Hours', value: String(unbilledHours), change: unbilledHours > 0 ? 'needs splitting to a work order' : 'all hours assigned', trend: 'neutral', icon: ClipboardList, color: 'orange' },
    { label: 'Work Orders', value: String(myWorkOrders.length), change: myWorkOrders.length ? 'assigned to you' : 'none assigned', trend: 'neutral', icon: CheckCircle, color: 'green' },
    { label: 'Status', value: activeEntry ? 'On the clock' : 'Clocked out', change: activeEntry ? `since ${new Date(activeEntry.punchIn).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })}` : '—', trend: 'neutral', icon: Star, color: 'yellow' },
  ];

  // Today's schedule
  const todaySchedule = [
    {
      id: 'SCH-001',
      title: 'Team Stand-up Meeting',
      time: '9:00 AM',
      duration: '30 min',
      location: 'Conference Room A',
      type: 'meeting',
      status: 'upcoming'
    },
    {
      id: 'SCH-002',
      title: 'Site Inspection - Downtown Office',
      time: '10:30 AM',
      duration: '2 hours',
      location: '123 Main St',
      type: 'field-work',
      status: 'upcoming'
    },
    {
      id: 'SCH-003',
      title: 'Lunch Break',
      time: '12:30 PM',
      duration: '1 hour',
      location: 'Off-site',
      type: 'break',
      status: 'upcoming'
    },
    {
      id: 'SCH-004',
      title: 'Project Review with Client',
      time: '2:00 PM',
      duration: '1 hour',
      location: 'Virtual - Zoom',
      type: 'meeting',
      status: 'upcoming'
    }
  ];

  // Active tasks
  const activeTasks = [
    {
      id: 'TASK-089',
      title: 'Complete safety inspection report',
      project: 'Commercial Office Renovation',
      priority: 'high',
      dueDate: '2024-02-02',
      progress: 75,
      status: 'in-progress'
    },
    {
      id: 'TASK-091',
      title: 'Review contractor bids',
      project: 'Residential Complex Phase 2',
      priority: 'high',
      dueDate: '2024-02-02',
      progress: 40,
      status: 'in-progress'
    },
    {
      id: 'TASK-092',
      title: 'Update project timeline',
      project: 'Retail Space Expansion',
      priority: 'medium',
      dueDate: '2024-02-03',
      progress: 60,
      status: 'in-progress'
    },
    {
      id: 'TASK-093',
      title: 'Prepare material order list',
      project: 'Industrial Facility Upgrade',
      priority: 'medium',
      dueDate: '2024-02-05',
      progress: 20,
      status: 'not-started'
    }
  ];

  // Recent documents
  const recentDocuments = [
    {
      id: 'DOC-156',
      name: 'Safety Training Certificate 2024',
      type: 'certificate',
      uploadedDate: '2024-01-28',
      size: '2.4 MB'
    },
    {
      id: 'DOC-148',
      name: 'Employment Contract - Updated',
      type: 'contract',
      uploadedDate: '2024-01-25',
      size: '1.8 MB'
    },
    {
      id: 'DOC-142',
      name: 'W-2 Form 2023',
      type: 'tax-document',
      uploadedDate: '2024-01-20',
      size: '0.5 MB'
    }
  ];

  const getStatusColor = (status: string) => {
    switch (status) {
      case 'in-progress': return 'bg-blue-500/20 text-blue-400 border-blue-500/30';
      case 'not-started': return 'bg-gray-500/20 text-gray-400 border-gray-500/30';
      case 'completed': return 'bg-green-500/20 text-green-400 border-green-500/30';
      case 'upcoming': return 'bg-yellow-500/20 text-yellow-400 border-yellow-500/30';
      default: return 'bg-gray-500/20 text-gray-400 border-gray-500/30';
    }
  };

  const getPriorityColor = (priority: string) => {
    switch (priority) {
      case 'high': return 'bg-red-500/20 text-red-400 border-red-500/30';
      case 'medium': return 'bg-yellow-500/20 text-yellow-400 border-yellow-500/30';
      case 'low': return 'bg-green-500/20 text-green-400 border-green-500/30';
      default: return 'bg-gray-500/20 text-gray-400 border-gray-500/30';
    }
  };

  const getTypeIcon = (type: string) => {
    switch (type) {
      case 'meeting': return '🤝';
      case 'field-work': return '🏗️';
      case 'break': return '☕';
      default: return '📋';
    }
  };

  const getStatColor = (color: string) => {
    switch (color) {
      case 'orange': return 'bg-[#ea580c]/20 text-[#ea580c]';
      case 'green': return 'bg-green-500/20 text-green-400';
      case 'blue': return 'bg-blue-500/20 text-blue-400';
      case 'yellow': return 'bg-yellow-500/20 text-yellow-400';
      default: return 'bg-gray-500/20 text-gray-400';
    }
  };

  return (
    <div className="w-full min-h-screen bg-[#0A0A0A]">
      {/* Logo Marquee */}
      <LogoMarquee speed={30} />

      {/* Advertising Text Banner */}
      <AdvertisingMarquee placement="employee-portal" dismissible />

      {/* Advertising Video Reel - Floating Widget */}
      <AdvertisingVideoReel placement="employee-portal" maxVideos={5} autoPlay={false} />

      {/* Header */}
      <header className="bg-[#1a1a1a] border-b border-gray-800 sticky z-30" style={UNDER_APP_HEADER}>
        <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8">
          <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2 min-h-16 py-2">
            {/* Logo and Employee Name */}
            <div className="flex items-center gap-3">
              <div className="w-10 h-10 bg-gradient-to-br from-[#ea580c] to-orange-600 rounded-lg flex items-center justify-center">
                <Briefcase className="w-6 h-6 text-white" />
              </div>
              <div>
                <h1 className="text-lg font-bold text-white">{employeeInfo.name}</h1>
                <p className="text-xs text-gray-400">{employeeInfo.position}</p>
              </div>
            </div>

            {/* Right side actions */}
            <div className="flex items-center gap-3">
              <button aria-label="Notifications" onClick={() => { setSettingsSection('notifications'); setShowPortalSettings(true); }} className="relative inline-flex items-center justify-center min-w-11 min-h-11 text-gray-400 hover:text-white hover:bg-gray-800 rounded-lg transition-colors">
                <Bell className="w-5 h-5" />
                <span className="absolute top-1 right-1 w-2 h-2 bg-[#ea580c] rounded-full"></span>
              </button>
              <button className="relative inline-flex items-center justify-center min-w-11 min-h-11 text-gray-400 hover:text-white hover:bg-gray-800 rounded-lg transition-colors">
                <MessageSquare className="w-5 h-5" />
                <span className="absolute top-1 right-1 w-2 h-2 bg-blue-500 rounded-full"></span>
              </button>
              <button aria-label="Settings" onClick={() => { setSettingsSection('account'); setShowPortalSettings(true); }} className="inline-flex items-center justify-center min-w-11 min-h-11 text-gray-400 hover:text-white hover:bg-gray-800 rounded-lg transition-colors">
                <Settings className="w-5 h-5" />
              </button>
            </div>
          </div>

          {/* Navigation Tabs */}
          {/* gap-2 on a phone. The crowding check found these tabs 4px
              apart, which is the gap deciding the tap rather than the aim. */}
          {/*
            ELEVEN TABS ON A 390px SCREEN.

            Eric, 2026-12-02: *"the emyployee portals buttons are vertical and
            jammed together"*. This was a plain flex row. A flex item shrinks
            below its content by default, so eleven of them on a phone squeezed
            until each label wrapped inside its own button — the same one-letter-
            per-line shape as the contract buttons on 2026-11-29.

            The row scrolls sideways instead, which is the pattern AdminPortalView
            already documents: overflow-x-auto on the row, shrink-0 on each tab so
            the scroll can actually engage, whitespace-nowrap so a label never
            wraps. The smoke harness cannot judge this — the 44px floor is behind
            @media (pointer: coarse), which a desktop browser never matches.
          */}
          <nav className="flex flex-nowrap gap-2 sm:gap-1 -mb-px overflow-x-auto">
            {[
              { id: 'dashboard', label: 'Dashboard', icon: Home },
              /* An administrator's two, straight after their own dashboard so
                 the alerts are reachable without scrolling the row. Spread in
                 rather than filtered out, so an ordinary employee's portal is
                 byte-for-byte the row it was. */
              ...(isAdmin ? [
                { id: 'admin-alerts', label: 'Admin Alerts', icon: AlertTriangle, badge: adminAlertCount },
                { id: 'admin-sections', label: 'Admin', icon: Shield },
              ] : []),
              { id: 'schedule', label: 'Schedule', icon: Calendar },
              { id: 'tasks', label: 'Tasks', icon: ClipboardList },
              { id: 'timesheet', label: 'Timesheet', icon: Clock },
              /* Beside the hours, because they are the two things somebody
                 records from a job: the time they put in and the money they
                 laid out. Eric: "as well ass add reciepts". */
              { id: 'receipts', label: 'Receipts', icon: ReceiptIcon },
              { id: 'documents', label: 'Documents', icon: FileText },
              { id: 'plan-tracker', label: 'Hour Banking', icon: BarChart3 },
              { id: 'plan-builder', label: 'Plans & Add-ons', icon: Sparkles },
              { id: 'performance', label: 'Performance', icon: BarChart3 },
              /*
                Messages was rendered and unreachable: the case existed, the state
                allowed it, and nothing ever set it. An employee had no way to
                reach the office from the portal at all.
              */
              { id: 'messages', label: 'Messages', icon: MessageSquare },
              { id: 'referrals', label: 'Referrals', icon: Award },
              { id: 'investments', label: 'Investments', icon: DollarSign },
    { id: 'guide', label: 'Portal Guide', icon: FileText },
            ].map((tab) => {
              const Icon = tab.icon;
              return (
                <button
                  key={tab.id}
                  onClick={() => setActiveTab(tab.id as TabId)}
                  className={`shrink-0 whitespace-nowrap flex items-center gap-2 px-4 py-3 text-sm font-medium border-b-2 transition-colors ${
                    activeTab === tab.id
                      ? 'border-[#ea580c] text-[#ea580c]'
                      : 'border-transparent text-gray-400 hover:text-gray-300 hover:border-gray-700'
                  }`}
                >
                  <Icon className="w-4 h-4" />
                  {tab.label}
                  {'badge' in tab && Number(tab.badge) > 0 && (
                    <span className="ml-1 rounded-full bg-[#ea580c] px-2 py-0.5 text-[11px] font-bold leading-none text-white">
                      {Number(tab.badge)}
                    </span>
                  )}
                </button>
              );
            })}
          </nav>
        </div>
      </header>

      {/* Main Content */}
      <main className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-8">
        {/* Dashboard Tab */}
        {activeTab === 'guide' && <PortalFeatureGuide portal="employee" />}

        {/*
          THE ADMIN ALERTS, IN THIS SCREEN.

          The panel itself, not a summary of it and not a link to it — the same
          component the owner's dashboard mounts, so an approved quote waiting
          on a contract is actioned from here. It reports its unread count back
          up for the tab badge rather than being counted a second time.

          Guarded on `isAdmin` as well as the tab, because a tab is a value in
          state: without the guard, anything that set it would render the
          panel. The panel's own server calls are refused to a non-admin, but a
          screen that renders and then fails is a worse answer than a screen
          that does not render.
        */}
        {isAdmin && activeTab === 'admin-alerts' && (
          <AdminAlertsPanel onNavigate={navigate} onCountChange={setAdminAlertCount} />
        )}

        {/*
          A BUTTON TO EACH SECTION THEY HAVE ACCESS TO.

          Generated from `ADMIN_SECTIONS`, which is the same file `App.tsx`
          gates on. That is the whole point of it living in one place: a
          launcher written by hand drifts from the gate, and the first anybody
          hears of it is a button that bounces them back here.
        */}
        {isAdmin && activeTab === 'admin-sections' && (
          <div className="space-y-8">
            <div className="flex items-start gap-3">
              <div className="mt-0.5 flex h-10 w-10 flex-shrink-0 items-center justify-center rounded-xl bg-gradient-to-br from-[#ea580c] to-orange-700">
                <Shield className="h-5 w-5 text-white" />
              </div>
              <div>
                <h2 className="text-2xl font-bold text-white">Admin sections</h2>
                <p className="mt-1 text-sm text-gray-400">
                  Everything you can open. The owner keeps company ownership, who may
                  sign in, what things cost, and where the money lands.
                </p>
              </div>
            </div>

            {ADMIN_SECTION_GROUPS.map(group => {
              const sections = ADMIN_SECTIONS.filter(entry => entry.group === group);
              if (sections.length === 0) return null;
              return (
                <section key={group}>
                  <h3 className="mb-3 text-xs font-semibold uppercase tracking-[0.16em] text-gray-500">
                    {group}
                  </h3>
                  <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
                    {sections.map(entry => {
                      const SectionIcon = SECTION_ICONS[entry.route] || Shield;
                      return (
                        <button
                          key={entry.route}
                          type="button"
                          onClick={() => navigate(entry.route)}
                          className="group flex min-h-[88px] items-start gap-3 rounded-xl border border-[#2A2A2A] bg-[#1A1A1A] p-4 text-left transition-colors hover:border-[#ea580c]/50 hover:bg-[#1F1F1F]"
                        >
                          <SectionIcon className="mt-0.5 h-5 w-5 flex-shrink-0 text-[#ea580c]" />
                          <span className="min-w-0">
                            <span className="block font-semibold text-white">{entry.label}</span>
                            <span className="mt-0.5 block text-xs leading-5 text-gray-400">
                              {entry.description}
                            </span>
                          </span>
                          <ChevronRight className="mt-0.5 h-4 w-4 flex-shrink-0 text-gray-600 transition-colors group-hover:text-[#ea580c]" />
                        </button>
                      );
                    })}
                  </div>
                </section>
              );
            })}
          </div>
        )}

        {activeTab === 'dashboard' && (
          <div className="space-y-6">
            {/* ─── Punch clock ───────────────────────────────────────────────
                First thing on the dashboard, because it is the thing an employee
                opens this portal to do. It was previously a small button tucked
                into the welcome banner, which is a poor home for the one control
                that gets used twice a day, every day. */}
            <div className={`rounded-xl border p-6 transition ${
              overdue ? 'border-amber-500/40 bg-amber-500/5'
                : activeEntry ? 'border-green-500/30 bg-green-500/5'
                : 'border-gray-800 bg-[#1a1a1a]'
            }`}>
              {/* Eight hours in, ask — do not act. A ten-hour day is an ordinary
                  day here, so the prompt says "if you are done" and the punch
                  card carries on running either way. */}
              {overdue && (
                <div className="mb-5 flex items-start gap-3 rounded-lg border border-amber-500/30 bg-amber-500/10 p-4">
                  <AlertTriangle className="mt-0.5 h-5 w-5 shrink-0 text-amber-400" />
                  <div className="min-w-0">
                    <p className="text-sm font-semibold text-amber-200">
                      You have been on the clock {Math.floor(elapsed!.hours)} hours.
                    </p>
                    <p className="mt-1 text-sm text-amber-200/70">
                      Punch out if you are done for the day. If you are still working, carry on —
                      nothing is cut short, and this will ask again later.
                    </p>
                  </div>
                </div>
              )}

              {/* ─── Where you are today ──────────────────────────────────
                  The booked day, read from the appointments the office made
                  when it put a crew on the job. Shown before the clock because
                  it answers the question somebody opens this portal at seven in
                  the morning to ask. */}
              {myDay.length > 0 && !activeEntry && (
                <div className="mb-5 rounded-lg border border-blue-500/25 bg-blue-500/5 p-4">
                  <p className="text-xs font-semibold uppercase tracking-wide text-blue-300">
                    On site today
                  </p>
                  <div className="mt-3 space-y-2">
                    {myDay.map((a: any) => {
                      const job = myWorkOrders.find((w: any) => String(w.id) === String(a.workRequestId));
                      const picked = jobForShift === String(a.workRequestId);
                      return (
                        <button
                          key={a.appointmentId}
                          type="button"
                          onClick={() => setJobForShift(picked ? '' : String(a.workRequestId))}
                          disabled={!a.workRequestId}
                          className={`flex w-full items-start justify-between gap-3 rounded-lg border px-4 py-3 text-left transition disabled:cursor-not-allowed ${
                            picked
                              ? 'border-green-500/50 bg-green-500/10'
                              : 'border-gray-700 bg-black/20 hover:border-gray-600'
                          }`}
                        >
                          <span className="min-w-0">
                            <span className="block truncate text-sm font-semibold text-white">
                              {job?.title || a.workRequestId || 'A job'}
                            </span>
                            <span className="mt-0.5 block truncate text-xs text-gray-400">
                              {[a.time, a.hours ? `${a.hours}h` : '', a.address, a.crewSize > 1 ? `crew of ${a.crewSize}` : '']
                                .filter(Boolean).join(' · ')}
                            </span>
                          </span>
                          <span className={`shrink-0 rounded-full px-2 py-0.5 text-xs font-semibold ${
                            picked ? 'bg-green-500/20 text-green-300' : 'bg-gray-700/50 text-gray-400'
                          }`}>
                            {picked ? 'Clocking on to this' : 'Choose'}
                          </span>
                        </button>
                      );
                    })}
                  </div>
                  {myDay.length > 1 && !jobForShift && (
                    <p className="mt-3 text-xs text-gray-400">
                      Two jobs today — pick the one you are starting on. You can clock out and
                      back in for the second, or split the day on your timesheet afterwards.
                    </p>
                  )}
                </div>
              )}

              {/* Nothing booked for today, but jobs are assigned: still let the
                  shift be attached to one, rather than silently clocking on to
                  nothing and leaving the hours to be chased later. */}
              {myDay.length === 0 && myWorkOrders.length > 0 && !activeEntry && (
                <div className="mb-5">
                  <label className="block text-xs font-semibold uppercase tracking-wide text-gray-400">
                    Clocking on to
                  </label>
                  <select
                    value={jobForShift}
                    onChange={(e) => setJobForShift(e.target.value)}
                    className="mt-2 w-full rounded-lg border border-gray-700 bg-black/30 px-3 py-2 text-sm text-white"
                  >
                    <option value="">Not sure yet — I will assign the hours later</option>
                    {myWorkOrders.map((w: any) => (
                      <option key={w.id} value={String(w.id)}>
                        {w.title || w.id}{w.customer ? ` — ${w.customer}` : ''}
                      </option>
                    ))}
                  </select>
                </div>
              )}

              <div className="flex flex-wrap items-center justify-between gap-6">
                <div className="min-w-0">
                  <div className="flex items-center gap-2">
                    <span className={`h-2.5 w-2.5 rounded-full ${activeEntry ? 'animate-pulse bg-green-400' : 'bg-gray-600'}`} />
                    <p className="text-sm font-semibold uppercase tracking-wide text-gray-400">
                      {activeEntry ? 'On the clock' : 'Clocked out'}
                    </p>
                  </div>

                  {activeEntry && elapsed ? (
                    <>
                      <p className="mt-2 text-4xl font-bold tabular-nums text-white">
                        {String(elapsed.h).padStart(2, '0')}:{String(elapsed.m).padStart(2, '0')}
                        <span className="text-2xl text-gray-500">:{String(elapsed.s).padStart(2, '0')}</span>
                      </p>
                      <p className="mt-1 text-sm text-gray-400">
                        Started {new Date(activeEntry.punchIn).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })}
                        {' · '}{elapsed.hours}h so far
                      </p>
                      {/* Which job the hours are going to. Said out loud while
                          the clock runs, because the only cheap time to correct
                          it is before punching out. */}
                      <p className="mt-1 text-sm">
                        {activeEntry.projectId ? (
                          <span className="text-green-300">
                            Going to {activeEntry.projectTitle
                              || myWorkOrders.find((w: any) => String(w.id) === String(activeEntry.projectId))?.title
                              || activeEntry.projectId}
                          </span>
                        ) : (
                          <span className="text-yellow-300">
                            Not attached to a job — you will need to split this shift on your timesheet.
                          </span>
                        )}
                      </p>
                    </>
                  ) : (
                    <>
                      <p className="mt-2 text-4xl font-bold tabular-nums text-white">{hoursThisWeek}h</p>
                      <p className="mt-1 text-sm text-gray-400">
                        this week{entries.length ? ` · ${entries.length} shift${entries.length === 1 ? '' : 's'}` : ' · no shifts yet'}
                      </p>
                    </>
                  )}
                </div>

                <div className="flex flex-col items-stretch gap-2">
                  <button
                    type="button"
                    onClick={() => punch(activeEntry ? 'out' : 'in')}
                    disabled={clockBusy || timeLoading || !employeeId}
                    className={`inline-flex items-center justify-center gap-2 rounded-xl px-8 py-4 text-lg font-bold text-white shadow-lg transition disabled:cursor-not-allowed disabled:opacity-50 ${
                      activeEntry ? 'bg-red-600 hover:bg-red-500' : 'bg-green-600 hover:bg-green-500'
                    }`}
                  >
                    <Clock className="h-5 w-5" />
                    {clockBusy ? 'Working…' : activeEntry ? 'Punch out' : 'Punch in'}
                  </button>
                  {!employeeId && !timeLoading && (
                    <p className="max-w-[15rem] text-center text-xs text-yellow-400">
                      No employee record is linked to this account yet.
                    </p>
                  )}
                </div>
              </div>

              {/* The nudge that keeps payroll unblocked. Only shown when there is
                  actually something outstanding. */}
              {unbilledHours > 0 && (
                <button
                  type="button"
                  onClick={() => setActiveTab('timesheet')}
                  className="mt-5 flex w-full items-center justify-between gap-3 rounded-lg border border-yellow-500/20 bg-yellow-500/5 px-4 py-3 text-left transition hover:border-yellow-500/40"
                >
                  <span className="text-sm text-yellow-300">
                    <span className="font-bold tabular-nums">{unbilledHours}h</span> not yet assigned to a work order — payroll cannot take these.
                  </span>
                  <span className="whitespace-nowrap text-xs font-bold text-yellow-400">Split hours →</span>
                </button>
              )}
            </div>

            {/* Welcome Section */}
            <div className="bg-gradient-to-r from-[#ea580c] to-orange-600 rounded-xl p-6 text-white">
              <div className="flex items-start justify-between">
                <div>
                  <h2 className="text-2xl font-bold mb-2">Good morning, {employeeInfo.name.split(' ')[0]}!</h2>
                  <p className="text-white/90 mb-4">
                    You have {activeTasks.filter(t => t.status === 'in-progress').length} active tasks and {todaySchedule.length} scheduled events today
                  </p>
                  {/* On the home screen rather than buried in a menu: the crew
                      are on site with a phone in hand, and a photo that takes
                      three taps to find a home for is a photo nobody takes. */}
                  <div className="mb-4">
                    <AddJobPhotosButton
                      label="Add job photos"
                      className="flex items-center justify-center gap-2 px-4 py-2.5 rounded-xl text-sm font-semibold bg-white text-[#ea580c] hover:bg-white/90 transition disabled:opacity-40"
                    />
                  </div>
                  <div className="flex items-center gap-4 text-sm">
                    <div className="flex items-center gap-1">
                      <Star className="w-4 h-4 fill-current" />
                      <span className="font-semibold">{employeeInfo.rating}</span>
                      <span className="text-white/80">Performance</span>
                    </div>
                    <div className="w-px h-4 bg-white/30" />
                    <div className="text-white/80">
                      ID: <span className="font-semibold text-white">{employeeInfo.employeeId}</span>
                    </div>
                    <div className="w-px h-4 bg-white/30" />
                    <div className="text-white/80">
                      Employed since {employeeInfo.hireDate}
                    </div>
                  </div>
                </div>
                {/* The punch control lives in the clock card above. Two buttons
                    that do the same thing, one of which is the more prominent,
                    is a way to punch out by accident. */}
              </div>
            </div>

            {/* Stats Grid */}
            <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-4">
              {stats.map((stat, index) => {
                const Icon = stat.icon;
                return (
                  <div key={index} className="bg-[#1a1a1a] border border-gray-800 rounded-xl p-6">
                    <div className="flex items-start justify-between mb-4">
                      <div className={`p-3 rounded-lg ${getStatColor(stat.color)}`}>
                        <Icon className="w-5 h-5" />
                      </div>
                      {stat.trend === 'up' && <ArrowUpRight className="w-4 h-4 text-green-400" />}
                    </div>
                    <div className="space-y-1">
                      <p className="text-sm text-gray-400">{stat.label}</p>
                      <p className="text-2xl font-bold text-white">{stat.value}</p>
                      <p className="text-xs text-gray-500">{stat.change}</p>
                    </div>
                  </div>
                );
              })}
            </div>

            {/* Work Hours Chart */}
            <div className="bg-[#1a1a1a] border border-gray-800 rounded-xl p-6">
              <div className="flex items-center justify-between mb-6">
                <div>
                  <h3 className="text-lg font-bold text-white mb-1">Weekly Hours</h3>
                  <p className="text-sm text-gray-400">Track your work hours and overtime</p>
                </div>
                <SecondaryButton size="sm">
                  <Download className="w-4 h-4" />
                  Export Report
                </SecondaryButton>
              </div>
              <ChartContainer>
                <AreaChart data={hoursData} height={300}>
                  <defs>
                    <linearGradient id="empHoursGradientA" x1="0" y1="0" x2="0" y2="1">
                      <stop offset="5%" stopColor="#ea580c" stopOpacity={0.3} />
                      <stop offset="95%" stopColor="#ea580c" stopOpacity={0} />
                    </linearGradient>
                  </defs>
                  <CartesianGrid strokeDasharray="3 3" stroke="#333" />
                  <XAxis dataKey="week" stroke="#666" />
                  <YAxis stroke="#666" />
                  <Tooltip contentStyle={{ backgroundColor: '#1a1a1a', border: '1px solid #333', borderRadius: '8px' }} />
                  <Area key="hours-a" type="monotone" dataKey="hours" stroke="#ea580c" strokeWidth={2} fillOpacity={1} fill="url(#empHoursGradientA)" />
                </AreaChart>
              </ChartContainer>
            </div>

            {/* Today's Schedule & Active Tasks */}
            <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
              {/* Today's Schedule */}
              <div className="bg-[#1a1a1a] border border-gray-800 rounded-xl p-6">
                <div className="flex items-center justify-between mb-6">
                  <h3 className="text-lg font-bold text-white">Today's Schedule</h3>
                  <button
                    onClick={() => setActiveTab('schedule')}
                    className="text-sm text-[#ea580c] hover:text-orange-400 font-medium inline-flex items-center gap-1 min-h-11 px-2 -mr-2"
                  >
                    View All <ChevronRight className="w-4 h-4" />
                  </button>
                </div>
                <div className="space-y-3">
                  {todaySchedule.map((event) => (
                    <div key={event.id} className="p-4 bg-[#0A0A0A] border border-gray-800 rounded-lg hover:border-gray-700 transition-colors">
                      <div className="flex items-start gap-3">
                        <span className="text-2xl">{getTypeIcon(event.type)}</span>
                        <div className="flex-1">
                          <h4 className="text-sm font-semibold text-white mb-1">{event.title}</h4>
                          <div className="flex items-center gap-2 text-xs text-gray-400 mb-1">
                            <Clock className="w-3 h-3" />
                            <span>{event.time} • {event.duration}</span>
                          </div>
                          <p className="text-xs text-gray-500">{event.location}</p>
                        </div>
                        <span className={`px-2 py-1 text-xs rounded-full border ${getStatusColor(event.status)}`}>
                          {event.status}
                        </span>
                      </div>
                    </div>
                  ))}
                </div>
              </div>

              {/* Active Tasks */}
              <div className="bg-[#1a1a1a] border border-gray-800 rounded-xl p-6">
                <div className="flex items-center justify-between mb-6">
                  <h3 className="text-lg font-bold text-white">Active Tasks</h3>
                  <button
                    onClick={() => setActiveTab('tasks')}
                    className="text-sm text-[#ea580c] hover:text-orange-400 font-medium inline-flex items-center gap-1 min-h-11 px-2 -mr-2"
                  >
                    View All <ChevronRight className="w-4 h-4" />
                  </button>
                </div>
                <div className="space-y-3">
                  {activeTasks.slice(0, 3).map((task) => (
                    <div key={task.id} className="p-4 bg-[#0A0A0A] border border-gray-800 rounded-lg hover:border-gray-700 transition-colors">
                      <div className="flex items-start justify-between mb-2">
                        <div className="flex-1">
                          <h4 className="text-sm font-semibold text-white mb-1">{task.title}</h4>
                          <p className="text-xs text-gray-400">{task.project}</p>
                        </div>
                        <span className={`px-2 py-1 text-xs rounded-full border ${getPriorityColor(task.priority)}`}>
                          {task.priority}
                        </span>
                      </div>
                      <div className="flex items-center justify-between text-xs text-gray-500 mb-2">
                        <span>{task.id}</span>
                        <span>Due: {task.dueDate}</span>
                      </div>
                      <div className="flex items-center gap-2">
                        <div className="flex-1 bg-gray-800 rounded-full h-2">
                          <div 
                            className="bg-[#ea580c] h-2 rounded-full transition-all"
                            style={{ width: `${task.progress}%` }}
                          />
                        </div>
                        <span className="text-xs text-gray-400">{task.progress}%</span>
                      </div>
                    </div>
                  ))}
                </div>
              </div>
            </div>
          </div>
        )}

        {/* Schedule Tab */}
        {activeTab === 'schedule' && (
          <div className="space-y-6">
            {/*
              Time off sits above the calendar rather than below it, because
              the two moments a technician opens this tab are "when am I on"
              and "I cannot come in" — and the second one is urgent.
            */}
            <TimeOffPanel />

            <div className="flex items-center justify-between">
              <div>
                <h2 className="text-2xl font-bold text-white mb-1">My Schedule</h2>
                <p className="text-sm text-gray-400">View and manage your calendar</p>
              </div>
              <div className="flex gap-3">
                <SecondaryButton>
                  <Filter className="w-4 h-4" />
                  Filter
                </SecondaryButton>
                <PrimaryButton>
                  <Calendar className="w-4 h-4" />
                  Add Event
                </PrimaryButton>
              </div>
            </div>

            <div className="bg-[#1a1a1a] border border-gray-800 rounded-xl p-6">
              <h3 className="text-lg font-bold text-white mb-6">Today's Schedule</h3>
              <div className="space-y-4">
                {todaySchedule.map((event) => (
                  <div key={event.id} className="p-5 bg-[#0A0A0A] border border-gray-800 rounded-lg hover:border-gray-700 transition-colors">
                    <div className="flex items-start gap-4">
                      <div className="text-center min-w-[60px]">
                        <p className="text-sm font-semibold text-[#ea580c]">{event.time.split(' ')[0]}</p>
                        <p className="text-xs text-gray-500">{event.time.split(' ')[1]}</p>
                      </div>
                      <div className="flex-1">
                        <div className="flex items-start justify-between mb-2">
                          <div>
                            <h4 className="text-base font-semibold text-white mb-1">{event.title}</h4>
                            <p className="text-sm text-gray-400">{event.location}</p>
                          </div>
                          <span className={`px-3 py-1 text-xs rounded-full border ${getStatusColor(event.status)}`}>
                            {event.status}
                          </span>
                        </div>
                        <div className="flex items-center gap-4 text-xs text-gray-500">
                          <span className="flex items-center gap-1">
                            <Clock className="w-3 h-3" />
                            {event.duration}
                          </span>
                          <span className="capitalize">{event.type.replace('-', ' ')}</span>
                        </div>
                      </div>
                    </div>
                  </div>
                ))}
              </div>
            </div>
          </div>
        )}

        {/* Tasks Tab */}
        {activeTab === 'tasks' && (
          <div className="space-y-6">
            {/*
              This listed four example jobs written into the page — a safety
              inspection at 75% progress and the like — while the work orders
              genuinely assigned to this employee sat in `myWorkOrders`, already
              loaded, already counted on the dashboard, and shown nowhere.

              These are the same records the admin Dispatch board assigns and the
              same ones the timesheet will let you bill against, so a job shown
              here is a job you can actually be paid for.
            */}
            <div>
              <h2 className="text-2xl font-bold text-white mb-1">My Work Orders</h2>
              <p className="text-sm text-gray-400">The jobs assigned to you. Bill your hours to these on the Timesheet.</p>
            </div>

            {timeLoading && (
              <div className="rounded-xl border border-gray-800 bg-[#1a1a1a] p-8 text-center text-sm text-gray-400">
                Loading your work orders…
              </div>
            )}

            {!timeLoading && !employeeId && (
              <div className="rounded-xl border border-yellow-500/25 bg-yellow-500/5 p-6 text-center">
                <p className="text-sm text-yellow-400">No employee record is linked to this account yet.</p>
                <p className="mt-1 text-xs text-gray-400">Work cannot be assigned to you until Black Phoenix attaches your login.</p>
              </div>
            )}

            {!timeLoading && employeeId && myWorkOrders.length === 0 && (
              <div className="rounded-xl border border-gray-800 bg-[#1a1a1a] p-8 text-center">
                <ClipboardList className="mx-auto mb-2 h-6 w-6 text-gray-600" />
                <p className="text-sm font-semibold text-white">Nothing is assigned to you right now.</p>
                <p className="mx-auto mt-1 max-w-sm text-xs text-gray-500">
                  Jobs appear here when the office dispatches one to you.
                </p>
              </div>
            )}

            <div className="grid gap-4">
              {myWorkOrders.map((wo: any) => (
                <div key={wo.id} className="bg-[#1a1a1a] border border-gray-800 rounded-xl p-6 hover:border-gray-700 transition-colors">
                  <div className="flex items-start justify-between gap-3">
                    <div className="min-w-0 flex-1">
                      <div className="flex flex-wrap items-center gap-3 mb-2">
                        <h3 className="text-lg font-bold text-white">{wo.title}</h3>
                        {wo.status && (
                          <span className={`px-3 py-1 text-xs rounded-full border ${getStatusColor(String(wo.status))}`}>
                            {String(wo.status).replace(/[-_]/g, ' ')}
                          </span>
                        )}
                      </div>
                      {wo.customer && <p className="text-sm text-gray-400">{wo.customer}</p>}
                      {wo.location && (
                        <p className="mt-0.5 text-xs text-gray-500">{wo.location}</p>
                      )}
                      <p className="mt-2 text-xs text-gray-600">{wo.id}</p>
                    </div>
                  </div>
                </div>
              ))}
            </div>
          </div>
        )}
        {/* Timesheet Tab */}
        {activeTab === 'timesheet' && (
          <div className="space-y-6">
            <div className="flex items-center justify-between">
              <div>
                <h2 className="text-2xl font-bold text-white mb-1">Timesheet</h2>
                <p className="text-sm text-gray-400">Track and submit your work hours</p>
              </div>
              <PrimaryButton>
                <Download className="w-4 h-4" />
                Export Timesheet
              </PrimaryButton>
            </div>

            {/*
              THE WEEK, BEFORE THE LIST OF SHIFTS.
              Eric, 2026-12-09: *"can we make it easier and show the week
              calander and then allow them to enter how many hours"*. This is
              the thing somebody opens the tab to do; the list below it is the
              record — punch times, review state, what payroll has taken — and
              stays where it is. Both read the same entries, and the grid holds
              no copy of its own: it writes and then asks the tab to reload.
            */}
            <WeekTimesheet
              entries={entries}
              workOrders={myWorkOrders}
              employeeId={employeeId}
              api={TIME_API}
              headers={authHeaders}
              onChanged={loadTime}
              loading={timeLoading}
            />

            {/* Shifts and how their hours are billed out. */}
            <div className="bg-[#1a1a1a] border border-gray-800 rounded-xl p-6">
              <h3 className="text-lg font-bold text-white">Shifts &amp; work-order split</h3>
              <p className="mt-1 mb-5 text-sm text-gray-400">
                Every shift's hours have to add up to the time you clocked. Split a day across
                work orders so each job is billed for what it actually took.
              </p>

              {timeLoading ? (
                <div className="flex items-center justify-center gap-2 py-10 text-sm text-gray-400">
                  <Clock className="h-4 w-4 animate-spin" /> Loading your shifts…
                </div>
              ) : timeError ? (
                <div className="rounded-lg border border-red-500/20 bg-red-500/5 p-6 text-center text-sm text-red-300">{timeError}</div>
              ) : entries.length === 0 ? (
                <div className="rounded-lg border border-gray-800 bg-[#0f0f0f] p-10 text-center">
                  <Clock className="mx-auto mb-3 h-8 w-8 text-gray-600" />
                  <p className="font-semibold text-white">No completed shifts yet</p>
                  <p className="mx-auto mt-2 max-w-md text-sm text-gray-400">
                    Clock in and out and the shift appears here, ready to be split across the work orders you were on.
                  </p>
                </div>
              ) : (
                <div className="space-y-3">
                  {entries.map((entry: any) => {
                    const allocated = (Array.isArray(entry.allocations) ? entry.allocations : [])
                      .reduce((s: number, a: any) => s + Number(a.hours || 0), 0);
                    const gap = Math.round((Number(entry.totalHours || 0) - allocated) * 100) / 100;
                    const isEditing = editingEntryId === entry.id;
                    const editingTimes = editingTimesId === entry.id;
                    const hoursEntered = isHoursOnly(entry);
                    return (
                      <div key={entry.id} className={`rounded-lg border bg-[#0f0f0f] p-4 ${entry.needsReview ? 'border-amber-500/40' : 'border-gray-800'}`}>
                        {/* A shift that ran past sixteen hours was closed for us
                            and the finish time on it is a guess. Say so plainly
                            rather than showing hours that look like a record. */}
                        {entry.needsReview && (
                          <div className="mb-3 flex items-start gap-2 rounded border border-amber-500/30 bg-amber-500/10 p-3 text-sm">
                            <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-amber-400" />
                            <p className="text-amber-200/90">
                              You did not punch out of this shift, so it was closed automatically after 16 hours.
                              The finish time shown is a placeholder — use <span className="font-semibold">Fix times</span>{' '}
                              to set when you actually finished. It cannot go to payroll until you do.
                            </p>
                          </div>
                        )}
                        <div className="flex flex-wrap items-center justify-between gap-3">
                          <div>
                            <p className="font-semibold text-white">
                              {new Date(entry.punchIn).toLocaleDateString(undefined, { weekday: 'short', month: 'short', day: 'numeric' })}
                              {/* A day typed as a number of hours has no clock
                                  times, and must not be shown with the anchor
                                  the server files it under — that would be a
                                  time nobody worked, printed as if it were a
                                  record. */}
                              <span className="ml-2 text-sm font-normal text-gray-400">
                                {hoursEntered ? 'hours entered' : (
                                  <>
                                    {new Date(entry.punchIn).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })}
                                    {entry.punchOut ? ` – ${new Date(entry.punchOut).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })}` : ''}
                                  </>
                                )}
                              </span>
                            </p>
                            <p className="mt-0.5 text-sm text-gray-400 tabular-nums">
                              {entry.totalHours}h clocked
                              {entry.breakMinutes ? ` · ${entry.breakMinutes}m break` : ''}
                              {gap !== 0 && <span className="ml-2 text-yellow-400">{gap > 0 ? `${gap}h unbilled` : `${Math.abs(gap)}h over-allocated`}</span>}
                            </p>
                          </div>
                          <div className="flex flex-wrap items-center gap-2">
                            {entry.approved ? (
                              <span className="rounded border border-green-500/20 bg-green-500/10 px-2 py-0.5 text-xs font-semibold text-green-400">Approved by payroll</span>
                            ) : entry.submittedToPayroll ? (
                              <span className="rounded border border-blue-500/20 bg-blue-500/10 px-2 py-0.5 text-xs font-semibold text-blue-300">Sent to payroll</span>
                            ) : null}

                            {!entry.approved && (
                              <SecondaryButton onClick={() => (isEditing ? setEditingEntryId(null) : beginEditing(entry))}>
                                {isEditing ? 'Cancel' : 'Split hours'}
                              </SecondaryButton>
                            )}

                            {/* The clock itself. Shown on every shift payroll has
                                not taken yet, not only on the ones flagged for
                                review — a punch-in five minutes late is just as
                                wrong as a missing punch-out, and nobody used to
                                be able to fix either. */}
                            {!entry.approved && (
                              <SecondaryButton onClick={() => (editingTimes ? setEditingTimesId(null) : beginTimes(entry))}>
                                {editingTimes ? 'Cancel' : 'Fix times'}
                              </SecondaryButton>
                            )}

                            {/* Payroll is the gate. It only opens when the split
                                reconciles to the clock — which is why the figure
                                is named on the button when it does not. */}
                            {entry.needsReview ? (
                              <span className="rounded border border-amber-500/20 bg-amber-500/10 px-2 py-0.5 text-xs font-semibold text-amber-300">
                                Waiting on a real finish time
                              </span>
                            ) : !entry.approved && !entry.submittedToPayroll && !isEditing && (
                              gap === 0 && Array.isArray(entry.allocations) && entry.allocations.length > 0 ? (
                                <PrimaryButton onClick={() => submitToPayroll(entry.id)} disabled={savingRows}>
                                  Send to payroll
                                </PrimaryButton>
                              ) : (
                                <span
                                  title="Assign every hour to a work order first"
                                  className="cursor-not-allowed rounded-lg border border-gray-700 px-3 py-2 text-xs font-semibold text-gray-500"
                                >
                                  {gap > 0 ? `${gap}h to assign before payroll` : `${Math.abs(gap)}h over — fix before payroll`}
                                </span>
                              )
                            )}
                          </div>
                        </div>

                        {!isEditing && Array.isArray(entry.allocations) && entry.allocations.length > 0 && (
                          <ul className="mt-3 space-y-1 border-t border-gray-800 pt-3 text-sm">
                            {entry.allocations.map((a: any, i: number) => (
                              <li key={i} className="flex justify-between text-gray-300">
                                <span>{a.workOrderTitle || a.workOrderId}</span>
                                <span className="tabular-nums text-white">{a.hours}h</span>
                              </li>
                            ))}
                          </ul>
                        )}

                        {/* ─── The times themselves ───────────────────────
                            Separate from the split below, because they are two
                            different corrections: this one is "I finished at
                            four, not at midnight", the other is "three of those
                            hours were the Mill Street job". */}
                        {editingTimes && (
                          <div className="mt-4 space-y-3 border-t border-gray-800 pt-4">
                            <p className="text-sm text-gray-400">
                              Set when you actually started and finished. The change is recorded with your
                              name on it, and the shift goes back to payroll to approve.
                            </p>
                            <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
                              <label className="block">
                                <span className={timeLabel}>Day</span>
                                <input
                                  type="date" value={timesDraft.date} max={todayInput()}
                                  onChange={(e) => setTimesDraft((d) => ({ ...d, date: e.target.value }))}
                                  className={timeField}
                                />
                              </label>
                              {hoursEntered ? (
                                <label className="block">
                                  <span className={timeLabel}>Hours</span>
                                  <input
                                    type="number" min="0" max="16" step="0.25" inputMode="decimal"
                                    value={timesDraft.hours}
                                    onChange={(e) => setTimesDraft((d) => ({ ...d, hours: e.target.value }))}
                                    className={`${timeField} text-right tabular-nums`}
                                  />
                                </label>
                              ) : (<>
                              <label className="block">
                                <span className={timeLabel}>Started</span>
                                <input
                                  type="time" value={timesDraft.start}
                                  onChange={(e) => setTimesDraft((d) => ({ ...d, start: e.target.value }))}
                                  className={timeField}
                                />
                              </label>
                              <label className="block">
                                <span className={timeLabel}>Finished</span>
                                <input
                                  type="time" value={timesDraft.finish}
                                  onChange={(e) => setTimesDraft((d) => ({ ...d, finish: e.target.value }))}
                                  className={timeField}
                                />
                              </label>
                              <label className="block">
                                <span className={timeLabel}>Break (min)</span>
                                <input
                                  type="number" min="0" max="600" step="5" inputMode="numeric"
                                  value={timesDraft.breakMinutes}
                                  onChange={(e) => setTimesDraft((d) => ({ ...d, breakMinutes: e.target.value }))}
                                  className={`${timeField} text-right tabular-nums`}
                                />
                              </label>
                              </>)}
                            </div>
                            <label className="block">
                              <span className={timeLabel}>Why (optional)</span>
                              <input
                                type="text" maxLength={300} placeholder="Forgot to punch out"
                                value={timesDraft.reason}
                                onChange={(e) => setTimesDraft((d) => ({ ...d, reason: e.target.value }))}
                                className={timeField}
                              />
                            </label>
                            {/* A finish earlier than the start is an overnight shift on the
                                server, not an error — said here so it is not a surprise. */}
                            {!hoursEntered && timesComplete && timesDraft.finish <= timesDraft.start && (
                              <p className="text-xs text-yellow-400">
                                That finish is before the start, so this will be recorded as an overnight
                                shift ending the next morning.
                              </p>
                            )}
                            <div className="flex flex-wrap items-center justify-between gap-3">
                              {Array.isArray(entry.adjustments) && entry.adjustments.length > 0 ? (
                                <span className="text-xs text-gray-500">
                                  Already corrected {entry.adjustments.length === 1 ? 'once' : `${entry.adjustments.length} times`} —
                                  last by {entry.adjustments[entry.adjustments.length - 1]?.by || 'somebody'}.
                                </span>
                              ) : <span />}
                              <PrimaryButton onClick={saveTimes} disabled={!timesComplete || savingTimes}>
                                {savingTimes ? 'Saving…' : 'Save times'}
                              </PrimaryButton>
                            </div>
                          </div>
                        )}

                        {isEditing && (
                          <div className="mt-4 space-y-2 border-t border-gray-800 pt-4">
                            {myWorkOrders.length === 0 && (
                              <p className="rounded border border-yellow-500/20 bg-yellow-500/5 p-3 text-sm text-yellow-300">
                                No work orders are assigned to you, so there is nothing to bill these hours to yet.
                              </p>
                            )}
                            {draftRows.map((row, i) => (
                              <div key={i} className="flex flex-wrap items-center gap-2">
                                <select
                                  value={row.workOrderId}
                                  onChange={(e) => setDraftRows(rows => rows.map((r, j) => j === i ? { ...r, workOrderId: e.target.value } : r))}
                                  className="min-w-[220px] flex-1 rounded-lg border border-gray-700 bg-[#1a1a1a] px-3 py-2 text-sm text-white"
                                >
                                  <option value="">Choose a work order…</option>
                                  {myWorkOrders.map((w: any) => (
                                    <option key={w.id} value={w.id}>{w.title}{w.customer ? ` — ${w.customer}` : ''}</option>
                                  ))}
                                </select>
                                <input
                                  type="number" step="0.25" min="0" inputMode="decimal"
                                  value={row.hours}
                                  onChange={(e) => setDraftRows(rows => rows.map((r, j) => j === i ? { ...r, hours: e.target.value } : r))}
                                  className="w-24 rounded-lg border border-gray-700 bg-[#1a1a1a] px-3 py-2 text-right text-sm text-white tabular-nums"
                                  placeholder="hours"
                                />
                                <button
                                  type="button"
                                  onClick={() => setDraftRows(rows => rows.filter((_, j) => j !== i))}
                                  className="rounded-lg border border-gray-700 px-3 py-2 text-sm text-gray-400 transition hover:text-white"
                                >
                                  Remove
                                </button>
                              </div>
                            ))}

                            <div className="flex flex-wrap items-center justify-between gap-3 pt-2">
                              <button
                                type="button"
                                onClick={() => setDraftRows(rows => [...rows, { workOrderId: '', hours: '', note: '' }])}
                                className="rounded-lg border border-gray-700 px-3 py-2 text-sm font-semibold text-gray-300 transition hover:text-white"
                              >
                                + Add work order
                              </button>

                              <div className="flex items-center gap-3">
                                {/* The live reconciliation. Save stays locked until
                                    this reads zero, so an unbalanced split is never
                                    even attempted. */}
                                {/* The running figure. It no longer gates Save —
                                    a partial split is worth keeping — it gates
                                    payroll, which is the point at which the
                                    hours become an invoice and a wage. */}
                                <span className={`text-sm font-semibold tabular-nums ${balanced ? 'text-green-400' : unallocated < 0 ? 'text-red-400' : 'text-yellow-400'}`}>
                                  {balanced
                                    ? `Balanced · ${entryTotal}h · ready for payroll`
                                    : !rowsComplete
                                      ? 'Choose a work order for every line'
                                      : unallocated > 0
                                        ? `${unallocated}h left before payroll`
                                        : `${Math.abs(unallocated)}h over the ${entryTotal}h clocked`}
                                </span>
                                <PrimaryButton onClick={saveAllocations} disabled={!canSave || savingRows}>
                                  {savingRows ? 'Saving…' : 'Save split'}
                                </PrimaryButton>
                              </div>
                            </div>
                          </div>
                        )}
                      </div>
                    );
                  })}
                </div>
              )}
            </div>

            {/* ─── A day nobody clocked ──────────────────────────────────────
                Eric's second decision on 2026-12-09: the person who worked the
                Saturday writes it up, instead of waiting for the office to type
                it for them. It lands in the payroll queue unapproved, exactly
                as a day the office enters by hand always has — the server is
                the same route, now reachable by the person whose hours they
                are. It refuses a future day, a day overlapping a shift already
                on the timesheet, and a job this person is not on. */}
            <div className="rounded-xl border border-gray-800 bg-[#1a1a1a] p-6">
              <div className="flex flex-wrap items-start justify-between gap-3">
                <div className="min-w-0">
                  <h3 className="text-lg font-bold text-white">A day you worked but never clocked</h3>
                  <p className="mt-1 text-sm text-gray-400">
                    Write the hours up yourself. Payroll still has to approve them, and the day cannot
                    overlap a shift already on your timesheet.
                  </p>
                </div>
                <SecondaryButton
                  onClick={() => {
                    setAddingDay((v) => !v);
                    setDayDraft((d) => ({ ...d, date: d.date || todayInput() }));
                  }}
                >
                  {addingDay ? 'Cancel' : 'Add a day'}
                </SecondaryButton>
              </div>

              {addingDay && (
                <div className="mt-5 space-y-3 border-t border-gray-800 pt-5">
                  <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
                    <label className="block">
                      <span className={timeLabel}>Day</span>
                      <input
                        type="date" value={dayDraft.date} max={todayInput()}
                        onChange={(e) => setDayDraft((d) => ({ ...d, date: e.target.value }))}
                        className={timeField}
                      />
                    </label>
                    <label className="block">
                      <span className={timeLabel}>Started</span>
                      <input
                        type="time" value={dayDraft.start}
                        onChange={(e) => setDayDraft((d) => ({ ...d, start: e.target.value }))}
                        className={timeField}
                      />
                    </label>
                    <label className="block">
                      <span className={timeLabel}>Finished</span>
                      <input
                        type="time" value={dayDraft.finish}
                        onChange={(e) => setDayDraft((d) => ({ ...d, finish: e.target.value }))}
                        className={timeField}
                      />
                    </label>
                    <label className="block">
                      <span className={timeLabel}>Break (min)</span>
                      <input
                        type="number" min="0" max="600" step="5" inputMode="numeric"
                        value={dayDraft.breakMinutes}
                        onChange={(e) => setDayDraft((d) => ({ ...d, breakMinutes: e.target.value }))}
                        className={`${timeField} text-right tabular-nums`}
                      />
                    </label>
                  </div>

                  {/* The job, chosen here rather than split afterwards. A day
                      entered with the job on it is a day that is already
                      billable; left off, it joins the unassigned hours above. */}
                  <label className="block">
                    <span className={timeLabel}>Which job</span>
                    <select
                      value={dayDraft.workRequestId}
                      onChange={(e) => setDayDraft((d) => ({ ...d, workRequestId: e.target.value }))}
                      className={timeField}
                    >
                      <option value="">I will assign the hours afterwards</option>
                      {myWorkOrders.map((w: any) => (
                        <option key={w.id} value={String(w.id)}>
                          {w.title || w.id}{w.customer ? ` — ${w.customer}` : ''}
                        </option>
                      ))}
                    </select>
                  </label>

                  <label className="block">
                    <span className={timeLabel}>Note (optional)</span>
                    <input
                      type="text" maxLength={500} placeholder="Saturday call-out, nobody opened the app"
                      value={dayDraft.note}
                      onChange={(e) => setDayDraft((d) => ({ ...d, note: e.target.value }))}
                      className={timeField}
                    />
                  </label>

                  <div className="flex flex-wrap items-center justify-between gap-3">
                    <span className="text-xs text-gray-500">
                      This goes to payroll as entered by you, and waits for approval.
                    </span>
                    <PrimaryButton onClick={addMissedDay} disabled={!dayComplete || savingTimes || !employeeId}>
                      {savingTimes ? 'Saving…' : 'Add the day'}
                    </PrimaryButton>
                  </div>
                </div>
              )}
            </div>

            <div className="bg-[#1a1a1a] border border-gray-800 rounded-xl p-6">
              <h3 className="text-lg font-bold text-white mb-6">Weekly Hours</h3>
              <ChartContainer>
                <AreaChart data={hoursData} height={400}>
                  <defs>
                    <linearGradient id="empHoursGradientB" x1="0" y1="0" x2="0" y2="1">
                      <stop offset="5%" stopColor="#ea580c" stopOpacity={0.3} />
                      <stop offset="95%" stopColor="#ea580c" stopOpacity={0} />
                    </linearGradient>
                    <linearGradient id="empOvertimeGradient" x1="0" y1="0" x2="0" y2="1">
                      <stop offset="5%" stopColor="#3b82f6" stopOpacity={0.3} />
                      <stop offset="95%" stopColor="#3b82f6" stopOpacity={0} />
                    </linearGradient>
                  </defs>
                  <CartesianGrid strokeDasharray="3 3" stroke="#333" />
                  <XAxis dataKey="week" stroke="#666" />
                  <YAxis stroke="#666" />
                  <Tooltip contentStyle={{ backgroundColor: '#1a1a1a', border: '1px solid #333', borderRadius: '8px' }} />
                  <Area key="hours-b" type="monotone" dataKey="hours" stroke="#ea580c" strokeWidth={2} fillOpacity={1} fill="url(#empHoursGradientB)" name="Regular Hours" />
                  <Area key="overtime-b" type="monotone" dataKey="overtime" stroke="#3b82f6" strokeWidth={2} fillOpacity={0.5} fill="url(#empOvertimeGradient)" name="Overtime" />
                </AreaChart>
              </ChartContainer>
            </div>
          </div>
        )}

        {/* Documents Tab */}
        {activeTab === 'documents' && (
          <div className="space-y-6">
            <div className="flex items-center justify-between">
              <div>
                <h2 className="text-2xl font-bold text-white mb-1">My Documents</h2>
                <p className="text-sm text-gray-400">Access your employment documents</p>
              </div>
              <div className="flex gap-3">
                <SecondaryButton>
                  <Search className="w-4 h-4" />
                  Search
                </SecondaryButton>
                <PrimaryButton>
                  <Download className="w-4 h-4" />
                  Upload Document
                </PrimaryButton>
              </div>
            </div>

            <div className="grid gap-4">
              {recentDocuments.map((doc) => (
                <div key={doc.id} className="bg-[#1a1a1a] border border-gray-800 rounded-xl p-6 hover:border-gray-700 transition-colors">
                  <div className="flex items-center justify-between">
                    <div className="flex items-center gap-4">
                      <div className="w-12 h-12 bg-[#ea580c]/20 rounded-lg flex items-center justify-center">
                        <FileText className="w-6 h-6 text-[#ea580c]" />
                      </div>
                      <div>
                        <h3 className="text-base font-semibold text-white mb-1">{doc.name}</h3>
                        <div className="flex items-center gap-3 text-xs text-gray-400">
                          <span className="capitalize">{doc.type.replace('-', ' ')}</span>
                          <span>•</span>
                          <span>{doc.size}</span>
                          <span>•</span>
                          <span>Uploaded {doc.uploadedDate}</span>
                        </div>
                      </div>
                    </div>
                    <div className="flex gap-2">
                      <SecondaryButton size="sm">
                        <Download className="w-4 h-4" />
                        Download
                      </SecondaryButton>
                    </div>
                  </div>
                </div>
              ))}
            </div>
          </div>
        )}

        {/* Performance Tab */}
        {activeTab === 'receipts' && <EmployeeReceipts employeeId={employeeInfo.employeeId} />}
        {activeTab === 'plan-tracker' && <MaintenancePlanTracker portalRole="employee" ownerName={employeeInfo.name} />}
        {activeTab === 'plan-builder' && <PlanBuilderTab portalType="employee" ownerName={employeeInfo.name} />}
        {activeTab === 'investments' && <InvestmentTab portalType="employee" ownerName={employeeInfo.name} />}
        {activeTab === 'performance' && (
          <div className="space-y-6">
            {/*
              This read: Overall Rating (blank, because the rating field is null)
              above "+0.3 this quarter"; Tasks Completed 142, "+15% from last
              month"; Goals Achieved 8/10. Every one of those was typed into this
              file. An employee seeing a performance tab assumes somebody is
              measuring them, which made it worse than showing nothing.

              Your timesheet is the only record of your work this portal actually
              holds, so these are counted from it.
            */}
            <div>
              <h2 className="text-2xl font-bold text-white mb-1">Your Record</h2>
              <p className="text-sm text-gray-400">Counted from your timesheet. Nothing here is an opinion.</p>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-3 gap-6">
              <div className="bg-[#1a1a1a] border border-gray-800 rounded-xl p-6">
                <div className="flex items-center gap-3 mb-4">
                  <div className="p-3 bg-orange-500/20 rounded-lg">
                    <Clock className="w-5 h-5 text-orange-400" />
                  </div>
                  <span className="text-sm text-gray-400">Hours this week</span>
                </div>
                <p className="text-3xl font-bold text-white mb-1">{hoursThisWeek}</p>
                <p className="text-xs text-gray-500">
                  {hoursThisWeek > 40
                    ? `${Math.round((hoursThisWeek - 40) * 100) / 100} over forty`
                    : 'No overtime this week'}
                </p>
              </div>

              <div className="bg-[#1a1a1a] border border-gray-800 rounded-xl p-6">
                <div className="flex items-center gap-3 mb-4">
                  <div className="p-3 bg-green-500/20 rounded-lg">
                    <CheckCircle className="w-5 h-5 text-green-400" />
                  </div>
                  <span className="text-sm text-gray-400">Shifts recorded</span>
                </div>
                <p className="text-3xl font-bold text-white mb-1">{entries.length}</p>
                <p className="text-xs text-gray-500">
                  {unbilledHours > 0
                    ? `${unbilledHours} hours not yet split to a job`
                    : 'Every hour assigned to a work order'}
                </p>
              </div>

              <div className="bg-[#1a1a1a] border border-gray-800 rounded-xl p-6">
                <div className="flex items-center gap-3 mb-4">
                  <div className="p-3 bg-blue-500/20 rounded-lg">
                    <Target className="w-5 h-5 text-blue-400" />
                  </div>
                  <span className="text-sm text-gray-400">Work orders assigned</span>
                </div>
                <p className="text-3xl font-bold text-white mb-1">{myWorkOrders.length}</p>
                <p className="text-xs text-gray-500">
                  {myWorkOrders.length ? 'Billable on your timesheet' : 'Nothing assigned right now'}
                </p>
              </div>
            </div>
          </div>
        )}
        {/* Referrals Tab */}

        {activeTab === 'messages' && (
          <div className="p-6">
            <MessagesTab userId="" userEmail="" userName="Portal User" onTabOpen={clearUnread} />
          </div>
        )}

                {activeTab === 'referrals' && (
          <div className="space-y-6">
            <div>
              <h2 className="text-2xl font-bold text-white mb-1">Referral Program</h2>
              <p className="text-sm text-gray-400">Earn rewards by referring talented professionals</p>
            </div>
            <ReferralRewards userType="employee" />
          </div>
        )}
      </main>
      <PortalSettings
        open={showPortalSettings}
        onClose={() => setShowPortalSettings(false)}
        initialSection={settingsSection}
        portalName="Employee portal"
      />
    </div>
  );
}