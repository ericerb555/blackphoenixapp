/**
 * THE FORTNIGHT PAYROLL IS PAID FOR, AND THE LOCAL-DAY ARITHMETIC UNDER IT.
 *
 * Eric, 2026-12-12: *"add bi weekly approvales"*.
 *
 * WHY A PERIOD HAS TO BE ANCHORED
 *
 * `GET /hours-summary` answered `hoursThisPeriod` with the last fourteen days
 * from NOW. A rolling window has no edges: ask on Friday and ask again on
 * Monday and six of the shifts are in both answers. That is tolerable for a
 * dashboard figure and wrong for the thing a payment is computed from, because
 * "the period" has to mean one fixed fortnight that somebody can approve, and
 * the next one must begin exactly where it ended.
 *
 * So periods are counted from an ANCHOR Monday, 14 days at a time. They tile:
 * no gap, no overlap, the same boundaries whoever asks and whenever.
 *
 * WHY THIS FILE IS IN THE SERVER DIRECTORY AND THE BROWSER IMPORTS IT
 *
 * The screen has to label and page through periods; the server has to decide
 * which shifts an approval takes. Two runtimes, one rule — and the repo
 * already does this the other way round in five places (`TipsPanel` imports
 * `tips.ts`, `QuoteMarginControl` imports `quoteMargins.ts`). A copy in each
 * would be two copies of the boundary that decides what gets paid.
 *
 * `localDay` and `mondayOf` MOVED here from `src/app/lib/weekDays.ts` for the
 * same reason — the server needs them and could not reach `src/`.
 * `weekDays.ts` re-exports them, so every screen still imports them from
 * where it always did. Their note about why they exist is still there.
 */

const pad2 = (n: number) => String(n).padStart(2, '0');

/** `YYYY-MM-DD` in the viewer's own timezone, never UTC's. */
export function localDay(d: Date = new Date()): string {
  return `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())}`;
}

/** Monday of the week containing `d`, at local midnight. */
export function mondayOf(d: Date = new Date()): Date {
  const x = new Date(d);
  x.setHours(0, 0, 0, 0);
  x.setDate(x.getDate() - ((x.getDay() + 6) % 7));
  return x;
}

/**
 * THE ANCHOR. Monday 7 December 2026, Eric's choice on 2026-12-12 — the
 * fortnight he was standing in when he asked for this.
 *
 * Every period in both directions is counted from here, so changing it
 * renumbers history: a shift already approved under one set of boundaries
 * would be reported under another. It is a constant rather than a setting for
 * exactly that reason. If it ever has to move, the periods already approved
 * are the thing to think about first.
 */
export const PAY_PERIOD_ANCHOR = { year: 2026, month: 12, day: 7 } as const;

/** A fortnight. Named because `14` appears in the arithmetic three times. */
export const PAY_PERIOD_DAYS = 14;

const MS_PER_DAY = 24 * 60 * 60 * 1000;

function anchorDate(): Date {
  const a = new Date(PAY_PERIOD_ANCHOR.year, PAY_PERIOD_ANCHOR.month - 1, PAY_PERIOD_ANCHOR.day);
  a.setHours(0, 0, 0, 0);
  return a;
}

/**
 * One pay period: its first day, its last, and both as `YYYY-MM-DD`.
 *
 * `end` is the Sunday at local MIDNIGHT, not the end of it. A caller filtering
 * shifts wants the whole of that day, which is `endExclusive` — the Monday
 * after. Returning both is what stops each caller inventing its own
 * `23:59:59.999`, and one of them forgetting.
 */
export interface PayPeriod {
  start: Date;
  end: Date;
  endExclusive: Date;
  startKey: string;
  endKey: string;
}

/** The period containing `d`. */
export function payPeriodOf(d: Date | string = new Date()): PayPeriod {
  const when = typeof d === 'string' ? fromKey(d) : d;
  const monday = mondayOf(when);
  /*
   * Rounded, not floored. A fortnight that contains a daylight-saving change
   * is 13 days and 23 hours, or 14 days and one hour — divide that by 86.4
   * million and floor it and the period boundary moves by a day twice a year.
   */
  const weeksFromAnchor = Math.round((monday.getTime() - anchorDate().getTime()) / MS_PER_DAY / 7);
  /* Floor, so the arithmetic is the same on both sides of the anchor: week -1
     belongs to the period that STARTED a fortnight before it. */
  const periods = Math.floor(weeksFromAnchor / 2);
  return periodStartingAt(addDays(anchorDate(), periods * PAY_PERIOD_DAYS));
}

