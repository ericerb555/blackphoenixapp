/**
 * BI-WEEKLY APPROVAL.
 *
 * Eric, 2026-12-12: *"add bi weekly approvales"*, after asking whether he or
 * an admin sees a timesheet before it is paid. Approval was one shift at a
 * time: a fortnight of five people is about seventy clicks, and nothing said
 * "this period is done".
 *
 * The fortnight arithmetic itself is held in `payPeriod.test.ts`. What these
 * hold is the part that decides what gets PAID:
 *
 *   1. one definition of "approved", called by both routes -- not two
 *   2. both fortnight routes are administrator-only
 *   3. a period refuses as a WHOLE while anything in it is held or unsplit
 *   4. an already-approved shift is left alone rather than re-stamped
 *   5. the screen reads the period from the server, and the hardcoded July
 *      2026 run dates are gone
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

const root = join(import.meta.dirname, '..');
const read = (p: string) => readFileSync(join(root, p), 'utf8').split('\r\n').join('\n');
const strip = (c: string) => c.replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '');

const time = strip(read('supabase/functions/server/time-tracking.tsx'));
const hub = strip(read('src/app/pages/HREmployeeHub.tsx'));

/** The body of a route, from its handler line to the closing `});`. */
function routeBody(source: string, matcher: RegExp): string {
  const at = source.search(matcher);
  assert.notEqual(at, -1, `route not found: ${matcher}`);
  const end = source.indexOf('\n});', at);
  assert.notEqual(end, -1, `route never closes: ${matcher}`);
  return source.slice(at, end);
}

/* -- 1. one definition of approval ---------------------------------------- */

