/**
 * HR tracks 1099 contractors as well as W-2 employees.
 *
 * Eric, 2026-12-03: "hr keeps track of 1099 eymployees" — "as well".
 *
 * The fixtures are the two people actually on the roster: Eric as w2 at
 * $100/hr with an EMPTY email, and Codey Parsons as w9 at $30/hr. The empty
 * email is why the roster has to be matched on name as well as id.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import {
  REPORTABLE_1099_DOLLARS, workerKindOf, splitByWorkerType, contractorNote,
} from '../supabase/functions/server/contractorPay.ts';

/** The roster, as production holds it. */
const roster = () => ([
  {
    id: '1a9f3ae4-0d46-4824-8d13-05c2193ca5e9',
    firstName: 'ericerb555', lastName: '', email: '',
    workerType: 'w2', payRate: 100,
  },
  {
    id: 'c5f254de-eecd-4d21-9651-ce15e3c6cc77',
    firstName: 'Codey', lastName: 'Parsons', email: 'codey.parsons@yahoo.com',
    workerType: 'w9', payRate: 30, billRate: 65,
  },
]);

/** The timesheet records, which carry no worker type at all. */
const timesheets = () => ([
  { id: '1a9f3ae4-0d46-4824-8d13-05c2193ca5e9', name: 'ericerb555', payRate: 100 },
  { id: 'c5f254de-eecd-4d21-9651-ce15e3c6cc77', name: 'Codey Parsons', email: 'codey.parsons@yahoo.com', payRate: 30 },
]);

/** What /payroll-report already produced. Its figures are taken, not redone. */
const payroll = (codeyGross = 900) => ([
  { employeeId: '1a9f3ae4-0d46-4824-8d13-05c2193ca5e9', employeeName: 'ericerb555', totalHours: 40, grossPay: 4000 },
  { employeeId: 'c5f254de-eecd-4d21-9651-ce15e3c6cc77', employeeName: 'Codey Parsons', totalHours: 30, grossPay: codeyGross },
]);

/* ── which kind of worker ────────────────────────────────────────────────── */

test('THE ROSTER DECIDES, because the timesheet does not know', () => {
  /* Codey is w9 on the roster and his `time_employee:` record carries no
     worker type — which is the whole reason the roster has to be joined. */
  assert.equal(workerKindOf(timesheets()[1], roster()), 'w9');
  assert.equal(workerKindOf(timesheets()[0], roster()), 'w2');
});

test("matched on NAME too, or the owner's own hours read as unknown", () => {
  /*
   * Eric's roster row has an id and an EMPTY email, and his timesheet row has
   * a name. Without the name fallback his own hours would be unclassified.
   */
  assert.equal(workerKindOf({ name: 'ericerb555' }, roster()), 'w2');
  assert.equal(workerKindOf({ name: 'Codey Parsons' }, roster()), 'w9');
});

test('matched on email where there is one', () => {
  assert.equal(workerKindOf({ email: 'CODEY.PARSONS@YAHOO.COM' }, roster()), 'w9');
});

test('UNKNOWN IS ITS OWN ANSWER, not quietly W-2', () => {
  /*
   * The one judgement in the module. `employeeRates` defaults an unknown to
   * BURDENED, which overstates a cost — safe in that direction. Defaulting to
   * W-2 here would quietly drop a contractor out of the 1099 list, and a
   * missing filing is something somebody finds out about later.
   */
  assert.equal(workerKindOf({ id: 'nobody', name: 'Nobody' }, roster()), 'unknown');
  assert.equal(workerKindOf({ name: 'Codey Parsons' }, []), 'unknown');
  assert.equal(workerKindOf({ name: 'X' }, null), 'unknown');
});

test('only the exact spelling w9 counts as a contractor', () => {
  /*
   * `HREmployeeHub` coerces anything that is not exactly 'w9' back to 'w2', so
   * a row saying "1099" is already filed as an employee there. Reading it as a
   * contractor here would make the two screens disagree.
   */
  for (const workerType of ['1099', 'contractor', 'w-9', '', null, undefined]) {
    const odd = [{ id: 'x', firstName: 'Odd', lastName: 'One', workerType }];
    assert.equal(workerKindOf({ id: 'x' }, odd), 'unknown', JSON.stringify(workerType));
  }

  /*
   * Case and surrounding whitespace ARE forgiven, and that is not laxness:
   * production stores `"business_zip": "03079 "` and `"business_city":
   * "Salem "` with trailing spaces in `service_area_settings_anonymous`. Real
   * stored data has them, so refusing `'W9 '` would misfile a contractor over
   * a space nobody typed on purpose.
   */
  for (const workerType of ['W9', 'W9 ', ' w9', 'w9\n']) {
    assert.equal(workerKindOf({ id: 'x' }, [{ id: 'x', workerType }]), 'w9',
      JSON.stringify(workerType));
  }
});

/* ── the split ───────────────────────────────────────────────────────────── */

test("CODEY'S PAY IS COUNTED AS CONTRACTOR PAY, Eric's as employee pay", () => {
  const out = splitByWorkerType(payroll(), roster(), timesheets());
  assert.equal(out.contractors.length, 1);
  assert.equal(out.contractors[0].employeeName, 'Codey Parsons');
  assert.equal(out.contractorGross, 900);
  assert.equal(out.employees.length, 1);
  assert.equal(out.employeeGross, 4000);
  assert.deepEqual(out.unclassified, []);
});

test('IT TAKES THE REPORT’S OWN GROSS, rather than recomputing it', () => {
  /*
   * There is one gross-pay calculation in this system and it lives in
   * /payroll-report. A second here would be two answers to "what were they
   * paid". So a row whose gross disagrees with hours × rate is carried as
   * given — 30 hours at $30 would be $900, and this says $1,234.
   */
  const odd = payroll(1234.56);
  const out = splitByWorkerType(odd, roster(), timesheets());
  assert.equal(out.contractorGross, 1234.56);
});

