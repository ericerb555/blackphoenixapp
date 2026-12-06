/**
 * The scheduled-work watcher, and the one mistake that would make it useless.
 *
 * The whole reason this registry exists is that `cron.job_run_details` said
 * `exchange-upkeep` had succeeded 541 times out of 541 while the job's own log
 * said it had failed 60 out of 60. A watcher that believed pg_cron would have
 * shown eleven green lights over a subsystem that had been dead since October.
 *
 * So the first test is that exact scenario, and it is the one to keep if
 * everything else here is ever thrown away.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  JOBS,
  reconcile,
  summarise,
  coverage,
  type RunFact,
} from '../supabase/functions/server/scheduledRegistry.ts';

const NOW = new Date('2026-12-06T14:30:00Z');
const hoursAgo = (h: number) => new Date(NOW.getTime() - h * 3_600_000).toISOString();

/** Hourly runs that all failed — the Exchange on the day this was written. */
const exchangeFailing: RunFact[] = Array.from({ length: 60 }, (_, i) => ({
  job: 'exchange-upkeep',
  outcome: 'error',
  started_at: hoursAgo(i),
  error: 'Overpass refused 521',
}));

test('a job pg_cron calls successful, whose own ledger says otherwise, reports as failing', () => {
  /* pg_cron's view is irrelevant here BY CONSTRUCTION: this function is only
     ever given the job's own rows. The test asserts the outcome that view
     would have hidden. */
  const r = reconcile(exchangeFailing, 72, NOW);
  const ex = r.jobs.find((j) => j.job === 'exchange-upkeep');

  assert.ok(ex, 'exchange-upkeep must be declared');
  assert.equal(ex.health, 'failing');
  assert.equal(ex.runs, 60);
  assert.equal(ex.failures, 60);
  assert.equal(ex.lastSuccess, null, 'not one success in the window');
  assert.equal(ex.consecutiveFailures, 60);
  assert.ok(r.failing.includes('exchange-upkeep'));
});

test('running-and-failing is told apart from not-running-at-all', () => {
  /* Different faults, different fixes: one is a broken dependency, the other
     is a schedule that has stopped. Collapsing them would send somebody to
     the wrong place. */
  const failing = reconcile(exchangeFailing, 72, NOW);
  assert.equal(failing.jobs.find((j) => j.job === 'exchange-upkeep')?.health, 'failing');
  assert.equal(failing.silent.includes('exchange-upkeep'), false);

  /* Same job, but it last ran well outside its 3-hour patience. */
  const stopped = reconcile(
    [{ job: 'exchange-upkeep', outcome: 'ok', started_at: hoursAgo(40) }],
    72, NOW,
  );
  assert.equal(stopped.jobs.find((j) => j.job === 'exchange-upkeep')?.health, 'silent');
  assert.equal(stopped.failing.includes('exchange-upkeep'), false);
});

test('a job never seen at all is its own state, not a failure', () => {
  /* Derived from the registry rather than listed, so converting the next job
     does not need this test edited — only the rule matters here. The counts
     themselves are pinned deliberately in the rollout test below. */
  const r = reconcile([], 72, NOW);
  assert.equal(r.failing.length, 0, 'never-run must not be reported as failing');
  assert.deepEqual(
    [...r.neverRun].sort(),
    JOBS.filter((j) => j.state === 'live' && j.writesLedger).map((j) => j.job).sort(),
    'only a job that promised to report can be guilty of not reporting',
  );
});

/* ── the rollout, and why ten green jobs must not turn red at once ──────── */

test('EVERY declared job now reports, by one route or the other', () => {
  /* Pinned deliberately. Nine report through `recordedCronRun` in the server;
     `query-perf-snapshot` and `log-retention-nightly` never reach the server
     and are wrapped in the database instead. `reconcile()` does not know or
     care which — a row is a row. If this figure drops, somebody un-wired a
     job rather than a flag drifting. */
  assert.equal(JOBS.filter((j) => j.writesLedger).length, 11);
  assert.equal(reconcile([], 72, NOW).unmonitored.length, 0);

  const c = coverage(reconcile([], 72, NOW));
  assert.equal(c.unmonitored, 0);
  assert.equal(c.reporting, 11);
  assert.equal(c.declared, 11);
});

