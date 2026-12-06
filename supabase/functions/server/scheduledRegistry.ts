/**
 * Every scheduled job this platform has, declared rather than observed.
 *
 * The sibling of `agentRegistry.ts`, for the same reason and after the same
 * kind of failure. That file exists because "which agents ran" cannot see an
 * agent that never runs. This one exists because of something worse.
 *
 * WHY `cron.job_run_details` IS NOT THE ANSWER, MEASURED 2026-12-06
 *
 *     exchange-upkeep, per pg_cron     541 runs, 541 succeeded, 0 other
 *     exchange-upkeep, per its own log  60 runs,   0 succeeded
 *
 * Both are accurate. The scheduled command is `select net.http_post(...)` and
 * pg_net is ASYNCHRONOUS: it queues the request and returns. So pg_cron
 * records success for DISPATCHING the work, and never learns what the work
 * did. On that table all eleven jobs below show 100% success — including the
 * one that had not compiled a town since October and had failed roughly 1,400
 * times.
 *
 * A watcher reading pg_cron status would therefore be a green light wired to
 * nothing, which is worse than no watcher at all because somebody would trust
 * it. **Health comes from the job's own ledger row, written after the work.**
 *
 * SO WHAT EACH PIECE IS FOR
 *
 *   this file          what SHOULD run, and how patient to be about it
 *   the run ledger     what each job says it actually DID
 *   `reconcile()`      the two side by side
 *
 * A job here with no ledger rows is a question. A ledger label with no entry
 * here is drift — somebody scheduled work and told nobody, exactly as
 * `receipt-reader`, `phoenix-web` and `design-assistant` are drifting on the
 * AI side today.
 *
 * ALL ELEVEN REPORT, BY TWO DIFFERENT ROUTES
 *
 * Nine are HTTP calls into this server and report through `recordedCronRun` in
 * `scheduledLedger.ts`. Two never reach the server at all —
 * `query-perf-snapshot` was `select public.capture_query_perf()` and
 * `log-retention-nightly` four `select public.prune_*()` calls — so they are
 * wrapped IN THE DATABASE by `run_query_perf_snapshot()` and
 * `run_log_retention_nightly()`, which write the same rows to the same table.
 * See 20261206220000_in_database_jobs_write_the_ledger.sql.
 *
 * `reconcile()` therefore needs no special case: it reads the ledger, and a
 * row is a row whoever wrote it. There is no `if` anywhere deciding which
 * source to believe for which job — which was the risk in the alternative,
 * because for those two `cron.job_run_details` genuinely does tell the truth
 * (a plain `select` has no async gap) and a watcher that trusted pg_cron for
 * SOME jobs would be one careless edit away from trusting it for all of them.
 *
 * The in-database wrappers differ from the TypeScript one in exactly one way,
 * and it is important: they do NOT re-raise after recording a failure. pg_cron
 * runs each job in a single transaction, so raising would roll back the very
 * row that records the failure and the failure would vanish. The migration
 * says so at length.
 */

export type JobOwner =
  | 'exchange'
  | 'payments'
  | 'store'
  | 'people'
  | 'platform';

