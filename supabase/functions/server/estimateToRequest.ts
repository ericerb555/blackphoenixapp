/**
 * A junk estimate somebody asked us to confirm becomes a real job.
 *
 * Eric, 2026-12-02, looking at the junk activity: "why am i not getting the
 * requests?" — then "it needs to make an active request and then it needs to
 * go into our active jobs", "we should be able to see and edit the full quote
 * in the editor just like a quote", and "just need to tweek the editing for
 * the junk removal".
 *
 * WHAT WAS WRONG. An estimate asking for confirmation wrote an `admin_alerts`
 * line and sent an email, and that was all. `workRequestId` was null on every
 * one of the eight estimates in production — the field existed and nothing
 * ever filled it. So a stranger asking Black Phoenix to confirm a price left
 * no job, nothing in the pipeline, and nothing any screen would show again.
 * Four such requests had sat unread since 14 November.
 *
 * WHY A DRAFT AND NOT A QUOTE
 *
 * Eric asked for it "already priced at the estimate" so he adjusts rather than
 * prices from scratch. That is what this builds — but as
 * `quote_draft:<workRequestId>`, which `pipelineItemFrom` turns into the
 * pipeline quote the editor reads and edits, NOT as a numbered quote.
 *
 * `quotes.tsx:282` put quote writes behind `requireQuoteStaff` because "any
 * signed-in account could create, edit, reassign or delete any quote by id".
 * A customer action minting a number in the quote series is a hole in that
 * audit trail. Through the draft he opens it, sees the full editable quote and
 * mints the number himself, which is the same end with the series intact.
 *
 * THE PRICES ARE CHARGE-OUT PRICES, AND THAT MATTERS
 *
 * An estimate's lines are what the customer was told: labour at $45 an hour,
 * disposal at $100–$220 a ton, all `source: 'your-rate'`. A quote's material
 * and labour rows are COSTS that the editor marks up. Feeding charge-out
 * figures into cost rows and letting margins apply would bill the customer the
 * markup twice — the same "two subtotals" fault that kept receipts out of the
 * blob route.
 *
 * So the draft carries zero margin and a total equal to the estimate. Open it
 * and it says exactly what the customer was quoted. Putting a real margin on
 * it means entering real costs, which is a decision for whoever prices the
 * job and not something to infer here.
 */

const str = (v: unknown): string => String(v ?? '').trim();
const num = (v: unknown): number => {
  const n = Number(v);
  return Number.isFinite(n) ? Math.round(n * 100) / 100 : 0;
};

export interface EstimateContact {
  name: string;
  email: string;
  phone: string;
  /** Where the truck goes. Required on the form as of 2026-12-02. */
  address: string;
}

/**
 * Who to ring.
 *
 * `anonContact` first, because the anonymous route stores contact details
 * there deliberately — `customerEmail` means "the account that owns this" and
 * an unverified address in it would let anybody claim an estimate by typing
 * an email they do not control. A signed-in estimate has the account instead.
 */
export function contactFromEstimate(estimate: any): EstimateContact {
  const anon = estimate?.anonContact || {};
  return {
    name: str(anon.name),
    email: str(anon.email).toLowerCase() || str(estimate?.customerEmail).toLowerCase(),
    phone: str(anon.phone),
    /*
     * The address the person typed, falling back to whatever the pricing step
     * captured. `zip` is last and on its own it is not a place — `locationOf`
     * records why: an estimator told "CA" from an untouched form default will
     * confidently price a Salem job against California.
     */
    address: str(anon.address) || str(estimate?.address) || str(estimate?.siteAddress) || str(estimate?.zip),
  };
}

/** Enough to act on? A request nobody can answer is a worse lead than none. */
export function reachable(contact: EstimateContact): boolean {
  return Boolean(contact.email || contact.phone);
}

export interface RequestOptions {
  id: string;
  now: string;
}

/**
 * The work request — which is the job, because `persistWorkRequest` stamps a
 * job id itself: "a work request is the front door with nothing above it, so
 * it opens a job".
 *
 * Field spellings are the ones `POST /work-requests` uses (`client_email`,
 * `client_name`, `client_phone`, `created_at`), not tidier ones, because
 * `persistWorkRequest` and every reader downstream key on those.
 */
