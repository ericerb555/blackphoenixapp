/**
 * The agreed figure has to reach the copy the office reads.
 *
 * Measured on Michael Saverse's Q-2026-0007, 2026-12-01: `quote:<id>` carried
 * agreedTotal 51,269.18 and his 10% Family grant; `pipeline_<wr>.quote`
 * carried agreedTotal 0 and no discount at all. He had signed for the first
 * figure and paid $17,000 against it.
 *
 * The tests that matter most are the ones about NOT losing things: a real
 * agreed total is never lowered to zero, and a recorded signature is never
 * cleared.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  ACCEPTANCE_FIELDS, acceptanceStampOf, withAcceptanceStamp, stampAlreadyApplied,
} from '../supabase/functions/server/acceptanceMirror.ts';

/** His record, in the fields this is about. */
const signedQuote = () => ({
  id: 'qt-wr_1795195448482_1wag8',
  status: 'approved',
  totalCost: 53545.47,
  agreedTotal: 51269.18,
  agreedAt: '2026-11-30T21:30:00.000Z',
  agreedDiscount: {
    percent: 10, amount: 2276.29, appliesTo: 'labour', labourShown: 22762.91,
  },
  signature: { signerName: 'Michael Saverse', signedAt: '2026-11-30T21:30:00.000Z', decision: 'approved' },
});

/** The pipeline copy as it actually was: normalised, and therefore zeroed. */
const pipelineCopy = () => ({
  id: 'qt-wr_1795195448482_1wag8',
  totalCost: 53545.47,
  agreedTotal: 0,
  agreedAt: '',
  agreedDiscount: null,
  approvalStatus: 'pending',
  materialsSubtotal: 20474,
  laborSubtotal: 15140,
});

/* ── reading the stamp ───────────────────────────────────────────────────── */

test("MICHAEL'S ACCEPTANCE IS WHAT TRAVELS, and nothing else", () => {
  const stamp = acceptanceStampOf(signedQuote())!;
  assert.deepEqual(Object.keys(stamp).sort(),
    ['agreedAt', 'agreedDiscount', 'agreedTotal', 'signature', 'status']);
  assert.equal(stamp.agreedTotal, 51269.18);
  assert.equal((stamp.agreedDiscount as any).labourShown, 22762.91);
  /* His pricing is NOT in the stamp. Copying a quote wholesale between the two
     records is how a sent quote once got overwritten by a cached draft. */
  assert.ok(!('totalCost' in stamp));
  assert.ok(!('laborSubtotal' in stamp));
  assert.ok(!('paymentSchedule' in stamp));
});

test('A ZERO AGREED TOTAL IS NOT AN AGREEMENT — it is an unstamped field', () => {
  /*
   * `quoteDoc` normalises a missing agreedTotal to 0, and that zero sitting on
   * the pipeline copy is what started all of this. A stamp must never be able
   * to teach the other copy a zero.
   */
  const stamp = acceptanceStampOf({ status: 'approved', agreedTotal: 0, agreedAt: '' })!;
  assert.ok(!('agreedTotal' in stamp));
  assert.ok(!('agreedAt' in stamp), 'a blank timestamp is absent, not a value');
  assert.deepEqual(Object.keys(stamp), ['status']);
});

test('an unaccepted quote has no stamp at all', () => {
  for (const quote of [
    {},
    { status: 'draft' },
    { status: 'sent', totalCost: 10000 },
    { approvalStatus: 'pending' },
    null,
    undefined,
    'nonsense',
  ]) {
    assert.equal(acceptanceStampOf(quote as any), null, JSON.stringify(quote));
  }
});

test('acceptance is recognised however it was recorded', () => {
  // Signed, deposit-accepted, approvalStatus only, or just an agreed figure.
  assert.ok(acceptanceStampOf({ signature: { signedAt: 'T' } }));
  assert.ok(acceptanceStampOf({ acceptedByDepositAt: 'T' }));
  assert.ok(acceptanceStampOf({ approvalStatus: 'approved' }));
  assert.ok(acceptanceStampOf({ agreedTotal: 51269.18 }));
});

/* ── applying it ─────────────────────────────────────────────────────────── */

