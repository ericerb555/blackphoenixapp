/**
 * A vendor's quote, turned into proposed costs on ours.
 *
 * Eric, 2026-12-08: *"when a quote is started and i edit i should be able to
 * add a venders quote to update materials pricing and the ai assistant should
 * be able to read it and update materials"*
 *
 * ─────────────────────────────────────────────────────────────────────────────
 * THE FIELD THAT DECIDES THE WHOLE DESIGN
 * ─────────────────────────────────────────────────────────────────────────────
 *
 * A material carries TWO money fields and they are not the same thing:
 *
 *   unitCost    what WE pay the vendor
 *   unitPrice   what the CUSTOMER is charged
 *
 * A vendor quote is evidence about the first and says nothing about the second.
 * Three rules already written down say so:
 *
 *   - a customer may see a vendor's own price, never the rate we negotiated
 *   - our price comes from the New Hampshire market average plus ten percent,
 *     not from our cost
 *   - a purchase order's total is what we pay the vendor
 *
 * So **nothing in this file ever produces a change to `unitPrice`.** There is
 * no field on a proposal that could carry one. That is deliberate and it is the
 * one thing a reviewer should check has not been loosened: overwriting both
 * from one PDF would quietly hand a customer our negotiated rate, or re-price a
 * job off cost instead of off the market, and neither is visible until a margin
 * is already wrong.
 *
 * What a rising cost DOES get is a note. Eric, asked what should happen when a
 * vendor's cost lands above the price we already quoted: *"take not for
 * future"* — take the cost, record the squeeze, leave the customer's number
 * alone. `costExceedsPrice` is that flag and `varianceNotes()` is that record.
 *
 * ─────────────────────────────────────────────────────────────────────────────
 * WHY PROPOSALS AND NOT WRITES
 * ─────────────────────────────────────────────────────────────────────────────
 *
 * Same reason `receipt-reader` suggests and never saves, in its own words:
 * *"A model misreading 1,860.00 as 186.00 on a job cost is the kind of error
 * that is only found at the end of the month, and the fix for that is a person
 * looking at the number while the receipt is still in their hand — not a better
 * prompt."* A quote is worse than a job cost, because a customer signs it.
 *
 * ─────────────────────────────────────────────────────────────────────────────
 * WHAT IS THE MODEL'S JUDGEMENT AND WHAT IS ARITHMETIC
 * ─────────────────────────────────────────────────────────────────────────────
 *
 * The model reads words and proposes which of their lines is which of ours.
 * EVERY NUMBER IS COMPUTED HERE — the delta, the percentage, whether cost has
 * passed price, whether a match may be pre-ticked. A model that can both decide
 * what a line says and decide what that does to the figures has no check on it
 * at all.
 */

import { normaliseUnit } from "./standardMaterialPrices.ts";

/* ── what came off the vendor's document ──────────────────────────────────── */

export interface VendorQuoteLine {
  /** Their wording, verbatim. It is what they will invoice from. */
  description: string;
  sku?: string;
  quantity?: number;
  unit?: string;
  /** Their price for ONE of their unit. Our cost, if we buy it from them. */
  unitCost: number;
  /** The extended figure printed on their line, when there is one. */
  lineTotal?: number;
  /** 0-1, the model's own honesty about how legible the line was. */
  readConfidence: number;
}

export interface VendorQuoteReading {
  vendor: string;
  quoteNumber?: string;
  /** `YYYY-MM-DD`. A vendor price is only a price until it expires. */
  validUntil?: string;
  /** The total printed on their document, not a sum of the lines. */
  statedTotal?: number | null;
  lines: VendorQuoteLine[];
  notes: string[];
}

/* ── what is already on ours ──────────────────────────────────────────────── */

export interface QuoteMaterialRef {
  id: string;
  name?: string;
  description?: string;
  unit?: string;
  quantity?: number;
  unitCost?: number;
  /** Read, compared against, and never written by anything here. */
  unitPrice?: number;
  supplier?: string;
}

/** One of their lines matched to one of ours, as the model proposed it. */
export interface VendorLineMatch {
  /** Index into `reading.lines`. */
  theirIndex: number;
  /** Id of a material on the quote. */
  ourMaterialId: string;
  confidence: number;
  why: string;
}

/* ── the proposal a person ticks ──────────────────────────────────────────── */

export interface MaterialCostProposal {
  /** The material this lands on, or null when it would be a new line. */
  materialId: string | null;
  /** What the row is called on screen: ours when matched, theirs when new. */
  materialName: string;
  theirIndex: number;
  theirDescription: string;
  sku?: string;
  /** The unit the proposed cost is per — theirs, since the cost is theirs. */
  unit?: string;
  /** Their quantity, for the office to notice a minimum order. */
  quantity?: number;

