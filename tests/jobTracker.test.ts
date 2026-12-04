/**
 * The job tracker's arithmetic, which decides money.
 *
 * The figures here are the live ones, 2026-12-03: Codey on $30/h with a $65
 * bill rate, Eric on $100/h with NO bill rate, and a 30% burden in
 * `pricing_config:global`. The point of using real numbers is that the first
 * test states the thing the whole feature exists to make visible — an hour
 * that is paid $30 costs $39 and is sold for $65 — and would fail if any one
 * of those three stopped being distinguishable from the others.
 */

import test from 'node:test';
import assert from 'node:assert/strict';

import { trackJob, hoursByPerson, type TrackerEmployee } from '../supabase/functions/server/jobTracker.ts';

const JOB = 'wr_michael';
const CODEY = 'emp_codey';
const ERIC = 'emp_eric';

const roster = new Map<string, TrackerEmployee>([
  [CODEY, { name: 'Codey Parsons', wage: 30, billRate: 65 }],
  // The live case: a rate to pay him and nothing saying what he sells for.
  [ERIC, { name: 'Eric Erb', wage: 100, billRate: null }],
]);

const shift = (employeeId: string, hours: number, workOrderId = JOB, status = 'completed') => ({
  employeeId, status, allocations: [{ workOrderId, hours }],
});

const base = {
  workRequestId: JOB,
  employeeById: roster,
  burdenFactor: 1.3,
  burdenConfigured: true,
  quotedHours: null as number | null,
  materialOrders: 1,
};

test('WAGE, COST AND BILL ARE THREE DIFFERENT NUMBERS', () => {
  const t = trackJob({ ...base, timeEntries: [shift(CODEY, 10)] });
  const codey = t.people[0];
  assert.equal(codey.wage, 30, 'what he is paid');
  assert.equal(codey.costRate, 39, 'what the hour costs at 30% burden');
  assert.equal(codey.billRate, 65, 'what the customer is charged');
  assert.equal(t.labourCost, 390);
  assert.equal(t.labourBill, 650);
});

test('burden is applied exactly once', () => {
  // 1.3 once is 39. Twice would be 50.7, and nothing on screen would say so.
  const t = trackJob({ ...base, timeEntries: [shift(CODEY, 1)] });
  assert.equal(t.labourCost, 39);
  assert.notEqual(t.labourCost, 50.7);
});

test('with no burden configured the cost is the wage, and it says so', () => {
  const t = trackJob({
    ...base, burdenFactor: 1, burdenConfigured: false, timeEntries: [shift(CODEY, 10)],
  });
  assert.equal(t.labourCost, 300);
  assert.ok(t.gaps.some((g) => /no labour burden is configured/i.test(g)));
});

test('A MISSING BILL RATE IS UNKNOWN, NEVER ZERO', () => {
  const t = trackJob({ ...base, timeEntries: [shift(ERIC, 8)] });
  // His cost is known — 100 x 1.3 — so the company is out $1,040.
  assert.equal(t.labourCost, 1040);
  // What it should have charged is not known, and must not read as "we
  // charged nothing", which is what a zero here would mean.
  assert.equal(t.labourBill, 0);
  assert.equal(t.hoursUnpriced, 8);
  assert.ok(t.gaps.some((g) => /8h worked by somebody with no bill rate/i.test(g)));
});

test('a missing pay rate is counted, not treated as free labour', () => {
  const t = trackJob({
    ...base,
    employeeById: new Map([['ghost', { name: 'No Rate', wage: null, billRate: 80 }]]),
    timeEntries: [shift('ghost', 5)],
  });
  assert.equal(t.labourCost, 0);
  assert.equal(t.hoursUncosted, 5);
  assert.equal(t.labourBill, 400);
  assert.ok(t.gaps.some((g) => /no pay rate/i.test(g)));
});

