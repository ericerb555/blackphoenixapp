/**
 * One receipt, several jobs, and the arithmetic that has to come out exactly.
 *
 * Eric, 2026-12-08: *"i want to be able to add mutiple jobs to a dump reciept
 * it should allow me to spilt up the cost between the jobs to keep
 * accountability"*.
 *
 * A dump run is one ticket and one truck carrying three jobs' rubbish. Until
 * now a receipt belonged to exactly one job, so the honest options were to put
 * the whole ticket on one of them and let the other two look cheap, or to type
 * three receipts and have three tickets that never existed.
 *
 * WHY EACH JOB GETS ITS OWN ENTRY, AND NOT AN ALLOCATION ON ONE RECORD
 *
 * The plan for this said allocations, following the time entries, where one
 * record carries `allocations: [{ workOrderId, hours }]` and `hoursByPerson`
 * filters them per job. That is right for time and wrong here, and the reason
 * is where each thing is STORED.
 *
 * A time entry lives in one global list that every reader filters. A purchase
 * lives in its own job's bucket — `purchases_<jobId>` — and the tracker, the
 * financial page, the outcome report and this browser's cache all read that
 * bucket directly. A share expressed as an allocation on a per-job record
 * would be counted WHOLE by any reader that had not learned about allocations,
 * and that failure is silent and overstates a cost, which is the direction
 * that loses money quietly.
 *
 * So each job gets an entry for its own share, every existing reader stays
 * correct without being touched, and the shares sum to the ticket by
 * construction. What ties them together is `splitOf` — the same receipt id,
 * the same ticket total and the same photographs on every leg — so any one of
 * them can say "this $120 is part of a $360 ticket across three jobs", and the
 * group can be found from any member.
 *
 * THE SHARES MUST ACCOUNT FOR THE WHOLE TICKET.
 *
 * `jobTracker` reports unallocated HOURS rather than spreading them, because
 * guessing which job an hour belonged to is invention. Money differs in one
 * respect that matters: an unallocated share of a receipt is money that left
 * the company and sits in nobody's costs, and no screen would show it. So this
 * refuses a remainder instead of recording one, and says what the difference
 * is — the person is holding the ticket and can see where it goes.
 *
 * A CREDIT SPLITS THE SAME WAY, BECAUSE IT IS A MAGNITUDE
 *
 * Eric, 2026-12-08: *"do the credit split too"*. It needs no arithmetic of its
 * own. `creditKind.ts` settled that a credit is *"a positive number with a
 * direction, never a negative one"* — the direction lives in `kind` on the row,
 * and every total downstream reads `magnitude` and `signedAmount` rather than a
 * sign. So a $90 supplier refund covering two jobs splits into $60 and $30
 * exactly as a purchase would, and each leg carries `kind: 'credit'`.
 *
 * Which is why a NEGATIVE share is still refused here. A credit expressed as
 * −60 would put the direction in two places at once, and then nothing can tell
 * a refund from a minus somebody typed or from a figure another screen negated
 * on the way past. The shares are magnitudes; the row says which way the money
 * went.
 *
 */

export interface SplitLeg {
  jobId: string;
  amount: number;
}

export interface SplitResult {
  ok: boolean;
  error?: string;
  legs?: SplitLeg[];
}

const cents = (n: number): number => Math.round(n * 100);
const money = (c: number): number => Math.round(c) / 100;
const show = (n: number): string => `$${n.toFixed(2)}`;

/**
 * Read a typed amount the way the receipt form reads one.
 *
 * A BLANK IS MISSING, NOT ZERO — `jobReceipt.ts` makes the same point about
 * the same kind of field: `Number('')` is 0 and finite, so an empty box would
 * otherwise be refused as "no share of this receipt", which tells somebody
 * they decided something when what happened is they had not typed it yet.
 */
export function parseAmount(v: unknown): number {
  const text = String(v ?? '').replace(/[$,]/g, '').trim();
  if (!text) return Number.NaN;
  const n = Number(text);
  return Number.isFinite(n) ? money(cents(n)) : Number.NaN;
}

/**
 * Check a split before any of it is written.
 *
 * Refuses rather than coerces, for the reason `receiptFrom` gives: a share
 * silently rounded, or a job silently dropped, is a cost on the wrong job and
 * nobody finds it until the month is closed.
 */
export function parseSplit(input: unknown, total: number): SplitResult {
  if (!Array.isArray(input) || input.length === 0) {
    return { ok: false, error: 'Which jobs is this receipt for?' };
  }
  if (input.length < 2) {
    return {
      ok: false,
      error: 'A split needs at least two jobs. For one job, add the receipt to it directly.',
    };
  }
  if (!Number.isFinite(total) || total <= 0) {
    return { ok: false, error: 'How much was the receipt?' };
  }

  const legs: SplitLeg[] = [];
  const seen = new Set<string>();

  for (const raw of input) {
    const jobId = String((raw as any)?.jobId ?? '').trim();
    if (!jobId) return { ok: false, error: 'One of these rows has no job on it.' };
    if (seen.has(jobId)) {
      return { ok: false, error: 'That job is on this split twice. Put its whole share on one row.' };
    }
    seen.add(jobId);

    const amount = parseAmount((raw as any)?.amount);
    if (!Number.isFinite(amount)) {
      return { ok: false, error: 'One of these jobs has no share typed on it.' };
    }
    if (amount <= 0) {
      return {
        ok: false,
        error: 'A job on this split has no share. Remove the row rather than putting nothing on it.',
      };
    }
    legs.push({ jobId, amount });
  }

  const sum = legs.reduce((t, l) => t + cents(l.amount), 0);
  const whole = cents(total);
  if (sum !== whole) {
    const off = money(Math.abs(sum - whole));
    return {
      ok: false,
      error: sum < whole
        ? `The shares come to ${show(money(sum))} and the receipt is ${show(total)} — ${show(off)} is on no job.`
        : `The shares come to ${show(money(sum))}, which is ${show(off)} more than the ${show(total)} receipt.`,
    };
  }

  return { ok: true, legs };
}

/** What every leg carries, so the group can be found from any one of them. */
export interface SplitStamp {
  receiptId: string;
  receiptTotal: number;
  jobIds: string[];
}

export function splitStamp(receiptId: string, total: number, legs: SplitLeg[]): SplitStamp {
  return {
    receiptId,
    receiptTotal: money(cents(total)),
    jobIds: legs.map((l) => l.jobId),
  };
}

/**
 * What is left for the job whose screen this is.
 *
 * The form asks for the OTHER jobs' shares and this job keeps the rest, which
 * is both the smaller amount of typing and the reason the shares always sum:
 * the remainder is computed, never typed, so there is no penny to lose. Giving
 * every job its own box and asking for them to add up is how $359.99 happens.
 */
export function remainderFor(total: number, shares: unknown[]): number {
  let typed = 0;
  for (const s of shares) {
    const n = parseAmount(s);
    if (Number.isFinite(n)) typed += cents(n);
  }
  return money(cents(Number.isFinite(total) ? total : 0) - typed);
}
