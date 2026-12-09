/**
 * A receipt from somebody standing in a supply yard with their phone.
 *
 * Eric, 2026-12-02: "i want to be able to add an employee to a job and then
 * they will be able to punch in and out to to keep track of there time i
 * should [not] have to say home many hours i just want to allow them to punch
 * in and get paid off that job, as well ass add reciepts."
 *
 * The punching half already works — another session built it the same day. The
 * receipt half did not exist at all, and the obvious way to build it was a
 * trap.
 *
 * WHY NOT THE ROUTE THAT WAS ALREADY THERE
 *
 * `POST /job-financials/kv` takes a KEY AND A WHOLE VALUE and writes it
 * last-wins — for purchases, the entire array for that job. A phone posting
 * its own `localStorage` copy would silently delete every receipt added since
 * that copy was loaded, and `jobFinancialService` is a localStorage cache that
 * hydrates on page load, so a stale copy is the normal case rather than the
 * unlucky one. It is also unscoped: any staff account can write any job's
 * costs.
 *
 * So a receipt is APPENDED, one record at a time, server side. This module is
 * the shape and the rules; the route does the reading, the writing and the
 * photograph.
 *
 * THE SHAPE IS `PurchaseEntry`, deliberately — the same one
 * `jobFinancialService` already writes and `job-financials` already rolls into
 * a job's cost. A new store would be a second answer to "what did this job
 * cost", and the one thing worse than no receipts is two subtotals.
 */

/** Where the money came from. A closed set, because it decides who is owed. */
export const PAID_WITH = ['personal', 'company-card', 'company-account', 'cash'] as const;
export type PaidWith = typeof PAID_WITH[number];

/** What it was for. Matches the categories job costing already groups by. */
export const RECEIPT_CATEGORIES = [
  'materials', 'tools', 'fuel', 'dump-fees', 'permits', 'rental', 'other',
] as const;

export interface ReceiptInput {
  vendor?: unknown;
  totalCost?: unknown;
  description?: unknown;
  category?: unknown;
  paidWith?: unknown;
  date?: unknown;
  invoiceNumber?: unknown;
}

export interface ReceiptContext {
  jobId: string;
  /** From the verified token. NEVER from the request body — this is who gets paid back. */
  submittedBy: string;
  submittedByName?: string;
  /** Storage path of the photograph, when one was uploaded. */
  receiptUrl?: string;
  id: string;
  now: string;
}

export interface JobReceipt {
  id: string;
  jobId: string;
  date: string;
  vendor: string;
  category: string;
  description: string;
  quantity: number;
  unitCost: number;
  totalCost: number;
  receiptUrl?: string;
  invoiceNumber?: string;
  paymentMethod: PaidWith;
  paidBy: string;
  /**
   * Submitted, not approved. The COST is real the moment the money left — so
   * it counts towards the job immediately — but whether the company owes this
   * person back is a separate decision somebody has to make.
   */
  status: 'submitted';
  /** True when they paid out of their own pocket and are owed it back. */
  reimbursable: boolean;
  submittedBy: string;
  submittedAt: string;
  source: 'employee-portal';
}

const str = (v: unknown): string => String(v ?? '').trim();
const money = (v: unknown): number => {
  /*
   * A BLANK IS MISSING, NOT ZERO. `Number('')` is 0 and finite, so an empty
   * amount field used to fall through to the "more than nothing" refusal —
   * which tells somebody their receipt was for nothing when what happened is
   * that they had not typed it yet. Caught by a test on the message.
   */
  const text = str(v).replace(/[$,]/g, '');
  if (!text) return NaN;
  const n = Number(text);
  return Number.isFinite(n) ? Math.round(n * 100) / 100 : NaN;
};

/** A receipt cannot be for more than this without somebody looking first. */
export const RECEIPT_CEILING = 10_000;

export interface ReceiptResult {
  ok: boolean;
  error?: string;
  receipt?: JobReceipt;
}

/**
 * Turn what the phone sent into a record, or say why not.
 *
 * Refuses rather than coerces. A receipt that silently becomes $0, or lands on
 * today because the date did not parse, is worse than one the person is asked
 * to re-enter — they are standing there with the paper in their hand.
 */
