/**
 * Subscription tiers, and what a given account is actually entitled to.
 *
 * WHY THIS IS A SEPARATE FILE FROM THE ROUTES
 *
 * Because the two questions it answers — "may this tier be sold?" and "what
 * does this account get right now?" — are pure functions of their input, and
 * both are the kind of thing that is quietly wrong rather than loudly wrong.
 * A tier that can be bought without a price behind it takes somebody's money
 * for nothing. A lapsed trial that resolves to full access gives the product
 * away. Neither throws; both are testable here for free, and the route file
 * imports Hono so a node test cannot load it.
 *
 * WHAT THIS IS NOT
 *
 * Not `plan:` records, which are the bespoke hour-allotment plans the AI plan
 * builder writes, with their own credits ledger in `entitlements.tsx`. Not
 * `subscription:` either — condo associations and hour transfers already use
 * that prefix. These are the published tiers a portal sells from, and they live
 * under `plan_tier:`.
 *
 * THE CATALOGUE STARTS EMPTY, ON PURPOSE
 *
 * No seeded tiers and no invented prices. Two hardcoded price ladders already
 * exist in this codebase — one in `DealsOffersSection`, another in
 * `PropertyAIStudio` — and a third written here would be the copy that
 * disagrees. Nothing is on sale until somebody publishes a tier and attaches a
 * real Stripe price to it.
 */

// The cohort's banded price feeds the same add-on arithmetic as a tier's flat
// one; see `tierViewOfCohort` below. cohortPricing imports nothing, so no cycle.
import { priceFor, type Cohort } from './cohortPricing.ts';

/** Which portal a tier is sold into. One catalogue per audience. */
export type Audience =
  | 'vendor' | 'subcontractor' | 'advertiser' | 'customer'
  | 'content' | 'property_manager' | 'landlord' | 'condo_association'
  | 'investor' | 'condo_manager';

export const AUDIENCES: Audience[] = [
  'vendor', 'subcontractor', 'advertiser', 'customer',
  'content', 'property_manager', 'landlord', 'condo_association',
  /**
   * Added once Eric approved the ladders in `tasks/price-ladders.md`.
   *
   * Both were deliberately absent before: the importer refused to file
   * `investor` or `condo_manager` under a near-enough audience, and it was
   * right to. `condo_manager` is the managing company and
   * `condo_association` is the association itself — different buyers, with
   * different ladders, and guessing they were the same would have billed one
   * for the other's plan.
   *
   * `territory_owner` is still absent, and that is also deliberate: no market
   * comparable exists for a territory licence, so it has no agreed figures to
   * hold yet.
   */
  'investor', 'condo_manager',
];

export interface PlanTier {
  id: string;
  audience: Audience;
  name: string;
  blurb?: string;
  /** What the buyer is told they get. Display only; `limits` is what is enforced. */
  features: string[];
  /**
   * The numbers the app actually enforces — catalogue size, deals live at
   * once, quotes per month. Separate from `features` because a bullet point
   * nobody enforces is marketing, and a limit nobody displays is a surprise.
   */
  limits: Record<string, number>;
  /**
   * The LIVE Stripe Price this bills against.
   *
   * Created in Stripe and stored here; never generated, never guessed — see
   * `isPurchasable`.
   */
  stripePriceId?: string;
  /**
   * The TEST-mode Stripe Price, kept separately and deliberately.
   *
   * A test price and a live price are different objects on different Stripe
   * accounts, and one cannot be charged with the other's key. Storing them in
   * the same field would mean a tier tested in the morning and switched live
   * in the afternoon quietly carrying a price id that the live key cannot
   * find — the checkout would fail for every customer, at the moment it
   * mattered, with an error from Stripe rather than from us.
   *
   * Two fields, and the server picks by the mode of the key it is holding.
   */
  stripePriceIdTest?: string;
  /**
   * Which rung of the Basic / Advanced / Professional ladder this is.
   *
   * SEPARATE FROM `id` ON PURPOSE, AND THE REASON IS LOAD-BEARING
   *
   * `feature_grant.tierId` points at the id. The vendor ladder shipped as
   * `listed` / `stocked` / `preferred` and has a paying subscriber on
   * `stocked`, so renaming those ids to match the agreed ladder would orphan
   * their grant: `resolveEntitlement` would find no tier and drop a paying
   * account to the free floor, silently, at the moment of the rename.
   *
   * So the id never moves. This says which rung the record IS, which is what
   * anything mapping the ladder should match on — the public pricing page's
   * bridge among them. A record with no rung falls back to its id, which is
   * correct for every ladder seeded under the agreed names.
   */
  rung?: 'basic' | 'advanced' | 'professional';
  /** Display price in cents, for showing a figure without asking Stripe. */
  priceCents?: number;
  /**
   * How many units the price already covers, before metering starts.
   *
   * Only meaningful alongside `perUnitCents`. A property manager's Basic rung
   * is "$72 a month, which includes 24 doors" — `priceCents` is the 7200 and
   * this is the 24.
   */
  includedUnits?: number;
  /**
   * What each unit beyond `includedUnits` adds per month, in cents.
   *
   * WHY A TIER NEEDS THIS AND NOT ONLY ADD-ONS
   *
   * Eric's ruling on the ladders: *"some of those number will be based on
   * doors and features wanted."* The features are add-ons, which this file
   * already models. The doors are the tier's own price, and a flat
   * `priceCents` cannot express them — a four-unit landlord and a
   * four-hundred-door manager are not on the same plan at the same figure.
   *
   * Every platform the pricing was researched against charges exactly this
   * shape: a monthly minimum plus a rate per unit. See
   * `tasks/price-ladders.md`.
   *
   * The count NEVER comes from the customer. It is resolved from our own
   * records, the same rule `addOnQuantity` already follows, because an account
   * that types its own door count sets its own price.
   */
  perUnitCents?: number;
  interval?: BillingInterval;
  /**
   * Add-ons this tier includes at no extra cost.
   *
   * How a ladder steps without inventing a separate product at each rung:
   * the top tier includes what the ones below it pay extra for. An included
   * add-on is offered whether or not it has a Stripe price, because nothing
   * is being charged for it.
   */
  includedAddOns?: string[];
  /**
   * Percent off contract work for somebody on this tier.
   *
   * Here rather than in a table of tier-to-percentage, which is what this
   * replaces, so it is set per portal AND per tier and edited beside the
   * price it belongs with. What a subscriber actually receives is this plus
   * any grants an administrator has made, capped — see `discounts.ts`.
   */
  discountPercent?: number;
  /** Display only — 'Most Popular', 'Best Value'. */
  badge?: string;
  sortOrder?: number;
  /** A tier can be withdrawn from sale without being deleted. */
  active?: boolean;
}

/** The free floor. Every audience has one and it is never bought. */
export const FREE_LEVEL = 'free';

