-- The two scheduled jobs that never reach the server, reporting for themselves.
--
-- ─────────────────────────────────────────────────────────────────────────────
-- WHY THESE TWO NEEDED A DIFFERENT ANSWER
-- ─────────────────────────────────────────────────────────────────────────────
--
-- Nine of the eleven scheduled jobs are `net.http_post` calls into the edge
-- function, and those report through `recordedCronRun` in `scheduledLedger.ts`.
-- These two are not:
--
--     query-perf-snapshot     select public.capture_query_perf();
--     log-retention-nightly   select public.prune_app_error_log(30), …
--
-- They run inside the database and never touch the server, so there is no
-- handler to wrap. They were left declaring `writesLedger: false` and reporting
-- as `unmonitored` — honest, but it meant `coverage()` could only ever say
-- "9 of 11 scheduled jobs report what they did". Eric: "yes do the last two."
--
-- ─────────────────────────────────────────────────────────────────────────────
-- THE ONE THING THAT IS OPPOSITE TO THE TYPESCRIPT SIDE: DO NOT RE-RAISE
-- ─────────────────────────────────────────────────────────────────────────────
--
-- `recordedCronRun` records a failure and then re-throws, deliberately, so the
-- HTTP response still tells the caller the truth.
--
-- **Doing that here would erase the evidence.** pg_cron runs each job in one
-- transaction. If one of these functions raised, the abort would roll back
-- every write the transaction made — including the ledger row recording the
-- failure. The failure would be perfectly invisible, which is the exact fault
-- this whole subsystem exists to end, reproduced by being careless about
-- transaction boundaries.
--
-- So the wrappers below CATCH, RECORD, AND RETURN NORMALLY. pg_cron will log
-- these as successful; that costs nothing, because nothing has ever been
-- entitled to believe pg_cron about these jobs — `scheduledRegistry.ts` is
-- built on exactly that. The ledger row is the record, and it survives.
--
-- Stated plainly because the next person to read this will think the missing
-- `raise` is an oversight: it is the whole point.
--
-- ─────────────────────────────────────────────────────────────────────────────
-- SHARED BEGIN/FINISH, NOT A COPY PER JOB
-- ─────────────────────────────────────────────────────────────────────────────
--
-- Same shape as the TypeScript side for the same reason: the row is opened
-- BEFORE the work and completed after, so a job killed mid-run leaves a row
-- saying `running`, which `reconcile()` reads as a failure. A row written only
-- at the end cannot record a run that never reached the end.
--
-- Two shared functions hold that logic once; each job has a thin wrapper that
-- knows only its own work and its own summary.

-- ── the shared half ──────────────────────────────────────────────────────────

create or replace function public.scheduled_run_begin(p_job text)
returns uuid
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  new_id uuid;
begin
  -- `clock_timestamp()`, NOT `now()`. Inside a function `now()` is the
  -- transaction's start time and never advances, so a job timed with it
  -- always reports a duration of 0 — measured on the first run of these two,
  -- which both recorded 0ms and an identical started_at because they ran in
  -- one transaction. A duration that is always zero is worse than none: it
  -- reads as "this work was instant" rather than "this was not measured".
  insert into public.scheduled_run_log (job, started_at, outcome)
  values (p_job, clock_timestamp(), 'running')
  returning id into new_id;
  return new_id;
end;
$$;

comment on function public.scheduled_run_begin(text) is
  'Open a scheduled_run_log row for an in-database job that is starting. '
  'Opened before the work so a run killed mid-way stays ''running'', which '
  'reconcile() reads as a failure.';

create or replace function public.scheduled_run_finish(
  p_id uuid,
  p_outcome text,
  p_summary text,
  p_error text
)
returns void
language plpgsql
security definer
set search_path = public, pg_temp
as $$
begin
  -- Nothing to complete is not an error: `begin` may have failed, and the
  -- caller must not fall over because the bookkeeping did.
  if p_id is null then return; end if;

  update public.scheduled_run_log
     set outcome     = p_outcome,
         finished_at = clock_timestamp(),
         duration_ms = greatest(0, (extract(epoch from (clock_timestamp() - started_at)) * 1000)::integer),
         summary     = left(p_summary, 500),
         error       = left(p_error, 2000)
   where id = p_id;
end;
$$;

comment on function public.scheduled_run_finish(uuid, text, text, text) is
  'Complete a scheduled_run_log row. duration_ms is derived from the row''s '
  'own started_at, so the caller does not have to carry a clock.';

