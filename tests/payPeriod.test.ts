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
  payPeriodWeeks, payPeriodWeekOf, payDayFor, payDayLabel, payDayMovedFrom,
  PAY_DAY_HOLIDAYS,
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

/* ── the two weeks inside it ─────────────────────────────────────────────── */

test('A FORTNIGHT IS TWO WEEKS, AND THEY TILE IT EXACTLY', () => {
  /*
   * Eric, 2026-12-13: *"why dont i see a weekly total and bi weekly total of
   * hours"*. Overtime is a weekly question, so the week has to be a real
   * boundary rather than a label on half the total.
   */
  const p = payPeriodOf('2026-12-07');
  const [one, two] = payPeriodWeeks(p);

  assert.deepEqual([one.startKey, one.endKey], ['2026-12-07', '2026-12-13']);
  assert.deepEqual([two.startKey, two.endKey], ['2026-12-14', '2026-12-20']);
  assert.equal(one.index, 1);
  assert.equal(two.index, 2);
  // Week two begins the day after week one ends, and the period ends with it.
  assert.equal(localDay(p.endExclusive), '2026-12-21');
});

test('every day of the fortnight lands in week one or week two', () => {
  const p = payPeriodOf('2026-12-07');
  const seen = { 1: 0, 2: 0 } as Record<number, number>;
  const d = new Date(p.start);
  for (let i = 0; i < 14; i++) {
    const week = payPeriodWeekOf(p, d);
    assert.notEqual(week, 0, `${localDay(d)} is in neither week`);
    seen[week] += 1;
    d.setDate(d.getDate() + 1);
  }
  assert.deepEqual(seen, { 1: 7, 2: 7 }, 'the weeks are not seven days each');
});

test('a day outside the fortnight is in neither week', () => {
  /* Zero rather than a throw: a shift filed outside the period is a data
     question, and the caller already decides what to do with hours it cannot
     place. */
  const p = payPeriodOf('2026-12-07');
  assert.equal(payPeriodWeekOf(p, new Date(2026, 11, 6, 23, 59)), 0);
  assert.equal(payPeriodWeekOf(p, new Date(2026, 11, 21, 0, 0)), 0);
  assert.equal(payPeriodWeekOf(p, 'not a date'), 0);
});

test('the boundary between the weeks is midnight, not the end of day seven', () => {
  const p = payPeriodOf('2026-12-07');
  assert.equal(payPeriodWeekOf(p, new Date(2026, 11, 13, 23, 59, 59)), 1);
  assert.equal(payPeriodWeekOf(p, new Date(2026, 11, 14, 0, 0, 0)), 2);
});

test('a fortnight containing a clock change still has two seven-day weeks', () => {
  for (const day of ['2027-03-08', '2027-11-01']) {
    const p = payPeriodOf(day);
    const [one, two] = payPeriodWeeks(p);
    for (const w of [one, two]) {
      const span = Math.round((w.end.getTime() - w.start.getTime()) / 86400000);
      assert.equal(span, 6, `${w.startKey} spans ${span} days from start to end`);
      assert.equal(w.start.getHours(), 0, `${w.startKey} does not start at local midnight`);
    }
    /* And they still MEET: week two starts the day after week one ends, even
       when the hour between them went missing or happened twice. */
    const dayAfterWeekOne = new Date(one.end);
    dayAfterWeekOne.setDate(dayAfterWeekOne.getDate() + 1);
    assert.equal(two.startKey, localDay(dayAfterWeekOne));
  }
});

/* ── the Friday it is paid on ────────────────────────────────────────────── */

test('PAY WAS LAST FRIDAY, AND THE ARITHMETIC AGREES', () => {
  /*
   * Eric, 2026-12-13: *"you can set pay periods to pay was last friday"*.
   * Last Friday was 11 December. The period before the current one closed on
   * Sunday 6 December, so it was paid five days later — which is exactly what
   * he said, and it confirms the anchor he chose.
   */
  assert.equal(localDay(payDayFor(payPeriodOf('2026-11-23'))), '2026-12-11');
  /*
   * The one he is standing in would be Friday the 25th — Christmas Day — so
   * Eric moved it: *"move the pay day to thursday the 24th"*. The planned
   * Friday is still what the arithmetic produces, and `payDayMovedFrom` is
   * what says so.
   */
  assert.equal(payDayMovedFrom(payPeriodOf('2026-12-07')), '2026-12-25');
  assert.equal(localDay(payDayFor(payPeriodOf('2026-12-07'))), '2026-12-24');
  assert.equal(localDay(payDayFor(payPeriodOf('2026-12-21'))), '2027-01-08');
});

