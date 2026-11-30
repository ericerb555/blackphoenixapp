/**
 * What a deposit on a JUNK job is, decided here and nowhere else.
 *
 * Eric, 2026-11-29: *"we will require a deposit to schedule 20bucks the the
 * rest do once loaded into the truck"*, *"non refundable"*, and *"the we
 * should add it into our schedule after deposite"*.
 *
 * NAMED `junkDeposit`, NOT `depositMath` OR `quoteDepositPrice`
 *
 * There are now three deposits in this codebase and they are three different
 * things: `depositMath.ts` settles a TENANT's security deposit against damage,
 * `quoteDepositPrice.ts` prices the first draw on a construction QUOTE as a
 * percentage of its total, and this is a flat booking fee on a junk removal.
 * Two files called deposit-something is how somebody imports the wrong one
 * while working on money, so each says which deposit it is about.
 *
 * WHY A FLAT TWENTY AND NOT A PERCENTAGE
 *
 * Eric's figure, and it is a booking fee rather than a payment on account: it
 * stops a van being sent to a morning nobody will be home for, which is the
 * failure this feature exists to prevent. A percentage of a junk price would be
 * $30 on one job and $300 on the next, and the one that matters is the small
 * job somebody books and forgets.
 *
 * IT COMES OFF THE PRICE, AND THAT IS NOT OPTIONAL
 *
 * "the rest do once loaded into the truck" — so the deposit is part of the
 * total, not on top of it, and the balance is the price less the twenty. A
 * customer who paid $20 and is then charged the full amount on the day has
 * been charged twice, which is a chargeback this company would lose.
 *
 * NON-REFUNDABLE, SAID BEFORE IT IS TAKEN
 *
 * Eric's call, and a lawful one for a booking fee — but only where it is
 * disclosed before the card is entered rather than explained afterwards. That
 * is why `JUNK_DEPOSIT_TERMS` lives here with the figure and travels with every
 * customer-facing projection: the page cannot word it differently from the
 * receipt, because neither of them writes the sentence.
 */

/** Eric's figure, 2026-11-29. Dollars, because every price here is dollars. */
export const JUNK_DEPOSIT_DOLLARS = 20;

/** Eric, 2026-11-29: "non refundable". Stated, never inferred from silence. */
export const JUNK_DEPOSIT_REFUNDABLE = false;

/**
 * The sentence, in one place.
 *
 * Shown on the estimate, on the portal, beside the card button and on the
 * receipt. Written out rather than assembled from the number so there is no
 * second version of it to drift: a deposit described one way on the page and
 * another on the receipt is the dispute.
 */
export const JUNK_DEPOSIT_TERMS =
  `A $${JUNK_DEPOSIT_DOLLARS} deposit books your slot. It is non-refundable, and it comes off ` +
  'the price — the rest is due on the day, once the load is in the truck.';

/**
 * The metadata key that marks a Stripe checkout as ours.
 *
 * `stripe-webhooks` routes on the metadata each flow stamps rather than on the
 * event type, because one `checkout.session.completed` could belong to any of
 * them. This is the stamp, and it is read in three files, so it is a constant.
 */
export const JUNK_DEPOSIT_METADATA_KEY = 'junk_estimate_id';

/** What the deposit on one estimate costs and what is left to pay. */
export interface JunkDepositView {
  amount: number;
  refundable: boolean;
  paid: boolean;
  paidAt: string | null;
  /** The price less the deposit, or null when there is no price yet. */
  balanceDue: number | null;
  terms: string;
}

const round2 = (n: number): number => Math.round(n * 100) / 100;

/** True only when a payment has actually been confirmed by Stripe. */
export function junkDepositPaid(estimate: any): boolean {
  return Boolean(estimate?.deposit?.paidAt);
}

/**
 * What is left after the deposit.
 *
 * From `cost.likely`, which is the figure the customer was shown and agreed to
 * ask us about. Null rather than zero when there is no price, because "nothing
 * left to pay" and "we have not priced it" are different sentences and the page
 * says them differently.
 */