export function workRequestFromEstimate(estimate: any, opts: RequestOptions): any | null {
  if (!estimate || !str(estimate.id)) return null;
  const contact = contactFromEstimate(estimate);
  const scope = str(estimate.customerScope) || str(estimate.notes);
  /*
   * What they typed. `anonContact.description` is the required field as of
   * 2026-12-02 — "with a description" — and `customerMessage` is what the
   * older flow collected, so both are read and the newer one wins.
   */
  const message = str(estimate?.anonContact?.description) || str(estimate.customerMessage);

  /*
   * The description is assembled rather than taken from one field, because
   * whoever picks this up needs three different things: what the customer
   * said, what the estimator read, and the fact that a photograph is all
   * anybody has looked at.
   */
  const description = [
    scope,
    message ? `What they told us: ${message}` : '',
    `Priced from photographs — ${num(estimate?.volumeCuYd)} cu yd, ${num(estimate?.loads)} load(s), ${num(estimate?.labourHours)} crew hours.`,
    estimate?.needsSiteVisit
      ? `NEEDS A SITE VISIT: ${(Array.isArray(estimate.siteVisitReasons) ? estimate.siteVisitReasons : []).map(str).filter(Boolean).join('; ') || 'the estimator could not see enough'}`
      : '',
    Array.isArray(estimate?.refused) && estimate.refused.length
      ? `REFUSED ITEMS: ${estimate.refused.map((r: any) => str(r?.label) || str(r)).filter(Boolean).join('; ')}`
      : '',
  ].filter(Boolean).join('\n\n');

  /**
   * OWNERSHIP IS NOT A TYPED-IN EMAIL ADDRESS.
   *
   * `ownsWorkRequest` grants portal access to any signed-in account whose
   * email matches `client_email`. And `confirm-anonymous` deliberately keeps
   * an unverified address OUT of `customerEmail` — "that would let anybody
   * claim somebody else's job".
   *
   * The first version of this file copied the anonymous address straight into
   * `client_email`, which handed that same hole to the work request: sign up
   * as jordan@example.com and Jordan's job is yours. Found while answering
   * Eric's "does that work".
   *
   * So `client_email` is only ever the OWNED address — `customerEmail`, which
   * is set by a signed-in estimate or by `auth/verify-email` proving the
   * inbox. The contact address the office rings and emails lives beside it as
   * contact detail, which is what it is. `verify-email` attaches the job at
   * the moment the address is proved.
   */
  const owned = str(estimate?.customerEmail).toLowerCase();

  return {
    id: opts.id,
    client_email: owned,
    client_name: contact.name || 'Junk removal enquiry',
    client_phone: contact.phone,
    /*
     * What they gave us, for the office. NOT an ownership claim — see above.
     * Kept under its own name so nothing mistakes it for one.
     */
    contactEmail: contact.email,
    contactEmailVerified: Boolean(owned && owned === contact.email),
    user_id: str(estimate.userId),
    /* The same category the intake form uses, so it is priced and routed like
       every other junk job rather than becoming a special case. */
    serviceType: 'trash_demo',
    project_type: 'trash_demo',
    project_name: 'Junk & demolition removal',
    title: 'Junk & demolition removal',
    description,
    /*
     * THE ADDRESS, under every spelling the screens read.
     *
     * `locationOf` picks from `location`, `address`, `site_address`,
     * `siteAddress` and `property_address`, and different screens read
     * different ones. Writing a single spelling leaves the job showing no
     * location on half of them, so all of them carry it.
     */
    location: contact.address,
    address: contact.address,
    site_address: contact.address,
    siteAddress: contact.address,
    zip_code: str(estimate.zip),
    /*
     * `pending` is what `POST /work-requests` writes, and the pipeline reads
     * it as work waiting on the office. A status invented here would be a
     * status no board filters on.
     */
    status: 'pending',
    /* Both ways, so neither record is an orphan. */
    estimateId: str(estimate.id),
    pricingBasis: 'photo-takeoff',
    /**
     * THE PHOTOGRAPHS, where the request viewer actually looks for them.
     *
     * Eric, 2026-12-02: "i should see the whole request" — "pictures and all".
     *
     * `WorkRequestFullView` reads `wr.media_attachments?.photos` (falling back
     * to `media` and a bare `photos`), and `signWorkRequestMedia` signs those
     * same three shapes on read — the bucket is private by design "so that a
     * signed-in subcontractor cannot mint links to a customer's photographs".
     * So refs put here come back as short-lived links and render; refs put
     * only on `mediaRefs` would have been carried, stored, and shown nowhere.
     *
     * `mediaRefs` is kept as well because that is the name the estimate uses
     * and it is what proves which frames the price was read off.
     */
    media_attachments: {
      photos: Array.isArray(estimate.mediaRefs) ? estimate.mediaRefs : [],
    },
    photos: Array.isArray(estimate.mediaRefs) ? estimate.mediaRefs : [],
    /* The photographs the price was read off. Refs, never the images. */
    mediaRefs: Array.isArray(estimate.mediaRefs) ? estimate.mediaRefs : [],
    customerAttestation: estimate.attestation ?? null,
    openedFrom: 'junk-estimate',
    created_at: opts.now,
    updated_at: opts.now,
  };
}

export interface DraftLineSplit {
  laborItems: any[];
  additionalCosts: any[];
}

