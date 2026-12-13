/**
 * THE FORTNIGHT A PAYMENT IS COMPUTED FROM.
 *
 * `hoursThisPeriod` used to mean "the last fourteen days from now". Ask on
 * Friday and again on Monday and six shifts are in both answers — fine for a
 * dashboard, wrong for the boundary an approval and a payment are built on.
 *
 * What these hold:
 *
 *   1. the anchor, and both sides of it — the arithmetic must not change sign
 *      at the anchor Monday
 *   2. periods TILE: no gap, no overlap, every day in exactly one, across
 *      three years and both daylight-saving changes a year
 *   3. a `YYYY-MM-DD` is a LOCAL day, because `new Date('2026-12-07')` is UTC
 *      and lands on the 6th here — which would file a period's own start key
 *      in the period before it
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  payPeriodOf, shiftPayPeriod, isInPayPeriod, payPeriodLabel,
  localDay, PAY_PERIOD_DAYS,
} from '../supabase/functions/server/payPeriod.ts';

const keys = (d: Date | string) => {
  const p = payPeriodOf(d);
  return [p.startKey, p.endKey];
};

/* ── the anchor ──────────────────────────────────────────────────────────── */

test('the period Eric chose is Mon 7 Dec to Sun 20 Dec 2026', () => {
  // The day he asked, a Saturday mid-period.
  assert.deepEqual(keys(new Date(2026, 11, 12, 14, 0)), ['2026-12-07', '2026-12-20']);
  // Its own first and last days land in it, including the Sunday that
  // `getDay() === 0` makes a trap everywhere else in this app.
  assert.deepEqual(keys(new Date(2026, 11, 7, 0, 0)), ['2026-12-07', '2026-12-20']);
  assert.deepEqual(keys(new Date(2026, 11, 20, 23, 59)), ['2026-12-07', '2026-12-20']);
  // And the next one begins the very next day.
  assert.deepEqual(keys(new Date(2026, 11, 21, 0, 1)), ['2026-12-21', '2027-01-03']);
});

test('before the anchor is the same arithmetic, not a special case', () => {
  /*
   * `Math.floor` on a negative week count is what makes this work: week -1
   * belongs to the period that STARTED a fortnight earlier, not the one that
   * contains the anchor. A `Math.trunc` here would put six days of early
   * December in the same period as late December.
   */
  assert.deepEqual(keys(new Date(2026, 11, 6, 12)), ['2026-11-23', '2026-12-06']);
  assert.deepEqual(keys(new Date(2026, 10, 23, 0)), ['2026-11-23', '2026-12-06']);
  assert.deepEqual(keys(new Date(2026, 10, 22, 23, 59)), ['2026-11-09', '2026-11-22']);
});

/* ── tiling ──────────────────────────────────────────────────────────────── */

test('PERIODS TILE — no gap, no overlap, three years either way', () => {
  let p = payPeriodOf(new Date(2025, 0, 6, 12));
  for (let i = 0; i < 78; i++) {
    const next = shiftPayPeriod(p.start, 1);
    assert.equal(
      next.startKey, localDay(p.endExclusive),
      `period after ${p.startKey} starts at ${next.startKey}, not ${localDay(p.endExclusive)}`,
    );
    /* Fourteen LOCAL days every time, including the fortnight that is 13 days
       and 23 hours long because the clocks went forward inside it. */
    const spanDays = Math.round((next.start.getTime() - p.start.getTime()) / 86400000);
    assert.equal(spanDays, PAY_PERIOD_DAYS, `${p.startKey} spans ${spanDays} days`);
    p = next;
  }
});

test('every day belongs to exactly one period, and knows which', () => {
  const d = new Date(2027, 0, 1, 12);
  for (let i = 0; i < 800; i++) {
    const p = payPeriodOf(d);
    assert.ok(
      isInPayPeriod(d, p.startKey),
      `${localDay(d)} was given period ${p.startKey} and is not in it`,
    );
    // Not in either neighbour, which is what "no overlap" actually means.
    assert.equal(isInPayPeriod(d, shiftPayPeriod(p.start, -1).startKey), false, localDay(d));
    assert.equal(isInPayPeriod(d, shiftPayPeriod(p.start, 1).startKey), false, localDay(d));
    d.setDate(d.getDate() + 1);
  }
});

test('the daylight-saving fortnights keep their fourteen days', () => {
  // Clocks forward 8 Mar 2026 and 14 Mar 2027; back 1 Nov 2026 and 7 Nov 2027.
  for (const day of [new Date(2026, 2, 9, 12), new Date(2026, 10, 2, 12),
                     new Date(2027, 2, 15, 12), new Date(2027, 10, 8, 12)]) {
    const p = payPeriodOf(day);
    assert.equal(p.start.getHours(), 0, `${p.startKey} does not start at local midnight`);
    assert.equal(p.end.getHours(), 0, `${p.endKey} does not end at local midnight`);
    const span = Math.round((p.endExclusive.getTime() - p.start.getTime()) / 86400000);
    assert.equal(span, PAY_PERIOD_DAYS, `${p.startKey} spans ${span} days`);
  }
});

/* ── the boundary a filter uses ──────────────────────────────────────────── */

test('the last day is included WHOLE, and the next is not included at all', () => {
  /*
   * The reason `endExclusive` is returned rather than left to each caller:
   * `end` is the Sunday at MIDNIGHT, so filtering `<= end` silently drops
   * every shift worked on the last day of the fortnight. A fortnight of hours
   * minus its final Sunday is the kind of shortfall somebody finds in a
   * payslip.
   */
  assert.equal(isInPayPeriod(new Date(2026, 11, 7, 0, 0, 0), '2026-12-07'), true);
  assert.equal(isInPayPeriod(new Date(2026, 11, 20, 23, 59, 59), '2026-12-07'), true);
  assert.equal(isInPayPeriod(new Date(2026, 11, 21, 0, 0, 0), '2026-12-07'), false);
  assert.equal(isInPayPeriod(new Date(2026, 11, 6, 23, 59, 59), '2026-12-07'), false);
  assert.equal(isInPayPeriod('not a date', '2026-12-07'), false);
});

/* ── a key is a local day ────────────────────────────────────────────────── */

test('a YYYY-MM-DD is read as a local day, not as UTC', () => {
  /*
   * `new Date('2026-12-07')` is midnight UTC, which is 7pm on the 6th in New
   * Hampshire — so a period asked for by its OWN start key would answer with
   * the period before it. Every call the screen and the approval route make
   * passes a key.
   */
  assert.deepEqual(keys('2026-12-07'), ['2026-12-07', '2026-12-20']);
  assert.deepEqual(keys('2026-12-20'), ['2026-12-07', '2026-12-20']);
  assert.deepEqual(keys('2026-12-21'), ['2026-12-21', '2027-01-03']);
  assert.equal(shiftPayPeriod('2026-12-07', -1).startKey, '2026-11-23');
  assert.equal(shiftPayPeriod('2026-12-07', 1).startKey, '2026-12-21');
});

test('the label says which fortnight, short when it is one month', () => {
  assert.equal(payPeriodLabel(payPeriodOf('2026-12-07')), '7 – 20 Dec 2026');
  assert.equal(payPeriodLabel(payPeriodOf('2026-12-21')), '21 Dec – 3 Jan 2027');
});
