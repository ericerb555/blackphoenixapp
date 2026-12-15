/**
 * What the NEXT payment on a quote is — not just the deposit.
 *
 * Eric, 2026-11-29: "yes do the link for the final payment too then i can test
 * it".
 *
 * THE DEPOSIT WAS THE ONLY THING A CUSTOMER COULD PAY FROM A LINK. Every
 * other draw — the progress payments and the final — had to become an
 * invoice, and an invoice is only visible to a signed-in account. So the
 * customer who paid a deposit from their phone in thirty seconds then had to
 * be chased for the balance by another route entirely.
 *
 * The schedule already says what is owed and when. This reads the next thing
 * owed off it, so the same link that took the deposit takes the rest.
 *
 * NO NEW TOKEN. The customer already holds a link to this quote; the share
 * token is the credential and it is good for thirty days. Issuing a second
 * kind of link for the same quote would be a second thing to revoke, a second
 * thing to expire, and a second way to get it wrong.
 *
 * THE SERVER PRICES IT, as it does the deposit. A browser that posts an
 * amount is a browser that can post one dollar, which is the hole
 * `quoteDepositPrice` was written to close — this closes the same one for
 * every other draw.
 */

export interface DrawPrice {
  /** The draw's id, so the payment can be matched back to it. */
  drawId: string;
  label: string;
  amount: number;
  /** Where it sits in the schedule, for the customer's own orientation. */
  index: number;
  of: number;
  error?: string;
}

const money = (n: unknown) => {
  const v = Number(n);
  return Number.isFinite(v) && v > 0 ? Math.round(v * 100) / 100 : 0;
};

/** Draws that still want paying, in schedule order. */
function pending(quote: any): any[] {
  const schedule = Array.isArray(quote?.paymentSchedule) ? quote.paymentSchedule : [];
  return schedule.filter((d: any) => String(d?.status || 'pending') !== 'paid');
}

/**
 * Price one draw, by id, or the next one owed when no id is given.
 *
 * Returns `amount: 0` with a reason rather than throwing, because every
 * caller is a checkout that has to say something useful to a customer who is
 * standing there with a card in their hand.
 */
export function quoteDrawPrice(quote: any, drawId?: string | null): DrawPrice {
  const empty = { drawId: '', label: '', amount: 0, index: 0, of: 0 };
  if (!quote) return { ...empty, error: 'That quote could not be found.' };

  const schedule = Array.isArray(quote.paymentSchedule) ? quote.paymentSchedule : [];
  if (!schedule.length) {
    return { ...empty, error: 'This quote has no payment schedule, so there is nothing to pay yet.' };
  }

  const wanted = String(drawId || '').trim();
  const open = pending(quote);

  /*
   * A NAMED DRAW THAT IS ALREADY PAID IS REFUSED, not quietly replaced by the
   * next one. A customer who returns to an old link and presses the button
   * again must be told it is settled, never charged a second time for a
   * payment that happens to be the same size.
   */
  if (wanted) {
    const index = schedule.findIndex((d: any) => String(d?.id || '') === wanted);
    if (index < 0) return { ...empty, error: 'That payment is not on this quote.' };
    const draw = schedule[index];
    if (String(draw?.status || 'pending') === 'paid') {
      return {
        drawId: wanted, label: String(draw?.label || 'Payment'), amount: 0,
        index: index + 1, of: schedule.length,
        error: 'That payment has already been made.',
      };
    }
    const amount = money(draw?.amount);
    return {
      drawId: wanted,
      label: String(draw?.label || '').trim() || 'Payment',
      amount,
      index: index + 1,
      of: schedule.length,
      ...(amount > 0 ? {} : { error: 'That payment has no amount on it.' }),
    };
  }

  if (!open.length) {
    return { ...empty, of: schedule.length, error: 'Every payment on this quote has been made.' };
  }

  const next = open[0];
  const index = schedule.findIndex((d: any) => d === next);
  const amount = money(next?.amount);
  return {
    drawId: String(next?.id || ''),
    label: String(next?.label || '').trim() || 'Payment',
    amount,
    index: index + 1,
    of: schedule.length,
    ...(amount > 0 ? {} : { error: 'That payment has no amount on it.' }),
  };
}

/**
 * Mark one draw paid, returning the new schedule.
 *
 * Returns null when nothing changed — an unknown id, or a draw already
 * settled — so a caller can tell "recorded" from "there was nothing to
 * record" rather than writing the same schedule back and logging a success.
 */
export function withDrawPaid(
  quote: any,
  drawId: string,
  paidAt: string,
  paymentId?: string,
): any[] | null {
  const schedule = Array.isArray(quote?.paymentSchedule) ? quote.paymentSchedule : [];
  const wanted = String(drawId || '').trim();
  if (!wanted) return null;

  let changed = false;
  const next = schedule.map((d: any) => {
    if (String(d?.id || '') !== wanted) return d;
    if (String(d?.status || 'pending') === 'paid') return d;
    changed = true;
    return { ...d, status: 'paid', paidAt, ...(paymentId ? { paymentId } : {}) };
  });
  return changed ? next : null;
}

/**
 * IS THERE ALREADY MONEY AGAINST THIS DRAW?
 *
 * Eric, 2026-12-15: *"i should not be able to request again when its been
 * recieved"*.
 *
 * `quoteDrawPrice` already refuses a draw the SCHEDULE calls paid. That was
 * not enough, and the day he asked shows why: $20,000 sat on a live Stripe
 * session as `pending_confirmation` because the webhook was being answered
 * 401, so the schedule still said unpaid and the request button was still
 * willing. The money had been received; only the record had not caught up.
 *
 * So a request is refused while a payment for that draw is PAID or AWAITING
 * CONFIRMATION. The second is the important half — it is the state a customer
 * is in between pressing pay and Stripe's webhook landing, which is the exact
 * window in which somebody would be asked twice for the same money.
 *
 * `failed` and `demo` records are ignored: a card that was declined is a
 * reason to ask again, not a reason to stop.
 */
export const UNSETTLED_PAYMENT_STATUSES = ['paid', 'pending_confirmation'] as const;

export interface PaymentAlreadyTaken {
  paymentId: string;
  status: string;
  amount: number;
  /** What to tell whoever pressed the button. */
  reason: string;
}

export function paymentAlreadyTaken(
  payments: any[],
  quoteId: string,
  drawId: string,
): PaymentAlreadyTaken | null {
  const quote = String(quoteId || '').trim();
  const draw = String(drawId || '').trim();
  if (!quote || !draw) return null;

  for (const payment of payments || []) {
    if (String(payment?.quoteId || '').trim() !== quote) continue;
    if (String(payment?.drawId || '').trim() !== draw) continue;
    const status = String(payment?.status || '').trim().toLowerCase();
    if (!(UNSETTLED_PAYMENT_STATUSES as readonly string[]).includes(status)) continue;

    const amount = money(payment?.amount);
    return {
      paymentId: String(payment?.id || ''),
      status,
      amount,
      reason: status === 'paid'
        ? `That payment has already been made — $${amount.toLocaleString('en-US')} was received.`
        : `A payment of $${amount.toLocaleString('en-US')} for this draw is already with Stripe and`
          + ` waiting to be confirmed. Asking again would charge for it twice.`,
    };
  }
  return null;
}

