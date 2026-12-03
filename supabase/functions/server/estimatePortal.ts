/**
 * A place for somebody with no account to watch their own junk job.
 *
 * Eric, 2026-11-20: *"give them a portal on confirmation a customer portal"*.
 *
 * WHO THIS IS FOR
 *
 * Somebody photographed a garage, got a price, and asked us to confirm it —
 * without ever making an account. Until now that was the end of the road for
 * them: a CRM row, an alert to the office, and nothing they could look at. If
 * they wanted to know whether we had seen it, their only move was to ring.
 *
 * WHY A TOKEN AND NOT AN ACCOUNT
 *
 * The contact details on one of these are UNVERIFIED and the rest of this
 * flow is careful about that — `confirm-anonymous` deliberately refuses to
 * write the address to `customerEmail`, because an unverified one would let
 * anybody claim somebody else's estimate by typing their email. Issuing a
 * login keyed on the same unverified detail would hand over exactly what that
 * refusal protects.
 *
 * So possession of the link is the authorisation, the way it already is for
 * `/junk-quote`, architect reviews, returns and quote signing. The token is
 * minted once, filed by HASH so a leak of the store is not a leak of the
 * links, and it expires. `shareToken.ts` already does all three and is
 * tested; this reuses it rather than growing a second one.
 *
 * WHAT IT DELIBERATELY DOES NOT DO
 *
 * It does not sign, approve, accept or schedule anything. It is a window. A
 * token that arrives by text can be forwarded, screenshotted and pasted into
 * a group chat — `junkLinks.ts` says so at length — and a window survives
 * that. A button that commits somebody to a thousand pounds of work does not.
 */
import { shareTokenRecord, shareTokenUsable, type ShareTokenRecord } from './shareToken.ts';
import { junkDepositView } from './junkDeposit.ts';
import { customerSlotOffer } from './junkSlots.ts';

/** Where a token for an estimate is filed. The hash, never the token. */
export function estimateTokenKey(hash: string): string {
  return `estimate_token:${hash}`;
}

/** The record to file when somebody asks us to confirm a price. */
export function estimatePortalRecord(estimateId: string, nowIso: string): ShareTokenRecord {
  return shareTokenRecord(estimateId, nowIso, 'junk-confirm');
}

/** Is the link still good? Same three reasons, same single answer. */
export function estimatePortalUsable(record: ShareTokenRecord | null | undefined, nowMs: number): boolean {
  return shareTokenUsable(record, nowMs);
}

/** The link as the customer receives it. */
export function estimatePortalUrl(appUrl: string, token: string): string {
  const base = String(appUrl || '').replace(/\/+$/, '');
  return `${base}/my-estimate/${encodeURIComponent(token)}`;
}

/**
 * Where the job has got to, in words the customer asked in.
 *
 * `status` on the stored estimate is ours and changes as we work; this is the
 * two or three states that mean something to the person waiting. Anything
 * unrecognised reads as "with us", which is true of every state this flow can
 * reach and is the safe thing to say about one it cannot.
 */
export function customerStageOf(status: unknown): { stage: string; says: string } {
  switch (String(status || '')) {
    case 'confirmation-requested':
      return { stage: 'with-us', says: 'We have your pictures and your price. Somebody will call you.' };
    /*
     * The deposit is in and the day is not agreed yet.
     *
     * Its own stage rather than folding into 'with-us', because what the
     * person is waiting for is different and so is what they should do about
     * it: nothing, until we send dates. Telling somebody who has just paid
     * that "this is with us" reads as though the payment went nowhere.
     */
    case 'deposit-paid':
      return { stage: 'deposit-paid', says: 'Your deposit is in. We will send you some dates to choose from.' };
    /*
     * The ball is in their court, and the sentence says so.
     *
     * Eric, 2026-11-29: *"i would like to choose a few dates and times and
     * send it to the customer to confirm or request back a date and time"*.
     * Somebody who has been offered days and is told "this is with us" will
     * wait for a call that is waiting on them.
     */
    case 'dates-offered':
      return { stage: 'dates-offered', says: 'Pick the day that suits you best, or tell us a better one.' };
    case 'dates-requested':
      return { stage: 'dates-requested', says: 'We have the day you asked for. We will confirm it or come back with the nearest we can do.' };
    case 'needs-visit':
      return { stage: 'needs-visit', says: 'We want to see this one in person before we commit to a price.' };
    case 'confirmed':
      return { stage: 'confirmed', says: 'We have confirmed this price.' };
    case 'scheduled':
      return { stage: 'scheduled', says: 'This is booked in.' };
    case 'declined':
      return { stage: 'declined', says: 'We are not able to take this one on.' };
    default:
      return { stage: 'with-us', says: 'This is with us.' };
  }
}

