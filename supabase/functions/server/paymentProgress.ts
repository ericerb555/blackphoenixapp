/**
 * Where a job's money has got to: what has been paid, what is next, what is left.
 *
 * Eric, 2026-11-30: "why dont i see the payment in the pipline once the
 * payment was accepted it should post in there", and then "update all poratls
 * to track payments and upcomming payments as well".
 *
 * WHY THIS IS ONE MODULE AND NOT A SUM IN EVERY SCREEN
 *
 * The pipeline, the customer portal and every other portal are about to ask
 * the same question, and a payment summary computed four times is four chances
 * to disagree about whether a job is paid up. Money shown differently on two
 * screens is worse than money shown on neither: somebody acts on the one that
 * happens to be wrong.
 *
 * TWO SOURCES, AND THEY ANSWER DIFFERENT QUESTIONS.
 *
 *   The SCHEDULE says what was agreed — the draws, their labels, their order.
 *   The PAYMENTS say what actually arrived.
 *
 * Neither is sufficient alone. A schedule marked paid is a claim; a payment
 * record is the evidence. And a payment can exist with no draw behind it (an
 * ad-hoc payment, a tip, an invoice) which the schedule will never know about.
 * So `paid` is taken from PAYMENTS and `next` from the SCHEDULE, and where the
 * two disagree that is reported rather than hidden — a draw the schedule calls
 * paid with no payment to show for it is a bookkeeping question somebody needs
 * to answer, not a rounding error.
 *
 * ONLY MONEY THAT ARRIVED COUNTS. A payment at `pending_confirmation` is a
 * checkout somebody opened; it may never be completed, and this project has
 * already had one sit there while the money was in Stripe. Counting it as paid
 * would report a job as settled on the strength of a customer clicking a
 * button.
 *
 * THE FEE IS NOT REVENUE AND IS NOT PART OF THE CONTRACT. `amount` is the job
 * figure; `chargedTotal` includes the card surcharge and any tip. A progress
 * bar built on `chargedTotal` would show a contract as overpaid the moment
 * somebody tips.
 */

export interface PaymentProgressDraw {
  id: string;
  label: string;
  amount: number;
  status: 'pending' | 'invoiced' | 'paid';
  trigger?: string;
  paidAt?: string;
  paymentId?: string;
}

export interface PaymentProgress {
  /** The contract figure the draws should add up to. */
  contractTotal: number;
  /** What actually arrived, from payment records only. */
  paidTotal: number;
  /**
   * Of that, what arrived with NO invoice behind it — a deposit, a draw.
   *
   * Reported separately because an invoice already carries its own payments in
   * `paid_amount`, so anything adding the two together needs to know which is
   * which or it reports the money twice. `jobFinancials` is that caller: its
   * figures come from invoices, and this is the part it would otherwise miss
   * entirely — which is how Eric's demo quote read "Paid 0.00" while fully
   * paid by its draws.
   */
  directPaidTotal: number;
  /** Contract less paid, never below zero. */
  remaining: number;
  /** 0–100, for a bar. Zero when there is no contract figure to divide by. */
  percentPaid: number;
  /** The next draw owed, when the schedule holds one. */
  next: PaymentProgressDraw | null;
  /** Every draw, with what is known about each. */
  draws: PaymentProgressDraw[];
  drawsPaid: number;
  /** The most recent payment that actually landed. */
  lastPaid: { amount: number; at: string; label: string } | null;
  /** A payment opened and never completed — worth seeing, never counted. */
  pendingCount: number;
  /**
   * The schedule says paid and no payment backs it, or the reverse. Reported
   * rather than smoothed over: it means the books and the agreement disagree.
   */
  discrepancy: string | null;
}

const money = (n: unknown) => {
  const v = Number(n);
  return Number.isFinite(v) ? Math.round(v * 100) / 100 : 0;
};

/** Money that has actually arrived. Anything else is an intention. */
const ARRIVED = ['paid', 'completed', 'succeeded'];
export function paymentHasLanded(payment: any): boolean {
  return ARRIVED.includes(String(payment?.status || '').toLowerCase());
}

