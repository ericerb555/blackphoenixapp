/**
 * EVERY PATH STRIPE TALKS TO MUST BE PAST BOTH GATES.
 *
 * Eric, 2026-12-15: *"just got a payment from a customer and why cant the app
 * tell it was paid. i checked stripe and it did go through"*.
 *
 * It had. The webhook forwarded it and this function answered 401 "Sign in
 * required." — $20,000 taken by Stripe and not recorded, retried by the
 * reconcile tick every five minutes and refused every time.
 *
 * AND IT WAS THE SECOND TIME. `983d2671b`, 16 October: *"Stripe has been
 * telling us about paid orders and we have been answering 401"*. That fix
 * allowlisted ten paths and reasoned the cause out correctly — a service-role
 * key resolves no user, so the tier is `user` and the gate refuses. It just
 * did not list `/payments/confirm`, which is the path deposits arrive on.
 *
 * So this test does not hold a hand-written list. It READS THE WEBHOOK
 * FUNCTION'S OWN SOURCE, takes every path it forwards to, and insists each one
 * is past both gates. A new forward added tomorrow fails here rather than in
 * production on somebody's deposit.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';

const root = join(import.meta.dirname, '..');
const read = (p: string) => readFileSync(join(root, p), 'utf8').split('\r\n').join('\n');

const server = read('supabase/functions/server/index.tsx');

/** The paths `stripe-webhooks` forwards to, taken from its own source. */
function forwardedPaths(): string[] {
  const dir = 'supabase/functions/stripe-webhooks';
  const found = new Set<string>();
  for (const file of readdirSync(join(root, dir))) {
    if (!/\.tsx?$/.test(file)) continue;
    const src = read(`${dir}/${file}`);
    for (const m of src.matchAll(/make-server-3eae23a6(\/[a-z0-9/-]+)/g)) {
      found.add(m[1]);
    }
  }
  return [...found];
}

/** A list's entries, by the const that declares it. */
function listEntries(name: string): string[] {
  const at = server.indexOf(`const ${name} = [`);
  assert.notEqual(at, -1, `${name} is gone — re-read this test`);
  const end = server.indexOf('\n];', at);
  return [...server.slice(at, end).matchAll(/'(\/[^']*)'/g)].map((m) => m[1]);
}

test('THE WEBHOOK FORWARDS SOMEWHERE, AND THAT SOMEWHERE IS REACHABLE', () => {
  const paths = forwardedPaths();
  assert.ok(paths.length > 0, 'no forwarded paths found — has the webhook moved?');

  const wall = listEntries('PUBLIC_POST_PATHS');
  const lock = listEntries('ORIGIN_LOCK_EXEMPT');
  const publicPrefixes = listEntries('PUBLIC_PREFIXES');

  const pastWall = (p: string) => wall.includes(p) || publicPrefixes.some((pre) => p.startsWith(pre));
  const pastLock = (p: string) => lock.includes(p) || publicPrefixes.some((pre) => p.startsWith(pre));

  const blocked = paths.filter((p) => !pastWall(p));
  const locked = paths.filter((p) => !pastLock(p));

  assert.deepEqual(blocked, [],
    `the auth wall would answer 401 to: ${blocked.join(', ')} — Stripe carries no session`);
  assert.deepEqual(locked, [],
    `the origin lock would refuse: ${locked.join(', ')} — the webhook posts straight at the origin`);
});

test('BOTH GATES, because one is not enough', () => {
  /*
   * The mistake the reconcile tick made first, written down in its own
   * comment: "The first version of this had only the second, and the deployed
   * route answered 'Sign in required.' to its own secret."
   */
  for (const path of ['/payments/confirm', '/investments/stripe-webhook']) {
    assert.ok(listEntries('PUBLIC_POST_PATHS').includes(path), `${path} is not past the auth wall`);
    assert.ok(listEntries('ORIGIN_LOCK_EXEMPT').includes(path), `${path} is not past the origin lock`);
  }
});

test('PUBLIC AT THE WALL, SECRET AT THE DOOR', () => {
  /*
   * The allowlist is not a decision to trust anybody — every entry carries its
   * own secret. `/payments/confirm` checks
   * `X-Payment-Confirmation-Secret` against `PAYMENT_CONFIRMATION_SECRET`,
   * refuses when it is unset, and then asks STRIPE whether the session was
   * paid rather than believing the caller.
   */
  const at = server.indexOf("app.post('/make-server-3eae23a6/payments/confirm'");
  assert.notEqual(at, -1);
  const route = server.slice(at, server.indexOf('\napp.', at + 10));

  assert.match(route, /PAYMENT_CONFIRMATION_SECRET/);
  assert.match(route, /X-Payment-Confirmation-Secret/);
  assert.match(route, /if \(!secret \|\|/, 'an unset secret must refuse, not wave through');
  /* It verifies against Stripe and settles only a paid session. */
  assert.match(route, /retrieveStripeCheckoutSession\(/);
  assert.match(route, /verified\.payment_status !== 'paid'/);
  /* And it takes no amount from the caller. */
  assert.doesNotMatch(route, /body\.amount/, 'the caller can name its own amount');
});

test('a duplicate confirmation is a success, not a second payment', () => {
  /* Stripe retries, and the reconcile tick retries alongside it. Both arriving
     must not settle twice. */
  const at = server.indexOf("app.post('/make-server-3eae23a6/payments/confirm'");
  const route = server.slice(at, server.indexOf('\napp.', at + 10));
  assert.match(route, /if \(payment\.status === 'paid'\) return c\.json\(\{ success: true, duplicate: true/);
});