test('only hours allocated to THIS job are counted', () => {
  const t = trackJob({
    ...base,
    timeEntries: [shift(CODEY, 6), shift(CODEY, 9, 'wr_somebody_else')],
  });
  assert.equal(t.hours, 6);
  assert.equal(t.labourCost, 234);
});

test('an entry still under review is left out — a guess is not a measurement', () => {
  const t = trackJob({
    ...base,
    timeEntries: [shift(CODEY, 6), shift(CODEY, 100, JOB, 'review')],
  });
  assert.equal(t.hours, 6);
});

test('several shifts by the same person add up into one line', () => {
  const t = trackJob({ ...base, timeEntries: [shift(CODEY, 6.28), shift(CODEY, 4.56)] });
  assert.equal(t.people.length, 1);
  assert.equal(t.people[0].hours, 10.84);     // the real two days
  assert.equal(t.labourCost, 422.76);          // 10.84 x 39
  assert.equal(t.labourBill, 704.6);           // 10.84 x 65
});

test('hours over the quote are reported as a percentage, over and under', () => {
  const over = trackJob({ ...base, quotedHours: 10, timeEntries: [shift(CODEY, 13)] });
  assert.equal(over.hoursVariance, 30);
  const under = trackJob({ ...base, quotedHours: 10, timeEntries: [shift(CODEY, 8)] });
  assert.equal(under.hoursVariance, -20);
});

test('a quote with no hours cannot be compared, and says that rather than 0%', () => {
  const t = trackJob({ ...base, quotedHours: null, timeEntries: [shift(CODEY, 13)] });
  assert.equal(t.hoursVariance, null);
  assert.ok(t.gaps.some((g) => /recorded no labour hours/i.test(g)));
});

test('a job nobody has clocked against says so instead of reading as free', () => {
  const t = trackJob({ ...base, timeEntries: [] });
  assert.equal(t.hours, 0);
  assert.equal(t.labourCost, 0);
  assert.ok(t.gaps.some((g) => /no hours have been clocked/i.test(g)));
});

test('materials with no purchase order are unknown, not zero', () => {
  const t = trackJob({ ...base, materialOrders: 0, timeEntries: [shift(CODEY, 1)] });
  assert.ok(t.gaps.some((g) => /material cost is unknown rather than zero/i.test(g)));
});

test('the busiest person is listed first', () => {
  const t = trackJob({ ...base, timeEntries: [shift(CODEY, 2), shift(ERIC, 9)] });
  assert.equal(t.people[0].name, 'Eric Erb');
  assert.equal(t.people[1].name, 'Codey Parsons');
});

test('hoursByPerson ignores allocations with no usable hours', () => {
  const m = hoursByPerson(JOB, [
    { employeeId: CODEY, allocations: [{ workOrderId: JOB, hours: 0 }] },
    { employeeId: CODEY, allocations: [{ workOrderId: JOB, hours: 'nonsense' }] },
    { employeeId: CODEY, allocations: [{ workOrderId: JOB, hours: 3 }] },
  ]);
  assert.equal(m.get(CODEY), 3);
});

/* ── hours on no job at all ──────────────────────────────────────────────── */

import { unassignedHours } from '../supabase/functions/server/jobTracker.ts';

/** The three entries production actually held on 2026-12-03. */
const LIVE_ENTRIES = () => ([
  { employeeId: ERIC, employeeName: 'ericerb555', totalHours: 169.17, status: 'completed', allocations: [] },
  { employeeId: CODEY, employeeName: 'Codey Parsons', totalHours: 4.56, status: 'completed', allocations: [] },
  { employeeId: CODEY, employeeName: 'Codey Parsons', totalHours: 6.28, status: 'completed', allocations: [] },
]);

test('THE LIVE CASE: 180 hours logged and not one of them on a job', () => {
  /*
   * This is the whole of Eric's question. `trackJob` reported 0h actual on
   * every job and was correct — the hours existed and belonged to nothing, so
   * they were in none of its answers and on none of its screens.
   */
  const out = unassignedHours(LIVE_ENTRIES());
  assert.equal(out.hours, 180.01);
  assert.equal(out.entries, 3);
  assert.equal(out.people.length, 2);
});

