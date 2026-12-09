/**
 * AN EMPLOYEE CORRECTING THEIR OWN CLOCK-IN.
 *
 * Eric, 2026-12-09: *"in the eymployee portal can you please allow a screnn
 * for the clock in's to be ajusted and tied to a job by the eymployee"*.
 *
 * Tying the hours to a job was already theirs to do. The TIMES were not:
 * `/finish-time` and `/entries/manual` were both administrator routes, so the
 * employee portal's own auto-closed shift read *"tell your supervisor when you
 * actually finished and they will set it"* — a dead end on the one screen that
 * should have fixed it.
 *
 * WHAT THESE TESTS HOLD, and why each one is worth a test
 *
 *   1. payroll is still the gate — an APPROVED shift is frozen, and correcting
 *      one that was waiting in the queue withdraws it so it must be re-sent
 *   2. the correction is never silent — the old times stay on the record with
 *      who changed them, when, and why
 *   3. the hours are not billed twice — the overlap check runs, skipping the
 *      shift being corrected
 *   4. a shift moved to another day moves its storage key, or the overlap
 *      check stops being able to see it
 *   5. nobody's split is rescaled on their behalf
 *   6. the screen can actually reach it: the portal posts to this route, and
 *      the dead-end message is gone
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

const root = join(import.meta.dirname, '..');
const read = (p: string) => readFileSync(join(root, p), 'utf8').split('\r\n').join('\n');
const strip = (c: string) => c.replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '');

const time = strip(read('supabase/functions/server/time-tracking.tsx'));
const route = time.slice(
  time.indexOf('timeTrackingRouter.post("/entries/:id/times"'),
  time.indexOf('timeTrackingRouter.post("/entries/:id/approve"'),
);
/** The portal screen, comments and all — the message is part of what is tested. */
const portal = read('src/app/components/portals/EmployeePortalView.tsx');

test('the route exists and is reachable by the person whose hours they are', () => {
  assert.ok(route.length > 1000, 'the correction route is not there');
  assert.match(route, /const denial = requireEmployeeAccess\(c, entry\.employeeId\);/,
    'their own timesheet, or an administrator — the same gate as the rest of this file');
  assert.ok(!/requireAdmin\(c\)/.test(route), 'this is the route that was admin-only; it must not be again');
});

/* ── payroll is still the gate ──────────────────────────────────────────── */

test('an approved shift is frozen', () => {
  assert.match(route, /if \(entry\.approved\) \{/);
  assert.match(route, /409/, 'a frozen shift is a conflict, not a validation error');
  assert.match(route, /Payroll has approved this shift/);
});

test('correcting a submitted shift takes it back out of the payroll queue', () => {
  /*
   * Otherwise payroll holds a submission for approval while the hours behind
   * it move — which is the same failure the allocations route withdraws for.
   */
  assert.match(route, /entry\.submittedToPayroll\s*\?\s*\{ submittedToPayroll: false, payrollStatus: "withdrawn", withdrawnAt: now \}/);
});

test('a shift still running cannot have its times rewritten', () => {
  assert.match(route, /entry\.status !== "completed"/);
  assert.match(route, /still running/);
});

/* ── the correction is never silent ─────────────────────────────────────── */

test('what it used to say is kept, with who changed it and why', () => {
  assert.match(route, /const adjustments = \[/);
  for (const field of ['at: now', 'by,', 'bySelf:', 'reason,']) {
    assert.ok(route.includes(field), `the audit trail is missing ${field}`);
  }
  /* Both sides of the change, or the trail cannot be read back. */
  assert.match(route, /was: \{[\s\S]{0,300}punchIn: entry\.punchIn/);
  assert.match(route, /became: \{[\s\S]{0,300}punchIn: punchIn\.toISOString\(\)/);
  /* Bounded, so a shift corrected over and over cannot grow without end. */
  assert.match(route, /\]\.slice\(-20\)/);
  /* And it is written, not computed and thrown away. */
  assert.match(route, /^\s*adjustments,$/m);
});

test('the placeholder finish time stops being one', () => {
  assert.match(route, /needsReview: false/,
    'an auto-closed shift is blocked from payroll by needsReview; a real finish time clears it');
  assert.ok(
    !/autoClosed: false/.test(route),
    'autoClosed is how the shift ended, a fact about the past — not a flag to clear',
  );
});

/* ── the hours are not billed twice ─────────────────────────────────────── */

test('the overlap check runs, and skips the shift being corrected', () => {
  assert.match(route, /await overlappingShift\(employeeId, punchIn, punchOut, entryId\)/,
    'without the entry id it would clash with itself every time');
  assert.match(route, /clashesWith: clash\.id/);
});

test('a shift moved to another day moves its storage key', () => {
  /*
   * The history key carries the LOCAL day of the punch-in and the overlap
   * check reads by that day. A row left under the old date is a row the check
   * cannot see, which is how the same hours get onto a timesheet twice.
   */
  assert.match(route, /const oldKey = await historyKeyFor\(entry\);/);
  assert.match(route, /const newKey = `time_entry_history:\$\{employeeId\}:\$\{localDayStamp\(punchIn\)\}:\$\{entry\.id\}`;/);
  /* Written before the old one is removed: a failure in between leaves a
     duplicate `oneRowPerEntry` counts once, rather than losing the hours. */
  const setAt = route.indexOf('await kv.set(newKey, updated)');
  const delAt = route.indexOf('await kv.del(oldKey)');
  assert.ok(setAt > 0 && delAt > setAt, 'the old row must not be deleted before the new one is written');
  assert.match(route, /if \(oldKey !== newKey\) await kv\.del\(oldKey\);/);
});

/* ── and nobody's billing is rewritten for them ─────────────────────────── */

test('the hours split is reported, never rescaled', () => {
  assert.match(route, /splitNeedsRedoing/, 'the screen has to be told the split no longer adds up');
  assert.match(route, /unallocatedHours/);
  assert.ok(
    !/allocations: \[/.test(route) && !/\.hours = /.test(route),
    'rescaling a split moves hours onto a customer job nobody decided to put there',
  );
});

test('both ends of the shift are read through the shared window reader', () => {
  /* The same function `/entries/manual` reads a hand-entered day with, so one
     screen cannot be stricter than the other about an overnight shift, a
     future day, or the sixteen-hour ceiling. */
  assert.match(route, /readShiftWindow\(date, start, finish, breakMinutes\)/);
  assert.match(route, /localDayStamp\(new Date\(entry\.punchIn\)\)/,
    'the date should default to the day the shift is already on');
});

/* ── the screen that reaches it ─────────────────────────────────────────── */

test('the employee portal posts to the route and no longer sends people away', () => {
  assert.match(portal, /\/times`/, 'the Timesheet tab does not call the correction route');
  assert.match(portal, /'Fix times'/, 'there is no control to open the editor');
  assert.ok(
    !/tell your supervisor when you actually/.test(portal),
    'the dead-end message is still there; it should point at the editor now',
  );
  /* And the day nobody clocked, which is the other half of the same ask. */
  assert.match(portal, /\/entries\/manual`/, 'the employee cannot write up a missed day');
  assert.match(portal, /A day you worked but never clocked/);
});