/**
 * May this tier be offered for money?
 *
 * Fail closed. A tier with no Stripe price cannot be bought, because a checkout
 * built from an invented price is money taken against nothing — there would be
 * no subscription in Stripe to renew, cancel or refund, and the webhook that
 * grants access would never fire.
 *
 * A zero price is also refused. A free tier is the floor and is granted, not
 * purchased; offering it through checkout creates a Stripe subscription that
 * bills nothing and complicates every later question about who is paying.
 */
export type StripeMode = 'live' | 'test';

/**
 * The price id for the mode the server is actually operating in.
 *
 * Never falls back to the other mode. A test price charged with a live key
 * does not exist as far as Stripe is concerned, so falling back would turn a
 * configuration mistake into a failed checkout in front of a customer instead
 * of a refusal we can explain.
 */
export function priceIdFor(
  tier: Partial<Sellable> | null | undefined,
  mode: StripeMode,
): string {
  const id = mode === 'test' ? tier?.stripePriceIdTest : tier?.stripePriceId;
  return String(id || '').trim();
}

export function isPurchasable(
  tier: Partial<Sellable> | null | undefined,
  mode: StripeMode = 'live',
): boolean {
  if (!tier || tier.active === false) return false;
  if (!priceIdFor(tier, mode)) return false;
  return Number(tier.priceCents ?? 0) > 0;
}

/** Why a tier cannot be sold, in words a person can act on. */
export function notPurchasableReason(
  tier: Partial<Sellable> | null | undefined,
  mode: StripeMode = 'live',
): string | null {
  if (!tier) return 'That plan does not exist.';
  if (tier.active === false) return 'That plan is not currently offered.';
  if (!priceIdFor(tier, mode)) {
    // Naming the mode matters: the commonest version of this is a tier that
    // HAS a price, in the other mode, which reads as a contradiction unless
    // the message says which one is missing.
    const other: StripeMode = mode === 'test' ? 'live' : 'test';
    const hasOther = Boolean(priceIdFor(tier, other));
    return hasOther
      ? `That plan has a ${other}-mode Stripe price but no ${mode}-mode one, and this `
        + `server is using a ${mode} key. Create the ${mode} price before selling it.`
      : 'That plan has no Stripe price attached yet, so it cannot be bought. '
        + 'Create the price in Stripe and add its id to the plan.';
  }
  if (!(Number(tier.priceCents ?? 0) > 0)) {
    return 'That plan has no price set. A free tier is granted rather than purchased.';
  }
  return null;
}

/**
 * A tier as a customer may see it — never a Stripe price id, in either mode.
 *
 * `purchasable` is resolved against the mode the server is in, so a portal
 * cannot offer a button that its own checkout would refuse.
 */
export function publicTier(
  tier: PlanTier,
  mode: StripeMode = 'live',
): Omit<PlanTier, 'stripePriceId' | 'stripePriceIdTest'> & { purchasable: boolean } {
  const { stripePriceId: _live, stripePriceIdTest: _test, ...rest } = tier;
  return { ...rest, purchasable: isPurchasable(tier, mode) };
}

/**
 * How often something recurs.
 *
 * `week` exists because the advertiser weekly plans do. Stripe accepts it as a
 * recurring interval, so it costs nothing to carry and its absence would mean
 * that ladder could never move into the catalogue.
 */
export type BillingInterval = 'week' | 'month' | 'year';

const INTERVALS: BillingInterval[] = ['week', 'month', 'year'];

/**
 * An interval from untrusted input, defaulting to monthly.
 *
 * One reader, used by every route that accepts one. The version this replaces
 * was written inline as `raw === 'year' ? 'year' : 'month'` in three places,
 * which silently turned a weekly price into a monthly one — the kind of bug
 * that bills a quarter of what it should and reports nothing.
 */
export function readInterval(raw: unknown): BillingInterval {
  const asked = String(raw ?? '').trim().toLowerCase() as BillingInterval;
  return INTERVALS.includes(asked) ? asked : 'month';
}

/**
 * The part of a record that decides whether money can be taken for it.
 *
 * Shared by tiers and add-ons because the question is identical for both: is it
 * offered, does Stripe have a price for the mode we are in, and is that price
 * above zero. Generalised rather than duplicated so the two can never drift —
 * an add-on sold without a Stripe price fails exactly the way a tier does.
 */
export interface Sellable {
  stripePriceId?: string;
  stripePriceIdTest?: string;
  priceCents?: number;
  interval?: BillingInterval;
  active?: boolean;
}

/**
 * Something sold alongside a tier rather than instead of one.
 *
 * WHY THESE ARE THEIR OWN RECORDS
 *
 * Eric's decision, and it is what the prices were already telling us: $39, $79
 * and $159 are *base* prices, and most of what the older ladders charged for is
 * extras. So what somebody pays is the tier plus whatever they chose, and the
 * extras need somewhere to live that is not a field on one tier.
 *
 * They are separate records because the same add-on is normally offered on
 * several tiers, and often included free on the top one. Holding it inside a
 * tier would mean three copies of one product with three Stripe prices, and
 * three places to forget to change.
 *
 * Each carries its own Stripe Price. That is not a design choice so much as how
 * Stripe works: a subscription is made of line items, each pointing at a Price,
 * and there is no way to bill a total.
 */
export interface PlanAddOn extends Sellable {
  id: string;
  audience: Audience;
  name: string;
  blurb?: string;
  /** What the buyer is told this extra gets them. */
  features: string[];
  /**
   * The ceilings this raises when it is on. Merged over the tier's own limits,
   * so an add-on that grants 500 more products is `{ products: 500 }` as a
   * delta, not an absolute.
   */
  limits: Record<string, number>;
  /**
   * Which tiers this may be bought on. Absent or empty means every tier for
   * this audience — the common case, and the one that does not need thinking
   * about when a new tier is published.
   */
  availableOn?: string[];
  /**
   * Billed once per unit covered rather than once per subscription.
   *
   * On-call is the case this exists for: a four-unit house and a
   * hundred-and-twenty-unit block do not cost the same to cover, so the price
   * is per unit and the quantity is the count. The count comes from the
   * platform own records, never from the customer — see unitsCovered.
   *
   * priceCents is therefore the price PER UNIT for these, which is why
   * anything displaying it has to say so.
   */
  perUnit?: boolean;
  /**
   * A flat monthly fee whose NUMBER depends on the size of what it covers.
   *
   * On-call is the case this exists for. Eric's rule is that the flat rate is
   * determined by size — so it is not one price for everybody, and it is not
   * a price multiplied by a unit count either. It is a flat fee per month,
   * and which flat fee applies is decided by how many units the account
   * actually covers.
   *
   * Each band carries its own Stripe price, because Stripe bills a
   * subscription item against a Price object and there is no way to bill a
   * number we worked out. The band is chosen ON THE SERVER from a count the
   * server made — see `unitsCovered`. A band the customer picks is a
   * discount the customer grants themselves.
   */
  sizeBands?: SizeBand[];
  /**
   * Add-ons that are ALTERNATIVES rather than separate extras.
   *
   * Solo, Studio and Agency are rungs of one ladder: buying one must replace
   * the other, not stack on it. Without a group `addOnIds` is a flat list and
   * an account could hold all three, billed three times for one product.
   *
   * Absent means a standalone extra, which is every add-on in production
   * today — so grouping changes nothing until a ladder is authored.
   */
  group?: string;
  /**
   * Which way is up within the group. Higher is the better rung.
   *
   * Stated rather than inferred from price: an annual rung can cost more than
   * a dearer monthly one, a promotion can undercut the rung below, and a price
   * being edited in Stripe is momentarily whatever it is mid-edit. Inferring
   * it would let the ladder silently reorder when somebody changes a number —
   * and what it reorders is which of a customer's lines gets cancelled.
   */
  groupRank?: number;
  sortOrder?: number;
}