/**
 * The estimate as the customer may see it.
 *
 * A NAMED LIST, NOT THE RECORD WITH SECRETS REMOVED.
 *
 * The stored estimate carries `userId`, the day-bucket it was metered in, the
 * storage paths of the photographs and whatever a later change adds to it.
 * Projecting a fixed set means a field added upstream is invisible here until
 * somebody decides it should be — the opposite of a denylist, which leaks by
 * default the moment anybody forgets.
 *
 * The figures ARE included, and that is not a slip: the customer has already
 * been shown the price, the range and the breakdown on the page where they
 * asked us to confirm. Withholding them now would make the portal useless
 * without making anything private.
 *
 * What the breakdown may NOT carry is the rate card, which is why `lines` goes
 * through `customerFacingLines` rather than straight out. Eric's call,
 * 2026-11-29: *"we can hide the rates disposal rate. show the trip cost
 * minimum cost and the final rate as well as the tire cost fridge,
 * electronics exc"*.
 */
export function customerEstimateView(estimate: any): Record<string, unknown> | null {
  if (!estimate?.id) return null;
  const { stage, says } = customerStageOf(estimate.status);

  return {
    id: String(estimate.id),
    stage,
    says,
    requestedAt: estimate.confirmationRequestedAt ?? null,
    createdAt: estimate.createdAt ?? null,
    validUntil: estimate.validUntil ?? null,

    /* What they told us, read back, so they can see we have it right. */
    scope: estimate.customerScope ?? null,
    access: estimate.customerNotes ?? null,
    message: estimate.customerMessage ?? null,
    name: estimate.anonContact?.name ?? null,
    /*
     * The postcode they gave, read back with the rest of what they told us.
     *
     * Named here because this projection is an ALLOWLIST: a field that is not
     * listed is silently absent, and the lesson from the quote projections is
     * that the absence looks like a bug in the screen rather than a missing
     * line here. The travel charge names the postcode in its own wording, but
     * only when a per-mile rate is set — so without this there is no way for
     * somebody to check we have the right one.
     */
    zip: estimate.zip ?? null,

    /* The price, as already shown to them. */
    cost: estimate.cost ?? null,
    volumeCuYd: estimate.volumeCuYd ?? null,
    loads: estimate.loads ?? null,
    lines: customerFacingLines(estimate.lines),

    /*
     * The deposit, the balance and the words — never worked out by the page.
     *
     * `junkDeposit.ts` holds the figure and the sentence, and this is a
     * projection of it: the stored block also carries the Stripe session and
     * payment-intent ids, which are ours for a refund and no part of what the
     * customer needs.
     */
    deposit: junkDepositView(estimate),

    /*
     * The days we offered, WITHOUT who is coming or how long it is booked for.
     *
     * `junkSlots.ts` says why: a crew name on the customer's screen turns a
     * reassignment into a broken promise, and the hours are the figure the
     * labour rate is read off.
     */
    slots: customerSlotOffer(estimate),

    /* The day they agreed, once there is one. Who is coming is ours. */
    booked: estimate.scheduledFor?.date
      ? { date: String(estimate.scheduledFor.date), time: String(estimate.scheduledFor.time || '') }
      : null,

    /* Read back to them, so an unanswered request does not look ignored. */
    askedFor: estimate.slotRequest?.date
      ? {
          date: String(estimate.slotRequest.date),
          time: estimate.slotRequest.time ?? null,
          note: estimate.slotRequest.note ?? null,
        }
      : null,

    /* Why it is not a firm number, when it is not. */
    needsSiteVisit: Boolean(estimate.needsSiteVisit),
    siteVisitReasons: Array.isArray(estimate.siteVisitReasons) ? estimate.siteVisitReasons : [],
    excluded: Array.isArray(estimate.excluded) ? estimate.excluded : [],
    refused: Array.isArray(estimate.refused) ? estimate.refused : [],
    notes: Array.isArray(estimate.notes) ? estimate.notes : [],
  };
}

