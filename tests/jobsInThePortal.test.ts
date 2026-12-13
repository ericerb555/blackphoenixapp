/**
 * The crew can see the job they are booked on, and clock on to it.
 *
 * Eric, 2026-12-01: *"we need a place in the app i can do this? cant the
 * portals attache the active jobs and clock in and out"*.
 *
 * THREE THINGS WERE WRONG, AND ONLY THE FIRST ONE WAS VISIBLE
 *
 *   1. `assignedToEmployee` matches fields on the WORK REQUEST. The crew
 *      booking writes one APPOINTMENT per person — which is what keeps the
 *      diary per-person and the availability rule honest — so a crew booked
 *      for Thursday appeared on the schedule, on the job, in the office's
 *      notification, and in nobody's portal.
 *   2. The same test gates which jobs hours may be billed to, so even if
 *      somebody found the job they would have been told "not assigned to you,
 *      so time cannot be billed to it" when they put their hours on it.
 *   3. Five routes rebuilt the timesheet's storage key from the UTC date of
 *      the punch-in. Entries are not filed under that date, so `kv.set` wrote
 *      a SECOND row with the same id — and `hours-summary` and
 *      `payroll-report` sum every row they find. An approval could pay a
 *      shift twice.
 *
 * And there was nowhere in the app to enter or approve a day at all.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

const root = join(import.meta.dirname, '..');
const read = (p: string) => readFileSync(join(root, p), 'utf8').split('\r\n').join('\n');
const strip = (c: string) => c.replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '');

const time = strip(read('supabase/functions/server/time-tracking.tsx'));
const section = (from: string, to: string) => time.slice(time.indexOf(from), time.indexOf(to));

const workOrders = section('timeTrackingRouter.get("/my-work-orders/:employeeId"', 'timeTrackingRouter.get("/employees"');
const punchIn = section('timeTrackingRouter.post("/punch-in"', 'timeTrackingRouter.post("/punch-out"');
const allocations = section('timeTrackingRouter.patch("/entries/:id/allocations"', 'timeTrackingRouter.post("/entries/manual"');
/* Which jobs a person may bill to — extracted 2026-12-09 so that the hours
   split, a hand-entered day and an employee correcting their own clock-in all
   get the same answer. The rule is asserted where it lives now. */
const permitted = section('async function permittedJobsFor(', 'async function overlappingShift(');
/* And the cleaner both doors into a split go through. */
const cleaner = section('async function cleanAllocations(', 'timeTrackingRouter.use("*"');

/* ── 1. an appointment is an assignment ──────────────────────────────────── */

test('a job somebody is booked on is one of their jobs', () => {
  assert.match(time, /async function appointmentsForEmployee\(/, 'nothing reads the appointments');
  /* By employeeId, and a cancelled booking is not an assignment. */
  assert.match(time, /String\(a\.employeeId \|\| ""\) === String\(employeeId\)/);
  assert.match(time, /String\(a\.status \|\| ""\) !== "cancelled"/);

  assert.match(workOrders, /bookedJobIds\.has\(String\(r\.id\)\)/, 'booked jobs are not in the list');
  /* AS WELL AS, not instead of — jobs assigned by name in the pipeline are
     real work and must not disappear because a newer mechanism exists. */
  assert.match(
    workOrders,
    /assignedToEmployee\(r, employee, c\.get\("actor"\)\)\s*\|\|\s*bookedJobIds\.has/,
    'the old assignment fields have been dropped',
  );
});

test('the portal is told WHEN, not just what', () => {
  assert.match(workOrders, /bookedFor: nextDayByJob\.get\(String\(r\.id\)\) \|\| null/);
  assert.match(workOrders, /onToday:/);
  assert.match(workOrders, /myDay:/, 'there is no answer to "where am I this morning"');
  /* Two jobs in one day reads as two, in the order they happen. */
  assert.match(workOrders, /\.sort\(\(a: any, b: any\) => a\.time\.localeCompare\(b\.time\)\)/);
});

test('today is the local day, not the UTC one', () => {
  /* `localDayStamp` is now `localDay` from `payPeriod.ts` — moved there so the
     server, the screens and the pay-period boundary share one definition of a
     local day. The invariant is the same and this is where it lives. */
  assert.match(time, /const localDayStamp = localDay;/);
  assert.match(
    readFileSync(join(root, 'supabase/functions/server/payPeriod.ts'), 'utf8'),
    /export function localDay[\s\S]{0,200}getFullYear\(\)/,
  );
  assert.match(workOrders, /const today = localDayStamp\(\);/);
  assert.ok(
    !/toISOString\(\)\.slice\(0, 10\)/.test(workOrders) && !/toISOString\(\)\.split\("T"\)\[0\]/.test(workOrders),
    'the UTC date calls a New Hampshire evening tomorrow, so "today" would be wrong every night',
  );
});

/* ── 2. and the hours can go on it ───────────────────────────────────────── */

test('hours can be billed to a job somebody was booked on', () => {
  /* The route cleans the split through one shared function, and that is what
     asks which jobs this person may bill to. Asserted as the chain it is, so
     neither half can quietly stop calling the other. */
  assert.match(allocations, /await cleanAllocations\(c, String\(entry\.employeeId\), incoming, total\)/,
    'the allocations route no longer cleans the split itself');
  assert.match(cleaner, /await permittedJobsFor\(c, employeeId\)/,
    'the cleaner has to be the thing that decides which jobs are allowed');
  assert.match(permitted, /appointmentsForEmployee\(String\(employeeId\)\)/);
  assert.match(permitted, /bookedJobIds\.has\(String\(r\.id\)\)/);
  /* The refusal still exists for a job that is nobody's — in the cleaner,
     which is where the decision moved. */
  assert.match(cleaner, /is not assigned to you, so time cannot be billed to it/);
});

test('clocking on can name the job, and is refused if it is not theirs', () => {
  assert.match(punchIn, /body as any\)\?\.workRequestId \|\| projectId/,
    'punch-in cannot attach a shift to a job');
  assert.match(punchIn, /booked\.has\(askedForJob\)/);
  assert.match(punchIn, /assignedToEmployee\(job, employeeForCheck, c\.get\("actor"\)\)/);
  assert.match(punchIn, /not yours to clock on to/, 'anybody could bill time to any job');
  assert.match(punchIn, /}, 403\);/);
});

