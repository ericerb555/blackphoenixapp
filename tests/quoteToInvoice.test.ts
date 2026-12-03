/**
 * One real job, quote through to invoice.
 *
 * The case Eric described: a homeowner buys their own flooring, we install it,
 * and they are credited for what they bought. Every number below can be
 * checked by hand, which is the point — this is the arithmetic that reaches a
 * customer, and until now the only way to see it was to click through the app
 * signed in and hope.
 *
 * The job:
 *
 *   Underlayment      40 sq yd @ $12.50   =  $500.00   taxable
 *   Trim & fixings     1 lot   @ $180.00  =  $180.00   taxable
 *   Fitting           16 hrs   @ $85.00   = $1,360.00  NOT taxable
 *   Credit: their own flooring            − $1,240.00  taxable
 *
 * The totals those lines produce are asserted where they are actually
 * computed — on the screens. What is proven here is the conversion: that
 * every part of the quote arrives, and that each line carries the right
 * answer to "is this taxable", which nothing downstream can work out.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  invoiceLinesFromQuote, invoiceAmountFromQuote,
} from '../src/app/lib/quoteToInvoice.ts';

const job = {
  taxRate: 0.08,
  totalCost: 800,
  materials: [
    { name: 'Underlayment', unit: 'sq yd', quantity: 40, unitCost: 12.5 },
    { name: 'Trim & fixings', quantity: 1, unitCost: 180 },
  ],
  labor: [
    { role: 'Flooring fitter', hours: 16, hourlyRate: 85 },
  ],
  credits: [
    {
      description: 'Customer-supplied flooring',
      amount: 1240,
      reason: 'Bought their own at Home Depot',
    },
  ],
};

/* ── the lines ───────────────────────────────────────────────────────────── */

test('every part of the quote reaches the invoice as its own line', () => {
  const lines = invoiceLinesFromQuote(job);
  assert.equal(lines.length, 4, 'two materials, one labour, one credit');
  assert.deepEqual(lines.map(l => l.line_number), [1, 2, 3, 4]);
});

test('the material lines read as the customer saw them on the quote', () => {
  const [underlay, trim] = invoiceLinesFromQuote(job);
  assert.equal(underlay.description, 'Underlayment (sq yd)');
  assert.equal(underlay.quantity, 40);
  assert.equal(underlay.unit_price, 12.5);
  assert.equal(trim.description, 'Trim & fixings');
});

test('materials are taxable and labour is not', () => {
  const lines = invoiceLinesFromQuote(job);
  assert.ok(lines[0].is_taxable && lines[1].is_taxable, 'materials carry sales tax');
  assert.equal(lines[2].is_taxable, false,
    'labour is a service — the default is taxable, so forgetting charges tax on it');
  assert.match(lines[2].description, /^Labor —/);
});

test('the credit arrives negative, and taxable, so it takes its tax with it', () => {
  const credit = invoiceLinesFromQuote(job)[3];
  assert.equal(credit.unit_price, -1240);
  assert.ok(credit.is_taxable,
    'material leaving the bill takes its tax with it; otherwise we tax what we no longer sell');
  assert.match(credit.description, /Customer-supplied flooring/);
});

/* ── what the invoice is for ─────────────────────────────────────────────── */

test('the invoice bills the quoted price, never the budget', () => {
  assert.equal(invoiceAmountFromQuote(job, 500000), 800,
    'estimatedValue is what they said they could spend, not what they agreed to pay');
});

test('with no quote at all, the budget is the only figure there is', () => {
  assert.equal(invoiceAmountFromQuote(null, 1200), 1200);
  assert.equal(invoiceAmountFromQuote({ materials: [] }, 1200), 1200);
});

/* ── and the shapes that turn up in real stored data ─────────────────────── */

test('the older field names are read too', () => {
  const older = {
    materials: [{ description: 'Sheet goods', quantity: 2, unitPrice: 45 }],
    laborItems: [{ description: 'Install', hours: 4, unitPrice: 90 }],
  };
  const lines = invoiceLinesFromQuote(older);
  assert.equal(lines[0].unit_price, 45);
  assert.equal(lines[1].unit_price, 90);
  assert.equal(lines[1].is_taxable, false);
});

test('an empty quote produces no lines rather than a phantom one', () => {
  assert.deepEqual(invoiceLinesFromQuote({}), []);
  assert.deepEqual(invoiceLinesFromQuote(null), []);
});

test('a missing quantity bills one, not zero', () => {
  const lines = invoiceLinesFromQuote({ materials: [{ name: 'Delivery', unitCost: 75 }] });
  assert.equal(lines[0].quantity, 1, 'defaulting to zero would silently drop the charge');
  assert.equal(lines[0].unit_price, 75);
});

/* ── the column has to foot to what the customer agreed ──────────────────── */

