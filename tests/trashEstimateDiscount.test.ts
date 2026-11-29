/**
 * What comes off a junk estimate, and what must not.
 *
 * Eric: "lets make sure the pricer is linked to the customer portal then
 * checkout with all discounts."
 *
 * The 5% was advertised and never applied — `signupOfferFor` is called once,
 * to put "Take 5% off with a free account" on the screen, and nothing deducted
 * it anywhere. These pin the arithmetic that fixes that, and the rule underneath
 * it is Eric's own, stated in `discounts.ts`: "the discount only comes off
 * labor, not materials."
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  applyEstimateDiscount, discountableBase, passThroughTotal, signupComponent,
  DISCOUNTABLE_KINDS,
} from '../supabase/functions/server/trashEstimateDiscount.ts';
import {
  resolveDiscount, QUOTE_DISCOUNT_CAP_PERCENT,
} from '../supabase/functions/server/discounts.ts';
import { SIGNUP_DISCOUNT_PERCENT } from '../supabase/functions/server/signupIncentive.ts';

const NOW = new Date('2026-11-29T12:00:00Z');

/** A garage clear-out: our crew, the landfill, a freon fee and the floor. */
const lines = () => [
  { kind: 'labour' as const, cost: 400, label: 'Load out and haul' },
  { kind: 'demolition' as const, cost: 200, label: 'Tear out shelving' },
  { kind: 'disposal' as const, cost: 150, label: 'Landfill' },
  { kind: 'trip' as const, cost: 125, label: 'Dump fee' },
  { kind: 'surcharge' as const, cost: 40, label: 'Fridge (freon)' },
];

/** Mike, pricing a garage clear-out. */
const TARGET = { customerEmail: 'mike@example.com' };

const resolved = (percent: number) => resolveDiscount(percent, [], TARGET, NOW);

/* ── what may be discounted ──────────────────────────────────────────────── */

test('only our own work is discountable', () => {
  assert.deepEqual(DISCOUNTABLE_KINDS, ['labour', 'demolition']);
  assert.equal(discountableBase(lines()), 600);
  assert.equal(passThroughTotal(lines()), 315);
});

test('THE DUMP FEE IS NOT DISCOUNTABLE, because it is a fee and not our margin', () => {
  // `trashTakeoff` is emphatic that `trip` is a dump fee and "never a
  // gratuity". A percentage off it means paying the landfill out of our own
  // pocket for the privilege of giving a discount.
  const only = [{ kind: 'trip' as const, cost: 125 }];
  assert.equal(discountableBase(only), 0);
  const r = applyEstimateDiscount(only, resolved(20));
  assert.equal(r.amountOff, 0);
  assert.equal(r.total, 125);
});

test('a surcharge somebody else charges us is not discountable either', () => {
  const only = [{ kind: 'surcharge' as const, cost: 40 }];
  assert.equal(applyEstimateDiscount(only, resolved(20)).amountOff, 0);
});

test('THE MINIMUM CHARGE IS NOT DISCOUNTABLE, or the floor is not a floor', () => {
  // The `minimum` line is the top-up that reaches our floor. Discounting it
  // discounts the floor itself, which is the one thing a minimum exists to
  // stop — a 20% cut on a job already at the minimum would go below it.
  const atFloor = [
    { kind: 'labour' as const, cost: 50 },
    { kind: 'minimum' as const, cost: 75 },
  ];
  const r = applyEstimateDiscount(atFloor, resolved(20));
  assert.equal(r.discountableBase, 50);
  assert.equal(r.amountOff, 10);
  assert.equal(r.total, 115, 'the top-up survives the discount');
});

/* ── the arithmetic ─────────────────────────────────────────────────────── */

test('5% comes off the labour, not off the whole price', () => {
  const r = applyEstimateDiscount(lines(), resolved(SIGNUP_DISCOUNT_PERCENT));
  assert.equal(r.totalBeforeDiscount, 915);
  // 5% of 600, not of 915 — which would be 45.75 and would be coming out of
  // the landfill's money.
  assert.equal(r.amountOff, 30);
  assert.equal(r.total, 885);
});

test('nothing on offer takes nothing off', () => {
  const r = applyEstimateDiscount(lines(), resolved(0));
  assert.equal(r.percent, 0);
  assert.equal(r.amountOff, 0);
  assert.equal(r.total, r.totalBeforeDiscount);
});

test('the total never falls below what was bought in', () => {
  // Belt and braces: the discount is computed off the discountable base, so
  // arithmetic alone cannot go negative. The clamp is there so that stays true
  // if somebody later changes the base.
  const r = applyEstimateDiscount(lines(), { percent: 100, capped: false, requestedPercent: 100, components: [] });
  assert.ok(r.total >= r.passThrough, `${r.total} fell below ${r.passThrough}`);
  assert.equal(r.total, 315);
});

/* ── stacking, through the one engine that owns it ───────────────────────── */

test('the signup offer is a real component, not a label', () => {
  const c = signupComponent();
  assert.equal(c.percent, SIGNUP_DISCOUNT_PERCENT);
  assert.equal(c.source, 'grant');
  assert.match(c.why, /free account/);
});

test('a plan discount and the signup offer stack, as additive means', () => {
  // Eric: "a 10% plan discount and a 5% grant make 15%, which is what
  // additional plainly means."
  const r = resolveDiscount(10, [{
    id: 'signup-incentive', percent: SIGNUP_DISCOUNT_PERCENT, scope: 'customer', scopeId: 'mike@example.com',
  }] as any, TARGET, NOW);
  assert.equal(r.percent, 15);
  const applied = applyEstimateDiscount(lines(), r);
  assert.equal(applied.amountOff, 90, '15% of 600');
});

test('stacking is capped, and says it was', () => {
  const r = resolveDiscount(30, [{
    id: 'x', percent: 25, scope: 'customer', scopeId: 'mike@example.com',
  }] as any, TARGET, NOW);
  assert.equal(r.percent, QUOTE_DISCOUNT_CAP_PERCENT);
  const applied = applyEstimateDiscount(lines(), r);
  assert.equal(applied.capped, true);
  assert.equal(applied.amountOff, 120, '20% of 600, not 55% of it');
});

test('the components come through, so a price can say why', () => {
  const r = resolveDiscount(10, [{
    id: 'signup-incentive', percent: 5, scope: 'customer', scopeId: 'mike@example.com', reason: 'Opened an account',
  }] as any, TARGET, NOW);
  const applied = applyEstimateDiscount(lines(), r);
  assert.equal(applied.components.length, 2);
  assert.ok(applied.components.some((c) => c.source === 'plan'));
  assert.ok(applied.components.some((c) => c.grantId === 'signup-incentive'));
});

/* ── rubbish ─────────────────────────────────────────────────────────────── */

test('no lines is a zero estimate, not a crash', () => {
  for (const input of [[], null, undefined] as any[]) {
    const r = applyEstimateDiscount(input, resolved(5));
    assert.equal(r.total, 0);
    assert.equal(r.amountOff, 0);
  }
});

test('a line with a nonsense cost counts as nothing, not as NaN', () => {
  const r = applyEstimateDiscount(
    [{ kind: 'labour' as const, cost: Number('abc') }, { kind: 'labour' as const, cost: 100 }],
    resolved(10),
  );
  assert.equal(r.discountableBase, 100);
  assert.equal(r.amountOff, 10);
});

test('a missing resolution is no discount rather than a throw', () => {
  const r = applyEstimateDiscount(lines(), null);
  assert.equal(r.percent, 0);
  assert.equal(r.total, 915);
});