export function junkBalanceDue(estimate: any): number | null {
  const likely = Number(estimate?.cost?.likely);
  if (!Number.isFinite(likely) || likely <= 0) return null;
  return round2(Math.max(0, likely - JUNK_DEPOSIT_DOLLARS));
}

/**
 * The deposit as a customer may see it.
 *
 * A projection, like everything else that leaves this flow: the stored
 * `deposit` block carries the Stripe session and payment-intent ids, which are
 * ours for issuing a refund or chasing a charge and are no part of what the
 * customer needs. `estimatePortal.ts` sets out why a named list rather than the
 * record with fields removed.
 */
export function junkDepositView(estimate: any): JunkDepositView {
  return {
    amount: JUNK_DEPOSIT_DOLLARS,
    refundable: JUNK_DEPOSIT_REFUNDABLE,
    paid: junkDepositPaid(estimate),
    paidAt: estimate?.deposit?.paidAt ?? null,
    balanceDue: junkBalanceDue(estimate),
    terms: JUNK_DEPOSIT_TERMS,
  };
}

/**
 * Whether this job may go on the schedule yet.
 *
 * ERIC'S CONDITION, AND THE ORDER MATTERS
 *
 * *"we will require a deposit to schedule"* and *"we should add it into our
 * schedule after deposite"*. So this is checked by the staff booking route and
 * by the customer accepting a slot, and both get the same answer from the same
 * function — a gate enforced in one of two places is not a gate.
 *
 * The confirmation request is still required underneath it, for the reason it
 * always was: scheduling an estimate the customer has not asked us to confirm
 * books a van against a number they may never accept.
 */
export function junkSchedulingGate(estimate: any): { ok: boolean; error?: string } {
  if (!estimate?.id) return { ok: false, error: 'No such estimate.' };

  if (!estimate.confirmationRequestedAt) {
    return {
      ok: false,
      error: 'This price has not been submitted for review yet, so there is nothing to book.',
    };
  }

  if (!junkDepositPaid(estimate)) {
    return {
      ok: false,
      error:
        `The $${JUNK_DEPOSIT_DOLLARS} deposit has not been paid yet, so this cannot go on the schedule. ` +
        'Send the customer their link and they can pay it there.',
    };
  }

  return { ok: true };
}

/**
 * The patch that records a paid deposit.
 *
 * Idempotent on purpose: Stripe retries, and the webhook that calls this can
 * be delivered twice for one payment. `paid: false` back means "already
 * recorded", not "failed" — the caller answers Stripe 200 either way, because
 * a retry met with an error is a retry that comes back forever.
 */
export function junkDepositStamp(
  estimate: any,
  paid: {
    paidAt: string;
    sessionId: string;
    paymentIntentId?: string | null;
    amountPaidCents?: number | null;
    paymentId?: string | null;
  },
): { changed: boolean; record: any } {
  if (junkDepositPaid(estimate)) return { changed: false, record: estimate };

  return {
    changed: true,
    record: {
      ...estimate,
      /*
       * `deposit-paid` rather than straight to `scheduled`: the money is in and
       * the day is not agreed yet. `customerStageOf` turns this into the
       * sentence the customer reads while they wait for the dates.
       */
      status: 'deposit-paid',
      deposit: {
        amount: JUNK_DEPOSIT_DOLLARS,
        refundable: JUNK_DEPOSIT_REFUNDABLE,
        terms: JUNK_DEPOSIT_TERMS,
        paidAt: paid.paidAt,
        /* Ours, for a refund or a chase. Never in a customer projection. */
        stripeSessionId: paid.sessionId,
        stripePaymentIntentId: paid.paymentIntentId || null,
        /* What Stripe says was taken, beside what we meant to charge. They
           should agree; if they ever do not, the record shows both. */
        amountPaidCents: paid.amountPaidCents ?? null,
        paymentId: paid.paymentId || null,
      },
      updatedAt: paid.paidAt,
    },
  };
}