test('APPROVAL IS DEFINED ONCE, and both routes call it', () => {
  /*
   * The extraction this work rests on. A fortnight approval must do to each
   * shift exactly what the single-shift button does -- two implementations of
   * "approved" is how a shift ends up frozen on one screen and payable on
   * another.
   *
   * Asserted as "the route no longer carries the write itself", not as "the
   * function exists somewhere": extracting a function and leaving the old
   * body in place adds a copy instead of removing one.
   */
  assert.match(time, /async function approveOneEntry\(entry: any\): Promise<ApprovalOutcome>/);

  const single = routeBody(time, /timeTrackingRouter\.post\("\/entries\/:id\/approve"/);
  assert.match(single, /await approveOneEntry\(entry\)/);
  assert.doesNotMatch(single, /approved = true/, 'the single-shift route still writes the approval itself');
  assert.doesNotMatch(single, /approvedAt = /, 'the single-shift route still stamps approvedAt itself');

  const period = routeBody(time, /timeTrackingRouter\.post\("\/pay-periods\/:start\/approve"/);
  assert.match(period, /await approveOneEntry\(entry\)/);
  assert.doesNotMatch(period, /approved: true/, 'the fortnight route writes its own approval');
});

test('an already-approved shift is a no-op, not a second approval', () => {
  /*
   * `approvedAt` is the one field saying when somebody actually agreed to pay.
   * The old route re-stamped it on every call, so approving a fortnight twice
   * would have moved it on every shift in that fortnight.
   */
  const fn = time.slice(time.search(/async function approveOneEntry/));
  const upTo = fn.slice(0, fn.indexOf('\n}'));
  assert.match(upTo, /if \(entry\?\.approved\) return \{ ok: true, entry, alreadyApproved: true \}/);
});

/* -- 2. who may approve a fortnight --------------------------------------- */

test('both fortnight routes are administrator-only', () => {
  for (const matcher of [
    /timeTrackingRouter\.get\("\/pay-periods\/:start"/,
    /timeTrackingRouter\.post\("\/pay-periods\/:start\/approve"/,
  ]) {
    const body = routeBody(time, matcher);
    assert.match(body, /const denial = requireAdmin\(c\);\n  if \(denial\) return denial;/,
      `${matcher} does not refuse a non-admin`);
  }
});

/* -- 3. a fortnight refuses as a whole ------------------------------------ */

test('A HELD OR UNSPLIT SHIFT REFUSES THE WHOLE FORTNIGHT', () => {
  /*
   * Not some of it. A fortnight half approved is a payment run nobody can
   * reason about, and the shortfall turns up in a payslip rather than on the
   * screen. The refusal is a 400 carrying the blockers, so the screen can
   * name the person and the day.
   */
  const period = routeBody(time, /timeTrackingRouter\.post\("\/pay-periods\/:start\/approve"/);
  assert.match(period, /if \(summary\.blockers\.length > 0\)/);
  assert.match(period, /\}, 400\)/);
  /* And the refusal is decided BEFORE anything is written. */
  assert.ok(
    period.indexOf('summary.blockers.length > 0') < period.indexOf('await approveOneEntry'),
    'shifts are approved before the period is checked for blockers',
  );
});

test('hours on no job are a blocker, and both directions are caught', () => {
  /*
   * `payroll cannot take these` is the existing rule for unallocated hours.
   * Over-allocation matters as much: a day split across jobs for more hours
   * than it is long bills a customer for time nobody worked.
   */
  assert.match(time, /function unallocatedOf\(entry: any\): number/);
  assert.match(time, /Math\.abs\(unallocated\) > 0\.01/);
  assert.match(time, /not on a job yet/);
  assert.match(time, /MORE than it is long/);
});

test('the fortnight is gathered once and used for both the view and the write', () => {
  // Otherwise the screen can show one fortnight while the approval takes another.
  assert.match(time, /async function entriesInPayPeriod\(period: PayPeriod\): Promise<any\[\]>/);
  for (const matcher of [
    /timeTrackingRouter\.get\("\/pay-periods\/:start"/,
    /timeTrackingRouter\.post\("\/pay-periods\/:start\/approve"/,
  ]) {
    assert.match(routeBody(time, matcher), /await entriesInPayPeriod\(period\)/);
  }
});

/* -- 4. one copy of the arithmetic and of the sums ------------------------ */

test('the server reads the SAME period module the screen does', () => {
  assert.match(time, /from "\.\/payPeriod\.ts"/);
  assert.match(hub, /from '\.\.\/lib\/weekDays'/);
  /* `weekDays` re-exports it, so a screen still imports the week from where it
     always did while the server reaches the same code. */
  const week = read('src/app/lib/weekDays.ts');
  assert.match(week, /export \{[\s\S]*?payPeriodOf[\s\S]*?\} from '\.\.\/\.\.\/\.\.\/supabase\/functions\/server\/payPeriod\.ts'/);
});

test('localDayStamp is no longer a second copy of localDay', () => {
  /*
   * There were three: `weekDays.ts` for the screens, `time-tracking.tsx` for
   * the server, and now `payPeriod.ts`. A pay-period boundary that disagrees
   * with the day a timesheet is filed under gains and loses days at its edges.
   */
  assert.match(time, /const localDayStamp = localDay;/);
  assert.doesNotMatch(time, /function localDayStamp\(when: Date = new Date\(\)\)/);
});

test('the allocation sum has one home', () => {
  assert.match(time, /function allocatedOf\(entry: any\): number/);
  const sums = time.match(/reduce\(\(s: number, a: any\) => s \+ Number\(a\.hours/g) || [];
  assert.equal(sums.length, 0, `${sums.length} inline allocation sums are left`);
});

/* -- 5. the screen ------------------------------------------------------- */

test('the payroll screen reads the fortnight from the server and can approve it', () => {
  assert.match(hub, /\/pay-periods\/\$\{encodeURIComponent\(key\)\}/);
  assert.match(hub, /\/pay-periods\/\$\{encodeURIComponent\(periodKey\)\}\/approve/);
  // Disabled rather than hopeful: the server already said whether it is ready.
  assert.match(hub, /disabled=\{periodBusy \|\| approvingPeriod \|\| !period\?\.readyToApprove\}/);
  // And the blockers are shown with a name and a day against them.
  assert.match(hub, /\{b\.employeeName\}/);
});

test('the payroll run spans the real fortnight, and the July 2026 dates are gone', () => {
  assert.doesNotMatch(hub, /periodStart: '2026-07-26'/);
  assert.doesNotMatch(hub, /periodEnd: '2026-08-08'/);
  /*
   * This asserted `const span = payPeriodOf(periodKey)` in the screen, which
   * was right for about an hour: the run became a SERVER record the same day
   * (`payroll_run:<periodStart>`), so the screen no longer builds a period for
   * one at all -- it names the fortnight and renders what comes back. That is
   * the stronger version of the same thing, so it is what is asserted.
   */
  assert.doesNotMatch(hub, /PAY-\$\{Date\.now\(\)\}/);
  assert.doesNotMatch(hub, /totalGross: Math\.round\(periodPay\)/);
  assert.match(hub, /void moveRun\(periodKey\)/);
  assert.match(hub, /\{run\.periodStart\}/);
});

test('the Payroll tile lands on the payroll tab', () => {
  /*
   * `UnifiedDashboard.handleNavigation` has always sent `?tab=payroll`, and
   * this page never read it -- so the owner's Payroll tile opened the employee
   * roster instead.
   */
  assert.match(hub, /new URLSearchParams\(window\.location\.search\)\.get\('tab'\)/);
  assert.match(hub, /if \(asked === 'payroll'\) return 'payroll';/);
  const dash = read('src/app/pages/UnifiedDashboard.tsx');
  assert.match(dash, /path: '\/hr-employee-hub', tab: 'payroll'/);
});

/* -- 6. the page is not for everyone ------------------------------------- */

test('a non-admin is refused the payroll screen', () => {
  /*
   * `time-tracking` is in PORTAL_ALLOWED_ROUTES for `employee` and
   * `routes.tsx` maps that route to this page, so a crew login can open it by
   * its own allowed route. The server refuses the data; this refuses the
   * screen.
   */
  assert.match(hub, /if \(!isAdmin && !isOwner\) \{/);
  assert.match(hub, /This screen is for administrators/);
  /* After `authLoading`, or an administrator is shown a refusal for the one
     render before their role lands. */
  assert.ok(
    hub.indexOf('if (authLoading)') < hub.indexOf('if (!isAdmin && !isOwner)'),
    'the refusal is decided before the role has loaded',
  );
});

/* ── approving one person ────────────────────────────────────────────────── */

const personRoute = () => routeBody(time, /timeTrackingRouter\.post\("\/pay-periods\/:start\/employees\/:employeeId\/approve"/);

test('ONE PERSON CAN BE APPROVED, and only their hours move', () => {
  /*
   * Eric, 2026-12-13: *"the time should also break down per person so i can
   * see and approve before a payroll screen"*.
   */
  const body = personRoute();
  assert.match(body, /const denial = requireAdmin\(c\);/, 'a non-admin could approve somebody');
  // Scoped to them, before anything is approved.
  assert.match(body, /String\(e\?\.employeeId \|\| ""\) === employeeId/);
  assert.match(body, /await approveOneEntry\(entry\)/);
  assert.doesNotMatch(body, /approved: true/, 'it writes its own approval instead of using the shared one');
});

test("a held shift refuses THAT PERSON, not the fortnight", () => {
  /*
   * The same whole-or-nothing rule as the period, scoped down: Codey having
   * an auto-closed Wednesday must not stop Michael being paid.
   */
  const body = personRoute();
  assert.match(body, /row\?\.blockers\?\.length/);
  assert.match(body, /is not ready for payroll/);
  assert.ok(
    body.indexOf('blockers?.length') < body.indexOf('await approveOneEntry'),
    'shifts are approved before the person is checked for blockers',
  );
});

test('readiness is decided on the SERVER, per person', () => {
  /*
   * So the button reflects what the route will actually do. The screen
   * guessing is how a control that 403s gets shipped.
   */
  assert.match(time, /row\.readyToApprove = row\.blockers\.length === 0 && row\.payableHours > 0;/);
  assert.match(time, /row\.blockers = blockers\.filter\(\(b\) => String\(b\.employeeId\) === String\(row\.employeeId\)\)/);
  // Every blocker says whose it is, or it could not be filtered.
  assert.match(time, /employeeId: id,\n          employeeName: name,/);
});

test('THE RUN FOLLOWS, however the hours were approved', () => {
  /*
   * Approving five people one at a time leaves the fortnight as approved as
   * pressing the big button once. One rule: a fortnight is approved when
   * nothing in it is waiting.
   */
  const body = personRoute();
  assert.match(body, /after\.totals\.payableHours <= 0 && after\.blockers\.length === 0/);
  assert.match(body, /await markRunApproved\(period/);
  /* Decided on a RE-READ, because whether the fortnight is clear is a question
     about what is approved now, not about what this request asked for. */
  assert.ok(
    body.indexOf('const after = summarisePayPeriod') < body.indexOf('markRunApproved'),
    'the run is marked from the state before this approval, not after it',
  );
});

test('the screen shows each person their own refusals and one button', () => {
  assert.match(hub, /\/employees\/\$\{encodeURIComponent\(id\)\}\/approve/);
  assert.match(hub, /disabled=\{approvingPerson !== null \|\| approvingPeriod \|\| !row\.readyToApprove\}/);
  // Their blockers, against the day, inside their own panel.
  assert.match(hub, /row\.blockers\.map/);
  // And the whole-fortnight button is still there above.
  assert.match(hub, /Approve this fortnight/);
});

/* ── weekly and fortnightly totals ───────────────────────────────────────── */

test('HOURS ARE COUNTED PER WEEK AS WELL AS PER FORTNIGHT', () => {
  /*
   * Eric, 2026-12-13: *"why dont i see a weekly total and bi weekly total of
   * hours"*. A fortnight total hides the thing overtime is judged on: 41 and
   * 41 is two weeks of overtime, 50 and 32 is one, and both read as 82.
   */
  assert.match(time, /payPeriodWeekOf\(period, when\)/);
  assert.match(time, /if \(week === 1\) row\.weekOneHours/);
  assert.match(time, /if \(week === 2\) row\.weekTwoHours/);
  // Summed across the team as well as held per person.
  assert.match(time, /weekOneHours: sum\(\(r\) => r\.weekOneHours\)/);
  assert.match(time, /weekTwoHours: sum\(\(r\) => r\.weekTwoHours\)/);
  // And the weeks' own dates come from the period, not the screen.
  assert.match(time, /weeks: payPeriodWeeks\(period\)\.map/);
});

test('the screen shows both weeks and the fortnight, and each person’s own', () => {
  assert.match(hub, /Week 1 ·/);
  assert.match(hub, /Week 2 ·/);
  assert.match(hub, /label: 'Fortnight'/);
  // Per person: their week one, their week two, their total.
  assert.match(hub, /\{row\.weekOneHours \?\? 0\} \+ \{row\.weekTwoHours \?\? 0\} = /);
});

/* ── the authoritative job record ────────────────────────────────────────── */

test('THE JOB STATUS COMES FROM THE RECORD THAT OWNS IT', () => {
  /*
   * Eric, 2026-12-13: *"i want to add a active job why are the all quoted?"*,
   * then *"fix the stale array everywhere else too"*.
   *
   * A work request exists twice — `wr:<id>`, which `persistWorkRequest` writes
   * and `advanceJobToActive` stamps, and the legacy `all_work_requests` array
   * beside it. Production, 2026-12-13: `wr_1795195448482_1wag8` was `approved`
   * on the record and `pending` in the array. Every screen reading this
   * function saw a live deposit-paid job as a pending enquiry.
   */
  const fn = time.slice(time.indexOf('export async function allWorkRequests('));
  const body = fn.slice(0, fn.indexOf('\n}\n'));

  // The legacy sources first, the authoritative record merged over the top.
  assert.match(body, /kv\.getByPrefix\("wr:"\)/);
  assert.ok(
    body.indexOf('kv.get("all_work_requests")') < body.indexOf('kv.getByPrefix("wr:")'),
    'the array is merged over the authoritative record, which is backwards',
  );
  assert.match(body, /byId\.set\(id, \{ \.\.\.\(byId\.get\(id\) \|\| \{\}\), \.\.\.r \}\)/);

  /*
   * A row that only ever reached the array must still be listed — two AUDIT
   * rows in production have no `wr:` record, and dropping them would change
   * what a receipt can be matched to.
   */
  assert.match(body, /if \(id && !byId\.has\(id\)\) byId\.set\(id, r\)/);
});

test('there is ONE answer to a job status, not two', () => {
  /*
   * The payroll picker had its own narrow version of this merge for about an
   * hour. It is folded back in, not left beside it: two answers to "what is
   * this job's status" is the fault being fixed.
   */
  assert.doesNotMatch(time, /workRequestsForBilling/, 'the narrow copy is still there');
  assert.match(time, /billableJobsFrom\(await allWorkRequests\(\), await pipelineRows\(\)\)/);
});

test('finished work is still excluded, by one test not three', () => {
  assert.match(time, /function jobIsFinished\(status: unknown\): boolean/);
  assert.match(time, /CLOSED_JOB_STATUSES\.includes\(s\)/);
  /* Covering the spellings the two lists use between them, rather than a third
     private copy of the list. */
  assert.match(time, /s\.startsWith\("complet"\)/);
  assert.match(time, /s\.startsWith\("cancel"\)/);
  assert.doesNotMatch(time, /new Set\(\["completed", "complete", "closed"/, 'the old private list is back');
});

test('the pay day reaches the screen', () => {
  assert.match(time, /payDayKey: localDay\(payDayFor\(period\)\)/);
  assert.match(hub, /Paid \{period\.period\.payDayLabel\}/);
});

