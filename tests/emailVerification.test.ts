/**
 * Proving somebody owns the address they signed up with.
 *
 * `auth.tsx` creates every account with `email_confirm: true` — "Auto-confirm
 * since email server not configured" — so an address is asserted and never
 * checked. Anybody can register as somebody@else.com and be confirmed on the
 * spot.
 *
 * That matters because `confirm-anonymous` refuses to write a stranger's typed
 * address into `customerEmail` precisely because "an unverified address would
 * let anybody claim somebody else's estimate". Linking estimates to accounts by
 * matching that address at signup would have been that exact hole. This is what
 * makes the link-up safe instead.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  mintVerification, verificationUsable, isVerified, verifyTokenKey, verifiedKey,
  verifyUrl, verifyEmailHtml, VERIFY_LINK_HOURS, hashToken,
} from '../supabase/functions/server/emailVerification.ts';

const NOW = new Date('2026-11-29T12:00:00Z');
const ms = (d: Date) => d.getTime();

/* ── minting ─────────────────────────────────────────────────────────────── */

test('a link is random, and filed under its hash rather than itself', async () => {
  const a = await mintVerification('Mike@Example.com', 'user-1', NOW);
  const b = await mintVerification('Mike@Example.com', 'user-1', NOW);
  assert.notEqual(a.token, b.token, 'two mints must not collide');
  assert.ok(a.token.length >= 40, 'enough entropy to not be guessed');
  // The plaintext is never the key: a leak of the store is not a leak of the
  // links.
  assert.equal(a.hash, await hashToken(a.token));
  assert.notEqual(a.hash, a.token);
  assert.equal(verifyTokenKey(a.hash), `email_verify:${a.hash}`);
});

test('the address is lowercased, because that is how it gets matched', async () => {
  const { record } = await mintVerification('  Mike@Example.COM ', 'user-1', NOW);
  assert.equal(record.email, 'mike@example.com');
  assert.equal(verifiedKey('MIKE@example.com '), 'email_verified:mike@example.com');
});

test('it expires, and the window is stated in the email', async () => {
  const { record } = await mintVerification('m@e.com', 'u', NOW);
  const hours = (Date.parse(record.expiresAt) - ms(NOW)) / 3600000;
  assert.equal(hours, VERIFY_LINK_HOURS);
  assert.match(verifyEmailHtml('https://x/verify'), new RegExp(`${VERIFY_LINK_HOURS} hours`));
});

/* ── usability ───────────────────────────────────────────────────────────── */

test('a fresh link works', async () => {
  const { record } = await mintVerification('m@e.com', 'u', NOW);
  assert.equal(verificationUsable(record, ms(NOW)), true);
});

test('AN EXPIRED LINK DOES NOT', async () => {
  const { record } = await mintVerification('m@e.com', 'u', NOW);
  const later = ms(NOW) + (VERIFY_LINK_HOURS + 1) * 3600000;
  assert.equal(verificationUsable(record, later), false);
});

test('A LINK IS GOOD ONCE', async () => {
  // These get forwarded, logged by mail scanners and left in inboxes for
  // years. Working twice means a second party can re-verify long after.
  const { record } = await mintVerification('m@e.com', 'u', NOW);
  const used = { ...record, usedAt: NOW.toISOString() };
  assert.equal(verificationUsable(used, ms(NOW)), false);
});

test('an unreadable expiry is dead, not immortal', () => {
  const broken = { email: 'm@e.com', userId: 'u', createdAt: '', expiresAt: 'soon' };
  assert.equal(verificationUsable(broken as any, ms(NOW)), false);
});

test('rubbish is not usable', () => {
  for (const input of [null, undefined, {}, { email: '' }] as any[]) {
    assert.equal(verificationUsable(input, ms(NOW)), false);
  }
});

/* ── the answer ──────────────────────────────────────────────────────────── */

test('a verified record vouches for its own address only', () => {
  const rec = { email: 'mike@example.com', userId: 'u', verifiedAt: NOW.toISOString() };
  assert.equal(isVerified(rec, 'mike@example.com'), true);
  assert.equal(isVerified(rec, 'MIKE@EXAMPLE.COM'), true, 'case is not identity');
  // The whole point. A record fetched under one key and tested against another
  // address is how one verification would vouch for every account.
  assert.equal(isVerified(rec, 'someone@else.com'), false);
});

test('no record, no verification', () => {
  assert.equal(isVerified(null, 'mike@example.com'), false);
  assert.equal(isVerified({ email: 'mike@example.com' } as any, 'mike@example.com'), false,
    'a record with no verifiedAt has not verified anything');
});

test('an empty address is never verified, whatever the record says', () => {
  const rec = { email: '', userId: 'u', verifiedAt: NOW.toISOString() };
  assert.equal(isVerified(rec, ''), false);
});

/* ── the link and the email ──────────────────────────────────────────────── */

test('the url carries the token, escaped', () => {
  const url = verifyUrl('https://theblackphoenixcompany.com/', 'a+b/c=');
  assert.equal(url, 'https://theblackphoenixcompany.com/verify-email?token=a%2Bb%2Fc%3D');
});

test('the email says what it is for and what ignoring it does', () => {
  const html = verifyEmailHtml('https://x/verify?token=t');
  assert.match(html, /Confirm my email/);
  assert.match(html, /did not create this account/);
  // And that the account still works, so nobody thinks they are locked out.
  assert.match(html, /keep using your account/);
});

test('a quote in the url cannot break out of the href', () => {
  const html = verifyEmailHtml('https://x/?t=a"onmouseover="alert(1)');
  assert.ok(!html.includes('onmouseover="alert(1)"'), 'the quote must be escaped');
  assert.match(html, /&quot;/);
});
