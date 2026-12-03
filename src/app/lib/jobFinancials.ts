/**
 * jobFinancials — how a job is doing, from records that exist.
 *
 * WHAT THIS DELIBERATELY DOES NOT REPORT
 *
 * Margin, profit, or cost. It would be easy to subtract the quote's material
 * and labour subtotals from its total and call the difference profit, and it
 * would be wrong: those are what the customer is CHARGED, not what the work
 * COSTS. Real cost lives in purchase orders and in the hours employees bill to
 * a work order, and until this reads those, a margin figure here would be a
 * confident number with nothing behind it.
 *
 * This project has already been bitten by exactly that: dashboards carrying
 * revenue, ratings and conversion figures that were literals typed into a
 * component. A screen an owner makes decisions on has to be countable or
 * absent.
 *
 * So: quoted, invoiced, paid, outstanding, and what is left to invoice. All
 * five are sums of records somebody can be shown.
 */

export interface InvoiceLike {
  project_id?: string | null;
  total_amount?: number | null;
  paid_amount?: number | null;
  balance_due?: number | null;
  status?: string | null;
}

/**
 * A payment record, which is how money arrives when there is no invoice.
 *
 * `invoiceId` is what keeps this from double counting: a payment against an
 * invoice is already inside that invoice's `paid_amount`, so only the ones
 * belonging to no invoice are added on top.
 */
export interface PaymentLike {
  amount?: number | null;
  status?: string | null;
  invoiceId?: string | null;
  invoice_id?: string | null;
}

/** Money that has actually arrived. Anything else is an intention. */
const ARRIVED = ['paid', 'completed', 'succeeded'];

export interface JobFinancials {
  /** What the customer agreed to, when a quote exists. */
  quoted: number | null;
  /** Billed so far, across every invoice raised against this job. */
  invoiced: number;
  /** Actually received — from invoices AND from payments raising no invoice. */
  paid: number;
  /**
   * Received without an invoice behind it: a quote deposit, a scheduled draw.
   *
   * Reported separately because it is the figure that was missing. A draw paid
   * from a quote link raises no invoice, so an invoice-only view of this job
   * said nothing had been paid while the money was in the bank.
   */
  directPaid: number;
  /** Billed and not yet received. */
  outstanding: number;
  /**
   * Still to collect against the quote, however it gets billed.
   *
   * `outstanding` only knows about invoices, so on a job paid entirely through
   * its payment schedule it is zero whether the customer has paid everything
   * or nothing. This is the figure to show somebody asking "do they still owe
   * us". Null when nothing has been quoted to measure against.
   */
  stillToCollect: number | null;
  /** Quoted, not yet billed, AND not already collected. Null with no quote. */
  toInvoice: number | null;
  /** How many invoices this is counted from. */
  invoiceCount: number;
  /**
   * Billed beyond the quote.
   *
   * Not an error — change orders are real — but worth surfacing, because the
   * other reason it happens is invoicing the same work twice.
   */
  overInvoiced: boolean;
}

const money = (value: unknown): number => {
  const n = Number(value);
  return Number.isFinite(n) ? n : 0;
};

const round = (n: number) => Math.round(n * 100) / 100;

/**
 * The money on one job.
 *
 * `quoted` comes from the quote's own total; pass whatever `quoteTotal` gave
 * you, including null when nothing has been quoted. `invoices` should already
 * be the ones belonging to this job.
 */
/**
 * `direct` takes either shape, and the reason is which caller has what.
 *
 * A screen holding the payment ROWS passes them and this filters them. The
 * pipeline board does not: it holds one `PaymentProgress` per quote, because
 * fetching per card would be thirty requests. That object already reports
 * `directPaidTotal` — computed by the same rule, in the one module that owns
 * the question — so it passes the NUMBER rather than re-deriving anything.
 *
 * The alternative was a second summing of payments in the browser, which is
 * the fault this codebase keeps paying for: two places that agree about field
 * names and disagree about arithmetic.
 */