/**
 * One rung of a size-banded price.
 *
 * `upToUnits` is the TOP of the band, inclusive. Exactly one band should
 * omit it — the open-ended top band — or the largest customers fall through
 * every rung and cannot be billed at all.
 */
export interface SizeBand extends Sellable {
  id: string;
  /** Shown on an invoice: "Up to 25 units". */
  label?: string;
  /** Inclusive ceiling. Absent or zero means no ceiling — the top band. */
  upToUnits?: number;
  /**
   * This size is quoted rather than priced.
   *
   * Eric's rule: say the prices that are set, and let anybody outside them
   * ask for a quote. A large portfolio is not a rung on a published ladder —
   * what it costs to cover depends on how many buildings, how far apart, and
   * what is in them, and inventing a number for it would either lose the work
   * or commit to a figure nobody worked out.
   *
   * A quote-only band deliberately has no price and no Stripe price. It is
   * not a misconfigured band, and anything reporting on it must say "ask us"
   * rather than "not available" — those read completely differently to
   * somebody holding a hundred-and-fifty doors and a budget.
   */
  quoteOnly?: boolean;
}

/**
 * May this add-on be bought on this tier?
 *
 * The interval check is the one that is easy to miss and expensive to get
 * wrong. Stripe requires every recurring line item on one subscription to share
 * an interval, so offering a weekly add-on against a monthly tier builds a
 * checkout session Stripe refuses outright — in front of the customer, with
 * Stripe's wording rather than ours. Refusing to offer it is the honest version
 * of the same answer.
 */
export function addOnAvailableOn(
  addOn: Partial<PlanAddOn> | null | undefined,
  tier: Partial<PlanTier> | null | undefined,
): boolean {
  if (!addOn || !tier) return false;
  if (addOn.active === false || tier.active === false) return false;
  if (addOn.audience && tier.audience && addOn.audience !== tier.audience) return false;
  if (readInterval(addOn.interval) !== readInterval(tier.interval)) return false;
  const only = addOn.availableOn;
  if (Array.isArray(only) && only.length > 0) return only.includes(String(tier.id || ''));
  return true;
}

/** Is this add-on already part of the tier at no extra cost? */
export function addOnIncludedIn(
  addOnId: string,
  tier: Partial<PlanTier> | null | undefined,
): boolean {
  const included = tier?.includedAddOns;
  return Array.isArray(included) && included.includes(String(addOnId || ''));
}

/**
 * What a subscription actually costs, in cents.
 *
 * Computed here, from records the server owns, and never from a figure the
 * browser sends. A posted total is a number the customer can edit.
 *
 * An add-on the tier already includes adds nothing — that is what including it
 * means — and one that is not available on this tier is not counted at all
 * rather than quietly charged for.
 */
export function subscriptionTotalCents(
  tier: Partial<PlanTier> | null | undefined,
  chosen: Array<Partial<PlanAddOn>> = [],
  /**
   * How many units this account covers, resolved from our own records.
   *
   * Zero means "not metered", which is the right default: every caller that
   * existed before metering did passes two arguments, and a tier with no
   * `perUnitCents` is unaffected either way.
   */
  unitsCovered = 0,
): number {
  let total = tierMonthlyCents(tier, unitsCovered);
  for (const addOn of chosen) {
    if (!addOnAvailableOn(addOn, tier)) continue;
    if (addOnIncludedIn(String(addOn?.id || ''), tier)) continue;
    /**
     * `addOnMonthlyCents`, not `priceCents`.
     *
     * For a per-unit add-on `priceCents` is the price of ONE unit, so adding
     * it raw charged a hundred-unit association for one unit — the exact
     * failure the comment on `addOnMonthlyCents` warns about. Nothing was
     * billing through this function yet, which is why it had gone unnoticed.
     */
    total += addOnMonthlyCents(addOn, unitsCovered);
  }
  return total;
}

/**
 * What the TIER alone costs this month: the floor, plus any metered units.
 *
 * A tier with no `perUnitCents` returns its flat price, so this is safe to use
 * everywhere rather than only on the metered ladders.
 *
 * Units below the included count never discount the floor. The floor is a
 * minimum — that is what every platform in the market research charges, and a
 * two-door manager paying two-twenty-fourths of $72 would be a price nobody
 * can run a business on.
 */
export function tierMonthlyCents(
  tier: Partial<PlanTier> | null | undefined,
  unitsCovered = 0,
): number {
  const floor = Math.max(0, Number(tier?.priceCents ?? 0) || 0);
  const perUnit = Math.max(0, Number(tier?.perUnitCents ?? 0) || 0);
  if (!perUnit) return floor;

  const included = Math.max(0, Math.floor(Number(tier?.includedUnits ?? 0) || 0));
  const units = Math.max(0, Math.floor(Number(unitsCovered) || 0));
  const metered = Math.max(0, units - included);
  return floor + metered * perUnit;
}

/**
 * The monthly figure to SHOW somebody — or nothing, which is not zero.
 *
 * WHY THIS IS NOT JUST `subscriptionTotalCents`
 *
 * That function answers "what does this tier plus these extras cost". This one
 * answers "what should this account be told it pays", and the two differ for
 * everybody who is not on a paid tier.
 *
 * THE TRIALIST IS THE CASE THIS EXISTS FOR
 *
 * A trial holds every add-on and records none of them, and a trialist has no
 * tier. So tier-plus-extras computes to 0 for them — and a panel reading
 * "$0/mo" teaches somebody the wrong number for the day their clock stops.
 * Their real figure depends on which tier they convert to, which they have not
 * chosen yet, so the honest answer is that there is no figure rather than a
 * guessed one. Picking a tier on their behalf to produce a number would be
 * worse than the blank.
 *
 * The free floor is the same shape for a different reason: nothing is being
 * charged, so there is nothing to report.
 *
 * `basis` is returned alongside so a screen can say WHY there is no figure.
 * "Nothing is being charged during your trial" and "you are on the free plan"
 * are different sentences, and a panel that cannot tell them apart says
 * neither.
 */
export interface MonthlyFigure {
  /** Cents, or null when this account has no monthly figure at all. */
  cents: number | null;
  basis: 'subscription' | 'trial' | 'free';
}

