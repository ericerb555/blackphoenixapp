/**
 * The junk removal flow, where its pieces join.
 *
 * Eric, 2026-12-02: "well plan the rebuild and do it" — after a day of
 * patching this flow one piece at a time. The plan is
 * `tasks/junk-removal-flow-rebuild.md`; these are the two seams it fixed.
 *
 * SOURCE-READING TESTS, deliberately. Both faults were a field that was never
 * written and a record that was never created — neither is visible from a pure
 * function, and both are invisible in a passing unit test. The thing worth
 * asserting is that the wiring exists at all, which is the same reason
 * `dashboardPanelsAreOnScreen` reads source: today's lesson, twice over, is
 * that code can be correct and unreachable.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const estimator = readFileSync('supabase/functions/server/trash-estimator.tsx', 'utf8')
  .split('\r\n').join('\n');

/* The conversion, from the start of the helper to its closing brace. */
const convert = (() => {
  const from = estimator.indexOf('async function openJobForEstimate');
  assert.ok(from > 0, 'openJobForEstimate is gone — re-read this file');
  return estimator.slice(from, estimator.indexOf('\n}\n', from));
})();

/* ── seam 1: the job has to be where Eric works ──────────────────────────── */

test('CONVERTING WRITES THE PIPELINE RECORD, not just the work request', () => {
  /*
   * The board and the quote editor both read `pipeline_<workRequestId>`. On
   * the ordinary intake path that record is written by `autoDraftQuote`, which
   * runs off POST /work-requests — and this path calls persistWorkRequest
   * directly, so it never ran. The job existed and was on neither screen.
   */
  assert.match(convert, /kv\.set\(`pipeline_\$\{wrId\}`/,
    'the conversion must create the record the editor reads');
  assert.match(convert, /pipelineItemFrom\(record, draft, existing, now\)/,
    'built from the draft we already hold, through the shared builder');
});

test('IT READS THE EXISTING ITEM FIRST, so a second ask cannot undo work', () => {
  /*
   * `pipelineItemFrom` enforces `quoteIsSomebodysWork` — a quote somebody has
   * touched wins over a draft. That rule only works if the caller hands it the
   * existing item; passing null would hand it an empty slot every time and let
   * a repeat confirmation stand on an edit.
   */
  assert.match(convert, /const existing = \(await kv\.get\(`pipeline_\$\{wrId\}`\)/);
});

test('it still writes the draft, which is what keeps the photo price', () => {
  assert.match(convert, /kv\.set\(`quote_draft:\$\{wrId\}`, draft\)/);
  /*
   * And it does NOT re-estimate. `quoteDraftFor` returns this cached draft
   * without spending a takeoff, which is the whole reason the conversion
   * writes it rather than letting the generator run.
   *
   * Matched on CALL syntax, not on the words: the first version of this
   * assertion searched for "quote-generator" and failed on the comment three
   * lines above it explaining why that call must not be here.
   */
  for (const call of ['runEstimator(', 'quoteDraftFor(', 'autoDraftQuote(', 'beginAiCall(']) {
    assert.ok(!convert.includes(call),
      `the photo price is the price — ${call} would produce a different number`);
  }
});

test('the work request goes through the single writer', () => {
  assert.match(convert, /await persistWorkRequest\(record\)/,
    'so wr:, wr_index, all_work_requests and the table all move together');
});

/* ── seam 2: a booked crew has to be able to clock on ────────────────────── */

test('THE SLOT APPOINTMENT CARRIES THE JOB ID', () => {
  /*
   * `bookedJobIds` reads `a.workRequestId || a.estimateId`. With only an
   * estimate id on the appointment, the crew's booked set held an estimate id,
   * punch-in validated the JOB id against it, and the answer was "That job is
   * not yours to clock on to" — to somebody standing at the address they were
   * booked to.
   */
  const apt = estimator.slice(
    estimator.indexOf('const appointment = {'),
    estimator.indexOf('await kv.set(`appointment:'),
  );
  assert.ok(apt.length > 0, 'the slot appointment is gone — re-read this file');
  assert.match(apt, /estimateId: record\.id/, 'the estimate link stays');
  assert.match(apt, /workRequestId: String\(record\.workRequestId\)\.trim\(\)/,
    'and the job link is what punch-in checks');
});

test('an older estimate with no job leaves the field out rather than guessing', () => {
  /*
   * Spreading a conditional rather than writing an empty string: the fallback
   * to `estimateId` is then the same behaviour as before — wrong in the same
   * old way rather than newly wrong, and an empty `workRequestId` would beat
   * the fallback and match nothing at all.
   */
  const apt = estimator.slice(
    estimator.indexOf('const appointment = {'),
    estimator.indexOf('await kv.set(`appointment:'),
  );
  assert.match(apt, /\.\.\.\(String\(record\.workRequestId \|\| ""\)\.trim\(\)/);
});

/* ── and the plan itself, because a rebuild with no record of why is a patch ─ */

test('the plan names all four seams and says which were left', () => {
  const plan = readFileSync('tasks/junk-removal-flow-rebuild.md', 'utf8');
  for (const seam of [
    'The job is invisible where Eric works',
    'A booked junk job cannot be clocked on to',
    'A paid junk deposit does not make the job active',
    'Two schedules that do not know about each other',
  ]) {
    assert.ok(plan.includes(seam), `the plan should name: ${seam}`);
  }
  /*
   * And all four are done. Seams 3 and 4 were written down first as Eric's
   * call — a money decision and a policy one — then asked for and built:
   * "lets make number 3 real and 4 needs intergration".
   */
  assert.equal((plan.match(/\*\*DONE\.\*\*/g) || []).length, 2,
    'seams 3 and 4 should each be marked done');
  assert.match(plan, /All four, with tests/);
});

test('THE QUOTE DEPOSIT DELEGATES TOO — one copy, not a new second one', () => {
  /*
   * Extracting a shared rule and leaving the original body in place adds a
   * copy rather than removing one. This asserts the quote path actually calls
   * it: the forward-only check and the status it lands on must not appear in
   * `markJobActiveFromDeposit` any more.
   */
  const quotePath = server.slice(
    server.indexOf('async function markJobActiveFromDeposit('),
    server.indexOf('/* Provenance on the stub'),
  );
  assert.match(quotePath, /await advanceJobToActive\(workRequestId, \{/,
    'the quote deposit has to call the shared rule');
  assert.ok(!quotePath.includes('ACTIVE_OR_LATER.includes(status)'),
    'the forward-only check should live in one place only');
  assert.ok(!quotePath.includes("status: 'approved'"),
    'and so should the status it lands on');
});

/* ── seam 3: the deposit has to make the job real ────────────────────────── */

const server = readFileSync('supabase/functions/server/index.tsx', 'utf8')
  .split('\r\n').join('\n');

/** The junk settle, from the function to its closing brace. */
const settle = (() => {
  const from = server.indexOf('async function settleJunkDeposit');
  assert.ok(from > 0, 'settleJunkDeposit is gone — re-read this file');
  return server.slice(from, server.indexOf('\n}\n', from));
})();

test('A PAID JUNK DEPOSIT MAKES THE JOB ACTIVE', () => {
  /*
   * junkDeposit.ts is keyed entirely on the estimate, so a paid deposit
   * marked the estimate and left the job `pending` — money in, and a job
   * nobody could put a crew on, while the construction side has activated on
   * deposit since 2026-12-01.
   */
  assert.match(settle, /advanceJobToActive\(junkJobId, \{/,
    'the junk settle must advance the job');
  assert.match(settle, /activatedBy: 'junk-deposit'/, 'and record why it moved');
});

test('IT USES THE SHARED RULE, not a second answer to "is this job active"', () => {
  /*
   * The note on the activation is emphatic that there must be one answer.
   * Both deposits resolve their job differently — a quote deposit through
   * payment.quoteId, a junk deposit through estimate.workRequestId — and
   * that is the only difference allowed between them.
   */
  /* It lives in `jobActivation.ts` since 2026-12-13 — moved so that attaching
     hours to a quoted job can use the same rule. Still one answer, still
     extracted rather than copied, which is what this asserts. */
  const shared = readFileSync('supabase/functions/server/jobActivation.ts', 'utf8');
  assert.match(shared, /export async function advanceJobToActive\(/,
    'the forward-only rule has to be extracted, not copied');
  assert.doesNotMatch(server, /async function advanceJobToActive\(/,
    'index.tsx kept a copy of the activation');
  assert.match(shared, /ACTIVE_OR_LATER\.includes\(status\)/, 'forward only');
  assert.match(shared, /status: 'approved'/, 'approved, not in-progress');
  assert.match(shared, /persistWorkRequest\(/,
    'through the single writer, so the record the dashboard counts changes');
});

test('an estimate with no job behind it says so rather than passing over it', () => {
  /* Priced before the conversion existed. The deposit is real and somebody
     has to open the work by hand, so it is logged rather than ignored. */
  assert.match(settle, /no job attached/);
});

test('the money is recorded whether or not the job advances', () => {
  /*
   * Order matters: the estimate is stamped before the activation is
   * attempted, so a failure leaves a paid deposit on a pending job — visible
   * — rather than losing the payment.
   */
  const stampAt = settle.indexOf('await kv.set(`estimate:${estimate.id}`, stamped.record)');
  const activateAt = settle.indexOf('advanceJobToActive(junkJobId');
  assert.ok(stampAt > 0 && activateAt > stampAt,
    'the estimate must be stamped before the job is advanced');
});

/* ── seam 4: one answer to "when are you coming" ─────────────────────────── */

test('BOOKING A CREW UPDATES THE ESTIMATE THE CUSTOMER READS', () => {
  /*
   * A junk job can be scheduled twice: the customer picks a slot on their
   * estimate, and the office books a crew. Nothing connected them, so moving
   * a crew left the customer looking at the slot they chose last week.
   */
  const crew = server.slice(server.indexOf("app.post('/make-server-3eae23a6/work-requests/:id/crew'"));
  assert.match(crew, /const fromEstimate = String\(wr\.estimateId \|\| \x27\x27\)\.trim\(\)/,
    'the crew booking has to notice the job came from an estimate');
  assert.match(crew, /setBy: 'office-crew-booking'/,
    'and say who decided it, because "we were told another day" is the question');
});

test('THE OFFICE BOOKING WINS, and it copies one way only', () => {
  /*
   * A slot the customer picked is a preference; a crew with a named person
   * on a named day is a commitment somebody made. So the estimate follows
   * the appointments and never the other way round — nothing in the crew
   * route may read `scheduledFor` back out of the estimate to decide a day.
   */
  const crew = server.slice(server.indexOf("app.post('/make-server-3eae23a6/work-requests/:id/crew'"));
  const block = crew.slice(0, crew.indexOf("\n});"));
  assert.ok(!/const .*= est\?\.scheduledFor/.test(block),
    'the crew booking must not take its day from the estimate');
});

test('the earliest booked day is the one the customer is told', () => {
  /* A two-day job starts on the first of them, and that is the day somebody
     is waiting in for. */
  const crew = server.slice(server.indexOf("app.post('/make-server-3eae23a6/work-requests/:id/crew'"));
  assert.match(crew, /\.sort\(\(a: any, b: any\) => String\(a\.date/);
});

test('recording a day that has gone tells the customer nothing', () => {
  /* A day already worked is not a day to expect anybody. */
  const crew = server.slice(server.indexOf("app.post('/make-server-3eae23a6/work-requests/:id/crew'"));
  assert.match(crew, /if \(fromEstimate && made\.length && !recordingThePast\)/);
});
