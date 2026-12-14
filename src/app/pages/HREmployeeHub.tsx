import { useState, useEffect, useRef } from 'react';
import { useAuth } from '../contexts/AuthContext';
import { supabase } from '../lib/supabase';
import { saveDual, loadDual } from '../lib/database';
import { projectId } from '../utils/supabase/info';
import { Users, Clock, DollarSign, Plus, Search, Edit2, Trash2, ChevronDown, ChevronUp, ChevronLeft, ChevronRight, CheckCircle, Download, Save, X, AlertTriangle } from 'lucide-react';
import { toast } from 'sonner';
import TimeOffApprovals from '../components/schedule/TimeOffApprovals';
import { TRADE_IDS, TRADE_LABELS } from '../lib/laborTasks';
import { API_BASE_URL } from '../lib/apiConfig';
import { payPeriodOf, payPeriodLabel, shiftPayPeriod } from '../lib/weekDays';

type PayType = 'hourly' | 'salary' | 'contract';
/**
 * W-2 employee or W-9 contractor. A SEPARATE axis from pay type: a W-2 may be
 * hourly or salaried, a W-9 invoices and is neither.
 */
type WorkerType = 'w2' | 'w9';
type Status = 'active' | 'inactive' | 'onleave';

interface Employee {
  id: string; firstName: string; lastName: string; email: string; phone: string;
  role: string; department: string; payType: PayType;
  /**
   * How they are engaged, for payroll and liability. Not how they are paid.
   *
   * NOTE: a W-2 hour costs more than the pay rate — employer FICA,
   * unemployment, workers' comp. No burden is applied anywhere yet, so W-2
   * labour costs at the bare rate and its margin reads slightly better than it
   * is. See WorkerType in employeeRates.ts.
   */
  workerType?: WorkerType;
  /**
   * Which company employs them. Unset means the operator's — never "nobody's",
   * because a filter that excluded the unset would drop people from rotas.
   */
  employerOrgId?: string | null;
  /** What we PAY. Hourly, or ANNUAL when payType is 'salary'. */
  payRate: number;
  /**
   * What an hour of their time is CHARGED at. Always hourly.
   *
   * The gap between this and the cost is the labour margin on a job, which is
   * why both are kept — the same reason a purchase order's total (what we pay
   * the vendor) is held apart from what the customer is charged.
   */
  billRate?: number;
  status: Status; startDate: string; hoursThisWeek: number; hoursThisPeriod: number;
  certifications: string[]; notes: string;
  /**
   * The trades the scheduler will offer them, as trade ids from `laborTasks`.
   *
   * EMPTY IS UNRECORDED, NOT "NONE". `availability.ts` offers somebody with no
   * trades for any work and flags the proposal, because the alternative —
   * excluding them — empties the schedule for a roster nobody has filled in.
   */
  trades?: string[];
}

/**
 * What one hour of this person costs.
 *
 * Mirrors `employeeRates.ts` on the server, and exists for the same reason: a
 * salaried employee's `payRate` is ANNUAL, so using it as an hourly figure
 * makes a project manager's hour cost seventy-two thousand pounds. Shown on
 * this screen beside the bill rate, so the margin is the real one.
 */
const HOURS_PER_YEAR = 2080;
const hourlyCost = (e: Partial<Employee>): number | null => {
  const rate = Number(e?.payRate);
  if (!Number.isFinite(rate) || rate <= 0) return null;
  return e?.payType === 'salary' ? rate / HOURS_PER_YEAR : rate;
};
const hourlyBill = (e: Partial<Employee>): number | null => {
  const rate = Number(e?.billRate);
  return Number.isFinite(rate) && rate > 0 ? rate : null;
};

/**
 * A payroll run, as the server keeps it.
 *
 * `periodStart` IS the identity -- one run per fortnight, filed under
 * `payroll_run:<periodStart>`. The old `id: PAY-<timestamp>` is gone with the
 * browser state it belonged to: it let the same fortnight hold two runs, which
 * is not a thing a payment period can do.
 */
interface PayrollRun {
  periodStart: string; periodEnd: string;
  status: 'draft' | 'approved' | 'paid';
  totalGross: number; employeeCount: number;
  lines?: { employeeId: string; employeeName: string; payType: string; approvedHours: number; gross: number; note?: string }[];
  approvedAt?: string; paidAt?: string; lastMovedBy?: string;
}

/** A shift the clock closed by itself, waiting on a real finish time. */
interface HeldShift {
  id: string; employeeId: string; employeeName: string;
  punchIn: string; punchOut: string; totalHours: number;
  autoClosed: boolean; reason: string;
}

const TIME_API = (id: string) =>
  `${API_BASE_URL}/make-server-3eae23a6/time-tracking`;

/**
 * A datetime-local value for the punch-out box, defaulted to the placeholder
 * already on the record and rendered in the browser's own timezone.
 *
 * Doing this by hand rather than with toISOString(): that converts to UTC, so
 * the box would open showing a time four or five hours away from the one the
 * crew would name, and whoever is correcting it would be reading a different
 * clock from the person they are asking.
 */