export interface DeclaredJob {
  /** The join key: `cron.job.jobname`, and the ledger's `job`. */
  job: string;
  /** One line: what it is for. */
  label: string;
  /** The cron expression it is scheduled on, as a human reads it. */
  schedule: string;
  /**
   * Hours of silence before silence is a fault.
   *
   * PATIENCE, NOT THE INTERVAL. A job that runs every minute does not need an
   * alert sixty seconds after one hiccup, and a nightly job is not late at
   * 00:01. Set generously: a watcher that cries wolf gets ignored, and an
   * ignored watcher is the state this whole plan exists to leave behind.
   */
  staleAfterHours: number;
  owner: JobOwner;
  /**
   * Where a healthy run leaves a trace, so a human can check by hand.
   * `null` when the job leaves nothing behind — which is itself worth seeing.
   */
  evidence: string | null;
  /** `paused` is a decision somebody made, and is not a fault. */
  state: 'live' | 'paused';
  /**
   * Has this job been converted to write the shared ledger yet?
   *
   * THE ROLLOUT FIELD, AND THE REASON THE WATCHER IS BELIEVABLE ON DAY ONE.
   *
   * Eleven jobs are declared here and they are being converted one at a time,
   * starting with the Exchange because it is the one already known to fail.
   * Until a job calls `beginScheduledRun` it writes no rows, so it looks
   * exactly like a job that has stopped — and a watcher switched on today
   * would have raised ten alarms about jobs that are all running fine. Ten
   * false alarms on the first day is how a feed gets ignored for ever, which
   * is the state this whole subsystem exists to leave behind.
   *
   * So `false` means NOTHING IS KNOWN, reported as `unmonitored` rather than
   * as a fault. It is not an excuse: `coverage()` counts them, so the gap is
   * visible as a gap instead of as silence.
   *
   * It is also self-correcting. A job marked `false` that turns out to be
   * writing rows is judged by the normal rules from its first row on — a
   * stale declaration cannot be used to look the other way.
   */
  writesLedger: boolean;
  note?: string;
}

/**
 * The eleven, read from `cron.job` on 2026-12-06.
 *
 * Declared by hand on purpose. If a job is removed from the schedule it must
 * still appear here and report as silent, because vanishing is the failure
 * that hides best — the row simply stops existing and nothing notices.
 */
export const JOBS: DeclaredJob[] = [
  {
    job: 'on-call-escalation',
    label: 'Escalate an unanswered on-call page',
    schedule: '* * * * *',
    staleAfterHours: 1,
    owner: 'people',
    evidence: null,
    state: 'live',
    writesLedger: true,
    note: 'The most frequent job here, and the one whose silence matters most: '
      + 'it is the path by which an emergency reaches a second person.',
  },
  {
    job: 'payments-reconcile-tick',
    label: 'Reconcile payments against Stripe',
    schedule: '*/5 * * * *',
    staleAfterHours: 1,
    owner: 'payments',
    evidence: null,
    state: 'live',
    writesLedger: true,
  },
  {
    job: 'autopilot-tick',
    label: 'Autopilot campaign tick',
    schedule: '*/15 * * * *',
    staleAfterHours: 2,
    owner: 'platform',
    evidence: null,
    state: 'live',
    writesLedger: true,
  },
  {
    job: 'store-cron-tick',
    label: 'Storefront housekeeping',
    schedule: '*/15 * * * *',
    staleAfterHours: 2,
    owner: 'store',
    evidence: null,
    state: 'live',
    writesLedger: true,
  },
  {
    job: 'query-perf-snapshot',
    label: 'Capture query performance',
    schedule: '*/15 * * * *',
    staleAfterHours: 2,
    owner: 'platform',
    evidence: null,
    state: 'live',
    /* Reports since 2026-12-06, but NOT through `recordedCronRun` — this job
       never enters the server. `run_query_perf_snapshot()` wraps it in the
       database and writes the row itself; see
       20261206220000_in_database_jobs_write_the_ledger.sql. */
    writesLedger: true,
    note: 'Runs in-database rather than over HTTP, so pg_cron status is '
      + 'actually meaningful for this one. It is the exception, not the rule.',
  },
  {
    job: 'exchange-upkeep',
    label: 'Compile the next Phoenix Exchange town',
    schedule: '7 * * * *',
    staleAfterHours: 3,
    owner: 'exchange',
    evidence: 'exchange:upkeep:runs',
    state: 'live',
    /* The first one converted, on purpose: a watcher whose opening subject is
       already broken proves itself on the first tick instead of asking to be
       trusted. `exchangeUpkeepRoutes.tsx` wraps the tick in the ledger. */
    writesLedger: true,
    note: 'The job this registry was written for. Failing every hour since at '
      + 'least 2026-12-04 on an Overpass endpoint that is at capacity, while '
      + 'pg_cron reported 541 consecutive successes.',
  },
  {
    job: 'screening-invitation-expiry',
    label: 'Expire stale tenant screening invitations',
    schedule: '7 * * * *',
    staleAfterHours: 3,
    owner: 'people',
    evidence: null,
    state: 'live',
    writesLedger: true,
  },
  {
    job: 'store-watchdog',
    label: 'Storefront watchdog',
    schedule: '7 * * * *',
    staleAfterHours: 3,
    owner: 'store',
    evidence: null,
    state: 'live',
    writesLedger: true,
  },
  {
    job: 'compliance-expiry-reminders',
    label: 'Remind on expiring licences and insurance',
    schedule: '0 12 * * *',
    staleAfterHours: 26,
    owner: 'people',
    evidence: null,
    state: 'live',
    writesLedger: true,
  },
  {
    job: 'storage-backup-nightly',
    label: 'Nightly storage backup',
    schedule: '23 7 * * *',
    staleAfterHours: 26,
    owner: 'platform',
    evidence: null,
    state: 'live',
    writesLedger: true,
    note: 'A backup that silently stops is only discovered when it is needed.',
  },
  {
    job: 'log-retention-nightly',
    label: 'Prune the error and AI call logs',
    schedule: '40 3 * * *',
    staleAfterHours: 26,
    owner: 'platform',
    evidence: null,
    state: 'live',
    /* Reports since 2026-12-06, through `run_log_retention_nightly()` in the
       database rather than through `recordedCronRun`. */
    writesLedger: true,
  },
];

