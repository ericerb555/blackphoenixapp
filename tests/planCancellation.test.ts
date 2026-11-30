/**
 * Stopping a subscription, which until now nothing could do.
 *
 * Eric, 2026-11-30: *"fix the cancellation issue"*.
 *
 * WHAT THE ISSUE WAS — D3 of tasks/subscriptions-audit-2026-11-30.md
 *
 * There was no `cancel_at_period_end` anywhere in the server, no cancel route,
 * and the only control a subscriber had was `autoRenew` on a `subscription:`
 * record — a field nothing acts on, on a record nothing bills. Cancelling meant
 * Eric opening the Stripe dashboard. A customer who cannot stop a charge raises
 * a chargeback instead, and on a subscription that is the one Stripe is least
 * forgiving about.
 *
 * WHAT THESE TESTS HOLD IN PLACE
 *
 *   1. It cancels at the PERIOD END. Taking the money and withdrawing the
 *      service the same day is the complaint this route exists to prevent.
 *   2. The subscription comes off the caller's OWN grant. A body that could
 *      name one would let anybody cancel somebody else's plan.
 *   3. Stripe stays the truth. The route records the request and the date; the
 *      webhook writes the status when it actually lapses.
 *   4. The button is offered only where there is something to cancel, and
 *      pressing it twice does not double anything.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

const root = join(import.meta.dirname, '..');
const read = (p: string) => readFileSync(join(root, p), 'utf8').split('\r\n').join('\n');
const strip = (c: string) => c.replace(/\/\*[\s\S]*?\*\//g, '').replace(/\{\/\*[\s\S]*?\*\/\}/g, '').replace(/^\s*\/\/.*$/gm, '');

const server = strip(read('supabase/functions/server/index.tsx'));
/* The cancel route's body, bounded by the route that follows it. */
const cancelRoute = server.slice(
  server.indexOf("app.post('/make-server-3eae23a6/plan/cancel'"),
  server.indexOf("app.post('/make-server-3eae23a6/plan/resume'"),
);
const resumeRoute = server.slice(
  server.indexOf("app.post('/make-server-3eae23a6/plan/resume'"),
  server.indexOf("app.post('/make-server-3eae23a6/plan-add-on'"),
);

/* ── the routes exist at all ─────────────────────────────────────────────── */

test('a subscriber can stop their plan, and change their mind', () => {
  assert.ok(cancelRoute.length > 500, 'there is no cancel route');
  assert.ok(resumeRoute.length > 400, 'there is no resume route');
});

/* ── at the period end ───────────────────────────────────────────────────── */

