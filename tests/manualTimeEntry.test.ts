/**
 * A day that has already happened: entering the hours, and recording the crew.
 *
 * Eric, 2026-12-01: *"can i add day from the past and approve them"* — then
 * *"go"*. And 2026-12-09, the second half: the EMPLOYEE enters their own.
 *
 * WHAT WAS MISSING
 *
 * A time entry could only be born from a live punch-in. When a crew worked
 * Saturday and nobody clocked on, there was nothing to correct, submit or
 * approve: `submit`, `finish-time`, `allocations` and `approve` all operate on
 * an entry that already exists, and the payroll report is built from approved
 * entries. The hours simply did not exist.
 *
 * WHAT THESE TESTS HOLD
 *
 *   1. a hand-entered day is the SAME SHAPE as a clocked one, so it flows
 *      through submit → approve → payroll unchanged
 *   2. it is marked as hand-entered, forever, with who did it — and whether
 *      that was the person who worked it
 *   3. it is not approved by being created — approval stays its own act
 *   4. it cannot be paid twice, and cannot be a future day
 *   5. an employee entering their own day cannot bill it to a job they are
 *      not on
 *   6. recording a past crew does not pretend to schedule one
 *
 * The date arithmetic and the overlap check are asserted where they now live —
 * `readShiftWindow` and `overlappingShift` — because the employee's own
 * correction route reads a shift through the same two functions, and a rule
 * that only one of the two screens enforced would be no rule at all.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

const root = join(import.meta.dirname, '..');
const read = (p: string) => readFileSync(join(root, p), 'utf8').split('\r\n').join('\n');
const strip = (c: string) => c.replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '');

const time = strip(read('supabase/functions/server/time-tracking.tsx'));
const manual = time.slice(
  time.indexOf('timeTrackingRouter.post("/entries/manual"'),
  time.indexOf('timeTrackingRouter.post("/entries/:id/submit"'),
);
/** The shared shift reader and the shared overlap check. */
const shiftWindow = time.slice(
  time.indexOf('function readShiftWindow('),
  time.indexOf('timeTrackingRouter.use("*"'),
);
const overlap = time.slice(
  time.indexOf('async function overlappingShift('),
  time.indexOf('function readShiftWindow('),
);
const server = strip(read('supabase/functions/server/index.tsx'));
const crew = server.slice(
  server.indexOf("app.post('/make-server-3eae23a6/work-requests/:id/crew'"),
  server.indexOf("app.post('/make-server-3eae23a6/schedule/appointments'"),
);

/* ── the same shape as a clocked shift ───────────────────────────────────── */

test('a hand-entered day is the same shape as a clocked one', () => {
  assert.ok(manual.length > 1000, 'the route is not there');

  /* These are the fields `submit`, `approve` and the payroll report read. */
  for (const field of ['punchIn:', 'punchOut:', 'totalHours,', 'breakMinutes,', "status: \"completed\""]) {
    assert.ok(manual.includes(field), `a hand-entered entry is missing ${field}`);
  }
  /* The id follows the punch-in convention, so nothing sorts it oddly. */
  assert.match(manual, /id: `ENTRY-\$\{employeeId\}-\$\{punchIn\.getTime\(\)\}`/);
});

test('it is in the payroll queue but NOT approved by being created', () => {
  assert.match(manual, /submittedToPayroll: true/, 'it would sit outside the queue and never be seen');
  assert.match(manual, /payrollStatus: "submitted"/);
  assert.match(manual, /approved: false/, 'creating hours must not approve them');
  /* Approval is still the existing admin act. */
  assert.match(time, /timeTrackingRouter\.post\("\/entries\/:id\/approve"/);
  assert.match(
    time.slice(time.indexOf('timeTrackingRouter.post("/entries/:id/approve"')),
    /^[\s\S]{0,200}requireAdmin\(c\)/,
    'approval is what keeps this safe — it has to stay an administrator act',
  );
});

test('it is marked as hand-entered, with who and when', () => {
  assert.match(manual, /enteredManually: true/);
  assert.match(manual, /enteredBy: actor/);
  assert.match(manual, /enteredAt: now/);
  /* And whether the person claiming the hours is the person who worked them. */
  assert.match(manual, /enteredBySelf: selfEntered/);
  /* And it is not dressed up as an auto-close, which means something else. */
  assert.match(manual, /autoClosed: false/);
  assert.match(manual, /needsReview: false/,
    'review means a placeholder finish time; both ends of this were typed deliberately');
});

/* ── who may enter one ──────────────────────────────────────────────────── */

test('your own timesheet, or anybody\'s if you are an administrator', () => {
  /*
   * Eric, 2026-12-09, asked for the employee to be able to do this. The gate
   * is the same one the punch clock and the hours split already stand behind,
   * so there is one answer to "whose timesheet is this" in this file.
   */
  assert.match(manual, /const denial = requireEmployeeAccess\(c, employeeId\);/);
  assert.match(manual, /if \(denial\) return denial;/);
  assert.match(manual, /const selfEntered = !c\.get\("admin"\);/);
  assert.ok(
    !/requireAdmin\(c\)/.test(manual),
    'the admin-only gate is gone from this route — it must not come back by accident',
  );
});

test('an employee cannot bill their own day to a job they are not on', () => {
  /*
   * The hole this closes: the route used to accept ANY work request id that
   * existed, which was safe only because it was administrators only. Opened to
   * the employee, that would have let somebody put eight hours on a stranger's
   * job and invoice a customer for it.
   */
  assert.match(manual, /permittedJobsFor\(c, employeeId\)\)\.get\(workRequestId\)/);
  assert.match(manual, /You are not on that job/);
  /* And a day that arrives with its hours already split across jobs is held to
     the same list, through the cleaner the allocations route also uses — two
     copies of "which jobs may this person bill to" is how one of them drifts. */
  assert.match(manual, /await cleanAllocations\(c, employeeId, askedSplit, totalHours\)/);
  const cleaner = time.slice(
    time.indexOf('async function cleanAllocations('),
    time.indexOf('timeTrackingRouter.use("*"'),
  );
  assert.match(cleaner, /await permittedJobsFor\(c, employeeId\)/);
  const allocations = time.slice(
    time.indexOf('timeTrackingRouter.patch("/entries/:id/allocations"'),
    time.indexOf('timeTrackingRouter.post("/entries/manual"'),
  );
  assert.match(allocations, /await cleanAllocations\(c, String\(entry\.employeeId\), incoming, total\)/);
});

