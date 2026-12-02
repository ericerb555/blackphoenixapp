/**
 * D2: two stores disagreed about who is subscribed.
 *
 * `tasks/subscriptions-audit-2026-11-30.md`, D2 — *"every screen can be right
 * and still disagree"*:
 *
 *   - `/plan-checkout` → the webhook writes **`feature_grant:{email}`**
 *   - `/subscriptions/checkout` → writes **`subscription:{id}`**
 *
 * `GET /subscriptions` read the second. Entitlements, limits, the portal freeze
 * and `holdsOnCallFeature` all read the first. So the subscriptions screen
 * showed two closed demo rows and the one real subscriber on the platform
 * appeared nowhere on it.
 *
 * THE LIVE SHAPES, read on 2026-12-01 and used as the fixtures below:
 *
 *   eleven `feature_grant:` rows — ten of them hand-placed trials carrying
 *   `level`, `trialStart/End`, `trialMonths`, `grantedBy`; one carrying
 *   `tierId`, `stripeSubscriptionId`, `stripeCustomerId`, `subscribedAt`
 *   two `subscription:` rows, both with a `demoNote`
 *
 * WHAT THESE TESTS HOLD
 *
 *   1. every kind of row appears, and says which kind it is
 *   2. only a billed subscription counts as revenue
 *   3. an unknown price is never reported as free
 *   4. a trial is never reported as a subscriber
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import {
  grantRow,
  isStripeBacked,
  isTrialGrant,
  oneOffRow,
  subscriptionRows,
  subscriptionTotals,
  tierAmount,
} from '../supabase/functions/server/subscriptionsView.ts';

const root = join(import.meta.dirname, '..');
const read = (p: string) => readFileSync(join(root, p), 'utf8').split('\r\n').join('\n');

/* The three shapes the live store actually holds. */
const paying = {
  email: 'ericerb555@proton.me',
  portalType: 'customer',
  status: 'active',
  tierId: 'customer-pro',
  stripeSubscriptionId: 'sub_1UIHfnEufRAAXCAlF3nKpnSt',
  stripeCustomerId: 'cus_x',
  subscribedAt: '2026-09-21T00:00:00Z',
};
const tier = { id: 'customer-pro', name: 'Customer Pro', priceCents: 2900, interval: 'monthly' };
const trial = {
  email: 'sherry_ducharme@yahoo.com',
  portalType: 'customer',
  status: 'active',
  level: 'pro',
  grantedBy: 'ericerb555@proton.me',
  trialStart: '2026-11-01T00:00:00Z',
  trialEnd: '2027-02-01T00:00:00Z',
  trialMonths: 3,
  createdAt: '2026-11-01T00:00:00Z',
};
const demo = {
  id: 'SUB-3bffb2c1-8280-4f50-a7da-ba67dbdd2ade',
  type: 'customer',
  stakeholderName: 'Demo Customer',
  stakeholderEmail: 'demo@example.com',
  plan: 'premium',
  status: 'cancelled',
  amount: 49,
  billingCycle: 'monthly',
  autoRenew: true,
  renewalDate: '2026-12-30T00:00:00Z',
  demoNote: 'Seeded for the hub demo',
  closedAt: '2026-11-30T00:00:00Z',
};

/* ── telling them apart ──────────────────────────────────────────────────── */

test('a Stripe subscription, a trial and a grant are three different things', () => {
  assert.equal(isStripeBacked(paying), true);
  assert.equal(isTrialGrant(paying), false, 'a paying subscriber is not a trial');
  assert.equal(isStripeBacked(trial), false);
  assert.equal(isTrialGrant(trial), true);
  /* No Stripe and no trial window: somebody simply granted access. */
  assert.equal(isTrialGrant({ email: 'x@y.com', level: 'pro' }), false);
  assert.equal(grantRow({ email: 'x@y.com', level: 'pro' }).source, 'granted');
});

test('the real subscriber appears, with the tier name and price', () => {
  const row = grantRow(paying, tier);
  assert.equal(row.source, 'stripe');
  assert.equal(row.stakeholderEmail, 'ericerb555@proton.me');
  assert.equal(row.plan, 'Customer Pro');
  assert.equal(row.amount, 29);
  assert.equal(row.autoRenew, true);
  assert.equal(row.stripeSubscriptionId, 'sub_1UIHfnEufRAAXCAlF3nKpnSt');
  assert.match(row.sourceNote, /access is decided from/);
});

test('a cancellation already asked for shows as not renewing', () => {
  const row = grantRow({ ...paying, cancelAtPeriodEnd: true, accessEndsAt: '2026-12-21T00:00:00Z' }, tier);
  assert.equal(row.autoRenew, false);
  assert.equal(row.cancelAtPeriodEnd, true);
  assert.equal(row.renewalDate, '2026-12-21T00:00:00Z');
});

test('arrears are carried through, not flattened to active', () => {
  /* `membershipFromGrant` resolves an owing account to past_due and never
     counts it as money. The list has to agree with that. */
  const row = grantRow({ ...paying, pastDueSince: '2026-11-20T00:00:00Z' }, tier);
  assert.equal(row.status, 'past_due');
});

test('a trial says it is a trial, has no amount, and ends', () => {
  const row = grantRow(trial, null);
  assert.equal(row.source, 'trial');
  assert.equal(row.amount, null, 'a trial is not revenue and must not carry a figure');
  assert.equal(row.autoRenew, false);
  assert.equal(row.renewalDate, '2027-02-01T00:00:00Z');
  assert.match(row.sourceNote, /No card, no billing/);
});

