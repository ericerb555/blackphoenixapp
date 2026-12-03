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