export function monthlyFigure(
  entitlementSource: string | null | undefined,
  tier: Partial<PlanTier> | null | undefined,
  held: Array<Partial<PlanAddOn>> = [],
  /**
   * Units this account covers, resolved from our own records by
   * `unitsForAudience`. Zero means "not metered", which is what every caller
   * that predates metering passes by omission — a tier with no `perUnitCents`
   * is unaffected either way.
   */
  unitsCovered = 0,
): MonthlyFigure {
  const source = String(entitlementSource || '').trim();
  if (source === 'subscription' && tier) {
    return { cents: subscriptionTotalCents(tier, held, unitsCovered), basis: 'subscription' };
  }
  return { cents: null, basis: source === 'trial' ? 'trial' : 'free' };
}

/**
 * The add-ons to show against one tier, each marked as included or extra.
 *
 * `purchasable` is resolved against the server's Stripe mode for the same
 * reason it is on a tier: a portal must not offer a button its own checkout
 * would refuse. An included add-on is offered whether or not it has a Stripe
 * price, because nothing is being charged for it.
 */
export function addOnsForTier(
  addOns: PlanAddOn[],
  tier: Partial<PlanTier> | null | undefined,
  mode: StripeMode = 'live',
): Array<Omit<PlanAddOn, 'stripePriceId' | 'stripePriceIdTest'> & {
  purchasable: boolean;
  included: boolean;
}> {
  return (addOns || [])
    .filter((a) => addOnAvailableOn(a, tier))
    .map((a) => {
      const included = addOnIncludedIn(a.id, tier);
      const { stripePriceId: _l, stripePriceIdTest: _t, ...rest } = a;
      return { ...rest, included, purchasable: included || isPurchasable(a, mode) };
    })
    .filter((a) => a.purchasable)
    .sort((a, b) => (a.sortOrder || 0) - (b.sortOrder || 0) || a.name.localeCompare(b.name));
}

/* ── the same money, resolved through the cohort ─────────────────────────── */

/**
 * The tier-shaped view of a cohort.
 *
 * WHY AN ADAPTER RATHER THAN A SECOND PRICING FUNCTION
 *
 * Because the add-on rules are correct and expensive to get right — is it
 * offered on this plan, is the plan already giving it away, is its price real
 * in this Stripe mode — and there are 98 tests standing behind them. Writing
 * a cohort-flavoured copy of `subscriptionTotalCents` would be rewriting
 * priced logic in the middle of a migration, which is how somebody gets the
 * wrong invoice. So the cohort is adapted INTO the shape those functions
 * already take, and they are called unchanged.
 *
 * The one thing the cohort genuinely does differently is the base price: it
 * is banded by seat count, which is the entire reason cohorts were chosen
 * over `plan_tier`. That is resolved by `priceFor` and handed over as
 * `priceCents`, and everything after it is the existing arithmetic.
 *
 * `id` is the SOURCE TIER's id, not the cohort's. An add-on's `availableOn`
 * lists tier ids, and the catalogue still speaks in those; using the cohort's
 * own id here would make every restricted add-on look unavailable and quietly
 * drop it from the total.
 *
 * EVERY FIELD `addOnAvailableOn` READS HAS TO BE HERE
 *
 * This is not a convenience list, it is the function's actual input, and an
 * incomplete view does not fail — it answers differently. A dry run against
 * the real six tiers caught all three of these at once:
 *
 *   `active`    — a withdrawn tier refuses add-ons outright. Without it, the
 *                three content tiers (all `active: false`) priced $99 HIGHER
 *                through the cohort than through the tier, because the add-on
 *                the tier refused was charged by the cohort.
 *   `audience`  — the check is `addOn.audience && tier.audience && they
 *                differ`. With no audience on this side it short-circuits and
 *                refuses nothing, so a VENDOR add-on could be sold on a
 *                CONTENT cohort. Cross-portal, and it would have looked like
 *                an ordinary line on an invoice.
 *   `interval`  — Stripe requires every recurring line on one subscription to
 *                share an interval. Mismatched, the checkout is refused by
 *                Stripe in front of the customer.
 */
export function tierViewOfCohort(
  cohort: Cohort | null | undefined,
  seats = 1,
): Partial<PlanTier> {
  return {
    id: String(cohort?.sourceTierId ?? cohort?.id ?? ''),
    priceCents: Math.round(priceFor(cohort, seats).price * 100),
    includedAddOns: Array.isArray(cohort?.includedAddOns) ? cohort.includedAddOns : [],
    discountPercent: Number(cohort?.discountPercent ?? 0) || 0,
    // A cohort says `status`; a tier says `active`. Same fact, two spellings.
    active: String(cohort?.status ?? 'active') !== 'inactive',
    audience: cohort?.audience as PlanTier['audience'],
    interval: cohort?.interval as PlanTier['interval'],
  };
}

/**
 * What a cohort membership costs per month, in cents.
 *
 * Identical to `subscriptionTotalCents` for a cohort migrated from a tier —
 * there is a test asserting exactly that, because the migration's promise is
 * that nobody's invoice changes. It differs only once somebody deliberately
 * adds bands or scaling to a cohort, which is the capability the move was for.
 */
export function cohortTotalCents(
  cohort: Cohort | null | undefined,
  seats: number,
  chosen: Array<Partial<PlanAddOn>> = [],
): number {
  return subscriptionTotalCents(tierViewOfCohort(cohort, seats), chosen);
}

/**
 * Which record prices this account — the cohort, or the tier it came from.
 *
 * WHY THERE IS A FALLBACK AT ALL, AND WHY IT IS THIS WAY ROUND
 *
 * The consolidation is mid-flight. Cohorts are the intended system of record,
 * but today there are none: the migration has not been run, and it should be
 * run against a test project before it touches accounts that are paying. So
 * the price has to come from the tier until a cohort exists, and then from
 * the cohort, with no moment in between where somebody is shown nothing.
 *
 * It fails back to the tier rather than to zero. A missing cohort must never
 * turn into a $0 figure on a subscriber's screen — that is a number they will
 * believe, and it is the same class of mistake as the fabricated revenue,
 * only pointing the other way.
 *
 * A cohort with no price is treated as absent for the same reason. An empty
 * or half-migrated record must not silently reprice somebody to nothing.
 *
 * SAFE BECAUSE THE TWO AGREE
 *
 * A cohort migrated from a tier charges exactly what that tier charged —
 * there is a test asserting it — so switching over changes no invoice. The
 * figures only diverge once somebody deliberately adds bands to a cohort,
 * which is the capability the whole move was for.
 */
export interface PricedView {
  tier: Partial<PlanTier>;
  /** Which record the price came from, so a caller can say so or log it. */
  pricedBy: 'cohort' | 'tier';
}

export function pricedViewFor(
  tier: Partial<PlanTier> | null | undefined,
  cohort: Cohort | null | undefined,
  seats = 1,
): PricedView {
  const usable = cohort && Number(cohort.basePrice ?? 0) > 0;
  if (usable) return { tier: tierViewOfCohort(cohort, seats), pricedBy: 'cohort' };
  return { tier: tier ?? {}, pricedBy: 'tier' };
}

