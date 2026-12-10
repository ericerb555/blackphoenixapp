/**
 * EVERY PUNCH, AND WHICH JOB IT BELONGS TO.
 *
 * Eric, 2026-12-03: *"codey has been punchiing in where can i see all the
 * punch in and be able to tag the a job?"* — and then *"can we put this in the
 * work board?"*.
 *
 * The answer to the first question was nowhere. `GET /time-tracking/entries`
 * has always returned every employee's shifts to an administrator, and no
 * screen in the app called it. The only place a shift could be put against a
 * job was `EmployeePortalView`, where somebody allocates their OWN hours; from
 * the office there was no list and no way in. Codey had 10.84 hours over two
 * days and all of it was untagged, which is 10.84 hours nobody can bill.
 *
 * WHY THE WHOLE SHIFT GOES TO ONE JOB HERE
 *
 * The server enforces `sum(allocations.hours) === entry.totalHours`, because
 * an allocation set that does not add up is a billing record disagreeing with
 * the timesheet it came from. The splitting editor already exists in the
 * employee's own portal for a day spent across two jobs. This is the office
 * view of the common case — a day, a job — so it writes a single allocation
 * for the full clocked total and cannot produce a set that does not balance.
 *
 * WHAT THE SERVER WILL REFUSE, AND WHY THE DROPDOWN IS BUILT PER PERSON
 *
 * Time may only be billed to a work order that employee is actually on. So
 * the job list is fetched per employee from `my-work-orders/:id` rather than
 * being one list of every job — offering a job the server will reject is how
 * you get a button that looks fine and 403s. An approved entry is frozen by
 * payroll and is shown as such rather than given a control that cannot work.
 */
import { useCallback, useEffect, useMemo, useState } from 'react';
import { Clock, RefreshCw, AlertTriangle, Check, Briefcase, Lock } from 'lucide-react';
import { toast } from 'sonner';
import { supabase } from '../lib/supabase';
import { API_BASE_URL } from '../lib/apiConfig';

const TIME_API = `${API_BASE_URL}/make-server-3eae23a6/time-tracking`;

interface Allocation { workOrderId?: string; hours?: number; title?: string }
interface Entry {
  id: string;
  employeeId?: string;
  employeeName?: string;
  punchIn?: string;
  punchOut?: string;
  totalHours?: number | string;
  status?: string;
  /** True when the day was typed as a number of hours and never clocked. */
  hoursOnly?: boolean;
  allocations?: Allocation[];
}
interface WorkOrder { id: string; title?: string; customer?: string }

const hoursOf = (e: Entry) => Number(e.totalHours || 0);

/**
 * A day somebody typed as hours rather than clocking.
 *
 * It has no finish time and never had one, so without this the row below read
 * "still on the clock" — about a day that was entered last Tuesday. The same
 * question `WeekTimesheet` asks, kept identical here rather than inferred from
 * the missing time alone.
 */
const enteredAsHours = (e: Entry) => Boolean(e.hoursOnly) || (!e.punchOut && String(e.status || '').toLowerCase() === 'completed');

/** A shift nobody has put against a job yet. The thing this panel exists for. */
const isUntagged = (e: Entry) => !(Array.isArray(e.allocations) && e.allocations.length > 0);

/** Payroll has taken it; the server refuses to move it. */
const isFrozen = (e: Entry) => String(e.status || '').toLowerCase() === 'approved';