test("THE PIPELINE COPY LEARNS WHAT HE SIGNED FOR", () => {
  const merged = withAcceptanceStamp(pipelineCopy(), acceptanceStampOf(signedQuote()));
  assert.equal(merged.agreedTotal, 51269.18);
  assert.equal(merged.agreedDiscount.amount, 2276.29);
  assert.equal(merged.signature.signerName, 'Michael Saverse');

  /* Both status fields, because the editor reads approvalStatus and the
     signing route writes status. Carrying one leaves the editor showing a
     signed quote as pending. */
  assert.equal(merged.status, 'approved');
  assert.equal(merged.approvalStatus, 'approved');

  /* And his pricing is untouched. */
  assert.equal(merged.totalCost, 53545.47);
  assert.equal(merged.laborSubtotal, 15140);
  assert.equal(merged.materialsSubtotal, 20474);
});

test('A REAL AGREED TOTAL IS NEVER LOWERED TO ZERO', () => {
  const target = { agreedTotal: 51269.18, approvalStatus: 'approved' };
  /* A stamp built from a record whose figure is missing must not undo it. */
  const merged = withAcceptanceStamp(target, { agreedTotal: 0, status: 'approved' });
  assert.equal(merged.agreedTotal, 51269.18);

  for (const bad of [0, -5, null, undefined, '', 'abc', NaN]) {
    assert.equal(
      withAcceptanceStamp(target, { agreedTotal: bad } as any).agreedTotal,
      51269.18,
      String(bad),
    );
  }
});

test('A RECORDED SIGNATURE IS NEVER CLEARED', () => {
  const target = { signature: { signerName: 'Michael Saverse', decision: 'approved' } };
  for (const bad of [null, undefined, '', 0, 'signed']) {
    const merged = withAcceptanceStamp(target, { signature: bad } as any);
    assert.deepEqual(merged.signature, target.signature, String(bad));
  }
});

test('a rejection travels too, because that is also their decision', () => {
  const merged = withAcceptanceStamp(pipelineCopy(), acceptanceStampOf({
    status: 'rejected',
    signature: { signerName: 'Someone', signedAt: 'T', decision: 'rejected' },
  }));
  assert.equal(merged.status, 'rejected');
  assert.equal(merged.approvalStatus, 'rejected');
});

test('an unrecognised status does not invent an approvalStatus', () => {
  const merged = withAcceptanceStamp(
    { approvalStatus: 'pending' },
    { status: 'revised', signature: { signedAt: 'T' } },
  );
  assert.equal(merged.status, 'revised');
  assert.equal(merged.approvalStatus, 'pending', 'left as it was, not guessed');
});

test('no stamp changes nothing, and a missing target does not throw', () => {
  const copy = pipelineCopy();
  assert.deepEqual(withAcceptanceStamp(copy, null), copy);
  assert.deepEqual(withAcceptanceStamp(null, null), {});
  assert.deepEqual(withAcceptanceStamp(undefined, { status: 'approved' }), {
    status: 'approved', approvalStatus: 'approved',
  });
});

test('nothing outside ACCEPTANCE_FIELDS is ever written', () => {
  const merged = withAcceptanceStamp({ keepMe: 1 }, {
    status: 'approved',
    totalCost: 999999,
    paymentSchedule: [{ amount: 1 }],
    laborSubtotal: 1,
  } as any);
  assert.equal(merged.keepMe, 1);
  assert.equal(merged.totalCost, undefined, 'a price is not an acceptance');
  assert.equal(merged.paymentSchedule, undefined);
  assert.equal(merged.laborSubtotal, undefined);
  for (const key of Object.keys(merged)) {
    assert.ok(
      key === 'keepMe' || key === 'approvalStatus' || (ACCEPTANCE_FIELDS as readonly string[]).includes(key),
      `unexpected field written: ${key}`,
    );
  }
});

/* ── skipping a pointless write ──────────────────────────────────────────── */

test('a copy already in step is not written again', () => {
  const stamp = acceptanceStampOf(signedQuote());
  assert.equal(stampAlreadyApplied(pipelineCopy(), stamp), false);

  const merged = withAcceptanceStamp(pipelineCopy(), stamp);
  assert.equal(stampAlreadyApplied(merged, stamp), true, 'idempotent');

  /* Applying twice must not change anything the second time. */
  assert.deepEqual(withAcceptanceStamp(merged, stamp), merged);
  assert.equal(stampAlreadyApplied({}, null), true);
});
