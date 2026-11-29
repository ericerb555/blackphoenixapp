/**
 * What survives being saved.
 *
 * WHAT WAS WRONG
 *
 * `normalizeQuoteDoc` rebuilds a quote field by field, so anything it does not
 * name is dropped silently. The money was not named: materials, labour, every
 * subtotal, the tax, `totalCost`, and all six margin fields went in and did not
 * come out.
 *
 * MEASURED 2026-11-11 — the saved company rates are 15/20/10/20 and
 * `quote-generator.tsx` has stamped margins through `applyMargins` since 9
 * October, yet not one quote in production carried `overheadAmount`,
 * `profitAmount`, `contingencyAmount` or `preTaxTotal`. Every quote this
 * company has sent was priced at cost.
 *
 * It also explains `total` drifting from `totalCost`: `total` was on the list
 * and `totalCost` was not, so creation kept the legacy spelling and discarded
 * the maintained one.
 *
 * The whitelist itself is right and stays — a field added to a record later
 * should be absent by default rather than stored by default. What it needed
 * was the money on it, and an assertion per field so the eighth instance of
 * this does not happen quietly.
 */

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { normalizeQuoteDoc } from '../supabase/functions/server/quoteDoc.ts';
import { applyMargins } from '../supabase/functions/server/quoteMargins.ts';
import { quoteTotal } from '../supabase/functions/server/quoteTotal.ts';

/** A quote exactly as `quote-generator.tsx` emits one. */
const margins = applyMargins({
  materialsSubtotal: 4000,
  laborSubtotal: 6000,
  additionalCostsSubtotal: 125,
  creditsSubtotal: 0,
  overheadPercent: 0.1,
  profitPercent: 0.1,
  contingencyPercent: 0.05,
  taxRatePercent: 0.0875,
});

const generated = {
  id: 'q-1',
  number: 'Q-2026-0100',
  clientName: 'Jane Homeowner',
  pricingBasis: 'estimator',
  taxRate: 0.0875,
  materials: [{ name: 'Lumber', quantity: 100, unitCost: 25, totalCost: 2500, phase: 'Framing' }],
  labor: [{ role: 'Carpenter', hours: 60, hourlyRate: 70, totalCost: 4200, phase: 'Framing' }],
  additionalCosts: [{ id: 'a1', name: 'Skip hire', amount: 125, phase: 'Strip out' }],
  materialsSubtotal: 4000,
  laborSubtotal: 6000,
  additionalCostsSubtotal: 125,
  ...margins,
};

test('the line items survive being saved', () => {
  const doc = normalizeQuoteDoc(generated);
  assert.equal(doc.materials.length, 1);
  assert.equal(doc.labor.length, 1);
  assert.equal(doc.additionalCosts.length, 1);
  assert.equal(doc.materials[0].totalCost, 2500);
  assert.equal(doc.labor[0].hourlyRate, 70);
});

test('every subtotal survives being saved', () => {
  const doc = normalizeQuoteDoc(generated);
  assert.equal(doc.materialsSubtotal, 4000);
  assert.equal(doc.laborSubtotal, 6000);
  assert.equal(doc.additionalCostsSubtotal, 125);
  assert.equal(doc.taxAmount, margins.taxAmount);
});

test('the margin survives being saved — the whole point', () => {
  const doc = normalizeQuoteDoc(generated);
  assert.equal(doc.overheadPercent, 0.1);
  assert.equal(doc.profitPercent, 0.1);
  assert.equal(doc.contingencyPercent, 0.05);
  assert.equal(doc.overheadAmount, margins.overheadAmount);
  assert.equal(doc.profitAmount, margins.profitAmount);
  assert.equal(doc.contingencyAmount, margins.contingencyAmount);
  assert.equal(doc.directCost, margins.directCost);
  assert.equal(doc.preTaxTotal, margins.preTaxTotal);
});

test('both totals survive, and they agree on the way in', () => {
  const doc = normalizeQuoteDoc({ ...generated, total: margins.totalCost });
  assert.equal(doc.totalCost, margins.totalCost);
  assert.equal(doc.total, margins.totalCost);
  assert.equal(quoteTotal(doc), margins.totalCost);
});

test('a saved quote still prices the same as the one that was generated', () => {
  const doc = normalizeQuoteDoc(generated);
  const resaved = normalizeQuoteDoc(doc);
  // Saving twice must not shave anything off — the shape is now a fixed point.
  assert.deepEqual(
    [resaved.materialsSubtotal, resaved.laborSubtotal, resaved.preTaxTotal, resaved.totalCost],
    [doc.materialsSubtotal, doc.laborSubtotal, doc.preTaxTotal, doc.totalCost],
  );
});

