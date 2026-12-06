-- The ledger each scheduled job writes about itself, and the retention it needs.
--
-- ─────────────────────────────────────────────────────────────────────────────
-- THE TABLE ALREADY EXISTS IN PRODUCTION. THIS FILE IS THE RECORD OF IT.
-- ─────────────────────────────────────────────────────────────────────────────
--
-- `public.scheduled_run_log` was applied directly and was never written down
-- here, so the repository's migration history did not contain the one table
-- the whole scheduled-work watcher reads. Read back from production
-- 2026-12-06: RLS on, zero policies, four indexes, `job`, `started_at` and
-- `outcome` not null. The `create table if not exists` below reproduces that
-- exactly and is a no-op against the project it was copied from.
--
-- It is written as the schema it should be from scratch, not as a diff, so a
-- fresh database comes up with the same shape rather than with whatever
-- sequence of hand-applied statements happened to produce this one.
--
-- ─────────────────────────────────────────────────────────────────────────────
-- WHY A TABLE AT ALL, WHEN pg_cron ALREADY LOGS EVERY RUN
-- ─────────────────────────────────────────────────────────────────────────────
--
-- Because `cron.job_run_details` is confidently wrong about this. Measured
-- 2026-12-06:
--
--     exchange-upkeep, per pg_cron      541 runs, 541 succeeded, 0 other
--     exchange-upkeep, per its own log   60 runs,   0 succeeded
--
-- Both accurate. Every scheduled command here is `select net.http_post(...)`,
-- pg_net is asynchronous, and so pg_cron records success for DISPATCHING the
-- request and never learns what the request did. On that table all eleven jobs
-- show 100% success — including the one that had not compiled an Exchange town
-- since October and had failed roughly 1,400 times.
--
-- Only the job knows whether the work happened, so only the job can write the
-- row. See `supabase/functions/server/scheduledRegistry.ts` for the reasoning
-- and `scheduledLedger.ts` for the writer.
--
-- ─────────────────────────────────────────────────────────────────────────────
-- WHY `outcome` STARTS AS 'running' AND NOT AS A RESULT
-- ─────────────────────────────────────────────────────────────────────────────
--
-- The row is opened BEFORE the work and completed after it. A row written only
-- at the end cannot record a run that never reached the end — an edge function
-- timing out, a runtime torn down mid-tick — and those are precisely the
-- failures worth seeing. Such a run is left saying `running` for ever, which
-- `reconcile()` reads as a failure, correctly.
--
-- So an in-flight run is indistinguishable from a dead one for as long as it
-- is in flight. That is acceptable because patience is measured in hours
-- (`staleAfterHours`) and no tick here takes hours.
--
-- ─────────────────────────────────────────────────────────────────────────────
-- WHAT IS DELIBERATELY ABSENT
-- ─────────────────────────────────────────────────────────────────────────────
--
-- Any policy, and any constraint naming the allowed outcomes.
--
-- No policy: RLS on with zero policies is deny-all to `anon` and
-- `authenticated`, the shape every other log table here uses —
-- ai_call_log, app_error_log, security_audit_log. Only the service role
-- writes it, and it is served to a browser through an authorised route that
-- decides who may see it, never by letting the browser read the table.
--
-- No `check (outcome in (...))`: this table's job is to record what happened,
-- including shapes nobody anticipated. A new job that reports an outcome this
-- migration did not predict must land its row and read as a failure, rather
-- than have the insert rejected and the run vanish — a watcher that drops the
-- evidence it did not expect is the failure mode this whole subsystem exists
-- to end. `reconcile()` enforces the meaning instead: `'ok'` is success and
-- everything else is not.

create table if not exists public.scheduled_run_log (
  id uuid primary key default gen_random_uuid(),

  -- Joins to `DeclaredJob.job` in scheduledRegistry.ts and to `cron.job.jobname`.
  -- Text and unconstrained on purpose: a job that writes a label nobody
  -- declared must appear as drift, which is a thing to find out about, not an
  -- insert to refuse.
  job text not null,

  started_at timestamptz not null default now(),
  finished_at timestamptz,
  duration_ms integer,

  -- 'running' until the work finishes, then 'ok' or a failure. See above.
  outcome text not null,

  -- Capped by the writer, not here: a stack trace is useful and a megabyte of
  -- one is not.
  error text,
  -- One line a human reads without opening `detail`.
  summary text,
  detail jsonb
);

alter table public.scheduled_run_log enable row level security;

-- "What has run lately", across every job — the reconciliation's own query.
create index if not exists scheduled_run_log_started_idx
  on public.scheduled_run_log (started_at desc);
-- "What has this one job been doing" — the per-job history.
create index if not exists scheduled_run_log_job_idx
  on public.scheduled_run_log (job, started_at desc);
-- "What is failing right now."
create index if not exists scheduled_run_log_outcome_idx
  on public.scheduled_run_log (outcome);

comment on table public.scheduled_run_log is
  'What each scheduled job says it actually did, written by the job itself '
  'before and after the work. Never derived from cron.job_run_details, which '
  'records the dispatch of an async pg_net request and not its outcome. RLS '
  'on with no policies: deny-all to anon and authenticated.';

-- ─────────────────────────────────────────────────────────────────────────────
-- RETENTION, WHICH THIS TABLE NEEDS MORE THAN THE OTHER LOGS DO
-- ─────────────────────────────────────────────────────────────────────────────
--
-- The eleven declared jobs, at their declared schedules, come to roughly
-- 1,900 rows a day once they all report — `on-call-escalation` alone is every
-- minute, 1,440 of them. Unpruned that is about 700,000 rows a year for a
-- table whose every read is "the last three days".
--
-- 30 days, matching `app_error_log`. The reconciliation window is 72 hours and
-- the longest patience declared is 26 hours, so a month is already ten times
-- what any rule here consults; the extra is for a human asking "when did this
-- start" after being away. The exact date the Exchange broke is unrecoverable
-- precisely because its private log kept 2.5 days.
--
-- Named period in the function body, following the convention of
-- 20261119220000: the authority is here, not in a default argument, and
-- `greatest(keep_days, 1)` means a zero or negative argument cannot be made
-- to mean "delete the whole ledger".

create or replace function public.prune_scheduled_run_log(keep_days integer default 30)
returns integer
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  removed integer;
begin
  delete from public.scheduled_run_log
   where started_at < now() - make_interval(days => greatest(keep_days, 1));
  get diagnostics removed = row_count;
  return removed;
end;
$$;

revoke execute on function public.prune_scheduled_run_log(integer) from public;
revoke execute on function public.prune_scheduled_run_log(integer) from anon;
revoke execute on function public.prune_scheduled_run_log(integer) from authenticated;

comment on function public.prune_scheduled_run_log(integer) is
  'Delete scheduled_run_log rows older than keep_days (default 30, matching '
  'app_error_log). Called by the log-retention-nightly job.';

-- Into the nightly job that already prunes the other three. One job for all
-- four, rather than a fourth to forget separately — the same reasoning
-- 20261119220000 gives, and the reschedule is how a new log joins it. The
-- other three periods are restated because `cron.schedule` replaces the whole
-- command, and leaving them out would silently switch them off.
select cron.unschedule('log-retention-nightly')
 where exists (select 1 from cron.job where jobname = 'log-retention-nightly');

select cron.schedule(
  'log-retention-nightly',
  '40 3 * * *',
  $$
    select public.prune_app_error_log(30),
           public.prune_ai_call_log(90),
           public.prune_security_audit_log(400),
           public.prune_scheduled_run_log(30);
  $$
);