/** The period `n` places away — `-1` is the one before, `1` the one after. */
export function shiftPayPeriod(from: Date | string, n: number): PayPeriod {
  const current = payPeriodOf(from);
  return periodStartingAt(addDays(current.start, n * PAY_PERIOD_DAYS));
}

/** Is this moment inside the period that starts on `startKey`? */
export function isInPayPeriod(when: Date | string | number, startKey: string): boolean {
  const t = when instanceof Date ? when.getTime() : new Date(when).getTime();
  if (Number.isNaN(t)) return false;
  const period = payPeriodOf(startKey);
  return t >= period.start.getTime() && t < period.endExclusive.getTime();
}

/**
 * A `YYYY-MM-DD` read as a LOCAL day.
 *
 * `new Date('2026-12-07')` is parsed as UTC and is the 6th of December in New
 * Hampshire — which would put a period's own start key in the period before
 * it. Hand-built from the parts instead.
 */
function fromKey(key: string): Date {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(key).trim());
  if (!m) {
    const loose = new Date(key);
    return Number.isNaN(loose.getTime()) ? new Date() : loose;
  }
  const d = new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3]));
  d.setHours(0, 0, 0, 0);
  return d;
}

/** Days added by setDate, so a DST change does not shift the time of day. */
function addDays(d: Date, days: number): Date {
  const x = new Date(d);
  x.setDate(x.getDate() + days);
  x.setHours(0, 0, 0, 0);
  return x;
}

function periodStartingAt(start: Date): PayPeriod {
  const end = addDays(start, PAY_PERIOD_DAYS - 1);
  return {
    start,
    end,
    endExclusive: addDays(start, PAY_PERIOD_DAYS),
    startKey: localDay(start),
    endKey: localDay(end),
  };
}

/** `7 – 20 Dec 2026`, for a screen that has to say which fortnight this is. */
export function payPeriodLabel(p: PayPeriod): string {
  const month = (d: Date) => d.toLocaleDateString('en-US', { month: 'short' });
  const sameMonth = p.start.getMonth() === p.end.getMonth() && p.start.getFullYear() === p.end.getFullYear();
  const left = sameMonth ? `${p.start.getDate()}` : `${p.start.getDate()} ${month(p.start)}`;
  return `${left} – ${p.end.getDate()} ${month(p.end)} ${p.end.getFullYear()}`;
}

/**
 * THE TWO WEEKS INSIDE THE FORTNIGHT.
 *
 * Eric, 2026-12-13: *"why dont i see a weekly total and bi weekly total of
 * hours"*.
 *
 * The fortnight is what gets APPROVED and paid; the week is what hours are
 * judged by. Overtime in the United States is computed per workweek rather
 * than per pay period, so a fortnight total of 82 hours says nothing about
 * whether any overtime was worked — 41 and 41 is two weeks of overtime, 50 and
 * 32 is one, and both show as 82.
 *
 * A period starts on a Monday and runs 14 days, so the weeks are simply days
 * 1-7 and days 8-14. Returned rather than recomputed by each caller, because
 * "which week is this shift in" is the kind of arithmetic this file exists to
 * keep in one place.
 */
export interface PayPeriodWeek {
  index: 1 | 2;
  start: Date;
  end: Date;
  startKey: string;
  endKey: string;
}

export function payPeriodWeeks(p: PayPeriod): [PayPeriodWeek, PayPeriodWeek] {
  const week = (index: 1 | 2, offset: number): PayPeriodWeek => {
    const start = addDays(p.start, offset);
    const end = addDays(start, 6);
    return { index, start, end, startKey: localDay(start), endKey: localDay(end) };
  };
  return [week(1, 0), week(2, 7)];
}

/**
 * Which week of its period a moment falls in, or 0 if it falls outside.
 *
 * Zero rather than a throw: a shift filed under a day outside the fortnight is
 * a data question, not a crash, and the caller already has to decide what to
 * do about hours it cannot place.
 */
