/**
 * A WEEK OF HOURS, TYPED IN AND SPLIT ACROSS JOBS.
 *
 * Eric, 2026-12-09: *"can we make it easier and show the week calander and
 * then allow them to enter how many hours and then if they need to split time
 * on muliple job on a single day that can do that to"*.
 *
 * WHAT THESE TESTS HOLD
 *
 *   1. the Monday — the arithmetic three files in this app get wrong, and the
 *      Sunday case that makes somebody's own week disappear
 *   2. a day entered as hours carries NO invented clock times, and says so
 *      everywhere a shift is shown
 *   3. the day cannot be paid twice: clock times still cannot overlap, and
 *      every hand-entered day is held to a ceiling on the day, which is the
 *      only check an hours-only day can have
 *   4. a split day is ONE write, through the same cleaner the allocations
 *      route uses — not a create followed by two patches
 *   5. a day entered as hours can be corrected as hours, or there would be no
 *      way back from a typo
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { localDay, mondayOf, weekDays, shiftWeek } from '../src/app/lib/weekDays.ts';

const root = join(import.meta.dirname, '..');
const read = (p: string) => readFileSync(join(root, p), 'utf8').split('\r\n').join('\n');
const strip = (c: string) => c.replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '');

const time = strip(read('supabase/functions/server/time-tracking.tsx'));
const manual = time.slice(
  time.indexOf('timeTrackingRouter.post("/entries/manual"'),
  time.indexOf('timeTrackingRouter.post("/entries/:id/submit"'),
);
const times = time.slice(
  time.indexOf('timeTrackingRouter.post("/entries/:id/times"'),
  time.indexOf('timeTrackingRouter.post("/entries/:id/approve"'),
);
const grid = read('src/app/components/portals/WeekTimesheet.tsx');
const portal = read('src/app/components/portals/EmployeePortalView.tsx');

/* ── 1. the Monday ──────────────────────────────────────────────────────── */

test('the week starts on Monday, including when you open it on Sunday', () => {
  /*
   * THE CASE THAT MATTERS. 2026-12-13 is a Sunday. `getDate() - getDay() + 1`
   * — the form in MasterScheduling and CalendarScheduleView — gives the 14th,
   * which is the Monday AFTER, so somebody filling in their timesheet on
   * Sunday evening is shown next week and their own hours are not on it.
   */
  assert.equal(localDay(mondayOf(new Date(2026, 11, 13, 19, 30))), '2026-12-07');
  /* Every other day of that week lands on the same Monday. */
  for (let day = 7; day <= 13; day++) {
    assert.equal(localDay(mondayOf(new Date(2026, 11, day, 12))), '2026-12-07');
  }
  /* And a Monday is its own week's start. */
  assert.equal(localDay(mondayOf(new Date(2026, 11, 7, 6))), '2026-12-07');
});

test('the day is the local one, never the UTC one', () => {
  /*
   * Eight in the evening in New Hampshire is already tomorrow in UTC, so
   * `toISOString().slice(0, 10)` would file a Tuesday evening's hours under
   * Wednesday — five hours of every day, all year.
   */
  const evening = new Date(2026, 11, 8, 20, 15);
  assert.equal(localDay(evening), '2026-12-08');
  assert.equal(
    localDay(evening),
    `${evening.getFullYear()}-${String(evening.getMonth() + 1).padStart(2, '0')}-${String(evening.getDate()).padStart(2, '0')}`,
  );
});

test('a week is seven days, across a month end and a clock change', () => {
  const across = weekDays(mondayOf(new Date(2026, 10, 30, 12)));   // Mon 30 Nov
  assert.equal(across.length, 7);
  assert.equal(across[0].key, '2026-11-30');
  assert.equal(across[6].key, '2026-12-06');

  /* The week daylight saving ends in the US — seven days, each its own date,
     none skipped or repeated. */
  const dst = weekDays(mondayOf(new Date(2026, 9, 28, 12)));
  assert.equal(dst.length, 7);
  assert.equal(new Set(dst.map((d) => d.key)).size, 7);
});

