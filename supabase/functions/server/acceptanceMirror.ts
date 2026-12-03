/**
 * What a customer agreed to, carried to the copy the office actually reads.
 *
 * THE TWO COPIES. A quote lives twice: `quote:<id>`, which the payment and
 * signing routes read and write, and `pipeline_<workRequestId>.quote`, which
 * the quote editor and the PDF read. Nothing keeps them in step by
 * construction — each route that writes one has to remember the other.
 *
 * WHAT WAS MISSING, measured on Michael Saverse's Q-2026-0007, 2026-12-01:
 *
 *     quote:qt-wr_…      agreedTotal 51,269.18   agreedDiscount: the grant
 *     pipeline_wr_….quote agreedTotal 0          agreedDiscount: null
 *
 * He signed for 51,269.18 and paid a $17,000 deposit against it. The editor
 * could not see either figure, so it re-resolved his discount from the live
 * grant every time it drew his schedule — which is the one thing
 * `contractTotalOf` says must never happen: "a grant that expires next month
 * must not change the price of a job somebody already agreed to."
 *
 * It did not misprice, by luck. `contractTotalOf` tests `> 0`, so a zero
 * `agreedTotal` falls through to `totalCost`, and the grant was still live at
 * the same ten per cent. Let the grant lapse and his signed price moves.
 *
 * BOTH ACCEPTANCE PATHS HAD THE HOLE:
 *
 *   signing     `POST /quotes/by-token/:token/sign` wrote `quote:<id>` only
 *   deposit     mirrored `paymentSchedule` and `approvalStatus` to the
 *               pipeline copy, and none of the agreed figures
 *
 * Eric's instruction about his own record stands and is not what this changes:
 * "leave the quote it doesnt need help we have an approved quote with
 * deposit." This is the general fix, so the NEXT quote does not land in that
 * shape. Nothing here rewrites anybody's data; it only makes the next
 * acceptance write both copies.
 *
 * Pure. The routes do the reading and the writing.
 */

/**
 * The fields that record an agreement, and nothing else.
 *
 * Deliberately NOT the whole quote. Copying a quote wholesale between the two
 * records is how the editor's in-progress pricing gets overwritten by a
 * server-side copy, or the other way about — the bug that once replaced
 * Michael's sent $53,545.47 quote with a cached draft. Only the acceptance
 * travels.
 */
export const ACCEPTANCE_FIELDS = [
  'status',
  'signature',
  'agreedTotal',
  'agreedAt',
  'agreedDiscount',
  'acceptedByDepositAt',
] as const;

export type AcceptanceStamp = Record<string, unknown>;

const num = (v: unknown): number => (Number.isFinite(Number(v)) ? Number(v) : 0);
const str = (v: unknown): string => String(v ?? '').trim();

/**
 * The agreement on this quote, or null if it has not been accepted.
 *
 * ABSENT STAYS ABSENT. A field the quote does not carry is left out of the
 * stamp rather than included as `0`, `''` or `null` — `quoteDoc` normalises a
 * missing `agreedTotal` to 0, and it is exactly that zero sitting on the
 * pipeline copy that started this. A stamp must never be able to teach the
 * other copy a zero.
 */
export function acceptanceStampOf(quote: any): AcceptanceStamp | null {
  if (!quote || typeof quote !== 'object') return null;

  const accepted = str(quote.status).toLowerCase() === 'approved'
    || str(quote.approvalStatus).toLowerCase() === 'approved'
    || Boolean(quote.signature?.signedAt)
    || Boolean(quote.acceptedByDepositAt)
    || num(quote.agreedTotal) > 0;
  if (!accepted) return null;

  const stamp: AcceptanceStamp = {};
  for (const field of ACCEPTANCE_FIELDS) {
    const value = (quote as any)[field];
    if (value === undefined || value === null) continue;
    /* A zero agreed total is not an agreement, it is an unstamped field. */
    if (field === 'agreedTotal' && !(num(value) > 0)) continue;
    /*
     * A BLANK STRING IS ABSENT TOO. `quoteDoc` normalises a missing
     * `agreedAt` to '' the same way it normalises `agreedTotal` to 0, so
     * letting one through would carry an empty timestamp onto a record that
     * may already hold a real one. Caught by a test that expected it gone.
     */
    if (typeof value === 'string' && !str(value)) continue;
    stamp[field] = value;
  }

  /*
   * The pipeline copy records a decision in `approvalStatus`; `quote:<id>`
   * records it in `status`. A quote carrying only the former produced an empty
   * stamp and therefore no mirror at all — so the decision is read from
   * whichever of the two the record happens to keep.
   */
  if (!('status' in stamp)) {
    const fromApproval = str(quote.approvalStatus).toLowerCase();
    if (fromApproval === 'approved' || fromApproval === 'rejected') {
      stamp.status = fromApproval;
    }
  }

  return Object.keys(stamp).length ? stamp : null;
}

/**
 * Apply an agreement to the other copy, without losing anything it already has.
 *
 * THE RULES, each of which is a way this could go wrong:
 *
 *   - a real `agreedTotal` is never lowered to zero or absent. Only a figure
 *     above zero is written.
 *   - an existing signature is never cleared. Somebody's recorded decision is
 *     not overwritten by its absence.
 *   - `approvalStatus` is set alongside `status`, because the pipeline copy is
 *     read through `approvalStatus` and the signing route writes `status`. A
 *     mirror that carried only one of the two leaves the editor showing a
 *     quote as pending that the customer has signed.
 *   - nothing is deleted, and no field outside ACCEPTANCE_FIELDS is touched.
 *     The pricing on the target copy is left exactly as it is.
 */
export function withAcceptanceStamp(target: any, stamp: AcceptanceStamp | null): any {
  const base = target && typeof target === 'object' ? { ...target } : {};
  if (!stamp) return base;

  for (const field of ACCEPTANCE_FIELDS) {
    if (!(field in stamp)) continue;
    const value = stamp[field];

    if (field === 'agreedTotal') {
      if (num(value) > 0) base.agreedTotal = num(value);
      continue;
    }
    if (field === 'signature') {
      /* Only a real signature, and never over one already recorded with a
         decision — see the rule above. */
      if (value && typeof value === 'object') base.signature = value;
      continue;
    }
    base[field] = value;
  }

  const decided = str(stamp.status).toLowerCase();
  if (decided === 'approved' || decided === 'rejected') {
    base.approvalStatus = decided;
  }
  return base;
}

/**
 * Does this copy already agree with the stamp?
 *
 * So a route can skip a write, and so a log line can say "already in step"
 * rather than reporting an update that changed nothing.
 */
export function stampAlreadyApplied(target: any, stamp: AcceptanceStamp | null): boolean {
  if (!stamp) return true;
  const applied = withAcceptanceStamp(target, stamp);
  const current = target && typeof target === 'object' ? target : {};
  for (const key of Object.keys(applied)) {
    if (JSON.stringify((applied as any)[key]) !== JSON.stringify((current as any)[key])) return false;
  }
  return true;
}
