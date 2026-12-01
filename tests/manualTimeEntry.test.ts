/**
 * A day that has already happened: entering the hours, and recording the crew.
 *
 * Eric, 2026-12-01: *"can i add day from the past and approve them"* — then
 * *"go"*.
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
 *   2. it is marked as hand-entered, forever, with who did it
 *   3. it is not approved by being created — approval stays its own act
 *   4. it cannot be paid twice, and cannot be a future day
 *   5. recording a past crew does not pretend to schedule one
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
});

test('it is marked as hand-entered, with who and when', () => {
  assert.match(manual, /enteredManually: true/);
  assert.match(manual, /enteredBy: actor/);
  assert.match(manual, /enteredAt: now/);
  /* And it is not dressed up as an auto-close, which means something else. */
  assert.match(manual, /autoClosed: false/);
  assert.match(manual, /needsReview: false/,
    'review means a placeholder finish time; both ends of this were typed deliberately');
});

test('administrators only', () => {
  assert.match(manual, /const denial = requireAdmin\(c\);/);
  assert.match(manual, /if \(denial\) return denial;/);
});

/* ── what it refuses ────────────────────────────────────────────────────── */

test('a future day is refused — that is a booking, not a timesheet', () => {
  assert.match(manual, /punchIn\.getTime\(\) > Date\.now\(\)/);
  assert.match(manual, /has not happened yet/);
});

test('hours cannot be paid twice', () => {
  assert.match(manual, /overlaps/, 'there is no overlap check');
  assert.match(
    manual,
    /punchIn\.getTime\(\) < otherOut && otherIn < punchOut\.getTime\(\)/,
    'the overlap test is not an interval comparison',
  );
  assert.match(manual, /clashesWith: other\.id/, 'a clash should name the shift it clashes with');
  /* Both days are read, because an overnight shift straddles midnight. */
  assert.match(manual, /nextKey/);
});

test('an overnight shift is a shift, not an error', () => {
  assert.match(manual, /crossedMidnight = true/);
  assert.match(manual, /24 \* 60 \* 60 \* 1000/);
});

test('a shift longer than the live ceiling is refused, using that same ceiling', () => {
  assert.match(manual, /grossHours > AUTO_CLOSE_AFTER_HOURS/,
    'a hand-entered day should not be allowed past the limit a live shift gets auto-closed at');
  assert.match(manual, /break is longer than the shift/);
});

test('the day is read as local wall-clock, not UTC', () => {
  /*
   * `new Date(`${date}T${start}:00`)` with no zone is local. Using UTC here
   * would shift a New Hampshire evening into the next day for five hours of
   * every day, and the hours would land on the wrong date.
   */
  assert.match(manual, /new Date\(`\$\{date\}T\$\{start\}:00`\)/);
  assert.ok(
    !/toISOString\(\)\.slice\(0, 10\)/.test(manual),
    'that is the UTC date, which is the wrong day for half the evening',
  );
  assert.match(manual, /punchIn\.getFullYear\(\)/, 'the storage key should use the local date too');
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