/**
 * The add-ons a checkout may actually bill for, decided here rather than taken
 * from the request.
 *
 * WHY THE POSTED LIST IS NOT THE ANSWER
 *
 * The browser sends which extras somebody ticked. Believed as sent, that is a
 * list a customer can edit — into an add-on offered on a dearer tier, one that
 * has been retired, or one belonging to a different portal entirely. So the
 * ids are used only to look records up, and every record is then held against
 * the same three questions the catalogue asks: is it offered on this tier, is
 * the tier already giving it away, and does Stripe have a price for it in the
 * mode this server is in.
 *
 * WHY REFUSALS COME BACK RATHER THAN BEING DROPPED
 *
 * Because the commonest one is honest and needs saying. An add-on with a live
 * price and no test price is invisible during a rehearsal, and silently
 * building a cheaper checkout teaches you that the rehearsal passed. The caller
 * gets both lists and can say so.
 *
 * An add-on the tier includes is refused with a reason that is good news, and
 * deliberately not billed: charging for something the plan already grants is
 * the one failure here a customer would notice on their statement.
 */
export function selectableAddOns(
  addOns: PlanAddOn[],
  tier: Partial<PlanTier> | null | undefined,
  wanted: string[] = [],
  mode: StripeMode = 'live',
): { chosen: PlanAddOn[]; refused: Array<{ id: string; reason: string }> } {
  const chosen: PlanAddOn[] = [];
  const refused: Array<{ id: string; reason: string }> = [];
  const byId = new Map((addOns || []).filter(Boolean).map((a) => [String(a.id), a]));

  // De-duplicated, because a list sent twice must not bill twice.
  for (const id of [...new Set((wanted || []).map((w) => String(w || '').trim()).filter(Boolean))]) {
    const addOn = byId.get(id);
    if (!addOn) { refused.push({ id, reason: 'No such extra.' }); continue; }
    if (!addOnAvailableOn(addOn, tier)) {
      refused.push({ id, reason: `${addOn.name} is not offered on this plan.` });
      continue;
    }
    if (addOnIncludedIn(id, tier)) {
      refused.push({ id, reason: `${addOn.name} is already included in this plan.` });
      continue;
    }
    const why = notPurchasableReason(addOn, mode);
    if (why) { refused.push({ id, reason: why }); continue; }
    chosen.push(addOn);
  }
  return { chosen, refused };
}

/**
 * On-call is TWO products, and the difference is who answers the phone.
 *
 * `on-call` is the software: rotas, escalation ladders, paging, the call log
 * and the route out to Phoenix Exchange. The account sets up its own people
 * or its own contractors and they are the ones who turn out. A flat fee,
 * because what is being sold is the same system whatever size the building —
 * we are not the ones driving to it.
 *
 * `on-call-answered` is us. Black Phoenix picks up the phone, which is why it
 * is priced by the size of what we are covering and carries a charge per call
 * and per hour on top: those are our people and our vans.
 *
 * Holding the second does not imply the first as a separate purchase — the
 * feature check accepts either — but they are distinct records with distinct
 * prices, and only one of them means WE answer.
 *
 * Sold per portal audience, so there is one record per audience per product.
 * The ids are shared across audiences on purpose: the question asked of a
 * grant is "does this account have on-call", never "which audience's version".
 */
export const ON_CALL_ADD_ON_ID = 'on-call';
export const ON_CALL_ANSWERED_ADD_ON_ID = 'on-call-answered';

/**
 * Does this account have the on-call FEATURE at all?
 *
 * Either product grants it. Somebody paying us to answer obviously has the
 * rota screen too — refusing them the thing they are paying more for would
 * be an absurd reading of an allowlist.
 */
export function holdsOnCallFeature(
  grant: FeatureGrant | null | undefined,
  tier: Partial<PlanTier> | null | undefined,
): boolean {
  return holdsAddOn(ON_CALL_ADD_ON_ID, grant, tier)
    || holdsAddOn(ON_CALL_ANSWERED_ADD_ON_ID, grant, tier);
}

/**
 * Which extras this account is PAYING for — bought, or included in its tier.
 *
 * Two ways to hold one that way, and both count: bought alongside the
 * subscription, or included in the tier at no extra cost. Missing the second
 * would mean the dearest plan — the one most likely to bundle on-call —
 * behaving as though it had never paid for it.
 *
 * Read from the grant the webhook wrote, so it reflects the subscription that
 * is actually being paid for rather than anything a browser remembers.
 *
 * NOT THE SET TO ASK FOR ACCESS, as of 2026-12-06. An administrator can now
 * give an account an extra without it being paid for, and those live in
 * `grantedAddOnIds`. This function deliberately does not see them, because
 * `paysForAddOn` is built on it and a comped extra appearing here would read
 * as revenue and could be billed for. Use `accessibleAddOnIds` to decide what
 * somebody may USE, and this one only where money is the question.
 */
export function heldAddOnIds(
  grant: FeatureGrant | null | undefined,
  tier: Partial<PlanTier> | null | undefined,
): string[] {
  const bought = Array.isArray(grant?.addOnIds)
    ? grant!.addOnIds!.map((a) => String(a || '').trim()).filter(Boolean)
    : [];
  const included = Array.isArray(tier?.includedAddOns)
    ? tier!.includedAddOns!.map((a) => String(a || '').trim()).filter(Boolean)
    : [];
  return [...new Set([...bought, ...included])];
}

/**
 * The extras an administrator has GIVEN this account, which nobody is paying
 * for.
 *
 * Eric's standing rule is that an administrator can grant something whenever
 * one is needed, and further grants on top, at any moment. This is that, for
 * add-ons.
 *
 * WHY A SEPARATE FIELD AND NOT `addOnIds`
 *
 * Because `addOnIds` means PAID FOR. It is what the Stripe webhook writes from
 * the checkout's metadata, it is what `paysForAddOn` reports, and it is what a
 * conversion would bill from — the file already warns that seeding it for a
 * trial is a trap for exactly this reason. Putting a gift in there would
 * invoice somebody for a gift, and would make comped access look like revenue
 * on every screen that counts it.
 *
 * So a grant buys access and never implies payment. It survives a subscription
 * ending, because it was never the subscription that provided it; an
 * administrator who wants it gone takes it away.
 */
export function grantedAddOnIds(grant: FeatureGrant | null | undefined): string[] {
  return Array.isArray(grant?.grantedAddOnIds)
    ? [...new Set(grant!.grantedAddOnIds!.map((a) => String(a || '').trim()).filter(Boolean))]
    : [];
}

/**
 * Everything this account may USE: paid for, included, or granted.
 *
 * The set to ask for access. `heldAddOnIds` is the set to ask about money, and
 * the two are different on purpose — see the note on each.
 */