test('ONE BAD ENTRY DOMINATES THE NUMBER, so it is reported separately', () => {
  /*
   * 169.17 hours is a single entry running 28 Aug to 4 Sep: a forgotten
   * punch-out, not a week of work. Without naming it, "180 hours on no job"
   * is a frightening number that means something quite different.
   */
  const out = unassignedHours(LIVE_ENTRIES());
  assert.equal(out.longestEntryHours, 169.17);
  assert.equal(out.longestEntryWho, 'ericerb555');
});

test('people are listed heaviest first, with their entry counts', () => {
  const out = unassignedHours(LIVE_ENTRIES());
  assert.equal(out.people[0].name, 'ericerb555');
  assert.equal(out.people[0].entries, 1);
  assert.equal(out.people[1].name, 'Codey Parsons');
  assert.equal(out.people[1].hours, 10.84, "Codey's two shifts are added together");
  assert.equal(out.people[1].entries, 2);
});

test('A FULLY ALLOCATED ENTRY IS NOT UNASSIGNED', () => {
  const out = unassignedHours([
    { employeeId: CODEY, employeeName: 'Codey Parsons', totalHours: 8, status: 'completed',
      allocations: [{ workOrderId: JOB, hours: 8 }] },
  ]);
  assert.equal(out.hours, 0);
  assert.equal(out.entries, 0);
  assert.deepEqual(out.people, []);
});

test('PARTIAL ALLOCATION LEAVES THE REMAINDER, which is just as absent', () => {
  /*
   * Six of eight hours costed to a job leaves two hours nowhere. Those two are
   * as missing from the job's cost as a whole unallocated shift would be.
   */
  const out = unassignedHours([
    { employeeId: CODEY, employeeName: 'Codey Parsons', totalHours: 8, status: 'completed',
      allocations: [{ workOrderId: JOB, hours: 6 }] },
  ]);
  assert.equal(out.hours, 2);
  assert.equal(out.entries, 1);
});

test('an OVER-allocated entry can never produce negative unassigned time', () => {
  const out = unassignedHours([
    { employeeId: CODEY, employeeName: 'Codey', totalHours: 8, status: 'completed',
      allocations: [{ workOrderId: JOB, hours: 6 }, { workOrderId: 'wr_other', hours: 5 }] },
  ]);
  assert.equal(out.hours, 0);
});

test('an allocation with no job on it does not count as allocated', () => {
  /* A row with hours and no workOrderId attaches those hours to nothing. */
  const out = unassignedHours([
    { employeeId: CODEY, employeeName: 'Codey', totalHours: 8, status: 'completed',
      allocations: [{ workOrderId: '', hours: 8 }] },
  ]);
  assert.equal(out.hours, 8);
});

test('an entry still under review is skipped, as everywhere else here', () => {
  /* It carries a placeholder finish time; counting it puts a guess in a figure. */
  const out = unassignedHours([
    { employeeId: CODEY, employeeName: 'Codey', totalHours: 99, status: 'review', allocations: [] },
  ]);
  assert.equal(out.hours, 0);
  assert.equal(out.entries, 0);
});

test('rubbish in gives an empty answer rather than a crash', () => {
  for (const rows of [null, undefined, [], [null], [{}], 'nope' as any]) {
    const out = unassignedHours(rows as any);
    assert.equal(out.hours, 0);
    assert.equal(out.longestEntryHours, 0);
  }
  /* A shift that is still running has no hours yet, and is not "unassigned". */
  assert.equal(unassignedHours([{ totalHours: 0, status: 'active', allocations: [] }]).hours, 0);
});

