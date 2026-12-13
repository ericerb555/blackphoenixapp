/**
 * A deposit makes the job active, and the office can put a crew on it.
 *
 * Eric, 2026-12-01: *"micheals needs to got active si when we get a deposite
 * where can i go to assign them to employees?"*
 *
 * TWO FAULTS THAT LOOKED LIKE ONE
 *
 * The dashboard's "Active jobs" counts WORK REQUESTS whose status is assigned,
 * in-progress or approved. Nothing in the payment path touched that status, so
 * a $17,000 deposit left Michael's job at `pending` and the figure read 1 when
 * it should have read 2 — everything else about that payment was recorded
 * perfectly, which is what made it hard to see.
 *
 * And there was nowhere to put a crew. `/schedule/appointments` takes a single
 * `employeeId` and does not check availability at all, so three people on one
 * morning meant three bookings, any of which could double-book somebody.
 *
 * WHAT THESE TESTS HOLD
 *
 *   1. a deposit moves the job forward, and only forward
 *   2. the work request is the job — the `job:` stub is never a second answer
 *   3. a crew is one appointment per person, so the diary stays per-person
 *   4. everybody is checked before anybody is booked
 *   5. neither can fail a settled payment
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

const root = join(import.meta.dirname, '..');
const read = (p: string) => readFileSync(join(root, p), 'utf8').split('\r\n').join('\n');
const strip = (c: string) => c.replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '');

const server = strip(read('supabase/functions/server/index.tsx'));
/**
 * THE ACTIVATION, which now starts one function earlier.
 *
 * `markJobActiveFromDeposit` used to hold the forward-only rule, the status it
 * lands on and the `persistWorkRequest` call in its own body. On 2026-12-02 a
 * junk deposit needed to do the same thing — Eric: "lets make number 3 real" —
 * so the rule was extracted to `advanceJobToActive` and BOTH deposits call it.
 *
 * This slice therefore starts at the shared function and runs through the
 * quote path that calls it, which is the same ground it covered before. The
 * alternative was asserting against `markJobActiveFromDeposit` alone, which
 * would now pass or fail on where the code lives rather than on what it does
 * — and the note below about asserting both halves makes exactly that point.
 */
/*
 * AND ON 2026-12-13 THE SHARED RULE MOVED AGAIN, to `jobActivation.ts`, so a
 * third trigger could reach it: attaching hours to a quoted job activates it,
 * and `time-tracking.tsx` cannot import from `index.tsx` without a cycle.
 *
 * The slice is therefore the module plus the quote path in index.tsx that
 * calls it — exactly the ground it covered when both halves lived in one file.
 * The note above says it: this must fail on what the code DOES, not on where
 * it lives.
 */
const activation = strip(read('supabase/functions/server/jobActivation.ts'));
const activate = activation + '\n' + server.slice(
  server.indexOf('async function markJobActiveFromDeposit('),
  server.indexOf('async function inviteToCustomerPortal(') > server.indexOf('async function markJobActiveFromDeposit(')
    ? server.indexOf('async function inviteToCustomerPortal(')
    : server.indexOf('async function invitePayerToPortal('),
);
const crew = server.slice(
  server.indexOf("app.post('/make-server-3eae23a6/work-requests/:id/crew'"),
  server.indexOf("app.post('/make-server-3eae23a6/schedule/appointments'"),
);

/* ── the deposit moves the job ───────────────────────────────────────────── */