/** One row the job wrote about itself AFTER doing the work. Never pg_cron's. */
export interface RunFact {
  job: string;
  /** `'ok'` means the work happened. Anything else is a failure. */
  outcome?: string | null;
  started_at?: string | null;
  error?: string | null;
}

export type Health =
  /** Succeeded inside its patience window. */
  | 'ok'
  /** Running, and not succeeding. The Exchange, today. */
  | 'failing'
  /** Not running at all inside its patience window. */
  | 'silent'
  /** Declared as reporting, and never once in the ledger. A real fault. */
  | 'never-run'
  /**
   * Reporting, nothing yet, and not late — we only started watching recently.
   *
   * MEASURED THE DAY THE LEDGER WENT LIVE. `storage-backup-nightly` runs at
   * 07:23 and `compliance-expiry-reminders` at noon, so for most of a day
   * after deployment they had written nothing for the ordinary reason that
   * their schedule had not come round. Without this they read as `never-run`
   * and the feed told Eric to check whether the server was deployed, which it
   * demonstrably was.
   *
   * A job cannot be late before its own patience window has elapsed since the
   * ledger started. Not a fault, and not `unmonitored` either — this one is
   * expected to report, and will.
   */
  | 'not-yet-due'
  /**
   * Not converted to the ledger yet, so nothing is known either way.
   *
   * Distinct from `never-run`, which is a job that PROMISED to report and did
   * not. This one never promised. Ten of the eleven are here today; see
   * `DeclaredJob.writesLedger`.
   */
  | 'unmonitored'
  /** Switched off deliberately. Not a fault. */
  | 'paused';

export interface JobStatus extends DeclaredJob {
  runs: number;
  failures: number;
  lastRun: string | null;
  lastSuccess: string | null;
  /** Failures since the most recent success. 60 for the Exchange on 2026-12-06. */
  consecutiveFailures: number;
  hoursSinceSuccess: number | null;
  health: Health;
}

export interface ScheduleReconciliation {
  windowHours: number;
  /** Running and not succeeding — the loudest list. */
  failing: string[];
  /** Scheduled and not running. */
  silent: string[];
  /** Declared and never seen at all. */
  neverRun: string[];
  /** Not yet converted to the ledger. Not a fault — a gap. */
  unmonitored: string[];
  /** Reporting, nothing yet, and not late: we started watching too recently. */
  notYetDue: string[];
  /** In the ledger, not declared here. Somebody scheduled work and told nobody. */
  undeclared: string[];
  jobs: JobStatus[];
}

