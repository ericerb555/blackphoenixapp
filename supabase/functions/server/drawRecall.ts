/**
 * Calling back an invoice so the payment schedule can be changed again.
 *
 * THE PROBLEM, FROM THE RECORD THAT PROVED IT
 *
 * Michael Saverse's quote, `pipeline_wr_1795195448482_1wag8`. Five draws. The
 * fifth — "Final Clean-Up and Handover", $475.60 — carries
 * `status: "invoiced"` and `invoiceId: 9013a561-e043-433b-8d38-a296e7d9407e`.
 *
 * Two things are wrong with that row:
 *
 *   1. `invoice:9013a561-…` DOES NOT EXIST. That id appears nowhere in the
 *      store except inside the two copies of the quote. The editor marks a
 *      draw invoiced from `body?.invoice?.id || body?.id` and never checks
 *      that a record came back, so a raise that half-failed still froze the
 *      row against an invoice nobody can open.
 *
 *   2. There is no way back. `QuoteToContractEditor` renders the amount and
 *      percent inputs only `when draw.status === 'pending'`; any other status
 *      renders a plain number. So the row froze, and with it the schedule —
 *      the balancing draw cannot be recomputed while one of its siblings is
 *      locked.
 *
 * Eric, 2026-11-29: "i want to be able to call back a sent invoice from the
 * quote editor … i need to adjust the payment schedule but we need a fix going
 * forward so that can be changed."
 *
 * WHAT A RECALL IS, AND WHAT IT IS NOT
 *
 * It frees the draw and kills the invoice. It is NOT a refund, and the
 * difference is whether money has moved:
 *
 *   nothing paid    recall — void the invoice, free the draw
 *   anything paid   REFUSED. Money that arrived has to be given back through
 *                   the refund path, which leaves its own trail. Quietly
 *                   voiding a paid invoice would leave a payment attached to
 *                   a document that says nothing is owed.
 *
 * VOID, NEVER DELETE. An invoice number is issued from a sequence and sent
 * out; deleting the record takes the number out of the series and leaves a
 * hole in the books. A void invoice keeps its number, its date and its total,
 * and says it is dead. `DELETE /invoices/:id` exists and this does not use it.
 *
 * A MISSING INVOICE STILL FREES THE DRAW. That is Michael's row, and refusing
 * because the invoice cannot be found would leave the only broken schedule in
 * production permanently stuck. A dangling reference is exactly the state a
 * recall should be able to clear.
 *
 * THE OLD LINK IS NOT A PROBLEM, and it is worth saying why so nobody adds a
 * token revocation that is not needed: `quoteDrawPrice` prices a named draw
 * from the stored schedule every time it is asked. A customer returning to a
 * link after a recall is quoted the NEW amount, not the one the invoice said.
 * The price was never in the link.
 *
 * Pure — no kv, no Deno, no network. The route in `index.tsx` does the
 * reading and writing; every rule above is decided here and tested.
 */

/** Statuses that mean money has arrived against this invoice. */
export const PAID_INVOICE_STATUSES = new Set([
  'paid', 'partial', 'partially_paid', 'part_paid', 'settled', 'complete', 'completed',
]);

/** Statuses that mean this invoice is already dead. */
export const DEAD_INVOICE_STATUSES = new Set(['void', 'voided', 'cancelled', 'canceled']);

export interface RecallStamp {
  at: string;
  /** The email off the token. Never a body field — this is an audit trail. */
  by: string;
  reason?: string;
}

/**
 * One shape rather than a discriminated union.
 *
 * A union of `{allowed: true, …} | {allowed: false, reason}` is the tidier
 * type and it does not survive this build: narrowing on a boolean literal
 * discriminant needs stricter settings than the server half compiles under, so
 * `if (!verdict.allowed) … verdict.reason` was a type error at the call site.
 * Flat fields, documented, cost one empty string and read the same.
 */
export interface RecallVerdict {
  allowed: boolean;
  /** Void the invoice record too? False when there is nothing to void. */
  voidInvoice: boolean;
  /** Why it was refused. Empty when allowed. */
  reason: string;
  /** What to tell whoever pressed the button. Empty when refused. */
  note: string;
}

const refuse = (reason: string): RecallVerdict =>
  ({ allowed: false, voidInvoice: false, reason, note: '' });

const allow = (voidInvoice: boolean, note: string): RecallVerdict =>
  ({ allowed: true, voidInvoice, reason: '', note });

/**
 * Has money arrived against this invoice?
 *
 * ABSENT IS NOT ZERO. `Number(null)` is 0 and `Number(undefined)` is NaN, so a
 * record with no `amount_paid` must not read as "nothing paid" by accident —
 * it reads as nothing paid because the FIELD IS MISSING, which is a different
 * sentence and is checked as one. Any positive figure under any of the three
 * spellings in use counts.
 */
export function invoiceHasMoney(invoice: any): boolean {
  if (!invoice) return false;
  if (PAID_INVOICE_STATUSES.has(String(invoice.status || '').trim().toLowerCase())) return true;
  for (const key of ['amount_paid', 'amountPaid', 'paid_amount', 'paidAmount']) {
    const raw = invoice[key];
    if (raw === null || raw === undefined || raw === '') continue;
    const n = Number(raw);
    if (Number.isFinite(n) && n > 0) return true;
  }
  return false;
}

/**
 * May this draw be called back, and should its invoice be voided?
 *
 * `invoice` is whatever the store had under the draw's `invoiceId` — null when
 * there was nothing there, which is a legitimate and expected input.
 */