-- ── query-perf-snapshot ──────────────────────────────────────────────────────
--
-- `capture_query_perf()` returns the number of rows it took from
-- pg_stat_statements, which is what makes a truthful summary possible.
--
-- ZERO CAPTURED IS A FAILURE. `captured_at` defaults to `now()`, so every run
-- gets a distinct timestamp and the `on conflict do nothing` can never be the
-- reason for a zero; a healthy run takes about fifty rows, measured 2026-12-06
-- at 196 rows across four runs in an hour. Zero therefore means
-- pg_stat_statements returned nothing — the extension reset, dropped, or no
-- longer readable — and that presents as a completely clean run of a snapshot
-- that is recording nothing. Same shape as a storage backup that indexes no
-- objects.

create or replace function public.run_query_perf_snapshot()
returns void
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  rid    uuid;
  taken  integer;
begin
  rid := public.scheduled_run_begin('query-perf-snapshot');
  begin
    taken := public.capture_query_perf();
    if coalesce(taken, 0) > 0 then
      perform public.scheduled_run_finish(
        rid, 'ok', format('%s statements captured', taken), null);
    else
      perform public.scheduled_run_finish(
        rid, 'error', 'captured 0 statements',
        'the snapshot ran but took nothing from pg_stat_statements, so it is recording nothing');
    end if;
  exception when others then
    -- Recorded, NOT re-raised. See the header: raising would roll back this
    -- very row and the failure would vanish.
    perform public.scheduled_run_finish(rid, 'error', null, sqlerrm);
  end;
end;
$$;

comment on function public.run_query_perf_snapshot() is
  'The query-perf-snapshot job: capture_query_perf() wrapped in a '
  'scheduled_run_log row. Scheduled instead of the bare function.';

-- ── log-retention-nightly ────────────────────────────────────────────────────
--
-- Four prunes in one job, as 20261119220000 set up and 20261206190000 extended.
-- Each returns the number of rows it removed.
--
-- ALL ZEROS IS HEALTHY HERE, unlike the snapshot above: it means nothing was
-- old enough to delete, which is the normal state on most nights. The counts
-- go in the summary so a human can see the retention working over time, and
-- only an exception marks the run failed.

create or replace function public.run_log_retention_nightly()
returns void
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  rid        uuid;
  n_errors   integer;
  n_ai       integer;
  n_runs     integer;
  n_audit    integer;
begin
  rid := public.scheduled_run_begin('log-retention-nightly');
  begin
    n_errors := public.prune_app_error_log(30);
    n_ai     := public.prune_ai_call_log(90);
    n_runs   := public.prune_scheduled_run_log(90);
    n_audit  := public.prune_security_audit_log(400);

    perform public.scheduled_run_finish(
      rid, 'ok',
      format('pruned %s app errors, %s ai calls, %s scheduled runs, %s audit rows',
             coalesce(n_errors, 0), coalesce(n_ai, 0),
             coalesce(n_runs, 0), coalesce(n_audit, 0)),
      null);
  exception when others then
    -- Recorded, NOT re-raised. See the header.
    perform public.scheduled_run_finish(rid, 'error', null, sqlerrm);
  end;
end;
$$;

comment on function public.run_log_retention_nightly() is
  'The log-retention-nightly job: the four prune functions wrapped in a '
  'scheduled_run_log row. Scheduled instead of the four bare calls.';

-- ── nobody but the scheduler may call any of these ───────────────────────────
--
-- Same posture as the prune functions themselves. These are SECURITY DEFINER
-- and write to a log table; `scheduled_run_finish` can overwrite an existing
-- row, so a signed-in caller able to reach it could rewrite the record of what
-- the platform's scheduled work did.

revoke execute on function public.scheduled_run_begin(text) from public, anon, authenticated;
revoke execute on function public.scheduled_run_finish(uuid, text, text, text) from public, anon, authenticated;
revoke execute on function public.run_query_perf_snapshot() from public, anon, authenticated;
revoke execute on function public.run_log_retention_nightly() from public, anon, authenticated;

-- ── point the two schedules at the wrappers ──────────────────────────────────
--
-- Same expressions, same times. Only the command changes, from the bare work
-- to the wrapper that records it.

select cron.unschedule('query-perf-snapshot')
 where exists (select 1 from cron.job where jobname = 'query-perf-snapshot');

select cron.schedule(
  'query-perf-snapshot',
  '*/15 * * * *',
  $$ select public.run_query_perf_snapshot(); $$
);

select cron.unschedule('log-retention-nightly')
 where exists (select 1 from cron.job where jobname = 'log-retention-nightly');

select cron.schedule(
  'log-retention-nightly',
  '40 3 * * *',
  $$ select public.run_log_retention_nightly(); $$
);