export function accessibleAddOnIds(
  grant: FeatureGrant | null | undefined,
  tier: Partial<PlanTier> | null | undefined,
): string[] {
  return [...new Set([...heldAddOnIds(grant, tier), ...grantedAddOnIds(grant)])];
}

/**
 * Does this account hold this extra, right now?
 *
 * Gated on the entitlement rather than on the grant's fields alone: a
 * cancelled subscription leaves its add-on ids behind on the record, and
 * reading those without asking whether anything is still being paid for would
 * keep answering emergency calls for an account that stopped paying months
 * ago. `resolveEntitlement` is the single place that judgement lives.
 *
 * A TRIAL GRANTS BREADTH; A PURCHASE GRANTS PERSISTENCE
 *
 * Eric's rule is that every add-on is included in the free trial and they
 * "add up" only if the subscriber keeps them afterwards. So a running trial
 * holds ANY extra, without any of them being recorded on the grant.
 *
 * Writing them onto the grant instead would have been the obvious way and it
 * is a trap: `addOnIds` means PAID FOR, it is what the Stripe webhook writes
 * and what conversion would bill from, so a trial that seeded it would invoice
 * somebody for extras they never chose — the first surprise being a charge.
 * Left empty, conversion bills nothing that was not explicitly picked, which
 * is the direction a mistake should fail in when money is involved.
 *
 * The three states this function now distinguishes, none of which collapse
 * into another:
 *
 *   trial        holds everything, owns nothing
 *   subscription holds what was bought, plus what the tier includes
 *   anything else (expired, cancelled, revoked, free) holds nothing at all
 *
 * The third is the case the original guard existed for and it is unchanged: an
 * expired trial is not a trial, because `resolveEntitlement` stops calling it
 * one the moment the clock runs out.
 */
/**
 * The extras a free trial does NOT include, and why there are any.
 *
 * Both on-call products, on Eric's decision. The rule that a trial includes
 * everything was written for software: a model call, a seat, a report costs
 * cents and costs nobody their night. On-call is not that. The answered
 * product puts Black Phoenix on somebody's emergency line around the clock and
 * sends a technician out at 3am, and even the unanswered one is the thing a
 * building leans on when a pipe bursts.
 *
 * Two reasons it is excluded rather than given away:
 *
 * The cost is people, not compute. A trial that quietly staffs a phone line
 * for four months is a real bill and a real rota, arriving without anyone
 * deciding to take it on.
 *
 * And emergency cover is a promise. Somebody whose trial included it would
 * find out it had lapsed at the worst imaginable moment — the burst pipe, the
 * call that does not connect. Better never to have offered it than to withdraw
 * it silently on a date they were not watching.
 *
 * Keep this list short. Every entry is a place where "included in the trial"
 * stops being true, so each one needs a reason of this weight.
 */
export const TRIAL_EXCLUDED_ADD_ON_IDS: string[] = [
  ON_CALL_ADD_ON_ID,
  ON_CALL_ANSWERED_ADD_ON_ID,
];

export function holdsAddOn(
  addOnId: string,
  grant: FeatureGrant | null | undefined,
  tier: Partial<PlanTier> | null | undefined,
): boolean {
  const id = String(addOnId || '').trim();
  if (!id) return false;

  /**
   * An administrator's grant answers first, and answers yes.
   *
   * Before the entitlement is consulted at all, because the whole point is to
   * give somebody something their plan does not come with — including an
   * account with no subscription to resolve. Checking the entitlement first
   * would make the grant work only for people who did not need it.
   *
   * It does not reach `paysForAddOn`, which is the other half of the rule: a
   * granted extra is usable and is not revenue.
   */
  if (grantedAddOnIds(grant).includes(id)) return true;

  if (resolveEntitlement(grant).source === 'trial') {
    /**
     * No paying account is stranded by this. Somebody who bought on-call
     * during their trial resolves as `subscription` and never reaches here —
     * `resolveEntitlement` ranks a paid subscription above the trial clock
     * precisely so that paying for something cannot leave you worse off.
     */
    return !TRIAL_EXCLUDED_ADD_ON_IDS.includes(id);
  }

  return paysForAddOn(id, grant, tier);
}

/**
 * Is this extra actually being PAID for — and so would it survive the trial?
 *
 * The other half of "a trial grants breadth, a purchase grants persistence",
 * and the question to ask wherever money rather than access is at stake.
 *
 * Use it instead of `holdsAddOn` when deciding whether to SELL something. A
 * trialist holds every add-on, so a checkout guarded on `holdsAddOn` would
 * answer "that is already on your plan" to a trialist trying to buy the very
 * thing they are trialling — refusing the purchase at exactly the moment they
 * decided to convert, which is the moment this whole design exists to serve.
 *
 * It is also what a conversion screen should list: what they already own
 * versus what they are only borrowing until the clock stops.
 */
export function paysForAddOn(
  addOnId: string,
  grant: FeatureGrant | null | undefined,
  tier: Partial<PlanTier> | null | undefined,
): boolean {
  const id = String(addOnId || '').trim();
  if (!id) return false;
  if (resolveEntitlement(grant).source !== 'subscription') return false;
  return heldAddOnIds(grant, tier).includes(id);
}

/**
 * How many of this add-on to bill for.
 *
 * One, for everything sold per subscription. For a per-unit add-on it is the
 * number of units covered — a four-unit house and a hundred-and-twenty-unit
 * block do not cost the same to keep an on-call rota for.
 *
 * The floor of one is deliberate and is not a count. Stripe refuses a
 * quantity of zero on a subscription item, and an account that has bought
 * on-call before recording a single property still owes the minimum: they
 * can ring us tonight. Callers that display this should say when it was a
 * floor rather than a measurement.
 */

/**
 * Every Stripe price this add-on could be billed at, in one mode.
 *
 * More than one, because a size-banded add-on carries a price per band and the
 * account is on whichever band its unit count put it in. When a subscription
 * line has to be found and ended, the id of the line is not recorded anywhere
 * — the grant stores add-on ids, not Stripe item ids — so it is matched by
 * price, and every price the add-on might be sitting on has to be considered.
 *
 * Strictly one mode. Returning the live price alongside the test one would let
 * a rehearsal match, and delete, a real billing line.
 */
export function priceIdOfAddOn(
  addOn: Partial<PlanAddOn> | null | undefined,
  mode: StripeMode = 'live',
): string[] {
  const field = mode === 'test' ? 'stripePriceIdTest' : 'stripePriceId';
  const out = new Set<string>();

  const own = String((addOn as any)?.[field] || '').trim();
  if (own) out.add(own);

  for (const band of (addOn?.sizeBands || [])) {
    const banded = String((band as any)?.[field] || '').trim();
    if (banded) out.add(banded);
  }
  return [...out];
}
export function addOnQuantity(
  addOn: Partial<PlanAddOn> | null | undefined,
  unitsCovered = 0,
): number {
  if (!addOn?.perUnit) return 1;
  const units = Math.floor(Number(unitsCovered));
  return Number.isFinite(units) && units > 0 ? units : 1;
}

