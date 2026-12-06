-- The shared scheduled-work ledger: one row per run of one scheduled job.
--
-- WRITTEN AFTER THE FACT, AND THAT IS THE POINT OF IT EXISTING
--
-- The table was created on 2026-12-06 straight against production, with no
-- migration beside it. Sixty-five migrations in this directory and one per
-- table is the convention here, so the repository could not recreate the one
-- thing a fresh environment would need in order to have a ledger at all: the
-- server would start, every `beginScheduledRun` would fail its insert, the
-- helper would swallow it by design, and the ledger would read as "no
-- scheduled job has ever run" rather than as "this table is missing".
--
-- So this file is a transcription, not a change. Every line below was read
-- back out of production with information_schema and pg_indexes on
-- 2026-12-06, and it is idempotent: applying it to the live project is a
-- no-op, and applying it to an empty one reproduces what production has.
--
-- ─────────────────────────────────────────────────────────────────────────────
-- WHY THE JOB WRITES THIS AND pg_cron DOES NOT
-- ─────────────────────────────────────────────────────────────────────────────
--
-- `cron.job_run_details` records that pg_cron made the HTTP call and what it
-- got back. A tick that answers 200 having done nothing — refused, timed out
-- inside the work, torn down halfway — is indistinguishable there from one
-- that worked. That is how `exchange-upkeep` came to be broken since October
-- with 249 consecutive 200s behind it. Only the job knows whether the work
-- happened, so the job writes the row.
--
-- `started_at` is written BEFORE the work and `outcome` starts at 'running'.
-- A row still saying 'running' long after the fact is therefore a real
-- failure signal, and it is the one state the eleven private per-job logs
-- could never represent, because each wrote its row only on the way out.
--
-- ─────────────────────────────────────────────────────────────────────────────
-- WHAT IS DELIBERATELY ABSENT, BECAUSE PRODUCTION DOES NOT HAVE IT EITHER
-- ─────────────────────────────────────────────────────────────────────────────
--
-- *No policy.* RLS is on with zero policies, which is deny-all to `anon` and
-- `authenticated` — the shape every other log table here uses (ai_call_log,
-- app_error_log, security_audit_log). Only the service role writes or reads
-- it, and `scheduledLedger.ts` holds a service-role client for exactly that.
--
-- *No check constraint on `outcome`.* The live table has none, so none is
-- written here: a migration that adds one would no longer describe
-- production, which is the failure this file exists to correct. 'running',
-- 'ok' and 'failed' are enforced in `scheduledLedger.ts` only. Worth adding
-- deliberately, in its own migration, rather than smuggling in here.
--
-- *No retention here.* The plan calls for "one shared ledger with real
-- retention replacing eleven private ones" and this file does not carry it;
-- see 20261119220000_log_retention_policy_and_nightly_prune.sql for the
-- pattern the other log tables use. Left out rather than invented, because a
-- nightly prune is a scheduled job deleting production rows and that is
-- Eric's call.
--
-- CORRECTION, 2026-12-06, same day: that call had already been made. Reading
-- production back showed `prune_scheduled_run_log` already existing with a
-- 90-day default and `log-retention-nightly` already calling it as its fourth
-- prune — applied by hand and never written down, the same omission this file
-- exists to fix. `20261206190000_scheduled_run_log_retention.sql` records it.
-- Nothing was decided or started by that file; it only writes down what this
-- database has been doing.

create table if not exists public.scheduled_run_log (
  id uuid primary key default gen_random_uuid(),

  -- The registry's id for the job, e.g. 'exchange-upkeep'. Text, not a
  -- foreign key: `scheduledRegistry.ts` is the declaration of what jobs
  -- exist, and a run's record must survive a job being renamed or retired.
  job text not null,

  -- Written before the work starts. Not defaulted away from now() in the
  -- helper, so the row's clock is the database's.
  started_at timestamptz not null default now(),

  -- Both null while the run is in flight, and both still null forever if the
  -- runtime was torn down mid-tick — which is the signal, not a defect.
  finished_at timestamptz,
  duration_ms integer,

  -- 'running' on open, then 'ok' or 'failed'. See the note above on why no
  -- check constraint guards this yet.
  outcome text not null,

  error text,

  -- One line a human can read without opening `detail`.
  summary text,
  detail jsonb
);

alter table public.scheduled_run_log enable row level security;

-- Belt and braces for a fresh project, where Supabase's default privileges
-- may hand `anon` and `authenticated` a grant that production does not give
-- them. Verified absent in production on 2026-12-06: the only grantees are
-- `postgres` and `service_role`.
revoke all on public.scheduled_run_log from anon, authenticated;

-- "What has run lately", across every job — the reconcile sweep's first read.
create index if not exists scheduled_run_log_started_idx
  on public.scheduled_run_log (started_at desc);
-- "Is THIS job working, and when did it last manage it" — the question asked
-- per job, and the one `cron.job_run_details` answers wrongly.
create index if not exists scheduled_run_log_job_idx
  on public.scheduled_run_log (job, started_at desc);
-- Sweeping for 'failed', and for the 'running' rows nothing ever closed.
create index if not exists scheduled_run_log_outcome_idx
  on public.scheduled_run_log (outcome);

comment on table public.scheduled_run_log is
  'One row per run of one scheduled job, opened by the job itself before the '
  'work and closed after it. Written only by the service role through '
  'scheduledLedger.ts. A row left at outcome=''running'' is a run that died '
  'mid-tick, which is the state cron.job_run_details cannot show.';