test('moving a week lands on a Monday either way', () => {
  const start = mondayOf(new Date(2026, 11, 9, 9));
  assert.equal(localDay(shiftWeek(start, -1)), '2026-11-30');
  assert.equal(localDay(shiftWeek(start, 1)), '2026-12-14');
  assert.equal(shiftWeek(start, 1).getDay(), 1);
  assert.equal(shiftWeek(start, -5).getDay(), 1);
});

/* ── 2. hours with no invented clock times ──────────────────────────────── */

test('a day entered as hours has no finish time, and is marked as such', () => {
  assert.match(manual, /const wantsHoursOnly = !start && !finish/,
    'hours and clock times have to be exclusive, or a day could claim both');
  assert.match(manual, /punchOut = null;/);
  assert.match(manual, /hoursOnly: wantsHoursOnly,/, 'the flag is the record');
  assert.match(manual, /punchOut: punchOut \? punchOut\.toISOString\(\) : null,/);
  /* Noon is an anchor for filing the day, and the comment has to keep saying
     so — it is the one thing that could be mistaken for a start time. */
  assert.match(manual, /new Date\(`\$\{date\}T12:00:00`\)/);
});

test('today\'s hours are not refused as a future day', () => {
  /*
   * The anchor is noon. Comparing it to `Date.now()` would refuse today's
   * hours every morning, so the DAY is compared instead.
   */
  assert.match(manual, /if \(date > localDayStamp\(\)\)/);
  assert.ok(
    !/punchIn\.getTime\(\) > Date\.now\(\)/.test(manual),
    'the instant comparison would refuse this morning',
  );
});