  currentUnitCost: number | null;
  proposedUnitCost: number;
  /** proposed less current, or null when we had no cost to compare. */
  delta: number | null;
  /** The change as a percentage of what we had, or null. */
  deltaPercent: number | null;

  /**
   * The customer's price as it stands today. CARRIED FOR COMPARISON ONLY — see
   * the header. Nothing consumes this to write a price.
   */
  unitPrice: number | null;
  /**
   * The vendor now costs at least what the customer is being charged.
   *
   * The whole point of Eric's "take not for future": the cost is taken, the
   * customer's number is not touched, and this says the margin on that line has
   * gone. Loudly, because a negative margin on one line of a long quote is
   * invisible in a total.
   */
  costExceedsPrice: boolean;

  confidence: number;
  why: string;
  /**
   * Ticked by default.
   *
   * Three things all have to hold, and each one has cost somebody money
   * somewhere: the model has to be confident, the units have to agree, and the
   * change must not be wild. See `preselect` for why each.
   */
  preselected: boolean;
  /** When not pre-ticked, the reason, in words for the screen. */
  holdReason?: string;
}

/* ── small helpers, deliberately strict ──────────────────────────────────── */

const round2 = (n: number): number => Math.round(n * 100) / 100;

const text = (v: unknown, max: number): string => String(v ?? "").trim().slice(0, max);

/**
 * A money figure, or null.
 *
 * Zero is NOT a cost. A vendor line with no price printed comes back as 0 from
 * the reader, and letting that through would write a free material onto a quote
 * — which reads as a bargain and is actually a gap.
 */
function money(v: unknown): number | null {
  const n = Number(v);
  if (!Number.isFinite(n) || n <= 0) return null;
  return round2(n);
}

/** A count, or null. Same reasoning: a zero quantity is a missing one. */
function count(v: unknown): number | null {
  const n = Number(v);
  if (!Number.isFinite(n) || n <= 0) return null;
  return Math.round(n * 1000) / 1000;
}

function confidenceOf(v: unknown): number {
  const n = Number(v);
  if (!Number.isFinite(n)) return 0;
  return Math.min(1, Math.max(0, n));
}

/** A material's name for a human, from whichever field it put it in. */
export function materialLabel(m: QuoteMaterialRef): string {
  return text(m?.name, 200) || text(m?.description, 200) || "Material";
}

/* ── the thresholds, named so they can be argued with ────────────────────── */

/** Below this the model is guessing, and a guess does not arrive pre-ticked. */
export const CONFIDENT_MATCH = 0.8;

/**
 * A cost that moves by more than this is shown and never pre-ticked.
 *
 * Not because a 2.4x rise is impossible — lumber has done worse — but because
 * the common CAUSES of one are a misread decimal point and a unit mismatch this
 * code could not see, and both of those are silent. A real tripling is worth
 * the one extra tick it costs to confirm.
 */
export const WILD_CHANGE = 1.4;

/* ── reading, shaped ─────────────────────────────────────────────────────── */

/**
 * Take whatever the model returned and make it a reading.
 *
 * Shaped here so no screen and no writer ever sees a field the model invented
 * the type of. A line with no legible cost is DROPPED FROM `lines` and named in
 * `notes` instead — it must not become a $0 proposal, and it must not vanish
 * silently either, because a vendor line nobody noticed is a cost that never
 * reaches the quote.
 */
