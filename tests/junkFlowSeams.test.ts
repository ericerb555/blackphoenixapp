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
  /* Seams 3 and 4 are money and policy decisions, and the plan has to say so
     rather than leaving a later session to assume they were missed. */
  assert.match(plan, /Left for Eric to decide, not fixed here/);
});