test('a job that does NOT write the ledger is unmonitored, not broken', () => {
  /* THE FALSE-ALARM RULE, kept alive on a synthetic declaration now that no
     live job is in this state. The next job somebody adds will be, and its
     silence must not read as a fault: an unconverted job writes no rows, so it
     looks exactly like one that has stopped, and a feed that is wrong on its
     first day is a feed nobody opens again. */
  const declared = [
    {
      job: 'a-new-unwired-tick', label: 'Something added but not yet reporting',
      schedule: '*/5 * * * *', staleAfterHours: 1, owner: 'platform' as const,
      evidence: null, state: 'live' as const, writesLedger: false,
    },
  ];
  const r = reconcile([], 72, NOW, declared);

  assert.deepEqual(r.unmonitored, ['a-new-unwired-tick']);
  assert.equal(r.jobs[0].health, 'unmonitored');
  assert.equal(r.failing.length, 0);
  assert.equal(r.silent.length, 0);
  assert.equal(r.neverRun.length, 0);

  /* Not an alert. */
  assert.equal(summarise(r), null);

  /* But counted, so the gap reads as a gap rather than as silence. */
  const c = coverage(r);
  assert.equal(c.unmonitored, 1);
  assert.equal(c.reporting, 0);
  assert.match(String(c.line), /nothing is known about those/);
});

test('an unconverted job that starts reporting is judged like any other', () => {
  /* The declaration is a rollout note, not a licence. Once rows appear the
     normal rules apply, so a stale `writesLedger: false` cannot be used to
     keep a genuinely broken job off the list. */
  const r = reconcile([
    { job: 'store-watchdog', outcome: 'error', started_at: hoursAgo(0.2) },
  ], 24, NOW);
  const w = r.jobs.find((j) => j.job === 'store-watchdog');
  assert.equal(w?.health, 'failing', 'it reported, so it is judged');
  assert.equal(r.unmonitored.includes('store-watchdog'), false);
  assert.ok(r.failing.includes('store-watchdog'));
});

test('coverage says nothing once every live job reports', () => {
  /* The end state of step 7. The line must disappear rather than read
     "11 of 11", for the same reason summarise returns null on a quiet day. */
  const allReporting = JOBS.map((j) => ({
    job: j.job, outcome: 'ok', started_at: hoursAgo(0.1),
  }));
  const c = coverage(reconcile(allReporting, 24, NOW));
  assert.equal(c.line, null);
  assert.equal(c.unmonitored, 0);
  assert.equal(c.reporting, 11);
});

test('a healthy job inside its patience window is quiet', () => {
  const r = reconcile([
    { job: 'payments-reconcile-tick', outcome: 'ok', started_at: hoursAgo(0.1) },
  ], 24, NOW);
  const p = r.jobs.find((j) => j.job === 'payments-reconcile-tick');
  assert.equal(p?.health, 'ok');
  assert.equal(p?.consecutiveFailures, 0);
  assert.equal(r.failing.includes('payments-reconcile-tick'), false);
});

test('a recent success clears the consecutive-failure count', () => {
  /* Failing all night and recovering at breakfast is not an incident. */
  const r = reconcile([
    ...Array.from({ length: 8 }, (_, i) => ({
      job: 'store-watchdog', outcome: 'error', started_at: hoursAgo(i + 2),
    })),
    { job: 'store-watchdog', outcome: 'ok', started_at: hoursAgo(0.5) },
  ], 24, NOW);
  const w = r.jobs.find((j) => j.job === 'store-watchdog');
  assert.equal(w?.health, 'ok');
  assert.equal(w?.consecutiveFailures, 0, 'counted back from the newest run, not totalled');
  assert.equal(w?.failures, 8, 'the failures still happened and are still reported');
});