/**
 * MICHAEL SAVERSE'S QUOTE, MEASURED IN PRODUCTION 2026-11-29.
 *
 *   lines at cost         35,614.00   materials 20,474 + labour 15,140
 *   labour burden         15,140.00   as much again as the wages
 *   the customer agreed   53,545.47
 *
 * The builder used to multiply each cost by `pricing.factor`, which here is
 * 1.02 — overhead 1% plus contingency 1%. So the invoice came to 36,326.28
 * against a quote of 53,545.47 and under-billed the job by $17,219.19.
 *
 * The factor cannot carry it. `directCostOf` excludes `laborBurdenAmount`, so
 * the derived markup never sees the burden, and a burden has no row of its own
 * to sit on. The rest is margin living in the stored total and in no percentage
 * field at all.
 *
 * Eric, on which total was right: "the 53545 is the correct one."
 */
const michael = {
  materials: [
    { name: 'Composite Decking', unit: 'each', quantity: 60, unitCost: 58.30 },
    { name: 'Front Door', unit: 'each', quantity: 1, unitCost: 2902.70 },
    { name: 'Lumber', unit: 'unit', quantity: 30, unitCost: 580.00 },
  ],
  labor: [
    { role: 'Carpenter', hours: 100, hourlyRate: 100 },
    { role: 'Fence Installer', hours: 53, hourlyRate: 100 },
  ],
  materialsSubtotal: 20474,
  laborSubtotal: 15140,
  laborBurdenAmount: 15140,
  additionalCostsSubtotal: 0,
  overheadAmount: 507.54,
  overheadPercent: 0.01,
  contingencyPercent: 0.01,
  preTaxTotal: 53545.47,
  totalCost: 53545.47,
};

const foots = (lines: any[]) =>
  Math.round(lines.reduce((s, l) => s + l.amount, 0) * 100) / 100;

test("MICHAEL'S INVOICE FOOTS TO THE QUOTE, not to cost plus two percent", () => {
  const lines = invoiceLinesFromQuote(michael as any);
  assert.equal(foots(lines), 53545.47);
  // The old behaviour, named so a regression is recognisable rather than just red.
  assert.notEqual(foots(lines), 36326.28);
});

test('THE BURDEN REACHES THE CUSTOMER, because it is real cost with no row', () => {
  // Strip the burden and the same lines must come to less. If this passes with
  // the burden ignored, the apportionment is not reading it.
  const withoutBurden = {
    ...michael, laborBurdenAmount: 0,
    preTaxTotal: 38405.47, totalCost: 38405.47,
  };
  assert.equal(foots(invoiceLinesFromQuote(withoutBurden as any)), 38405.47);
  assert.ok(foots(invoiceLinesFromQuote(michael as any)) > 38405.47);
});

test('every line carries its own money, and it divides by the quantity', () => {
  const lines = invoiceLinesFromQuote(michael as any);
  for (const line of lines) {
    assert.ok(Number.isFinite(line.amount), line.description);
    // unit_price is for display; a 60-unit line rounded to the cent and
    // multiplied back would not be the share, which is why amount is carried.
    const impliedFromUnit = Math.round(line.unit_price * line.quantity * 100) / 100;
    assert.ok(Math.abs(impliedFromUnit - line.amount) < 0.6,
      `${line.description}: unit price should still read sensibly`);
  }
});

test('labour is still untaxed and materials still taxed', () => {
  // The apportionment must not have disturbed what it means to be a line.
  const lines = invoiceLinesFromQuote(michael as any);
  for (const line of lines) {
    assert.equal(line.is_taxable, !line.description.startsWith('Labor —'), line.description);
  }
});

test('A CREDIT STAYS AT FACE VALUE and outside the apportionment', () => {
  /*
   * `preTaxTotal` is the total BEFORE credits. Folding a credit into the
   * apportionment would deduct it AND shrink every other line to make room for
   * it, charging the customer for their own supplied material twice over.
   */
  const withCredit = { ...michael, credits: [{ description: 'Customer supplied door', amount: 3000 }] };
  const lines = invoiceLinesFromQuote(withCredit as any);
  const credit = lines.find((l) => l.description === 'Customer supplied door');
  assert.equal(credit!.amount, -3000);
  const priced = lines.filter((l) => l.amount > 0);
  assert.equal(foots(priced), 53545.47, 'the priced lines still foot to the agreed total');
  assert.equal(foots(lines), 50545.47, 'and the credit comes off the bottom');
});

test('an unpriced quote is not apportioned to nothing', () => {
  // No stored total: `preTaxTotalOf` falls back to cost times factor, which is
  // the old behaviour and the right one when there is no agreed figure to hit.
  const unpriced = {
    materials: [{ name: 'Lumber', quantity: 10, unitCost: 100 }],
    labor: [], materialsSubtotal: 1000, laborSubtotal: 0,
  };
  const lines = invoiceLinesFromQuote(unpriced as any);
  assert.equal(lines.length, 1);
  assert.ok(foots(lines) >= 1000, 'at least cost, never zero');
});

test('a quote with no lines yields no lines rather than throwing', () => {
  assert.deepEqual(invoiceLinesFromQuote({ totalCost: 500 } as any), []);
  assert.deepEqual(invoiceLinesFromQuote(null), []);
});