/**
 * What this add-on costs per month, given what it covers.
 *
 * Separate from `priceCents`, which for a per-unit add-on is the price of ONE
 * unit. Anything showing a customer a figure has to use this, or it shows a
 * hundred-unit association a four-dollar subscription.
 */
export function addOnMonthlyCents(
  addOn: Partial<PlanAddOn> | null | undefined,
  unitsCovered = 0,
): number {
  const each = Math.max(0, Number(addOn?.priceCents ?? 0) || 0);
  return each * addOnQuantity(addOn, unitsCovered);
}

/**
 * Which size band an account of this size falls into.
 *
 * The smallest band that still covers them. Sorted here rather than trusting
 * the order they were entered in, because a band list typed out of order
 * would silently bill a four-unit house at the hundred-unit rate — and the
 * invoice would look entirely normal.
 *
 * A band with no ceiling is the top one and is used only when nothing else
 * fits. Without one, an account larger than every ceiling matches nothing,
 * and "nothing" for a paying customer means they cannot buy the service they
 * are asking for.
 */
export function bandForUnits(
  addOn: Partial<PlanAddOn> | null | undefined,
  units = 0,
): SizeBand | null {
  const bands = (addOn?.sizeBands || []).filter(Boolean);
  if (bands.length === 0) return null;

  const covered = Math.max(0, Math.floor(Number(units)) || 0);
  const capped = bands
    .filter((b) => Number(b.upToUnits) > 0)
    .sort((a, b) => Number(a.upToUnits) - Number(b.upToUnits));

  // A count of zero still has to land somewhere: they have bought the
  // service and can ring tonight, so they belong in the smallest band.
  const wanted = covered > 0 ? covered : 1;
  const fits = capped.find((b) => wanted <= Number(b.upToUnits));
  if (fits) return fits;

  return bands.find((b) => !(Number(b.upToUnits) > 0)) || null;
}

/**
 * What is actually charged for this add-on, and against which Stripe price.
 *
 * One answer for the three shapes an add-on can take — flat, per unit, or
 * size-banded — so that no caller has to know which it is holding. A checkout
 * that worked this out for itself would be the place the three disagree.
 */
export function addOnCharge(
  addOn: Partial<PlanAddOn> | null | undefined,
  units = 0,
  mode: StripeMode = 'live',
): {
  priceId: string;
  quantity: number;
  monthlyCents: number;
  band: SizeBand | null;
  shape: 'flat' | 'per-unit' | 'banded' | 'quote';
} {
  const band = bandForUnits(addOn, units);
  if (band?.quoteOnly) {
    /**
     * Nothing to charge, and that is the answer rather than a failure.
     *
     * Reported as its own shape so a caller cannot mistake it for a band
     * whose price somebody forgot to create. One of those means "ask us",
     * the other means "we are broken", and a customer must never be shown
     * the second when it is the first.
     */
    return { priceId: '', quantity: 1, monthlyCents: 0, band, shape: 'quote' };
  }
  if (band) {
    return {
      priceId: priceIdFor(band, mode),
      quantity: 1,
      monthlyCents: Math.max(0, Number(band.priceCents ?? 0) || 0),
      band,
      shape: 'banded',
    };
  }
  const quantity = addOnQuantity(addOn, units);
  return {
    priceId: priceIdFor(addOn, mode),
    quantity,
    monthlyCents: addOnMonthlyCents(addOn, units),
    band: null,
    shape: addOn?.perUnit ? 'per-unit' : 'flat',
  };
}

/**
 * Carry each band`s Stripe linkage across a save, band by band.
 *
 * The same rule as a plan`s own linkage, applied per band, and needed for the
 * same reason: an edit posts the whole record back, so a band that arrives
 * without its price id would silently lose the Stripe price it was selling
 * against — and the first anybody would know is a checkout that cannot open.
 *
 * A band whose amount CHANGED detaches, because Stripe prices are immutable: the
 * stored id still charges the old figure, so keeping it would bill yesterday`s
 * number while the screen shows today`s. Detaching makes it visibly unsellable
 * until a new price is created, which is the honest state.
 */
export function carryBandLinkage(
  existing: SizeBand[] | null | undefined,
  incoming: SizeBand[] | null | undefined,
): { bands: SizeBand[]; detached: string[] } {
  const before = new Map((existing || []).map((b) => [String(b?.id), b]));
  const detached: string[] = [];

  const bands = (incoming || []).map((band) => {
    const was = before.get(String(band?.id));
    if (!was) return band;
    const { linkage, detached: lost } = carryStripeLinkage(was, band?.priceCents);
    if (lost.length) detached.push(String(band.id));
    return { ...band, ...linkage };
  });

  return { bands, detached };
}

/** An add-on as a customer may see it — never a Stripe price id. */
export function publicAddOn(
  addOn: PlanAddOn,
  mode: StripeMode = 'live',
): Omit<PlanAddOn, 'stripePriceId' | 'stripePriceIdTest'> & { purchasable: boolean } {
  const { stripePriceId: _live, stripePriceIdTest: _test, ...rest } = addOn;
  return { ...rest, purchasable: isPurchasable(addOn, mode) };
}

/* ── what an account actually has ────────────────────────────────────────── */

export interface FeatureGrant {
  email?: string;
  portalType?: string;
  level?: string;
  status?: string;
  trialStart?: string;
  trialEnd?: string;
  /** Set once a subscription is paying for this grant. */
  tierId?: string;
  stripeSubscriptionId?: string;
  /**
   * The extras that subscription carries, written by the Stripe webhook from
   * the metadata the checkout set.
   *
   * Recorded on the grant rather than re-read from Stripe on every question,
   * because the questions are asked in places that must answer fast and offline
   * — "do we answer this emergency" among them. The webhook clears it the same
   * way it clears the tier when a subscription ends.
   */
  addOnIds?: string[];
  /**
   * Extras an administrator has given this account, which nobody is paying
   * for. Never written by the Stripe webhook, never billed from, and not
   * cleared when a subscription ends — see `grantedAddOnIds`.
   */
  grantedAddOnIds?: string[];
}

export interface Entitlement {
  /** The tier id they are on, or `free`. */
  level: string;
  /** Where it came from, so a portal can say "trial ends Friday" honestly. */
  source: 'subscription' | 'trial' | 'free';
  /** When a trial runs out. Null for a subscription or the free floor. */
  trialEndsAt: string | null;
  /** True while a trial is running, so the UI can count down rather than surprise. */
  inTrial: boolean;
}

/**
 * What this account is entitled to, right now.
 *
 * ORDER MATTERS AND IT IS NOT ARBITRARY
 *
 * A paying subscription outranks a trial: somebody who bought during their
 * trial has paid, and dropping them to the free floor the day the trial clock
 * runs out would cut off a customer who is giving us money.
 *
 * A trial outranks free only while it is actually running. An expired trial is
 * free access, and that is the whole point of the expiry — a grant whose
 * `trialEnd` has passed but which still reports full access is the product
 * being given away by a date comparison nobody wrote.
 *
 * `status` is checked before the clock. A grant revoked by hand is revoked
 * whatever its dates say.
 */
