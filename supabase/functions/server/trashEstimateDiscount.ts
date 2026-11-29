/**
 * What comes off a junk estimate, and what cannot.
 *
 * Eric: "lets make sure the pricer is linked to the customer portal then
 * checkout with all discounts."
 *
 * THE 5% WAS ADVERTISED AND NEVER APPLIED
 *
 * `signupOfferFor` is called in exactly one place — to put "Take 5% off with a
 * free account" on the screen. Nothing anywhere deducted it. Not when the
 * office schedules the job, not on an invoice, nowhere: searching for
 * `SIGNUP_DISCOUNT_PERCENT` outside its own file finds no caller. So the number
 * a customer was promised in order to open an account was never taken off the
 * price they were later asked to pay.
 *
 * WHY THIS USES `discounts.ts` RATHER THAN DOING ITS OWN SUM
 *
 * That file already decides money for this company and is already pinned by
 * tests: plan discount plus administrator grants, ADDITIVE, capped — "a 10%
 * plan discount and a 5% grant make 15%, which is what additional plainly
 * means" — and the cap exists because "three people each doing a reasonable
 * thing" can otherwise sell work below cost. A second opinion about what a
 * discount is would be the one that drifts, and it would drift on the half
 * nobody is watching.
 *
 * WHAT IS DISCOUNTABLE, WHICH IS THE WHOLE DIFFICULTY
 *
 * Eric's rule, stated in `discounts.ts`: "the discount only comes off labor,
 * not materials." A junk takeoff has six kinds of line and only two of them
 * are our own work:
 *
 *   labour      crew time loading and hauling        DISCOUNTABLE
 *   demolition  crew time tearing out                DISCOUNTABLE
 *   disposal    the landfill's charge, bought in     no
 *   trip        the dump fee — and that file is
 *               emphatic it is a fee and "never a
 *               gratuity", so it is bought in too    no
 *   surcharge   freon, mattress, tyre handling —
 *               someone else's price for taking it   no
 *   minimum     the top-up that reaches our floor.
 *               Discounting this is discounting the
 *               floor itself, which is the one thing
 *               a minimum charge exists to stop      no
 *
 * Giving a percentage off a dump fee means paying the landfill out of our own
 * pocket for the privilege of a discount, which is not a discount, it is a
 * loss. The `minimum` exclusion is the subtle one and is deliberate: without
 * it, a 20% discount on a job already at the floor would take it below.
 *
 * Pure. No storage, no clock — `now` is passed to `resolveDiscount` by the
 * caller — so every rule here is asserted in `tests/trashEstimateDiscount.test.ts`.
 */

import {
  labourDiscountAmount, type DiscountComponent, type ResolvedDiscount,
} from './discounts.ts';
import { SIGNUP_DISCOUNT_PERCENT } from './signupIncentive.ts';
import type { LineKind } from './trashTakeoff.ts';

/** The line kinds that are our own work, and so can carry a discount. */
export const DISCOUNTABLE_KINDS: LineKind[] = ['labour', 'demolition'];

/** Just enough of a takeoff line for this to do its job. */
export interface PricedLine {
  kind: LineKind;
  cost: number;
  label?: string;
}

export interface EstimateDiscount {
  /** The part of the price a discount may come off. */
  discountableBase: number;
  /** Everything bought in, which a discount may not touch. */
  passThrough: number;
  /** The percentage actually applied, after the cap. */
  percent: number;
  /** Money off, rounded to the cent. */
  amountOff: number;
  /** What the customer pays. */
  total: number;
  /** What it was before the discount, for showing both. */
  totalBeforeDiscount: number;
  /** True when the sources added to more than the cap allowed. */
  capped: boolean;
  /** Where each percentage point came from, for the customer and the audit. */
  components: DiscountComponent[];
}

const round2 = (n: number) => Math.round(n * 100) / 100;

const num = (v: unknown): number => {
  const n = Number(v);
  return Number.isFinite(n) ? n : 0;
};

/** The part of a takeoff a discount may come off. */
export function discountableBase(lines: PricedLine[] | null | undefined): number {
  const rows = Array.isArray(lines) ? lines : [];
  return round2(rows
    .filter((l) => l && DISCOUNTABLE_KINDS.includes(l.kind))
    .reduce((sum, l) => sum + num(l.cost), 0));
}

/** Everything else: the landfill, the dump fee, the handling, the floor. */
export function passThroughTotal(lines: PricedLine[] | null | undefined): number {
  const rows = Array.isArray(lines) ? lines : [];
  return round2(rows
    .filter((l) => l && !DISCOUNTABLE_KINDS.includes(l.kind))
    .reduce((sum, l) => sum + num(l.cost), 0));
}

/**
 * The signup offer as a real discount source.
 *
 * It was a label; this makes it a component the same resolver handles, so it
 * stacks and gets capped with everything else rather than being a second kind
 * of discount applied in a second way.
 *
 * Modelled as a `grant` because that is what it is — something the company
 * decided to give, not something a paid plan includes. `DiscountComponent`
 * types `source` as plan or grant and this is plainly the latter.
 */
export function signupComponent(): DiscountComponent {
  return {
    source: 'grant',
    percent: SIGNUP_DISCOUNT_PERCENT,
    why: `${SIGNUP_DISCOUNT_PERCENT}% off for opening a free account`,
    grantId: 'signup-incentive',
  };
}

/**
 * Apply a resolved discount to a junk takeoff.
 *
 * `resolved` comes from `discounts.resolveDiscount`, which owns the stacking
 * and the cap. This owns only what the percentage comes off — and gets that
 * from the line kinds rather than from the total, which is the difference
 * between a discount and a loss.
 */
export function applyEstimateDiscount(
  lines: PricedLine[] | null | undefined,
  resolved: ResolvedDiscount | null | undefined,
): EstimateDiscount {
  const base = discountableBase(lines);
  const passThrough = passThroughTotal(lines);
  const before = round2(base + passThrough);

  const percent = Math.max(0, num(resolved?.percent));
  const amountOff = labourDiscountAmount(base, percent);

  return {
    discountableBase: base,
    passThrough,
    percent,
    amountOff,
    totalBeforeDiscount: before,
    /*
     * Never below the pass-through. The discount is computed off the
     * discountable base alone, so this cannot go negative by arithmetic — but
     * it is clamped anyway, because a bill that asks for less than the landfill
     * charged is the failure this file exists to prevent and it should not
     * depend on nobody ever changing the line above.
     */
    total: round2(Math.max(passThrough, before - amountOff)),
    capped: Boolean(resolved?.capped),
    components: Array.isArray(resolved?.components) ? resolved!.components : [],
  };
}
