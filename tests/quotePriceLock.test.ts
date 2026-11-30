/**
 * Once a deposit is taken, that is the figure.
 *
 * Eric, 2026-11-30: "once a deposit is taken that is the figure" — said after
 * being shown Michael Saverse's quote carrying three different totals:
 *
 *     agreedTotal   51,269.18   stamped when the $17,000 deposit settled
 *     totalCost     53,545.47   the quote kept being priced afterwards
 *     draws sum to  52,031.47   and the schedule was rebuilt against neither
 *
 * A customer paid $17,000 against 51,269.18, and the schedule ended up billing
 * 762.29 more than the job was agreed at. The documents stayed honest because
 * `quoteTotal` reads `agreedTotal` first; what was missing is anything stopping
 * the stored total being rewritten underneath it.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  priceLockOf, priceIsLocked, pricePatchConflicts, PRICE_FIELDS,
} from '../supabase/functions/server/quotePriceLock.ts';

/** Michael's quote as stored after the deposit settled. */
const michael = (over: Record<string, unknown> = {}) => ({
  id: 'qt-wr_1795195448482_1wag8',
  agreedTotal: 51269.18,
  totalCost: 53545.47,
  paymentSchedule: [
    { id: 'deposit', label: 'Deposit — 30%', amount: 17000, status: 'paid' },
    { id: 'phase:Back Porch Rebuild', amount: 20000, status: 'pending' },
    { id: 'phase:Fence Installation', amount: 10000, status: 'pending' },
    { id: 'phase:Front Steps Construction', amount: 5031.47, status: 'pending' },
  ],
  ...over,
});

/* ── when the price is fixed ─────────────────────────────────────────────── */

test("MICHAEL'S QUOTE IS LOCKED, and the reason names the money", () => {
  const lock = priceLockOf(michael());
  assert.equal(lock.locked, true);
  assert.equal(lock.agreedTotal, 51269.18, 'the agreed figure, not totalCost');
  assert.equal(lock.evidence, 'agreed-total');
  // "The price is locked" invites an argument; "they have paid $17,000 of it"
  // ends one.
  assert.match(lock.reason, /17000\.00/);
  assert.match(lock.reason, /51269\.18/);
  assert.match(lock.reason, /change order/i);
});

test('A PAID DRAW LOCKS IT EVEN WITH NO STAMPED ACCEPTANCE', () => {
  /*
   * Older quotes, and anything settled before `depositAcceptance` existed, are
   * in this state — and they are the ones most in need of the rule, so the lock
   * must not depend on the stamp being there.
   */
  const lock = priceLockOf(michael({ agreedTotal: 0 }));
  assert.equal(lock.locked, true);
  assert.equal(lock.evidence, 'paid-draw');
  assert.equal(lock.agreedTotal, 53545.47, 'falls back to the stored total');
  assert.match(lock.reason, /17000\.00/);
});

test('a received amount with no schedule at all still locks it', () => {
  const lock = priceLockOf({ totalCost: 900, amountPaid: 300 });
  assert.equal(lock.locked, true);
  assert.equal(lock.evidence, 'paid-amount');
});

test('A QUOTE NOBODY HAS PAID IS FREELY PRICEABLE', () => {
  // The common case, and it must stay unencumbered: this is the whole working
  // life of a quote before somebody agrees to it.
  for (const quote of [
    { totalCost: 1000 },
    { totalCost: 1000, agreedTotal: 0 },
    { totalCost: 1000, paymentSchedule: [{ id: 'd1', amount: 500, status: 'pending' }] },
    { totalCost: 1000, paymentSchedule: [{ id: 'd1', amount: 500, status: 'invoiced' }] },
    {}, null, undefined,
  ] as any[]) {
    assert.equal(priceIsLocked(quote), false, JSON.stringify(quote));
  }
});

test('an INVOICED draw does not lock it — billed is not paid', () => {
  // A draw can be invoiced and then recalled; only arrived money fixes a price.
  const lock = priceLockOf({
    totalCost: 1000,
    paymentSchedule: [{ id: 'd1', amount: 500, status: 'invoiced' }],
  });
  assert.equal(lock.locked, false);
});

