/**
 * The route that told the only paying subscriber they had no plan.
 *
 * WHAT WAS WRONG — found in production data, 2026-12-05
 *
 * `/me/entitlements` did its own trial arithmetic instead of calling
 * `resolveEntitlement`, so there were two answers to one question and they
 * disagreed in the direction that costs money.
 *
 * A PAID grant carries `tierId` and `stripeSubscriptionId` and no trial dates.
 * The route read `new Date(grant.trialEnd).getTime()` — `NaN` — compared
 * `nowMs < NaN`, got false, and returned `level: 'standard', needsPlan: true`.
 * The live vendor on tier `stocked` was being shown "choose a plan".
 *
 * Its escape hatch could not fire either: `hasPlan` read
 * `subscription:<email>`, but that prefix is keyed by SUBSCRIPTION ID — it is
 * what `hour-transfers.tsx` and `condo-associations.tsx` write, and
 * `planTier.ts` says as much. Both production rows are `subscription:SUB-…`.
 * A constant false dressed as a check, which is why nothing caught the first
 * bug.
 *
 * And `grant.status` was ignored, so a cancelled grant with a future trial end
 * still read as a live trial.
 *
 * THE CLIENT HALF
 *
 * `FeatureGate` — live on the landlord portal's Market Rent Finder, Tenant
 * Sub-Portals and Document Vault — unlocked on `level === 'full'`. `full` is
 * the TRIAL's level; a subscriber's level is their tier id. So converting from
 * trial to paid would have blurred all three behind "requires a plan" on the
 * day they started paying — paying making somebody worse off, which is the
 * one thing `holdsAddOn`'s own comment says must never happen.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import {
  resolveEntitlement, heldAddOnIds, paysForAddOn, holdsAddOn,
  FREE_LEVEL, ON_CALL_ADD_ON_ID,
} from '../supabase/functions/server/planTier.ts';

const root = join(import.meta.dirname, '..');
const read = (p: string) => readFileSync(join(root, p), 'utf8');

/** The live vendor's grant shape, as production actually holds it. */
const PAYING = {
  email: 'vendor@example.com',
  status: 'active',
  tierId: 'stocked',
  portalType: 'vendor',
  stripeSubscriptionId: 'sub_live_123',
  // No trialStart, no trialEnd, no level — this is what a converted account looks like.
};

/** And a trialist's, which is what the other ten rows look like. */
const TRIALIST = {
  email: 'trial@example.com',
  status: 'active',
  level: 'full',
  portalType: 'customer',
  trialStart: '2026-08-03T14:22:39.494Z',
  trialEnd: '2027-01-30T14:22:41.935Z',
  trialMonths: 6,
};

/* ── what the route must now compute ─────────────────────────────────────── */

test('a paid grant with no trial dates is a subscription, not a lapse', () => {
  const ent = resolveEntitlement(PAYING);
  assert.equal(ent.source, 'subscription');
  assert.equal(ent.level, 'stocked');
  assert.equal(ent.inTrial, false);
  /* needsPlan is `source === 'free'`, so this account is no longer told to buy
     the plan it is already paying for. */
  assert.notEqual(ent.source, 'free');
});

test('a running trial is a trial, and dates the end', () => {
  const ent = resolveEntitlement(TRIALIST, new Date('2026-12-05T00:00:00Z'));
  assert.equal(ent.source, 'trial');
  assert.equal(ent.inTrial, true);
  assert.equal(ent.trialEndsAt, new Date(TRIALIST.trialEnd).toISOString());
});

test('the same trial after its end date is free, and nothing else changed', () => {
  const ent = resolveEntitlement(TRIALIST, new Date('2027-02-01T00:00:00Z'));
  assert.equal(ent.source, 'free');
  assert.equal(ent.level, FREE_LEVEL);
  assert.equal(ent.inTrial, false);
});

test('a cancelled grant is free however its trial dates read', () => {
  /* The case the old arithmetic missed entirely: it never looked at status. */
  const ent = resolveEntitlement({ ...TRIALIST, status: 'cancelled' }, new Date('2026-12-05T00:00:00Z'));
  assert.equal(ent.source, 'free');
});

test('no grant at all is free, not a plan', () => {
  assert.equal(resolveEntitlement(null).source, 'free');
  assert.equal(resolveEntitlement(undefined).source, 'free');
});

