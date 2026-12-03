/**
 * A deleted QR code stays deleted.
 *
 * Eric: "make sure when i create a new qr code that it stays in the app qr
 * section unless i delete it so make sure i can delete if i need to."
 *
 * The first half was already fixed, and that fix is what broke the second.
 * Three deliberate decisions combine badly:
 *
 *   · `QR_CODES_KEY` is ONE list shared by the office
 *   · the client posts the WHOLE list on every save
 *   · the client MERGES on load rather than replacing, which is what stopped
 *     new codes vanishing when a save was refused
 *
 * So: delete a code on the desktop, the server loses it, then open the page on
 * a phone whose cache still holds it — the phone sees a code the server is
 * "missing", pushes it back, and the deletion is undone by a device that was
 * not involved. A browser-side record cannot fix that, because the browser
 * doing the resurrecting is not the one that deleted.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  sanitizeDeletedIds, MAX_DELETED_IDS,
} from '../supabase/functions/server/qrCodes.ts';

test('ids come back trimmed and deduplicated', () => {
  assert.deepEqual(
    sanitizeDeletedIds(['  qr-1  ', 'qr-1', 'qr-2', '']),
    ['qr-1', 'qr-2'],
  );
});

test('anything that is not a string is dropped, not coerced', () => {
  // `String(null)` is "null", and a tombstone for the id "null" would block a
  // code nobody deleted while missing the one somebody did.
  assert.deepEqual(sanitizeDeletedIds([null, undefined, 42, {}, ['qr-9'], 'qr-ok']), ['qr-ok']);
});

test('nothing, or nonsense, is an empty list rather than a throw', () => {
  for (const input of [null, undefined, 'qr-1', {}, 7] as any[]) {
    assert.deepEqual(sanitizeDeletedIds(input), []);
  }
});

test('the list is bounded, because it is stored forever otherwise', () => {
  const many = Array.from({ length: MAX_DELETED_IDS + 50 }, (_, i) => `qr-${i}`);
  const out = sanitizeDeletedIds(many);
  assert.equal(out.length, MAX_DELETED_IDS);
  // The bound keeps the FIRST ones, which is what the route relies on: it
  // passes the newest deletions first so a full list cannot hide a fresh one.
  assert.equal(out[0], 'qr-0');
});

test('an absurdly long id is truncated rather than stored whole', () => {
  const out = sanitizeDeletedIds(['x'.repeat(5000)]);
  assert.equal(out.length, 1);
  assert.ok(out[0].length <= 120);
});

test('the bound is far above the live cap, so ordinary use cannot reach it', () => {
  // 60 live codes against 600 tombstones: deleting every code ten times over
  // still fits.
  assert.ok(MAX_DELETED_IDS >= 600);
});
