/**
 * What the market charges, so "ten percent over average" has an average.
 *
 * Eric, 2026-12-05: *"i want to be 10 percent over average"*, and, asked
 * whether siding is subbed or self-performed, *"sub it out, we do some
 * ourselves"*. Those two answers together fix the model:
 *
 *     LINE PRICE = market unit price x (1 + uplift)   <- the same either way
 *     OUR COST   = the sub's bid        (subbed out)
 *                = hours x wage+burden  (self-performed)
 *
 * The customer pays the same for siding whether a sub hangs it or our own crew
 * does. What changes is what it costs us, and therefore what we make — which
 * is the right way round, because it means doing the work ourselves earns more
 * rather than quoting the customer less.
 *
 * WHY THIS IS ITS OWN MODULE, AND A PURE ONE
 *
 * The same reason `quoteMargins.ts` and `quoteRates.ts` are: it decides what a
 * customer is charged, and in this codebase every time that arithmetic has
 * lived inside a route it is where the fault was found. A route cannot be
 * loaded by the test runner. This can.
 *
 * WHY IT IS NOT `deck_price_book:global`
 *
 * That book is live, admin-gated, and its own comment says it holds "prices
 * the company pays" — COST. This holds what the market CHARGES. They are
 * different quantities and merging them is how a cost ends up quoted as a
 * price. (It is also empty: checked 2026-12-05, zero entries, so there was
 * nothing to migrate either.)
 *
 * THE UPLIFT IS NOT STORED IN THE ENTRIES
 *
 * Entries hold the market figure and nothing else, so the book stays a factual
 * record that can be checked against reality and aged out. The ten percent is
 * applied here, once, from configuration.
 *
 * That is not tidiness. Labour rates were themselves set to market + 10% on
 * 2026-12-05, so a unit price derived from those rates and then uplifted again
 * would put every self-performed line 21% over market. Storing uplifted
 * figures is how that happens by accident.
 */

export interface MarketPrice {
  /** The unit the figure is per — 'sq ft', 'lin ft', 'fixture', 'yard', 'ea'. */
  unit: string;
  /** What the MARKET charges per unit. Never our cost, never already uplifted. */
  market: number;
  /** Where the figure came from, in words. A number nobody can check is not evidence. */
  source?: string;
  /** When it was true. Prices move; a figure with no date cannot be aged out. */
  asOf?: string;
  /**
   * How many independent observations are behind it.
   *
   * One builder's budget for one job is not an average, and a row saying
   * `samples: 1` is admitting that rather than hiding it.
   */
  samples?: number;
  /**
   * Supply AND install together.
   *
   * A figure like $13.10/sqft for hardwood covers material and labour, so it
   * cannot be compared with, or added to, a labour-only rate. Carried
   * explicitly because the mistake is invisible once the numbers are in a
   * column.
   */
  includesMaterial?: boolean;
}

export interface MarketPriceBook {
  prices: Record<string, MarketPrice>;
  lastSaved?: string;
  updatedBy?: string;
}

export interface ScopeQty {
  /** Matches `TaskTemplate.id`, which `ScopeLine.taskId` already carries. */
  taskId: string;
  qty: number;
  /** Carried through for the caller's benefit; not used to price. */
  description?: string;
}

export type UnpricedReason =
  | 'no-entry'
  | 'no-market-figure'
  | 'no-quantity';

export interface PricedLine {
  priced: true;
  taskId: string;
  description?: string;
  unit: string;
  qty: number;
  /** The market figure, before uplift. Kept so a quote can show its own basis. */
  market: number;
  upliftPercent: number;
  unitPrice: number;
  total: number;
  source?: string;
  asOf?: string;
  samples: number;
  includesMaterial: boolean;
}

export interface UnpricedLine {
  priced: false;
  taskId: string;
  description?: string;
  qty: number;
  reason: UnpricedReason;
}

export type LinePricing = PricedLine | UnpricedLine;