/**
 * What we charge, with what it costs us taken back out.
 *
 * ERIC'S CALL, 2026-11-29: *"we can hide the rates disposal rate. show the
 * trip cost minimum cost and the final rate as well as the tire cost fridge,
 * electronics exc"*.
 *
 * WHY THE BREAKDOWN WAS THE LEAK, NOT THE ENDPOINT
 *
 * Every line arrives with a quantity beside its cost, so a reader divides one
 * by the other and has the figure: 5 crew hours against $200 is the labour
 * rate, 2.4 tons against $264 is the gate fee per ton. `GET /rates` is staff
 * only and calls those numbers "competitors' homework" — and the itemisation
 * handed them to anybody who priced a garage with no account.
 *
 * WHAT KEEPS ITS QUANTITY, AND WHY THOSE
 *
 * The trip, the minimum and the per-item surcharges, because each of those IS
 * the price rather than a rate behind it: a dump fee per truckload, the floor
 * under a job, $35 for a tyre. Somebody querying a mattress charge has to be
 * able to see the mattress charge.
 *
 * WHAT MERGES
 *
 * Labour, demolition and disposal, into one amount with no quantity beside it.
 *
 * Merged rather than dropped, because lines that do not add up to the total
 * make a page look like it is hiding something, which is worse than a line
 * that is simply not itemised. Merged rather than kept-without-quantities,
 * because labour and disposal as separate amounts, against the crew hours and
 * tonnage printed on the same page, are two equations in two unknowns.
 *
 * The STORED estimate keeps every figure. This is a view, not a write: when a
 * number is disputed the office still has to see what made it.
 */
const MERGED_KINDS = new Set(['labour', 'demolition', 'disposal']);

const MERGED_LABEL = 'Labour, loading and disposal';

export function customerFacingLines(lines: unknown): any[] {
  if (!Array.isArray(lines)) return [];

  const out: any[] = [];
  let merged: any = null;

  for (const line of lines) {
    if (!line || typeof line !== 'object') continue;
    if (!MERGED_KINDS.has(String((line as any).kind || ''))) {
      out.push(line);
      continue;
    }
    const cost = Number((line as any).cost) || 0;
    if (!merged) {
      /*
       * Takes the position of the FIRST line it swallows, so the breakdown
       * still reads in the order the job was priced in.
       */
      merged = { kind: 'work', label: MERGED_LABEL, cost, assumed: Boolean((line as any).assumed) };
      out.push(merged);
      continue;
    }
    merged.cost += cost;
    merged.assumed = merged.assumed || Boolean((line as any).assumed);
  }

  if (merged) merged.cost = Math.round(merged.cost * 100) / 100;
  return out;
}

/**
 * The stored estimate, with every figure the rate card can be read back from.
 *
 * A DENYLIST, DELIBERATELY, AND ONLY HERE
 *
 * `customerEstimateView` above is an allowlist and has to stay one. This is
 * the other shape: what `/read` and `/confirm-anonymous` answer is the record
 * the estimator panel was built around, and projecting THAT to a named list
 * would be a third copy to keep in step with a screen — which is the failure
 * the quote projections already taught us. So the fields that must not travel
 * are named instead, in one place, and the test asserts the list.
 *
 * `tons` and `labourHours` go because they are the divisors: either one
 * against the amount beside it gives back the rate `customerFacingLines` just
 * merged away. `evidence` goes because it carries the whole rate card
 * verbatim, and no screen has ever read it.
 */
export const NOT_IN_A_CUSTOMER_ESTIMATE = ['evidence', 'tons', 'labourHours'] as const;

export function withoutRateCard(estimate: any): any {
  if (!estimate || typeof estimate !== 'object') return estimate;
  const view: Record<string, unknown> = { ...estimate };
  for (const field of NOT_IN_A_CUSTOMER_ESTIMATE) delete view[field];
  view.lines = customerFacingLines((estimate as any).lines);
  /*
   * REPLACED, NOT SPREAD.
   *
   * The stored deposit block carries the Stripe session and payment-intent
   * ids. Spreading the record and leaving them on it would put the handles for
   * a refund on a page a stranger holding a forwarded link can read, so the
   * projection from `junkDeposit.ts` goes on top of them — and it is always
   * present, so the page can show the terms before anybody has paid anything.
   */
  view.deposit = junkDepositView(estimate);
  return view;
}

/**
 * The fields a customer view must never carry.
 *
 * Asserted in the tests rather than filtered here — the projection above is a
 * list of what IS sent, so this is a statement about that list being right,
 * not a second line of defence. A denylist as the only guard is what leaks.
 */
export const NEVER_IN_A_CUSTOMER_VIEW = [
  'userId', 'customerEmail', 'mediaRefs', 'anonContact', 'workRequestId', 'signupOffer',
] as const;
