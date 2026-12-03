/**
 * Paying the deposit accepts the quote.
 *
 * Eric, 2026-11-29: "i would like to send the link if the say they want to do
 * it and once that is recieved it will be a signed quote".
 *
 * So the money IS the signature. A customer who has paid a deposit against a
 * priced quote has done something more deliberate than drawing on a canvas,
 * and making them then go back and sign is a step that only loses deals.
 *
 * WHY THIS IS A FUNCTION AND NOT FOUR LINES AT THE CALL SITE
 *
 * It decides when a contract exists. Three rules have to hold every time, and
 * each of them is a way to get this wrong:
 *
 *   IT MUST BE THIS QUOTE'S DEPOSIT. A payment carries a `quoteId` and a
 *   `depositBasis`; an invoice payment that happens to reference a quote is
 *   not an acceptance of it.
 *
 *   IT MUST NOT OVERWRITE A REAL SIGNATURE. If the customer already signed,
 *   their signature, its timestamp and its decision stand. A deposit arriving
 *   afterwards is a payment, not a second agreement — and a REJECTED quote is
 *   never flipped to approved by a payment, because the two mean opposite
 *   things and the customer's own words win.
 *
 *   IT MUST RECORD HOW IT WAS ACCEPTED. `signature.method` says `deposit`, so
 *   a year later the record says what happened rather than implying somebody
 *   drew a signature that nobody has.
 *
 * The caller passes the quote and the payment; this returns the fields to
 * merge, or null when nothing should change. No storage, no clock of its own,
 * so `tests/depositAcceptance.test.ts` can pin every rule.
 */

export interface DepositPayment {
  id?: string;
  quoteId?: string | null;
  /** Set by `payments/create-checkout` when the figure came from the quote. */
  depositBasis?: string | null;
  amount?: number;
  status?: string;
  paidAt?: string;
  customerEmail?: string;
}

export interface AcceptanceStamp {
  status: 'approved';
  /**
   * The same answer in the field the EDITOR reads.
   *
   * Eric, 2026-12-01, on a job whose deposit had landed: *"why isnt in as an
   * approved qoute and active job?"*. A quote carries two fields for one
   * question — `status` and `approvalStatus` — and this stamp set only the
   * first on `quote:<id>`, while the pipeline copy got the second. The quote
   * editor reads `approvalStatus` in eleven places and `status` in none, so a
   * paid, accepted quote still showed as waiting on the one screen the office
   * works from.
   *
   * Set here rather than at the call site so every writer of this stamp gets
   * both halves. The two fields are still two fields; collapsing them is a
   * migration, and this is the part that does not need one.
   */
  approvalStatus: 'approved';
  signature: {
    signerName: string;
    signatureData: null;
    signedAt: string;
    decision: 'approved';
    /** How the agreement was made. `deposit` means they paid rather than signed. */
    method: 'deposit';
    paymentId?: string;
    amount?: number;
  };
  agreedTotal: number;
  agreedAt: string;
  acceptedByDepositAt: string;
}

/**
 * What to write on the quote when a deposit lands, or null to leave it alone.
 *
 * `total` is passed in rather than read off the quote, because resolving what
 * a quote costs is `quoteTotal`'s job and it already prefers an agreed figure
 * over a stored one. Two answers to "what does this quote cost" is how a
 * customer gets a contract for a price they were never shown.
 */
export function acceptanceFromDeposit(
  quote: any,
  payment: DepositPayment,
  total: number,
  now: string,
): AcceptanceStamp | null {
  if (!quote || !payment) return null;

  const quoteId = String(quote.id || '').trim();
  const paidFor = String(payment.quoteId || '').trim();
  if (!quoteId || !paidFor || quoteId !== paidFor) return null;

  /* A deposit, not an invoice payment that happens to name the quote. */
  if (!String(payment.depositBasis || '').trim()) return null;
  if (String(payment.status || '') !== 'paid') return null;
  if (!(Number(payment.amount) > 0)) return null;

  /* Their own decision stands, whichever way it went. */
  if (quote.signature?.signedAt) return null;
  if (String(quote.status || '') === 'rejected') return null;
  if (quote.acceptedByDepositAt) return null;

  const amount = Math.round((Number(payment.amount) || 0) * 100) / 100;
  return {
    status: 'approved',
    approvalStatus: 'approved',
    signature: {
      signerName: String(quote.clientName || quote.customerName || payment.customerEmail || 'Customer'),
      signatureData: null,
      signedAt: now,
      decision: 'approved',
      method: 'deposit',
      ...(payment.id ? { paymentId: String(payment.id) } : {}),
      amount,
    },
    agreedTotal: Math.round((Number(total) || 0) * 100) / 100,
    agreedAt: now,
    acceptedByDepositAt: now,
  };
}