test('every screen that shows a shift knows an hours-only day from a clocked one', () => {
  assert.match(grid, /export const isHoursOnly/, 'the question has to be asked in one place');
  assert.match(portal, /import WeekTimesheet, \{ isHoursOnly \} from '\.\/WeekTimesheet'/);
  assert.match(portal, /const hoursEntered = isHoursOnly\(entry\);/);
  assert.match(portal, /\{hoursEntered \? 'hours entered' :/,
    'the shift list would print the noon anchor as if it were a start time');

  const office = read('src/app/components/TimeEntriesPanel.tsx');
  assert.match(office, /const enteredAsHours =/);
  assert.match(office, /entered as hours, not clocked/,
    'the office punch clock read "still on the clock" about a day typed last week');
});

/* ── 3. and it still cannot be paid twice ───────────────────────────────── */

test('clock times still cannot overlap, and a day has a ceiling of its own', () => {
  /* The interval check only applies when there is an interval. */
  assert.match(manual, /if \(punchOut\) \{\s*const clash = await overlappingShift\(employeeId, punchIn, punchOut\);/);
  /* And the half that catches "8" typed twice into the same Tuesday. */
  assert.match(time, /async function hoursAlreadyOnDay\(/);
  assert.match(manual, /const already = await hoursAlreadyOnDay\(employeeId, dateKey\);/);
  assert.match(manual, /already \+ totalHours\) \* 100\) \/ 100 > AUTO_CLOSE_AFTER_HOURS/);
  /* The correction route excludes the shift being corrected, or it would
     always be over the ceiling by its own hours. */
  assert.match(times, /hoursAlreadyOnDay\(employeeId, localDayStamp\(punchIn\), entryId\)/);
});

/* ── 4. a split day is one write ────────────────────────────────────────── */

test('the split is cleaned by one function, for both doors', () => {
  assert.match(time, /async function cleanAllocations\(/);
  /* The allocations route no longer carries its own copy. */
  const allocations = time.slice(
    time.indexOf('timeTrackingRouter.patch("/entries/:id/allocations"'),
    time.indexOf('timeTrackingRouter.post("/entries/manual"'),
  );
  assert.match(allocations, /await cleanAllocations\(c, String\(entry\.employeeId\), incoming, total\)/);
  assert.ok(
    !/The same work order appears more than once/.test(allocations),
    'the duplicate check should only exist in the shared cleaner now',
  );
  /* And a hand-entered day can arrive with its split already on it. */
  assert.match(manual, /await cleanAllocations\(c, employeeId, askedSplit, totalHours\)/);
});

test('the grid writes a split day in a single call', () => {
  assert.match(grid, /\$\{api\}\/entries\/manual/);
  assert.match(grid, /\.\.\.\(allocations\.length \? \{ allocations \} : \{\}\),/,
    'a create followed by a patch is two ways for a day to end up half-written');
  /* Over-allocation is refused in the form as well, in the same words the
     split editor uses — the server refuses it too. */
  assert.match(grid, /const overSplit = splitTotal - total > 0\.01;/);
  assert.match(grid, /h more than the \$\{total\}h worked/);
});

test('the grid holds no copy of the timesheet', () => {
  /* It renders what the tab loaded and asks the tab to reload after a write.
     A second fetch here would be a second answer to "what did I work". */
  assert.match(grid, /entries: any\[\];/);
  assert.match(grid, /await onChanged\(\);/);
  assert.ok(!/useEffect/.test(grid), 'nothing here should be fetching on its own');
  assert.match(portal, /<WeekTimesheet[\s\S]{0,400}onChanged=\{loadTime\}/);
});

/* ── 5. a typo has a way back ───────────────────────────────────────────── */

test('a day entered as hours is corrected as hours', () => {
  assert.match(times, /const wantsHoursOnly = !start && !finish/);
  assert.match(times, /hoursOnly: wantsHoursOnly,/,
    'correcting an hours day with real clock times should clear the flag');
  /* The portal's own editor sends one or the other, never both. */
  assert.match(portal, /\.\.\.\(timesDraft\.hours\s*\?\s*\{ hours: Number\(timesDraft\.hours\) \}/);
  assert.match(portal, /hours: isHoursOnly\(entry\) \? String\(Number\(entry\.totalHours \|\| 0\)\) : '',/);
});

test('payroll is still the gate it was', () => {
  /* Nothing here approves anything: a day lands in the queue unapproved, and
     an approved day is frozen. */
  assert.match(manual, /approved: false/);
  assert.match(times, /if \(entry\.approved\) \{/);
  assert.match(grid, /const isFrozen = \(e: any\) => Boolean\(e\?\.approved\);/);
  assert.match(grid, /With payroll/, 'a frozen day should say so rather than offering a control that 409s');
});

/* ── 6. and the two screens that had the bug ────────────────────────────── */

test('the scheduling grids read the shared Monday, not their own', () => {
  /*
   * Eric, 2026-12-09: *"yes fix the monday bug in those two screens too"*.
   * Both carried `getDate() - getDay() + 1`, which on a Sunday lands on NEXT
   * Monday, and both compared dates with `toISOString().split('T')[0]` — the
   * UTC day, which is tomorrow from seven in the evening here. That is why
   * `CalendarScheduleView`'s "today" column stopped being today after dinner.
   */
  for (const path of ['src/app/pages/MasterScheduling.tsx', 'src/app/components/CalendarScheduleView.tsx']) {
    const screen = read(path);
    assert.match(screen, /from '\.\.\/lib\/weekDays'/, `${path} is not reading the shared week`);
    assert.match(screen, /sevenDaysFrom\(mondayOf\(currentDate\)\)/, `${path} still builds its own week`);
    assert.match(screen, /const formatDate = \(date: Date\): string => localDay\(date\)/,
      `${path} still formats a date as the UTC day`);

    const code = screen.replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '');
    assert.ok(
      !/getDay\(\) \+ 1/.test(code),
      `${path} still has the Monday that lands on next Monday every Sunday`,
    );
    assert.ok(
      !/toISOString\(\)\.split\('T'\)\[0\]/.test(code),
      `${path} still compares days in UTC`,
    );
  }
});
