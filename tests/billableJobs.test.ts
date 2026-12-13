/**
 * WHICH JOBS MAY CARRY HOURS.
 *
 * Eric, 2026-12-13: *"any quoted or approved jobs should show in that i can
 * attach hours too"*, then *"this should move them to billable and active"*.
 *
 * THE FIXTURES BELOW ARE PRODUCTION'S OWN SHAPES, read on 2026-12-13, because
 * the obvious implementation — filter on `status === 'quoted'` — would have
 * shipped an empty picker and looked like a working feature. There is no
 * `quoted` status anywhere. Work requests are `pending` (6), `assigned` (1)
 * and `approved` (1); the quoted work is 13 `pipeline_<id>` records, five of
 * which have no work request behind them at all.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { billableJobsFrom, workRequestFromQuotedJob } from '../supabase/functions/server/billableJobs.ts';
import { ACTIVE_JOB_STATUSES } from '../supabase/functions/server/scheduleBoard.ts';

const root = join(import.meta.dirname, '..');
const read = (p: string) => readFileSync(join(root, p), 'utf8').split('\r\n').join('\n');
const strip = (c: string) => c.replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '');

/* The payroll screen, comments stripped: the notes recording what it used to
   do name the very things these assertions look for. */
const hub = strip(read('src/app/pages/HREmployeeHub.tsx'));

/* Production, 2026-12-13. */
const WORK_REQUESTS = [
  { id: 'wr_1795195448482_1wag8', status: 'approved', title: 'General Service — Customer', client_name: 'Michael' },
  { id: 'wr_1781382624383_081iu', status: 'assigned', project_name: 'Kitchen renovation', client_name: 'The Harpers' },
  /* Pending, and quoted — the work request exists, so nothing needs building,
     but it is not an active job until hours land on it. */
  { id: 'wr_1796390154070_75b6aa', status: 'pending', title: 'Junk & demolition removal', client_name: 'Eric' },
  { id: 'wr_pending_1', status: 'pending', serviceType: 'Painting', client_name: 'Nobody Assigned' },
  { id: 'wr_pending_2', status: 'pending', serviceType: 'Decking', client_name: 'Also Nobody' },
  { id: 'wr_done_1', status: 'completed', title: 'Finished last month', client_name: 'Old Job' },
];

const PIPELINE = [
  // Quoted, and the work request exists.
  { keyId: 'wr_1796390154070_75b6aa', item: { id: 'wr_1796390154070_75b6aa', stage: 'quote-approved', title: 'Junk & demolition removal', customerName: 'Eric' } },
  { keyId: 'wr_1781382624383_081iu', item: { id: 'wr_1781382624383_081iu', stage: 'quote-draft', title: 'Kitchen renovation', customerName: 'The Harpers' } },
  // Quoted, and NO work request behind it — five of these in production.
  { keyId: 'wr-1792872799056', item: { stage: 'quote-draft', title: 'Closet remodel', customerName: 'Jessica', workRequestId: null } },
  { keyId: 'wr-1794354679347', item: { stage: 'quote-draft', title: 'Master bad remodel', customerName: 'Jessica', workRequestId: null } },
];

const byId = (jobs: any[]) => Object.fromEntries(jobs.map((j) => [j.id, j]));

/* -- what is offered ------------------------------------------------------ */

test('QUOTED AND ACTIVE JOBS ARE BOTH OFFERED, and pending ones are not', () => {
  const jobs = billableJobsFrom(WORK_REQUESTS, PIPELINE);
  const got = byId(jobs);

  // Active work requests.
  assert.equal(got['wr_1795195448482_1wag8'].state, 'active');
  assert.equal(got['wr_1781382624383_081iu'].state, 'active');

  // Quoted pipeline items.
  assert.equal(got['wr_1796390154070_75b6aa'].state, 'quoted');
  assert.equal(got['wr-1792872799056'].state, 'quoted');
  assert.equal(got['wr-1794354679347'].title, 'Master bad remodel');

  /*
   * A `pending` work request with no quote is NOT a job. Measured 2026-12-05:
   * seven of eight work requests were pending with nobody assigned, and
   * offering them as work orders is the bug Eric reported then.
   */
  assert.equal(got['wr_pending_1'], undefined);
  assert.equal(got['wr_pending_2'], undefined);

  // And a finished job is not somewhere to book this fortnight's hours.
  assert.equal(got['wr_done_1'], undefined);
});