export function shapeReading(raw: unknown): VendorQuoteReading {
  const r = (raw && typeof raw === "object" ? raw : {}) as Record<string, unknown>;
  const notes: string[] = Array.isArray(r.notes)
    ? (r.notes as unknown[]).map((n) => text(n, 300)).filter(Boolean).slice(0, 20)
    : [];

  const incoming = Array.isArray(r.lines) ? (r.lines as unknown[]).slice(0, 200) : [];
  const lines: VendorQuoteLine[] = [];
  const unpriced: string[] = [];

  for (const row of incoming) {
    const l = (row && typeof row === "object" ? row : {}) as Record<string, unknown>;
    const description = text(l.description, 300);
    if (!description) continue;

    const unitCost = money(l.unitCost);
    const lineTotal = money(l.lineTotal);
    const quantity = count(l.quantity);

    /*
     * A line total and a quantity but no unit price is an extremely common
     * shape on a supply-house quote — they print "12  2x10x16  $348.00" and
     * leave the per-piece figure for you to work out. Dividing is arithmetic,
     * not inference, so it is done here rather than asked of the model.
     */
    const derived = unitCost ?? (lineTotal && quantity ? round2(lineTotal / quantity) : null);

    if (!derived) {
      unpriced.push(description);
      continue;
    }

    lines.push({
      description,
      ...(text(l.sku, 60) ? { sku: text(l.sku, 60) } : {}),
      ...(quantity != null ? { quantity } : {}),
      ...(text(l.unit, 24) ? { unit: text(l.unit, 24) } : {}),
      unitCost: derived,
      ...(lineTotal != null ? { lineTotal } : {}),
      readConfidence: confidenceOf(l.readConfidence),
    });
  }

  /*
   * Named individually while there are few enough to name, counted once there
   * are not. Either way it is SAID: a dropped line is a cost that never reaches
   * the quote, and the office needs to know to look at the document itself.
   */
  if (unpriced.length && unpriced.length <= 3) {
    for (const d of unpriced) notes.push(`No price could be read for "${d}".`);
  } else if (unpriced.length) {
    notes.push(`${unpriced.length} lines on this quote had no price that could be read.`);
  }

  const validUntil = text(r.validUntil, 10);

  return {
    vendor: text(r.vendor, 160),
    ...(text(r.quoteNumber, 60) ? { quoteNumber: text(r.quoteNumber, 60) } : {}),
    ...(/^\d{4}-\d{2}-\d{2}$/.test(validUntil) ? { validUntil } : {}),
    statedTotal: money(r.statedTotal),
    lines,
    notes: notes.slice(0, 24),
  };
}

/**
 * Keep only matches that name a material the quote actually has.
 *
 * bid-intake learned this one: *"Never let a match name one of our lines that
 * does not exist — that would write money onto nothing."* An id the model
 * invented would otherwise become a proposal with nowhere to land, and the
 * apply step would either throw or, worse, create a stray material.
 */
export function shapeMatches(raw: unknown, materials: QuoteMaterialRef[]): VendorLineMatch[] {
  const known = new Set(materials.map((m) => String(m?.id || "")).filter(Boolean));
  const incoming = Array.isArray(raw) ? (raw as unknown[]).slice(0, 400) : [];
  const out: VendorLineMatch[] = [];
  const claimedLine = new Set<number>();
  const claimedMaterial = new Set<string>();

  for (const row of incoming) {
    const m = (row && typeof row === "object" ? row : {}) as Record<string, unknown>;
    const ourMaterialId = text(m.ourMaterialId, 120);
    if (!known.has(ourMaterialId)) continue;

    const theirIndex = Number(m.theirIndex);
    if (!Number.isInteger(theirIndex) || theirIndex < 0) continue;

    /*
     * One of their lines goes to at most one of ours, and one of ours takes at
     * most one of theirs.
     *
     * Both halves matter. Two proposals writing onto the same material would
     * show a person two rows for one line, and whichever they ticked second
     * would silently undo the first — with no indication which cost ended up
     * stored. Two proposals reading from the same vendor line would be the same
     * money counted against two different materials.
     *
     * First match wins, which is why the prompt asks for the most confident one
     * first. The rest are dropped here rather than argued about; a vendor line
     * that genuinely covers two of our materials is a thing for a person to
     * split by hand, not for this to apportion.
     */
    if (claimedLine.has(theirIndex) || claimedMaterial.has(ourMaterialId)) continue;
    claimedLine.add(theirIndex);
    claimedMaterial.add(ourMaterialId);

    out.push({
      theirIndex,
      ourMaterialId,
      confidence: confidenceOf(m.confidence),
      why: text(m.why, 200),
    });
  }
  return out;
}

/* ── the decision about pre-ticking ──────────────────────────────────────── */

interface Preselection {
  preselected: boolean;
  holdReason?: string;
}

/**
 * May this proposal arrive already ticked?
 *
 * Three independent reasons to hold it back, each one a thing that has gone
 * wrong in a pricing system before:
 *
 * 1. **The model is unsure.** `SYP 2X10-16 PT GC` against "2x10 pressure
 *    treated joist, 16ft" is the easy case; the hard ones are two similar sizes
 *    on one quote, and a confident-looking wrong match puts the cost of the
 *    12-footer on the 16-footer.
 *
 * 2. **The units disagree.** THIS IS THE DANGEROUS ONE. A vendor quoting per
 *    thousand board feet against a material priced per piece differs by about
 *    three orders of magnitude, and the resulting number looks like a price —
 *    just a catastrophic one. Unit text is compared through `normaliseUnit`, so
 *    `LF` / `linear ft` / `lin. ft.` agree and genuinely different units do not.
 *    A unit absent on either side is NOT treated as a disagreement: most
 *    hand-written quotes omit it, and refusing those would hold back nearly
 *    everything.
 *
 * 3. **The change is wild.** See `WILD_CHANGE`.
 *
 * A new material is never pre-ticked whatever its confidence: adding a line to
 * a quote changes what we are offering to build, which is a different kind of
 * decision from correcting what it costs.
 */
