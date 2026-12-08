/**
 * Which way the money went, in one place.
 *
 * Eric, 2026-12-08: *"i just added reciepts but the one that was a credit it
 * wasnt added as a credit … some recipts may a credit and a purchace and it
 * should be able to keep track of this"*.
 *
 * The invoice has carried this idea since it was written — a line with
 * `kind: 'credit'` counts against the subtotal instead of towards it. A job
 * cost could not: `JobDetail` refused anything that was not positive and every
 * total only ever added, so a supplier refund either bounced at the door or
 * increased what the job had spent.
 *
 * This is that rule, lifted out of `InvoiceBuilder` so both sides read the same
 * one. Extracting is repair; a second copy in job costs would be the
 * duplication this repository keeps paying for — and the two copies would
 * disagree the first time one of them learned about tax, or rounding, or a
 * credit bigger than the purchase it offsets.
 *
 * A CREDIT IS A POSITIVE NUMBER WITH A DIRECTION, NEVER A NEGATIVE ONE
 *
 * Storing −90 would make the sign carry the meaning, and then nothing can tell
 * a refund from a typed minus, or from a number some other screen negated on
 * the way past. `Math.abs` is applied on the way in for exactly that reason:
 * a credit of −90 and a credit of 90 are the same fact, and both come out as
 * −90 of effect.
 *
 * WHAT "CREDIT" DOES NOT MEAN HERE
 *
 * Not the payment method. The receipt reader returns
 * `paymentType: 'credit' | 'debit' | 'cash' | …` where credit means a credit
 * CARD — its prompt maps VISA and MASTERCARD onto it. That is how the money
 * moved. This is which way it went. They are different axes and the word
 * collision is the reason the original report read as a bug in the form rather
 * than a gap in the model.
 */

/** Money out, or money back. Absent means out — see `kindOf`. */
export type MoneyKind = 'purchase' | 'credit';

export interface Signable {
  kind?: string | null;
  /** Invoice lines price as qty x rate; a receipt carries one total. */
  qty?: number | string | null;
  rate?: number | string | null;
  totalCost?: number | string | null;
}

const num = (v: unknown): number => {
  const n = Number(v);
  return Number.isFinite(n) ? n : 0;
};

/**
 * ABSENT MEANS PURCHASE, and that is load-bearing.
 *
 * Every job cost and every invoice line already written has no `kind`. Reading
 * a missing one as anything but a purchase would reinterpret records that are
 * already in somebody's accounts — the same argument the invoice's `taxable`
 * field makes two lines above where this came from.
 */
export function kindOf(row: Signable | null | undefined): MoneyKind {
  return String(row?.kind || '').trim().toLowerCase() === 'credit' ? 'credit' : 'purchase';
}

export function isCredit(row: Signable | null | undefined): boolean {
  return kindOf(row) === 'credit';
}

/** The magnitude, however the row expresses it, always positive. */
export function magnitude(row: Signable | null | undefined): number {
  if (!row) return 0;
  if (row.totalCost != null && row.totalCost !== '') return Math.abs(num(row.totalCost));
  return Math.abs(num(row.qty)) * Math.abs(num(row.rate));
}

/** What this row does to a total: positive for a purchase, negative for a credit. */
export function signedAmount(row: Signable | null | undefined): number {
  return (isCredit(row) ? -1 : 1) * magnitude(row);
}

/**
 * Split a list into what was spent and what came back.
 *
 * Both figures are POSITIVE — `net` is the one that carries the direction.
 * A screen showing "spent $400, credits $90" wants two readable numbers, and
 * one of them being negative is how a minus sign ends up printed twice.
 */
export function splitByKind<T extends Signable>(rows: readonly T[] | null | undefined): {
  spent: number;
  credited: number;
  net: number;
} {
  const list = Array.isArray(rows) ? rows : [];
  let spent = 0;
  let credited = 0;
  for (const row of list) {
    if (isCredit(row)) credited += magnitude(row);
    else spent += magnitude(row);
  }
  return { spent, credited, net: spent - credited };
}