test('patience is per job, not one global number', () => {
  /* A nightly backup is not late at 00:01; a five-minute tick is late after an
     hour. Same elapsed time, different verdicts. */
  const fourHours = hoursAgo(4);
  const r = reconcile([
    { job: 'payments-reconcile-tick', outcome: 'ok', started_at: fourHours },
    { job: 'storage-backup-nightly', outcome: 'ok', started_at: fourHours },
  ], 48, NOW);
  assert.equal(r.jobs.find((j) => j.job === 'payments-reconcile-tick')?.health, 'silent');
  assert.equal(r.jobs.find((j) => j.job === 'storage-backup-nightly')?.health, 'ok');
});

test('work nobody declared shows up as drift', () => {
  const r = reconcile([
    { job: 'exchange-upkeep', outcome: 'ok', started_at: hoursAgo(0.2) },
    { job: 'some-new-tick', outcome: 'ok', started_at: hoursAgo(0.2) },
  ], 24, NOW);
  assert.deepEqual(r.undeclared, ['some-new-tick']);
});

test('every declared job is well formed', () => {
  const seen = new Set<string>();
  for (const j of JOBS) {
    assert.ok(j.job && !seen.has(j.job), `duplicate or empty job id: ${j.job}`);
    seen.add(j.job);
    assert.ok(j.label.length > 3, `${j.job} needs a real label`);
    assert.match(j.schedule, /^[\d*/,\-\s]+$/, `${j.job} schedule looks wrong: ${j.schedule}`);
    assert.ok(j.staleAfterHours > 0, `${j.job} needs positive patience`);
    assert.ok(['live', 'paused'].includes(j.state));
    assert.equal(typeof j.writesLedger, 'boolean', `${j.job} must declare whether it reports`);
  }
  assert.equal(JOBS.length, 11, 'eleven jobs were scheduled on 2026-12-06; update deliberately');
});

test('summarise says nothing when there is nothing to say', () => {
  /* Rendering "all is well" every time is how people stop reading a feed. */
  const healthy = reconcile(
    JOBS.map((j) => ({ job: j.job, outcome: 'ok', started_at: hoursAgo(0.1) })),
    24, NOW,
  );
  assert.equal(summarise(healthy), null);

  const broken = reconcile(exchangeFailing, 72, NOW);
  const line = summarise(broken);
  assert.match(String(line), /exchange-upkeep/);
  assert.match(String(line), /not succeeding/);
});

test('a paused job is a decision, not a fault', () => {
  const declared = [{
    job: 'paused-thing', label: 'Switched off on purpose', schedule: '0 * * * *',
    staleAfterHours: 2, owner: 'platform' as const, evidence: null, state: 'paused' as const,
    writesLedger: false,
  }];
  const r = reconcile([], 24, NOW, declared);
  assert.equal(r.jobs[0].health, 'paused');
  assert.equal(r.failing.length, 0);
  assert.equal(r.neverRun.length, 0);
  assert.equal(summarise(r), null);
});

/* ── the in-flight state the ledger opens with ──────────────────────────── */

test("a run that died mid-way stays 'running', and that reads as failing", () => {
  /* scheduledLedger opens a row with outcome 'running' BEFORE the work and
     completes it after. A job killed in between never completes its row — and
     reconcile must treat that as a failure, because a run that cannot report
     finishing is indistinguishable from one that did not finish. One write at
     the end would have lost the attempt entirely. */
  const r = reconcile([
    { job: 'store-watchdog', outcome: 'running', started_at: hoursAgo(5) },
  ], 24, NOW);
  const w = r.jobs.find((j) => j.job === 'store-watchdog');
  assert.equal(w?.runs, 1, 'the attempt is visible');
  assert.equal(w?.failures, 1, "'running' is not 'ok'");
  assert.equal(w?.lastSuccess, null);
  assert.ok(r.failing.includes('store-watchdog') || r.silent.includes('store-watchdog'));
});

