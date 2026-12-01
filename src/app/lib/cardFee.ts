/**
 * The card processing fee, and the sentence that goes with it.
 *
 * Eric: *"add a disclaimer that 3percent will be added when using a card to
 * process payment checks and cash are accepted as well."*
 *
 * WHY THIS IS A MODULE AND NOT A LINE OF JSX
 *
 * Because a disclaimer and an arithmetic have to agree, and today proved what
 * happens when they do not. A notice reading "3% will be added" above a total
 * that does not include it tells the customer something untrue; adding 3% to
 * a total without a line saying so is a surprise charge on a card statement.
 * Both are the same failure — the page saying one thing and the money doing
 * another — so the fee, the line it prints, and the words that explain it all
 * come from here.
 *
 * WHAT THE FEE IS CHARGED ON
 *
 * The whole transaction: goods, shipping and tax. That is what a processor
 * charges a percentage of, so it is what the surcharge has to recover. Taking
 * 3% of the goods alone would under-recover on every order that ships.
 *
 * ROUNDED TO THE CENT, ONCE, at the point the figure is produced. A fee
 * computed to four decimals and rendered to two is a total that does not add
 * up by a penny, which is the complaint this codebase has spent a week on.
 */

/**
 * The surcharge: a FLAT 3% of the transaction PLUS 30 cents.
 *
 * Eric, 2026-11-30: *"flat 3"*, choosing between three options with the
 * figures from a real $17,000 deposit in front of him. The server copy,
 * `supabase/functions/server/cardFee.ts`, carries the full reasoning and the
 * table — this is the same decision and must stay the same number, which
 * `tests/cardFeeAgrees.test.ts` asserts.
 *
 * The short version: 2.9% charged on the BASE under-recovers, because Stripe
 * takes its percentage of the whole charge including the surcharge. On that
 * $17,000 deposit the company collected $493.30 against a $507.61 fee and ate
 * the difference. A flat 3% closes it and slightly over-recovers instead —
 * about 13 cents per $1,000 above roughly $67 — which is the direction card
 * network rules care about, and which Eric accepted knowingly.
 *
 * The 30 cents is PER TRANSACTION, not per line item.
 */
export const CARD_FEE_RATE = 0.03;
export const CARD_FEE_FIXED = 0.30;

/** Payment methods that carry the fee. */
export const SURCHARGED_METHODS = ['card'] as const;

/** Methods that do not, and that the notice names so a customer can choose. */
export const FEE_FREE_METHODS = ['cash', 'check', 'ach'] as const;

export type FeeMethod = string;

/** Does this payment method carry the surcharge? */
export function methodIsSurcharged(method: FeeMethod | null | undefined): boolean {
  return (SURCHARGED_METHODS as readonly string[]).includes(String(method ?? ''));
}

/**
 * The fee on a transaction, in whole cents.
 *
 * Zero for a method that does not carry it, and zero rather than a negative
 * for nonsense input: a fee is something added, and a "negative fee" on a
 * checkout screen is a discount nobody authorised.
 */
export function cardFeeFor(
  amount: number | null | undefined,
  method: FeeMethod | null | undefined,
): number {
  if (!methodIsSurcharged(method)) return 0;
  const base = Number(amount);
  if (!Number.isFinite(base) || base <= 0) return 0;
  /* Rounded ONCE, after both parts are added — rounding the percentage and
     the fixed fee separately can land a cent away from what the processor
     takes, and matching it is the point of a capped surcharge. The 30 cents
     applies only where there is something to charge. */
  return Math.round((base * CARD_FEE_RATE + CARD_FEE_FIXED) * 100) / 100;
}

/**
 * `3% + $0.30`, for putting in a sentence without writing it twice.
 *
 * Derived, so the notices below cannot drift from the arithmetic above.
 *
 * THE TRAILING ZERO IS DROPPED ON PURPOSE. This printed one decimal while the
 * rate was 2.9%, so that a notice could never read "3%" over a charge of 2.9%.
 * The rate IS 3% now, so "3%" is the honest figure and "3.0%" is merely odd.
 * The derivation stays either way: the printed figure comes from the number
 * that is charged, which is the invariant the tests hold.
 */
export const CARD_FEE_LABEL =
  `${Number((CARD_FEE_RATE * 100).toFixed(2))}% + $${CARD_FEE_FIXED.toFixed(2)}`;

/**
 * The line that appears in a price breakdown.
 *
 * Says "credit card" rather than "card" deliberately — see the note on
 * `CARD_FEE_NOTICE`.
 */
export const CARD_FEE_LINE = `Credit card processing fee (${CARD_FEE_LABEL})`;

/**
 * The disclaimer.
 *
 * IT NAMES THE ALTERNATIVES, which is the half that makes it fair rather
 * than merely disclosed. A customer told there is a fee and not told how to
 * avoid it has been informed of a charge; a customer told cash and check are
 * accepted has been given a choice.
 *
 * "CREDIT CARD", NOT "CARD", AND THIS IS NOT A WORDING PREFERENCE.
 * Surcharging a DEBIT card is prohibited by federal law — the Durbin
 * Amendment and Regulation II — regardless of state. Credit card surcharging
 * is legal in New Hampshire, capped at the cost of acceptance, and must be
 * disclosed before the customer commits, which is what this is for.
 *
 * The checkout's own payment option is currently labelled "Credit/Debit
 * Card" and cannot tell which it is until the number is entered, so the
 * wording here is the narrower, lawful claim. Flagged for Eric: if debit is
 * to be accepted without the fee, the payment step has to separate them.
 */
export const CARD_FEE_NOTICE =
  `A ${CARD_FEE_LABEL} processing fee is added to credit card payments. `
  + 'Cash and check are accepted with no fee.';

/** The same thing in one short line, where space is tight. */
export const CARD_FEE_NOTICE_SHORT =
  `${CARD_FEE_LABEL} fee on credit cards · no fee for cash or check`;