test('the title is stamped at punch-in, because punch-out reads it back', () => {
  assert.match(punchIn, /projectTitle: jobTitle/);
  /* punch-out seeds the whole shift onto the job it was punched in against,
     which is what makes the ordinary single-job day need no split at all. */
  const punchOut = section('timeTrackingRouter.post("/punch-out"', 'timeTrackingRouter.post("/break"');
  assert.match(punchOut, /workOrderId: String\(activeEntry\.projectId\)/);
  assert.match(punchOut, /workOrderTitle: String\(activeEntry\.projectTitle \|\| ''\)/);
});

test('a hand-entered day writes the allocation shape the rest of the system reads', () => {
  const manual = section('timeTrackingRouter.post("/entries/manual"', 'timeTrackingRouter.post("/entries/:id/submit"');
  assert.match(manual, /workOrderId: workRequestId/,
    'named anything else, the hours reach no job cost at all');
  assert.ok(
    !/\[\{ workRequestId, hours: totalHours/.test(manual),
    'the allocations route validates workOrderId, not workRequestId',
  );
});

/* ── 3. one row per shift, so nothing is paid twice ──────────────────────── */

test('no route rebuilds the timesheet key from the UTC punch-in date', () => {
  assert.match(time, /async function historyKeyFor\(/, 'the key is still being guessed');
  assert.match(time, /kv\.getKeysByPrefix\(`time_entry_history:/, 'the key is not looked up');

  /*
   * The exact line that wrote the duplicate. Any of these left is a route that
   * can still write a second copy of a shift.
   */
  const rebuilt = time.match(/new Date\(entry\.punchIn\)\.toISOString\(\)\.split\(['"]T['"]\)\[0\]/g) || [];
  assert.equal(rebuilt.length, 0, `${rebuilt.length} routes still rebuild the key`);
});

test('and every read of the history counts a shift once', () => {
  assert.match(time, /function oneRowPerEntry\(/);
  /* The two that turn into money, and the list the office reads. */
  const summary = section('timeTrackingRouter.get("/hours-summary"', 'const DEMO_SHIFT_PREFIX');
  assert.match(summary, /oneRowPerEntry\(/, 'the payroll screen could count a shift twice');
  const payroll = section('timeTrackingRouter.get("/payroll-report"', 'timeTrackingRouter.post("/reset-hours"');
  assert.match(payroll, /oneRowPerEntry\(/, 'a payroll run could pay a shift twice');
  const entries = section('timeTrackingRouter.get("/entries"', 'timeTrackingRouter.patch("/entries/:id/allocations"');
  assert.match(entries, /oneRowPerEntry\(/);

  /* The most recently touched row wins — it is the one holding the approval. */
  assert.match(time, /lastTouched\(row\) >= lastTouched\(seen\)/);
  /* A row with no id is kept, not dropped: losing hours is the worse failure. */
  assert.match(time, /idless/);
});

/* ── 4. the screens ──────────────────────────────────────────────────────── */

test('the crew portal shows the booked day and clocks on to it', () => {
  const portal = read('src/app/components/portals/EmployeePortalView.tsx');
  assert.match(portal, /myDay/, 'the portal never reads the booked day');
  assert.match(portal, /On site today/, 'there is no block a crew would recognise');
  assert.match(portal, /workRequestId: jobForShift/, 'the job is not sent with the punch-in');
  /* Only pre-selected when there is one job today; two is a choice. */
  assert.match(portal, /ids\.length === 1 \? ids\[0\] : ''/);
  /* And while the clock runs, it says where the hours are going. */
  assert.match(portal, /Not attached to a job/);
});

test('the office has a timesheet it can enter a day on and approve from', () => {
  const hr = read('src/app/pages/HREmployeeHub.tsx');
  assert.match(hr, /\/entries\/manual/, 'there is still nowhere to enter a worked day');
  assert.match(hr, /\/approve`/, 'there is still nowhere to approve one');
  assert.match(hr, /Add a worked day/);
  /* A future day is not offered at all, rather than being refused after typing. */
  assert.match(hr, /max=\{new Date\(\)\.toISOString\(\)\.slice\(0, 10\)\}/);
  /* A held shift cannot be approved from here — the server refuses it too. */
  assert.match(hr, /disabled=\{approvingId === String\(e\.id\) \|\| held\}/);
  /* Only read on the tab that shows it. */
  assert.match(hr, /if \(tab === 'payroll'\) void loadSheet\(\)/);
});

test('the employer list and the burden field ask for a path that exists', () => {
  /* Mounted under /time-tracking already, so "/time/employers" answered 404
     and the picker swallows its own failure by design. */
  assert.match(time, /timeTrackingRouter\.get\("\/employers"/);
  assert.match(time, /timeTrackingRouter\.put\("\/employers\/:orgId\/burden"/);
  const hr = read('src/app/pages/HREmployeeHub.tsx');
  assert.match(hr, /\/employers`/);
  assert.ok(!/\/time\/employers/.test(hr), 'the caller is asking for the old path');
});

/**
 * Eric, 2026-12-05: *"the employee portal need to be adjusted still they
 * should only show real active jobs"*.
 *
 * `allWorkRequests()` already drops finished work, so the gap was at the other
 * end: a `pending` enquiry — the public form, nobody on it, no date — counted
 * as a work order, and the admin branch returned every request in the
 * business. Measured against production that day: eight requests, seven
 * `pending` with nobody assigned, one `assigned`. An owner opening the portal
 * was shown eight jobs, seven of which were nobody's.
 */
test('only jobs somebody is actually on reach the portal', () => {
  assert.match(
    workOrders,
    /ACTIVE_JOB_STATUSES\.includes\(String\(r\?\.status \|\| ""\)\.toLowerCase\(\)\)/,
    'a pending enquiry still counts as a work order',
  );
  /* The admin branch is inside the filter, not beside it: an owner reconciling
     timesheets sees other people's work, but not seven unassigned enquiries. */
  assert.match(
    workOrders,
    /\)\s*\)\s*\.filter\(isActiveJob\)/,
    'the admin branch skips the active-job filter',
  );
  /* Imported, not restated. A second copy of the list drifts from the board's.
     Matched loosely on the names imported rather than on the whole line, which
     gained `CLOSED_JOB_STATUSES` on 2026-12-13 — asserting the exact import
     text makes this fail on housekeeping instead of on a copied list. */
  assert.match(
    time,
    /import \{[^}]*ACTIVE_JOB_STATUSES[^}]*\} from "\.\/scheduleBoard\.ts"/,
    'the status list is copied rather than shared',
  );
  assert.doesNotMatch(
    time,
    /ACTIVE_JOB_STATUSES\s*=\s*\[/,
    'the active-status list is written out again in time-tracking',
  );
});

/**
 * Eric, 2026-12-05: *"scope it to jobs assigned to me"*.
 *
 * `isAdmin ? requests` handed an administrator every job in the business. That
 * is right for the office reconciling somebody else's timesheet - TimeEntriesPanel
 * builds its allocation dropdown from this route per employee, and `mayUseJob`
 * really does let an administrator allocate against any job - and wrong for the
 * owner looking at his own portal, where it listed the crew's work as his.
 *
 * The breadth follows whose list is asked for, not who is asking.
 */
test('your own portal shows your own jobs, whatever your role', () => {
  assert.match(
    workOrders,
    /askingAboutSelf\s*=\s*String\(employeeId\) === String\(c\.get\("actor"\)\?\.id \|\| ""\)/,
    "nothing distinguishes your own list from somebody else's",
  );
  assert.match(
    workOrders,
    /isAdmin && !askingAboutSelf/,
    'an admin still gets every job in the business in their own portal',
  );
  /* The wide branch survives for the reconcile case; narrowing it would take
     away a power the office actually has. */
  assert.match(workOrders, /\?\s*requests/, 'the office lost its wide list entirely');
});
