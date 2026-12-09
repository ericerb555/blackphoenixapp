/**
 * An instant price for construction work — and the sentence that goes with it.
 *
 * Eric, 2026-12-08: *"lets upgrade the junk pricer to also to all construction
 * projects to but make sure its it states that we will need to make a site
 * visit and approve the instant price is acurate to the full extent and scope
 * of the job"*, then: *"account for the construction. give a price but suggest
 * a visit for a propper estimate, 3 a day, 30 day expire but estimates will
 * need approval by us"*.
 *
 * WHAT THIS MODULE IS, AND WHAT IT DELIBERATELY IS NOT
 *
 * It is the SHAPE and the RULES. It holds no prompt and no estimating
 * arithmetic, for the same reason `trash-estimator.tsx` holds none: the
 * construction estimator already exists in `quote-generator.tsx` with a
 * methodology prompt — takeoff, waste factors, trade labour at local wage
 * rates, soft costs, permits, markups, disposal on every job — and it is
 * already corrected by what finished jobs measured. A second estimator here
 * would be a second estimating discipline, and the two would drift.
 *
 * WHY THE RECORD IS THE JUNK PRICER'S RECORD
 *
 * Everything downstream reads `estimate:<id>`: the customer's portal page, the
 * shareable link, `confirm-anonymous`, the office queue, and the open-job and
 * invoice buttons. Written in the same shape, a construction estimate inherits
 * all of it and nothing has to learn a second record type. `kind` is what tells
 * them apart, and absent means junk — every estimate written before today.
 *
 * THE PRICE IS NOT A RANGE, ON PURPOSE
 *
 * Eric asked for a price, not a band, and the honest reason to agree is that a
 * band would be invented here: the estimator returns one total, and ±15% around
 * it would be a number nobody computed from anything. So `low`, `likely` and
 * `high` are the same figure, and what carries the uncertainty is the site
 * visit statement rather than a made-up spread.
 *
 * AND IT IS NEVER FIRM. `needsSiteVisit` is set TRUE by construction and never
 * inferred from the model's confidence, `status` is `needs-visit` so the portal
 * says *"We want to see this one in person before we commit to a price"*, and
 * `officeApproval` starts pending so nothing can be booked or paid against it
 * until somebody here has agreed the scope. The junk flow earns its deposit
 * button by being a price; this is not one yet.
 */

/** Absent means junk — which is every estimate written before 2026-12-08. */
export type EstimateKind = 'junk' | 'construction';

/**
 * The sentence, in ONE place.
 *
 * It is rendered to the customer wherever the figure appears — the pricer
 * result, the portal, their own estimate page, the emailed copy — the way
 * `JUNK_DEPOSIT_TERMS` is. Four copies of a promise is three chances for one of
 * them to say something we did not mean.
 */
export const SITE_VISIT_TERMS =
  'This price is an estimate produced from what you have told us and shown us. '
  + 'Before it is firm we will visit the site and confirm that it covers the full '
  + 'extent and scope of the work — what is behind the walls, the condition of what '
  + 'is already there, access, and anything the photographs cannot show. '
  + 'The figure here is not approved until we have done that and told you so.';

/** The first reason on every construction estimate, before the model's own. */
export const SITE_VISIT_REASON =
  'every construction estimate needs a site visit before the price is firm — '
  + 'this one has not been seen yet';

/** Eric, 2026-12-08: "3 a day". Per account, per day. */
export const CONSTRUCTION_DAILY_LIMIT = 3;

/** Eric, 2026-12-08: "30 day expire". Material prices move. */
export const ESTIMATE_VALID_DAYS = 30;

/**
 * The counter key, with the date IN the key.
 *
 * The same shape `anonPricer.ts` chose and for the same reason: there is
 * nothing to reset, because tomorrow asks a different question and the old
 * rows age out of relevance on their own. Keyed by account rather than by IP,
 * because construction asks for an account first — Eric's answer when the cost
 * of this read was put to him.
 */
export function constructionDayKey(email: string, day: string): string {
  return `construction_estimate:${day}:${String(email || '').trim().toLowerCase()}`;
}

/** Thirty days on, as an instant. */
export function validUntilFrom(now: string, days = ESTIMATE_VALID_DAYS): string {
  const at = Date.parse(now);
  const base = Number.isFinite(at) ? at : Date.now();
  return new Date(base + days * 24 * 60 * 60 * 1000).toISOString();
}

export interface PhaseLine {
  /** `phase`, so `customerFacingLines` passes it through rather than merging it. */
  kind: 'phase';
  label: string;
  cost: number;
}

const round2 = (n: number) => Math.round((Number(n) || 0) * 100) / 100;
const str = (v: unknown) => String(v ?? '').trim();

/**
 * The job as phases, priced — which is all the customer sees of the breakdown.
 *
 * WHY PHASES AND NOT THE LINES THEMSELVES
 *
 * The estimator's own lines carry a quantity beside a unit cost, and
 * `estimatePortal.ts` already learned what that leaks: *"every line arrives
 * with a quantity beside its cost, so a reader divides one by the other"* and
 * now knows what we pay for materials and what we pay a carpenter. A phase
 * total divides by nothing.
 *
 * Ordered by `processSteps`, which is the order the work happens in, and a
 * phase with nothing costed against it is left out rather than drawn at $0 —
 * a free phase on a priced document is a question, not information.
 */
