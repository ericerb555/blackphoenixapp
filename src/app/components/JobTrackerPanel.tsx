/**
 * Quoted against actual, per job, while the job is still running.
 *
 * Eric, 2026-12-03: *"we need to create a detailed tracker of all of this so
 * we can learn and change going forward but i ai can see what is acutaly
 * happening and generate better quotes"*.
 *
 * WHAT IT LEADS WITH, AND WHY
 *
 * Hours variance first, because that is where quoting money is lost. A rate
 * that is 5% wrong costs 5%; hours that are 40% wrong cost 40%, and the hours
 * are the half a person can actually estimate better next time.
 *
 * Then the three rates per person, because they are three different numbers
 * and an owner who sees only the wage concludes the job made money:
 *
 *   paid $30/h   ·   costs $39.00/h   ·   billed $65/h
 *
 * GAPS ARE SENTENCES, NOT A SCORE
 *
 * The server returns them already written — "4h worked by somebody with no
 * bill rate" — and they are shown as prominently as the numbers. A figure
 * computed from half the data, displayed as confidently as a complete one, is
 * how the report this replaces came to call every job 100% profitable.
 */
import { useCallback, useEffect, useState } from 'react';
import { RefreshCw, AlertTriangle, TrendingUp, TrendingDown, Minus, Plus } from 'lucide-react';
import { toast } from 'sonner';
import { supabase } from '../lib/supabase';
import { API_BASE_URL } from '../lib/apiConfig';

const API = `${API_BASE_URL}/make-server-3eae23a6`;
const TIME_API = `${API}/time-tracking`;

interface Person {
  employeeId: string; name: string; hours: number;
  wage: number | null; costRate: number | null; billRate: number | null;
  cost: number | null; bill: number | null;
}
interface RosterPerson {
  id: string; name: string; wage: number | null; billRate: number | null;
}
interface Unassigned {
  hours: number; entries: number;
  people: { employeeId: string; name: string; hours: number; entries: number }[];
  longestEntryHours: number; longestEntryWho: string;
}
interface Job {
  workRequestId: string; title: string; customer: string; status: string;
  quoted: { hours: number | null; labourCost: number | null; materialCost: number | null; total: number | null; known: string };
  actual: { hours: number; labourCost: number; labourBill: number; materialCost: number | null; hoursUnpriced: number; hoursUncosted: number };
  people: Person[];
  invoiced: number;
  hoursVariance: number | null;
  burdenPercent: number;
  gaps: string[];
}

const money = (n: number | null | undefined) =>
  n === null || n === undefined ? '—' : `$${Number(n).toLocaleString(undefined, { maximumFractionDigits: 2 })}`;

/** `—` rather than 0, so "not known" never reads as "nothing". */
const hrs = (n: number | null | undefined) =>
  n === null || n === undefined ? '—' : `${Number(n).toFixed(2)}h`;

/** Today, local. UTC would offer tomorrow all evening. */
const todayLocal = () => {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
};

const NOT_ON_ROSTER = '__not_on_roster__';

/**
 * PUT HOURS ON THIS JOB — a person from the roster, or a name typed in.
 *
 * Eric, 2026-12-03: "i can add my employee and me in a drop down so all the
 * rate and billed rate are already there but i do need to add a name if i need
 * to."
 *
 * WHY THIS IS NOT A NEW WAY TO RECORD HOURS
 *
 * It posts to `/time-tracking/entries/manual`, which already existed, is
 * admin-only, validates the job, handles an overnight shift and refuses a day
 * that has not happened yet. It had no user interface at all — correct and
 * unreachable, the same fault as `quoteDeletion.ts` earlier today.
 *
 * So hours still arrive exactly one way: a `time_entry_history:` record with
 * an allocation to a job. The tracker reads what it already read. A second
 * path for costing labour is how the quote ended up with three copies of
 * itself, and nothing here invents one.
 *
 * A NAME THAT IS NOT ON THE ROSTER GETS A ROSTER ROW FIRST. `/entries/manual`
 * refuses an unknown person — "that person has no timesheet" — and it is right
 * to: everything that costs an hour keys off the roster. `workerKindOf` reads
 * it to tell a 1099 from a W-2; `hourlyCostRate` reads it to turn pay into
 * cost; the tracker reads it for a bill rate. Someone with no row shows up as
 * unclassified in payroll and unpriced here. So the day labourer is added
 * properly, with their rates, and then their hours go on.
 *
 * THE BROWSER NEVER SENDS MONEY FOR AN EXISTING PERSON. The dropdown SHOWS
 * rates so Eric can see what he is choosing; the entry carries only an id, and
 * the server reads the rates itself. Rates are typed only when creating
 * somebody who does not have any yet.
 */