test('what the customer signed for survives being saved', () => {
  const signed = {
    ...generated,
    agreedTotal: 11750,
    agreedAt: '2026-11-11T23:00:00.000Z',
    agreedDiscount: { percent: 10, amount: 750, appliesTo: 'labour', labourShown: 7500, components: [] },
  };
  const doc = normalizeQuoteDoc(signed);
  assert.equal(doc.agreedTotal, 11750);
  assert.equal(doc.agreedAt, '2026-11-11T23:00:00.000Z');
  assert.equal(doc.agreedDiscount.amount, 750);
  // And it is what every downstream figure is taken from.
  assert.equal(quoteTotal(doc), 11750);
});

test('absent margin stays absent — no default is invented on save', () => {
  const handBuilt = {
    id: 'q-2',
    materials: [{ name: 'Lumber', totalCost: 500 }],
    labor: [],
    materialsSubtotal: 500,
    laborSubtotal: 0,
    totalCost: 500,
  };
  const doc = normalizeQuoteDoc(handBuilt);
  assert.equal(doc.overheadPercent, 0);
  assert.equal(doc.profitAmount, 0);
  assert.equal(doc.contingencyAmount, 0);
  assert.equal(doc.totalCost, 500);
});

test('the whitelist is still a whitelist', () => {
  // The property that makes this file worth having: a field nobody has decided
  // to store does not get stored just because a caller sent it.
  const doc: any = normalizeQuoteDoc({ ...generated, ourCost: 2100, margin: 0.42 });
  assert.equal(doc.ourCost, undefined);
  assert.equal(doc.margin, undefined);
});

test('saving a quote gives every phase its stage', () => {
  // The Q-2026-0002 shape: a line tagged to a phase the steps never listed.
  const doc: any = normalizeQuoteDoc({
    id: 'q-phases',
    processSteps: [{ title: 'Framing', stepNumber: 1 }, { title: 'Painting', stepNumber: 2 }],
    materials: [
      { name: 'Timber', phase: 'Framing', totalCost: 900 },
      { name: 'Drywall', phase: 'Boarding', totalCost: 240 },
    ],
    labor: [{ role: 'Painter', phase: 'Painting', hours: 8, hourlyRate: 60, totalCost: 480 }],
  });
  const titles = doc.processSteps.map((s: any) => s.title);
  // Inserted where its own line puts it, not appended after everything.
  assert.deepEqual(titles, ['Framing', 'Boarding', 'Painting']);
  // And the money is untouched by any of it.
  assert.equal(doc.materials.length, 2);
  assert.equal(doc.labor.length, 1);
});

test('a quote whose phases are all listed is saved unchanged', () => {
  const steps = [{ title: 'Framing', stepNumber: 1 }];
  const doc: any = normalizeQuoteDoc({
    id: 'q-tidy',
    processSteps: steps,
    materials: [{ name: 'Timber', phase: 'Framing', totalCost: 900 }],
    labor: [],
  });
  assert.deepEqual(doc.processSteps, steps);
});

/* ── the legacy total can no longer drift from the maintained one ────────── */

test('a stale `total` is corrected on the way in, not carried', () => {
  // Q-2026-0003 as it actually sat in production: six thousand dollars of
  // disagreement, which `handleConvertToContract` would have put on a contract.
  const doc: any = normalizeQuoteDoc({
    id: 'q-drift', totalCost: 18954.13, total: 24978.17,
    materials: [], labor: [],
  });
  assert.equal(doc.totalCost, 18954.13);
  assert.equal(doc.total, 18954.13, 'the legacy field IS the maintained one');
});

test('the drift cannot come back on a later save', () => {
  // The shape that produced it: an edit recomputes totalCost and sends the
  // OLD total alongside it.
  const first: any = normalizeQuoteDoc({ id: 'q', totalCost: 10000, total: 10000, materials: [], labor: [] });
  const edited: any = normalizeQuoteDoc({ ...first, totalCost: 12666.13 });
  assert.equal(edited.total, 12666.13);
  assert.equal(quoteTotal(edited), 12666.13);
});

test('a quote old enough to have only `total` keeps it', () => {
  // Pinning it to zero would leave such a record with no figure at all.
  const doc: any = normalizeQuoteDoc({ id: 'q-old', total: 7400, materials: [], labor: [] });
  assert.equal(doc.total, 7400);
  assert.equal(quoteTotal(doc), 7400);
});

