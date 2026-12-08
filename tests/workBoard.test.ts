/**
 * The work board: a job nobody is going to has to be the first thing you see.
 *
 * Eric, 2026-12-01: *"why in micheals job not active jobs i need to add
 * employees"*, then *"we need to make a scheduling work page where i can see
 * all the jobs and all the employees"*.
 *
 * WHAT WENT WRONG, EXACTLY
 *
 * Michael's job was paid for, and `markJobActiveFromDeposit` moved `wr:` to
 * `approved` — which is what the dashboard's Active jobs counts. But the
 * pipeline keeps its own stage on `pipeline_<id>`, and that was still
 * `quote-sent`, so the board Eric works from showed the job as an unanswered
 * quote. Two records, two opinions.
 *
 * And no scheduling screen could show it either. `MasterScheduling` renders
 * BOOKINGS — the roster, the time off and the appointment ledger — so a job
 * with nobody on it appears nowhere. The one job that needed a crew was the
 * one job the scheduling screens could not display.
 *
 * WHAT THESE TESTS HOLD
 *
 *   1. a deposit moves the pipeline card as well as the work request
 *   2. "needs a crew" means active and nobody booked from this day on
 *   3. the board leads with those, and never hides a job behind a filter
 *   4. the availability rule is still read, not copied into a screen
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import {
  ACTIVE_JOB_STATUSES,
  appointmentsForJob,
  boardCustomer,
  boardJobView,
  boardLocation,
  boardOrder,
  boardTitle,
  dayBookings,
  jobNeedsCrew,
} from '../supabase/functions/server/scheduleBoard.ts';

const root = join(import.meta.dirname, '..');
const read = (p: string) => readFileSync(join(root, p), 'utf8').split('\r\n').join('\n');
const strip = (c: string) => c.replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '');

/* Michael's record, as the live store holds it. */
const michael = {
  id: 'wr_1795195448482_1wag8',
  project_name: 'Barn teardown',
  client_name: 'Michael Saverse',
  site_address: '14 Mill Street',
  city: 'Rochester',
  state: 'NH',
  serviceType: 'demolition',
  status: 'approved',
  priority_level: 'high',
  preferredDate: '2026-12-04',
};

/* ── the projection ──────────────────────────────────────────────────────── */

test('a job reads as a human would name it', () => {
  const job = boardJobView(michael);
  assert.equal(job.title, 'Barn teardown');
  assert.equal(job.customer, 'Michael Saverse');
  assert.equal(job.location, '14 Mill Street, Rochester, NH');
  assert.equal(job.active, true);
  assert.equal(job.closed, false);
});

test('a job with nothing filled in is still a job, not a blank row', () => {
  const job = boardJobView({ id: 'wr_abc123xyz', status: 'approved' });
  assert.match(job.title, /abc123xyz$|123xyz$/, 'a nameless job should still be identifiable');
  assert.equal(job.customer, '');
  assert.equal(job.location, '');
});

test('a bare state is not an address', () => {
  /* The same rule the estimator brief applies: a town is a place, a state is
     not. Both still render, because the crew reads whatever there is. */
  assert.equal(boardLocation({ state: 'NH' }), 'NH');
  assert.equal(boardLocation({ city: 'Rochester', state: 'NH' }), 'Rochester, NH');
  assert.equal(boardLocation({ site_address: '14 Mill Street' }), '14 Mill Street');
});

test('the dashboard and the board agree on what active means', () => {
  /* `markJobActiveFromDeposit` writes 'approved' and the dashboard counts
     assigned, in-progress and approved. If these drift, a job is active on one
     screen and not the other — which is the bug this board was built after. */
  assert.deepEqual(ACTIVE_JOB_STATUSES, ['approved', 'assigned', 'in-progress']);
});

/* ── needs a crew ────────────────────────────────────────────────────────── */

const appt = (over: any = {}) => ({
  id: 'a1', employeeId: 'e1', workRequestId: michael.id, date: '2026-12-04', time: '08:00', ...over,
});

test('an active job with nobody on it needs a crew', () => {
  const job = boardJobView(michael);
  assert.equal(jobNeedsCrew(job, [], '2026-12-01'), true);
});

