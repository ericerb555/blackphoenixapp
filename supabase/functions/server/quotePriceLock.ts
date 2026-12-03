/**
 * Once a deposit is taken, that is the figure.
 *
 * Eric, 2026-11-30, after being shown Michael Saverse's quote carrying three
 * different totals: **"once a deposit is taken that is the figure"**.
 *
 * WHAT WENT WRONG ON THAT QUOTE
 *
 *     agreedTotal   51,269.18   stamped when the $17,000 deposit settled
 *     totalCost     53,545.47   the quote kept being priced afterwards
 *     draws sum to  52,031.47   and the schedule was rebuilt against neither
 *
 * A customer paid $17,000 against 51,269.18. Every figure that moved after that
 * moment moved under a price somebody had already part-paid, and the schedule
 * ended up billing 762.29 more than the job was agreed at. Nothing was
 * malicious and nothing was even obviously wrong on screen — the editor
 * recomputes totals as lines change, which is right until money has arrived
 * and wrong the moment it has.
 *
 * `quoteTotal` and `contractTotalOf` already READ `agreedTotal` first, which is
 * why the customer-facing documents stayed honest. What was missing is anything
 * stopping the stored total being rewritten underneath it.
 *
 * SO THIS IS THE RULE, IN ONE PLACE
 *
 * A quote with money against it has a FIXED price. The way to change what a
 * customer owes after that is a change order — which exists, is signed, and
 * leaves a trail — not an edit to the quote they already paid on.
 *
 * WHAT IS STILL ALLOWED, and this matters as much as what is not: everything
 * that is not the price. Correcting a phase name, a process step, a visibility
 * toggle, who it is assigned to, the schedule's TRIGGERS. A locked price is not
 * a frozen document — treating it as one would make a job unmanageable the
 * moment a deposit cleared.
 *
 * Pure, and shared: the editor greys the control, and the server refuses the
 * write. The second one is the enforcement; the first is the courtesy.
 */

/** Money has arrived when a payment says so, or a draw does. */
const ARRIVED = ['paid', 'completed', 'succeeded'];

export interface PriceLock {
  locked: boolean;
  /** Why, in words a person reading a disabled button needs. */
  reason: string;
  /** What the price is fixed AT, when it is fixed. */
  agreedTotal: number | null;
  /** How we know: the deposit, a draw, or a stamped acceptance. */
  evidence: 'agreed-total' | 'paid-draw' | 'paid-amount' | 'none';
}

const money = (v: unknown): number => {
  const n = Number(v);
  return Number.isFinite(n) ? Math.round(n * 100) / 100 : 0;
};

/**
 * Is this quote's price fixed by money already taken?
 *
 * Three signals, any one of which is enough. They are checked in the order of
 * how much they tell us, so `agreedTotal` — the figure stamped at the moment of
 * acceptance — wins and is reported as the price.
 */
export function priceLockOf(quote: any): PriceLock {
  const open: PriceLock = { locked: false, reason: '', agreedTotal: null, evidence: 'none' };
  if (!quote) return open;

  const agreed = money(quote.agreedTotal);
  const schedule = Array.isArray(quote.paymentSchedule) ? quote.paymentSchedule : [];
  const paidDraws = schedule.filter((d: any) =>
    ARRIVED.includes(String(d?.status || '').trim().toLowerCase()));
  const paidFromDraws = money(paidDraws.reduce((sum: number, d: any) => sum + money(d?.amount), 0));

  if (agreed > 0) {
    return {
      locked: true,
      /* Names the money, because "the price is locked" invites an argument and
         "they have paid $17,000 of it" ends one. */
      reason: paidFromDraws > 0
        ? `A deposit has been taken on this quote — $${paidFromDraws.toFixed(2)} of $${agreed.toFixed(2)}. `
          + 'That total is the agreed figure and cannot be re-priced. Raise a change order instead.'
        : `This quote was accepted at $${agreed.toFixed(2)}. That is the agreed figure and `
          + 'cannot be re-priced. Raise a change order instead.',
      agreedTotal: agreed,
      evidence: 'agreed-total',
    };
  }

  if (paidFromDraws > 0) {
    /*
     * Paid, but never stamped. Older quotes and anything settled before
     * `depositAcceptance` existed are in this state, and they are exactly the
     * ones most in need of the rule — so the lock does not depend on the
     * stamp being there.
     */
    const total = money(quote.totalCost ?? quote.total);
    return {
      locked: true,
      reason: `A payment of $${paidFromDraws.toFixed(2)} has been taken on this quote, so its `
        + 'price is fixed. Raise a change order instead.',
      agreedTotal: total > 0 ? total : paidFromDraws,
      evidence: 'paid-draw',
    };
  }

  const paidAmount = money(quote.amountPaid ?? quote.paidAmount);
  if (paidAmount > 0) {
    const total = money(quote.totalCost ?? quote.total);
    return {
      locked: true,
      reason: `$${paidAmount.toFixed(2)} has been received against this quote, so its price is `
        + 'fixed. Raise a change order instead.',
      agreedTotal: total > 0 ? total : paidAmount,
      evidence: 'paid-amount',
    };
  }

  return open;
}

/** The short form, for a guard that only needs the answer. */
export function priceIsLocked(quote: any): boolean {
  return priceLockOf(quote).locked;
}

/**
 * The fields that change what a customer owes.
 *
 * A patch touching any of these on a locked quote is refused; a patch touching
 * none of them is ordinary editing and goes through. Listed explicitly rather
 * than guessed at by name, because `/money|total|price/` would also catch
 * `priceSummary`, `pricingBasis` and `totalHours` — none of which is a price.
 */
export const PRICE_FIELDS = [
  'totalCost', 'total', 'preTaxTotal', 'subtotal',
  'materialsSubtotal', 'laborSubtotal', 'additionalCostsSubtotal', 'otherCostsSubtotal',
  'overheadPercent', 'overheadAmount',
  'profitPercent', 'profitAmount',
  'contingencyPercent', 'contingencyAmount',
  'marginPercent', 'marginAmount',
  'laborBurdenPercent', 'laborBurdenAmount',
  'taxRate', 'taxAmount',
  'discountPercent', 'discountAmount',
  'materials', 'labor', 'additionalCosts', 'items', 'credits',
] as const;

/**
 * Which price fields a patch is trying to change on a locked quote.
 *
 * Returns the names, so a refusal can say WHICH — "cannot be re-priced" with
 * no further detail is the kind of error that gets worked around rather than
 * understood.
 *
 * A field set to the value it already holds is NOT a change. Screens round-trip
 * whole objects constantly, and refusing a save because it echoed back an
 * identical total would make a locked quote uneditable in practice — which is
 * precisely the over-reach this module's header warns against.
 */
export function pricePatchConflicts(quote: any, patch: any): string[] {
  if (!patch || typeof patch !== 'object') return [];
  const same = (a: unknown, b: unknown) => {
    if (a === b) return true;
    const na = Number(a), nb = Number(b);
    if (Number.isFinite(na) && Number.isFinite(nb)) return money(na) === money(nb);
    /* Objects and arrays by value: a re-sent line list that matches is not an
       edit. Cheap enough here — these are tens of rows, not thousands. */
    try { return JSON.stringify(a) === JSON.stringify(b); } catch { return false; }
  };

  return PRICE_FIELDS.filter((field) => {
    if (!(field in patch)) return false;
    return !same((patch as any)[field], quote?.[field]);
  });
}
