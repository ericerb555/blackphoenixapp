/**
 * Did somebody just look at a price, or actually ask us for the job?
 *
 * Eric, 2026-12-02: "can we please mork in the activity pricer traker if some
 * one checked and submitted or just checked".
 *
 * The tracker counted both and distinguished neither per row: the totals had
 * `priced` and `confirmationRequested`, and each row carried a
 * `confirmationRequestedAt` timestamp that the screen printed as a date. So
 * reading the list, every line looked alike and the difference that matters
 * commercially — a stranger who bailed versus one who put their name to it —
 * had to be inferred from whether a date was present.
 *
 * WHY THIS IS ITS OWN FILE
 *
 * Two places need the same answer (the route that tallies and the screen that
 * labels), and the rule is a judgement rather than a field: "scheduled"
 * outranks "submitted" outranks "checked", because the furthest somebody got
 * is the honest description of what happened. Written twice it would drift,
 * and the first sign of drift would be a tile and a list disagreeing about
 * the same week.
 */

export type PricerOutcome = 'checked' | 'submitted' | 'scheduled';

const str = (v: unknown): string => String(v ?? '').trim();

/**
 * How far somebody got.
 *
 * THE FURTHEST POINT WINS. An estimate that was priced, requested and then
 * booked is all three, and calling it "checked" would be true and useless.
 */
export function pricerOutcome(estimate: any): PricerOutcome {
  if (!estimate) return 'checked';
  if (str(estimate?.scheduledFor?.date)) return 'scheduled';
  if (str(estimate.confirmationRequestedAt)) return 'submitted';
  /*
   * The status is read as well as the timestamp. A record claimed or
   * converted by a later step carries the status without necessarily carrying
   * the stamp, and a request that reached the office must not read as a
   * browser who wandered off.
   */
  if (str(estimate.status) === 'confirmation-requested') return 'submitted';
  return 'checked';
}

/** What the screen says. One wording, so a tile and a row cannot disagree. */
export function outcomeLabel(outcome: PricerOutcome): string {
  if (outcome === 'scheduled') return 'Booked in';
  if (outcome === 'submitted') return 'Checked and submitted';
  return 'Just checked';
}

/**
 * The shorter form, for a badge beside a row where the full sentence would
 * push the price off a phone screen.
 */
export function outcomeBadge(outcome: PricerOutcome): string {
  if (outcome === 'scheduled') return 'Booked';
  if (outcome === 'submitted') return 'Submitted';
  return 'Looked';
}

export interface OutcomeTotals {
  checked: number;
  submitted: number;
  scheduled: number;
}

/**
 * How many of each, counted ONCE.
 *
 * Deliberately not overlapping: the existing `confirmationRequested` total
 * counts a booked job as a request too, which is right for "how many asked"
 * and wrong for a three-way split that should add up to the number of prices
 * given. Both exist because they answer different questions.
 */
export function outcomeTotals(estimates: unknown): OutcomeTotals {
  const rows = Array.isArray(estimates) ? estimates : [];
  const totals: OutcomeTotals = { checked: 0, submitted: 0, scheduled: 0 };
  for (const row of rows) {
    if (!row || typeof row !== 'object') continue;
    totals[pricerOutcome(row)] += 1;
  }
  return totals;
}

/**
 * The share who went on to ask, as a percentage.
 *
 * The number Eric is actually looking for when he opens that screen: of the
 * people who got a price, how many wanted the job doing. Scheduled counts as
 * asked — they asked and then some.
 *
 * Returns null rather than 0 when nobody has been priced, because "0% of
 * nobody" reads as a failing conversion rate rather than as an empty week.
 */
export function askedShare(totals: OutcomeTotals): number | null {
  const priced = totals.checked + totals.submitted + totals.scheduled;
  if (!priced) return null;
  return Math.round(((totals.submitted + totals.scheduled) / priced) * 100);
}
