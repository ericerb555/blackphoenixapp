/**
 * D6: the orphan maintenance webhook, and the two behaviours it was hiding.
 *
 * `tasks/subscriptions-audit-2026-11-30.md`, D6: *"`POST
 * /maintenance-plans/webhook` exists in `index.tsx` and nothing forwards to
 * it… The orphan is a trap rather than a live fault… Delete it."*
 *
 * It was a trap — Stripe delivers to the `stripe-webhooks` function, which is
 * where the signing secrets live, and `handlePlanEvent` there claims events by
 * `metadata.plan_id`, which the maintenance subscribe route stamps.
 *
 * BUT IT WAS NOT ONLY A TRAP. Read against the live handler, the dead route
 * carried two behaviours the live one never had:
 *
 *   • `invoice.payment_failed` → stamp `pastDueSince` on `feature_grant:{email}`
 *   • `invoice.payment_succeeded` → clear it
 *
 * That field is what `accountStanding.ts` measures the fifteen-day portal
 * freeze from, read by exact key on every request. `handlePortalPlanEvent`
 * does this for portal tier subscriptions, but it only claims events carrying
 * `bp_tier_id` — a maintenance subscription carries `plan_id`. So a
 * maintenance customer whose card failed was never frozen, and one who paid
 * their way out was never let back out.
 *
 * These tests hold both halves: the trap is gone, and what it carried is not.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

const root = join(import.meta.dirname, '..');
const read = (p: string) => readFileSync(join(root, p), 'utf8').split('\r\n').join('\n');
const strip = (c: string) => c.replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '');

const server = read('supabase/functions/server/index.tsx');
const hooks = read('supabase/functions/stripe-webhooks/index.ts');
const code = strip(hooks);
const planEvent = code.slice(
  code.indexOf('async function handlePlanEvent('),
  code.indexOf('Deno.serve('),
);

/* ── the trap is gone ────────────────────────────────────────────────────── */

test('there is no second maintenance webhook route to mistake for the receiver', () => {
  assert.ok(
    !/app\.post\([^)]*maintenance-plans\/webhook/.test(server),
    'the orphan route is still registered',
  );
  /* Deleted, and the spot says where the real one is — a silent deletion
     invites somebody to add it back. */
  assert.match(server, /THE MAINTENANCE PLAN WEBHOOK IS NOT HERE/);
  assert.match(server, /handlePlanEvent/);
});

test('the live handler is still the one that claims maintenance events', () => {
  assert.match(planEvent, /const planId = String\(object\?\.metadata\?\.plan_id \|\| ''\);/);
  /* And the subscribe route stamps the metadata it claims on. */
  assert.match(server, /plan_id/);
});

/* ── and what it carried is not ──────────────────────────────────────────── */

test('arrears reach the account, which is what the freeze reads', () => {
  assert.match(code, /async function mirrorPlanArrears\(/, 'the behaviour was lost with the route');
  assert.match(code, /feature_grant:\$\{owner\}/);
  assert.match(code, /pastDueSince: grant\.pastDueSince \|\| now/,
    'the arrears date must be stamped once, not pushed back on every retry');
  assert.match(code, /lastSubscriptionStatus: "past_due"/);
});

test('paying clears the arrears, and with them the freeze', () => {
  const clearing = code.slice(code.indexOf('if (grant.pastDueSince'), code.indexOf('async function handlePlanEvent('));
  assert.match(clearing, /pastDueSince: undefined/);
  assert.match(clearing, /lastSubscriptionStatus: "active"/);
});

test('both branches call it, in the right direction', () => {
  const renewed = planEvent.slice(planEvent.indexOf("case 'invoice.payment_succeeded'"), planEvent.indexOf("case 'invoice.payment_failed'"));
  const failed = planEvent.slice(planEvent.indexOf("case 'invoice.payment_failed'"), planEvent.indexOf("case 'customer.subscription.deleted'"));
  assert.match(renewed, /mirrorPlanArrears\(plan, "active", now\)/);
  assert.match(failed, /mirrorPlanArrears\(plan, "past_due", now\)/);
  /* The plan is still written first: the account mirror is a consequence of
     the plan's state, never a substitute for recording it. */
  assert.ok(
    failed.indexOf('kvSet(`plan:') < failed.indexOf('mirrorPlanArrears'),
    'the account is flagged before the plan is recorded',
  );
});

test('an account with no grant is not given one by falling behind', () => {
  /*
   * A maintenance customer may hold no portal entitlement at all. Creating a
   * grant row carrying nothing but a debt would put a record every limit and
   * cohort query reads into the ledger for somebody who never bought access.
   */
  assert.match(code, /const grant = await kvGet\(key\);\s*if \(!grant\) return "";/);
});

test('a failed payment still does not cancel the plan', () => {
  /* Stripe retries for days; cutting service off on the first miss loses
     customers whose card simply expired. Unchanged by this work. */
  const failed = planEvent.slice(planEvent.indexOf("case 'invoice.payment_failed'"), planEvent.indexOf("case 'customer.subscription.deleted'"));
  assert.match(failed, /status: 'past_due'/);
  assert.ok(!/status: 'cancelled'/.test(failed));
});

test('the response says what it did to the account, not just to the plan', () => {
  /* So a delivery that flagged nobody is distinguishable in the log from one
     that froze somebody's portal. */
  assert.match(planEvent, /accountFlagged: owing \|\| undefined/);
  assert.match(planEvent, /arrearsCleared: letOut \|\| undefined/);
});
