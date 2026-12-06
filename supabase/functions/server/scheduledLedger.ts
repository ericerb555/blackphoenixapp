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