/**
 * Narrow a result to a priced line.
 *
 * Written as a predicate rather than leaning on `if (result.priced)`, which
 * this config does not narrow through — and exported, because every caller has
 * to make the same distinction and the one that gets it wrong will be the one
 * that adds an unpriced line into a total.
 */
export function isPriced(line: LinePricing): line is PricedLine {
  return line.priced === true;
}

/** Eric's rule, when nothing is configured. */
export const DEFAULT_UPLIFT_PERCENT = 10;

/**
 * A bound on the uplift, for the same reason `quoteMargins` bounds its
 * percentages: a fat-fingered 1000 in a settings field should not reach a
 * customer as a ten-times price.
 */
export const MAX_UPLIFT_PERCENT = 100;

const round2 = (n: number) => Math.round(n * 100) / 100;

/**
 * Percent in, fraction out — and ABSENT IS NOT ZERO.
 *
 * `Number('')`, `Number(null)` and `Number([])` are all 0, so reading a blank
 * settings field straight through `Number()` turns "not configured" into a
 * deliberate nought per cent and silently sells at market with no uplift at
 * all. `pickFraction` in `quoteMargins.ts` exists for exactly this hazard on
 * the margin side; this is the same reasoning on a percent rather than a
 * fraction, which is why it is written out instead of imported.
 *
 * A zero that somebody actually typed IS honoured — selling at market is a
 * decision Eric is allowed to make.
 */
export function upliftFraction(percent: unknown): number {
  if (percent === null || percent === undefined || percent === '') {
    return DEFAULT_UPLIFT_PERCENT / 100;
  }
  const n = Number(percent);
  if (!Number.isFinite(n) || n < 0) return DEFAULT_UPLIFT_PERCENT / 100;
  return Math.min(n, MAX_UPLIFT_PERCENT) / 100;
}

/** The entry for a task, or null. Null is a gap to be filled, never a zero. */
export function marketPriceFor(
  book: MarketPriceBook | null | undefined,
  taskId: string,
): MarketPrice | null {
  const id = String(taskId || '');
  if (!id) return null;
  const entry = book?.prices?.[id];
  if (!entry || typeof entry !== 'object') return null;
  const market = Number(entry.market);
  if (!Number.isFinite(market) || market <= 0) return null;
  return entry;
}

/**
 * Price one line.
 *
 * A line this book cannot price comes back `priced: false` with a reason. It
 * does NOT come back as zero, and it does not quietly fall back to hours times
 * a rate.
 *
 * `ScopeQuotePanel` already refuses to send a quote that is short and names the
 * lines responsible — "a line out to a subcontractor with no number back is not
 * a zero, and a total that quietly treats it as one is worse than no total".
 * The same rule has to hold here, because a zero reads as "free" to a customer
 * and as "already done" to a crew.
 */
export function priceLine(
  book: MarketPriceBook | null | undefined,
  line: ScopeQty,
  upliftPercent: unknown,
): LinePricing {
  const taskId = String(line?.taskId || '');
  const qty = Number(line?.qty);
  const base = { taskId, description: line?.description, qty: Number.isFinite(qty) ? qty : 0 };

  const entry = marketPriceFor(book, taskId);
  if (!entry) {
    /* Distinguish "no row at all" from "a row with an unusable figure", because
       they are different jobs: one is a price to find, the other is a price to
       correct. */
    const present = Boolean(book?.prices && Object.prototype.hasOwnProperty.call(book.prices, taskId));
    return { priced: false, ...base, reason: present ? 'no-market-figure' : 'no-entry' };
  }

  if (!Number.isFinite(qty) || qty <= 0) {
    /* A line with no quantity is not a free line. It is a line nobody has
       measured yet, or one that should have been struck out of the scope
       rather than carried at nought. */
    return { priced: false, ...base, reason: 'no-quantity' };
  }

  const uplift = upliftFraction(upliftPercent);
  const unitPrice = round2(entry.market * (1 + uplift));

  return {
    priced: true,
    taskId,
    description: line?.description,
    unit: String(entry.unit || ''),
    qty,
    market: entry.market,
    upliftPercent: round2(uplift * 100),
    unitPrice,
    total: round2(unitPrice * qty),
    source: entry.source,
    asOf: entry.asOf,
    samples: Number.isFinite(Number(entry.samples)) ? Number(entry.samples) : 0,
    includesMaterial: entry.includesMaterial === true,
  };
}

