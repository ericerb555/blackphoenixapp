/**
 * The wrapper every scheduled job goes through, and the four ways it could
 * quietly lie.
 *
 * `scheduledLedger.ts` imports `npm:@supabase/supabase-js` and reads
 * `Deno.env`, so it cannot be imported here. Asserted against the source, the
 * way this repo's other server-shape tests are — which is the right level
 * anyway: every property below is a property of the CONTROL FLOW, and a
 * regression in any of them is silent in production.
 *
 * Each one was a real possibility while this was being written:
 *
 *   1. a job that returns normally with no verdict reads as failed
 *   2. a job that fails without throwing reads as healthy  <- the Exchange
 *   3. a thrown error is recorded but swallowed, so the route answers 200
 *   4. the ledger's own failure takes the job down with it
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';

const src = readFileSync('supabase/functions/server/scheduledLedger.ts', 'utf8');

/** The body of `recordedCronRun`, so these assertions cannot pass on some other function. */
const wrapper = (() => {
  const start = src.indexOf('export async function recordedCronRun');
  assert.ok(start > 0, 'recordedCronRun has gone');
  /* To the next top-level export, or the end. */
  const next = src.indexOf('\nexport ', start + 10);
  return src.slice(start, next === -1 ? undefined : next);
})();

test('a run that returns normally and declares no verdict is a success', () => {
  /* The default has to be success. If it were failure, converting a job would
     make a working job look broken, and nobody would convert the next one. */
  assert.match(wrapper, /verdict \? verdict\(result\) : true/);
});

