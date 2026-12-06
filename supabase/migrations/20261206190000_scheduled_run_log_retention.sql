-- The retention half of scheduled_run_log, which production has had all along.
--
-- ─────────────────────────────────────────────────────────────────────────────
-- WHY THIS IS A SEPARATE FILE, AND WHAT IT CORRECTS
-- ─────────────────────────────────────────────────────────────────────────────
--
-- `20261206180000_scheduled_run_log.sql` records the table and says of this:
--
--     *No retention.* ... the retention half is not built ... Left out rather
--     than invented, because a nightly prune is a scheduled job deleting
--     production rows and that is Eric's call.
--
-- Right to leave it out, wrong about the state of it. **It was already
-- applied.** Read back from production 2026-12-06, `prune_scheduled_run_log`
-- exists with a default of 90 days and `log-retention-nightly` has been
-- calling it as its fourth prune. So this is not a proposal to start deleting
-- production rows, and it does not need a decision — it is the same omission
-- that 180000 was written to fix, one layer down: applied by hand, never
-- written down, and absent from any database built from this repository.
--
-- Two files rather than one edited file because 180000 is already on `main`
-- and accurately describes the table. This adds the part it names as missing.
--
-- ─────────────────────────────────────────────────────────────────────────────
-- RETENTION, WHICH THIS TABLE NEEDS MORE THAN THE OTHER LOGS DO
-- ─────────────────────────────────────────────────────────────────────────────
--
-- The eleven declared jobs, at their declared schedules, come to roughly
-- 1,900 rows a day once they all report — `on-call-escalation` alone is every
-- minute, 1,440 of them. Unpruned that is about 700,000 rows a year for a
-- table whose every read is "the last three days".
--
-- 90 DAYS, matching `ai_call_log` rather than `app_error_log`'s 30.
--
-- This file first said 30, on the reasoning that the reconciliation window is
-- 72 hours and the longest patience declared is 26, so a month is already ten
-- times what any rule consults. Production said 90, applied by hand the same
-- day — and 90 is the better number for a reason the first draft missed: this
-- table is the SIBLING of `ai_call_log`, which keeps 90. The two answer the
-- same question about different subjects, agents and scheduled jobs, and
-- "when did this start" is asked of them in the same breath. Giving the pair
-- different memories would mean an agent failure stays explicable for three
-- months and a job failure for one.
--
-- 171,000 rows at 90 days is nothing for this table's access pattern, which is
-- an indexed scan over three days.
--
-- Named period at the CALL SITE, following the convention of 20261119220000:
-- the authority is in the scheduled command, not in a default argument, and
-- `greatest(keep_days, 1)` means a zero or negative argument cannot be made
-- to mean "delete the whole ledger".

create or replace function public.prune_scheduled_run_log(keep_days integer default 90)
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
  'Delete scheduled_run_log rows older than keep_days (default 90, matching '
  'ai_call_log, whose sibling this table is). Called by log-retention-nightly.';

-- Into the nightly job that already prunes the other three. One job for all
-- four, rather than a fourth to forget separately — the same reasoning
-- 20261119220000 gives, and the reschedule is how a new log joins it. The
-- other three periods are restated because `cron.schedule` replaces the whole
-- command, and leaving them out would silently switch them off.
--
-- ALREADY LIVE. Read back from `cron.job` on 2026-12-06, the scheduled command
-- is exactly the four calls below, in this order. So this block, like the
-- table above, records what production already does rather than changing it —
-- `cron.schedule` on an existing jobname replaces it with the same thing.
select cron.unschedule('log-retention-nightly')
 where exists (select 1 from cron.job where jobname = 'log-retention-nightly');

select cron.schedule(
  'log-retention-nightly',
  '40 3 * * *',
  $$
    select public.prune_app_error_log(30),
           public.prune_ai_call_log(90),
           public.prune_scheduled_run_log(90),
           public.prune_security_audit_log(400);
  $$
);