/* ── what may be saved ──────────────────────────────────────────────────── */

/** Matches the key rule the deck price book already enforces. */
const KEY_RULE = /^[a-z0-9:._-]+$/i;
const MAX_ENTRIES = 400;

/**
 * Clean a submitted book down to what is safe to store.
 *
 * This lives here rather than in the route for the reason the whole module
 * does: a route cannot be loaded by the test runner, and a price book is
 * written BY HAND. A stray key or a negative number does not fail loudly — it
 * quietly distorts every quote made afterwards.
 *
 * A rejected entry is DROPPED rather than coerced. Coercing a bad figure to
 * zero would store the one value this module treats as "no price", turning a
 * typo into a line a customer is charged nothing for.
 */
export function sanitisePriceBook(incoming: unknown): Record<string, MarketPrice> {
  const out: Record<string, MarketPrice> = {};
  if (!incoming || typeof incoming !== 'object') return out;

  for (const [rawKey, rawValue] of Object.entries(incoming as Record<string, unknown>).slice(0, MAX_ENTRIES)) {
    const key = String(rawKey).slice(0, 80);
    if (!KEY_RULE.test(key)) continue;
    if (!rawValue || typeof rawValue !== 'object') continue;

    const v = rawValue as Record<string, unknown>;

    /* A market price of zero or less is not a price, it is a gap — and the
       lookup already treats it as one. Refuse it on the way in too, so the
       book does not accumulate rows that can never price anything. */
    const market = Number(v.market);
    if (!Number.isFinite(market) || market <= 0) continue;

    /* The unit is not optional. A figure of 4.50 means nothing without knowing
       whether that is per square foot or per square. */
    const unit = String(v.unit ?? '').trim().slice(0, 24);
    if (!unit) continue;

    const entry: MarketPrice = { unit, market: Math.round(market * 100) / 100 };

    const source = typeof v.source === 'string' ? v.source.trim().slice(0, 200) : '';
    if (source) entry.source = source;

    const asOf = typeof v.asOf === 'string' ? v.asOf.trim().slice(0, 32) : '';
    if (asOf) entry.asOf = asOf;

    const samples = Number(v.samples);
    if (Number.isFinite(samples) && samples >= 0) entry.samples = Math.floor(samples);

    if (v.includesMaterial === true) entry.includesMaterial = true;

    out[key] = entry;
  }

  return out;
}

export interface ScopePricing {
  priced: PricedLine[];
  unpriced: UnpricedLine[];
  /** The priced lines only. It is NOT the job total while `unpriced` has anything in it. */
  pricedTotal: number;
  /** True when every line found a price. The caller should refuse to send otherwise. */
  complete: boolean;
}

/**
 * Price a whole scope.
 *
 * `pricedTotal` deliberately sums only what could be priced, and `complete`
 * says whether that is the whole job. A caller that shows `pricedTotal` as the
 * total while `unpriced` is non-empty is making exactly the mistake this
 * module exists to prevent.
 */
export function priceScope(
  book: MarketPriceBook | null | undefined,
  lines: ScopeQty[],
  upliftPercent: unknown,
): ScopePricing {
  const priced: PricedLine[] = [];
  const unpriced: UnpricedLine[] = [];

  for (const line of Array.isArray(lines) ? lines : []) {
    const result = priceLine(book, line, upliftPercent);
    if (isPriced(result)) priced.push(result);
    else unpriced.push(result);
  }

  return {
    priced,
    unpriced,
    pricedTotal: round2(priced.reduce((sum, l) => sum + l.total, 0)),
    complete: unpriced.length === 0 && priced.length > 0,
  };
}