test('a job that fails WITHOUT throwing is recorded as failed', () => {
  /* The Exchange returns { ok: false } rather than throwing. This is the
     property that makes the whole subsystem worth having: without it the one
     job it was built to catch reports healthy every hour. */
  assert.match(wrapper, /answer === true.*run\.ok/s);
  assert.match(wrapper, /else \{\s*await run\.failed\(/s);
});

test('the failure reason is carried through, not reduced to a boolean', () => {
  /* `error` is the column the feed shows. A verdict that returned only
     true/false would record "it failed" and throw away why. */
  assert.match(wrapper, /typeof answer === 'string'/);
  assert.match(wrapper, /answer\.trim\(\)/, 'a blank reason must fall back, not be stored as empty');
});

test('a thrown error is recorded AND re-thrown', () => {
  /* Recording must not swallow. If the throw were dropped the route would
     answer 200 on a failed tick, and the caller — including a human pressing
     the button — would be told it worked. */
  assert.match(wrapper, /catch \(err\) \{\s*await run\.failed\(err\);\s*throw err;/s);
});

test('a broken describe() cannot fail a run that worked', () => {
  /* The work already happened. A summary is decoration on the record of it,
     and must never be able to turn a good run into a bad row. */
  assert.match(wrapper, /summary = describe\?\.\(result\)/);
  const describeBlock = wrapper.slice(wrapper.indexOf('summary = describe'));
  assert.match(describeBlock.slice(0, 400), /catch \(e: any\) \{[\s\S]{0,200}console\.log/);
});

test('a broken verdict() does NOT read as success', () => {
  /* The opposite default from describe(), deliberately. An unanswerable
     question about health is closer to a fault than to a pass, and silently
     passing would hide exactly the jobs whose state is hardest to determine. */
  const verdictCatch = wrapper.slice(wrapper.indexOf('verdict ? verdict(result)'));
  assert.match(verdictCatch.slice(0, 500), /answer = 'the health check/);
  assert.doesNotMatch(verdictCatch.slice(0, 500), /answer = true;/);
});

test('nothing in the ledger throws at the job', () => {
  /* A watcher that can break the thing it watches is worse than no watcher.
     Every exported function swallows its own failure and says so on the
     console; only the WORK's error is ever re-thrown. */
  assert.match(src, /NOTHING HERE THROWS/);
  const thrown = [...src.matchAll(/^\s*throw /gm)].map((m) => m[0].trim());
  assert.deepEqual(thrown, ['throw'], 'the only throw must be the re-throw of the job\u2019s own error');
});

test('the wrapper is documented as going AFTER the authorisation check', () => {
  /* These routes are reachable without a session and guard themselves with a
     shared secret. Opening the row first would write a run for every rejected
     probe, and a 403 would be recorded as this job failing. */
  /* The doc block above the function, which `wrapper` deliberately excludes. */
  const doc = src.slice(0, src.indexOf('export async function recordedCronRun'));
  const block = doc.slice(doc.lastIndexOf('/**'));
  assert.match(block, /AFTER THE AUTHORISATION CHECK, NEVER BEFORE/);
  assert.match(block, /403 would be recorded as/);
});

/* ── the declaration must match the wiring ────────────────────────────────── */

/**
 * `writesLedger: true` is a CLAIM, and an unchecked claim is the worst of the
 * three states.
 *
 * `false` is honest ignorance and reports as `unmonitored`. `true` with the
 * wiring in place is the goal. `true` with no wiring is a lie that reads as a
 * fault for ever — `never-run` — which would be read as "the deploy has not
 * landed" and waited out indefinitely.
 *
 * So every job declaring that it reports must have a `recordedCronRun` call
 * naming it, somewhere in the server source.
 */
test('every job declaring writesLedger is actually recorded somewhere', () => {
  const registry = readFileSync('supabase/functions/server/scheduledRegistry.ts', 'utf8');

  /* Read the declarations out of the registry rather than restating them, so a
     job added later is covered without this test being touched. */
  const declared = [...registry.matchAll(/job:\s*'([^']+)'[\s\S]*?writesLedger:\s*(true|false)/g)]
    .map((m) => ({ job: m[1], writes: m[2] === 'true' }));
  assert.ok(declared.length >= 11, `only parsed ${declared.length} jobs out of the registry`);

  /*
   * TWO LEGITIMATE WAYS TO BE RECORDED, and the test has to know both or it
   * reports a working job as unwired.
   *
   *   the nine HTTP jobs   `recordedCronRun("<job>")` in the server source
   *   the two SQL jobs     a wrapper function in a migration, because they
   *                        never reach the server at all
   *
   * What is NOT acceptable is a job claiming `writesLedger: true` with neither
   * — that reports `never-run` for ever, which reads as "the deploy has not
   * landed" and gets waited out indefinitely.
   */
  const dir = 'supabase/functions/server';
  /* Each file searched on its own rather than concatenated: joining them can
     make a match out of the end of one file and the start of the next. */
  const serverFiles = readdirSync(dir)
    .filter((f) => f.endsWith('.ts') || f.endsWith('.tsx'))
    .map((f) => readFileSync(`${dir}/${f}`, 'utf8'));

  const migDir = 'supabase/migrations';
  const migrationFiles = readdirSync(migDir)
    .filter((f) => f.endsWith('.sql'))
    .map((f) => readFileSync(`${migDir}/${f}`, 'utf8'));

  /* Index arithmetic rather than a regex, because the name is often on the
     line after the call:
         await recordedCronRun(
           "store-cron-tick",
     so a same-line match would report four of these as unwired. */
  const recordsJob = (src: string, job: string): boolean => {
    let i = src.indexOf('recordedCronRun(');
    while (i !== -1) {
      const near = src.slice(i, i + 120);
      if (near.includes(`"${job}"`) || near.includes(`'${job}'`)) return true;
      i = src.indexOf('recordedCronRun(', i + 1);
    }
    return false;
  };

  /* A SQL wrapper proves itself by opening a row for the job by name. */
  const sqlRecordsJob = (src: string, job: string): boolean => {
    let i = src.indexOf('scheduled_run_begin(');
    while (i !== -1) {
      const near = src.slice(i, i + 80);
      if (near.includes(`'${job}'`)) return true;
      i = src.indexOf('scheduled_run_begin(', i + 1);
    }
    return false;
  };

  for (const { job, writes } of declared) {
    const viaServer = serverFiles.some((src) => recordsJob(src, job));
    const viaSql = migrationFiles.some((src) => sqlRecordsJob(src, job));
    if (writes) {
      assert.ok(
        viaServer || viaSql,
        `${job} declares writesLedger: true but nothing records it — no recordedCronRun call and no SQL wrapper`,
      );
    } else {
      assert.ok(
        !viaServer && !viaSql,
        `${job} is wired to the ledger but still declares writesLedger: false`,
      );
    }
  }
});

test('the in-database wrappers do not re-raise, because that would erase the row', () => {
  /*
   * THE OPPOSITE OF THE TYPESCRIPT SIDE, and the reason is transactional.
   *
   * `recordedCronRun` re-throws so the HTTP response stays honest. pg_cron
   * runs each job in ONE transaction, so a wrapper that raised would roll back
   * the very row recording the failure — a perfectly invisible failure, which
   * is the fault this whole subsystem exists to end.
   *
   * Asserted because the missing `raise` looks exactly like an oversight and
   * somebody will eventually "fix" it.
   */
  const mig = readFileSync(
    'supabase/migrations/20261206220000_in_database_jobs_write_the_ledger.sql', 'utf8');

  /* Both wrappers catch and record. */
  const handlers = [...mig.matchAll(/exception when others then/g)];
  assert.equal(handlers.length, 2, 'both in-database jobs catch their own failure');

  /* And neither re-raises anywhere in the file. */
  assert.doesNotMatch(mig, /^\s*raise\s*;/m, 'a bare `raise` would roll back the ledger row');

  /* The reasoning is written down, not just implemented. */
  assert.match(mig, /DO NOT RE-RAISE/);
  assert.match(mig, /roll back/);
});


/* ── a person pressing a button must not answer for the clock ─────────────── */

/**
 * Two of these jobs can be run by hand as well as by the scheduler:
 * `exchange-upkeep` from its control page, and
 * `compliance-expiry-reminders` by any administrator.
 *
 * `reconcile()` asks "has this job succeeded inside its patience window" and
 * the needs-you feed answers from it. So a ledger row written because somebody
 * pressed a button marks the job healthy — and a schedule that had stopped
 * firing would look alive for exactly as long as anybody kept pressing. The
 * watcher would be reporting green about something it was not watching.
 *
 * exchangeUpkeepRoutes already had the idea, for its own private log: "a
 * person pressing the button looks exactly like a clock that is working."
 */
test('exchange-upkeep records only the scheduled run, not a hand run', () => {
  const src = readFileSync('supabase/functions/server/exchangeUpkeepRoutes.tsx', 'utf8');

  /* The guard, before the wrapper is reached at all. */
  assert.match(src, /if \(reason !== SCHEDULED_REASON\) return runUpkeepInner\(reason\);/);

  /* One constant, used by the cron caller and the guard — a second spelling
     would silently stop the ledger recording anything. */
  assert.match(src, /const SCHEDULED_REASON = "scheduled";/);
  assert.match(src, /runUpkeep\(SCHEDULED_REASON\)/);

  /* And the hand paths still pass something else, so the guard has work to do. */
  assert.match(src, /runUpkeep\("by hand"\)/);
  assert.match(src, /runUpkeep\("control page"\)/);

  /* The by-hand routes must not have grown their own recordedCronRun call. */
  const calls = src.split('recordedCronRun(').length - 1;
  assert.equal(calls, 1, 'exactly one place records this job');
});

test('compliance reminders record only the scheduled run', () => {
  const src = readFileSync('supabase/functions/server/index.tsx', 'utf8');
  /* The HANDLER, not the first mention of the path — it is also named in the
     auth-tier list far above, and slicing from there reads the wrong code. */
  const start = src.indexOf("app.post('/make-server-3eae23a6/compliance/run-reminders'");
  assert.ok(start > 0, 'the route has gone');
  const route = src.slice(start, start + 8000);

  /* The scheduler is told apart from the administrator, and the recording
     branches on it rather than on anything in the request body. */
  assert.match(route, /const bySchedule = Boolean\(secret && offered === secret\)/);
  assert.match(route, /bySchedule[\s\S]{0,200}recordedCronRun\(\s*'compliance-expiry-reminders'/);
  /* The work itself is the same either way — only the recording differs. */
  assert.match(route, /: await runReminders\(\)/);
});