test('a legacy record is a single payment, whatever it used to claim', () => {
  const row = oneOffRow(demo);
  assert.equal(row.source, 'one-off');
  assert.equal(row.autoRenew, false, 'the record says autoRenew: true and nothing ever renewed it');
  assert.match(row.sourceNote, /Demo record, not a sale/);
  /* The old renewalDate is shown as the period end, not as a renewal. */
  assert.equal(row.renewalDate, '2026-12-30T00:00:00Z');
});

test('coversUntil wins over renewalDate on a record written after D1', () => {
  const row = oneOffRow({ ...demo, coversUntil: '2027-01-05T00:00:00Z', demoNote: undefined });
  assert.equal(row.renewalDate, '2027-01-05T00:00:00Z');
  assert.match(row.sourceNote, /Nothing renews it/);
});

/* ── an unknown price is not a free one ──────────────────────────────────── */

test('a tier that cannot be found leaves the amount unknown', () => {
  assert.equal(tierAmount(null), null);
  assert.equal(tierAmount({ priceCents: 0 }), null);
  assert.equal(grantRow(paying, null).amount, null, 'zero here would read as a free subscription');
});

test('and the monthly total refuses to be stated when one price is missing', () => {
  const rows = subscriptionRows([paying, { ...paying, email: 'other@x.com' }], [], (g) => (
    g.email === 'other@x.com' ? null : tier
  ));
  const totals = subscriptionTotals(rows);
  assert.equal(totals.live, 2);
  assert.equal(
    totals.monthlyRecurring,
    null,
    'a total that silently omits a subscription is worse than no total',
  );
});

/* ── the whole list ─────────────────────────────────────────────────────── */

test('everybody is on the list, billed first', () => {
  const rows = subscriptionRows([trial, paying], [demo], (g) => (g.tierId ? tier : null));
  assert.deepEqual(rows.map((r) => r.source), ['stripe', 'trial', 'one-off']);
  assert.equal(rows.length, 3);
  /* Ids cannot collide between the two stores. */
  assert.equal(new Set(rows.map((r) => r.id)).size, 3);
  assert.match(rows[0].id, /^GRANT-/);
});

test('the totals count the one real subscriber and nothing else as revenue', () => {
  const rows = subscriptionRows([trial, paying], [demo], (g) => (g.tierId ? tier : null));
  const totals = subscriptionTotals(rows);
  assert.equal(totals.billed, 1);
  assert.equal(totals.live, 1);
  assert.equal(totals.trials, 1);
  assert.equal(totals.oneOff, 1);
  assert.equal(totals.monthlyRecurring, 29);
});

test('a grant with no email is not a row at all', () => {
  assert.equal(subscriptionRows([{ status: 'active' }], []).length, 0);
  assert.equal(subscriptionRows([], [{ amount: 10 }]).length, 0, 'a record with no id cannot be addressed');
});

/* ── the wiring ──────────────────────────────────────────────────────────── */

test('the route reads both stores, and only the caller own rows for a customer', () => {
  const server = read('supabase/functions/server/index.tsx');
  const route = server.slice(
    server.indexOf("app.get('/make-server-3eae23a6/subscriptions'"),
    server.indexOf("app.post('/make-server-3eae23a6/subscriptions/:id/checkout'"),
  );
  assert.match(route, /kv\.getByPrefix\('feature_grant:'\)/);
  assert.match(route, /kv\.getByPrefix\('subscription:'\)/);
  assert.match(route, /subscriptionRows\(/);
  assert.match(route, /subscriptionTotals\(rows\)/);
  /* A customer sees their own and nobody else's, from both stores. */
  assert.match(route, /admin \|\| String\(g\?\.email \|\| ''\)\.toLowerCase\(\) === mine/);
  assert.match(route, /admin \|\| ownsSubscription\(r, user\.email\)/);
  /* The tier is read once per tier, not once per row. */
  assert.match(route, /if \(!g\?\.tierId \|\| tiers\.has\(key\)\) continue;/);
});

test('the hub counts only billed rows as revenue', () => {
  const hubFile = read('src/app/pages/SubscriptionHub.tsx');
  assert.match(hubFile, /const billed = subscriptions\.filter/);
  assert.match(hubFile, /\(s\.source \|\| 'one-off'\) === 'stripe'/);
  assert.ok(
    !/subscriptions\.reduce\(\(sum, sub\) => sum \+ sub\.amount, 0\)/.test(hubFile),
    'the screen is still summing trials and one-off payments as revenue',
  );
  /* And it never prints a null price as a number. */
  assert.match(hubFile, /price not recorded/);
  assert.match(hubFile, /sub\.amount === null \? '—'/);
});

test('the data layer no longer turns an unknown price into zero', () => {
  const dataFile = read('src/app/lib/supabase-data.ts');
  assert.ok(
    !/amount: Number\(record\.amount \?\? record\.monthlyTotal \?\? 0\)/.test(dataFile),
    'null is still being coerced to 0, which reads as free',
  );
  assert.match(dataFile, /amount: number \| null/);
  assert.match(dataFile, /source\?: 'stripe' \| 'trial' \| 'granted' \| 'one-off'/);
});