const hoursBetween = (fromIso: string, to: Date): number =>
  (to.getTime() - Date.parse(fromIso)) / 3_600_000;

/**
 * Declared against observed.
 *
 * `rows` must come from the jobs' OWN ledger. Passing anything derived from
 * `cron.job_run_details` makes this function confidently wrong — see the
 * header. There is a test asserting exactly that case.
 */
export function reconcile(
  rows: readonly RunFact[],
  windowHours: number,
  now: Date = new Date(),
  declared: readonly DeclaredJob[] = JOBS,
  /**
   * When this ledger started holding anything — the oldest row the caller
   * read, or the moment the table was created.
   *
   * Given it, a job that has reported nothing is only called `never-run` once
   * its patience window has passed SINCE WE STARTED WATCHING. Omitted, every
   * silent job is judged immediately, which is the old behaviour and is wrong
   * for about a day after the ledger is first switched on.
   */
  watchingSince?: Date | string | null,
): ScheduleReconciliation {
  const seen = new Map<string, {
    runs: number; failures: number; lastRun: string | null; lastSuccess: string | null;
    /** Kept sorted so consecutive failures can be counted back from newest. */
    stamps: Array<{ at: string | null; ok: boolean }>;
  }>();

  for (const row of rows) {
    const key = String(row?.job ?? '').trim();
    if (!key) continue;
    const at = row?.started_at ?? null;
    const ok = String(row?.outcome ?? '') === 'ok';
    const cur = seen.get(key) ?? { runs: 0, failures: 0, lastRun: null, lastSuccess: null, stamps: [] };
    cur.runs += 1;
    if (!ok) cur.failures += 1;
    if (at && (!cur.lastRun || at > cur.lastRun)) cur.lastRun = at;
    if (ok && at && (!cur.lastSuccess || at > cur.lastSuccess)) cur.lastSuccess = at;
    cur.stamps.push({ at, ok });
    seen.set(key, cur);
  }

  /*
   * How long we have been watching, in hours. `null` when the caller did not
   * say — and then nothing is given grace, which is the older behaviour and
   * the right default: inventing a start time would hide a genuinely dead job.
   */
  const watchedHours = (() => {
    if (!watchingSince) return null;
    const t = watchingSince instanceof Date ? watchingSince.getTime() : Date.parse(String(watchingSince));
    if (!Number.isFinite(t)) return null;
    return (now.getTime() - t) / 3_600_000;
  })();
  const watchedForLessThan = (hours: number) => watchedHours !== null && watchedHours < hours;

  const jobs: JobStatus[] = declared.map((d) => {
    const hit = seen.get(d.job);
    const runs = hit?.runs ?? 0;
    const lastRun = hit?.lastRun ?? null;
    const lastSuccess = hit?.lastSuccess ?? null;

    /* Count back from the newest run until a success. */
    let consecutiveFailures = 0;
    if (hit) {
      const newestFirst = [...hit.stamps].sort((a, b) => String(b.at ?? '').localeCompare(String(a.at ?? '')));
      for (const s of newestFirst) {
        if (s.ok) break;
        consecutiveFailures += 1;
      }
    }

    const hoursSinceSuccess = lastSuccess === null ? null : hoursBetween(lastSuccess, now);
    const hoursSinceRun = lastRun === null ? null : hoursBetween(lastRun, now);

    let health: Health;
    if (d.state === 'paused') {
      health = 'paused';
    } else if (!d.writesLedger && runs === 0) {
      /* It was never asked to report, so its silence says nothing. The
         `runs === 0` half is what makes this self-correcting: the moment a job
         starts writing rows it is judged like any other, whatever the
         declaration still says. */
      health = 'unmonitored';
    } else if (runs === 0 && watchedForLessThan(d.staleAfterHours)) {
      /* Nothing yet, but nothing is owed yet either. */
      health = 'not-yet-due';
    } else if (runs === 0) {
      health = 'never-run';
    } else if (hoursSinceRun !== null && hoursSinceRun > d.staleAfterHours) {
      /* It is not running. Different from running badly, and a different fix. */
      health = 'silent';
    } else if (hoursSinceSuccess === null || hoursSinceSuccess > d.staleAfterHours) {
      /* It is running and not working — which pg_cron would call success. */
      health = 'failing';
    } else {
      health = 'ok';
    }

    return { ...d, runs, failures: hit?.failures ?? 0, lastRun, lastSuccess, consecutiveFailures, hoursSinceSuccess, health };
  });

  const declaredNames = new Set(declared.map((d) => d.job));

  return {
    windowHours,
    failing: jobs.filter((j) => j.health === 'failing').map((j) => j.job),
    silent: jobs.filter((j) => j.health === 'silent').map((j) => j.job),
    neverRun: jobs.filter((j) => j.health === 'never-run').map((j) => j.job),
    unmonitored: jobs.filter((j) => j.health === 'unmonitored').map((j) => j.job),
    notYetDue: jobs.filter((j) => j.health === 'not-yet-due').map((j) => j.job),
    undeclared: [...seen.keys()].filter((k) => !declaredNames.has(k)).sort(),
    jobs,
  };
}