export function resolveEntitlement(
  grant: FeatureGrant | null | undefined,
  now: Date = new Date(),
): Entitlement {
  const free: Entitlement = { level: FREE_LEVEL, source: 'free', trialEndsAt: null, inTrial: false };
  if (!grant) return free;

  const status = String(grant.status || '').toLowerCase();
  if (status && status !== 'active') return free;

  // Paying beats everything below it.
  const tierId = String(grant.tierId || '').trim();
  if (tierId && String(grant.stripeSubscriptionId || '').trim()) {
    return { level: tierId, source: 'subscription', trialEndsAt: null, inTrial: false };
  }

  /**
   * Is this a trial grant at all?
   *
   * `trialStart` is what says so, not `trialEnd`. The difference matters: a
   * trial whose end date is missing or unreadable is a BROKEN trial and must
   * fall to free, while a grant with no trial fields at all is a deliberate
   * open-ended one — staff, and comped accounts — and must be honoured.
   *
   * Keying off `trialEnd` alone conflates them, and it conflates them in the
   * expensive direction: one bad write of an empty end date would turn a
   * ninety-day trial into permanent free access, silently, for as long as
   * nobody looked.
   */
  const isTrialGrant = Boolean(
    String(grant.trialStart || '').trim() || String(grant.trialEnd || '').trim(),
  );

  if (isTrialGrant) {
    const end = new Date(String(grant.trialEnd || '').trim());
    // A trial we cannot date is a trial we cannot honour.
    if (!Number.isFinite(end.getTime())) return free;
    if (end.getTime() > now.getTime()) {
      return {
        level: String(grant.level || 'full'),
        source: 'trial',
        trialEndsAt: end.toISOString(),
        inTrial: true,
      };
    }
    return free;
  }

  // A grant with a level and no trial window and no subscription is an
  // open-ended manual grant — used for staff and for comped accounts.
  const level = String(grant.level || '').trim();
  return level
    ? { level, source: 'subscription', trialEndsAt: null, inTrial: false }
    : free;
}

/**
 * Everything on a stored tier that points at Stripe.
 *
 * Kept as its own shape because these fields are the server's, never the
 * client's: the list route strips the price ids before anybody sees them, so a
 * caller editing a tier has no way to send them back and must not be asked to.
 */
export interface StripeLinkage {
  stripePriceId?: string;
  stripePriceIdTest?: string;
  stripeProductId?: string;
  stripeProductIdTest?: string;
  /** What the attached Stripe price actually charges, in cents. */
  stripePriceCents?: number;
  stripePriceCreatedAt?: string;
}

/**
 * Carry a tier's Stripe linkage across an edit, dropping any price whose
 * amount the edit has just contradicted.
 *
 * TWO FAILURES THIS PREVENTS, BOTH SILENT
 *
 * The first is losing the linkage entirely. A tier built from a request body
 * carries no price ids, so writing one straight over the stored record unsells
 * the plan — and nothing reports it, because saving succeeded. Editing a
 * blurb would take a plan off sale, and the first sign would be a vendor
 * pressing Subscribe.
 *
 * The second is keeping a linkage that has gone wrong. A Stripe Price is
 * immutable: its amount is fixed when it is created and editing the figure
 * here does nothing to it. So a tier whose price is raised from $39 to $49
 * while still pointing at the old Price would advertise $49 and charge $39 —
 * the same mismatch the attach route refuses outright, arriving through the
 * side door of an edit.
 *
 * So the price is detached, and only the price. The Stripe object is untouched
 * and anybody already subscribed keeps billing at the figure they agreed to;
 * the plan simply stops being buyable until a replacement price is created.
 *
 * With nothing stored, nothing is carried and nothing is detached — a new tier
 * has no linkage to lose.
 */
export function carryStripeLinkage(
  existing: (StripeLinkage & { priceCents?: number }) | null | undefined,
  wantedCents: number | undefined,
): { linkage: StripeLinkage; detached: StripeMode[] } {
  if (!existing) return { linkage: {}, detached: [] };

  const linkage: StripeLinkage = {
    stripePriceId: existing.stripePriceId,
    stripePriceIdTest: existing.stripePriceIdTest,
    stripeProductId: existing.stripeProductId,
    stripeProductIdTest: existing.stripeProductIdTest,
    stripePriceCents: existing.stripePriceCents,
    stripePriceCreatedAt: existing.stripePriceCreatedAt,
  };

  const wanted = Number(wantedCents ?? 0);
  // An unreadable amount is not a reason to unsell a plan. Leave it alone and
  // let the save fail on its own terms if it is going to.
  if (!Number.isFinite(wanted)) return { linkage, detached: [] };

  // What Stripe charges, if it was recorded when the price was attached;
  // otherwise what the plan said at that moment, which is the same number
  // unless somebody forced a mismatch through.
  const charged = Number(existing.stripePriceCents ?? existing.priceCents ?? wanted);
  if (!Number.isFinite(charged) || charged === wanted) return { linkage, detached: [] };

  const detached: StripeMode[] = [];
  if (linkage.stripePriceId) { linkage.stripePriceId = undefined; detached.push('live'); }
  if (linkage.stripePriceIdTest) { linkage.stripePriceIdTest = undefined; detached.push('test'); }
  // Only meaningful alongside a price, and stale the moment one is dropped.
  if (detached.length) {
    linkage.stripePriceCents = undefined;
    linkage.stripePriceCreatedAt = undefined;
  }
  return { linkage, detached };
}

/**
 * Is this account allowed one more of something?
 *
 * Returns true when no limit is published for that key, because an unmetered
 * feature is one nobody has decided to meter — refusing by default would
 * silently disable features the moment a tier forgot to list one.
 */
export function withinLimit(
  tier: PlanTier | null | undefined,
  key: string,
  currentCount: number,
): boolean {
  const limit = tier?.limits?.[key];
  if (limit === undefined || limit === null) return true;

  const ceiling = Number(limit);
  if (!Number.isFinite(ceiling)) return true;

  /**
   * ZERO MEANS UNLIMITED.
   *
   * That is the convention everything else in the system already uses — the
   * tier editor says "0 means unlimited" under the limits, the drafting
   * assistant is told the same, and the vendor tiers are written that way:
   * Stocked and Preferred both carry `products: 0` and sell themselves as
   * "Unlimited catalogue products".
   *
   * Read literally, `count < 0` is false for every count, so this function
   * would have refused EVERYTHING for exactly the tiers that promise no
   * limit. Enforcement built on that would have locked out the
   * best-paying vendors on their first product, while leaving the cheapest
   * tier working — the precise opposite of what the ladder sells.
   *
   * A negative ceiling is treated the same way. It cannot mean "minus three
   * products", and the only other reading is a sentinel for no limit.
   */
  if (ceiling <= 0) return true;

  return Number(currentCount) < ceiling;
}