test('a job that is BOTH active and quoted is described as active', () => {
  /*
   * Kitchen renovation is `assigned` and also sits at `quote-draft` — the
   * pipeline keeps its own stage and does not always move with the job.
   * Calling it quoted would offer to activate a job already underway.
   */
  const got = byId(billableJobsFrom(WORK_REQUESTS, PIPELINE));
  assert.equal(got['wr_1781382624383_081iu'].state, 'active');
  // The stage still comes through, because the screen shows it.
  assert.equal(got['wr_1781382624383_081iu'].stage, 'quote-draft');
  assert.equal(got['wr_1781382624383_081iu'].needsJobRecord, undefined);
});

test('a quoted job with no work request says so', () => {
  /* This is what tells `jobActivation` to build the job record before booking
     hours against it. Five of Eric's thirteen are in this state. */
  const got = byId(billableJobsFrom(WORK_REQUESTS, PIPELINE));
  assert.equal(got['wr-1792872799056'].needsJobRecord, true);
  assert.equal(got['wr_1796390154070_75b6aa'].needsJobRecord, false);
});

test('the id comes from the key when the record has not got one', () => {
  /*
   * `workRequestId` is null on five of the thirteen while the key has carried
   * the id all along — the same "the field existed and nothing filled it"
   * fault `estimateToRequest.ts` was written for.
   */
  const jobs = billableJobsFrom([], [{ keyId: 'wr-1796768018048', item: { stage: 'quote-draft', title: 'Add Gate with a lock off top deck' } }]);
  assert.equal(jobs.length, 1);
  assert.equal(jobs[0].id, 'wr-1796768018048');
});

test('live jobs are listed first, then by name', () => {
  const jobs = billableJobsFrom(WORK_REQUESTS, PIPELINE);
  const states = jobs.map((j) => j.state);
  assert.deepEqual(states, ['active', 'active', 'quoted', 'quoted', 'quoted']);
  // Stable by title within a group, so the list does not reshuffle itself.
  assert.deepEqual(
    jobs.filter((j) => j.state === 'quoted').map((j) => j.title),
    ['Closet remodel', 'Junk & demolition removal', 'Master bad remodel'],
  );
});

test('a title is found under whichever spelling the record uses', () => {
  const jobs = billableJobsFrom(
    [{ id: 'a', status: 'approved', serviceType: 'Power washing' },
     { id: 'b', status: 'approved' }],
    [],
  );
  const got = byId(jobs);
  assert.equal(got.a.title, 'Power washing');
  assert.equal(got.b.title, 'Work order', 'a job with no title at all still has to be pickable');
});

/* -- the list is not a second opinion ------------------------------------- */

test('IT READS THE SAME ACTIVE LIST THE BOARD AND THE CREW READ', () => {
  /*
   * `ACTIVE_JOB_STATUSES` is the board's answer to "is this a live job". A
   * private copy here would drift the moment one of them gained a status.
   */
  assert.deepEqual(ACTIVE_JOB_STATUSES, ['approved', 'assigned', 'in-progress']);
  const mod = strip(read('supabase/functions/server/billableJobs.ts'));
  assert.match(mod, /import \{ ACTIVE_JOB_STATUSES \} from "\.\/scheduleBoard\.ts"/);
  assert.doesNotMatch(mod, /\['approved', 'assigned', 'in-progress'\]/, 'the active list is written out twice');
  /* And no stage allowlist: every pipeline stage is at or past quote-draft, so
     the record existing IS the answer and there is no list to keep in step. */
  assert.doesNotMatch(mod, /'quote-sent'/);
});