export function receiptFrom(input: ReceiptInput, context: ReceiptContext): ReceiptResult {
  const jobId = str(context?.jobId);
  if (!jobId) return { ok: false, error: 'Which job is this for?' };

  const submittedBy = str(context?.submittedBy).toLowerCase();
  if (!submittedBy) return { ok: false, error: 'Sign in to add a receipt.' };

  const vendor = str(input?.vendor).slice(0, 200);
  if (!vendor) return { ok: false, error: 'Who did you buy it from?' };

  const total = money(input?.totalCost);
  if (!Number.isFinite(total)) return { ok: false, error: 'How much was it?' };
  if (!(total > 0)) return { ok: false, error: 'A receipt has to be more than nothing.' };
  if (total > RECEIPT_CEILING) {
    return {
      ok: false,
      error: `That is over $${RECEIPT_CEILING.toLocaleString('en-US')}. Ask the office to enter this one.`,
    };
  }

  /*
   * The date, read as a plain day. A receipt is from a day, not an instant,
   * and a phone in a different timezone from the office must not file
   * yesterday's fuel under tomorrow.
   */
  const asked = str(input?.date);
  let date = str(context?.now).split('T')[0];
  if (asked) {
    const day = asked.slice(0, 10);
    if (!/^\d{4}-\d{2}-\d{2}$/.test(day) || Number.isNaN(Date.parse(day))) {
      return { ok: false, error: 'That date is not a date.' };
    }
    /* A receipt from the future is a mistake, not a purchase. */
    if (day > date) return { ok: false, error: 'That receipt is dated in the future.' };
    date = day;
  }

  const category = (RECEIPT_CATEGORIES as readonly string[]).includes(str(input?.category))
    ? str(input?.category)
    : 'materials';

  const paidWith = (PAID_WITH as readonly string[]).includes(str(input?.paidWith))
    ? str(input?.paidWith) as PaidWith
    : 'personal';

  return {
    ok: true,
    receipt: {
      id: str(context.id),
      jobId,
      date,
      vendor,
      category,
      description: str(input?.description).slice(0, 500) || vendor,
      /*
       * One line, at its own price. The quantity/unitCost pair exists because
       * `PurchaseEntry` has it and job costing multiplies them — so a receipt
       * is quantity 1 at the whole amount, which multiplies back to itself.
       */
      quantity: 1,
      unitCost: total,
      totalCost: total,
      ...(str(context.receiptUrl) ? { receiptUrl: str(context.receiptUrl) } : {}),
      ...(str(input?.invoiceNumber) ? { invoiceNumber: str(input?.invoiceNumber).slice(0, 100) } : {}),
      paymentMethod: paidWith,
      /* The name if we have one, because a job cost report naming an email
         address reads like a system and not like a person. */
      paidBy: str(context.submittedByName) || submittedBy,
      status: 'submitted',
      reimbursable: paidWith === 'personal' || paidWith === 'cash',
      submittedBy,
      submittedAt: str(context.now),
      source: 'employee-portal',
    },
  };
}

/**
 * Add one receipt to what the job already has.
 *
 * APPEND, and never a rewrite. This is the whole reason the module exists —
 * see the note at the top about the blob route that would have deleted the
 * others.
 *
 * Rubbish already in the stored array is kept rather than dropped: it is
 * somebody's record even when this code cannot read it, and quietly discarding
 * rows on the way past is how a cost disappears.
 */
export function appendReceipt(existing: unknown, receipt: JobReceipt): any[] {
  const rows = Array.isArray(existing) ? existing.slice() : [];
  /* The same receipt submitted twice — a double tap, or a retry after a
     timeout that actually succeeded — is one receipt. */
  if (rows.some((r: any) => r && str(r.id) === str(receipt.id))) return rows;
  rows.push(receipt);
  return rows;
}

/**
 * Is this the same purchase somebody already entered?
 *
 * Not an id match — a judgement, for warning a person rather than refusing
 * them. Same job, same vendor, same amount, same day. Two identical receipts
 * on one day do happen, so this informs and never blocks.
 */
export function looksLikeDuplicate(existing: unknown, receipt: JobReceipt): boolean {
  const rows = Array.isArray(existing) ? existing : [];
  return rows.some((r: any) => r
    && str(r.id) !== str(receipt.id)
    && str(r.vendor).toLowerCase() === receipt.vendor.toLowerCase()
    && Math.abs(Number(r.totalCost) - receipt.totalCost) < 0.005
    && str(r.date).slice(0, 10) === receipt.date);
}

/**
 * What the job has been charged in receipts, for a total somebody can check.
 *
 * CREDITS COME OFF. A supplier refund is stored as a positive amount with
 * `kind: 'credit'` — the sign is carried by the direction and never by the
 * figure — so a total that merely added would report a job as having spent
 * more the moment money came back to it.
 *
 * The rule, and the argument for it, live in `src/app/lib/creditKind.ts`.
 * This is the server's half of it, written out rather than imported because
 * the edge function bundles only from this directory; `tests/jobCredits` holds
 * the two to the same answer. A row with no `kind` is a purchase, which is
 * what every row written before 2026-12-08 is.
 */
export function receiptsTotal(rows: unknown): number {
  const list = Array.isArray(rows) ? rows : [];
  const sum = list.reduce((t: number, r: any) => {
    const n = Number(r?.totalCost);
    if (!Number.isFinite(n)) return t;
    const credit = String(r?.kind ?? '').toLowerCase() === 'credit';
    return t + (credit ? -Math.abs(n) : n);
  }, 0);
  return Math.round(sum * 100) / 100;
}