export function payPeriodWeekOf(p: PayPeriod, when: Date | string | number): 0 | 1 | 2 {
  const t = when instanceof Date ? when.getTime() : new Date(when).getTime();
  if (Number.isNaN(t)) return 0;
  const [one, two] = payPeriodWeeks(p);
  if (t >= one.start.getTime() && t < two.start.getTime()) return 1;
  if (t >= two.start.getTime() && t < p.endExclusive.getTime()) return 2;
  return 0;
}

/**
 * THE FRIDAY A PERIOD IS PAID ON.
 *
 * Eric, 2026-12-13: *"you can set pay periods to pay was last friday"*.
 *
 * Last Friday was 11 December. The period before this one ran 23 November to
 * Sunday 6 December, so it was paid on the Friday five days after it closed.
 * That is the rule, and it confirms the anchor he chose: periods end on a
 * Sunday and are paid the Friday of the following week.
 *
 *     Mon 23 Nov  ──►  Sun 6 Dec    paid Fri 11 Dec   (last Friday)
 *     Mon 7 Dec   ──►  Sun 20 Dec   paid Fri 25 Dec
 *     Mon 21 Dec  ──►  Sun 3 Jan    paid Fri 8 Jan
 *
 * FIVE DAYS, NOT "THE NEXT FRIDAY", deliberately. Both give the same answer
 * every week of the year, but the five-day form cannot land on the period's
 * own last day if the anchor is ever moved off Monday, and it needs no
 * weekday arithmetic to read.
 */
export const DAYS_FROM_PERIOD_END_TO_PAY_DAY = 5;

/**
 * DAYS NOBODY CAN BE PAID ON, so pay happens BEFORE them.
 *
 * Eric, 2026-12-13: *"move the pay day to thursday the 24th"* — the current
 * fortnight's pay day computed to Friday 25 December, which is Christmas Day.
 *
 * Pay moves EARLIER, never later: a crew waiting on money over a holiday
 * weekend is the thing to avoid, and paying a day early costs nothing.
 *
 * A short list rather than a full federal-holiday calendar, because periods
 * are paid on FRIDAYS: a Tuesday holiday never moves anything. Of the three
 * below, only two can bite under the current anchor — 25 December 2026 (this
 * fortnight) and 24 December 2027, which is the observed holiday because
 * Christmas Day falls on a Saturday. New Year's Day 2027 is listed anyway: it
 * is a Friday, and if the anchor is ever moved it would start landing on a pay
 * day.
 *
 * Add to it as the years come round. A date that is missing simply pays on its
 * own Friday, which is the safe way for this list to be out of date.
 */
export const PAY_DAY_HOLIDAYS: string[] = [
  '2026-12-25',  // Christmas Day — Eric moved this one to Thursday the 24th
  '2027-01-01',  // New Year's Day
  '2027-12-24',  // Christmas Eve, observed for Christmas Day (a Saturday)
];

/**
 * The day a period is actually paid.
 *
 * Five days after the period closes — a Sunday end makes that a Friday — and
 * then back a day at a time past anything in `PAY_DAY_HOLIDAYS` or any weekend
 * it would otherwise land on. Stepping repeatedly rather than once handles the
 * case where the day before is also a holiday.
 */
export function payDayFor(p: PayPeriod): Date {
  const day = addDays(p.end, DAYS_FROM_PERIOD_END_TO_PAY_DAY);
  /* Bounded, so a mistake in the list cannot walk backwards for ever and
     start paying for a period before it began. */
  for (let i = 0; i < 7; i++) {
    const weekend = day.getDay() === 0 || day.getDay() === 6;
    if (!weekend && !PAY_DAY_HOLIDAYS.includes(localDay(day))) break;
    day.setDate(day.getDate() - 1);
    day.setHours(0, 0, 0, 0);
  }
  return day;
}

/** The Friday it WOULD have been, when a holiday moved it. */
export function payDayMovedFrom(p: PayPeriod): string | null {
  const planned = addDays(p.end, DAYS_FROM_PERIOD_END_TO_PAY_DAY);
  const actual = payDayFor(p);
  return localDay(planned) === localDay(actual) ? null : localDay(planned);
}

/** `Thu, Dec 24` — what a screen says next to the fortnight. */
export function payDayLabel(p: PayPeriod): string {
  return payDayFor(p).toLocaleDateString('en-US', {
    weekday: 'short', day: 'numeric', month: 'short',
  });
}