test('every pay day is a Friday unless a holiday moved it', () => {
  /*
   * The period always ends on a Sunday, so five days later is always a Friday
   * — asserted across clock changes, where day arithmetic usually breaks. The
   * exception is a Friday in `PAY_DAY_HOLIDAYS`, which pays earlier, and that
   * is the only thing allowed to produce another weekday.
   */
  let p = payPeriodOf('2026-01-05');
  for (let i = 0; i < 52; i++) {
    const day = payDayFor(p);
    const moved = payDayMovedFrom(p);
    if (moved) {
      assert.ok(day.getTime() < new Date(`${moved}T12:00:00`).getTime(), `${localDay(day)} did not move earlier`);
    } else {
      assert.equal(day.getDay(), 5, `${localDay(day)} is not a Friday and nothing moved it`);
    }
    assert.equal(day.getHours(), 0, `${localDay(day)} is not at local midnight`);
    p = shiftPayPeriod(p.start, 1);
  }
});

test('the pay day comes after the period it pays for', () => {
  const p = payPeriodOf('2026-12-07');
  assert.ok(payDayFor(p).getTime() > p.end.getTime(), 'a period is paid before it ends');
  // And before the next period's own pay day, obviously, but worth pinning.
  assert.ok(payDayFor(p).getTime() < payDayFor(shiftPayPeriod(p.start, 1)).getTime());
});

test('the label says which day, moved or not', () => {
  assert.equal(payDayLabel(payPeriodOf('2026-12-07')), 'Thu, Dec 24');
  assert.equal(payDayLabel(payPeriodOf('2026-11-23')), 'Fri, Dec 11');
});


/* ── pay day avoids the days nobody can be paid on ───────────────────────── */

test('CHRISTMAS DAY MOVES PAY TO THE THURSDAY BEFORE', () => {
  /*
   * Eric, 2026-12-13: *"move the pay day to thursday the 24th"*. The current
   * fortnight closes on Sunday 20 December and would otherwise pay on Friday
   * the 25th.
   */
  const p = payPeriodOf('2026-12-07');
  assert.equal(localDay(payDayFor(p)), '2026-12-24');
  assert.equal(payDayLabel(p), 'Thu, Dec 24');
  /* And it says what it moved from, so a Thursday is explained rather than
     looking like an arithmetic slip. */
  assert.equal(payDayMovedFrom(p), '2026-12-25');
});

test('pay moves EARLIER, never later', () => {
  /* A crew waiting on money over a holiday weekend is the thing to avoid, and
     paying a day early costs nothing. */
  const p = payPeriodOf('2026-12-07');
  assert.ok(payDayFor(p).getTime() < new Date(2026, 11, 25).getTime());
  // Still after the work it pays for.
  assert.ok(payDayFor(p).getTime() > p.end.getTime());
});

test('an ordinary fortnight is untouched and says so', () => {
  for (const k of ['2026-11-23', '2026-12-21', '2027-01-04']) {
    assert.equal(payDayMovedFrom(payPeriodOf(k)), null, k);
    assert.equal(payDayFor(payPeriodOf(k)).getDay(), 5, `${k} no longer pays on a Friday`);
  }
});

test('the walk back is bounded, and never lands on a weekend', () => {
  /*
   * Stepping repeatedly handles a holiday whose previous day is also one. The
   * bound stops a bad list walking backwards for ever and paying a period
   * before it began.
   */
  let p = payPeriodOf('2026-01-05');
  for (let i = 0; i < 60; i++) {
    const day = payDayFor(p);
    assert.ok(day.getDay() !== 0 && day.getDay() !== 6, `${localDay(day)} is a weekend`);
    assert.ok(!PAY_DAY_HOLIDAYS.includes(localDay(day)), `${localDay(day)} is a holiday`);
    assert.ok(day.getTime() > p.end.getTime(), `${localDay(day)} pays before the period ends`);
    p = shiftPayPeriod(p.start, 1);
  }
});
