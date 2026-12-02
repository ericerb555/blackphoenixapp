/**
 * D1: the route that billed once and told the record it would renew.
 *
 * `tasks/subscriptions-audit-2026-11-30.md`, D1 — *"a customer pays for a
 * subscription they do not have"*:
 *
 *   > `/subscriptions/checkout` charges a one-off amount from the
 *   > `PORTAL_UPGRADE_PRICES` table and writes a `subscription:` record. It
 *   > runs `mode: 'payment'`, so it bills ONCE. The `renewalDate` it stores and
 *   > the `autoRenew: true` it sets are not acted on by anything.
 *
 * And the customer portal posted `{plan:'premium', amount:49}` at it against a
 * special case in the route — a price in no catalogue and no price map, which
 * has customer pro at 29 and customer premium at 79. The modal around that
 * button advertised "$49/month", "Save 20% with annual billing" and "14-day
 * free trial • No credit card required", then took $49 once, with a card,
 * immediately. Four claims, four of them untrue.
 *
 * THE REVERSE FAILURE IS THE WORSE ONE and is why this could not wait for a
 * pricing decision: if somebody wires a renewal job to these records, it starts
 * billing cards that were charged once, months ago, with no mandate.
 *
 * WHAT THESE TESTS HOLD
 *
 *   1. the $49 plan cannot be charged at all
 *   2. a real catalogue subscription cannot be sold as a single payment
 *   3. the record a single payment writes says that is what it is
 *   4. nothing on the customer's screen claims a trial, an annual saving, or a
 *      month it does not deliver
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { PORTAL_UPGRADE_PRICES } from '../supabase/functions/server/portalUpgradePrices.ts';

const root = join(import.meta.dirname, '..');
const read = (p: string) => readFileSync(join(root, p), 'utf8').split('\r\n').join('\n');
const strip = (c: string) => c.replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '');

const server = read('supabase/functions/server/index.tsx');
const checkout = strip(server.slice(
  server.indexOf("app.post('/make-server-3eae23a6/subscriptions/checkout'"),
  server.indexOf("app.get('/make-server-3eae23a6/subscriptions'"),
));

/* ── the fabricated plan ─────────────────────────────────────────────────── */

test('$49 premium was never a plan this platform sells', () => {
  /* The fact the fix rests on: it is in neither price source. */
  assert.equal(PORTAL_UPGRADE_PRICES['customer:premium'], undefined);
  assert.equal(PORTAL_UPGRADE_PRICES['customer:customer premium'], 79);
  assert.equal(PORTAL_UPGRADE_PRICES['customer:customer pro'], 29);
});

test('and it can no longer be charged', () => {
  assert.ok(checkout.length > 500, 'the route is not there');
  /* The special case is gone: no defaulting to premium, no defaulting to 49. */
  assert.ok(!/plan \|\| 'premium'/.test(checkout), "the plan still defaults to 'premium'");
  assert.ok(!/body\.amount \?\? 49/.test(checkout), 'the amount still defaults to 49');
  assert.ok(
    !/plan !== 'premium' \|\| amount !== 49/.test(checkout),
    'the premium/49 fallback is still letting that sale through',
  );
  /* A price now has to exist outside the request, and `type` is how it is found. */
  assert.match(checkout, /const catalogAmount = requestedType \? PORTAL_UPGRADE_PRICES/);
  assert.match(checkout, /catalogAmount === undefined \|\| money\(catalogAmount\) !== amount/);
  assert.match(checkout, /not one this platform sells/);
  assert.match(checkout, /nothing has been charged/, 'a refusal must say the card was not touched');
});

test('a real subscription cannot be sold here as a single payment', () => {
  assert.match(checkout, /plan_tier:\$\{requestedType\}:\$\{plan\.toLowerCase\(\)\}/);
  assert.match(checkout, /isPurchasable\(asTier, 'live'\) \|\| isPurchasable\(asTier, 'test'\)/,
    'a tier purchasable in one Stripe mode and not the other is still a tier');
  assert.match(checkout, /useInstead: '\/plan-checkout'/);
  assert.match(checkout, /\}, 409\)/);
});

/* ── what the record says ────────────────────────────────────────────────── */

test('the record calls itself a single payment', () => {
  assert.match(checkout, /oneOff: true/);
  assert.match(checkout, /recurs: false/);
  assert.match(checkout, /autoRenew: false/);
  assert.match(checkout, /renewsHow:/, 'nothing tells a reader what happens next');
});

test('coversUntil replaces renewalDate, because one is a fact', () => {
  assert.match(checkout, /coversUntil: new Date\(/);
  assert.ok(
    !/renewalDate:/.test(checkout),
    'a renewal date on a record nothing renews is the whole defect',
  );
});

test('still Stripe payment mode, and now honestly labelled', () => {
  /* It was never a subscription in Stripe. That is not the bug; claiming
     otherwise was. */
  assert.match(checkout, /mode: 'payment'/);
  assert.match(checkout, /single payment/);
});

test('the log says what was sold, so the office can tell them apart later', () => {
  assert.match(checkout, /one-off, does not renew/);
});

/* ── and the screens ─────────────────────────────────────────────────────── */

test('the customer portal asks for the real tier, through the recurring route', () => {
  const portal = strip(read('src/app/components/portals/CustomerPortalView.tsx'));
  assert.ok(
    !/plan: 'premium', amount: 49/.test(portal),
    'the portal still posts the fabricated plan',
  );
  assert.match(portal, /me\/upgrade-options/, 'the portal never asks what is for sale');
  assert.match(portal, /r\?\.source === 'catalogue'/,
    'a legacy price-map row is a single payment and must not be sold as a subscription');
  assert.match(portal, /plan-checkout/, 'the subscription is not bought through the recurring route');
  assert.match(portal, /no customer plan on sale yet/);
});

test('the modal claims no trial, no annual saving, and no month it cannot deliver', () => {
  const modal = strip(read('src/app/components/CustomerSubscriptionSelectionModal.tsx'));
  assert.ok(!/14-day free trial/.test(modal), 'there is no trial');
  assert.ok(!/No credit card required/.test(modal), 'a card is required at checkout');
  assert.ok(!/Save 20% with annual billing/.test(modal), 'there is no annual option to save on');
  assert.ok(!/\$49/.test(modal), 'the hardcoded price is still on the card');
  /* What it shows instead comes from the server, and says so when there is
     nothing to sell. */
  assert.match(modal, /Not on sale yet/);
  assert.match(modal, /paidPlan!\.amount/);
  assert.match(modal, /disabled=\{!onSale\}/, 'the button still works with nothing behind it');
});

test('the other upgrade modal says at the point of sale that it does not recur', () => {
  /*
   * Its ladders are hardcoded and sold through the same payment-mode route.
   * D4 is what removes them; until then the customer is told.
   */
  const upgrade = read('src/app/components/portals/PortalUpgradeModal.tsx');
  assert.match(upgrade, /single payments covering one period/);
  assert.match(upgrade, /not an automatic subscription/);
});
