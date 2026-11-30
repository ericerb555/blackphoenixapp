/**
 * A refused Stripe delivery now leaves evidence.
 *
 * Eric, 2026-11-30, mid-incident: *"i have the webhook set and the endpoints"*.
 *
 * He did, and something still refused 21 hours of deliveries while a $17,000
 * deposit sat unrecorded. From inside this system that was indistinguishable
 * from nobody paying: `stripe_event:` is only written once a signature
 * verifies, so a wrong secret, a stale URL and a thin event destination all
 * leave the same evidence — none — and the only trace was a `console.log` in a
 * function nobody can read from a phone.
 *
 * These tests hold the trace in place, and hold it to being safe:
 *
 *   1. every refusal records, not just the interesting one
 *   2. no secret, no signature and no near-miss of the path secret is stored
 *   3. only requests that carry a Stripe signature header can write a row, because
 *      this runs before any authentication
 *   4. the diagnostic can never change the answer the delivery gets
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

const root = join(import.meta.dirname, '..');
const hook = readFileSync(join(root, 'supabase/functions/stripe-webhooks/index.ts'), 'utf8')
  .split('\r\n').join('\n');
const code = hook.replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '');

const writer = code.slice(
  code.indexOf('async function recordWebhookRejection('),
  code.indexOf('const EVENT_KEY ='),
);

test('all three refusals record, so silence always has a reason', () => {
  assert.ok(writer.length > 400, 'the writer is not there');
  for (const reason of ["'path'", "'ip'", "'signature'"]) {
    assert.ok(
      code.includes(`recordWebhookRejection(req, raw, ${reason}`),
      `a ${reason} refusal still leaves no trace`,
    );
  }
  assert.equal(
    (code.match(/await recordWebhookRejection\(/g) || []).length,
    3,
    'a fourth refusal path exists and does not record, or one was removed',
  );
});

test('the body is read before the gates, or a 404 cannot say what was being delivered', () => {
  const bodyAt = code.indexOf('const raw = await req.text();');
  const pathAt = code.indexOf("const pathSecret = (Deno.env.get('STRIPE_WEBHOOK_PATH_SECRET')");
  const verifyAt = code.indexOf('for (const { name, secret } of secrets)');

  assert.ok(bodyAt > 0 && pathAt > 0, 'one of the two anchors moved');
  assert.ok(bodyAt < pathAt, 'the body is read after the path gate, so a path refusal is blind');
  assert.ok(bodyAt < verifyAt, 'the body must still be read before verification');
  assert.equal(
    (code.match(/await req\.text\(\)/g) || []).length,
    1,
    'a request body can only be read once',
  );
});

test('nothing secret is written down', () => {
  /* The path secret's near-miss is still a near-miss of a secret. */
  assert.ok(
    !/supplied(?!Length)/.test(writer),
    'the supplied path segment reaches the row; only its length and presence may',
  );
  /*
   * `bareUrl`, not `hadTrailingSegment`, which is what this said first and was
   * wrong: the last segment of /functions/v1/stripe-webhooks is the function's
   * own name, so a bare URL reported "true, length 15". Caught by probing the
   * deployed route and reading the row back, not by reading the diff.
   */
  assert.match(code, /bareUrl: supplied === 'stripe-webhooks'/, 'bare-vs-stale is the distinction that picks the fix');

  /* The signature header is read for its timestamp only. */
  assert.match(writer, /t=\(/, 'the t= timestamp is the only part of the signature worth keeping');
  assert.ok(!/signature,\s*$/m.test(writer), 'the signature itself must not be stored');

  /* Secret NAMES, never values. */
  assert.match(code, /secretsTried: secrets\.map\(\(s\) => s\.name\)/, 'secret values would reach the row');
  assert.ok(!/s\.secret/.test(code.slice(code.indexOf('secretsTried'), code.indexOf('secretsTried') + 200)));

  /* The body is mined for two bounded strings, not kept. */
  assert.match(writer, /slice\(0, 64\)/, 'the id and type should be bounded');
  assert.ok(!/raw[,)]\s*$/m.test(writer.replace(/JSON\.parse\(raw \|\| '\{\}'\)/g, '')), 'the raw body is being stored');
});

test('only a request carrying a Stripe signature can write a row', () => {
  assert.match(
    writer,
    /if \(!req\.headers\.get\('stripe-signature'\)\) return;/,
    'this runs before authentication, so a stranger who knows the URL could fill the row',
  );
});

test('the row is bounded, and the newest is first', () => {
  assert.match(code, /const REJECTS_KEPT = 25;/);
  assert.match(writer, /\[row, \.\.\.rows\]\.slice\(0, REJECTS_KEPT\)/);
  assert.match(code, /const REJECT_KEY = 'stripe_webhook_rejects';/, 'one row, readable in one query');
});

test('a diagnostic that fails does not change the delivery’s answer', () => {
  assert.match(writer, /} catch \(err\) \{/, 'an error here would propagate into the response');
  assert.match(writer, /could not record the rejection/);
});

test('the types this function speaks are snapshot events, which is what the row is for', () => {
  /*
   * A thin event destination sends `v1.payment_intent.succeeded` and no
   * `data.object`. Nothing here handles that shape, so a row whose
   * `unverifiedType` starts `v1.` is the diagnosis, and this test states the
   * premise that makes it one.
   */
  assert.match(code, /case 'checkout\.session\.completed'/);
  assert.ok(
    !/case 'v1\./.test(code),
    'this function now speaks thin events too, and the v1-means-thin-destination reading is stale',
  );
});
