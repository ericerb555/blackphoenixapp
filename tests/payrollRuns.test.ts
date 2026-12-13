/**
 * A PAYROLL RUN: ONE FORTNIGHT, ONE RECORD, FORWARD ONLY.
 *
 * Eric, 2026-12-12: *"lets fix the pre exisiting issues"*. The run used to
 * live in `useState` and be persisted with `saveDual('hr_payroll', ...)`:
 * Approve and Mark Paid called `setPayroll` and nothing else, so the status of
 * a payment run lived in whichever browser pressed the button -- and because
 * every `loadDual` read 404d, it was re-seeded empty next load. Production
 * holds `hr_payroll_<eric>` as an empty array, which is the proof: runs never
 * reached the server at all.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import {
  canAdvance, isRunStatus, runKeyFor, buildRunLines, PERIODS_PER_YEAR, PAYROLL_STAGES,
} from '../supabase/functions/server/payrollRuns.ts';

const root = join(import.meta.dirname, '..');
const read = (p: string) => readFileSync(join(root, p), 'utf8').split('\r\n').join('\n');
const strip = (c: string) => c.replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '');

/* -- the ladder ----------------------------------------------------------- */

test('A RUN ONLY EVER MOVES FORWARD, ONE RUNG AT A TIME', () => {
  assert.equal(canAdvance('draft', 'approved'), true);
  assert.equal(canAdvance('approved', 'paid'), true);

  // Backwards is the failure this exists to stop.
  assert.equal(canAdvance('paid', 'approved'), false);
  assert.equal(canAdvance('approved', 'draft'), false);
  assert.equal(canAdvance('paid', 'draft'), false);

  /* And `draft -> paid` skips the approval that is the whole point of the
     fortnight work. A run is paid BECAUSE it was approved, not instead. */
  assert.equal(canAdvance('draft', 'paid'), false);

  // Standing still is not a move either.
  assert.equal(canAdvance('draft', 'draft'), false);
  // Nor is anything off the end of the ladder.
  assert.equal(canAdvance('paid', 'archived'), false);
  assert.equal(canAdvance('nonsense', 'approved'), false);
});

test('the ladder is the one in rosterMerge, not a second copy', () => {
  /*
   * `PAYROLL_STAGES` was written in `rosterMerge.ts` to stop a stale browser
   * dragging a paid run back through a merge. A route that moves a status
   * needs the same ordering, and two opinions about which way is forward is
   * how a paid run becomes editable again.
   */
  assert.deepEqual(PAYROLL_STAGES, ['draft', 'approved', 'paid']);
  const merge = strip(read('supabase/functions/server/rosterMerge.ts'));
  assert.match(merge, /export const PAYROLL_STAGES/);
  const runsSrc = strip(read('supabase/functions/server/payrollRuns.ts'));
  assert.match(runsSrc, /import \{ PAYROLL_STAGES, payrollStage \} from "\.\/rosterMerge\.ts"/);
  assert.doesNotMatch(runsSrc, /= \['draft', 'approved', 'paid'\]/, 'the ladder is written out twice');
});

test('only the three known statuses are statuses', () => {
  for (const ok of ['draft', 'approved', 'paid', 'PAID', ' Draft ']) assert.equal(isRunStatus(ok), true, String(ok));
  for (const no of ['', 'void', 'pending', null, undefined, 7]) assert.equal(isRunStatus(no), false, String(no));
});

/* -- one run per fortnight ------------------------------------------------ */

test('a period can hold exactly one run, by construction', () => {
  // The key IS the period, so a second run for the same fortnight cannot exist.
  assert.equal(runKeyFor('2026-12-07'), 'payroll_run:2026-12-07');
  assert.equal(runKeyFor(' 2026-12-07 '), 'payroll_run:2026-12-07');
  const hub = strip(read('src/app/pages/HREmployeeHub.tsx'));
  assert.doesNotMatch(hub, /PAY-\$\{Date\.now\(\)\}/, 'the screen is minting run ids again');
});

/* -- the gross ------------------------------------------------------------ */