export function paymentProgress(quote: any, payments: any[] = []): PaymentProgress {
  const schedule = Array.isArray(quote?.paymentSchedule) ? quote.paymentSchedule : [];

  const draws: PaymentProgressDraw[] = schedule.map((d: any, i: number) => ({
    id: String(d?.id || `draw-${i + 1}`),
    label: String(d?.label || d?.phase || '').trim() || 'Payment',
    amount: money(d?.amount),
    status: d?.status === 'paid' ? 'paid' : d?.status === 'invoiced' ? 'invoiced' : 'pending',
    ...(d?.trigger ? { trigger: String(d.trigger) } : {}),
    ...(d?.paidAt ? { paidAt: String(d.paidAt) } : {}),
    ...(d?.paymentId ? { paymentId: String(d.paymentId) } : {}),
  }));

  const mine = (payments || []).filter((p: any) => p && String(p.quoteId || '') === String(quote?.id || ''));
  const landed = mine.filter(paymentHasLanded);
  /* `amount`, never `chargedTotal`: the surcharge is the cost of paying by
     card and the tip is the crew's, and neither reduces what is owed on the
     contract. */
  const paidTotal = money(landed.reduce((sum: number, p: any) => sum + money(p.amount), 0));
  /* The part with no invoice behind it. See the field note. */
  const directPaidTotal = money(landed
    .filter((p: any) => !String(p?.invoiceId ?? p?.invoice_id ?? "").trim())
    .reduce((sum: number, p: any) => sum + money(p.amount), 0));

  /* The contract figure, preferring what the schedule adds up to when there is
     one — the draws are what the customer agreed to pay, and a stored total
     that disagrees with them is the bug this project has chased before. */
  const scheduleTotal = money(draws.reduce((s, d) => s + d.amount, 0));
  const storedTotal = money(quote?.totalCost ?? quote?.total ?? 0);
  const contractTotal = scheduleTotal > 0 ? scheduleTotal : storedTotal;

  const open = draws.filter((d) => d.status !== 'paid' && d.amount > 0);
  const next = open.length ? open[0] : null;

  const byDate = [...landed].sort(
    (a: any, b: any) => Date.parse(String(b.paidAt || b.createdAt || 0)) - Date.parse(String(a.paidAt || a.createdAt || 0)),
  );
  const latest = byDate[0];
  const lastPaid = latest
    ? {
        amount: money(latest.amount),
        at: String(latest.paidAt || latest.createdAt || ''),
        label: String(latest.drawLabel || (latest.depositBasis ? 'Deposit' : 'Payment')),
      }
    : null;

  const drawsPaid = draws.filter((d) => d.status === 'paid').length;
  const claimedPaid = money(draws.filter((d) => d.status === 'paid').reduce((s, d) => s + d.amount, 0));

  /*
   * The two sources disagreeing is a real event, not noise. It happened here
   * on 2026-11-30: a deposit was paid at Stripe, the webhook ignored it, and
   * the schedule went on saying the money was owed. Reporting it is how the
   * next one gets noticed without somebody reading the database.
   */
  let discrepancy: string | null = null;
  if (claimedPaid - paidTotal > 0.01) {
    discrepancy = `The schedule shows ${fmt(claimedPaid)} paid but only ${fmt(paidTotal)} is recorded against it.`;
  } else if (paidTotal - claimedPaid > 0.01 && draws.length > 0) {
    discrepancy = `${fmt(paidTotal)} has been received but the schedule only shows ${fmt(claimedPaid)} as paid.`;
  }

  return {
    contractTotal,
    paidTotal,
    directPaidTotal,
    remaining: Math.max(0, money(contractTotal - paidTotal)),
    percentPaid: contractTotal > 0 ? Math.min(100, Math.round((paidTotal / contractTotal) * 100)) : 0,
    next,
    draws,
    drawsPaid,
    lastPaid,
    pendingCount: mine.filter((p: any) => String(p.status || '') === 'pending_confirmation').length,
    discrepancy,
  };
}

function fmt(n: number) {
  return `$${n.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
}