function AddHours({ job, roster, onAdded }: {
  job: Job;
  roster: RosterPerson[];
  onAdded: () => void;
}) {
  const [open, setOpen] = useState(false);
  const [who, setWho] = useState('');
  const [name, setName] = useState('');
  const [payRate, setPayRate] = useState('');
  const [billRate, setBillRate] = useState('');
  const [date, setDate] = useState(todayLocal());
  const [start, setStart] = useState('08:00');
  const [finish, setFinish] = useState('16:00');
  const [breakMinutes, setBreakMinutes] = useState('0');
  const [busy, setBusy] = useState(false);

  const isNew = who === NOT_ON_ROSTER;
  const chosen = roster.find((p) => p.id === who) || null;

  const headers = async () => {
    const { data: { session } } = await supabase.auth.getSession();
    return {
      'Content-Type': 'application/json',
      ...(session?.access_token ? { Authorization: `Bearer ${session.access_token}` } : {}),
    };
  };

  const submit = async () => {
    if (!who) { toast.error('Pick who worked it.'); return; }
    if (isNew && !name.trim()) { toast.error('A name is needed for somebody new.'); return; }

    setBusy(true);
    try {
      const h = await headers();
      let employeeId = who;

      if (isNew) {
        /* The roster row first, or the hours have nowhere to be costed from. */
        employeeId = `EMP-${crypto.randomUUID()}`;
        const made = await fetch(`${TIME_API}/employees`, {
          method: 'POST',
          headers: h,
          body: JSON.stringify({
            id: employeeId,
            name: name.trim(),
            payRate: Number(payRate) || 0,
            payType: 'hourly',
            billRate: billRate === '' ? undefined : Number(billRate),
          }),
        });
        const madeData = await made.json().catch(() => ({}));
        if (!made.ok || madeData?.success === false) {
          throw new Error(madeData?.error || `Could not add ${name.trim()} to the roster.`);
        }
      }

      const res = await fetch(`${TIME_API}/entries/manual`, {
        method: 'POST',
        headers: h,
        body: JSON.stringify({
          employeeId,
          workRequestId: job.workRequestId,
          date,
          start,
          finish,
          breakMinutes: Number(breakMinutes) || 0,
          note: 'Entered on the job tracker',
        }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok || data?.success === false) {
        throw new Error(data?.error || `Could not add those hours (HTTP ${res.status}).`);
      }

      toast.success(`Hours added to ${job.title}.`);
      setOpen(false);
      setWho(''); setName(''); setPayRate(''); setBillRate('');
      onAdded();
    } catch (err: any) {
      toast.error(err?.message || 'Could not add those hours.');
    } finally {
      setBusy(false);
    }
  };

  if (!open) {
    return (
      <button
        type="button"
        onClick={() => setOpen(true)}
        className="mt-4 flex h-9 items-center gap-1.5 rounded-lg border border-zinc-700 px-3 text-xs font-bold text-zinc-300 transition hover:border-orange-500/50 hover:text-white"
      >
        <Plus className="h-3.5 w-3.5" />
        Put hours on this job
      </button>
    );
  }

  const field = 'w-full rounded border border-zinc-700 bg-[#0A0A0A] px-2 py-1.5 text-xs text-white outline-none focus:border-orange-500';

  return (
    <div className="mt-4 rounded-lg border border-zinc-700 bg-[#0A0A0A] p-3">
      <p className="mb-2 text-[10px] uppercase tracking-wide text-zinc-500">Put hours on this job</p>

      <label className="block text-xs text-zinc-400">
        Who worked it
        <select value={who} onChange={(e) => setWho(e.target.value)} className={`mt-1 ${field}`}>
          <option value="">Choose…</option>
          {roster.map((p) => (
            <option key={p.id} value={p.id}>
              {p.name}
              {p.wage === null ? ' — no pay rate' : ` — $${p.wage}/hr`}
              {p.billRate === null ? ' · no bill rate' : ` · bills $${p.billRate}/hr`}
            </option>
          ))}
          <option value={NOT_ON_ROSTER}>+ Someone not on the roster…</option>
        </select>
      </label>

      {/* Their rates, repeated where the eye is, so the choice is visible. */}
      {chosen && (
        <p className="mt-1.5 text-[11px] text-zinc-500">
          {chosen.wage === null
            ? <span className="text-red-400">No pay rate set — these hours will cost nothing until one is.</span>
            : <>Paid <span className="text-zinc-300">${chosen.wage}/hr</span></>}
          {chosen.billRate === null
            ? <span className="text-red-400">{' · no bill rate set'}</span>
            : <>{' · bills '}<span className="text-emerald-300">${chosen.billRate}/hr</span></>}
        </p>
      )}

      {isNew && (
        <div className="mt-2 grid gap-2 sm:grid-cols-3">
          <label className="block text-xs text-zinc-400">
            Name
            <input value={name} onChange={(e) => setName(e.target.value)} placeholder="Day labourer" className={`mt-1 ${field}`} />
          </label>
          <label className="block text-xs text-zinc-400">
            Paid $/hr
            <input value={payRate} onChange={(e) => setPayRate(e.target.value)} inputMode="decimal" placeholder="25" className={`mt-1 ${field}`} />
          </label>
          <label className="block text-xs text-zinc-400">
            Billed $/hr
            <input value={billRate} onChange={(e) => setBillRate(e.target.value)} inputMode="decimal" placeholder="65" className={`mt-1 ${field}`} />
          </label>
        </div>
      )}

      <div className="mt-2 grid gap-2 sm:grid-cols-4">
        <label className="block text-xs text-zinc-400">
          Day
          <input type="date" value={date} onChange={(e) => setDate(e.target.value)} className={`mt-1 ${field}`} />
        </label>
        <label className="block text-xs text-zinc-400">
          Start
          <input type="time" value={start} onChange={(e) => setStart(e.target.value)} className={`mt-1 ${field}`} />
        </label>
        <label className="block text-xs text-zinc-400">
          Finish
          <input type="time" value={finish} onChange={(e) => setFinish(e.target.value)} className={`mt-1 ${field}`} />
        </label>
        <label className="block text-xs text-zinc-400">
          Break (min)
          <input value={breakMinutes} onChange={(e) => setBreakMinutes(e.target.value)} inputMode="numeric" className={`mt-1 ${field}`} />
        </label>
      </div>

      <div className="mt-3 flex flex-wrap gap-2">
        <button
          type="button"
          disabled={busy}
          onClick={() => void submit()}
          className="flex h-9 items-center gap-1.5 rounded-lg bg-orange-600 px-4 text-xs font-bold text-white transition hover:bg-orange-500 disabled:opacity-50"
        >
          {busy ? 'Adding…' : 'Add the hours'}
        </button>
        <button
          type="button"
          onClick={() => setOpen(false)}
          className="flex h-9 items-center rounded-lg border border-zinc-700 px-3 text-xs font-bold text-zinc-400 transition hover:text-white"
        >
          Cancel
        </button>
      </div>
    </div>
  );
}

export default function JobTrackerPanel() {
  const [jobs, setJobs] = useState<Job[]>([]);
  const [unassigned, setUnassigned] = useState<Unassigned | null>(null);
  const [roster, setRoster] = useState<RosterPerson[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [open, setOpen] = useState<string>('');

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const { data: { session } } = await supabase.auth.getSession();
      const res = await fetch(`${API}/work-orders/job-tracker`, {
        headers: session?.access_token ? { Authorization: `Bearer ${session.access_token}` } : {},
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok || !data?.success) throw new Error(data?.error || 'Could not load the job tracker.');
      setJobs(Array.isArray(data.jobs) ? data.jobs : []);
      setUnassigned(data.unassigned && typeof data.unassigned === 'object' ? data.unassigned : null);
      setRoster(Array.isArray(data.roster) ? data.roster : []);
    } catch (err: any) {
      setError(err?.message || 'Could not load the job tracker.');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => { void load(); }, [load]);

  /* A job with no hours and no quote is noise on this screen. */
  const worth = jobs.filter((j) => j.actual.hours > 0 || j.quoted.hours !== null || j.quoted.total !== null);

  return (
    <div className="rounded-lg border border-zinc-800 bg-[#1A1A1A] p-5">
      <div className="mb-4 flex flex-wrap items-center justify-between gap-2">
        <div>
          <h3 className="text-lg font-bold text-white">Quoted against actual</h3>
          <p className="mt-0.5 text-xs text-zinc-500">
            What each job was priced at, and what it is really doing. Labour costs include the {jobs[0]?.burdenPercent ?? 0}% burden.
          </p>
        </div>
        <button
          type="button"
          onClick={() => void load()}
          className="flex h-9 items-center gap-1.5 rounded-lg border border-zinc-700 px-3 text-xs font-bold text-zinc-300 transition hover:border-orange-500/50 hover:text-white"
        >
          <RefreshCw className={`h-3.5 w-3.5 ${loading ? 'animate-spin' : ''}`} />
          Refresh
        </button>
      </div>

      {error && (
        <p className="flex items-start gap-2 rounded-lg border border-red-500/30 bg-red-500/10 p-3 text-xs text-red-300">
          <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />{error}
        </p>
      )}
      {!error && loading && <p className="text-xs text-zinc-500">Working out what each job has cost…</p>}
      {!error && !loading && worth.length === 0 && (
        <p className="text-xs text-zinc-500">
          No job has a quote or any clocked hours yet. This fills in as hours are put against jobs.
        </p>
      )}

      {/*
        * HOURS ON NO JOB — the answer to "it's only showing what I entered in".
        *
        * Every job honestly reported 0h actual because every time entry in the
        * system had an empty `allocations` array. 180 hours were logged and
        * none of them belonged to a job, so they appeared in no row above —
        * a list of jobs cannot show an hour that is on no job.
        *
        * It sits ABOVE the jobs because it explains why they look empty.
        * The longest single entry is named: one forgotten punch-out of 169
        * hours dominates the total, and "180 hours" without that is a
        * frightening number that means something else entirely.
        */}
      {!error && !loading && unassigned && unassigned.hours > 0 && (
        <div className="mb-4 rounded-lg border border-amber-500/30 bg-amber-500/5 p-4">
          <p className="flex items-start gap-2 text-sm font-bold text-amber-300">
            <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />
            {hrs(unassigned.hours)} clocked on no job
          </p>
          <p className="mt-1.5 text-xs leading-5 text-zinc-400">
            Across {unassigned.entries} {unassigned.entries === 1 ? 'entry' : 'entries'}. These hours cost
            money and are in none of the figures below, because nothing says which job they belong to.
            Put them on a job in Time Entries and they appear here.
          </p>
          {unassigned.longestEntryHours > 24 && (
            <p className="mt-2 text-xs leading-5 text-amber-200/80">
              The largest is a single {hrs(unassigned.longestEntryHours)} entry
              {unassigned.longestEntryWho ? ` from ${unassigned.longestEntryWho}` : ''} — longer than a
              day, so it is probably a missed punch-out rather than work. Worth fixing before anyone
              puts it against a job.
            </p>
          )}
          {unassigned.people.length > 0 && (
            <div className="mt-2.5 flex flex-wrap gap-x-4 gap-y-1">
              {unassigned.people.map((p) => (
                <span key={p.employeeId || p.name} className="text-xs text-zinc-500">
                  <span className="text-zinc-300">{p.name}</span> {hrs(p.hours)}
                  <span className="text-zinc-600"> · {p.entries} {p.entries === 1 ? 'entry' : 'entries'}</span>
                </span>
              ))}
            </div>
          )}
        </div>
      )}

      <div className="space-y-3">
        {worth.map((job) => {
          const v = job.hoursVariance;
          const Icon = v === null ? Minus : v > 0 ? TrendingUp : TrendingDown;
          /* Over the quoted hours is the bad direction, so it is the red one. */
          const tone = v === null ? 'text-zinc-500' : v > 5 ? 'text-red-400' : v < -5 ? 'text-emerald-400' : 'text-zinc-300';
          const isOpen = open === job.workRequestId;
          return (
            <div key={job.workRequestId} className="rounded-lg border border-zinc-800 bg-[#0F0F0F]">
              <button
                type="button"
                onClick={() => setOpen(isOpen ? '' : job.workRequestId)}
                className="flex w-full flex-wrap items-center justify-between gap-3 p-4 text-left transition hover:bg-[#141414]"
              >
                <div className="min-w-0">
                  <p className="truncate font-bold text-white">{job.title}</p>
                  <p className="truncate text-xs text-zinc-500">
                    {[job.customer, job.status].filter(Boolean).join(' · ')}
                  </p>
                </div>
                <div className="flex items-center gap-5 text-right">
                  <div>
                    <p className="text-[10px] uppercase tracking-wide text-zinc-600">Hours</p>
                    <p className="text-sm font-bold tabular-nums text-white">
                      {hrs(job.actual.hours)} <span className="text-zinc-600">/ {hrs(job.quoted.hours)}</span>
                    </p>
                  </div>
                  <div className={`flex items-center gap-1 ${tone}`}>
                    <Icon className="h-4 w-4" />
                    <span className="text-sm font-bold tabular-nums">
                      {v === null ? 'no quote' : `${v > 0 ? '+' : ''}${v}%`}
                    </span>
                  </div>
                </div>
              </button>

              {isOpen && (
                <div className="border-t border-zinc-800 p-4">
                  <div className="grid gap-3 sm:grid-cols-3">
                    <Figure label="Labour cost" value={money(job.actual.labourCost)} note={`incl. ${job.burdenPercent}% burden`} />
                    <Figure label="Labour at bill rate" value={money(job.actual.labourBill)} note="what it should charge" />
                    <Figure label="Materials" value={money(job.actual.materialCost)} note={job.actual.materialCost === null ? 'no purchase orders linked' : 'from purchase orders'} />
                  </div>

                  {job.people.length > 0 && (
                    <div className="mt-4">
                      <p className="mb-2 text-[10px] uppercase tracking-wide text-zinc-600">Who worked it</p>
                      <div className="space-y-1">
                        {job.people.map((p) => (
                          <div key={p.employeeId} className="flex flex-wrap items-center justify-between gap-2 rounded border border-zinc-800 bg-[#0A0A0A] px-3 py-2 text-xs">
                            <span className="font-semibold text-white">{p.name}</span>
                            <span className="tabular-nums text-zinc-400">
                              {hrs(p.hours)}
                              {' · paid '}{money(p.wage)}
                              {' · costs '}<span className="text-amber-300">{money(p.costRate)}</span>
                              {' · billed '}
                              {p.billRate === null
                                /* The live case: Eric has no bill rate. Said, not zeroed. */
                                ? <span className="text-red-400">no bill rate set</span>
                                : <span className="text-emerald-300">{money(p.billRate)}</span>}
                            </span>
                          </div>
                        ))}
                      </div>
                    </div>
                  )}

                  <AddHours job={job} roster={roster} onAdded={() => void load()} />

                  {job.gaps.length > 0 && (
                    <div className="mt-4 rounded-lg border border-amber-500/25 bg-amber-500/5 p-3">
                      <p className="mb-1 text-[10px] uppercase tracking-wide text-amber-300">What this does not know</p>
                      <ul className="space-y-1">
                        {job.gaps.map((g) => (
                          <li key={g} className="text-xs text-amber-100/80">• {g}</li>
                        ))}
                      </ul>
                    </div>
                  )}
                </div>
              )}
            </div>
          );
        })}
      </div>
    </div>
  );
}

function Figure({ label, value, note }: { label: string; value: string; note: string }) {
  return (
    <div className="rounded-lg border border-zinc-800 bg-[#0A0A0A] p-3">
      <p className="text-[10px] uppercase tracking-wide text-zinc-600">{label}</p>
      <p className="mt-0.5 text-lg font-bold tabular-nums text-white">{value}</p>
      <p className="text-[10px] text-zinc-600">{note}</p>
    </div>
  );
}
