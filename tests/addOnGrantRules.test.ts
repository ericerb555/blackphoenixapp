/**
 * The gifts an administrator hands out: which still stand, and what gets
 * written onto the account.
 *
 * WHY THESE ASSERTIONS
 *
 * `feature_grant.grantedAddOnIds` is read on every access question — including
 * "do we turn out at three in the morning" — and it is a PROJECTION of these
 * records. The failures worth pinning are the quiet ones: a revoked gift that
 * keeps working, an expiry that cannot be read being treated as no expiry at
 * all, and a mis-keyed record handing one account's gift to another.
 *
 * None of them throws. None shows up as an error. They show up as somebody
 * holding something they should not.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  grantStands, liveGrantedAddOnIds, grantRefusal, type AddOnGrantRecord,
} from '../supabase/functions/server/addOnGrantRules.ts';

const NOW = new Date('2026-12-06T12:00:00Z');
const future = new Date(NOW.getTime() + 30 * 86400000).toISOString();
const past = new Date(NOW.getTime() - 30 * 86400000).toISOString();

const record = (over: Partial<AddOnGrantRecord> = {}): AddOnGrantRecord => ({
  id: 'AG-1',
  email: 'landlord@example.com',
  addOnId: 'content-centre',
  reason: 'comped while we fix their reels',
  grantedBy: 'eric@example.com',
  grantedAt: NOW.toISOString(),
  ...over,
});

/* ── does it still stand? ────────────────────────────────────────────────── */

test('a grant with no end date stands — the normal case for a gift', () => {
  assert.equal(grantStands(record(), NOW), true);
});

test('A REVOKED GRANT NEVER STANDS, whatever its dates say', () => {
  assert.equal(grantStands(record({ revokedAt: NOW.toISOString() }), NOW), false);
  assert.equal(
    grantStands(record({ revokedAt: NOW.toISOString(), expiresAt: future }), NOW), false,
    'revoked beats an end date still in the future',
  );
});

test('an expiry in the future stands and one in the past does not', () => {
  assert.equal(grantStands(record({ expiresAt: future }), NOW), true);
  assert.equal(grantStands(record({ expiresAt: past }), NOW), false);
});

test('AN UNREADABLE END DATE IS TREATED AS EXPIRED, not as no end date', () => {
  /*
   * The cautious direction, and the expensive one if it goes the other way: a
   * corrupted date would otherwise turn a month's trial of an extra into a
   * permanent one, silently. Absent and unreadable are different facts.
   */
  for (const bad of ['soon', 'next quarter', '2026-13-45T99:99:99Z']) {
    assert.equal(grantStands(record({ expiresAt: bad }), NOW), false, bad);
  }
});

test('a record missing the things that identify it stands for nothing', () => {
  assert.equal(grantStands(null, NOW), false);
  assert.equal(grantStands(undefined, NOW), false);
  assert.equal(grantStands(record({ email: '' }), NOW), false);
  assert.equal(grantStands(record({ addOnId: '  ' }), NOW), false);
});

/* ── what gets written onto the account ──────────────────────────────────── */

test('the live set is what still stands, de-duplicated', () => {
  const rows = [
    record({ id: 'AG-1', addOnId: 'content-centre' }),
    record({ id: 'AG-2', addOnId: 'content-centre' }),
    record({ id: 'AG-3', addOnId: 'reels' }),
    record({ id: 'AG-4', addOnId: 'on-call-answered', revokedAt: NOW.toISOString() }),
    record({ id: 'AG-5', addOnId: 'reports', expiresAt: past }),
  ];
  assert.deepEqual(
    liveGrantedAddOnIds(rows, 'landlord@example.com', NOW),
    ['content-centre', 'reels'],
  );
});

test("ANOTHER ACCOUNT'S RECORD IS NEVER COUNTED", () => {
  /*
   * The caller reads by prefix. A mis-keyed record — written under the wrong
   * address, or moved — must not hand somebody else's gift over, and on-call
   * is the one where that means turning out for an account that never had it.
   */
  const rows = [
    record({ id: 'AG-1', email: 'someone-else@example.com', addOnId: 'on-call-answered' }),
    record({ id: 'AG-2', addOnId: 'content-centre' }),
  ];
  assert.deepEqual(
    liveGrantedAddOnIds(rows, 'landlord@example.com', NOW), ['content-centre'],
  );
});

test('the address is compared without case getting in the way', () => {
  const rows = [record({ email: 'Landlord@Example.com' })];
  assert.deepEqual(
    liveGrantedAddOnIds(rows, 'landlord@example.com', NOW), ['content-centre'],
  );
});

test('nothing in means nothing out, rather than a throw', () => {
  assert.deepEqual(liveGrantedAddOnIds(null, 'a@b.com', NOW), []);
  assert.deepEqual(liveGrantedAddOnIds([], 'a@b.com', NOW), []);
  assert.deepEqual(liveGrantedAddOnIds([null, undefined], 'a@b.com', NOW), []);
  assert.deepEqual(liveGrantedAddOnIds([record()], '', NOW), [], 'no account, no gifts');
});

/* ── what cannot be granted ──────────────────────────────────────────────── */

test('A REASON IS REQUIRED — it is what explains the account months later', () => {
  assert.match(
    grantRefusal({ email: 'a@b.com', addOnId: 'reels', reason: '' })!,
    /reason/i,
  );
  assert.match(
    grantRefusal({ email: 'a@b.com', addOnId: 'reels', reason: 'ok' })!,
    /reason/i,
    'two characters is not an explanation',
  );
  assert.equal(
    grantRefusal({ email: 'a@b.com', addOnId: 'reels', reason: 'comped for the pilot' }),
    null,
  );
});

test('an account and an extra must both be named', () => {
  assert.match(grantRefusal({ addOnId: 'reels', reason: 'because' })!, /email/i);
  assert.match(grantRefusal({ email: 'not-an-address', addOnId: 'reels', reason: 'because' })!, /email address/i);
  assert.match(grantRefusal({ email: 'a@b.com', reason: 'because' })!, /extra/i);
});

test('an end date that cannot be read is refused rather than stored', () => {
  /*
   * Refused at the door, because stored it would read as expired and the
   * administrator would be told the grant was made.
   */
  assert.match(
    grantRefusal({ email: 'a@b.com', addOnId: 'reels', reason: 'because', expiresAt: 'soon' })!,
    /end date/i,
  );
  assert.equal(
    grantRefusal({ email: 'a@b.com', addOnId: 'reels', reason: 'because', expiresAt: '' }),
    null,
    'empty means no end date, which is allowed',
  );
});