/* ── what it refuses ────────────────────────────────────────────────────── */

test('a future day is refused — that is a booking, not a timesheet', () => {
  assert.match(shiftWindow, /punchIn\.getTime\(\) > Date\.now\(\)/);
  assert.match(shiftWindow, /has not happened yet/);
});

test('hours cannot be paid twice', () => {
  assert.match(overlap, /punchIn\.getTime\(\) < otherOut && otherIn < punchOut\.getTime\(\)/,
    'the overlap test is not an interval comparison');
  /* Three days of keys, because an overnight shift is stored under the day it
     started — so it can run into the morning after and out of the evening
     before. */
  assert.match(overlap, /\[-1, 0, 1\]/);
  assert.match(overlap, /excludeEntryId/, 'a correction has to be able to skip itself');
  /* And the route still names the shift it clashed with. */
  assert.match(manual, /const clash = await overlappingShift\(employeeId, punchIn, punchOut\);/);
  assert.match(manual, /clashesWith: clash\.id/, 'a clash should name the shift it clashes with');
});

test('an overnight shift is a shift, not an error', () => {
  assert.match(shiftWindow, /crossedMidnight = true/);
  assert.match(shiftWindow, /24 \* 60 \* 60 \* 1000/);
});

test('a shift longer than the live ceiling is refused, using that same ceiling', () => {
  assert.match(shiftWindow, /grossHours > AUTO_CLOSE_AFTER_HOURS/,
    'a hand-entered day should not be allowed past the limit a live shift gets auto-closed at');
  assert.match(shiftWindow, /break is longer than the shift/);
});

test('the day is read as local wall-clock, not UTC', () => {
  /*
   * `new Date(`${date}T${start}:00`)` with no zone is local. Using UTC here
   * would shift a New Hampshire evening into the next day for five hours of
   * every day, and the hours would land on the wrong date.
   */
  assert.match(shiftWindow, /new Date\(`\$\{date\}T\$\{start\}:00`\)/);
  assert.ok(
    !/toISOString\(\)\.slice\(0, 10\)/.test(shiftWindow + manual),
    'that is the UTC date, which is the wrong day for half the evening',
  );
  /* The storage key uses the local date too — `localDayStamp` is that date. */
  assert.match(manual, /const dateKey = localDayStamp\(punchIn\);/);
  /* Same rule, new home: `localDayStamp` is now `localDay` from `payPeriod.ts` — moved there so the
     server, the screens and the pay-period boundary share one definition of a
     local day. The invariant is the same and this is where it lives. */
  assert.match(time, /const localDayStamp = localDay;/);
  assert.match(
    readFileSync(join(root, 'supabase/functions/server/payPeriod.ts'), 'utf8'),
    /export function localDay[\s\S]{0,200}getFullYear\(\)/,
  );
});

/* ── and the crew side of a past day ────────────────────────────────────── */

test('recording a past crew does not judge it against today', () => {
  assert.match(crew, /recordingThePast = date < todayLocal/);
  assert.match(crew, /if \(recordingThePast\) \{\s*going\.push/,
    'the availability rule would be reading the wrong day');
  /* Local again, for the same reason. */
  assert.match(crew, /n\.getFullYear\(\)/);
});

test('a past day does not claim the job is in progress', () => {
  assert.match(
    crew,
    /recordingThePast\s*\?\s*\{ \.\.\.wr, crewAssignedAt/,
    'writing up last Saturday would put a finished job back on the board as live',
  );
  assert.match(crew, /recordedAfterTheFact: recordingThePast/,
    'the diary cannot tell a plan from a record without it');
});

test('and the office is told which of the two it was', () => {
  assert.match(crew, /Crew recorded/);
  assert.match(crew, /already happened was written up/);
});
