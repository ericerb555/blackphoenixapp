/**
 * Writing down what each scheduled job actually DID.
 *
 * The sibling of `aiLedger.ts`, and it follows that file's shape on purpose:
 * a row is written BEFORE the work and completed after it, rather than one row
 * written at the end. A job that dies mid-run — the edge function timing out,
 * the runtime being torn down — then leaves a row still saying `running`, and
 * that is the only way the attempt is visible at all. One write at the end
 * cannot record a run that never reached the end.
 *
 * WHY NOT JUST READ `cron.job_run_details`
 *
 * Because it is confidently wrong. The scheduled commands are
 * `select net.http_post(...)`, pg_net is asynchronous, and so pg_cron records
 * success for DISPATCHING the work and never learns the outcome. Measured
 * 2026-12-06: `exchange-upkeep` showed 541 runs and 541 successes there while
 * its own log held 60 runs and zero successes. See `scheduledRegistry.ts`.
 *
 * HOW IT IS MEANT TO BE USED
 *
 *     const run = await beginScheduledRun('exchange-upkeep');
 *     try {
 *       const compiled = await compileNextTown();
 *       await run.ok({ summary: `compiled ${compiled.town}`, detail: compiled });
 *     } catch (e) {
 *       await run.failed(e);
 *       throw e;              // the job still fails; it is now also recorded
 *     }
 *
 * NOTHING HERE THROWS
 *
 * Every function swallows its own errors. A ledger that can break the job it
 * is watching is worse than no ledger — the watcher must never become the
 * outage. A failed write is logged to the console and the job carries on.
 */
import { createClient } from "npm:@supabase/supabase-js@2.39.7";

/**
 * The outcome a row carries between `begin` and `ok`/`failed`.
 *
 * It is deliberately NOT `'ok'`. `reconcile()` treats anything other than
 * `'ok'` as a failure, which means an in-flight run reads as failing for the
 * seconds it is in flight — harmless, because patience is measured in hours —
 * and a run that died mid-way reads as failing for ever, which is correct and
 * is exactly what one-write-at-the-end would have lost.
 */
export const RUNNING = 'running';

let cached: ReturnType<typeof createClient> | null = null;

function client() {
  if (cached) return cached;
  cached = createClient(
    Deno.env.get("SUPABASE_URL") ?? "",
    Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") ?? "",
    { auth: { persistSession: false } },
  );
  return cached;
}

export interface RunDetail {
  /** One line a human can read without opening `detail`. */
  summary?: string;
  detail?: unknown;
}

export interface ScheduledRunHandle {
  /** The row id, or null when the opening write failed. */
  id: string | null;
  /** The work happened. */
  ok(d?: RunDetail): Promise<void>;
  /** The work did not happen, and why. */
  failed(error: unknown, d?: RunDetail): Promise<void>;
}

/** A handle that writes nowhere, for when the opening insert failed. */
function deadHandle(job: string): ScheduledRunHandle {
  return {
    id: null,
    async ok() { console.log(`[scheduled-ledger] ${job} finished, but no row was open to complete`); },
    async failed(error: unknown) {
      console.log(`[scheduled-ledger] ${job} failed with no row open: ${errText(error)}`);
    },
  };
}

function errText(error: unknown): string {
  if (!error) return 'unknown';
  const e = error as { message?: unknown };
  return String(e?.message ?? error).slice(0, 2000);
}

/**
 * Open a row for a run that is starting.
 *
 * Never throws and never returns null — a caller must be able to write
 * `const run = await beginScheduledRun(...)` without guarding it, or the
 * guard becomes the thing people leave out.
 */
export async function beginScheduledRun(job: string): Promise<ScheduledRunHandle> {
  const startedAt = new Date();
  try {
    const { data, error } = await client()
      .from('scheduled_run_log')
      .insert({ job, started_at: startedAt.toISOString(), outcome: RUNNING })
      .select('id')
      .single();

    if (error || !data?.id) {
      console.log(`[scheduled-ledger] could not open a row for ${job}: ${error?.message ?? 'no id returned'}`);
      return deadHandle(job);
    }

    const id = String(data.id);

    const complete = async (outcome: string, d?: RunDetail, error?: unknown) => {
      const finishedAt = new Date();
      try {
        await client().from('scheduled_run_log').update({
          outcome,
          finished_at: finishedAt.toISOString(),
          duration_ms: finishedAt.getTime() - startedAt.getTime(),
          error: error === undefined ? null : errText(error),
          summary: d?.summary ? String(d.summary).slice(0, 500) : null,
          detail: d?.detail === undefined ? null : d.detail,
        }).eq('id', id);
      } catch (e: any) {
        /* The row stays `running`, which reads as a failure. That is the right
           way to be wrong: a job whose completion could not be recorded is
           indistinguishable from one that did not complete. */
        console.log(`[scheduled-ledger] could not complete ${job} row ${id}: ${e?.message ?? e}`);
      }
    };

    return {
      id,
      ok: (d?: RunDetail) => complete('ok', d),
      failed: (error: unknown, d?: RunDetail) => complete('error', d, error ?? 'unspecified'),
    };
  } catch (e: any) {
    console.log(`[scheduled-ledger] could not open a row for ${job}: ${e?.message ?? e}`);
    return deadHandle(job);
  }
}