export function phaseLinesFrom(estimate: any): PhaseLine[] {
  const steps: string[] = (Array.isArray(estimate?.processSteps) ? estimate.processSteps : [])
    .map((s: any) => str(typeof s === 'string' ? s : s?.step))
    .filter(Boolean);

  const totals = new Map<string, number>();
  const bump = (phase: string, amount: number) => {
    const key = str(phase) || 'Other work';
    totals.set(key, round2((totals.get(key) || 0) + (Number(amount) || 0)));
  };

  for (const m of (Array.isArray(estimate?.materials) ? estimate.materials : [])) {
    bump(str(m?.phase), m?.totalCost);
  }
  for (const l of (Array.isArray(estimate?.labor) ? estimate.labor : [])) {
    bump(str(l?.phase), l?.totalCost);
  }

  const lines: PhaseLine[] = [];
  const seen = new Set<string>();
  /* The named phases first, in order. */
  for (const step of steps) {
    if (seen.has(step)) continue;
    seen.add(step);
    const cost = totals.get(step);
    if (!cost) continue;
    lines.push({ kind: 'phase', label: step, cost: round2(cost) });
  }
  /*
   * Then anything whose phase did not match a step. `quote-generator` already
   * calls this out — a line whose phase is a paraphrase falls into a loose
   * group — and dropping those would publish a total the lines do not reach.
   */
  for (const [label, cost] of totals) {
    if (seen.has(label) || !cost) continue;
    lines.push({ kind: 'phase', label, cost: round2(cost) });
  }
  return lines;
}

export interface ConstructionContext {
  id: string;
  now: string;
  customerEmail: string;
  /** Free text: what they want done. Theirs, kept as they wrote it. */
  description: string;
  serviceType: string;
  title?: string;
  address?: string;
  zip?: string;
  /** `storage://` refs for anything they uploaded. Never data URIs. */
  media?: string[];
  /** When they ticked that they understand the price is provisional. */
  acknowledgedAt: string;
  usedAI: boolean;
}

/**
 * Build the stored record.
 *
 * The TOTAL comes from the estimator and is not recomputed here — a second
 * total is how one of them ends up on the screen and the other in the books.
 */
export function constructionEstimateFrom(result: any, ctx: ConstructionContext): any {
  const total = round2(result?.totalCost);
  const lines = phaseLinesFrom(result);

  /* The model's own reasons, under ours. Deduplicated: it sometimes repeats a
     concern already stated in the fixed reason. */
  const modelReasons = (Array.isArray(result?.siteVisitReasons) ? result.siteVisitReasons : [])
    .map(str).filter(Boolean);
  const reasons = [SITE_VISIT_REASON, ...modelReasons.filter((r: string) => r !== SITE_VISIT_REASON)];

  return {
    id: ctx.id,
    kind: 'construction' as EstimateKind,
    createdAt: ctx.now,
    updatedAt: ctx.now,

    customerEmail: str(ctx.customerEmail).toLowerCase(),
    ...(str(ctx.address) ? { address: str(ctx.address) } : {}),
    ...(str(ctx.zip) ? { zip: str(ctx.zip) } : {}),

    /* Theirs, read back to them on the portal so they can see we have it right. */
    customerScope: str(ctx.description),
    serviceType: str(ctx.serviceType),
    title: str(ctx.title) || str(ctx.serviceType),
    ...(Array.isArray(ctx.media) && ctx.media.length ? { media: ctx.media } : {}),

    /* One figure, three times — see the note at the top of this file. */
    cost: { low: total, likely: total, high: total },
    lines,

    /*
     * NOT FIRM, AND THE RECORD SAYS SO IN THREE PLACES because three different
     * screens ask the question differently: the flag drives the customer's
     * banner and blocks the discount, the reasons say why, and the status is
     * what `customerStageOf` turns into "we want to see this one in person
     * before we commit to a price".
     */
    needsSiteVisit: true,
    siteVisitReasons: reasons,
    status: 'needs-visit',
    terms: SITE_VISIT_TERMS,
    scopeAcknowledgedAt: ctx.acknowledgedAt,

    /* Ours to give, and nothing is bookable until we have. */
    officeApproval: { status: 'pending' as 'pending' | 'approved' },

    validUntil: validUntilFrom(ctx.now),

    /*
     * The working, kept OFF the customer's copy by the allowlist in
     * `customerEstimateView` rather than by being deleted here — the office
     * needs it to check a price before approving one.
     */
    internal: {
      materialsSubtotal: round2(result?.materialsSubtotal),
      laborSubtotal: round2(result?.laborSubtotal),
      totalCost: total,
      confidence: str(result?.confidence),
      materials: Array.isArray(result?.materials) ? result.materials : [],
      labor: Array.isArray(result?.labor) ? result.labor : [],
      processSteps: Array.isArray(result?.processSteps) ? result.processSteps : [],
    },
    usedAI: Boolean(ctx.usedAI),
  };
}

/** Has somebody here agreed this one? */
export function officeApproved(estimate: any): boolean {
  return String(estimate?.officeApproval?.status || '').toLowerCase() === 'approved';
}

/**
 * Is this estimate still worth anything?
 *
 * Thirty days, Eric's answer. An expired estimate is not deleted and not
 * hidden: it is said to be out of date, because a customer holding a figure we
 * gave them deserves to be told it has moved rather than finding the page gone.
 */
export function estimateExpired(estimate: any, now = new Date().toISOString()): boolean {
  const until = Date.parse(String(estimate?.validUntil || ''));
  if (!Number.isFinite(until)) return false;
  const at = Date.parse(now);
  return (Number.isFinite(at) ? at : Date.now()) > until;
}
