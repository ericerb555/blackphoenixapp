/**
 * The card processing surcharge, on the server side of the wall.
 *
 * Eric, 2026-11-29: "make sure the 3 percent card processing fee is added to
 * each payment."
 *
 * IT WAS ON TWO CHECKOUTS AND NOT ON THE ONE THAT MATTERS
 *
 * `src/app/lib/cardFee.ts` has existed for a while and is applied by the
 * store cart (`EnhancedCheckoutFlow`) and the standalone `StripeCheckout`
 * page. `payments/create-checkout` — the route behind every deposit, every
 * invoice payment and the quote link — never applied it.
 *
 * Meanwhile the quote PDF, the invoice document and the customer approval
 * page all print `CARD_FEE_NOTICE`, which tells the customer 3% will be added
 * when they pay by card. So the documents promised a surcharge the checkout
 * did not take: the company absorbed the processing cost on every services
 * payment, and the notice was describing something that did not happen.
 *
 * That is the failure the browser module's own header warns about in the
 * other direction — "a notice reading '3% will be added' above a total that
 * does not include it tells the customer something untrue".
 *
 * WHY THE RATE IS WRITTEN TWICE
 *
 * This is a Deno function and `src/app/lib/cardFee.ts` is part of the app
 * build; the server cannot import it without dragging the browser bundle into
 * the function. The same situation as the discount switch and the payment
 * schedule rule, and the same answer: write it in both places and assert in
 * `tests/cardFeeAgrees.test.ts` that the two say the same number. A surcharge
 * that differs between the page and the charge is worse than one that is
 * missing.
 */

/**
 * A FLAT 3% PLUS 30 CENTS — Eric's call, 2026-11-30, with the trade-off seen.
 *
 * Eric: *"flat 3"*, having been shown what each option does to a real payment.
 *
 * WHY IT MOVED BACK, AND WHAT IT COSTS
 *
 * It was a flat 3%; this morning Eric asked for 2.9% + 30c because that is
 * what Stripe actually charges. Then a $17,000 deposit came in and showed the
 * hole in that: Stripe takes its percentage of the WHOLE charge, surcharge
 * included, while this computed the surcharge on the base. On that payment we
 * collected $493.30 against a processing fee of $507.61 — the company ate
 * $14.31, and would on every card payment.
 *
 * Three ways to close it, measured on that $17,000:
 *
 *   2.9% on the base      $493.30 collected, $507.61 taken   —$14.31
 *   flat 3% + 30c         $510.30 collected, $508.10 taken   +$2.20
 *   grossed-up 2.9%       $508.03 collected, $508.03 taken   exact
 *
 * Eric chose flat 3%, knowing it over-recovers by a couple of dollars on a
 * large job. THAT IS THE DIRECTION TO WATCH: card network rules cap a
 * surcharge at the cost of acceptance, and above roughly $67 a flat 3% + 30c
 * sits a little over it — about 13 cents per $1,000. Below $67 it
 * under-recovers. The decision is recorded here rather than argued again: if
 * it ever has to sit exactly at cost, the gross-up is
 * `(base * RATE + FIXED) / (1 - 0.029)` and nothing else in this file changes.
 *
 * The 30 cents is PER TRANSACTION, not per line. One payment, one 30 cents,
 * however many line items the checkout shows.
 */
export const CARD_FEE_RATE = 0.03;
export const CARD_FEE_FIXED = 0.30;

/**
 * Just the figure — "3% + $0.30" — derived rather than written out, so a rate
 * change cannot leave a sentence somewhere still quoting the old one.
 *
 * TRAILING ZERO DROPPED, AND THAT IS NOT COSMETIC. This read `toFixed(1)`
 * while the rate was 2.9%, so that a notice could never print "3%" over a
 * charge of 2.9% — the untruth that version existed to stop. The rate IS 3%
 * now, so "3%" is the honest figure and "3.0%" is merely odd. Keep the
 * derivation: whatever the rate becomes, the printed figure is computed from
 * the number that is charged, which is the invariant the test asserts.
 */
export const CARD_FEE_LABEL_SHORT =
  `${Number((CARD_FEE_RATE * 100).toFixed(2))}% + $${CARD_FEE_FIXED.toFixed(2)}`;

/** The line a customer sees, on the checkout and on their statement. */
export const CARD_FEE_LABEL = `Card processing fee (${CARD_FEE_LABEL_SHORT})`;

/**
 * The surcharge on an amount, rounded to the cent once.
 *
 * Charged on the WHOLE transaction — the work, the tax and anything else
 * being paid for — because that is what a processor takes its percentage of.
 * A fee computed to four decimals and rendered to two is a total that does
 * not add up by a penny.
 *
 * ROUNDED ONCE, AT THE END. The percentage and the fixed part are added
 * before rounding, not rounded separately and then summed, because rounding
 * twice can land a cent away from what the processor takes — and the whole
 * point of a surcharge capped at the cost of acceptance is that it matches.
 *
 * The fixed 30 cents applies only where there is something to charge. A fee
 * of 30 cents on a payment of nothing is not a rounding question, it is a
 * charge for nothing.
 */
export function cardFeeOn(amount: unknown): number {
  const base = Number(amount);
  if (!Number.isFinite(base) || base <= 0) return 0;
  return Math.round((base * CARD_FEE_RATE + CARD_FEE_FIXED) * 100) / 100;
}

/**
 * Does this payment method carry it?
 *
 * Cards do; cash, cheque and bank transfer do not — which is the whole point
 * of the notice, since it exists to let a customer choose. Anything unknown
 * is treated as a card, because the only way to reach this route today is a
 * Stripe checkout and failing to charge is the worse mistake of the two.
 */
export function methodCarriesCardFee(method: unknown): boolean {
  const m = String(method ?? '').trim().toLowerCase();
  return !['cash', 'check', 'cheque', 'ach', 'bank', 'bank_transfer', 'transfer'].includes(m);
}