test('the route is administrator-only, and the crew list stays narrow', () => {
  const time = strip(read('supabase/functions/server/time-tracking.tsx'));
  const at = time.search(/timeTrackingRouter\.get\("\/billable-jobs"/);
  assert.notEqual(at, -1, 'the route is not there');
  assert.match(time.slice(at, time.indexOf('\n});', at)), /const denial = requireAdmin\(c\);/);

  /*
   * Eric, 2026-12-05: "scope it to jobs assigned to me". The crew's own list
   * must NOT have been widened by this work — two audiences, two lists.
   */
  assert.match(time, /ACTIVE_JOB_STATUSES\.includes\(String\(r\?\.status \|\| ""\)\.toLowerCase\(\)\)/);
});

/* -- attaching hours promotes the job ------------------------------------- */

test('THE JOB RECORD IS BUILT WITH THE QUOTE’S OWN ID', () => {
  /*
   * The whole point: the quote, the job and the hours then share one
   * identity. A new id here would leave the quote pointing at nothing, which
   * is the fault `estimateToRequest.ts` was written to fix on the junk side.
   */
  const job = { id: 'wr-1792872799056', title: 'Closet remodel', customer: 'Jessica', state: 'quoted' as const };
  const built = workRequestFromQuotedJob(job, { stage: 'quote-draft', location: '2 Lowell St' }, '2026-12-13T10:00:00.000Z', 'eric@bp.test');

  assert.equal(built.id, 'wr-1792872799056');
  assert.equal(built.title, 'Closet remodel');
  assert.equal(built.client_name, 'Jessica');
  assert.equal(built.site_address, '2 Lowell St');
  /* It arrives as `pending`; `advanceJobToActive` is what makes it active, so
     there is still one answer to "what makes a job live". */
  assert.equal(built.status, 'pending');
  /* And it says where it came from. A job that exists because somebody booked
     an hour against a quote should be able to say so a year later. */
  assert.equal(built.openedFrom, 'hours-on-quote');
  assert.equal(built.openedBy, 'eric@bp.test');
});

test('NO CONTACT EMAIL IS COPIED ONTO THE NEW JOB RECORD', () => {
  /*
   * `ownsWorkRequest` grants portal access to any signed-in account whose
   * email matches `client_email`. Copying a quote's contact address onto a job
   * record would hand whoever owns that address the customer's job —
   * `estimateToRequest.ts` carries the same omission and the same note.
   */
  const built = workRequestFromQuotedJob(
    { id: 'wr-1', title: 'Closet remodel', customer: 'Jessica', state: 'quoted' },
    { customerEmail: 'jessica@example.test', customerPhone: '555-0100' },
    '2026-12-13T10:00:00.000Z',
    'eric@bp.test',
  );
  assert.equal(built.client_email, undefined);
  assert.equal(built.email, undefined);
  assert.ok(!JSON.stringify(built).includes('jessica@example.test'), 'the contact address reached the job record');
});

test('a job with no id builds nothing', () => {
  assert.equal(workRequestFromQuotedJob({ id: '', title: 'x', customer: '', state: 'quoted' }, {}, 'now', 'eric'), null);
});

test('ACTIVATION IS THE SHARED RULE, with a third reason recorded', () => {
  const act = strip(read('supabase/functions/server/jobActivation.ts'));
  const fn = act.slice(act.indexOf('export async function activateJobFromHours'));

  // It builds the record only when there is none, then advances.
  assert.match(fn, /await kv\.get\(`wr:\$\{id\}`\)/);
  assert.match(fn, /await persistWorkRequest\(\{ \.\.\.build\.record, id \}\)/);
  assert.match(fn, /await advanceJobToActive\(id, \{ activatedBy: 'hours' \}\)/);

  /* Forward-only is INHERITED, not restated — a second copy of that rule here
     is how a job underway gets dragged back to approved. */
  assert.doesNotMatch(fn, /ACTIVE_OR_LATER/);
  assert.doesNotMatch(fn, /status: 'approved'/);
});

test('the hours are saved BEFORE anything is promoted', () => {
  /*
   * Order matters and is asserted, not assumed: a split the server went on to
   * refuse must not leave a quote promoted to a live job behind it.
   */
  const time = strip(read('supabase/functions/server/time-tracking.tsx'));
  const route = time.slice(time.search(/timeTrackingRouter\.patch\("\/entries\/:id\/allocations"/));
  const body = route.slice(0, route.indexOf('\n});'));
  assert.ok(
    body.indexOf('await kv.set(await historyKeyFor(entry), updated)') < body.indexOf('await promoteQuotedJobs('),
    'the job is promoted before the hours are written',
  );
});

test('BOTH allocation writers promote, because there are two', () => {
  /*
   * `cleanAllocations` has two callers — the allocations route and the manual
   * day entry. A promotion on only one of them is a quoted job that becomes
   * active or not depending on which screen Eric used.
   */
  const time = strip(read('supabase/functions/server/time-tracking.tsx'));
  const calls = time.match(/await promoteQuotedJobs\(/g) || [];
  assert.equal(calls.length, 2, `promoteQuotedJobs is called ${calls.length} time(s), and there are two writers`);
  assert.equal((time.match(/await cleanAllocations\(/g) || []).length, 2, 'a third allocation writer appeared and needs promoting too');
});

test('only a QUOTED job is promoted, and a failure never loses the hours', () => {
  const time = strip(read('supabase/functions/server/time-tracking.tsx'));
  const fn = time.slice(time.indexOf('async function promoteQuotedJobs('));
  const body = fn.slice(0, fn.indexOf('\n}\n'));
  assert.match(body, /job\.state !== "quoted"/, 'an active job would be put through activation again');
  /* The hours are already saved by then, so a status that will not move must
     not be reported as a failed timesheet edit. */
  assert.match(body, /catch \(error\)/);
  assert.match(body, /Hours were saved but a quoted job was not activated/);
});

test('an EMPLOYEE still only sees their own jobs', () => {
  /*
   * Eric, 2026-12-05: "scope it to jobs assigned to me". The widening is
   * behind the admin check; a crew member's permitted list is unchanged.
   */
  const time = strip(read('supabase/functions/server/time-tracking.tsx'));
  const fn = time.slice(time.indexOf('async function permittedJobsFor('));
  const body = fn.slice(0, fn.indexOf('\n}\n'));
  const widen = body.indexOf('for (const job of await billableJobs())');
  assert.notEqual(widen, -1, 'the admin widening is gone');
  const guard = body.lastIndexOf('if (c.get("admin"))', widen);
  assert.ok(guard !== -1 && guard < widen, 'quoted jobs are offered to everybody, not just administrators');
});

/* -- the breakdown on the screen ------------------------------------------ */

test('A SHIFT CARRIES THE JOBS ITS HOURS WENT TO', () => {
  const time = strip(read('supabase/functions/server/time-tracking.tsx'));
  assert.match(time, /function jobLinesFor\(entry: any, customerById: Map<string, string>\): any\[\]/);
  // On every shift in the period payload, not computed again by the screen.
  assert.match(time, /jobs: jobLinesFor\(e, customerById\)/);

  /*
   * The title comes off the ALLOCATION, which `cleanAllocations` stamped when
   * the split was made — what the job was called when the hours were booked.
   * Resolving it live would let a job renamed since rewrite what Eric
   * approved.
   */
  assert.match(time, /String\(a\?\.workOrderTitle \|\| ""\)/);
});

test('hours on no job are their own line, not a subtraction', () => {
  /* "14h, of which 6h on no job" is the thing to see before approving. A
     total that quietly disagrees with the lines under it is how an unsplit
     day gets paid. */
  const time = strip(read('supabase/functions/server/time-tracking.tsx'));
  const fn = time.slice(time.indexOf('function jobLinesFor('));
  const body = fn.slice(0, fn.indexOf('\n}\n'));
  assert.match(body, /unallocatedOf\(entry\)/);
  assert.match(body, /title: "Not on a job yet"/);
  assert.match(body, /unassigned: true/);
});

test('THE PICKER SAYS A QUOTED JOB WILL GO ACTIVE, BEFORE IT IS CHOSEN', () => {
  /*
   * A promotion Eric cannot see coming is a promotion he will not trust. It is
   * in the option text itself, not a note beside the control.
   */
  assert.match(hub, /quoted, will go active/);
  assert.match(hub, /jobOptions\.map/);
});

test('attaching hours goes through the allocations route, not a new one', () => {
  /*
   * That route already carries the sum check, the "only a job you are on"
   * rule, and the withdrawal from payroll when a split changes under a
   * submission. A second write path would have to learn all three.
   */
  assert.match(hub, /\/entries\/\$\{encodeURIComponent\(shift\.id\)\}\/allocations/);
  assert.match(hub, /method: 'PATCH'/);
  /* It takes the WHOLE split, so the existing lines go back with it — sending
     only the new line would wipe the rest of the day. */
  assert.match(hub, /allocations: \[\.\.\.existing, \{ workOrderId: assignJobId, hours \}\]/);
});

test('the hours box defaults to what is not on a job yet', () => {
  assert.match(hub, /shift\.unallocatedHours > 0 \? shift\.unallocatedHours : shift\.totalHours/);
});

test('an approved shift cannot have its hours moved from this screen', () => {
  /* Payroll has taken it; the server freezes it and would refuse. A control
     that 403s is worse than no control. */
  assert.match(hub, /\{!shift\.approved && \(/);
});

test('one person is open at a time', () => {
  // Five people expanded is a wall, and the summary line is read first.
  assert.match(hub, /setOpenPerson\(open \? null : key\)/);
});