export function preselect(args: {
  isNew: boolean;
  confidence: number;
  ourUnit?: string;
  theirUnit?: string;
  currentUnitCost: number | null;
  proposedUnitCost: number;
}): Preselection {
  if (args.isNew) {
    return { preselected: false, holdReason: "Not on the quote yet — adding it is your call." };
  }
  if (args.confidence < CONFIDENT_MATCH) {
    return { preselected: false, holdReason: "Not sure this is the same material." };
  }

  const ours = normaliseUnit(args.ourUnit);
  const theirs = normaliseUnit(args.theirUnit);
  if (ours && theirs && ours !== theirs) {
    return {
      preselected: false,
      holdReason: `They quote per ${theirs} and the quote is per ${ours} — check before taking it.`,
    };
  }

  const current = args.currentUnitCost;
  if (current != null && current > 0) {
    const ratio = args.proposedUnitCost / current;
    if (ratio >= 1 + WILD_CHANGE || ratio <= 1 / (1 + WILD_CHANGE)) {
      return {
        preselected: false,
        holdReason: "That is a very large change — worth a second look at the document.",
      };
    }
  }

  return { preselected: true };
}

/* ── building the proposals ──────────────────────────────────────────────── */

export interface ProposalSet {
  proposals: MaterialCostProposal[];
  /** Materials on the quote that this vendor priced nothing against. */
  untouchedMaterialIds: string[];
  /** Their lines that matched nothing and are offered as new materials. */
  newLineIndexes: number[];
}

/**
 * Line up their quote against ours.
 *
 * Reports in BOTH directions, which bid-intake also insisted on: a line of
 * theirs fitting nothing of ours may be something we forgot to scope, and one of
 * ours with nothing against it may be something they have not priced. Either
 * matters more than the total, and both disappear if a reader only reports its
 * successes.
 */
export function buildProposals(
  reading: VendorQuoteReading,
  materials: QuoteMaterialRef[],
  matches: VendorLineMatch[],
): ProposalSet {
  const byId = new Map<string, QuoteMaterialRef>();
  for (const m of materials) {
    const id = String(m?.id || "");
    if (id) byId.set(id, m);
  }

  const matchedByIndex = new Map<number, VendorLineMatch>();
  for (const m of matches) matchedByIndex.set(m.theirIndex, m);

  const proposals: MaterialCostProposal[] = [];
  const newLineIndexes: number[] = [];
  const touched = new Set<string>();

  reading.lines.forEach((line, index) => {
    const match = matchedByIndex.get(index);
    const material = match ? byId.get(match.ourMaterialId) : undefined;

    const currentUnitCost = material ? money(material.unitCost) : null;
    const unitPrice = material ? money(material.unitPrice) : null;
    const proposedUnitCost = line.unitCost;

    /*
     * The model's confidence in the MATCH, floored by its confidence in having
     * READ the line. A perfectly matched line read off a blurred photograph is
     * not a confident proposal; multiplying the two instead would be unfair to
     * a legible line the model was merely careful about.
     */
    const confidence = match
      ? Math.min(confidenceOf(match.confidence), Math.max(line.readConfidence, 0.5))
      : 0;

    const isNew = !material;
    if (isNew) newLineIndexes.push(index);
    else touched.add(String(material!.id));

    const delta = currentUnitCost != null ? round2(proposedUnitCost - currentUnitCost) : null;
    const deltaPercent = currentUnitCost != null && currentUnitCost > 0
      ? Math.round((proposedUnitCost / currentUnitCost - 1) * 1000) / 10
      : null;

    const hold = preselect({
      isNew,
      confidence,
      ourUnit: material?.unit,
      theirUnit: line.unit,
      currentUnitCost,
      proposedUnitCost,
    });

    proposals.push({
      materialId: material ? String(material.id) : null,
      materialName: material ? materialLabel(material) : line.description,
      theirIndex: index,
      theirDescription: line.description,
      ...(line.sku ? { sku: line.sku } : {}),
      ...(line.unit ? { unit: line.unit } : {}),
      ...(line.quantity != null ? { quantity: line.quantity } : {}),
      currentUnitCost,
      proposedUnitCost,
      delta,
      deltaPercent,
      unitPrice,
      /*
       * At or above, not merely above. A cost exactly equal to the price is a
       * line being built for nothing, which deserves the same flag.
       */
      costExceedsPrice: unitPrice != null && proposedUnitCost >= unitPrice,
      confidence,
      why: match?.why || "",
      preselected: hold.preselected,
      ...(hold.holdReason ? { holdReason: hold.holdReason } : {}),
    });
  });

  return {
    proposals,
    untouchedMaterialIds: materials
      .map((m) => String(m?.id || ""))
      .filter((id) => id && !touched.has(id)),
    newLineIndexes,
  };
}