test('THE $600 THRESHOLD, at the boundary', () => {
  assert.equal(REPORTABLE_1099_DOLLARS, 600);
  assert.equal(splitByWorkerType(payroll(599.99), roster(), timesheets()).needing1099.length, 0);
  assert.equal(splitByWorkerType(payroll(600), roster(), timesheets()).needing1099.length, 1,
    'at the threshold counts');
  assert.equal(splitByWorkerType(payroll(600.01), roster(), timesheets()).needing1099.length, 1);
});

test('a W-2 employee over $600 is not a 1099', () => {
  const out = splitByWorkerType(payroll(), roster(), timesheets());
  assert.equal(out.employees[0].grossPay, 4000);
  assert.equal(out.employees[0].reportable, false);
  assert.equal(out.needing1099.length, 1, 'only Codey');
});

test('somebody with no roster row is counted but not classified', () => {
  const rows = [...payroll(), { employeeId: 'ghost', employeeName: 'Ghost', totalHours: 8, grossPay: 320 }];
  const out = splitByWorkerType(rows, roster(), timesheets());
  assert.equal(out.unclassified.length, 1);
  assert.equal(out.unclassifiedGross, 320);
  /* And they are in neither total, which is the point of a third bucket. */
  assert.equal(out.contractorGross, 900);
  assert.equal(out.employeeGross, 4000);
});

test('rubbish and absence produce an empty summary, not a crash', () => {
  for (const rows of [null, undefined, 'nope', 42, [null, undefined]]) {
    const out = splitByWorkerType(rows as any, roster(), timesheets());
    assert.deepEqual(out.rows, []);
    assert.equal(out.contractorGross, 0);
  }
});

/* ── the line the report prints ──────────────────────────────────────────── */

test('the note says the figure and whether anybody is over the threshold', () => {
  const note = contractorNote(splitByWorkerType(payroll(), roster(), timesheets()));
  assert.match(note, /1 contractor paid \$900\.00/);
  assert.match(note, /1 at or over the \$600 reporting threshold/);
});

test('under the threshold it says so rather than staying silent', () => {
  const note = contractorNote(splitByWorkerType(payroll(120), roster(), timesheets()));
  assert.match(note, /none over the \$600 reporting threshold/);
});

test('AN INCOMPLETE TOTAL ADMITS IT', () => {
  /*
   * A total that silently excludes somebody is worse than one that says it is
   * incomplete — the same reason the needs-you panel distinguishes "nothing
   * needs you" from "we could not find out".
   */
  const rows = [...payroll(), { employeeId: 'ghost', employeeName: 'Ghost', grossPay: 320, totalHours: 8 }];
  const note = contractorNote(splitByWorkerType(rows, roster(), timesheets()));
  assert.match(note, /1 worker with no worker type set/);
  assert.match(note, /not counted either way/);
});

test('no contractors at all says that plainly', () => {
  const onlyEric = [payroll()[0]];
  assert.equal(
    contractorNote(splitByWorkerType(onlyEric, roster(), timesheets())),
    'No 1099 contractors in this period.',
  );
});

/* ── and the report uses it ──────────────────────────────────────────────── */

test('THE PAYROLL REPORT SPLITS BY WORKER TYPE, and returns it', () => {
  /*
   * Today's recurring fault, six times over: something correct and
   * unreachable. A split nobody returns is the seventh.
   */
  const report = readFileSync('supabase/functions/server/time-tracking.tsx', 'utf8')
    .split('\r\n').join('\n');
  assert.match(report, /import \{ splitByWorkerType, contractorNote \}/);
  assert.match(report, /splitByWorkerType\(payrollByEmployee, rosterRows, employees\)/,
    'it has to be handed the figures the report already computed');
  assert.match(report, /byWorkerType,/, 'and the response has to carry it');
});

test('IT JOINS THE ROSTER, because the timesheet has no worker type', () => {
  const report = readFileSync('supabase/functions/server/time-tracking.tsx', 'utf8');
  assert.match(report, /kv\.getByPrefix\("hr_employees_"\)/,
    'workerType lives on the roster, not on time_employee:');
  /* Flattened, because hr_employees_<owner> stores an array per key. */
  assert.match(report, /\.flatMap\(\(r: any\) => \(Array\.isArray\(r\) \? r : \[r\]\)\)/);
});

test('A FAILED ROSTER READ MUST NOT FAIL PAYROLL', () => {
  /*
   * Without the roster everybody reads as unclassified, which is visibly
   * incomplete rather than silently wrong — and `byWorkerType` comes back null
   * so a screen can tell "no contractors" from "we could not find out".
   */
  const report = readFileSync('supabase/functions/server/time-tracking.tsx', 'utf8')
    .split('\r\n').join('\n');
  const block = report.slice(report.indexOf('let byWorkerType'), report.indexOf('// Calculate totals'));
  assert.match(block, /catch \(err: any\) \{/, 'the split has to be best effort');
  assert.ok(!/throw/.test(block), 'and must not throw');
  assert.match(report, /let byWorkerType: any = null;/, 'null means we could not ask');
});

test('the gross is NOT recomputed anywhere in the split', () => {
  /* One gross-pay calculation in the system. A second would be two answers to
     "what were they paid", which is the fault this codebase keeps finding. */
  const mod = readFileSync('supabase/functions/server/contractorPay.ts', 'utf8');
  assert.ok(!/totalHours\s*\*/.test(mod), 'hours × rate must not appear here');
  assert.ok(!/payRate\s*\*/.test(mod));
});