test('a job booked for a later day does not', () => {
  const job = boardJobView(michael);
  assert.equal(jobNeedsCrew(job, [appt()], '2026-12-01'), false);
});

test('a job whose only crew was in the past needs one again', () => {
  /*
   * Either a second visit or a day that was missed. Both are work the office
   * has to see, and "it had somebody once" is not an answer.
   */
  const job = boardJobView(michael);
  assert.equal(jobNeedsCrew(job, [appt({ date: '2026-11-20' })], '2026-12-01'), true);
});

test('a cancelled booking is not a crew', () => {
  const job = boardJobView(michael);
  assert.equal(jobNeedsCrew(job, [appt({ status: 'cancelled' })], '2026-12-01'), true);
});

test('an unsold quote does not need a crew — it needs a price', () => {
  const job = boardJobView({ ...michael, status: 'pending' });
  assert.equal(jobNeedsCrew(job, [], '2026-12-01'), false);
  assert.equal(job.active, false);
});

test('appointments are matched by every id a booking might carry', () => {
  assert.equal(appointmentsForJob([appt()], michael.id).length, 1);
  assert.equal(appointmentsForJob([appt({ workRequestId: '', estimateId: michael.id })], michael.id).length, 1);
  assert.equal(appointmentsForJob([appt({ workRequestId: 'somebody-else' })], michael.id).length, 0);
  /* And never everything, when the job id is missing. */
  assert.equal(appointmentsForJob([appt()], '').length, 0);
});

test("one person's day is in the order it happens", () => {
  const rows = dayBookings(
    [appt({ id: 'b', time: '13:00' }), appt({ id: 'a', time: '08:00' }), appt({ id: 'c', date: '2026-12-05' })],
    'e1',
    '2026-12-04',
  );
  assert.deepEqual(rows.map((r: any) => r.id), ['a', 'b']);
});

/* ── the order ───────────────────────────────────────────────────────────── */

test('jobs with nobody on them sort above everything else', () => {
  const a = { needsCrew: false, job: boardJobView({ ...michael, id: 'wr_2', priority_level: 'urgent' }) };
  const b = { needsCrew: true, job: boardJobView({ ...michael, id: 'wr_1', priority_level: 'low' }) };
  assert.deepEqual([a, b].sort(boardOrder).map((r) => r.job.id), ['wr_1', 'wr_2']);
});

test('among those, a job the customer asked for a date on comes first', () => {
  const dated = { needsCrew: true, job: boardJobView({ ...michael, id: 'wr_dated', preferredDate: '2026-12-03' }) };
  const undated = { needsCrew: true, job: boardJobView({ ...michael, id: 'wr_undated', preferredDate: '' }) };
  assert.deepEqual([undated, dated].sort(boardOrder).map((r) => r.job.id), ['wr_dated', 'wr_undated']);
});

/* ── the wiring ──────────────────────────────────────────────────────────── */

/*
 * Both triggers move the card, and they share one rule.
 *
 * This used to assert the stage logic inside `markJobActiveFromDeposit`, which
 * pinned the behaviour to a location rather than to the guarantee — and the
 * guarantee was already broken next door. Eric, 2026-12-08: *"i accept it as a
 * job and it doesnt move from the quote editor why?"*. Measured on
 * `wr_1796390154070_75b6aa`: `wr:` said approved, the card still said
 * `quote-draft` with `quote.approvalStatus: pending`, because only the deposit
 * path had this code. So the rule moved into one function and this test now
 * checks that both callers reach it.
 */
