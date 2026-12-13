/**
 * THE WORK BOARD — every job, every person, one day at a time.
 *
 * Eric, 2026-12-01: *"we need to make a scheduling work page where i can see
 * all the jobs and all the employees"*, immediately after *"why in micheals
 * job not active jobs i need to add employees"*.
 *
 * WHY A NEW SCREEN WHEN THERE IS A MASTER SCHEDULE
 *
 * `MasterScheduling` shows BOOKINGS. It loads the roster, the time off and the
 * appointment ledger — and a job with no appointment on it therefore appears
 * nowhere. That is exactly the job Eric needed: Michael's, paid for, active on
 * the dashboard, and invisible on every scheduling screen because nobody had
 * been sent to it yet.
 *
 * A board for assigning work has to lead with the jobs that have NOBODY on
 * them. That is a different question from "what is on Thursday", so it is a
 * different screen rather than a sixth view mode on a 2,400-line calendar.
 *
 * ONE REQUEST, SERVER-SIDE JOIN
 *
 * `GET /schedule/board?date=` answers the whole page: the jobs, who is booked
 * on each, every person on the roster, whether they are free that day and why
 * not. The join is on the server because "free" is `availabilityOn` — one copy
 * of that rule, which a browser cannot import. See `scheduleBoard.ts`.
 *
 * Booking goes through `POST /work-requests/:id/crew`, the same route the
 * pipeline uses: one appointment per person, everybody checked before anybody
 * is booked, and the whole thing refused with a name if one of them cannot
 * work that day.
 */
import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle, ArrowLeft, Calendar, CheckCircle, Clock, MapPin, RefreshCw, Users,
} from 'lucide-react';
import { toast } from 'sonner';
import { useAuth } from '../contexts/AuthContext';
import { supabase } from '../lib/supabase';
import { API_BASE_URL } from '../lib/apiConfig';
import { ACTION_GO_SM, ACTION_QUIET_SM } from '../lib/actionButtons';
import TimeEntriesPanel from '../components/TimeEntriesPanel';

const API = `${API_BASE_URL}/make-server-3eae23a6`;

/** Local YYYY-MM-DD. UTC would open the board on tomorrow all evening. */
function todayLocal(): string {
  const n = new Date();
  return `${n.getFullYear()}-${String(n.getMonth() + 1).padStart(2, '0')}-${String(n.getDate()).padStart(2, '0')}`;
}

function shiftDay(date: string, by: number): string {
  const [y, m, d] = date.split('-').map(Number);
  const next = new Date(y, (m || 1) - 1, (d || 1) + by);
  return `${next.getFullYear()}-${String(next.getMonth() + 1).padStart(2, '0')}-${String(next.getDate()).padStart(2, '0')}`;
}

function readableDay(date: string): string {
  const [y, m, d] = date.split('-').map(Number);
  if (!y || !m || !d) return date;
  return new Date(y, m - 1, d).toLocaleDateString(undefined, {
    weekday: 'long', month: 'short', day: 'numeric',
  });
}

interface BoardRow {
  job: {
    id: string; title: string; customer: string; status: string; location: string;
    serviceType: string; priority: string; active: boolean;
    wanted: { earliest: string; latest: string; preferred: string };
  };
  appointments: Array<{ id: string; employeeId: string; date: string; time: string; hours: number | null; crewSize: number; recordedAfterTheFact: boolean; provisional?: boolean }>;
  needsCrew: boolean;
  onThisDay: boolean;
}

interface BoardPerson {
  id: string; name: string; role: string; trades: string[];
  available: boolean; hoursFree: number; reason: string; hoursBooked: number;
  booked: Array<{ appointmentId: string; workRequestId: string; title: string; customer: string; time: string; hours: number | null; address: string }>;
}

/**
 * `?job=<id>` and `?date=<YYYY-MM-DD>` — arriving from somewhere else.
 *
 * Eric, 2026-12-01: *"can we add the work board link to the quote editor so we
 * can plan works ahead of time?"*. The link carries the job and the day the
 * customer asked for, and the board opens with that job's crew panel already
 * open. Landing on a board of forty jobs and having to find the one you came
 * from is the friction that stops a link being used.
 */