export function jobFinancials(
  quoted: number | null | undefined,
  invoices: InvoiceLike[] | null | undefined,
  direct?: PaymentLike[] | number | null,
): JobFinancials {
  const rows = (invoices || []).filter(Boolean);

  const invoiced = round(rows.reduce((sum, i) => sum + money(i.total_amount), 0));
  const invoicePaid = round(rows.reduce((sum, i) => sum + money(i.paid_amount), 0));

  /**
   * MONEY THAT ARRIVED WITHOUT AN INVOICE, which this used to miss entirely.
   *
   * Eric, 2026-11-30: "the paid amount is shown as 0.00 and it fully paid …
   * we can not have miss matching amounts this is very important."
   *
   * His demo quote was paid in full — two $5 draws, both settled, both with
   * payment records — and this panel read `Paid 0.00` because a draw paid from
   * a quote link raises NO INVOICE, and every figure here came from invoices.
   *
   * Only payments belonging to no invoice are counted, because one against an
   * invoice is already inside that invoice's `paid_amount`. Adding both would
   * report twice the money, which is a worse mismatch than the one being
   * fixed.
   */
  const directPaid = typeof direct === 'number'
    /* Already summed by `paymentProgress`. Negative is not a payment, and an
       unreadable figure is nothing rather than NaN. */
    ? round(Math.max(0, money(direct)))
    /* `Array.isArray`, not a truthiness check: a string is truthy and has no
       `.filter`, so `direct || []` threw on one. Anything that is neither a
       number nor an array of rows contributes nothing. */
    : round((Array.isArray(direct) ? direct : [])
      .filter(Boolean)
      .filter((p) => !String(p?.invoiceId ?? p?.invoice_id ?? '').trim())
      .filter((p) => ARRIVED.includes(String(p?.status || '').trim().toLowerCase()))
      .reduce((sum, p) => sum + money(p.amount), 0));

  const paid = round(invoicePaid + directPaid);

  /**
   * Outstanding is taken from each invoice's own balance where it has one.
   *
   * Recomputing it as invoiced minus paid would quietly disagree with the
   * invoice itself whenever a discount, a write-off or a part-payment has been
   * recorded against the invoice rather than derived. The invoice is the
   * record; this only adds them up.
   */
  const outstanding = round(rows.reduce((sum, i) => {
    const stated = i.balance_due;
    if (stated !== undefined && stated !== null && Number.isFinite(Number(stated))) {
      return sum + money(stated);
    }
    return sum + Math.max(0, money(i.total_amount) - money(i.paid_amount));
  }, 0));

  const hasQuote = quoted !== null && quoted !== undefined && Number.isFinite(Number(quoted));
  const quotedValue = hasQuote ? round(Number(quoted)) : null;

  return {
    quoted: quotedValue,
    invoiced,
    paid,
    directPaid,
    outstanding,
    stillToCollect: quotedValue === null ? null : round(Math.max(0, quotedValue - paid)),
    /**
     * WHAT IS LEFT TO BILL, NET OF WHAT HAS ALREADY BEEN COLLECTED.
     *
     * Eric, 2026-11-30: "i should not be able to bill out something already
     * paid."
     *
     * This was `quoted - invoiced`, so a job paid in full through its payment
     * schedule — no invoices at all — reported its whole value as still to
     * bill. The screen then invited exactly the double charge he is naming.
     *
     * THE SIGN IS KEPT, deliberately. Flooring this at zero was my first
     * attempt and a test caught it: "the sign says which way it went" is an
     * existing contract, and a negative figure is how billing past the quote
     * announces itself. Callers that only want a prompt already test for
     * `> 0`, so nothing needs the floor.
     */
    toInvoice: quotedValue === null ? null : round(quotedValue - invoiced - directPaid),
    invoiceCount: rows.length,
    overInvoiced: quotedValue !== null && round(invoiced + directPaid) > quotedValue,
  };
}

/** Group invoices by the job they were raised against. */
export function invoicesByJob(invoices: InvoiceLike[] | null | undefined): Map<string, InvoiceLike[]> {
  const byJob = new Map<string, InvoiceLike[]>();
  for (const invoice of invoices || []) {
    const id = String(invoice?.project_id || '').trim();
    // An invoice with no job attached belongs to no job. It is not everybody's.
    if (!id) continue;
    const list = byJob.get(id);
    if (list) list.push(invoice);
    else byJob.set(id, [invoice]);
  }
  return byJob;
}