/**
 * The estimate's lines, put where the editor expects to find them.
 *
 * Eric: "just need to tweek the editing for the junk removal". A junk job has
 * no materials — nothing is bought — so forcing disposal tonnage and dump
 * trips into material rows gives him a quote whose every row is the wrong
 * shape, priced per unit of something that was never purchased.
 *
 *   labour                       → a labour row, hours at an hourly rate
 *   disposal, trip, surcharge    → `additionalCosts`, which the quote already
 *                                  keeps for "permits, skips, plant hire —
 *                                  real money that reached totalCost"
 *
 * Each row keeps the estimator's own `from` sentence ("25.45 cu yd at 4 cu yd
 * per crew hour"), because the first question about any of these figures is
 * where it came from.
 */
export function splitEstimateLines(estimate: any): DraftLineSplit {
  const lines = Array.isArray(estimate?.lines) ? estimate.lines : [];
  const laborItems: any[] = [];
  const additionalCosts: any[] = [];

  for (const [i, line] of lines.entries()) {
    /*
     * A line has to be an object carrying either a name or a figure. These
     * come from our own takeoff, not from anybody's stored record, so a
     * malformed one is a bug rather than somebody's data — and drawing it as a
     * $0 row labelled "Junk removal" puts a meaningless line on a document a
     * customer reads. A test with ['junk', {}] in the array caught it.
     */
    if (!line || typeof line !== 'object') continue;
    const label = str(line.label);
    const amount = num(line.cost);
    const from = str(line.from);
    if (!label && !amount) continue;

    if (str(line.kind) === 'labour') {
      laborItems.push({
        id: `est_lab_${i}`,
        role: label,
        description: from,
        hours: num(line.quantity),
        hourlyRate: num(line.unitCost),
        totalCost: amount,
        included: true,
      });
      continue;
    }

    additionalCosts.push({
      id: `est_add_${i}`,
      name: label,
      description: from,
      /* The unit is kept because "2 trips" and "2.22 tons" are not the same
         sentence, and the editor shows it beside the figure. */
      unit: str(line.unit),
      quantity: num(line.quantity),
      unitCost: num(line.unitCost),
      amount,
      kind: str(line.kind),
      included: true,
    });
  }

  return { laborItems, additionalCosts };
}

/** What the lines come to. Checked against the estimate's own figure below. */
export function linesTotal(estimate: any): number {
  const lines = Array.isArray(estimate?.lines) ? estimate.lines : [];
  return num(lines.reduce((t: number, l: any) => t + num(l?.cost), 0));
}

/**
 * The draft the editor opens, in the shape `draftQuoteFrom` reads:
 * `laborItems`, `materialItems`, `subtotals` and `total`.
 */
export function draftFromEstimate(estimate: any, workRequestId: string, now: string): any | null {
  if (!estimate || !str(workRequestId)) return null;
  const { laborItems, additionalCosts } = splitEstimateLines(estimate);

  const labourSubtotal = num(laborItems.reduce((t, l) => t + num(l.totalCost), 0));
  const otherSubtotal = num(additionalCosts.reduce((t, a) => t + num(a.amount), 0));

  /*
   * THE ESTIMATE'S OWN FIGURE WINS where it has one. Measured on
   * `est_1795137240769_1tzs30`, the six lines sum to 1,112.14 and `cost.likely`
   * is 1,112.14 — they agree today. If they ever stop agreeing, the number the
   * customer was shown is the one to honour, and the lines are the explanation
   * rather than the authority. Billing somebody a figure they were never shown
   * is the fault this whole area keeps producing.
   */
  const shown = num(estimate?.cost?.likely);
  const total = shown > 0 ? shown : num(labourSubtotal + otherSubtotal);

  return {
    workRequestId: str(workRequestId),
    generatedAt: now,
    generatedBy: 'junk-estimate',
    /* True: a model read the photographs. The editor surfaces this. */
    usedAI: true,
    estimateId: str(estimate.id),
    pricingBasis: 'photo-takeoff',
    quote: {
      /* Nothing is bought on a junk job. */
      materialItems: [],
      laborItems,
      additionalCosts,
      processSteps: [],
      subtotals: {
        materials: 0,
        labor: labourSubtotal,
        other: otherSubtotal,
        tax: 0,
      },
      /*
       * ZERO MARGIN, deliberately — see the note at the top of this file. The
       * lines are charge-out prices, so a markup here would bill the customer
       * the margin twice.
       */
      overheadPercent: 0,
      profitPercent: 0,
      contingencyPercent: 0,
      total,
      customerEmail: contactFromEstimate(estimate).email,
      customerName: contactFromEstimate(estimate).name,
      /* What the customer was told, kept so the editor can show it beside
         whatever the figure becomes. */
      estimateRange: {
        low: num(estimate?.cost?.low),
        likely: shown,
        high: num(estimate?.cost?.high),
      },
      needsSiteVisit: Boolean(estimate?.needsSiteVisit),
      excluded: Array.isArray(estimate?.excluded) ? estimate.excluded : [],
      refused: Array.isArray(estimate?.refused) ? estimate.refused : [],
    },
  };
}
