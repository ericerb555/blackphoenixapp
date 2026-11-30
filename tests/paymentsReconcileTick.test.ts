/**
 * The clock that looks for money when nobody is looking.
 *
 * Eric, 2026-11-30: *"build the tick"*.
 *
 * WHY IT EXISTS, measured the same evening
 *
 * A $17,000 deposit was taken by Stripe and recorded nowhere. Three things
 * could have recorded it and none of them ran on a clock:
 *
 *   the webhook              had delivered nothing since 00:56Z and nobody knew
 *   the browser return leg   needs the customer to come back and stay
 *   the admin sweep          needed somebody to open a screen they had no
 *                            reason to open
 *
 * So when the first two missed, the money sat at `pending_confirmation` with no
 * `paidAt`, and every surface downstream — the alert, the quote editor, the
 * customer's own portal — showed nothing, because all three are written at
 * settlement.
 *
 * WHAT THESE TESTS HOLD IN PLACE
 *
 *   1. ONE settlement path. A tick that reconciled differently from the button
 *      would be a second one, and too many was the original fault.
 *   2. Stripe is asked, never assumed.
 *   3. The tick leaves very new checkouts alone, so it cannot race a customer
 *      who is still on the card screen.
 *   4. It is a machine endpoint: shared secret, and it refuses while unset.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

const root = join(import.meta.dirname, '..');
const read = (p: string) => readFileSync(join(root, p), 'utf8').split('\r\n').join('\n');
const strip = (c: string) => c.replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '');

const server = strip(read('supabase/functions/server/index.tsx'));

const worker = server.slice(
  server.indexOf('async function reconcilePendingPayments('),
  server.indexOf('async function expectedPaymentsCronSecret('),
);
const tick = server.slice(
  server.indexOf("app.post('/make-server-3eae23a6/payments/cron-reconcile'"),
  server.indexOf("app.post('/make-server-3eae23a6/payments/reconcile-pending'"),
);
const button = server.slice(
  server.indexOf("app.post('/make-server-3eae23a6/payments/reconcile-pending'"),
  server.indexOf("app.post('/make-server-3eae23a6/payments/confirm'"),
);

/* ── one settlement path ─────────────────────────────────────────────────── */

test('the tick and the button do the same work, from one function', () => {
  assert.ok(worker.length > 500, 'the shared worker is not there');
  assert.match(tick, /reconcilePendingPayments\(\{/, 'the tick has its own copy of the work');
  assert.match(button, /reconcilePendingPayments\(\{ only, minAgeMs: 0 \}\)/, 'the button has its own copy');

  /* Only the worker should be looping payments and calling Stripe. */
  assert.equal(
    (server.match(/retrieveStripeCheckoutSession\(sessionId, rail as any\)/g) || []).length,
    1,
    'two places verify a session against Stripe; that is two settlement paths again',
  );
});

test('settlement goes through the one idempotent route, not a local write', () => {
  assert.match(worker, /payments\/confirm/, 'the worker settles the payment itself');
  assert.match(worker, /X-Payment-Confirmation-Secret/, 'the internal confirm call is unauthenticated');
  assert.ok(
    !/kv\.set\(`payment:/.test(worker),
    'writing the payment here would skip the receipt, the alert and the schedule',
  );
  assert.match(worker, /duplicate/, 'a payment the webhook settles a moment later must read as duplicate, not double');
});

/* ── Stripe is asked ────────────────────────────────────────────────────── */

test('nothing is settled that Stripe has not called paid', () => {
  assert.match(worker, /payment_status \|\| ''\) === 'paid'/, 'Stripe’s own answer is not the gate');
  assert.match(worker, /outcome: 'not paid at Stripe'/, 'an unpaid session is not reported as such');
  assert.match(worker, /p\?\.stripeCheckoutSessionId/, 'a payment with no session id would have nothing to verify against');
});

test('it picks up the states that can strand money, and only those', () => {
  assert.match(worker, /'pending_confirmation'/);
  assert.match(worker, /'processing'/, 'a bank debit that never settled sits at processing');
  assert.ok(!/'paid'\s*\)\s*return true/.test(worker), 'a settled payment must not be re-settled');
});

/* ── the age floor ──────────────────────────────────────────────────────── */

test('a checkout opened seconds ago is left alone by the clock', () => {
  assert.match(worker, /minAgeMs/, 'there is no age floor, so the tick races the return leg');
  assert.match(tick, /10 \* 60 \* 1000/, 'the tick does not default to ten minutes');
  assert.match(button, /minAgeMs: 0/, 'the button should look now, not in ten minutes');
});

/* ── machine endpoint ───────────────────────────────────────────────────── */

test('the tick is secret-gated and refuses while the secret is unset', () => {
  assert.match(tick, /X-Payments-Cron-Secret/, 'no secret header is read');
  assert.match(tick, /if \(!expected \|\| offered !== expected\)/, 'an unset secret falls open');
  assert.match(tick, /'Unauthorized\.'/);

  /* Its own row, not the confirm secret widened into the database. */
  const secret = server.slice(
    server.indexOf('async function expectedPaymentsCronSecret('),
    server.indexOf("app.post('/make-server-3eae23a6/payments/cron-reconcile'"),
  );
  assert.match(secret, /private_cron_config/, 'the secret is not read from the cron config table');
  assert.match(secret, /payments_cron_secret/);
  assert.match(secret, /PAYMENTS_CRON_SECRET/, 'there is no environment fallback');
  assert.ok(
    !/PAYMENT_CONFIRMATION_SECRET/.test(secret),
    'sharing the confirm secret would put the key that settles payments in the database',
  );
});

test('the wall lets the tick through, or pg_cron gets a 401 before the route runs', () => {
  const wall = read('supabase/functions/server/index.tsx');
  assert.match(wall, /'\/payments\/cron-reconcile',/, 'the path is not listed, so every tick is refused');
});

/* ── it does not announce itself twice ──────────────────────────────────── */

test('the tick raises no notification of its own', () => {
  assert.ok(
    !/notifyStaff|admin_alerts/.test(tick),
    'payments/confirm already alerts the office and sends the receipt; a second one is noise',
  );
  assert.match(tick, /outcome\.settled > 0/, 'a line every fifteen minutes saying "nothing" is how a log stops being read');
});