test('an in-flight run does not mask a healthy job', () => {
  /* The brief window where a row says 'running' is harmless: patience is hours
     and jobs take seconds, so a recent success still governs. */
  const r = reconcile([
    { job: 'payments-reconcile-tick', outcome: 'ok', started_at: hoursAgo(0.2) },
    { job: 'payments-reconcile-tick', outcome: 'running', started_at: hoursAgo(0.01) },
  ], 24, NOW);
  const p = r.jobs.find((j) => j.job === 'payments-reconcile-tick');
  assert.equal(p?.health, 'ok', 'a success inside the window still governs');
  assert.equal(p?.consecutiveFailures, 1, 'but the open row is still counted honestly');
});

/* ── the first day, measured on the day it happened ───────────────────────── */

/**
 * 2026-12-06. The ledger went live at 20:09 and two jobs reported within three
 * minutes — the per-minute one and the five-minute one. The other seven were
 * on slower schedules: `storage-backup-nightly` at 07:23 and
 * `compliance-expiry-reminders` at noon would write nothing until the next
 * day.
 *
 * Reported as `never-run` they produced an item telling Eric to check whether
 * the server carrying them was deployed, which it demonstrably was — the two
 * fast jobs were writing rows through the same code. That is a false alarm of
 * the exact kind this subsystem exists to stop making.
 */
test('a job whose schedule has not come round since the ledger started is not late', () => {
  const startedWatching = hoursAgo(1);
  const r = reconcile(
    [{ job: 'on-call-escalation', outcome: 'ok', started_at: hoursAgo(0.02) }],
    72, NOW, undefined, startedWatching,
  );

  /* Patience of 26 hours, watching for 1: nothing is owed yet. */
  const backup = r.jobs.find((j) => j.job === 'storage-backup-nightly');
  assert.equal(backup?.health, 'not-yet-due');
  assert.ok(r.notYetDue.includes('storage-backup-nightly'));
  assert.equal(r.neverRun.includes('storage-backup-nightly'), false);

  /* And it is NOT an alert. */
  const line = String(summarise(r) ?? '');
  assert.equal(line.includes('storage-backup-nightly'), false);

  /* The one that did report is healthy, which is what proves the ledger works
     and is why the others deserve the benefit of the doubt at all. */
  assert.equal(r.jobs.find((j) => j.job === 'on-call-escalation')?.health, 'ok');
});

test('once its patience has elapsed since we started watching, silence IS a fault', () => {
  /* The grace is bounded by each job's own patience, not open-ended. Watching
     for 40 hours, a 26-hour job that has never reported has no excuse. */
  const r = reconcile([], 72, NOW, undefined, hoursAgo(40));
  assert.ok(r.neverRun.includes('storage-backup-nightly'), 'a nightly job is late after 40 hours');
  assert.ok(r.neverRun.includes('on-call-escalation'), 'a per-minute job much sooner');
  assert.equal(r.notYetDue.length, 0);
  assert.match(String(summarise(r)), /never seen/);
});

test('an EMPTY ledger gets no grace at all, which is the point', () => {
  /* Nothing has ever reported, so the ledger cannot show that reporting works.
     Most likely the server is not deployed — exactly what the feed should say.
     Granting grace here would hide a failed deploy for a day. */
  const r = reconcile([], 72, NOW, undefined, null);
  assert.equal(r.notYetDue.length, 0);
  assert.ok(r.neverRun.length > 0, 'a declared reporter with an empty ledger is a real question');
});

test('coverage explains the waiting ones without calling them broken', () => {
  const r = reconcile(
    [{ job: 'on-call-escalation', outcome: 'ok', started_at: hoursAgo(0.02) }],
    72, NOW, undefined, hoursAgo(1),
  );
  const c = coverage(r);
  assert.ok(c.notYetDue > 0);
  assert.match(String(c.line), /not late/);
  /* Every job reports now, so there is nothing unmonitored to mention — and
     "waiting for its first run" must not be described as "cannot report". */
  assert.equal(c.unmonitored, 0);
  assert.equal(String(c.line).includes('nothing is known about those'), false);
});
