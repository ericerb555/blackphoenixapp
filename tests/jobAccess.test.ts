/**
 * Who may put time or money against a job.
 *
 * Extracted from `time-tracking.tsx`, which decided it inline for clocking on
 * — and whose own comment warns against "a fourth copy" of a shared rule. The
 * receipts route needed the same answer, so the rule got a name instead of a
 * twin.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mayUseJob, jobRefusalFor, bookedJobIds } from '../supabase/functions/server/jobAccess.ts';

test('AN UNKNOWN JOB IS REFUSED, whoever is asking', () => {
  /* A bare id is not a job. Accepting one puts time and money on a key
     nothing ever reads. */
  assert.equal(mayUseJob({ jobExists: false, isAdmin: true }), false);
  assert.equal(mayUseJob({ jobExists: false, booked: true }), false);
  assert.equal(mayUseJob({ jobExists: false, assigned: true }), false);
  assert.match(jobRefusalFor({ jobExists: false }), /could not be found/i);
});

test('BOOKED ON IT IS THE ORDINARY CASE', () => {
  // What "add an employee to a job" creates.
  assert.equal(mayUseJob({ jobExists: true, booked: true }), true);
});

test('the office can always allocate', () => {
  assert.equal(mayUseJob({ jobExists: true, isAdmin: true }), true);
});

test('the older per-request assignment still counts', () => {
  /* Quotes raised before crew booking existed carry it, and those jobs are
     still live. */
  assert.equal(mayUseJob({ jobExists: true, assigned: true }), true);
});

test('BEING STAFF IS NOT ENOUGH — that is the point of the rule', () => {
  /*
   * Any employee passing a "is a member of staff" test could charge any job in
   * the company, which is how a cost lands on the wrong customer's invoice.
   */
  assert.equal(mayUseJob({ jobExists: true }), false);
  assert.equal(mayUseJob({ jobExists: true, isAdmin: false, booked: false, assigned: false }), false);
  assert.match(jobRefusalFor({ jobExists: true }), /ask the office/i);
});

test('a missing input is a refusal, not a crash', () => {
  assert.equal(mayUseJob(undefined as any), false);
  assert.equal(mayUseJob(null as any), false);
  assert.equal(mayUseJob({} as any), false);
  assert.match(jobRefusalFor(undefined as any), /could not be found/i);
});

/* ── reading the appointments ────────────────────────────────────────────── */

test('both field spellings are read, because both are in the data', () => {
  const ids = bookedJobIds([
    { workRequestId: 'wr_1' },
    { estimateId: 'wr_2' },
    { workRequestId: '', estimateId: 'wr_3' },
  ]);
  assert.deepEqual([...ids].sort(), ['wr_1', 'wr_2', 'wr_3']);
});

test('blanks and rubbish do not become a job id', () => {
  const ids = bookedJobIds([
    {}, null, undefined, 'nope', { workRequestId: '   ' }, { workRequestId: null },
  ]);
  assert.equal(ids.size, 0);
  assert.equal(bookedJobIds(null).size, 0);
  assert.equal(bookedJobIds('nope' as any).size, 0);
});

test('an id with stray whitespace still matches', () => {
  // Trimmed, because a space either side of an id is not a different job.
  assert.equal(bookedJobIds([{ workRequestId: ' wr_1 ' }]).has('wr_1'), true);
});