test('a signed quote still reports what was agreed, not the list price', () => {
  const doc: any = normalizeQuoteDoc({
    id: 'q-signed', totalCost: 12500, total: 12500, agreedTotal: 11750,
    materials: [], labor: [],
  });
  assert.equal(doc.total, 12500, 'the legacy field tracks totalCost');
  assert.equal(quoteTotal(doc), 11750, 'and the agreed total still wins over both');
});

/*
 * Two more fields the whitelist was dropping, found while planning the photo
 * estimator. Same failure as the money above: named nowhere, so saved never.
 */

test('an expiry survives being saved, because the PDF prints it', () => {
  const doc: any = normalizeQuoteDoc({ validUntil: '2026-12-14', materials: [], labor: [] });
  assert.equal(doc.validUntil, '2026-12-14');
});

test('a photo takeoff keeps its own basis and is not folded into the estimator', () => {
  assert.equal(normalizeQuoteDoc({ pricingBasis: 'photo-takeoff' } as any).pricingBasis, 'photo-takeoff');
  assert.equal(normalizeQuoteDoc({ pricingBasis: 'estimator' } as any).pricingBasis, 'estimator');
  assert.equal(normalizeQuoteDoc({ pricingBasis: 'invented' } as any).pricingBasis, '',
    'an unknown basis is still absent rather than trusted');
});

/**
 * The burden is the part of `directCost` that has no line.
 *
 * `directCost` is materials + (labour + burden) + soft costs, and
 * `laborSubtotal` stays the wage bill on purpose. A saved quote that drops
 * `laborBurdenAmount` therefore cannot be reconciled from its own contents:
 * the rows are short of `directCost` and nothing names the gap.
 *
 * That gap printed Q-2026-0006 at $10,827.13 under a total of $13,345.11 on
 * 2026-11-19, because the only way to read it was as work removed.
 */
test('the labour burden survives being saved', () => {
  const doc: any = normalizeQuoteDoc({
    materialsSubtotal: 2943.2,
    laborSubtotal: 6917.5,
    additionalCostsSubtotal: 550,
    laborBurdenAmount: 2421.13,
    directCost: 12831.83,
    totalCost: 13345.11,
  });
  assert.equal(doc.laborBurdenAmount, 2421.13);
  // And the record now reconciles: rows + burden === directCost.
  const rows = doc.materialsSubtotal + doc.laborSubtotal + doc.additionalCostsSubtotal;
  assert.equal(Math.round((rows + doc.laborBurdenAmount) * 100) / 100, doc.directCost);
});

test('no burden saves as zero, not as a missing field', () => {
  const doc: any = normalizeQuoteDoc({ materialsSubtotal: 100, laborSubtotal: 200 });
  assert.equal(doc.laborBurdenAmount, 0);
  // The PERCENT is the override and must stay absent — only the amount is
  // a computed figure that collapses to zero.
  assert.equal(doc.laborBurdenPercent, null);
});

/**
 * A PAID DRAW KEEPS THE PROOF IT WAS PAID.
 *
 * Eric, 2026-11-29: the quote link now takes the deposit and the final
 * payment. `withDrawPaid` stamps `paidAt` and `paymentId` on the draw when
 * Stripe confirms the money, and this whitelist did not name either — so
 * `status: 'paid'` survived an editor save and the timestamp and the payment
 * id did not. The record would still have said paid, with nothing to say when
 * or by what, the next time anybody opened the quote.
 */
test('a settled draw keeps its paidAt and its paymentId through a save', () => {
  const doc: any = normalizeQuoteDoc({
    paymentSchedule: [
      { id: 'demo-d1', type: 'deposit', label: 'Deposit', amount: 5, status: 'paid', paidAt: '2026-11-29T12:00:00.000Z', paymentId: 'pay_abc' },
      { id: 'demo-d2', type: 'balance', label: 'Final payment', amount: 5, status: 'pending' },
    ],
  });
  assert.equal(doc.paymentSchedule[0].status, 'paid');
  assert.equal(doc.paymentSchedule[0].paidAt, '2026-11-29T12:00:00.000Z');
  assert.equal(doc.paymentSchedule[0].paymentId, 'pay_abc');
  assert.equal(doc.paymentSchedule[0].id, 'demo-d1', 'and the id the payment names it by');
  // An unpaid draw gains neither field rather than gaining an empty one.
  assert.equal(doc.paymentSchedule[1].paidAt, undefined);
  assert.equal(doc.paymentSchedule[1].paymentId, undefined);
});