/* ── the add-on arrays the route returns ─────────────────────────────────── */

test('a trialist holds extras but owns none — both arrays are needed', () => {
  const tier = { includedAddOns: [] as string[] };
  /* Eric's rule: every add-on is in the trial, and they add up only if kept.
     So "what you hold" and "what you own" are different questions, and a
     conversion screen has to show both. */
  assert.equal(holdsAddOn('extra-hours', TRIALIST, tier), true);
  assert.equal(paysForAddOn('extra-hours', TRIALIST, tier), false);
  assert.deepEqual(heldAddOnIds(TRIALIST, tier), [],
    'nothing is written onto a trial grant, or conversion would bill for it');
});

test('on-call is the exclusion, and it is not an accident', () => {
  /* Eric's decision: the cost is people, not compute, and emergency cover is a
     promise you cannot withdraw silently on a date nobody was watching. */
  assert.equal(holdsAddOn(ON_CALL_ADD_ON_ID, TRIALIST, null), false);
});

test("a subscriber owns what the tier includes, not just what they bought", () => {
  const tier = { includedAddOns: ['reserve-study'] };
  const grant = { ...PAYING, addOnIds: ['extra-hours'] };
  assert.deepEqual(heldAddOnIds(grant, tier).sort(), ['extra-hours', 'reserve-study']);
  assert.equal(paysForAddOn('reserve-study', grant, tier), true,
    'included in the dearest tier still counts as paid for');
  assert.equal(paysForAddOn('extra-hours', grant, tier), true);
});

test('a lapsed trialist owns nothing, which is the whole of the rule', () => {
  const lapsed = { ...TRIALIST, trialEnd: '2026-01-01T00:00:00Z' };
  assert.equal(holdsAddOn('extra-hours', lapsed, null), false);
  assert.equal(paysForAddOn('extra-hours', lapsed, null), false);
});

/* ── the route itself, read as text ──────────────────────────────────────── */

const serverSource = read('supabase/functions/server/index.tsx');
const route = serverSource.slice(
  serverSource.indexOf("app.get('/make-server-3eae23a6/me/entitlements'"),
  serverSource.indexOf("app.post('/make-server-3eae23a6/me/trial/start'"),
);

test('the route was found, or every assertion below is vacuous', () => {
  assert.ok(route.length > 500, `only matched ${route.length} chars`);
});

test('it asks resolveEntitlement rather than doing the arithmetic again', () => {
  assert.match(route, /resolveEntitlement\(grant\)/);
  assert.ok(
    !/new Date\(grant\.trialEnd\)/.test(route),
    'the route is dating the trial itself again',
  );
  assert.ok(
    !/nowMs < end/.test(route),
    'the route is comparing the trial clock itself again',
  );
});

test('the dead subscription:<email> lookup is gone', () => {
  assert.ok(
    !/subscription:\$\{email\}/.test(route),
    'that prefix is keyed by subscription id — the lookup can never match',
  );
});

test('it reports the resolved source, and both add-on sets', () => {
  assert.match(route, /source: ent\.source/);
  assert.match(route, /needsPlan = ent\.source === 'free'/);
  assert.match(route, /addOnIds,/);
  assert.match(route, /paidAddOnIds,/);
});

test('the tier is read alongside the grant, or included extras vanish', () => {
  assert.match(route, /plan_tier:\$\{grant\.portalType\}:\$\{grant\.tierId\}/);
});

/* ── the client gates ────────────────────────────────────────────────────── */

test('FeatureGate unlocks on needsPlan, never on level === full', () => {
  const banner = read('src/app/components/portals/PortalTrialBanner.tsx');
  const gate = banner.slice(banner.indexOf('export function FeatureGate'));
  assert.match(gate, /entitlements\.admin \|\| !entitlements\.needsPlan/);
  assert.ok(
    !/entitlements\.level === 'full'/.test(gate),
    'a paying subscriber is locked out of what they just bought again',
  );
});

test("the level type is no longer a two-value union it cannot honour", () => {
  const banner = read('src/app/components/portals/PortalTrialBanner.tsx');
  assert.ok(
    !/level: 'full' \| 'standard';/.test(banner),
    "a subscriber's level is their tier id, so the union was always a lie",
  );
});