/* ── what a locked quote refuses ─────────────────────────────────────────── */

test('CHANGING THE TOTAL IS REFUSED', () => {
  const conflicts = pricePatchConflicts(michael(), { totalCost: 42000 });
  assert.deepEqual(conflicts, ['totalCost']);
});

test('so is re-applying margins, which is how this happened', () => {
  /*
   * The margin panel writes all of these at once. Before this rule, pressing
   * it on Michael's quote would have moved a price a customer had already paid
   * $17,000 against.
   */
  const conflicts = pricePatchConflicts(michael(), {
    overheadPercent: 0.01, profitPercent: 0.1, contingencyPercent: 0.01,
    overheadAmount: 500, preTaxTotal: 42000, totalCost: 42000, total: 42000,
    laborBurdenPercent: 0.3,
  });
  assert.ok(conflicts.includes('totalCost'));
  assert.ok(conflicts.includes('profitPercent'));
  assert.ok(conflicts.includes('laborBurdenPercent'));
});

test('and editing the priced lines', () => {
  assert.deepEqual(
    pricePatchConflicts(michael(), { materials: [{ name: 'More tile' }] }),
    ['materials'],
  );
});

test('IT NAMES WHICH FIELDS, because a bare refusal gets worked around', () => {
  const conflicts = pricePatchConflicts(michael(), { taxRate: 0.08, discountPercent: 5 });
  assert.deepEqual(conflicts.sort(), ['discountPercent', 'taxRate']);
});

/* ── what a locked quote still allows ────────────────────────────────────── */

test('EVERYTHING THAT IS NOT THE PRICE STILL SAVES', () => {
  /*
   * A locked price is not a frozen document. Treating it as one would make a
   * job unmanageable the moment a deposit cleared — which is a worse outcome
   * than the drift being prevented.
   */
  const patch = {
    processSteps: [{ title: 'Demolition' }],
    customerSections: { materials: false },
    notes: 'Customer wants the gate hung the other way',
    clientPhone: '603-555-0101',
    status: 'approved',
    paymentSchedule: [{ id: 'deposit', amount: 17000, status: 'paid', trigger: 'On signing' }],
  };
  assert.deepEqual(pricePatchConflicts(michael(), patch), []);
});

test('A FIELD RE-SENT UNCHANGED IS NOT AN EDIT', () => {
  /*
   * Screens round-trip whole objects constantly. Refusing a save because it
   * echoed back an identical total would make a locked quote uneditable in
   * practice, which is exactly the over-reach to avoid.
   */
  const quote = michael();
  assert.deepEqual(pricePatchConflicts(quote, { totalCost: 53545.47 }), []);
  assert.deepEqual(pricePatchConflicts(quote, { totalCost: '53545.47' }), [], 'string form too');
  assert.deepEqual(pricePatchConflicts(quote, { paymentSchedule: quote.paymentSchedule }), []);
  assert.deepEqual(pricePatchConflicts(quote, { materials: undefined }), [], 'absent is not a change');
});

test('a patch that is not an object is no conflict', () => {
  for (const bad of [null, undefined, 'totalCost', 42]) {
    assert.deepEqual(pricePatchConflicts(michael(), bad as any), []);
  }
});

/* ── the field list itself ───────────────────────────────────────────────── */

test('the price fields are named explicitly, not matched by pattern', () => {
  /*
   * A regex on /total|price|money/ would also catch `priceSummary`,
   * `pricingBasis` and `totalHours`, none of which is a price — and blocking
   * those would refuse saves that have nothing to do with what is owed.
   */
  for (const notAPrice of ['priceSummary', 'pricingBasis', 'totalHours', 'processSteps', 'notes']) {
    assert.ok(!(PRICE_FIELDS as readonly string[]).includes(notAPrice), notAPrice);
  }
  for (const isAPrice of ['totalCost', 'laborBurdenAmount', 'taxRate', 'materials']) {
    assert.ok((PRICE_FIELDS as readonly string[]).includes(isAPrice), isAPrice);
  }
});