/* ── the note for the future ─────────────────────────────────────────────── */

export interface PriceVarianceNote {
  materialId: string;
  materialName: string;
  vendor: string;
  /** What the customer is charged per unit, as quoted. Unchanged. */
  quotedUnitPrice: number;
  /** What the vendor now costs per unit. */
  vendorUnitCost: number;
  /** Negative means the line is being built at a loss. */
  marginPerUnit: number;
  note: string;
}

/**
 * Where a vendor's cost has caught up with what we are charging.
 *
 * Eric's answer when asked what a rising cost should do to the customer's
 * price: *"take not for future"*. So this changes nothing and records
 * everything — the quoted price, the vendor's cost, and the margin that is
 * left, per unit, named.
 *
 * It exists because the alternative ways of handling it are both wrong. Moving
 * the customer's price breaks the market-average rule and the promise that a
 * customer never sees our negotiated rate. Saying nothing means the next quote
 * for the same material repeats the same squeeze, and the one after that.
 *
 * Only the ACCEPTED proposals are passed in: a cost nobody took is not a
 * variance, it is a document somebody read and set aside.
 */
export function varianceNotes(
  accepted: MaterialCostProposal[],
  vendor: string,
): PriceVarianceNote[] {
  return accepted
    .filter((p) => p.costExceedsPrice && p.materialId && p.unitPrice != null)
    .map((p) => {
      const margin = round2(p.unitPrice! - p.proposedUnitCost);
      return {
        materialId: p.materialId!,
        materialName: p.materialName,
        vendor: text(vendor, 160),
        quotedUnitPrice: p.unitPrice!,
        vendorUnitCost: p.proposedUnitCost,
        marginPerUnit: margin,
        note: margin < 0
          ? `Costs $${Math.abs(margin).toFixed(2)} per ${p.unit || "unit"} more than it is quoted at. `
            + "The customer's price was left alone — price this one higher next time."
          : `Quoted at $${p.unitPrice!.toFixed(2)} and now costs $${p.proposedUnitCost.toFixed(2)} — `
            + "no margin left on this line. The customer's price was left alone.",
      };
    });
}

/* ── what the catalogue gets ─────────────────────────────────────────────── */

export interface CatalogueRow {
  line: number;
  name: string;
  sku: string;
  unit: string;
  price: number;
  category: string;
}

/**
 * The accepted lines, in the shape `importCatalogRows` already takes.
 *
 * Eric, asked whether a vendor's prices should persist for the next quote and
 * not just this job: *"yes"*. So the accepted costs go into
 * `vendor_catalog:{vendorId}:*` — which is where material repricing looks
 * FIRST, before the standard reference prices. A price taken here therefore
 * prices the next quote by itself, which is the whole of what he asked for.
 *
 * Deliberately the existing importer rather than a second writer: it already
 * matches on SKU so a re-quote moves the number instead of doubling the
 * catalogue, already has the per-vendor ceiling, and already refuses a row
 * without a name or a usable price. A second path into the catalogue would be a
 * second set of those rules, and the one that drifted would be the one nobody
 * was watching.
 *
 * ONLY LINES WITH A SKU. Without one the importer cannot match a re-quote to the
 * row it wrote last time, so every vendor quote would add another near-duplicate
 * and the catalogue the next quote reads would fill with them. A line priced
 * onto this quote with no SKU still does its job here; it just does not claim to
 * be a catalogue entry.
 */
export function catalogueRows(accepted: MaterialCostProposal[]): CatalogueRow[] {
  const rows: CatalogueRow[] = [];
  accepted.forEach((p) => {
    const sku = text(p.sku, 60);
    if (!sku) return;
    rows.push({
      line: rows.length + 1,
      name: text(p.theirDescription, 200) || p.materialName,
      sku,
      unit: text(p.unit, 24) || "each",
      price: p.proposedUnitCost,
      category: "",
    });
  });
  return rows;
}