const EMPLOYEES = [
  { id: 'e1', name: 'Codey Parsons', payType: 'hourly', payRate: 30 },
  { id: 'e2', name: 'Salaried Sam', payType: 'salary', payRate: 52000 },
  { id: 'e3', name: 'Nobody Worked', payType: 'hourly', payRate: 25 },
  { id: 'e4', name: 'No Rate Set', payType: 'hourly', payRate: 0 },
];

const entry = (employeeId: string, totalHours: number, approved = true, employeeName = '') =>
  ({ id: `t-${employeeId}-${totalHours}`, employeeId, employeeName, totalHours, approved });

test('THE GROSS COMES FROM APPROVED HOURS AND THE STORED RATES', () => {
  const { lines, totalGross, employeeCount } = buildRunLines(
    EMPLOYEES,
    [entry('e1', 10), entry('e1', 6), entry('e2', 80), entry('e4', 5)],
  );
  const by = Object.fromEntries(lines.map((l) => [l.employeeId, l]));

  // Hourly: rate x hours, summed across the fortnight's shifts.
  assert.equal(by.e1.approvedHours, 16);
  assert.equal(by.e1.gross, 480);

  /* Salaried: a share of the salary, NOT the timesheet. That is what salaried
     means, and it is the figure the screen has always divided by 26. */
  assert.equal(PERIODS_PER_YEAR, 26);
  assert.equal(by.e2.gross, 2000);

  // Nobody with no approved hours is on the run at all...
  assert.equal(by.e3, undefined);
  // ...except a salaried person, who is paid whether or not they filed one.
  assert.ok(by.e2);

  // A rate nobody set pays nothing, and says so rather than quietly being 0.
  assert.equal(by.e4.gross, 0);
  assert.match(by.e4.note || '', /No pay rate is set/);

  assert.equal(employeeCount, 3);
  assert.equal(totalGross, 2480);
});

test('unapproved hours are not in the gross', () => {
  /*
   * The figure has to mean "this is what was agreed". A total that moves as
   * somebody fills in a timesheet is not a payment record.
   */
  const { totalGross } = buildRunLines(
    [EMPLOYEES[0]],
    [entry('e1', 10, true), entry('e1', 10, false)],
  );
  assert.equal(totalGross, 300);
});

test('hours approved against nobody on the roster are named, not dropped', () => {
  /* A shift that pays nobody is a finding, and silently summing to zero hides
     it. The old screen counted `active.length` employees and would not have
     noticed at all. */
  const { lines, totalGross } = buildRunLines([], [entry('ghost', 8, true, 'Someone Deleted')]);
  assert.equal(lines.length, 1);
  assert.equal(lines[0].employeeName, 'Someone Deleted');
  assert.equal(lines[0].approvedHours, 8);
  assert.equal(lines[0].gross, 0);
  assert.match(lines[0].note || '', /not on the employee roster/);
  assert.equal(totalGross, 0);
});

/* -- the routes ----------------------------------------------------------- */

test('the run routes are admin-only, and approving a fortnight writes the run', () => {
  const time = strip(read('supabase/functions/server/time-tracking.tsx'));
  for (const route of ['get\\("/payroll-runs"', 'post\\("/payroll-runs/:start"']) {
    const at = time.search(new RegExp(`timeTrackingRouter\\.${route}`));
    assert.notEqual(at, -1, route);
    const body = time.slice(at, time.indexOf('\n});', at));
    assert.match(body, /const denial = requireAdmin\(c\);/, `${route} does not refuse a non-admin`);
  }
  // Approving the hours and recording the run are one act.
  const approve = time.slice(time.search(/timeTrackingRouter\.post\("\/pay-periods\/:start\/approve"/));
  assert.match(approve.slice(0, approve.indexOf('\n});')), /await markRunApproved\(period/);
});

test('a run never records a figure the browser made up', () => {
  const time = strip(read('supabase/functions/server/time-tracking.tsx'));
  assert.match(time, /buildRunLines\(await timeEmployees\(\), entries\)/);
  const hub = strip(read('src/app/pages/HREmployeeHub.tsx'));
  assert.doesNotMatch(hub, /totalGross: Math\.round\(periodPay\)/, 'the screen is sending its own estimate again');
});