function toLocalInput(iso: string): string {
  const d = new Date(iso);
  if (isNaN(d.getTime())) return '';
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`
    + `T${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

/**
 * There are no seed employees.
 *
 * This held four invented people — Mike Torres, Jake Sullivan, Lisa Park and
 * Tom Walsh — on a payroll screen. They were harmless while this screen only
 * talked to itself. They stopped being harmless when it started reading the
 * records job costing uses: two of them carried SALARIES (55,000 and 72,000)
 * in a field that is multiplied by hours everywhere else.
 *
 * An empty list is also the honest thing to show. A payroll screen listing
 * staff who do not exist invites somebody to run payroll against them.
 */
const SEED: Employee[] = [];


/**
 * There are no seed payroll runs either.
 *
 * This held two: PAY-001 marked PAID at 18,640 gross, and PAY-002 as a draft
 * at 19,120, both for `employeeCount: 4` — the four invented employees removed
 * alongside them.
 *
 * A fabricated payroll history is worse than a fabricated staff list. It says
 * money was paid to people on dates it was not, on the screen somebody would
 * check to find out whether it had been. One marked "paid" is a record of a
 * transaction that never happened.
 */
/*
 * `SEED_PAYROLL` is gone. It was an empty array that `useState` fell back on
 * whenever the stored list was empty -- which was every load, because every
 * `loadDual` read 404s. Runs come from `GET /payroll-runs` now.
 */

function load<T>(key: string, fallback: T): T {
  try { return JSON.parse(localStorage.getItem(key) || 'null') ?? fallback; } catch { return fallback; }
}

const STATUS_CLS: Record<Status, string> = {
  active: 'text-green-400 bg-green-500/10 border-green-500/20',
  inactive: 'text-gray-500 bg-gray-500/10 border-gray-500/20',
  onleave: 'text-yellow-400 bg-yellow-500/10 border-yellow-500/20',
};

export default function HREmployeeHub({ onNavigate }: { onNavigate?: (p: string) => void }) {
  const { user, isAdmin, isOwner, loading: authLoading } = useAuth();
  /**
   * THE TAB THE CALLER ASKED FOR.
   *
   * `UnifiedDashboard.handleNavigation` has always sent `?tab=payroll` for its
   * Payroll tile (and `?tab=directory`, `?tab=mobile`, `?tab=hr-dashboard`
   * for three others), and this page never read it -- so every one of those
   * four tiles landed on the employee roster. The three that name tabs this
   * page does not have fall back to the roster, which is where they were
   * going anyway.
   */
  const [tab, setTab] = useState<'employees' | 'payroll' | 'time off'>(() => {
    try {
      const asked = new URLSearchParams(window.location.search).get('tab') || '';
      if (asked === 'payroll') return 'payroll';
      if (asked === 'time off' || asked === 'time-off') return 'time off';
    } catch { /* no URL to read — the default is right */ }
    return 'employees';
  });

  /* The fortnight on screen. Any day in it identifies it; the server answers
     with the period that day belongs to, so the two cannot disagree about
     where a fortnight starts. */
  const [periodKey, setPeriodKey] = useState<string>(() => payPeriodOf().startKey);
  const [period, setPeriod] = useState<any>(null);
  const [periodBusy, setPeriodBusy] = useState(false);
  const [approvingPeriod, setApprovingPeriod] = useState(false);
  /* Whose days are open. One at a time: five people expanded is a wall, and
     the summary line is what Eric reads first. */
  const [openPerson, setOpenPerson] = useState<string | null>(null);
  /* The jobs hours may be attached to, quoted ones included. */
  const [jobOptions, setJobOptions] = useState<any[]>([]);
  const [assigningShift, setAssigningShift] = useState<string | null>(null);
  const [assignJobId, setAssignJobId] = useState('');
  const [assignHours, setAssignHours] = useState('');
  const [assignBusy, setAssignBusy] = useState(false);
  const [approvingPerson, setApprovingPerson] = useState<string | null>(null);
  /* Pending requests, counted here so the badge shows from any tab — a request
     nobody sees is a technician who does not know if they have the day. */
  const [pendingTimeOff, setPendingTimeOff] = useState(0);
  const [employees, setEmployees] = useState<Employee[]>(() => {
    const s = load<Employee[]>('hr_employees', []);
    return s.length ? s : SEED;
  });
  /** The companies somebody can be employed by, with what their hours cost. */
  const [employers, setEmployers] = useState<{ id: string; name: string; type: string; laborBurdenPercent: number | null }[]>([]);
  const [employerFilter, setEmployerFilter] = useState<string>('all');

  const [payroll, setPayroll] = useState<PayrollRun[]>([]);
  const [runBusy, setRunBusy] = useState<string | null>(null);
  const [search, setSearch] = useState('');
  const [expanded, setExpanded] = useState<string | null>(null);
  const [editing, setEditing] = useState<Partial<Employee> | null>(null);

  // Shifts nobody punched out of. The clock closed them after sixteen hours
  // with a placeholder finish time, and their hours are deliberately absent
  // from the figures above until somebody says when the person actually
  // finished. Until then payroll is short and this is the only place that says
  // why, so it sits in front of the payroll runs rather than below them.
  /**
   * THE TIMESHEET ITSELF, AND A WAY TO ENTER A DAY THAT HAS ALREADY HAPPENED.
   *
   * Eric, 2026-12-01: *"can i add day from the past and approve them"* — then
   * *"we need a place in the app i can do this?"*. The server routes existed
   * (`POST /entries/manual`, `POST /entries/:id/approve`) and nothing in the
   * app called either, so hours a crew worked on a Saturday nobody clocked
   * could not be entered at all, and nothing that WAS clocked could be
   * approved. Payroll was reading a number no screen could change.
   *
   * It lives on the payroll tab beside the held shifts, because those are the
   * same job: the shifts between what the clock recorded and what somebody
   * actually worked.
   */
  const [sheet, setSheet] = useState<any[]>([]);
  const [sheetLoading, setSheetLoading] = useState(false);
  const [approvingId, setApprovingId] = useState<string | null>(null);
  const [addingDay, setAddingDay] = useState(false);
  const [daySaving, setDaySaving] = useState(false);
  const [day, setDay] = useState({ employeeId: '', date: '', start: '07:00', finish: '15:30', breakMinutes: '30', note: '' });

  const [heldShifts, setHeldShifts] = useState<HeldShift[]>([]);
  const [fixingId, setFixingId] = useState<string | null>(null);
  const [finishDraft, setFinishDraft] = useState('');
  const [savingFinish, setSavingFinish] = useState(false);
  const [demoBusy, setDemoBusy] = useState(false);
  const hasDemoShift = heldShifts.some(s => s.id.startsWith('DEMO-HELD-'));

  /**
   * The employee records the platform actually uses.
   *
   * `time_employee:<id>` is the store job costing, the timeclock and the hours
   * summary all read. Mapped into this screen's shape here — one `name` field
   * becomes first and last, because that is what this screen was built around
   * and splitting on the first space is lossless enough for a display name.
   */
  async function loadTimeEmployees(): Promise<Employee[]> {
    try {
      const { data: { session } } = await supabase.auth.getSession();
      if (!session?.access_token) return [];
      // The employer list, so the picker and the burden field have something
      // real to show. Failure here must not stop employees loading.
      void (async () => {
        try {
          const r = await fetch(`${TIME_API(projectId)}/employers`, {
            headers: { Authorization: `Bearer ${session.access_token}` },
          });
          const j = await r.json().catch(() => ({}));
          if (r.ok && j?.success) setEmployers(Array.isArray(j.employers) ? j.employers : []);
        } catch { /* the hub still works without it */ }
      })();

      const res = await fetch(`${TIME_API(projectId)}/employees`, {
        headers: { Authorization: `Bearer ${session.access_token}` },
      });
      if (!res.ok) return [];
      const json = await res.json();
      const rows: any[] = Array.isArray(json?.employees) ? json.employees : [];
      return rows.map((r) => {
        const [firstName = '', ...rest] = String(r.name || '').trim().split(/\s+/);
        return {
          id: String(r.id),
          firstName,
          lastName: rest.join(' '),
          email: String(r.email || ''),
          phone: String(r.phoneNumber || ''),
          role: String(r.role || 'Employee'),
          department: String(r.department || 'field'),
          payType: (r.payType === 'salary' ? 'salary' : 'hourly') as PayType,
          workerType: (r.workerType === 'w9' ? 'w9' : 'w2') as WorkerType,
          employerOrgId: r.employerOrgId ?? null,
          payRate: Number(r.payRate) || 0,
          billRate: Number(r.billRate) || 0,
          status: 'active' as Status,
          startDate: String(r.createdAt || '').slice(0, 10),
          hoursThisWeek: Number(r.hoursWeek) || 0,
          hoursThisPeriod: Number(r.hoursWeek) || 0,
          certifications: [],
          notes: '',
          trades: Array.isArray(r.trades) ? r.trades.map(String) : [],
        };
      });
    } catch {
      // A screen that cannot reach the server shows what it has rather than
      // nothing; the local copy is still there.
      return [];
    }
  }

  // Hydrate from the server on mount (falls back to the localStorage-seeded
  // initial state if nothing is stored server-side yet).
  useEffect(() => {
    (async () => {
      /**
       * The real employee records, not this screen's own copy.
       *
       * `hr_employees` is still read as a fallback for anything created here
       * before the two stores were joined, but `time_employee:` wins — it is
       * what job costing, the timeclock and payroll hours all read, so a rate
       * edited here now reaches them.
       */
      const [serverEmployees, emp] = await Promise.all([
        loadTimeEmployees(),
        loadDual('hr_employees'),
      ]);
      const local: Employee[] = (Array.isArray(emp) && emp.length) ? emp : [];
      const byId = new Map<string, Employee>();
      for (const e of local) if (e?.id) byId.set(String(e.id), e);
      for (const e of serverEmployees) if (e?.id) byId.set(String(e.id), { ...byId.get(String(e.id)), ...e });
      const base: Employee[] = [...byId.values()];


      // Overlay real logged hours from the time-tracking system (matched by full name).
      try {
        await refreshHours(base);
      } catch (err) {
        console.error('Could not load real hours from time-tracking:', err);
        setEmployees(base);
      }
    })();
  }, [user?.id]);

  /**
   * Pull the real hours, and the shifts being held back from them.
   *
   * Called again after a finish time is corrected, because the correction moves
   * hours from held into payable and the figures at the top of this screen
   * would otherwise keep showing the shortfall that has just been resolved.
   */
  async function refreshHours(base?: Employee[]) {
    const { data: { session } } = await supabase.auth.getSession();
    if (!session?.access_token) throw new Error('Sign in is required to load payroll hours.');
    const res = await fetch(
      `${TIME_API(projectId)}/hours-summary`,
      { headers: { Authorization: `Bearer ${session.access_token}` } }
    );
    if (!res.ok) throw new Error(`Time tracking responded ${res.status}`);
    const json = await res.json();
    setHeldShifts(Array.isArray(json?.held) ? json.held : []);
    const merge = (list: Employee[]) => (json?.success && json?.summary)
      ? list.map(e => {
          const h = json.summary[`${e.firstName} ${e.lastName}`.trim()];
          return h ? { ...e, hoursThisWeek: h.hoursThisWeek, hoursThisPeriod: h.hoursThisPeriod } : e;
        })
      : list;
    setEmployees(prev => merge(base ?? prev));
  }

  /**
   * Plant or remove a demo held shift.
   *
   * A real one only appears when somebody genuinely leaves a punch running for
   * sixteen hours, which is not something anybody can sit and wait for — so
   * there has to be a way to see this panel work. The planted entry is filed
   * under a name matching no employee and is flagged for review, so its hours
   * are held out of every payroll figure by construction: it cannot move
   * anybody's pay while it sits there. The server refuses both calls to anyone
   * who is not an admin.
   */
  async function demoHeldShift(action: 'plant' | 'remove') {
    setDemoBusy(true);
    try {
      const { data: { session } } = await supabase.auth.getSession();
      if (!session?.access_token) throw new Error('Sign in again to do this.');
      const res = await fetch(`${TIME_API(projectId)}/dev/demo-held-shift`, {
        method: action === 'plant' ? 'POST' : 'DELETE',
        headers: { Authorization: `Bearer ${session.access_token}` },
      });
      const json = await res.json().catch(() => ({}));
      if (!res.ok || !json?.success) throw new Error(json?.error || `Time tracking responded ${res.status}`);
      toast.success(action === 'plant'
        ? 'Demo shift planted — it is the amber panel above.'
        : `Removed ${json.removed} demo shift${json.removed === 1 ? '' : 's'}.`);
      await refreshHours();
    } catch (err: any) {
      toast.error(err?.message || 'Could not change the demo shift.');
    } finally {
      setDemoBusy(false);
    }
  }

  /** Every recorded shift, newest first. Admin, so this is everybody's. */
  async function loadSheet() {
    setSheetLoading(true);
    try {
      const { data: { session } } = await supabase.auth.getSession();
      if (!session?.access_token) return;
      const res = await fetch(`${TIME_API(projectId)}/entries`, {
        headers: { Authorization: `Bearer ${session.access_token}` },
      });
      const json = await res.json().catch(() => ({}));
      setSheet(Array.isArray(json?.entries) ? json.entries : []);
    } catch {
      /* The figures above still stand; a failed list is not worth a toast on
         every page load. */
    } finally {
      setSheetLoading(false);
    }
  }

  /**
   * Enter a day that has already happened.
   *
   * Every rule that matters — no future dates, no overlapping a shift already
   * on the timesheet, nothing past the sixteen-hour ceiling — is the server's,
   * in `POST /entries/manual`. This form only has to send what somebody read
   * off a paper timesheet and show the refusal if one comes back.
   */
  async function saveDay() {
    if (!day.employeeId) { toast.error('Whose day is it?'); return; }
    if (!day.date) { toast.error('Which day?'); return; }
    setDaySaving(true);
    try {
      const { data: { session } } = await supabase.auth.getSession();
      if (!session?.access_token) throw new Error('Sign in again to record this.');
      const res = await fetch(`${TIME_API(projectId)}/entries/manual`, {
        method: 'POST',
        headers: { Authorization: `Bearer ${session.access_token}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({
          employeeId: day.employeeId,
          date: day.date,
          start: day.start,
          finish: day.finish,
          breakMinutes: Number(day.breakMinutes) || 0,
          note: day.note,
        }),
      });
      const json = await res.json().catch(() => ({}));
      if (!res.ok || !json?.success) throw new Error(json?.error || `Time tracking responded ${res.status}`);
      toast.success(`${json.entry?.totalHours ?? 0}h recorded for ${json.entry?.employeeName || 'them'}. Approve it below when you are happy with it.`);
      setAddingDay(false);
      setDay((d) => ({ ...d, note: '' }));
      await Promise.all([loadSheet(), refreshHours()]);
    } catch (err: any) {
      toast.error(err?.message || 'Could not add that day.');
    } finally {
      setDaySaving(false);
    }
  }

  /** Approve one shift for payroll. The server refuses anything held. */
  async function approveEntry(entry: any) {
    setApprovingId(String(entry.id));
    try {
      const { data: { session } } = await supabase.auth.getSession();
      if (!session?.access_token) throw new Error('Sign in again to approve this.');
      const res = await fetch(`${TIME_API(projectId)}/entries/${encodeURIComponent(String(entry.id))}/approve`, {
        method: 'POST',
        headers: { Authorization: `Bearer ${session.access_token}`, 'Content-Type': 'application/json' },
      });
      const json = await res.json().catch(() => ({}));
      if (!res.ok || !json?.success) throw new Error(json?.error || `Time tracking responded ${res.status}`);
      toast.success(`${entry.totalHours || 0}h approved for ${entry.employeeName || 'them'}.`);
      await Promise.all([loadSheet(), refreshHours()]);
    } catch (err: any) {
      toast.error(err?.message || 'Could not approve that shift.');
    } finally {
      setApprovingId(null);
    }
  }

  /**
   * Record when somebody actually finished a shift the clock closed for them.
   *
   * The server does the checking — that the time is after the punch-in and
   * within a plausible shift — because this is the number that becomes a wage
   * and a customer's invoice, and a screen is not where that is decided.
   */
  async function saveFinishTime(shift: HeldShift) {
    if (!finishDraft) { toast.error('Enter when the shift actually finished.'); return; }
    setSavingFinish(true);
    try {
      const { data: { session } } = await supabase.auth.getSession();
      if (!session?.access_token) throw new Error('Sign in again to record this.');
      const res = await fetch(`${TIME_API(projectId)}/entries/${encodeURIComponent(shift.id)}/finish-time`, {
        method: 'POST',
        headers: { Authorization: `Bearer ${session.access_token}`, 'Content-Type': 'application/json' },
        // A datetime-local box has no timezone, so the browser's own is applied
        // here — the supervisor is typing the time the crew would say.
        body: JSON.stringify({ punchOut: new Date(finishDraft).toISOString() }),
      });
      const json = await res.json().catch(() => ({}));
      if (!res.ok || !json?.success) throw new Error(json?.error || `Time tracking responded ${res.status}`);
      toast.success(
        json.unallocatedHours > 0.01
          ? `${json.totalHours}h recorded — ${shift.employeeName} still has ${json.unallocatedHours}h to assign to a work order.`
          : `${json.totalHours}h recorded for ${shift.employeeName}.`
      );
      setFixingId(null);
      setFinishDraft('');
      await refreshHours();
    } catch (err: any) {
      toast.error(err?.message || 'Could not record the finish time.');
    } finally {
      setSavingFinish(false);
    }
  }

  /* The timesheet is only read on the tab that shows it — it is every shift
     ever recorded, and the employees tab has no use for it. */
  useEffect(() => { if (tab === 'payroll') void loadSheet(); }, [tab]);

  /**
   * THE FORTNIGHT, READ BEFORE IT IS APPROVED.
   *
   * Eric, 2026-12-12: *"add bi weekly approvales"*. The shift list below is
   * still there and still approves one at a time; this is the fortnight as a
   * whole, which is the unit a payment is actually made in.
   */
  async function loadPeriod(key: string) {
    setPeriodBusy(true);
    try {
      const { data: { session } } = await supabase.auth.getSession();
      if (!session?.access_token) throw new Error('Sign in again to read the pay period.');
      const res = await fetch(`${TIME_API(projectId)}/pay-periods/${encodeURIComponent(key)}`, {
        headers: { Authorization: `Bearer ${session.access_token}` },
      });
      const json = await res.json().catch(() => ({}));
      if (!res.ok || !json?.success) throw new Error(json?.error || `Time tracking responded ${res.status}`);
      setPeriod(json);
      /* The server's canonical start for this fortnight, which may differ from
         what we asked with — ask with the 12th, get the 7th. */
      if (json?.period?.startKey) setPeriodKey(json.period.startKey);
    } catch (err: any) {
      setPeriod(null);
      toast.error(err?.message || 'Could not read that pay period.');
    } finally {
      setPeriodBusy(false);
    }
  }

  useEffect(() => { if (tab === 'payroll') void loadPeriod(periodKey); }, [tab, periodKey]);

  /** The runs, from the server. One per fortnight, newest first. */
  async function loadRuns() {
    try {
      const { data: { session } } = await supabase.auth.getSession();
      if (!session?.access_token) return;
      const res = await fetch(`${TIME_API(projectId)}/payroll-runs`, {
        headers: { Authorization: `Bearer ${session.access_token}` },
      });
      const json = await res.json().catch(() => ({}));
      if (!res.ok || !json?.success) throw new Error(json?.error || `Time tracking responded ${res.status}`);
      setPayroll(Array.isArray(json.runs) ? json.runs : []);
    } catch (err: any) {
      toast.error(err?.message || 'Could not read the payroll runs.');
    }
  }

  useEffect(() => { if (tab === 'payroll') void loadRuns(); }, [tab]);

  /**
   * THE JOBS HOURS MAY GO TO.
   *
   * Eric, 2026-12-13: *"any quoted or approved jobs should show in that i can
   * attach hours too"*. Wider than the crew's own list on purpose — the office
   * reconciling a fortnight needs every job, a technician needs theirs.
   */
  async function loadBillableJobs() {
    try {
      const { data: { session } } = await supabase.auth.getSession();
      if (!session?.access_token) return;
      const res = await fetch(`${TIME_API(projectId)}/billable-jobs`, {
        headers: { Authorization: `Bearer ${session.access_token}` },
      });
      const json = await res.json().catch(() => ({}));
      if (!res.ok || !json?.success) throw new Error(json?.error || `Time tracking responded ${res.status}`);
      setJobOptions(Array.isArray(json.jobs) ? json.jobs : []);
    } catch (err: any) {
      toast.error(err?.message || 'Could not read the job list.');
    }
  }

  useEffect(() => { if (tab === 'payroll') void loadBillableJobs(); }, [tab]);

  /**
   * Put some of a day's hours on a job.
   *
   * Through `PATCH /entries/:id/allocations`, which is the route the week grid
   * and the portal already use — the same sum check, the same refusals, and
   * the same withdrawal from payroll when a split changes under a submission.
   * The existing split is sent back with the new line appended, because that
   * route takes the whole split rather than a delta.
   *
   * Choosing a QUOTED job activates it, server-side. The option says so before
   * it is chosen.
   */
  /**
   * Approve one person's fortnight.
   *
   * Eric, 2026-12-13: *"so i can see and approve"*. The server decides whether
   * they are ready — same rule as the whole fortnight, scoped to them — so the
   * button reflects what the route will do rather than this screen's guess.
   */
  async function approvePerson(row: any) {
    const id = String(row?.employeeId || '');
    setApprovingPerson(id);
    try {
      const { data: { session } } = await supabase.auth.getSession();
      if (!session?.access_token) throw new Error('Sign in again to approve this.');
      const res = await fetch(
        `${TIME_API(projectId)}/pay-periods/${encodeURIComponent(periodKey)}`
        + `/employees/${encodeURIComponent(id)}/approve`,
        { method: 'POST', headers: { Authorization: `Bearer ${session.access_token}` } },
      );
      const json = await res.json().catch(() => ({}));
      /* The reply carries the fortnight as it now stands, refusal included, so
         what is on screen is never stale after a refusal. */
      if (json?.period) setPeriod(json);
      if (!res.ok || !json?.success) throw new Error(json?.error || `Time tracking responded ${res.status}`);
      toast.success(
        `${json.approvedHours || 0}h approved for ${json.employeeName || 'them'}.`
        + (json?.run?.status === 'approved' ? ' The fortnight is clear — its run is approved.' : ''),
      );
      await Promise.all([loadRuns(), loadSheet(), refreshHours()]);
    } catch (err: any) {
      toast.error(err?.message || 'Could not approve those hours.');
    } finally {
      setApprovingPerson(null);
    }
  }

  async function attachHours(shift: any) {
    const hours = Number(assignHours);
    if (!assignJobId) { toast.error('Pick a job first.'); return; }
    if (!Number.isFinite(hours) || hours <= 0) { toast.error('How many hours?'); return; }
    setAssignBusy(true);
    try {
      const { data: { session } } = await supabase.auth.getSession();
      if (!session?.access_token) throw new Error('Sign in again to do this.');
      const existing = (shift.jobs || [])
        .filter((j: any) => j.jobId)
        .map((j: any) => ({ workOrderId: j.jobId, hours: j.hours, note: j.note || '' }));
      const res = await fetch(`${TIME_API(projectId)}/entries/${encodeURIComponent(shift.id)}/allocations`, {
        method: 'PATCH',
        headers: {
          Authorization: `Bearer ${session.access_token}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({ allocations: [...existing, { workOrderId: assignJobId, hours }] }),
      });
      const json = await res.json().catch(() => ({}));
      if (!res.ok || !json?.success) throw new Error(json?.error || `Time tracking responded ${res.status}`);
      const chosen = jobOptions.find(j => j.id === assignJobId);
      toast.success(
        `${hours}h on ${chosen?.title || 'the job'}`
        + (chosen?.state === 'quoted' ? ' — and that job is active now.' : '.'),
      );
      setAssigningShift(null);
      setAssignJobId('');
      setAssignHours('');
      await Promise.all([loadPeriod(periodKey), loadBillableJobs(), loadSheet()]);
    } catch (err: any) {
      toast.error(err?.message || 'Could not put those hours on a job.');
    } finally {
      setAssignBusy(false);
    }
  }

  /**
   * Create the fortnight's run, or move it one rung.
   *
   * The server owns the ladder — draft, approved, paid, forward only — so a
   * refusal here is the route refusing, not this screen guessing. With no
   * `status` it means "build the run for this fortnight from what is
   * approved".
   */
  async function moveRun(startKey: string, status?: 'approved' | 'paid') {
    setRunBusy(`${startKey}:${status || 'create'}`);
    try {
      const { data: { session } } = await supabase.auth.getSession();
      if (!session?.access_token) throw new Error('Sign in again to do this.');
      const res = await fetch(`${TIME_API(projectId)}/payroll-runs/${encodeURIComponent(startKey)}`, {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${session.access_token}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify(status ? { status } : {}),
      });
      const json = await res.json().catch(() => ({}));
      if (!res.ok || !json?.success) throw new Error(json?.error || `Time tracking responded ${res.status}`);
      toast.success(
        status === 'paid' ? 'Marked paid.'
          : status === 'approved' ? 'Run approved.'
            : 'Run created for this fortnight.',
      );
      await loadRuns();
    } catch (err: any) {
      toast.error(err?.message || 'Could not move that payroll run.');
    } finally {
      setRunBusy(null);
    }
  }

  /**
   * Approve the fortnight.
   *
   * The server refuses the whole period while any shift in it is held or has
   * hours on no job, and answers with the list — which is already in `period`
   * before the click, so the button is disabled rather than hopeful.
   */
  async function approvePeriod() {
    setApprovingPeriod(true);
    try {
      const { data: { session } } = await supabase.auth.getSession();
      if (!session?.access_token) throw new Error('Sign in again to approve this.');
      const res = await fetch(
        `${TIME_API(projectId)}/pay-periods/${encodeURIComponent(periodKey)}/approve`,
        { method: 'POST', headers: { Authorization: `Bearer ${session.access_token}` } },
      );
      const json = await res.json().catch(() => ({}));
      /* The reply carries the period as it now stands either way, refusal
         included — so the blockers on screen are never stale. */
      if (json?.period) setPeriod(json);
      if (!res.ok || !json?.success) throw new Error(json?.error || `Time tracking responded ${res.status}`);
      toast.success(
        `${json.approvedCount || 0} shift${json.approvedCount === 1 ? '' : 's'}`
        + ` approved — ${json.approvedHours || 0}h for ${json?.totals?.employeeCount || 0} employee`
        + `${json?.totals?.employeeCount === 1 ? '' : 's'}.`,
      );
      await Promise.all([loadSheet(), refreshHours()]);
    } catch (err: any) {
      toast.error(err?.message || 'Could not approve this fortnight.');
    } finally {
      setApprovingPeriod(false);
    }
  }

  /**
   * DELETIONS HAVE TO BE SAID OUT LOUD.
   *
   * The server merges roster writes now, so a browser that loaded before a new
   * hire existed can no longer delete them by saving its stale array. The cost
   * of that is an ambiguity the server cannot resolve: a row missing from this
   * array is either one somebody just deleted or one this screen never knew
   * about, and only this screen knows which.
   *
   * So the ids removed here travel with the save. Kept in a ref rather than
   * state because changing it must not itself trigger the save effect, and
   * cleared once the write that carries them has gone out.
   */
  const removedIds = useRef<string[]>([]);
  useEffect(() => {
    const removed = removedIds.current;
    removedIds.current = [];
    void saveDual('hr_employees', employees, removed.length ? { removedIds: removed } : undefined);
  }, [employees]);
  /*
   * `saveDual('hr_payroll', payroll)` used to run on every state change. It is
   * gone: a run is a server record, and the only thing that may move its
   * status is the route that knows the ladder. A browser writing the whole
   * list back on every render is how a paid run became a draft again.
   */

  const active = employees.filter(e => e.status === 'active');
  const totalHours = active.reduce((s, e) => s + e.hoursThisWeek, 0);
  const periodPay = active.reduce((s, e) => s + (e.payType === 'salary' ? e.payRate / 26 : e.payRate * e.hoursThisPeriod), 0);

  /**
   * Persist a company's employer burden.
   *
   * Saved on blur rather than on every keystroke: the field is a percentage
   * somebody types a digit at a time, and writing "2" on the way to "20" would
   * briefly tell the server a wrong number.
   */
  async function saveBurden(orgId: string, percent: number | null) {
    try {
      const { data: { session } } = await supabase.auth.getSession();
      if (!session?.access_token) { toast.error('Sign in to change this.'); return; }
      const res = await fetch(`${TIME_API(projectId)}/employers/${orgId}/burden`, {
        method: 'PUT',
        headers: { Authorization: `Bearer ${session.access_token}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({ laborBurdenPercent: percent }),
      });
      const json = await res.json().catch(() => ({}));
      if (!res.ok || json?.success === false) throw new Error(json?.error || 'Could not save that.');
      toast.success(percent === null ? 'Employer burden cleared' : `Employer burden set to ${percent}%`);
    } catch (error: any) {
      toast.error(error.message || 'Could not save the employer burden.');
    }
  }

  /** The operator, whose people an unset employer belongs to. */
  const operatorOrgId = employers.find(o => o.type === 'operator')?.id ?? null;

  const filtered = employees.filter(e => {
    const q = search.toLowerCase();
    const matchesSearch = !q || `${e.firstName} ${e.lastName} ${e.role}`.toLowerCase().includes(q);
    if (!matchesSearch) return false;
    if (employerFilter === 'all') return true;
    /*
      UNSET COUNTS AS THE OPERATOR'S, never as nobody's. Employees predate this
      field entirely; excluding the unset would empty the list and, worse, is
      the same mistake that would drop a crew member from a rota.
    */
    const theirs = e.employerOrgId ?? operatorOrgId;
    return theirs === employerFilter;
  });

  /**
   * Save to the employee record the rest of the platform actually reads.
   *
   * This used to write only `hr_employees`, a store of its own, joined to time
   * tracking by matching full names. Job costing reads `time_employee:<id>`,
   * so a pay rate set here reached the figures on this page and nothing else —
   * every hour booked by that person was still counted as unpriced.
   *
   * Now it posts to the same admin-gated route the timeclock uses, so there is
   * one employee list and one place each rate lives. The local state is updated
   * from what the server returns rather than from what was typed, so a refusal
   * shows as a refusal instead of a saved-looking screen.
   */
  async function saveEmp(emp: Partial<Employee>) {
    if (!emp.firstName || !emp.lastName) { toast.error('Name required'); return; }
    const id = emp.id || `EMP-${Date.now()}`;
    const name = `${emp.firstName} ${emp.lastName}`.trim();
    try {
      const { data: { session } } = await supabase.auth.getSession();
      if (!session?.access_token) throw new Error('Sign in again to save.');
      const res = await fetch(`${TIME_API(projectId)}/employees`, {
        method: 'POST',
        headers: { Authorization: `Bearer ${session.access_token}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({
          id, name,
          role: emp.role || 'Employee',
          department: emp.department || 'field',
          phoneNumber: emp.phone || '',
          payType: emp.payType || 'hourly',
          workerType: emp.workerType || 'w2',
          employerOrgId: emp.employerOrgId ?? null,
          payRate: Number(emp.payRate) || 0,
          billRate: Number(emp.billRate) || 0,
          trades: Array.isArray(emp.trades) ? emp.trades : [],
        }),
      });
      const json = await res.json().catch(() => ({}));
      if (!res.ok || json?.success === false) throw new Error(json?.error || `Save failed (${res.status})`);

      const full = { ...emp, id } as Employee;
      setEmployees(prev => {
        const i = prev.findIndex(x => x.id === full.id);
        if (i >= 0) { const n = [...prev]; n[i] = full; return n; }
        return [...prev, full];
      });
      setEditing(null);
      toast.success('Saved');
    } catch (error: any) {
      toast.error(error.message || 'Could not save this employee.');
    }
  }

  function deleteEmp(id: string) {
    if (!confirm('Delete employee?')) return;
    /* Recorded before the state change, so the save effect that follows
       carries it — otherwise the server keeps the row it just merged. */
    removedIds.current = [...removedIds.current, id];
    setEmployees(prev => prev.filter(e => e.id !== id));
  }

  function exportCSV() {
    const rows = [['ID','Name','Role','Dept','Status (W-2/W-9)','Pay Type','Rate','Status'],
      ...employees.map(e => [e.id, `${e.firstName} ${e.lastName}`, e.role, e.department, e.workerType === 'w9' ? 'W-9' : 'W-2', e.payType, e.payRate, e.status])
    ].map(r => r.join(',')).join('\n');
    const a = document.createElement('a'); a.href = URL.createObjectURL(new Blob([rows], { type: 'text/csv' })); a.download = 'employees.csv'; a.click();
  }

  /**
   * THIS PAGE IS NOT FOR EVERY EMPLOYEE.
   *
   * `time-tracking` is in `PORTAL_ALLOWED_ROUTES` for `employee`
   * (`lib/portalAccess.ts`) and `routes.tsx` maps that route to THIS
   * component, so a crew login has always been able to open the payroll
   * screen — pay rates, bill rates, approval buttons — by its own allowed
   * route.
   *
   * The server is the real boundary and always was: rates, the payroll report
   * and approval are all `requireAdmin`, and `hours-summary` returns a
   * non-admin only their own aggregate. So this is a refusal, not a repair of
   * one. It stops a screen full of broken calls and empty money columns being
   * presented to somebody as if it were theirs to use.
   *
   * After every hook, deliberately. An early return above them skips hooks on
   * the render where `isAdmin` resolves, which React counts as a different
   * component. `authLoading` is the same reason the other way round: `isAdmin`
   * is false until the role lands, and flashing a refusal at an administrator
   * is its own kind of wrong.
   */
  if (authLoading) {
    return (
      <div className="min-h-screen p-6" style={{ background: '#0a0a0a', color: 'white' }}>
        <p className="text-sm text-gray-500">Checking your access…</p>
      </div>
    );
  }
  if (!isAdmin && !isOwner) {
    return (
      <div className="min-h-screen p-4 sm:p-6" style={{ background: '#0a0a0a', color: 'white' }}>
        <div className="mx-auto mt-10 max-w-md rounded-2xl p-6 text-center"
          style={{ background: '#111', border: '1px solid rgba(255,255,255,0.07)' }}>
          <AlertTriangle className="mx-auto mb-3 h-8 w-8 text-yellow-500" />
          <h1 className="mb-2 font-black text-white">This screen is for administrators</h1>
          <p className="mb-5 text-sm text-gray-400">
            Pay rates and payroll live here. Your own hours, and the timesheet you
            fill in, are on your portal.
          </p>
          <button
            onClick={() => onNavigate?.('employee-portal')}
            className="rounded-xl px-4 py-2 text-sm font-black text-white"
            style={{ background: 'linear-gradient(135deg,#ea580c,#c2410c)' }}
          >
            Go to my portal
          </button>
        </div>
      </div>
    );
  }

  return (
    <div className="min-h-screen p-4 sm:p-6" style={{ background: '#0a0a0a', color: 'white' }}>
      {editing !== null && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4" style={{ background: 'rgba(0,0,0,0.8)' }}>
          <div className="w-full max-w-lg rounded-2xl overflow-hidden" style={{ background: '#111', border: '1px solid rgba(255,255,255,0.1)' }}>
            <div className="flex items-center justify-between p-5 border-b" style={{ borderColor: 'rgba(255,255,255,0.07)' }}>
              <h2 className="font-black text-white">{editing.id ? 'Edit' : 'Add'} Employee</h2>
              <button onClick={() => setEditing(null)}><X className="w-5 h-5 text-gray-500" /></button>
            </div>
            <div className="p-5 grid grid-cols-2 gap-3 overflow-y-auto max-h-[60vh]">
              {([['firstName','First Name'],['lastName','Last Name'],['email','Email'],['phone','Phone'],['role','Role']] as [keyof Employee, string][]).map(([k, label]) => (
                <div key={k} className={k === 'email' ? 'col-span-2' : ''}>
                  <p className="text-xs text-gray-500 mb-1">{label}</p>
                  <input value={(editing[k] as string) || ''} onChange={e => setEditing(prev => ({ ...prev, [k]: e.target.value }))}
                    className="w-full px-3 py-2 rounded-xl text-sm text-white focus:outline-none"
                    style={{ background: '#0d0d0d', border: '1px solid rgba(255,255,255,0.08)' }} />
                </div>
              ))}
              <div>
                <p className="text-xs text-gray-500 mb-1">Employed by</p>
                <select value={editing.employerOrgId || ''} onChange={e => setEditing(p => ({ ...p, employerOrgId: e.target.value || null }))}
                  className="w-full px-3 py-2 rounded-xl text-sm text-white focus:outline-none"
                  style={{ background: '#0d0d0d', border: '1px solid rgba(255,255,255,0.08)' }}>
                  {/* Unset is a real option and reads as the operator's, not as
                      nobody's — see employerOrgId on Employee. */}
                  <option value="">Not set</option>
                  {employers.map(o => <option key={o.id} value={o.id}>{o.name}</option>)}
                </select>
              </div>
              <div>
                <p className="text-xs text-gray-500 mb-1">Employment status</p>
                <select value={editing.workerType || 'w2'} onChange={e => setEditing(p => ({ ...p, workerType: e.target.value as WorkerType }))}
                  className="w-full px-3 py-2 rounded-xl text-sm text-white focus:outline-none"
                  style={{ background: '#0d0d0d', border: '1px solid rgba(255,255,255,0.08)' }}>
                  <option value="w2">W-2 employee</option><option value="w9">W-9 contractor</option>
                </select>
                {/*
                  Said out loud because it changes what the margin means, not
                  just what the record says. No burden multiplier is applied
                  anywhere yet, so a W-2 hour is costed at the bare rate.
                */}
                {editing.workerType !== 'w9' && (() => {
                  const org = employers.find(o => o.id === editing.employerOrgId);
                  const pct = org?.laborBurdenPercent ?? null;
                  const base = hourlyCost(editing);
                  // Shown against a real rate so the percentage is not abstract.
                  if (pct === null || base === null) {
                    return (
                      <p className="mt-1 text-[11px] text-gray-500">
                        Costed at the pay rate — no employer burden set for this company
                      </p>
                    );
                  }
                  return (
                    <p className="mt-1 text-[11px] text-gray-500">
                      With {pct}% employer burden, an hour really costs ${(base * (1 + pct / 100)).toFixed(2)}
                    </p>
                  );
                })()}
              </div>
              <div>
                <p className="text-xs text-gray-500 mb-1">Pay Type</p>
                <select value={editing.payType || 'hourly'} onChange={e => setEditing(p => ({ ...p, payType: e.target.value as PayType }))}
                  className="w-full px-3 py-2 rounded-xl text-sm text-white focus:outline-none"
                  style={{ background: '#0d0d0d', border: '1px solid rgba(255,255,255,0.08)' }}>
                  <option value="hourly">Hourly</option><option value="salary">Salary</option><option value="contract">Contract</option>
                </select>
              </div>
              <div>
                <p className="text-xs text-gray-500 mb-1">
                  {editing.payType === 'salary' ? 'Salary (per year)' : 'Pay rate (per hour)'}
                </p>
                <input type="number" value={editing.payRate || ''} onChange={e => setEditing(p => ({ ...p, payRate: parseFloat(e.target.value) }))}
                  className="w-full px-3 py-2 rounded-xl text-sm text-white focus:outline-none"
                  style={{ background: '#0d0d0d', border: '1px solid rgba(255,255,255,0.08)' }} />
                {/*
                  Said out loud, because the same field means two different
                  things depending on the pay type and a salary entered as an
                  hourly rate would cost a job seventy-two thousand an hour.
                */}
                {editing.payType === 'salary' && hourlyCost(editing) !== null && (
                  <p className="mt-1 text-[11px] text-gray-500">
                    Costs ${hourlyCost(editing)!.toFixed(2)}/hr on a job ({HOURS_PER_YEAR}h year)
                  </p>
                )}
              </div>
              <div>
                <p className="text-xs text-gray-500 mb-1">Billed out (per hour)</p>
                <input type="number" value={editing.billRate || ''} onChange={e => setEditing(p => ({ ...p, billRate: parseFloat(e.target.value) }))}
                  className="w-full px-3 py-2 rounded-xl text-sm text-white focus:outline-none"
                  style={{ background: '#0d0d0d', border: '1px solid rgba(255,255,255,0.08)' }} />
                {/*
                  The margin, shown where both numbers are being typed — it is
                  the figure the pair exists to produce, and a rate billed
                  below cost should be visible while it is being set rather
                  than discovered on a job report later.
                */}
                {(() => {
                  const cost = hourlyCost(editing);
                  const bill = hourlyBill(editing);
                  if (cost === null || bill === null) return null;
                  const profit = bill - cost;
                  return (
                    <p className={`mt-1 text-[11px] ${profit < 0 ? 'text-red-400' : 'text-green-400'}`}>
                      {profit < 0 ? 'Billed BELOW cost: ' : 'Margin: '}
                      ${profit.toFixed(2)}/hr ({((profit / bill) * 100).toFixed(0)}%)
                    </p>
                  );
                })()}
              </div>
              <div>
                <p className="text-xs text-gray-500 mb-1">Status</p>
                <select value={editing.status || 'active'} onChange={e => setEditing(p => ({ ...p, status: e.target.value as Status }))}
                  className="w-full px-3 py-2 rounded-xl text-sm text-white focus:outline-none"
                  style={{ background: '#0d0d0d', border: '1px solid rgba(255,255,255,0.08)' }}>
                  <option value="active">Active</option><option value="inactive">Inactive</option><option value="onleave">On Leave</option>
                </select>
              </div>
              <div>
                <p className="text-xs text-gray-500 mb-1">Start Date</p>
                <input type="date" value={editing.startDate || ''} onChange={e => setEditing(p => ({ ...p, startDate: e.target.value }))}
                  className="w-full px-3 py-2 rounded-xl text-sm text-white focus:outline-none"
                  style={{ background: '#0d0d0d', border: '1px solid rgba(255,255,255,0.08)' }} />
              </div>
            </div>

            {/*
              Trades, which had no field anywhere until now.

              The scheduler matches a job's trade against these, and it treats
              an EMPTY list as unrecorded rather than as "none" — somebody with
              no trades is offered for any work and flagged, because excluding
              them would empty the schedule for a roster nobody has filled in.
              So leaving this blank is safe; filling it in is what makes a
              proposal sharp instead of caveated.
            */}
            <div className="px-5 pb-5">
              <p className="text-xs text-gray-500 mb-2">
                Trades — what the scheduler will offer them
              </p>
              <div className="flex flex-wrap gap-2">
                {TRADE_IDS.map(id => {
                  const held: string[] = Array.isArray(editing.trades) ? editing.trades : [];
                  const on = held.includes(id);
                  return (
                    <button key={id} type="button"
                      onClick={() => setEditing(p => {
                        const current: string[] = Array.isArray(p?.trades) ? p!.trades : [];
                        return { ...p, trades: on ? current.filter(t => t !== id) : [...current, id] };
                      })}
                      className={`rounded-lg border px-3 py-1.5 text-xs font-semibold transition ${
                        on
                          ? 'border-orange-500/50 bg-orange-500/15 text-orange-300'
                          : 'border-[#2A2A2A] text-gray-500 hover:border-gray-600'
                      }`}>
                      {TRADE_LABELS[id] || id}
                    </button>
                  );
                })}
              </div>
              {(!editing.trades || editing.trades.length === 0) && (
                <p className="mt-2 text-[11px] text-amber-400">
                  None recorded — they will be offered for any trade and every proposal about them will carry a caveat.
                </p>
              )}
            </div>

            <div className="flex justify-end gap-3 p-5 border-t" style={{ borderColor: 'rgba(255,255,255,0.07)' }}>
              <button onClick={() => setEditing(null)} className="px-5 py-2 rounded-xl text-sm text-gray-500">Cancel</button>
              <button onClick={() => saveEmp(editing)} className="flex items-center gap-2 px-5 py-2 rounded-xl text-sm font-black text-white"
                style={{ background: 'linear-gradient(135deg,#ea580c,#c2410c)' }}>
                <Save className="w-4 h-4" /> Save
              </button>
            </div>
          </div>
        </div>
      )}

      <div className="max-w-5xl mx-auto space-y-5">
        <div className="flex items-center justify-between flex-wrap gap-3">
          <div className="flex items-center gap-4">
            <div className="w-14 h-14 rounded-2xl flex items-center justify-center" style={{ background: 'rgba(234,88,12,0.12)', border: '1px solid rgba(234,88,12,0.25)' }}>
              <Users className="w-7 h-7 text-orange-400" />
            </div>
            <div>
              <h1 className="text-3xl font-black text-white">HR & Employee Hub</h1>
              <p className="text-gray-500 text-sm">Payroll · Time Tracking · Team Management</p>
            </div>
          </div>
          <div className="flex gap-2">
            <button onClick={exportCSV} className="flex items-center gap-2 px-4 py-2 rounded-xl text-sm font-bold text-gray-500" style={{ background: 'rgba(255,255,255,0.04)', border: '1px solid rgba(255,255,255,0.07)' }}>
              <Download className="w-4 h-4" /> Export
            </button>
            <button onClick={() => setEditing({ payType: 'hourly', workerType: 'w2', payRate: 25, status: 'active', startDate: new Date().toISOString().slice(0,10), hoursThisWeek: 0, hoursThisPeriod: 0, certifications: [], notes: '', department: 'field' })}
              className="flex items-center gap-2 px-4 py-2 rounded-xl text-sm font-black text-white" style={{ background: 'linear-gradient(135deg,#ea580c,#c2410c)' }}>
              <Plus className="w-4 h-4" /> Add Employee
            </button>
          </div>
        </div>

        <div className="grid grid-cols-2 sm:grid-cols-3 gap-3">
          {[
            { label: 'Active Employees', value: active.length, icon: Users, color: '#fb923c' },
            { label: 'Hours This Week', value: totalHours, icon: Clock, color: '#60a5fa' },
            { label: 'Period Payroll Est', value: `$${Math.round(periodPay).toLocaleString()}`, icon: DollarSign, color: '#34d399' },
          ].map(k => (
            <div key={k.label} className="rounded-2xl p-4" style={{ background: '#111', border: '1px solid rgba(255,255,255,0.07)' }}>
              <k.icon className="w-4 h-4 mb-2" style={{ color: k.color }} />
              <p className="text-xl font-black text-white">{k.value}</p>
              <p className="text-xs text-gray-500 mt-0.5">{k.label}</p>
            </div>
          ))}
        </div>

        <div className="flex gap-2 sm:gap-1 p-1.5 sm:p-1 rounded-xl" style={{ background: '#111', border: '1px solid rgba(255,255,255,0.07)' }}>
          {(['employees', 'payroll', 'time off'] as const).map(t => (
            <button key={t} onClick={() => setTab(t)} className="flex-1 py-2 rounded-lg text-sm font-bold capitalize transition"
              style={tab === t ? { background: '#ea580c', color: 'white' } : { color: '#6b7280' }}>
              {t}
              {/* Held shifts only appear on the payroll tab, so the count has to
                  be visible from the other one or nobody finds them. */}
              {t === 'time off' && pendingTimeOff > 0 && (
                <span className="ml-2 px-1.5 py-0.5 rounded-full text-[10px] font-black text-amber-400 bg-amber-500/15 border border-amber-500/30">
                  {pendingTimeOff}
                </span>
              )}
              {t === 'payroll' && heldShifts.length > 0 && (
                <span className="ml-2 px-1.5 py-0.5 rounded-full text-[10px] font-black text-amber-400 bg-amber-500/15 border border-amber-500/30">
                  {heldShifts.length}
                </span>
              )}
            </button>
          ))}
        </div>

        {tab === 'employees' && (
          <div className="space-y-3">
            <div className="relative">
              <Search className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-gray-600" />
              <input value={search} onChange={e => setSearch(e.target.value)} placeholder="Search employees…"
                className="w-full pl-9 pr-4 py-2.5 rounded-xl text-sm text-white focus:outline-none"
                style={{ background: '#111', border: '1px solid rgba(255,255,255,0.08)' }} />
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <select value={employerFilter} onChange={e => setEmployerFilter(e.target.value)}
                className="px-3 py-2 rounded-xl text-sm text-white focus:outline-none"
                style={{ background: '#111', border: '1px solid rgba(255,255,255,0.08)' }}>
                <option value="all">All companies</option>
                {employers.map(o => <option key={o.id} value={o.id}>{o.name}</option>)}
              </select>

              {/*
                The employer burden, edited where payroll is. Blank clears it,
                and cleared means no burden is applied rather than zero being
                asserted — the difference matters, because one is "we have not
                said" and the other is "there is none".
              */}
              {employerFilter !== 'all' && (() => {
                const org = employers.find(o => o.id === employerFilter);
                if (!org) return null;
                return (
                  <div className="flex items-center gap-2">
                    <span className="text-xs text-gray-500">Employer burden</span>
                    <input
                      type="number" min={0} max={100} step={0.5}
                      value={org.laborBurdenPercent ?? ''}
                      placeholder="not set"
                      onChange={e => {
                        const v = e.target.value === '' ? null : Number(e.target.value);
                        setEmployers(prev => prev.map(o => o.id === org.id ? { ...o, laborBurdenPercent: v } : o));
                      }}
                      onBlur={() => void saveBurden(org.id, org.laborBurdenPercent)}
                      className="w-24 px-2 py-2 rounded-xl text-sm text-white focus:outline-none"
                      style={{ background: '#111', border: '1px solid rgba(255,255,255,0.08)' }} />
                    <span className="text-xs text-gray-500">
                      % on W-2 hours{org.laborBurdenPercent === null ? ' — not set, nothing added' : ''}
                    </span>
                  </div>
                );
              })()}
            </div>
            {filtered.map(emp => {
              const open = expanded === emp.id;
              const pay = emp.payType === 'salary' ? emp.payRate / 26 : emp.payRate * emp.hoursThisPeriod;
              return (
                <div key={emp.id} className="rounded-2xl overflow-hidden" style={{ background: '#111', border: '1px solid rgba(255,255,255,0.07)' }}>
                  <div className="flex items-center gap-3 p-4">
                    <div className="w-10 h-10 rounded-xl flex items-center justify-center font-black text-sm flex-shrink-0" style={{ background: 'rgba(234,88,12,0.12)', color: '#fb923c' }}>
                      {emp.firstName[0]}{emp.lastName[0]}
                    </div>
                    <div className="flex-1 min-w-0">
                      <div className="flex items-center gap-2 flex-wrap">
                        <p className="font-bold text-white text-sm">{emp.firstName} {emp.lastName}</p>
                        <span className={`text-[10px] font-black px-2 py-0.5 rounded-full border ${STATUS_CLS[emp.status]}`}>{emp.status}</span>
                      </div>
                      <p className="text-xs text-gray-500">{emp.role} · {emp.department}</p>
                    </div>
                    <p className="hidden sm:block text-sm font-black text-white">{emp.payType === 'salary' ? `$${(emp.payRate/1000).toFixed(0)}k/yr` : `$${emp.payRate}/hr`}</p>
                    <p className="hidden sm:block text-sm font-bold text-green-400">${Math.round(pay).toLocaleString()}</p>
                    <div className="flex gap-1">
                      <button onClick={() => setEditing(emp)} className="p-1.5 rounded-lg text-gray-600 hover:text-white transition"><Edit2 className="w-3.5 h-3.5" /></button>
                      <button onClick={() => deleteEmp(emp.id)} className="p-1.5 rounded-lg text-gray-600 hover:text-red-400 transition"><Trash2 className="w-3.5 h-3.5" /></button>
                      <button onClick={() => setExpanded(open ? null : emp.id)} className="p-1.5 rounded-lg text-gray-600 hover:text-white transition">
                        {open ? <ChevronUp className="w-4 h-4" /> : <ChevronDown className="w-4 h-4" />}
                      </button>
                    </div>
                  </div>
                  {open && (
                    <div className="border-t px-4 pb-3 pt-2 grid grid-cols-2 sm:grid-cols-3 gap-2 text-xs" style={{ borderColor: 'rgba(255,255,255,0.06)' }}>
                      <div><p className="text-gray-600">Email</p><p className="text-gray-300">{emp.email}</p></div>
                      <div><p className="text-gray-600">Phone</p><p className="text-gray-300">{emp.phone}</p></div>
                      <div><p className="text-gray-600">Start Date</p><p className="text-gray-300">{emp.startDate}</p></div>
                      <div className="col-span-3">
                        <p className="text-gray-600 mb-1">Certifications</p>
                        <div className="flex gap-1 flex-wrap">
                          {emp.certifications.length ? emp.certifications.map((c,i) => (
                            <span key={i} className="text-[10px] px-2 py-0.5 rounded-full" style={{ background: 'rgba(234,88,12,0.1)', color: '#fb923c' }}>{c}</span>
                          )) : <span className="text-gray-600">None</span>}
                        </div>
                      </div>
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        )}

        {tab === 'time off' && (
          /*
            Names come from the roster this screen already holds, so the list
            reads as people rather than as uuids. Falls back to the id when
            somebody self-provisioned a timesheet and has no HR record yet.
          */
          <TimeOffApprovals
            onPendingCount={setPendingTimeOff}
            nameFor={(id) => {
              const match = employees.find(e => String(e.id) === String(id));
              return match ? `${match.firstName} ${match.lastName}`.trim() : id;
            }}
          />
        )}

        {tab === 'payroll' && (
          <div className="space-y-3">
            {/* THE FORTNIGHT. What is about to be approved, before approving
                it — who worked, how much, and anything in the way. */}
            <div className="rounded-2xl p-4" style={{ background: '#111', border: '1px solid rgba(255,255,255,0.07)' }}>
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div className="flex items-center gap-2">
                  <button
                    onClick={() => setPeriodKey(shiftPayPeriod(periodKey, -1).startKey)}
                    disabled={periodBusy || approvingPeriod}
                    title="The fortnight before"
                    className="rounded-xl border p-1.5 disabled:opacity-40"
                    style={{ borderColor: 'rgba(255,255,255,0.12)' }}
                  >
                    <ChevronLeft className="h-4 w-4 text-gray-400" />
                  </button>
                  <div>
                    <p className="text-[10px] font-black uppercase tracking-wide text-gray-500">Pay period</p>
                    <p className="font-black text-white">
                      {period?.period?.label || payPeriodLabel(payPeriodOf(periodKey))}
                    </p>
                    {/* The Friday it is paid on. Eric, 2026-12-13: "pay was
                        last friday" — the fortnight ends on a Sunday and is
                        paid five days later. */}
                    {period?.period?.payDayLabel && (
                      <p className="text-[11px] text-gray-500">
                        Paid {period.period.payDayLabel}
                        {/* A Thursday with no explanation looks like a slip. */}
                        {period.period.payDayMovedFrom && (
                          <span className="text-gray-600"> · moved up from {period.period.payDayMovedFrom}</span>
                        )}
                      </p>
                    )}
                  </div>
                  <button
                    onClick={() => setPeriodKey(shiftPayPeriod(periodKey, 1).startKey)}
                    disabled={periodBusy || approvingPeriod}
                    title="The fortnight after"
                    className="rounded-xl border p-1.5 disabled:opacity-40"
                    style={{ borderColor: 'rgba(255,255,255,0.12)' }}
                  >
                    <ChevronRight className="h-4 w-4 text-gray-400" />
                  </button>
                </div>

                <button
                  onClick={() => void approvePeriod()}
                  disabled={periodBusy || approvingPeriod || !period?.readyToApprove}
                  title={
                    period?.blockers?.length
                      ? 'Some shifts in this fortnight are not ready — see below.'
                      : !period?.totals?.payableHours
                        ? 'Nothing is waiting to be approved in this fortnight.'
                        : 'Approve every shift in this fortnight for payroll'
                  }
                  className="flex items-center gap-2 rounded-xl px-4 py-2 text-sm font-black text-white disabled:opacity-40"
                  style={{ background: 'linear-gradient(135deg,#ea580c,#c2410c)' }}
                >
                  <CheckCircle className="h-4 w-4" />
                  {approvingPeriod ? 'Approving…' : 'Approve this fortnight'}
                </button>
              </div>

              {periodBusy && !period && (
                <p className="mt-3 text-xs text-gray-500">Reading the fortnight…</p>
              )}

              {period && (
                <>
                  {/* WEEK BY WEEK, THEN THE FORTNIGHT.
                      Eric, 2026-12-13: "why dont i see a weekly total and bi
                      weekly total of hours". The fortnight is what gets paid;
                      the week is what hours are judged by, because overtime is
                      a weekly question — 41 and 41 is two weeks of overtime
                      and 50 and 32 is one, and both show as 82 for the
                      fortnight. */}
                  <div className="mt-4 grid grid-cols-3 gap-3">
                    {[
                      { label: `Week 1 · ${period.period?.weeks?.[0]?.startKey?.slice(5) || ''}`, value: period.totals?.weekOneHours ?? 0 },
                      { label: `Week 2 · ${period.period?.weeks?.[1]?.startKey?.slice(5) || ''}`, value: period.totals?.weekTwoHours ?? 0 },
                      { label: 'Fortnight', value: period.totals?.totalHours ?? 0, strong: true },
                    ].map(stat => (
                      <div key={stat.label}>
                        <p className="text-[10px] font-black uppercase tracking-wide text-gray-500">{stat.label}</p>
                        <p className={`font-black tabular-nums ${stat.strong ? 'text-white text-lg' : 'text-gray-200'}`}>{stat.value}h</p>
                      </div>
                    ))}
                  </div>

                  <div className="mt-3 grid grid-cols-3 gap-3 border-t pt-3" style={{ borderColor: 'rgba(255,255,255,0.06)' }}>
                    {[
                      { label: 'Waiting on you', value: period.totals?.payableHours ?? 0 },
                      { label: 'Already approved', value: period.totals?.approvedHours ?? 0 },
                      { label: 'Held back', value: period.totals?.heldHours ?? 0 },
                    ].map(stat => (
                      <div key={stat.label}>
                        <p className="text-[10px] font-black uppercase tracking-wide text-gray-500">{stat.label}</p>
                        <p className="font-black text-white tabular-nums">{stat.value}h</p>
                      </div>
                    ))}
                  </div>

                  {/* Why the button is refusing. Named, with the day, because a
                      total cannot show you which shift to go and fix. */}
                  {period.blockers?.length > 0 && (
                    <div className="mt-4 rounded-xl p-3" style={{ background: 'rgba(245,158,11,0.06)', border: '1px solid rgba(245,158,11,0.25)' }}>
                      <p className="flex items-center gap-1.5 text-xs font-black text-amber-300">
                        <AlertTriangle className="h-3.5 w-3.5" />
                        {period.blockers.length} shift{period.blockers.length === 1 ? '' : 's'} not ready — the fortnight cannot be approved yet
                      </p>
                      <ul className="mt-2 space-y-1">
                        {period.blockers.slice(0, 8).map((b: any) => (
                          <li key={b.id} className="text-xs text-gray-400">
                            <span className="font-bold text-white">{b.employeeName}</span>
                            {b.day ? ` · ${b.day}` : ''} — {b.reason}
                          </li>
                        ))}
                      </ul>
                      {period.blockers.length > 8 && (
                        <p className="mt-1 text-[11px] text-gray-600">
                          And {period.blockers.length - 8} more.
                        </p>
                      )}
                    </div>
                  )}

                  {period.employees?.length > 0 ? (
                    <div className="mt-4 space-y-1.5">
                      {period.employees.map((row: any) => {
                        const key = String(row.employeeId || row.employeeName);
                        const open = openPerson === key;
                        return (
                        <div key={key} className="rounded-xl" style={{ background: '#0d0d0d' }}>
                          <button
                            onClick={() => setOpenPerson(open ? null : key)}
                            className="flex w-full flex-wrap items-center justify-between gap-2 px-3 py-2 text-left"
                          >
                            <span className="flex items-center gap-1.5 text-sm font-bold text-white">
                              {open ? <ChevronUp className="h-3.5 w-3.5 text-gray-500" /> : <ChevronDown className="h-3.5 w-3.5 text-gray-500" />}
                              {row.employeeName}
                            </span>
                            <span className="text-xs text-gray-400 tabular-nums">
                              {/* Their week one, their week two, their fortnight. */}
                              <span className="text-gray-500">{row.weekOneHours ?? 0} + {row.weekTwoHours ?? 0} = </span>
                              <span className="font-bold text-gray-200">{row.totalHours}h</span>
                              {' · '}{row.shifts?.length || 0} shift{row.shifts?.length === 1 ? '' : 's'}
                              {row.approvedHours > 0 && ` · ${row.approvedHours}h approved`}
                              {row.heldHours > 0 && ` · ${row.heldHours}h held`}
                              {row.unallocatedHours > 0 && ` · ${row.unallocatedHours}h on no job`}
                            </span>
                          </button>

                          {/* THE DAYS, AND WHAT THEY WENT TO. A row saying
                              "16h · 2 shifts" is not something anybody can
                              approve. */}
                          {open && (
                            <div className="border-t px-3 py-2" style={{ borderColor: 'rgba(255,255,255,0.06)' }}>
                              {(row.shifts || []).map((shift: any) => (
                                <div key={shift.id} className="py-1.5">
                                  <div className="flex flex-wrap items-baseline justify-between gap-2">
                                    <span className="text-xs font-bold text-gray-200 tabular-nums">
                                      {shift.day} · {shift.totalHours}h
                                    </span>
                                    <span className="text-[10px] font-black uppercase tracking-wide">
                                      {shift.needsReview ? <span className="text-amber-400">held</span>
                                        : shift.approved ? <span className="text-green-400">approved</span>
                                          : shift.submittedToPayroll ? <span className="text-blue-300">sent</span>
                                            : <span className="text-gray-500">waiting</span>}
                                    </span>
                                  </div>

                                  {(shift.jobs || []).map((line: any, i: number) => (
                                    <div key={`${shift.id}-${line.jobId || 'none'}-${i}`}
                                      className="flex flex-wrap items-baseline justify-between gap-2 pl-3 text-[11px]">
                                      <span className={line.unassigned ? 'text-amber-400' : 'text-gray-400'}>
                                        {line.title}{line.customer ? ` · ${line.customer}` : ''}
                                      </span>
                                      <span className={`tabular-nums ${line.unassigned ? 'text-amber-400' : 'text-gray-500'}`}>
                                        {line.hours}h
                                      </span>
                                    </div>
                                  ))}

                                  {/* Attaching hours to a job, which is the
                                      other half of being able to approve. */}
                                  {!shift.approved && (
                                    assigningShift === shift.id ? (
                                      <div className="mt-1.5 flex flex-wrap items-end gap-2 pl-3">
                                        <label className="text-[11px] text-gray-400">
                                          <span className="mb-1 block">Job</span>
                                          <select
                                            value={assignJobId}
                                            onChange={e => setAssignJobId(e.target.value)}
                                            className="rounded-lg px-2 py-1.5 text-xs text-white"
                                            style={{ background: '#111', border: '1px solid rgba(255,255,255,0.12)' }}
                                          >
                                            <option value="">Pick a job…</option>
                                            {jobOptions.map(j => (
                                              <option key={j.id} value={j.id}>
                                                {j.title}{j.customer ? ` · ${j.customer}` : ''}
                                                {j.state === 'quoted' ? ' — quoted, will go active' : ''}
                                              </option>
                                            ))}
                                          </select>
                                        </label>
                                        <label className="text-[11px] text-gray-400">
                                          <span className="mb-1 block">Hours</span>
                                          <input
                                            type="number" min="0.25" step="0.25"
                                            value={assignHours}
                                            onChange={e => setAssignHours(e.target.value)}
                                            className="w-20 rounded-lg px-2 py-1.5 text-xs text-white"
                                            style={{ background: '#111', border: '1px solid rgba(255,255,255,0.12)' }}
                                          />
                                        </label>
                                        <button
                                          onClick={() => void attachHours(shift)}
                                          disabled={assignBusy}
                                          className="rounded-lg px-3 py-1.5 text-xs font-bold text-white disabled:opacity-40"
                                          style={{ background: 'linear-gradient(135deg,#ea580c,#c2410c)' }}
                                        >
                                          {assignBusy ? 'Saving…' : 'Attach'}
                                        </button>
                                        <button
                                          onClick={() => { setAssigningShift(null); setAssignJobId(''); setAssignHours(''); }}
                                          className="text-xs text-gray-500"
                                        >
                                          Cancel
                                        </button>
                                      </div>
                                    ) : (
                                      <button
                                        onClick={() => {
                                          setAssigningShift(shift.id);
                                          setAssignJobId('');
                                          /* Defaulted to what is not on a job
                                             yet, which is the hours this
                                             control exists to place. */
                                          setAssignHours(String(shift.unallocatedHours > 0 ? shift.unallocatedHours : shift.totalHours));
                                        }}
                                        className="mt-1 pl-3 text-[11px] font-bold text-orange-400"
                                      >
                                        + Put hours on a job
                                      </button>
                                    )
                                  )}
                                </div>
                              ))}

                              {/* Why this person cannot be approved, against
                                  the day it happened on. */}
                              {(row.blockers?.length || 0) > 0 && (
                                <ul className="mt-2 space-y-0.5 border-t pt-2" style={{ borderColor: 'rgba(255,255,255,0.06)' }}>
                                  {row.blockers.map((b: any) => (
                                    <li key={b.id} className="text-[11px] text-amber-400/90">
                                      {b.day ? `${b.day} — ` : ''}{b.reason}
                                    </li>
                                  ))}
                                </ul>
                              )}

                              <div className="mt-2 flex flex-wrap items-center justify-between gap-2 border-t pt-2"
                                style={{ borderColor: 'rgba(255,255,255,0.06)' }}>
                                <span className="text-[11px] text-gray-500 tabular-nums">
                                  {row.payableHours > 0
                                    ? `${row.payableHours}h waiting on you`
                                    : row.approvedHours > 0 ? 'All approved' : 'Nothing to approve'}
                                </span>
                                <button
                                  onClick={() => void approvePerson(row)}
                                  disabled={approvingPerson !== null || approvingPeriod || !row.readyToApprove}
                                  title={
                                    row.blockers?.length
                                      ? 'Some of their shifts are not ready — see above.'
                                      : !row.payableHours
                                        ? 'Nothing of theirs is waiting to be approved.'
                                        : `Approve ${row.employeeName}'s hours for this fortnight`
                                  }
                                  className="flex items-center gap-1.5 rounded-xl border border-blue-500/20 bg-blue-500/10 px-3 py-1.5 text-xs font-bold text-blue-400 disabled:opacity-40"
                                >
                                  <CheckCircle className="h-3.5 w-3.5" />
                                  {approvingPerson === String(row.employeeId)
                                    ? 'Approving…'
                                    : `Approve ${String(row.employeeName || '').split(' ')[0] || 'these'}`}
                                </button>
                              </div>
                            </div>
                          )}
                        </div>
                        );
                      })}
                    </div>
                  ) : (
                    <p className="mt-4 text-xs text-gray-500">No hours were worked in this fortnight.</p>
                  )}
                </>
              )}
            </div>

            {/* Held shifts come first. Their hours are missing from the estimate
                above, and a payroll run that is short by a day's labour should
                say so before somebody approves it. */}
            {heldShifts.length > 0 && (
              <div className="rounded-2xl p-4" style={{ background: '#111', border: '1px solid rgba(245,158,11,0.3)' }}>
                <div className="flex items-start gap-2">
                  <AlertTriangle className="w-5 h-5 shrink-0 text-amber-400 mt-0.5" />
                  <div className="min-w-0">
                    <p className="font-black text-white text-sm">
                      {heldShifts.length} shift{heldShifts.length === 1 ? '' : 's'} held back from payroll
                    </p>
                    <p className="text-xs text-gray-400 mt-0.5">
                      Nobody punched out of these, so the clock closed them after 16 hours with a
                      placeholder finish time. Their hours are not in the figures above. Ask what time
                      the person finished and record it here.
                    </p>
                  </div>
                </div>

                <div className="mt-3 space-y-2">
                  {heldShifts.map(shift => (
                    <div key={shift.id} className="rounded-xl p-3" style={{ background: '#0b0b0b', border: '1px solid rgba(255,255,255,0.07)' }}>
                      <div className="flex items-center justify-between flex-wrap gap-2">
                        <div className="min-w-0">
                          <p className="font-bold text-white text-sm">{shift.employeeName || 'Unnamed employee'}</p>
                          <p className="text-xs text-gray-500">
                            In {new Date(shift.punchIn).toLocaleString(undefined, { weekday: 'short', month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' })}
                            {' · '}
                            <span className="text-amber-400">{shift.totalHours}h placeholder</span>
                          </p>
                        </div>
                        {fixingId !== shift.id && (
                          <button
                            onClick={() => { setFixingId(shift.id); setFinishDraft(toLocalInput(shift.punchOut || shift.punchIn)); }}
                            className="px-3 py-1.5 rounded-xl text-xs font-bold text-amber-400 bg-amber-500/10 border border-amber-500/20"
                          >
                            Set finish time
                          </button>
                        )}
                      </div>

                      {fixingId === shift.id && (
                        <div className="mt-3 flex flex-wrap items-end gap-2">
                          <label className="text-xs text-gray-400">
                            <span className="block mb-1">When did they actually finish?</span>
                            <input
                              type="datetime-local"
                              value={finishDraft}
                              onChange={e => setFinishDraft(e.target.value)}
                              min={toLocalInput(shift.punchIn)}
                              className="px-3 py-2 rounded-xl text-sm text-white"
                              style={{ background: '#111', border: '1px solid rgba(255,255,255,0.12)' }}
                            />
                          </label>
                          <button
                            onClick={() => saveFinishTime(shift)}
                            disabled={savingFinish}
                            className="flex items-center gap-1.5 px-3 py-2 rounded-xl text-xs font-bold text-white disabled:opacity-50"
                            style={{ background: 'linear-gradient(135deg,#ea580c,#c2410c)' }}
                          >
                            <Save className="w-3.5 h-3.5" /> {savingFinish ? 'Saving…' : 'Record'}
                          </button>
                          <button
                            onClick={() => { setFixingId(null); setFinishDraft(''); }}
                            className="flex items-center gap-1.5 px-3 py-2 rounded-xl text-xs font-bold text-gray-400 border border-white/10"
                          >
                            <X className="w-3.5 h-3.5" /> Cancel
                          </button>
                          <p className="w-full text-[11px] text-gray-500">
                            The split across work orders was made against the placeholder, so it will
                            need redoing against the real hours before this can go to payroll.
                          </p>
                        </div>
                      )}
                    </div>
                  ))}
                </div>
              </div>
            )}

            {/* ─── The timesheet ───────────────────────────────────────────
                Below the held shifts and above the payroll runs: what was
                actually worked, what is approved, and the way to add a day
                nobody clocked. */}
            <div className="rounded-2xl p-4" style={{ background: '#111', border: '1px solid rgba(255,255,255,0.08)' }}>
              <div className="flex items-start justify-between gap-3 flex-wrap">
                <div className="min-w-0">
                  <p className="font-black text-white text-sm">Timesheet</p>
                  <p className="text-xs text-gray-400 mt-0.5">
                    Every recorded shift. A day nobody clocked can be entered here, and nothing
                    reaches payroll until it is approved.
                  </p>
                </div>
                <button
                  onClick={() => setAddingDay((v) => !v)}
                  className="px-3 py-1.5 rounded-xl text-xs font-bold text-orange-400 bg-orange-500/10 border border-orange-500/20"
                >
                  {addingDay ? 'Cancel' : '+ Add a worked day'}
                </button>
              </div>

              {addingDay && (
                <div className="mt-4 rounded-xl p-4" style={{ background: '#0a0a0a', border: '1px solid rgba(255,255,255,0.08)' }}>
                  <div className="grid gap-3 sm:grid-cols-2">
                    <label className="block">
                      <span className="block text-[11px] font-bold uppercase tracking-wide text-gray-500">Who</span>
                      <select
                        value={day.employeeId}
                        onChange={(e) => setDay((d) => ({ ...d, employeeId: e.target.value }))}
                        className="mt-1 w-full rounded-lg bg-black/40 border border-white/10 px-3 py-2 text-sm text-white"
                      >
                        <option value="">Choose somebody</option>
                        {employees.map((e) => (
                          <option key={e.id} value={e.id}>
                            {[e.firstName, e.lastName].filter(Boolean).join(' ') || e.id}
                          </option>
                        ))}
                      </select>
                    </label>
                    <label className="block">
                      <span className="block text-[11px] font-bold uppercase tracking-wide text-gray-500">Which day</span>
                      <input
                        type="date"
                        value={day.date}
                        max={new Date().toISOString().slice(0, 10)}
                        onChange={(e) => setDay((d) => ({ ...d, date: e.target.value }))}
                        className="mt-1 w-full rounded-lg bg-black/40 border border-white/10 px-3 py-2 text-sm text-white"
                      />
                    </label>
                    <label className="block">
                      <span className="block text-[11px] font-bold uppercase tracking-wide text-gray-500">Started</span>
                      <input
                        type="time"
                        value={day.start}
                        onChange={(e) => setDay((d) => ({ ...d, start: e.target.value }))}
                        className="mt-1 w-full rounded-lg bg-black/40 border border-white/10 px-3 py-2 text-sm text-white"
                      />
                    </label>
                    <label className="block">
                      <span className="block text-[11px] font-bold uppercase tracking-wide text-gray-500">Finished</span>
                      <input
                        type="time"
                        value={day.finish}
                        onChange={(e) => setDay((d) => ({ ...d, finish: e.target.value }))}
                        className="mt-1 w-full rounded-lg bg-black/40 border border-white/10 px-3 py-2 text-sm text-white"
                      />
                    </label>
                    <label className="block">
                      <span className="block text-[11px] font-bold uppercase tracking-wide text-gray-500">Unpaid break (minutes)</span>
                      <input
                        type="number"
                        min={0}
                        value={day.breakMinutes}
                        onChange={(e) => setDay((d) => ({ ...d, breakMinutes: e.target.value }))}
                        className="mt-1 w-full rounded-lg bg-black/40 border border-white/10 px-3 py-2 text-sm text-white"
                      />
                    </label>
                    <label className="block">
                      <span className="block text-[11px] font-bold uppercase tracking-wide text-gray-500">Note (optional)</span>
                      <input
                        value={day.note}
                        onChange={(e) => setDay((d) => ({ ...d, note: e.target.value }))}
                        placeholder="Where the hours came from"
                        className="mt-1 w-full rounded-lg bg-black/40 border border-white/10 px-3 py-2 text-sm text-white"
                      />
                    </label>
                  </div>
                  <p className="text-[11px] text-gray-500 mt-3">
                    Entered by hand and stamped as such, with your name on it — these are the hours
                    that get questioned later, so the record says who put them in. A finish before
                    the start is read as an overnight shift.
                  </p>
                  <button
                    onClick={() => void saveDay()}
                    disabled={daySaving}
                    className="mt-3 px-4 py-2 rounded-xl text-xs font-bold text-white bg-orange-600 disabled:opacity-50"
                  >
                    {daySaving ? 'Recording…' : 'Record the day'}
                  </button>
                </div>
              )}

              <div className="mt-4 space-y-2">
                {sheetLoading && sheet.length === 0 && (
                  <p className="text-xs text-gray-500">Loading the timesheet…</p>
                )}
                {!sheetLoading && sheet.length === 0 && (
                  <p className="text-xs text-gray-500">
                    No shifts recorded yet. They appear here as people clock out, or as days are
                    entered above.
                  </p>
                )}
                {sheet.slice(0, 25).map((e: any) => {
                  const when = new Date(e.punchIn);
                  const held = Boolean(e.needsReview);
                  return (
                    <div
                      key={`${e.id}-${e.punchIn}`}
                      className="flex items-center justify-between gap-3 flex-wrap rounded-xl px-3 py-2"
                      style={{ background: '#0a0a0a', border: '1px solid rgba(255,255,255,0.06)' }}
                    >
                      <div className="min-w-0">
                        <p className="text-sm font-bold text-white truncate">
                          {e.employeeName || e.employeeId}
                          <span className="text-gray-500 font-normal">
                            {' '}—{' '}{isNaN(when.getTime()) ? '' : when.toLocaleDateString()}
                          </span>
                        </p>
                        <p className="text-[11px] text-gray-400 mt-0.5">
                          {Number(e.totalHours || 0)}h
                          {e.enteredManually ? ' · entered by hand' : ''}
                          {e.crossedMidnight ? ' · overnight' : ''}
                          {Array.isArray(e.allocations) && e.allocations.length
                            ? ` · on ${e.allocations.map((a: any) => a.workOrderTitle || a.workOrderId).join(', ')}`
                            : ' · not assigned to a job'}
                        </p>
                      </div>
                      <div className="flex items-center gap-2 shrink-0">
                        {held && (
                          <span className="px-2 py-0.5 rounded-full text-[11px] font-bold text-amber-300 bg-amber-500/10 border border-amber-500/20">
                            Held
                          </span>
                        )}
                        {e.approved ? (
                          <span className="px-2 py-0.5 rounded-full text-[11px] font-bold text-green-400 bg-green-500/10 border border-green-500/20">
                            Approved
                          </span>
                        ) : (
                          <button
                            onClick={() => void approveEntry(e)}
                            disabled={approvingId === String(e.id) || held}
                            title={held ? 'This shift is waiting on a real finish time.' : 'Approve for payroll'}
                            className="flex items-center gap-1.5 px-3 py-1.5 rounded-xl text-xs font-bold text-blue-400 bg-blue-500/10 border border-blue-500/20 disabled:opacity-40"
                          >
                            <CheckCircle className="w-3.5 h-3.5" />
                            {approvingId === String(e.id) ? 'Approving…' : 'Approve'}
                          </button>
                        )}
                      </div>
                    </div>
                  );
                })}
                {sheet.length > 25 && (
                  <p className="text-[11px] text-gray-600">
                    Showing the 25 most recent of {sheet.length}.
                  </p>
                )}
              </div>
            </div>

            {/* The run for the fortnight on screen. One per period, created
                from what is approved in it — so the figure is what was agreed,
                not the estimate above it. */}
            <button
              onClick={() => void moveRun(periodKey)}
              disabled={runBusy !== null || payroll.some(r => r.periodStart === periodKey)}
              title={
                payroll.some(r => r.periodStart === periodKey)
                  ? 'This fortnight already has a run.'
                  : 'Create the run for the fortnight shown above'
              }
              className="flex items-center gap-2 px-4 py-2 rounded-xl text-sm font-black text-white disabled:opacity-40"
              style={{ background: 'linear-gradient(135deg,#ea580c,#c2410c)' }}
            >
              <Plus className="w-4 h-4" />
              {runBusy === `${periodKey}:create` ? 'Creating…' : 'Create run for this fortnight'}
            </button>

            {payroll.length === 0 && (
              <p className="text-xs text-gray-500">
                No payroll runs yet. Approving a fortnight creates one, or make this one now.
              </p>
            )}

            {payroll.map(run => (
              <div key={run.periodStart} className="rounded-2xl p-4" style={{ background: '#111', border: '1px solid rgba(255,255,255,0.07)' }}>
                <div className="flex items-center justify-between flex-wrap gap-2">
                  <div>
                    <p className="font-bold text-white text-sm">{run.periodStart} → {run.periodEnd}</p>
                    <p className="text-xs text-gray-500">
                      {run.employeeCount} on this run
                      {run.paidAt ? ` · paid ${run.paidAt.slice(0, 10)}`
                        : run.approvedAt ? ` · approved ${run.approvedAt.slice(0, 10)}` : ''}
                      {run.lastMovedBy ? ` · ${run.lastMovedBy}` : ''}
                    </p>
                  </div>
                  <div className="text-right">
                    <p className="font-black text-white">${run.totalGross.toLocaleString()}</p>
                    <span className={`text-[10px] font-black px-2 py-0.5 rounded-full border ${run.status === 'paid' ? 'text-green-400 bg-green-500/10 border-green-500/20' : run.status === 'approved' ? 'text-blue-400 bg-blue-500/10 border-blue-500/20' : 'text-yellow-400 bg-yellow-500/10 border-yellow-500/20'}`}>{run.status.toUpperCase()}</span>
                  </div>
                </div>

                {/* What the gross is made of. A total nobody can take apart is
                    a number to be argued with later. */}
                {(run.lines?.length || 0) > 0 && (
                  <div className="mt-3 space-y-1">
                    {run.lines!.map(line => (
                      <div key={line.employeeId} className="flex flex-wrap items-baseline justify-between gap-2 text-xs">
                        <span className="text-gray-300">
                          {line.employeeName}
                          <span className="text-gray-600"> · {line.payType === 'salary' ? 'salary' : `${line.approvedHours}h`}</span>
                        </span>
                        <span className="tabular-nums text-gray-400">${line.gross.toLocaleString()}</span>
                        {line.note && (
                          <span className="w-full text-[11px] text-amber-400/80">{line.note}</span>
                        )}
                      </div>
                    ))}
                  </div>
                )}

                {run.status !== 'paid' && (
                  <div className="flex gap-2 mt-3">
                    {run.status === 'draft' && (
                      <button
                        onClick={() => void moveRun(run.periodStart, 'approved')}
                        disabled={runBusy !== null}
                        className="flex items-center gap-1.5 px-3 py-1.5 rounded-xl text-xs font-bold text-blue-400 bg-blue-500/10 border border-blue-500/20 disabled:opacity-40"
                      >
                        <CheckCircle className="w-3.5 h-3.5" />
                        {runBusy === `${run.periodStart}:approved` ? 'Approving…' : 'Approve'}
                      </button>
                    )}
                    {run.status === 'approved' && (
                      <button
                        onClick={() => void moveRun(run.periodStart, 'paid')}
                        disabled={runBusy !== null}
                        className="flex items-center gap-1.5 px-3 py-1.5 rounded-xl text-xs font-bold text-green-400 bg-green-500/10 border border-green-500/20 disabled:opacity-40"
                      >
                        <DollarSign className="w-3.5 h-3.5" />
                        {runBusy === `${run.periodStart}:paid` ? 'Marking…' : 'Mark Paid'}
                      </button>
                    )}
                  </div>
                )}
              </div>
            ))}

            {/* A way to see the held-shift panel without waiting for somebody to
                actually leave a punch running overnight. Says what it is; the
                planted shift belongs to no real employee and its hours are held
                out of payroll, so it cannot affect anybody's pay. */}
            <div className="pt-2 flex items-center gap-3 flex-wrap">
              <button
                onClick={() => demoHeldShift(hasDemoShift ? 'remove' : 'plant')}
                disabled={demoBusy}
                className="px-3 py-1.5 rounded-xl text-xs font-bold text-gray-400 border border-white/10 disabled:opacity-50"
              >
                {demoBusy ? 'Working…' : hasDemoShift ? 'Remove the demo held shift' : 'Plant a demo held shift'}
              </button>
              <span className="text-[11px] text-gray-600">
                Shows what a forgotten punch-out looks like. Nobody's pay is affected.
              </span>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