function when(iso?: string) {
  if (!iso) return '—';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '—';
  return d.toLocaleString('en-US', { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' });
}

export default function TimeEntriesPanel() {
  const [entries, setEntries] = useState<Entry[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [onlyUntagged, setOnlyUntagged] = useState(true);
  /** Work orders per employee — see the note on why this is not one list. */
  const [jobsFor, setJobsFor] = useState<Record<string, WorkOrder[]>>({});
  const [saving, setSaving] = useState<string | null>(null);

  const headers = useCallback(async () => {
    const { data: { session } } = await supabase.auth.getSession();
    return {
      'Content-Type': 'application/json',
      ...(session?.access_token ? { Authorization: `Bearer ${session.access_token}` } : {}),
    };
  }, []);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await fetch(`${TIME_API}/entries`, { headers: await headers() });
      const data = await res.json().catch(() => ({}));
      if (!res.ok || !data?.success) throw new Error(data?.error || 'Could not load the punch clock.');
      setEntries(Array.isArray(data.entries) ? data.entries : []);
    } catch (err: any) {
      setError(err?.message || 'Could not load the punch clock.');
    } finally {
      setLoading(false);
    }
  }, [headers]);

  useEffect(() => { void load(); }, [load]);

  /*
   * One fetch per employee who appears, not one per row. Codey with eight
   * shifts is one request, not eight of the same.
   */
  useEffect(() => {
    const ids = [...new Set(entries.map((e) => String(e.employeeId || '')).filter(Boolean))];
    const missing = ids.filter((id) => !(id in jobsFor));
    if (missing.length === 0) return;
    void (async () => {
      const h = await headers();
      for (const id of missing) {
        try {
          const res = await fetch(`${TIME_API}/my-work-orders/${encodeURIComponent(id)}`, { headers: h });
          const data = await res.json().catch(() => ({}));
          const rows: WorkOrder[] = Array.isArray(data?.workOrders) ? data.workOrders
            : Array.isArray(data?.orders) ? data.orders
            : Array.isArray(data?.jobs) ? data.jobs : [];
          setJobsFor((cur) => ({ ...cur, [id]: rows }));
        } catch {
          // An employee whose jobs cannot be read still shows their hours; the
          // dropdown says so rather than the row vanishing.
          setJobsFor((cur) => ({ ...cur, [id]: [] }));
        }
      }
    })();
  }, [entries, jobsFor, headers]);

  const tag = async (entry: Entry, workOrderId: string) => {
    if (!workOrderId) return;
    const hours = hoursOf(entry);
    if (hours <= 0) { toast.error('That shift has no hours on it to bill.'); return; }
    setSaving(entry.id);
    try {
      const res = await fetch(`${TIME_API}/entries/${encodeURIComponent(entry.id)}/allocations`, {
        method: 'PATCH',
        headers: await headers(),
        // The whole shift, so the server's sum check passes by construction.
        body: JSON.stringify({ allocations: [{ workOrderId, hours }] }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok || !data?.success) throw new Error(data?.error || 'Could not put those hours on that job.');
      toast.success(`${hours.toFixed(2)}h tagged.`);
      await load();
    } catch (err: any) {
      toast.error(err?.message || 'Could not put those hours on that job.');
    } finally {
      setSaving(null);
    }
  };

  const shown = useMemo(
    () => (onlyUntagged ? entries.filter(isUntagged) : entries),
    [entries, onlyUntagged],
  );

  const untaggedHours = useMemo(
    () => entries.filter(isUntagged).reduce((n, e) => n + hoursOf(e), 0),
    [entries],
  );

  return (
    <section className="rounded-xl border border-[#2A2A2A] bg-[#111] p-4">
      <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
        <div>
          <h2 className="flex items-center gap-2 text-sm font-black uppercase tracking-wide text-white">
            <Clock className="h-4 w-4 text-orange-400" />
            Punch clock
          </h2>
          <p className="mt-0.5 text-[11px] text-gray-500">
            {untaggedHours > 0
              ? `${untaggedHours.toFixed(2)}h clocked with no job on it — that is hours nobody can bill.`
              : 'Every shift is against a job.'}
          </p>
        </div>
        <div className="flex items-center gap-2">
          <label className="flex cursor-pointer items-center gap-1.5 text-[11px] text-gray-400">
            <input
              type="checkbox"
              checked={onlyUntagged}
              onChange={(e) => setOnlyUntagged(e.target.checked)}
              className="h-4 w-4 rounded border border-[#2A2A2A] bg-[#0A0A0A] text-orange-600"
            />
            Only untagged
          </label>
          <button
            type="button"
            onClick={() => void load()}
            className="flex h-9 items-center gap-1.5 rounded-lg border border-[#2A2A2A] px-3 text-[11px] font-bold text-gray-300 transition hover:border-orange-500/40 hover:text-white"
          >
            <RefreshCw className={`h-3.5 w-3.5 ${loading ? 'animate-spin' : ''}`} />
            Refresh
          </button>
        </div>
      </div>

      {error && (
        <p className="flex items-start gap-2 rounded-lg border border-red-500/30 bg-red-500/10 p-3 text-xs text-red-300">
          <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />
          {error}
        </p>
      )}

      {!error && loading && <p className="text-xs text-gray-500">Reading the punch clock…</p>}

      {!error && !loading && shown.length === 0 && (
        <p className="text-xs text-gray-500">
          {onlyUntagged && entries.length > 0
            ? 'Nothing untagged. Untick the box to see every shift.'
            : 'No shifts recorded yet.'}
        </p>
      )}

      <div className="space-y-2">
        {shown.map((entry) => {
          const jobs = jobsFor[String(entry.employeeId || '')] ?? null;
          const frozen = isFrozen(entry);
          const tagged = !isUntagged(entry);
          return (
            <div key={entry.id} className="rounded-xl border border-[#2A2A2A] bg-[#0A0A0A] p-3">
              <div className="flex flex-wrap items-start justify-between gap-2">
                <div className="min-w-0">
                  <p className="truncate text-sm font-bold text-white">{entry.employeeName || 'Unnamed'}</p>
                  <p className="text-[11px] text-gray-500">
                    {enteredAsHours(entry)
                      ? `${when(entry.punchIn).split(',')[0]} · entered as hours, not clocked`
                      : <>{when(entry.punchIn)} → {entry.punchOut ? when(entry.punchOut) : 'still on the clock'}</>}
                  </p>
                </div>
                <span className="shrink-0 rounded-full border border-[#2A2A2A] px-2 py-0.5 text-[11px] font-bold tabular-nums text-gray-300">
                  {hoursOf(entry).toFixed(2)}h
                </span>
              </div>

              {tagged ? (
                <p className="mt-2 flex items-center gap-1.5 text-[11px] text-emerald-300">
                  <Check className="h-3.5 w-3.5" />
                  {entry.allocations!.map((a) => a.title || a.workOrderId).filter(Boolean).join(', ') || 'On a job'}
                </p>
              ) : frozen ? (
                /* Payroll has it. A dropdown here would 403, so it says why. */
                <p className="mt-2 flex items-center gap-1.5 text-[11px] text-amber-300">
                  <Lock className="h-3.5 w-3.5" />
                  Approved for payroll — frozen, so it can no longer be moved.
                </p>
              ) : jobs === null ? (
                <p className="mt-2 text-[11px] text-gray-600">Looking up their jobs…</p>
              ) : jobs.length === 0 ? (
                /* The server only allows billing to a job this person is on,
                   so an empty list is a real answer: book them on it first. */
                <p className="mt-2 flex items-start gap-1.5 text-[11px] text-amber-300">
                  <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0" />
                  They are not on any job yet, so these hours cannot be billed to one. Put them on a job above first.
                </p>
              ) : (
                <div className="mt-2 flex items-center gap-2">
                  <Briefcase className="h-3.5 w-3.5 shrink-0 text-gray-500" />
                  <select
                    defaultValue=""
                    disabled={saving === entry.id}
                    onChange={(e) => { void tag(entry, e.target.value); e.target.value = ''; }}
                    aria-label={`Put ${entry.employeeName || 'this shift'}'s hours on a job`}
                    className="min-w-0 flex-1 rounded-lg border border-[#2A2A2A] bg-[#111] px-2 py-2 text-xs text-white outline-none focus:ring-2 focus:ring-orange-500/50 disabled:opacity-50"
                  >
                    <option value="">
                      {saving === entry.id ? 'Saving…' : `Put ${hoursOf(entry).toFixed(2)}h on a job…`}
                    </option>
                    {jobs.map((j) => (
                      <option key={j.id} value={j.id}>
                        {[j.title || j.id, j.customer].filter(Boolean).join(' — ')}
                      </option>
                    ))}
                  </select>
                </div>
              )}
            </div>
          );
        })}
      </div>
    </section>
  );
}