test('the unassigned total is NEVER folded into a job', () => {
  /*
   * Guessing which job a loose hour belonged to is the invention this whole
   * module exists to avoid. `trackJob` must still report nothing for a job
   * whose only candidate hours are unallocated.
   */
  const employees = new Map<string, TrackerEmployee>([
    [CODEY, { name: 'Codey Parsons', wage: 30, billRate: 65 }],
  ]);
  const tracked = trackJob({
    workRequestId: JOB,
    timeEntries: LIVE_ENTRIES(),
    employeeById: employees,
    burdenFactor: 1.3,
    burdenConfigured: true,
    quotedHours: 40,
    materialOrders: 0,
  });
  assert.equal(tracked.hours, 0, 'loose hours stay off the job');
  assert.equal(tracked.labourCost, 0);
});

/* ── and the hours stop arriving loose in the first place ────────────────── */

import { readFileSync } from 'node:fs';

test('PUNCH-IN FILLS IN THE JOB when exactly one is booked for today', () => {
  /*
   * The cause of all of the above: punching in with no job was accepted in
   * silence, and punch-out seeds the allocation FROM `projectId` — null in,
   * empty allocation out. The hours were real, paid, and on nothing.
   */
  const src = readFileSync('supabase/functions/server/time-tracking.tsx', 'utf8')
    .split('\r\n').join('\n');

  const block = src.slice(src.indexOf('let jobDefaulted = false;'), src.indexOf('if (askedForJob) {'));
  assert.ok(block.length > 0, 'the default moved — re-read this file');

  assert.match(block, /localDayStamp\(\)/, "only TODAY's bookings may stand in");
  assert.match(block, /bookedToday\.length === 1/,
    'exactly one — two bookings is a real choice and must not be decided by sort order');
  assert.match(block, /new Set\(/, 'two appointments on one job is still one job');
  assert.match(block, /catch \(err: any\)/, 'and a failed lookup must never block a punch-in');

  /* The validation still runs on the filled-in job, exactly as if named. */
  assert.ok(src.indexOf('let jobDefaulted = false;') < src.indexOf('const allowed = mayUseJob({'),
    'the default is decided before the access check, never after it');
});

test('a filled-in job is RECORDED as filled in, not passed off as a choice', () => {
  const src = readFileSync('supabase/functions/server/time-tracking.tsx', 'utf8');
  assert.match(src, /jobDefaulted,/,
    'the entry has to carry how its job was decided, or no figure can be traced');
});

test('punching in with NO job is still allowed', () => {
  /*
   * Deliberate, and the reason the fix is a default rather than a requirement:
   * shop time, training and material runs are real hours with no job, and a
   * crew member who cannot clock in is a worse problem than hours that need
   * sorting out later. The guard must stay conditional.
   */
  const src = readFileSync('supabase/functions/server/time-tracking.tsx', 'utf8')
    .split('\r\n').join('\n');
  assert.match(src, /if \(askedForJob\) \{/,
    'the job check is conditional on there being a job');
  assert.ok(!/no job was selected/i.test(src), 'nothing refuses a jobless punch-in');
});

test('THE TRACKER RETURNS THE LOOSE HOURS, or nobody would ever see them', () => {
  /* Built, correct and unreachable is this codebase's commonest fault. */
  const index = readFileSync('supabase/functions/server/index.tsx', 'utf8')
    .split('\r\n').join('\n');
  assert.match(index, /import \{ trackJob, unassignedHours/);
  assert.match(index, /const unassigned = unassignedHours\(\(timeEntries as any\[\]\) \|\| \[\]\);/);
  assert.match(index, /jobs, burdenConfigured: burden\.configured, unassigned/,
    'and the response has to carry it');

  const panel = readFileSync('src/app/components/JobTrackerPanel.tsx', 'utf8')
    .split('\r\n').join('\n');
  assert.match(panel, /setUnassigned\(/, 'the panel has to read it');
  assert.match(panel, /clocked on no job/, 'and put it on the screen');
  assert.match(panel, /unassigned\.longestEntryHours > 24/,
    'a single entry longer than a day is called out as a missed punch-out');
});