test('it cancels at the end of what they paid for, not on the spot', () => {
  assert.match(
    cancelRoute,
    /cancel_at_period_end: 'true'/,
    'the cancel is immediate, so the money is kept and the service withdrawn',
  );
  assert.ok(
    !/stripeDelete\(/.test(cancelRoute),
    'deleting the subscription ends it immediately — that is a refund argument',
  );
  assert.match(cancelRoute, /current_period_end/, 'the end date is not read back from Stripe');
});

test('resume clears the pending cancellation rather than opening anything', () => {
  assert.match(resumeRoute, /cancel_at_period_end: 'false'/);
  assert.ok(!/checkout\/sessions|mode: 'subscription'/.test(resumeRoute), 'resume must not open a new subscription');
});

/* ── whose subscription ──────────────────────────────────────────────────── */

test('the subscription comes off the caller’s own grant, never the body', () => {
  assert.match(
    cancelRoute,
    /grant\?\.stripeSubscriptionId/,
    'the subscription id is taken from somewhere other than the grant',
  );
  assert.ok(
    !/body\?\.subscriptionId|body\?\.stripeSubscriptionId/.test(cancelRoute),
    'a subscription id from the body would let anybody cancel anybody',
  );
});

test('cancelling for somebody else is a staff action, and it is checked', () => {
  for (const route of [cancelRoute, resumeRoute]) {
    assert.match(route, /isAdminRequest\(c\)/, 'a posted email is honoured without an admin check');
    assert.match(route, /asked !== self/, 'the self case is not distinguished from the on-behalf case');
  }
});

/* ── Stripe stays the truth ──────────────────────────────────────────────── */

test('the route records the request and leaves the status to the webhook', () => {
  assert.match(cancelRoute, /cancelAtPeriodEnd: true/, 'the request is not recorded locally');
  assert.match(cancelRoute, /accessEndsAt: endsAt/, 'the date Stripe gave is not kept');
  assert.ok(
    !/status: 'cancelled'|status: 'canceled'/.test(cancelRoute),
    "writing the status here is this server's opinion of Stripe's billing state",
  );

  /* And the handlers that do write it still exist. */
  const hook = strip(read('supabase/functions/stripe-webhooks/index.ts'));
  assert.match(hook, /case 'customer\.subscription\.updated'/);
  assert.match(hook, /case 'customer\.subscription\.deleted'/);
});

test('asking twice is not an error', () => {
  assert.match(
    cancelRoute,
    /cancel_at_period_end === true/,
    'a second cancel would post to Stripe again instead of answering what is already true',
  );
  assert.match(cancelRoute, /alreadyScheduled: true/);
});

/* ── the mode problem, which is real on this project ────────────────────── */

test('it finds the subscription whether it was opened live or in test', () => {
  /*
   * The only subscription on this project was opened in September and nothing
   * stored says which mode it belongs to. A cancel route that assumed one would
   * answer "no such subscription" to the one person who has ever subscribed —
   * so it tries, falls back, and writes down which key worked.
   */
  assert.match(server, /async function subscriptionWithKey\(/, 'nothing resolves the subscription’s mode');
  assert.match(server, /no such subscription/i, 'a wrong-mode refusal is treated as a real error');
  assert.match(cancelRoute, /stripeMode: found\.mode/, 'the mode is not recorded, so the next call guesses again');
});

test('there is a POST helper, form-encoded, beside the GET and DELETE ones', () => {
  assert.match(server, /async function stripePost\(/);
  const helper = server.slice(server.indexOf('async function stripePost('), server.indexOf('async function subscriptionWithKey('));
  assert.match(helper, /application\/x-www-form-urlencoded/, 'Stripe takes no other body');
  assert.match(helper, /payload\?\.error\?\.message/, "a Stripe refusal should carry Stripe's own wording");
});

/* ── what the screen is handed, and what it shows ───────────────────────── */

test('/my-plan says whether this plan can be stopped, and whether it has been', () => {
  const myPlan = server.slice(server.indexOf("app.get('/make-server-3eae23a6/my-plan'"));
  const response = myPlan.slice(0, myPlan.indexOf('cancellation:') + 400);
  assert.match(response, /cancellation:/, 'the screen has to guess the cancellation state');
  assert.match(response, /canCancel: Boolean\(grant\?\.stripeSubscriptionId\)/,
    'a trial has nothing to cancel, and a button there would fail on press');
  assert.match(response, /scheduled: grant\?\.cancelAtPeriodEnd === true/);
  assert.match(response, /endsAt: grant\?\.accessEndsAt/);
});

test('the panel offers it where it works, asks before doing it, and offers the way back', () => {
  const panel = read('src/app/components/portals/SubscriptionAddOnsPanel.tsx');

  assert.match(panel, /plan\/cancel/, 'there is no way to cancel from the screen');
  assert.match(panel, /plan\/resume/, 'there is no way back');
  assert.match(panel, /cancellation\?\.canCancel/, 'the button is offered where there is nothing to cancel');
  assert.match(panel, /confirmingCancel/, 'one tap ends a plan');
  assert.match(panel, /cancellation\?\.scheduled/, 'a cancelled plan shows the cancel button again');

  /* The date is Stripe's, not the page's arithmetic. */
  assert.ok(
    !/setMonth|addMonths|\+ 30 \* 24/.test(strip(panel)),
    'the page works out the end date itself, and will eventually print the wrong day',
  );
});
