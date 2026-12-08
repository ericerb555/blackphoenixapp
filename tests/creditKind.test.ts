/**
 * A credit is a positive number with a direction.
 *
 * Eric, 2026-12-08: *"i just added reciepts but the one that was a credit it
 * wasnt added as a credit"*. It could not be: `JobDetail` refused anything not
 * positive, and every job total only added — so a supplier refund bounced at
 * the door, and typed in positive it INCREASED what the job had spent, which
 * is the worse outcome because it looks like it worked.
 *
 * The invoice already had the rule. This is that rule shared, so the two
 * cannot drift, and these are the properties that must not quietly change:
 * an absent `kind` still means a purchase, a magnitude is never a sign, and
 * the two halves of a split are both positive.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  kindOf, isCredit, magnitude, signedAmount, splitByKind,
} from '../src/app/lib/creditKind.ts';

test('ABSENT MEANS PURCHASE — every row already written has no kind', () => {
  /*
   * The load-bearing one. Reading a missing `kind` as anything else would
   * reinterpret costs that are already in a job's figures and invoices that
   * have already gone to customers.
   */
  assert.equal(kindOf({}), 'purchase');
  assert.equal(kindOf(null), 'purchase');
  assert.equal(kindOf(undefined), 'purchase');
  assert.equal(kindOf({ kind: '' }), 'purchase');
  assert.equal(kindOf({ kind: 'materials' }), 'purchase', 'an unknown kind is not a credit');
  assert.equal(isCredit({ totalCost: 90 }), false);
});

test('a credit is recognised however it is cased or padded', () => {
  for (const k of ['credit', 'Credit', ' CREDIT ']) {
    assert.equal(kindOf({ kind: k }), 'credit', JSON.stringify(k));
  }
});

test('THE AMOUNT IS A MAGNITUDE, never a sign', () => {
  /*
   * Typing -90 on a credit means the same as typing 90. If the sign carried
   * the meaning, a credit entered negative would cancel itself back into a
   * purchase and nothing could tell that from a typo.
   */
  assert.equal(magnitude({ totalCost: 90 }), 90);
  assert.equal(magnitude({ totalCost: -90 }), 90);
  assert.equal(signedAmount({ kind: 'credit', totalCost: -90 }), -90);
  assert.equal(signedAmount({ kind: 'credit', totalCost: 90 }), -90);
  assert.equal(signedAmount({ totalCost: 90 }), 90);
});

test('an invoice line prices as qty x rate, a receipt carries one total', () => {
  assert.equal(signedAmount({ qty: 3, rate: 25 }), 75);
  assert.equal(signedAmount({ kind: 'credit', qty: 3, rate: 25 }), -75);
  /* totalCost wins when present — a receipt has no qty. */
  assert.equal(signedAmount({ totalCost: 400, qty: 99, rate: 99 }), 400);
});

test('rubbish is zero rather than NaN, which would poison a total', () => {
  assert.equal(signedAmount({ totalCost: 'abc' as any }), 0);
  assert.equal(signedAmount({ qty: null, rate: undefined }), 0);
  assert.equal(signedAmount(null), 0);
  assert.equal(magnitude({ totalCost: '' }), 0);
});

test('BOTH HALVES OF A SPLIT ARE POSITIVE, and net carries the direction', () => {
  /*
   * A screen shows "spent $400, credits $90". Neither of those figures should
   * arrive carrying a minus sign of its own, or it gets printed twice.
   */
  const rows = [
    { totalCost: 400 },
    { kind: 'credit', totalCost: 90 },
    { totalCost: 60 },
  ];
  assert.deepEqual(splitByKind(rows), { spent: 460, credited: 90, net: 370 });
});

test('a credit larger than the purchases leaves a negative net, not a clamp', () => {
  /*
   * A job can genuinely be in credit — a return after the last purchase. The
   * figure must say so rather than floor at zero, which would hide money.
   */
  assert.deepEqual(
    splitByKind([{ totalCost: 50 }, { kind: 'credit', totalCost: 200 }]),
    { spent: 50, credited: 200, net: -150 },
  );
});

test('nothing in means zero out', () => {
  assert.deepEqual(splitByKind([]), { spent: 0, credited: 0, net: 0 });
  assert.deepEqual(splitByKind(null), { spent: 0, credited: 0, net: 0 });
});