/**
 * The one-line answer, for Phoenix and for the needs-you feed.
 *
 * Returns null when there is nothing to say — so a caller can drop it rather
 * than render "all is well", which trains people to stop reading.
 */
export function summarise(r: ScheduleReconciliation): string | null {
  /* `notYetDue` is deliberately absent below. A job whose schedule has not
     come round since the ledger started is not news, and saying so every few
     minutes for the first day would be the cry-wolf this file exists to
     avoid. `coverage()` counts them for anyone who asks. */
  const parts: string[] = [];
  if (r.failing.length) parts.push(`${r.failing.length} running and not succeeding (${r.failing.join(', ')})`);
  if (r.silent.length) parts.push(`${r.silent.length} not running at all (${r.silent.join(', ')})`);
  if (r.neverRun.length) parts.push(`${r.neverRun.length} never seen (${r.neverRun.join(', ')})`);
  if (r.undeclared.length) parts.push(`${r.undeclared.length} undeclared (${r.undeclared.join(', ')})`);
  return parts.length ? parts.join('; ') : null;
}

/**
 * How much of the schedule is actually being watched.
 *
 * SEPARATE FROM `summarise` ON PURPOSE. That function answers "what is
 * broken" and feeds the needs-you list, where an unconverted job must not
 * appear: nothing is wrong with it, and ten such lines on the first day would
 * teach Eric to stop reading the feed — the exact outcome this subsystem
 * exists to prevent.
 *
 * This answers a different question — "how much of this can you actually see"
 * — which belongs in a reply to someone asking, never in an alert. Without it
 * the rollout gap would be invisible, and an unmonitored job would be
 * indistinguishable from a healthy one to a person reading a green screen.
 */
export function coverage(r: ScheduleReconciliation): {
  declared: number;
  reporting: number;
  unmonitored: number;
  /** Reporting, but their schedule has not come round since we started. */
  notYetDue: number;
  /** Null when there is nothing worth saying. */
  line: string | null;
} {
  const live = r.jobs.filter((j) => j.health !== 'paused');
  const unmonitored = r.unmonitored.length;
  const reporting = live.length - unmonitored;
  const waiting = r.notYetDue.length;
  /* Two different sentences, because they are two different situations: a job
     that cannot report, and a job that has not had the chance yet. */
  const parts = [
    unmonitored === 0 ? '' : `${reporting} of ${live.length} scheduled jobs report what they did; `
      + `${unmonitored} do not yet (${r.unmonitored.join(', ')}), so nothing is known about those.`,
    waiting === 0 ? '' : `${waiting} (${r.notYetDue.join(', ')}) report but their schedule has not come `
      + 'round since the ledger started, so they are not late.',
  ].filter(Boolean);
  return {
    declared: live.length,
    reporting,
    unmonitored,
    notYetDue: waiting,
    line: parts.length ? parts.join(' ') : null,
  };
}