/**
 * Run a scheduled job's work inside a ledger row. THE WAY TO DO THIS.
 *
 * `beginScheduledRun` is the primitive and this is the shape every caller
 * should use, because the primitive has three ways to get it subtly wrong and
 * they are all silent:
 *
 *   - forget `ok()` on one early return, and a working job reads as failing
 *     for ever
 *   - forget `failed()` in a catch, and a broken job reads as healthy
 *   - let a ledger error escape, and the watcher becomes the outage
 *
 * A wrapper cannot forget. The row is completed on the way out whichever way
 * the work leaves, and the real error is re-thrown unchanged so the caller
 * still answers the way it always did.
 *
 * CALL IT AFTER THE AUTHORISATION CHECK, NEVER BEFORE. These routes are
 * reachable without a session — the scheduler carries only the publishable key
 * — and each guards itself with a shared secret instead. Opening the row first
 * would write a run for every rejected probe, and a 403 would be recorded as
 * this job failing.
 *
 *     // inside the handler, after the secret has been verified
 *     const out = await recordedCronRun('store-watchdog', async () => {
 *       const checked = await sweep();
 *       return { checked };
 *     }, (r) => `checked ${r.checked.length}`);
 *     return c.json({ success: true, ...out });
 *
 * `describe` turns the result into the one line a human reads in the feed. It
 * is given the work's own return value, so the summary cannot drift from what
 * actually happened.
 *
 * SOFT FAILURES, AND WHY `verdict` RETURNS A REASON RATHER THAN A BOOLEAN.
 *
 * Some jobs do not throw when they fail. exchange-upkeep returns
 * `{ ok: false, error }`, because Overpass refusing is an outcome rather than
 * an exception. Without a verdict those report as healthy every hour, which is
 * exactly how the Exchange stayed broken since October.
 *
 * A boolean would be enough to mark the row failed and would throw away the
 * only useful part — WHY. The ledger has an `error` column and the feed shows
 * it, so the verdict returns `true`, or the sentence explaining the failure:
 *
 *     (run) => run.ok || run.error || run.why || 'the tick did not succeed'
 */
export async function recordedCronRun<T>(
  job: string,
  work: () => Promise<T>,
  describe?: (result: T) => string | undefined,
  verdict?: (result: T) => true | string | false,
): Promise<T> {
  const run = await beginScheduledRun(job);
  try {
    const result = await work();
    let summary: string | undefined;
    /* A thrown `describe` must not turn a good run into a failed one: the work
       already happened, and the summary is decoration on the record of it. */
    try {
      summary = describe?.(result);
    } catch (e: any) {
      console.log(`[scheduled-ledger] ${job} describe() threw: ${e?.message ?? e}`);
    }

    /* `true` is success; anything else is a failure, and a string is the
       reason. Default to success: a job that returned normally and declared no
       verdict did its work. */
    let answer: true | string | false = true;
    try {
      answer = verdict ? verdict(result) : true;
    } catch (e: any) {
      /* Cannot tell, so do not claim success. An unanswerable question about
         health is closer to a fault than to a pass. */
      console.log(`[scheduled-ledger] ${job} verdict() threw: ${e?.message ?? e}`);
      answer = 'the health check for this job could not be evaluated';
    }

    if (answer === true) await run.ok({ summary, detail: result });
    else {
      await run.failed(
        typeof answer === 'string' && answer.trim() ? answer : 'the job reported failure',
        { summary, detail: result },
      );
    }
    return result;
  } catch (err) {
    await run.failed(err);
    throw err;
  }
}

/**
 * When this ledger first held anything — across the WHOLE table, not a window.
 *
 * `reconcile()` uses it to tell "this job has stopped" from "we only started
 * watching an hour ago and its schedule has not come round". The nightly jobs
 * run at 07:23 and noon, so without this they read as faults for most of the
 * first day after the ledger went live and the feed advised checking a deploy
 * that had plainly worked.
 *
 * WHY NOT THE OLDEST ROW IN THE WINDOW. Because once the ledger has been
 * running longer than the window, the oldest row in it is just the window edge
 * — which would hand every job a fresh grace period for ever and quietly stop
 * reporting dead ones.
 *
 * NULL WHEN THE TABLE IS EMPTY, deliberately, and that is the one case where
 * no grace is given. An empty ledger cannot show that reporting works, so a
 * declared job with nothing in it is a real question — most likely the server
 * is not deployed, which is what the feed says. The moment ANY job reports,
 * the ledger has proved itself and the others get judged against this instant.
 */
export async function ledgerStartedAt(): Promise<string | null> {
  try {
    const { data, error } = await client()
      .from('scheduled_run_log')
      .select('started_at')
      .order('started_at', { ascending: true })
      .limit(1)
      .maybeSingle();
    if (error) {
      console.log(`[scheduled-ledger] could not read the ledger start: ${error.message}`);
      return null;
    }
    return (data as any)?.started_at ?? null;
  } catch (e: any) {
    console.log(`[scheduled-ledger] could not read the ledger start: ${e?.message ?? e}`);
    return null;
  }
}

/**
 * The rows `reconcile()` needs, newest first.
 *
 * Returns an empty array rather than throwing, so a reporting surface degrades
 * to "nothing known" instead of failing to render.
 */
export async function recentRuns(windowHours = 72): Promise<Array<{
  job: string; outcome: string | null; started_at: string | null; error: string | null;
}>> {
  try {
    const since = new Date(Date.now() - windowHours * 3_600_000).toISOString();
    const { data, error } = await client()
      .from('scheduled_run_log')
      .select('job, outcome, started_at, error')
      .gte('started_at', since)
      .order('started_at', { ascending: false })
      .limit(5000);
    if (error) {
      console.log(`[scheduled-ledger] could not read runs: ${error.message}`);
      return [];
    }
    return (data ?? []) as any[];
  } catch (e: any) {
    console.log(`[scheduled-ledger] could not read runs: ${e?.message ?? e}`);
    return [];
  }
}