test('both triggers advance the pipeline card, through one shared rule', () => {
  const server = strip(read('supabase/functions/server/index.tsx'));

  const advance = server.slice(
    server.indexOf('async function advancePipelineToApproved('),
    server.indexOf('async function markJobActiveFromDeposit('),
  );
  assert.ok(advance.length > 400, 'the shared rule is not there');
  assert.match(advance, /pipelineKey = `pipeline_/, 'the pipeline card is never touched');
  assert.match(advance, /kv\.set\(pipelineKey/);
  assert.match(advance, /stage: 'quote-approved'/);
  /* Forward only: a later draw must not drag a job back from contract. */
  assert.match(advance, /stageOrder\.indexOf/);
  assert.match(advance, /at < target/);
  /* And a card that does not exist is not invented. */
  assert.match(advance, /if \(!item\?\.id\) return false/);
  /* The field the quote editor reads — and never over a rejection. */
  assert.match(advance, /approvalStatus: 'approved'/);
  assert.match(advance, /approval !== 'rejected'/);

  /* The deposit reaches it. */
  const deposit = server.slice(
    server.indexOf('async function markJobActiveFromDeposit('),
    server.indexOf('async function invitePayerToPortal('),
  );
  assert.match(
    deposit,
    /advancePipelineToApproved\(workRequestId, now, 'deposit'/,
    'the deposit no longer moves the card',
  );

  /* And so does the office accepting it — on BOTH paths, so a job whose card
     is behind can be put right by pressing the button a second time. Without
     that, the early return is the trap the bug was found in. */
  const activate = server.slice(
    server.indexOf("app.post('/make-server-3eae23a6/work-requests/:id/activate'"),
    server.indexOf("app.post('/make-server-3eae23a6/payments/confirm'"),
  );
  const calls = activate.match(/advancePipelineToApproved\(wr\.id, now, 'office'/g) || [];
  assert.equal(calls.length, 2, 'the already-active path must catch the card up too');
});

test('the board is one request, and staff only', () => {
  const server = read('supabase/functions/server/index.tsx');
  const board = server.slice(
    server.indexOf("app.get('/make-server-3eae23a6/schedule/board'"),
    server.indexOf("app.post('/make-server-3eae23a6/work-requests/:id/crew'"),
  );
  assert.ok(board.length > 1000, 'the board route is not there');
  assert.match(board, /isAdminRequest\(c\)/, 'every customer and address in one answer, behind no check');
  /* All four stores, read together — that join is the whole point. */
  for (const prefix of ['time_employee:', 'appointment:', 'unavailability:']) {
    assert.ok(board.includes(prefix), `the board does not read ${prefix}`);
  }
  assert.match(board, /readWorkRequests\(\)/);
});

test('the board asks the one availability rule rather than guessing', () => {
  const server = read('supabase/functions/server/index.tsx');
  const board = server.slice(
    server.indexOf("app.get('/make-server-3eae23a6/schedule/board'"),
    server.indexOf("app.post('/make-server-3eae23a6/work-requests/:id/crew'"),
  );
  assert.match(board, /availabilityOn\(/);
  /* And the screen does not reimplement it — the fourth copy this codebase
     has a test against elsewhere. */
  const page = read('src/app/pages/WorkBoard.tsx');
  assert.ok(!/workingDays|blocksDay|hoursFree\s*=/.test(page), 'the page is working out availability for itself');
  assert.match(page, /schedule\/board\?date=/, 'the page is not reading the board endpoint');
});

test('the day is local, on both sides', () => {
  const server = read('supabase/functions/server/index.tsx');
  const board = server.slice(
    server.indexOf("app.get('/make-server-3eae23a6/schedule/board'"),
    server.indexOf("app.post('/make-server-3eae23a6/work-requests/:id/crew'"),
  );
  assert.match(board, /n\.getFullYear\(\)/, 'UTC would open the board on tomorrow all evening');
  const page = read('src/app/pages/WorkBoard.tsx');
  assert.match(page, /function todayLocal\(\)/);
  assert.ok(!/toISOString\(\)\.slice\(0, 10\)/.test(page));
});

test('the page says so when it cannot load, rather than showing an empty board', () => {
  const page = read('src/app/pages/WorkBoard.tsx');
  assert.match(page, /setError\(/);
  assert.match(page, /Could not load the board/);
});

test('it is reachable', () => {
  const routes = read('src/app/routes.tsx');
  assert.match(routes, /"work-board":\s+WorkBoard/);
  assert.match(routes, /lazy\(\(\) => import\("\.\/pages\/WorkBoard"\)\)/);
  const dash = read('src/app/pages/UnifiedDashboard.tsx');
  assert.match(dash, /Work Board/, 'nothing links to it, so nobody will find it');
});