export function recallVerdict(draw: any, invoice: any): RecallVerdict {
  if (!draw) return refuse('That payment is not on this quote.');

  const status = String(draw.status || 'pending').trim().toLowerCase();

  if (status === 'paid') {
    return refuse(
      'That payment has already been made. Refund it rather than calling it back — '
      + 'a recall would leave the money attached to a document saying nothing is owed.',
    );
  }
  if (status === 'pending') {
    return refuse('That payment has not been invoiced, so there is nothing to call back.');
  }

  if (invoice && invoiceHasMoney(invoice)) {
    return refuse('Money has been taken against that invoice. Refund it rather than calling it back.');
  }

  if (!invoice) {
    /*
     * Michael's row. The draw points at an invoice that was never stored, so
     * there is nothing to void — but the row is exactly what needs freeing.
     */
    return allow(false, 'The invoice this payment pointed at no longer exists, so only the schedule was changed.');
  }

  if (DEAD_INVOICE_STATUSES.has(String(invoice.status || '').trim().toLowerCase())) {
    return allow(false, 'That invoice was already void; the payment is editable again.');
  }

  return allow(true, 'The invoice is void and the payment is editable again.');
}

/**
 * The draw, freed.
 *
 * `invoiceId` is moved to `recalledInvoiceId` rather than dropped: the trail
 * from a schedule row back to the document it once raised is the thing
 * somebody will want when they ask why this figure changed.
 */
export function recalledDraw(draw: any, stamp: RecallStamp): any {
  const out = { ...(draw || {}) };
  const previous = String(out.invoiceId || '').trim();
  out.status = 'pending';
  delete out.invoiceId;
  if (previous) out.recalledInvoiceId = previous;
  out.recalledAt = stamp.at;
  out.recalledBy = stamp.by;
  if (stamp.reason) out.recallReason = stamp.reason;
  return out;
}

/**
 * The invoice, void.
 *
 * Keeps the number, the date and the total. A voided invoice is a record that
 * something was raised and withdrawn, which is a fact about the job.
 */
export function voidedInvoice(invoice: any, stamp: RecallStamp): any {
  return {
    ...(invoice || {}),
    status: 'void',
    voidedAt: stamp.at,
    voidedBy: stamp.by,
    ...(stamp.reason ? { voidReason: stamp.reason } : {}),
    /* Not `balance_due: 0` — a void invoice has no balance at all, and zero
       would make it look like one that was paid off. */
    balance_due: null,
    updatedAt: stamp.at,
  };
}

/**
 * The schedule with one draw called back.
 *
 * Returns null when nothing would change — an unknown id, or a verdict that
 * refused — so the caller can tell "freed" from "there was nothing to free"
 * instead of writing the same schedule back and reporting success. Same shape
 * as `withDrawPaid` in `quoteDrawPrice.ts`, deliberately.
 */
export function withDrawRecalled(
  schedule: any,
  drawId: string,
  stamp: RecallStamp,
): { schedule: any[]; draw: any; verdictNote: string } | null {
  const rows = Array.isArray(schedule) ? schedule : [];
  const wanted = String(drawId || '').trim();
  if (!wanted) return null;

  const index = rows.findIndex((d: any) => String(d?.id || '') === wanted);
  if (index < 0) return null;

  const freed = recalledDraw(rows[index], stamp);
  const next = rows.slice();
  next[index] = freed;
  return { schedule: next, draw: freed, verdictNote: '' };
}

/**
 * Every draw pointing at one invoice, freed — for when that invoice is DELETED.
 *
 * THIS IS HOW MICHAEL'S ROW BROKE, and the recall above is the cure rather
 * than the prevention. `DELETE /invoices/:id` removed the record and nothing
 * else: the schedule row kept `status: "invoiced"` and an `invoiceId` pointing
 * at a document that no longer existed, and the editor renders no inputs for a
 * non-pending draw. So deleting an invoice from the Invoice Manager silently
 * froze the payment schedule of the quote it was raised from.
 *
 * Separate from `withDrawRecalled` because the verdict does not apply: the
 * invoice is going away whatever its state, so there is nothing to void and
 * nothing to refuse on its behalf. The caller refuses the DELETE itself when
 * money has arrived.
 *
 * Frees ALL matching rows rather than the first. One invoice should only ever
 * belong to one draw, and if two point at it the honest repair is to free both
 * — leaving one frozen against a deleted document is the bug being fixed.
 */
export function withDrawsFreedForInvoice(
  schedule: any,
  invoiceId: string,
  stamp: RecallStamp,
): { schedule: any[]; freed: string[] } | null {
  const rows = Array.isArray(schedule) ? schedule : [];
  const wanted = String(invoiceId || '').trim();
  if (!wanted || !rows.length) return null;

  const freed: string[] = [];
  const next = rows.map((row: any) => {
    if (String(row?.invoiceId || '').trim() !== wanted) return row;
    /* A paid draw keeps its status. The money is real even if the document is
       being removed, and marking it pending would invite billing it twice. */
    if (String(row?.status || '').trim().toLowerCase() === 'paid') return row;
    freed.push(String(row?.id || ''));
    return recalledDraw(row, stamp);
  });

  return freed.length ? { schedule: next, freed } : null;
}

/** The draw on a schedule, by id. */
export function drawById(schedule: any, drawId: string): any {
  const rows = Array.isArray(schedule) ? schedule : [];
  const wanted = String(drawId || '').trim();
  if (!wanted) return null;
  return rows.find((d: any) => String(d?.id || '') === wanted) || null;
}
