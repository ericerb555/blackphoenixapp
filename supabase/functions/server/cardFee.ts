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

/** 3%. Card network rules cap a surcharge at the cost of acceptance. */
export const CARD_FEE_RATE = 0.03;

/** The line a customer sees, on the checkout and on their statement. */
export const CARD_FEE_LABEL = 'Card processing fee (3%)';

/**
 * The surcharge on an amount, rounded to the cent once.
 *
 * Charged on the WHOLE transaction — the work, the tax and anything else
 * being paid for — because that is what a processor takes its percentage of.
 * A fee computed to four decimals and rendered to two is a total that does
 * not add up by a penny.
 */
export function cardFeeOn(amount: unknown): number {
  const base = Number(amount);
  if (!Number.isFinite(base) || base <= 0) return 0;
  return Math.round(base * CARD_FEE_RATE * 100) / 100;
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
