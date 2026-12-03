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
import { RefreshCw, AlertTriangle, TrendingUp, TrendingDown, Minus } from 'lucide-react';
import { supabase } from '../lib/supabase';
import { API_BASE_URL } from '../lib/apiConfig';

const API = `${API_BASE_URL}/make-server-3eae23a6`;

interface Person {
  employeeId: string; name: string; hours: number;
  wage: number | null; costRate: number | null; billRate: number | null;
  cost: number | null; bill: number | null;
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

export default function JobTrackerPanel() {
  const [jobs, setJobs] = useState<Job[]>([]);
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