test('a paid deposit makes the job active', () => {
  assert.ok(activate.length > 500, 'the activation is not there');
  assert.match(activate, /status: 'approved'/, 'the job is not advanced');
  assert.match(activate, /depositPaidAt/);
  assert.match(activate, /activatedBy: 'deposit'/, 'nothing records why it moved');

  /* It must reach the record the dashboard actually counts. */
  assert.match(activate, /persistWorkRequest\(/, 'the work request is not what gets written');
});

test('it goes forward only — a second draw cannot drag a job backwards', () => {
  /*
   * The rule moved from a literal here to a named list, because a second
   * trigger now shares it — the office accepting a job by hand. Asserting the
   * literal would pass while the two triggers disagreed, so this asserts both
   * halves: that the list says the right thing, and that the deposit path
   * reads it rather than keeping a copy of it.
   */
  assert.match(
    activation,
    /export const ACTIVE_OR_LATER = \['approved', 'assigned', 'in-progress', 'completed', 'closed'\];/,
    'the list of what counts as already-active is not what it was',
  );
  /* And index.tsx reads it from there rather than keeping its own. */
  assert.match(server, /import \{ ACTIVE_OR_LATER, advanceJobToActive \} from "\.\/jobActivation\.ts"/);
  assert.doesNotMatch(server, /const ACTIVE_OR_LATER = \[/, 'the list is written out twice again');
  assert.match(
    activate,
    /ACTIVE_OR_LATER\.includes\(status\)/,
    'a job already underway could be pulled back to approved by another payment',
  );
});

/* ── the office accepting it by hand ─────────────────────────────────────── */

test('the office can accept a job with no Stripe deposit behind it', () => {
  const accept = server.slice(
    server.indexOf("app.post('/make-server-3eae23a6/work-requests/:id/activate'"),
    server.indexOf("app.post('/make-server-3eae23a6/payments/confirm'"),
  );
  assert.ok(accept.length > 500, 'the activate route is not there');

  /* Same transition, same forward-only rule, read from the same list. */
  assert.match(accept, /ACTIVE_OR_LATER\.includes\(status\)/, 'the manual path is not forward-only');
  assert.match(accept, /status: 'approved'/, 'it does not advance the job');
  assert.match(accept, /persistWorkRequest\(/, 'it does not write the record the dashboard counts');

  /* Administrators only: activating a job commits crew time. */
  assert.match(accept, /Administrator access is required/, 'an employee could activate a job');

  /* And it records who and why, which is what gets asked later. */
  assert.match(accept, /activatedBy: 'office'/, 'nothing records why it moved');
  assert.match(accept, /activatedByEmail/, 'nothing records who moved it');
});

test('the work request is the job, and the stub is never a second answer', () => {
  /* The stub is stamped for provenance and never given a status of its own. */
  assert.match(activate, /job:\$\{jobId\}/, 'the stub is not stamped at all');
  assert.ok(
    !/job:\$\{jobId\}`, \{[^}]*status:/.test(activate),
    'giving the stub a status would be two answers to "is this job active"',
  );
});

test('activation cannot fail a settled payment', () => {
  const confirm = server.slice(server.indexOf("app.post('/make-server-3eae23a6/payments/confirm'"));
  const window = confirm.slice(0, 5000);
  assert.match(window, /jobActivated = await markJobActiveFromDeposit\(payment\)/);
  assert.match(window, /try \{\s*jobActivated/, 'the call is not wrapped');
  /* And it runs before the invite: the work matters before the login does. */
  assert.ok(
    window.indexOf('markJobActiveFromDeposit') < window.indexOf('invitePayerToPortal'),
    'the invite runs before the job is activated',
  );
});

/* ── the crew ────────────────────────────────────────────────────────────── */

test('a crew is one appointment per person, booked in one action', () => {
  assert.ok(crew.length > 800, 'the crew route is not there');
  assert.match(crew, /for \(const person of going\)/, 'the appointments are not written per person');
  assert.match(crew, /crewBookingId/, 'nothing ties the rows together as one booking');
  assert.match(crew, /crewSize: going\.length/);

  /*
   * NOT one row with a list of names. `availabilityOn` and every diary screen
   * read per-person appointments, so a single row would break "who is working
   * on Thursday" — the question the crew actually asks.
   */
  assert.ok(
    !/employeeIds: employeeIds/.test(crew),
    'an appointment carrying the whole list would be invisible to the per-person diary',
  );
});

test('everybody is checked before anybody is booked', () => {
  const checkAt = crew.indexOf('availabilityOn(');
  const writeAt = crew.indexOf('kv.set(appointmentKey');
  assert.ok(checkAt > 0 && writeAt > 0, 'one of the two steps is missing');
  assert.ok(checkAt < writeAt, 'appointments are written before availability is checked');

  /* All or nothing, and it names who. */
  assert.match(crew, /cannot work that day/);
  assert.match(crew, /has \$\{verdict\.hoursFree\}h free/);
  assert.match(crew, /not on the roster/);
});

test('the crew booking uses the one availability rule, not a fourth copy', () => {
  assert.match(server, /import \{ availabilityOn \} from "\.\/availability\.ts"/);
  const trash = read('supabase/functions/server/trash-estimator.tsx');
  assert.match(trash, /import \{ availabilityOn \} from "\.\/availability\.ts"/,
    'the junk booking should be reading the same module');
});

test('booking a crew is what sets in-progress, and it is staff only', () => {
  assert.match(crew, /status: 'in-progress'/, 'the job does not move when somebody is actually due');
  assert.match(crew, /crewAssignedAt/);
  assert.match(crew, /if \(!admin\)/, 'anybody signed in could book the crew');
});

test('the office has somewhere to do it', () => {
  const pipeline = read('src/app/pages/UnifiedProjectPipeline.tsx');
  assert.match(pipeline, /work-requests\/\$\{encodeURIComponent\(workRequestId\)\}\/crew/, 'the screen cannot book a crew');
  assert.match(pipeline, /time-tracking\/employees/, 'there is no roster to pick from');
  assert.match(pipeline, /Who is going/, 'the block has no heading a human would recognise');
  assert.match(pipeline, /setCrewRefresh/, 'the list would still show the old status after booking');
});