function arrivedWith(): { job: string; date: string } {
  try {
    const q = new URLSearchParams(window.location.search);
    const asked = String(q.get('date') || '');
    return {
      job: String(q.get('job') || '').trim(),
      date: /^\d{4}-\d{2}-\d{2}$/.test(asked) ? asked : '',
    };
  } catch {
    return { job: '', date: '' };
  }
}

export default function WorkBoard({ onNavigate }: { onNavigate?: (page: string) => void }) {
  const { user } = useAuth();
  const arrived = arrivedWith();
  const [date, setDate] = useState<string>(() => arrived.date || todayLocal());
  const [jobs, setJobs] = useState<BoardRow[]>([]);
  const [people, setPeople] = useState<BoardPerson[]>([]);
  const [counts, setCounts] = useState<any>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  /* The job being crewed, and the crew being chosen for it. */
  const [openJob, setOpenJob] = useState<string | null>(arrived.job || null);
  const [crew, setCrew] = useState<string[]>([]);
  const [time, setTime] = useState('08:00');
  const [hours, setHours] = useState('8');
  const [note, setNote] = useState('');
  const [booking, setBooking] = useState(false);

  const load = useCallback(async (forDate: string) => {
    setLoading(true);
    setError(null);
    try {
      const { data: { session } } = await supabase.auth.getSession();
      if (!session?.access_token) throw new Error('Sign in to see the board.');
      const res = await fetch(`${API}/schedule/board?date=${encodeURIComponent(forDate)}`, {
        headers: { Authorization: `Bearer ${session.access_token}` },
      });
      const json = await res.json().catch(() => ({}));
      if (!res.ok || !json?.success) throw new Error(json?.error || `The board responded ${res.status}`);
      /*
       * A ROW THAT CANNOT SAY WHICH JOB IT IS, IS NOT A ROW.
       *
       * Every reader here starts `row.job.` — `jobs.filter(r => r.job.active)`
       * is the first one — so a row arriving without its job object took the
       * whole board down with `reading 'active'`. Dropping it shows a board
       * one job short, which is the failure a person can see and act on;
       * defaulting it would invent a job with no id.
       */
      setJobs(Array.isArray(json.jobs)
        ? json.jobs
          .filter((r: any) => r && typeof r.job === 'object' && r.job)
          /* And its appointments are a list even when the row carries none —
             `row.appointments.length` is read on every card. */
          .map((r: any) => ({ ...r, appointments: Array.isArray(r.appointments) ? r.appointments : [] }))
        : []);
      /* And each person's bookings are a list — `p.booked.length` is read
         on every crew row, so a person with none took the board down. */
      setPeople(Array.isArray(json.employees)
        ? json.employees.map((p: any) => ({
          ...p,
          trades: Array.isArray(p?.trades) ? p.trades : [],
          booked: Array.isArray(p?.booked) ? p.booked : [],
        }))
        : []);
      setCounts(json.counts || null);
    } catch (err: any) {
      /*
       * Said out loud rather than rendered as an empty board. An empty board
       * and a board that could not load look identical, and this codebase has
       * already been caught by that once — "callers swallow fetch failures, so
       * a dead host renders a clean blank board".
       */
      setError(err?.message || 'Could not load the board.');
      setJobs([]);
      setPeople([]);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => { if (user) void load(date); }, [user?.id, date, load]);

  /* Free first, then off — with the reason, never silently dropped. */
  const available = useMemo(() => people.filter((p) => p.available), [people]);
  const off = useMemo(() => people.filter((p) => !p.available), [people]);

  const needing = useMemo(() => jobs.filter((r) => r.needsCrew), [jobs]);
  const booked = useMemo(() => jobs.filter((r) => r.job.active && !r.needsCrew), [jobs]);
  const notSold = useMemo(() => jobs.filter((r) => !r.job.active), [jobs]);

  async function bookCrew(jobId: string) {
    if (crew.length === 0) { toast.error('Pick who is going.'); return; }
    setBooking(true);
    try {
      const { data: { session } } = await supabase.auth.getSession();
      if (!session?.access_token) throw new Error('Sign in again to book this.');
      const res = await fetch(`${API}/work-requests/${encodeURIComponent(jobId)}/crew`, {
        method: 'POST',
        headers: { Authorization: `Bearer ${session.access_token}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({ employeeIds: crew, date, time, hours: Number(hours) || null, note }),
      });
      const json = await res.json().catch(() => ({}));
      /*
       * The server refuses the whole booking if one of them cannot work that
       * day, and says who. Repeated here verbatim rather than softened: "two
       * of the three are booked" is the message that gets somebody sent to the
       * wrong job.
       */
      if (!res.ok || !json?.success) throw new Error(json?.error || `Could not book that crew (${res.status})`);
      toast.success(
        json.recordedAfterTheFact
          ? `Recorded — ${crew.length} on site ${readableDay(date)}.`
          : `Booked — ${crew.length} going on ${readableDay(date)}.`,
      );
      setOpenJob(null);
      setCrew([]);
      setNote('');
      await load(date);
    } catch (err: any) {
      toast.error(err?.message || 'Could not book that crew.');
    } finally {
      setBooking(false);
    }
  }

  const personName = (id: string) => people.find((p) => p.id === id)?.name || id;

  const JobCard = ({ row }: { row: BoardRow }) => {
    const open = openJob === row.job.id;
    return (
      <div className="rounded-xl border border-[#2A2A2A] bg-[#111] p-3">
        <div className="flex items-start justify-between gap-3 flex-wrap">
          <div className="min-w-0">
            <p className="truncate text-sm font-bold text-white">{row.job.title}</p>
            <p className="mt-0.5 truncate text-xs text-gray-400">
              {[row.job.customer, row.job.location].filter(Boolean).join(' · ') || 'No customer or address recorded'}
            </p>
            <p className="mt-1 flex flex-wrap items-center gap-2 text-[11px]">
              <span className={`rounded-full border px-2 py-0.5 font-bold ${
                row.job.active
                  ? 'border-emerald-500/30 bg-emerald-500/10 text-emerald-300'
                  : 'border-gray-600/40 bg-gray-600/10 text-gray-400'
              }`}>
                {row.job.status || 'no status'}
              </span>
              {row.job.wanted.preferred && (
                <span className="text-gray-500">wanted {row.job.wanted.preferred}</span>
              )}
              {row.job.priority && row.job.priority.toLowerCase() !== 'medium' && (
                <span className="text-amber-400">{row.job.priority}</span>
              )}
            </p>
          </div>
          <button
            type="button"
            onClick={() => { setOpenJob(open ? null : row.job.id); setCrew([]); }}
            className={open ? ACTION_QUIET_SM : ACTION_GO_SM}
          >
            {open ? 'Cancel' : row.needsCrew ? 'Send a crew' : 'Send more'}
          </button>
        </div>

        {/* Who is already going, and when. */}
        {row.appointments.length > 0 && (
          <div className="mt-2 space-y-1">
            {row.appointments.map((a) => (
              <p key={a.id} className="text-[11px] text-gray-400">
                <span className="text-gray-300">{personName(a.employeeId)}</span>
                {' — '}{a.date}{a.time ? ` at ${a.time}` : ''}{a.hours ? ` · ${a.hours}h` : ''}
                {a.recordedAfterTheFact ? ' · written up afterwards' : ''}
                {a.provisional ? ' · pencilled in, not sold yet' : ''}
              </p>
            ))}
          </div>
        )}

        {open && (
          <div className="mt-3 rounded-lg border border-[#2A2A2A] bg-black/30 p-3">
            <div className="grid gap-2 sm:grid-cols-3">
              <label className="block">
                <span className="block text-[11px] font-bold uppercase tracking-wide text-gray-500">Day</span>
                <input type="date" value={date} onChange={(e) => setDate(e.target.value)}
                  className="mt-1 w-full rounded-lg border border-white/10 bg-black/40 px-2 py-1.5 text-sm text-white" />
              </label>
              <label className="block">
                <span className="block text-[11px] font-bold uppercase tracking-wide text-gray-500">Start</span>
                <input type="time" value={time} onChange={(e) => setTime(e.target.value)}
                  className="mt-1 w-full rounded-lg border border-white/10 bg-black/40 px-2 py-1.5 text-sm text-white" />
              </label>
              <label className="block">
                <span className="block text-[11px] font-bold uppercase tracking-wide text-gray-500">Hours each</span>
                <input type="number" min={1} max={16} value={hours} onChange={(e) => setHours(e.target.value)}
                  className="mt-1 w-full rounded-lg border border-white/10 bg-black/40 px-2 py-1.5 text-sm text-white" />
              </label>
            </div>

            <p className="mt-3 text-[11px] font-bold uppercase tracking-wide text-gray-500">
              Who is going — {readableDay(date)}
              <span className="ml-2 font-normal normal-case text-gray-600">
                {available.length} of {people.length} can work that day
              </span>
            </p>
            {people.length === 0 ? (
              <p className="mt-1 text-xs text-gray-500">
                Nobody is on the time-clock roster yet, so there is nobody to send. Add people in
                the HR hub — the roster the clock reads is `time-tracking/employees`, which is not
                the same list as HR's own employee records.
              </p>
            ) : (
              <div className="mt-2 grid gap-1 sm:grid-cols-2">
                {/*
                  EVERYBODY, WITH WHETHER THEY ARE OFF.

                  Eric, 2026-12-01: *"i should have a list of all employes to
                  pick from it should tell me if they are off"*. Free first,
                  then whoever is off with the reason on their own row — and
                  somebody who cannot work that day cannot be ticked, because
                  the server refuses the WHOLE booking if one person in it is
                  unavailable. Letting them be picked only to lose the lot is a
                  worse answer than not letting them be picked.
                */}
                {[...available, ...off].map((p) => {
                  const picked = crew.includes(p.id);
                  return (
                    <button
                      key={p.id}
                      type="button"
                      disabled={!p.available}
                      title={p.available ? `${p.hoursFree} hours free on ${date}` : p.reason}
                      onClick={() => setCrew(picked ? crew.filter((c) => c !== p.id) : [...crew, p.id])}
                      className={`flex items-center justify-between gap-2 rounded-lg border px-2 py-1.5 text-left text-xs transition disabled:cursor-not-allowed ${
                        !p.available
                          ? 'border-amber-500/20 bg-amber-500/5 opacity-70'
                          : picked
                            ? 'border-emerald-500/50 bg-emerald-500/10'
                            : 'border-white/10 bg-black/20 hover:border-white/20'
                      }`}
                    >
                      <span className="min-w-0 truncate text-white">
                        {p.name}
                        {p.role ? <span className="text-gray-600"> · {p.role}</span> : null}
                      </span>
                      {/*
                        The server decides. This is what it would say today, so
                        somebody can avoid the refusal rather than discover it.
                      */}
                      <span className={`shrink-0 font-semibold ${p.available ? 'text-gray-500' : 'text-amber-400'}`}>
                        {p.available ? `${p.hoursFree}h free` : `OFF — ${p.reason}`}
                      </span>
                    </button>
                  );
                })}
              </div>
            )}

            <input
              value={note}
              onChange={(e) => setNote(e.target.value)}
              placeholder="Anything they need to know (optional)"
              className="mt-2 w-full rounded-lg border border-white/10 bg-black/40 px-2 py-1.5 text-sm text-white"
            />
            <button
              type="button"
              onClick={() => void bookCrew(row.job.id)}
              disabled={booking || crew.length === 0}
              className={`mt-2 ${ACTION_GO_SM} disabled:opacity-40`}
            >
              {booking ? 'Booking…' : crew.length ? `Book ${crew.length} for ${readableDay(date)}` : 'Pick who is going'}
            </button>
            {date < todayLocal() && (
              <p className="mt-2 text-[11px] text-amber-400">
                That day has gone — this will be recorded as who was there, not booked.
              </p>
            )}
            {date >= todayLocal() && !row.job.active && (
              <p className="mt-2 text-[11px] text-gray-400">
                This job is not sold yet, so the day is only held: nobody else can be double-booked
                onto it, and the job is <span className="text-gray-300">not</span> marked as
                started. It becomes a real booking when the quote is accepted.
              </p>
            )}
          </div>
        )}
      </div>
    );
  };

  return (
    <div className="min-h-screen bg-[#0a0a0a] p-4 sm:p-6">
      <div className="mx-auto max-w-7xl">
        {/* ── header ───────────────────────────────────────────────────── */}
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-3">
            {onNavigate && (
              <button onClick={() => onNavigate('unified-dashboard')} className={ACTION_QUIET_SM}>
                <ArrowLeft className="h-3.5 w-3.5" /> Back
              </button>
            )}
            <div>
              <h1 className="text-xl font-black text-white">Work board</h1>
              <p className="text-xs text-gray-400">
                Every job and everybody, for one day. Jobs with nobody on them come first.
              </p>
            </div>
          </div>
          <div className="flex items-center gap-2">
            <button onClick={() => setDate(shiftDay(date, -1))} className={ACTION_QUIET_SM}>Previous</button>
            <input type="date" value={date} onChange={(e) => setDate(e.target.value)}
              className="rounded-lg border border-white/10 bg-black/40 px-2 py-1.5 text-sm text-white" />
            <button onClick={() => setDate(todayLocal())} className={ACTION_QUIET_SM}>Today</button>
            <button onClick={() => setDate(shiftDay(date, 1))} className={ACTION_QUIET_SM}>Next</button>
            <button onClick={() => void load(date)} className={ACTION_QUIET_SM} title="Reload">
              <RefreshCw className={`h-3.5 w-3.5 ${loading ? 'animate-spin' : ''}`} />
            </button>
          </div>
        </div>

        {counts && (
          <div className="mt-4 grid gap-2 sm:grid-cols-4">
            {[
              { label: 'Need a crew', value: counts.needingCrew, tone: counts.needingCrew > 0 ? 'text-amber-300' : 'text-gray-300', icon: AlertTriangle },
              { label: 'Active jobs', value: counts.active, tone: 'text-emerald-300', icon: CheckCircle },
              { label: `On ${readableDay(date)}`, value: counts.onThisDay, tone: 'text-white', icon: Calendar },
              { label: 'Free that day', value: `${counts.freeThisDay}/${counts.employees}`, tone: 'text-white', icon: Users },
            ].map((s) => (
              <div key={s.label} className="rounded-xl border border-[#2A2A2A] bg-[#111] p-3">
                <div className="flex items-center gap-2">
                  <s.icon className="h-3.5 w-3.5 text-gray-500" />
                  <p className="text-[11px] font-bold uppercase tracking-wide text-gray-500">{s.label}</p>
                </div>
                <p className={`mt-1 text-2xl font-black tabular-nums ${s.tone}`}>{s.value}</p>
              </div>
            ))}
          </div>
        )}

        {error && (
          <div className="mt-4 rounded-xl border border-red-500/30 bg-red-500/10 p-3 text-sm text-red-200">
            {error}
          </div>
        )}

        <div className="mt-4 grid gap-4 lg:grid-cols-3">
          {/* ── the jobs ──────────────────────────────────────────────── */}
          <div className="space-y-4 lg:col-span-2">
            <section>
              <h2 className="text-sm font-black uppercase tracking-wide text-amber-300">
                Nobody is going yet ({needing.length})
              </h2>
              <p className="mt-0.5 text-xs text-gray-500">
                Active jobs with no crew booked on or after this day. This is the list that matters.
              </p>
              <div className="mt-2 space-y-2">
                {needing.map((row) => <JobCard key={row.job.id} row={row} />)}
                {!loading && needing.length === 0 && (
                  <p className="rounded-xl border border-[#2A2A2A] bg-[#111] p-3 text-xs text-gray-500">
                    Every active job has somebody booked. Nothing is waiting.
                  </p>
                )}
              </div>
            </section>

            <section>
              <h2 className="text-sm font-black uppercase tracking-wide text-emerald-300">
                Crewed ({booked.length})
              </h2>
              <div className="mt-2 space-y-2">
                {booked.map((row) => <JobCard key={row.job.id} row={row} />)}
                {!loading && booked.length === 0 && (
                  <p className="rounded-xl border border-[#2A2A2A] bg-[#111] p-3 text-xs text-gray-500">
                    No active job has a crew on it yet.
                  </p>
                )}
              </div>
            </section>

            {notSold.length > 0 && (
              <section>
                <h2 className="text-sm font-black uppercase tracking-wide text-gray-400">
                  Not sold yet ({notSold.length})
                </h2>
                <p className="mt-0.5 text-xs text-gray-500">
                  Quotes and requests. These need a price, not a crew — shown so the board is the whole picture.
                </p>
                <div className="mt-2 space-y-2">
                  {notSold.slice(0, 15).map((row) => <JobCard key={row.job.id} row={row} />)}
                  {notSold.length > 15 && (
                    <p className="text-[11px] text-gray-600">Showing 15 of {notSold.length}.</p>
                  )}
                </div>
              </section>
            )}
          </div>

          {/*
            THE PUNCH CLOCK, under Everybody — the same people, the other
            half of the question. This board answers "who is going where";
            without this it could not answer "and whose hours are nobody's".
            Eric asked for it here: *"can we put this in the work board?"*
          */}
          <TimeEntriesPanel />

          {/* ── everybody ────────────────────────────────────────────── */}
          <div>
            <h2 className="text-sm font-black uppercase tracking-wide text-white">
              Everybody — {readableDay(date)}
            </h2>
            <div className="mt-2 space-y-2">
              {people.map((p) => (
                <div key={p.id} className="rounded-xl border border-[#2A2A2A] bg-[#111] p-3">
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0">
                      <p className="truncate text-sm font-bold text-white">{p.name}</p>
                      <p className="truncate text-[11px] text-gray-500">
                        {[p.role, (p.trades ?? []).slice(0, 3).join(', ')].filter(Boolean).join(' · ')}
                      </p>
                    </div>
                    <span className={`shrink-0 rounded-full border px-2 py-0.5 text-[11px] font-bold ${
                      p.available
                        ? 'border-emerald-500/30 bg-emerald-500/10 text-emerald-300'
                        : 'border-amber-500/30 bg-amber-500/10 text-amber-300'
                    }`}>
                      {p.available ? `${p.hoursFree}h free` : p.reason}
                    </span>
                  </div>
                  {p.booked.length > 0 ? (
                    <div className="mt-2 space-y-1">
                      {p.booked.map((b) => (
                        <p key={b.appointmentId} className="flex items-start gap-1.5 text-[11px] text-gray-400">
                          <Clock className="mt-0.5 h-3 w-3 shrink-0 text-gray-600" />
                          <span className="min-w-0">
                            <span className="text-gray-300">{b.time || 'time not set'}</span>
                            {' — '}{b.title}
                            {b.customer ? ` (${b.customer})` : ''}
                            {b.address ? <span className="block text-gray-600"><MapPin className="mr-1 inline h-3 w-3" />{b.address}</span> : null}
                          </span>
                        </p>
                      ))}
                      <p className="text-[11px] text-gray-600">{p.hoursBooked}h booked</p>
                    </div>
                  ) : (
                    <p className="mt-2 text-[11px] text-gray-600">Nothing booked this day.</p>
                  )}
                </div>
              ))}
              {!loading && people.length === 0 && !error && (
                <p className="rounded-xl border border-[#2A2A2A] bg-[#111] p-3 text-xs text-gray-500">
                  Nobody is on the time-clock roster yet, so there is nobody to send. Add people in the HR hub.
                </p>
              )}
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
