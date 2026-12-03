/**
 * The quote adds up.
 *
 * WHAT WAS WRONG
 *
 * Eric: "on the quotes the line items are not adding up to the total on the
 * bottom."
 *
 * `applyMargins` puts overhead, profit and contingency on top of direct cost
 * and folds all three into `totalCost`. Every customer-facing surface printed
 * materials, labour, tax and credits — and nothing for the markup. On the
 * standard 10/10/5 the lines came to about 80% of the figure at the bottom,
 * so a customer adding up the quote they were sent was out by a fifth of the
 * job with nothing on the page to explain it.
 *
 * WHAT THESE ASSERT
 *
 * The chain, to the penny: lines sum to their section, the sections sum to
 * the quote's own pre-tax total, and that plus tax less credits is the stored
 * `totalCost`. Each link is a separate test because each was a separate way
 * of being a cent out, and a cent out on a document about money reads as a
 * mistake in the pricing rather than in the rounding.
 *
 * `totalCost` is never recomputed anywhere in this path. It is the figure the
 * contract, the invoice and the payment are raised from, so these tests pin
 * the displayed figures TO it rather than checking two derivations agree.
 */

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { applyMargins } from '../supabase/functions/server/quoteMargins.ts';
import { customerQuoteView } from '../supabase/functions/server/customerQuoteView.ts';
import { labourDiscountAmount } from '../supabase/functions/server/discounts.ts';
import { invoiceLinesFromQuote, invoiceAmountFromQuote } from '../src/app/lib/quoteToInvoice.ts';
import { drawToInvoice } from '../src/app/lib/drawToInvoice.ts';
import { buildPaymentSchedule } from '../src/app/lib/paymentSchedule.ts';
import { schedulePhasesOf, contractTotalOf } from '../src/app/lib/quoteToSchedule.ts';
import {
  asFraction, customerPricingOf, atCustomerPrice,
  spreadCustomerPrices, allocate, preTaxTotalOf,
} from '../supabase/functions/server/quoteCustomerPrice.ts';
import { customerLabourOf } from '../supabase/functions/server/customerQuoteView.ts';

const round2 = (n: number) => Math.round(n * 100) / 100;

/* ── the rates, read whichever way they were written ──────────────────────── */

test('ten per cent is ten per cent, written either way', () => {
  assert.equal(asFraction(10), 0.1);
  assert.equal(asFraction(0.1), 0.1);
  assert.equal(asFraction(undefined), 0);
  assert.equal(asFraction(''), 0);
  assert.equal(asFraction(-5), 0);
});

test('a quote with no rates on it is priced at cost', () => {
  const pricing = customerPricingOf({});
  assert.equal(pricing.markup, 0);
  assert.equal(pricing.factor, 1);
  assert.equal(atCustomerPrice(1234.56, pricing), 1234.56);
});

test('the standard 10/10/5 sells a dollar of cost for 1.25', () => {
  const pricing = customerPricingOf({
    overheadPercent: 0.1, profitPercent: 0.1, contingencyPercent: 0.05,
  });
  assert.equal(round2(pricing.factor), 1.25);
  assert.equal(atCustomerPrice(4000, pricing), 5000);
});

/* ── the rounding remainder has to land somewhere ─────────────────────────── */

test('scaled lines sum to the scaled total, not a cent under it', () => {
  const pricing = customerPricingOf({ overheadPercent: 7.5 });
  // Three lines whose individual roundings each lose a fraction of a cent.
  const costs = [33.33, 33.33, 33.34];
  const priced = spreadCustomerPrices(costs, pricing);
  const target = round2(100 * 1.075);
  assert.equal(round2(priced.reduce((s, v) => s + v, 0)), target);
});

test('an allocation hits its target exactly, and in proportion', () => {
  const parts = allocate([3000, 1800, 200], 6250);
  assert.equal(round2(parts.reduce((s, v) => s + v, 0)), 6250);
  // 3000/5000 of the target, to the penny.
  assert.equal(parts[0], 3750);
  assert.equal(parts[1], 2250);
  assert.equal(parts[2], 250);
});

test('the remainder goes on the largest line, where it cannot be read', () => {
  const pricing = customerPricingOf({ overheadPercent: 10 });
  const priced = spreadCustomerPrices([0.01, 0.01, 1000], pricing);
  assert.equal(round2(priced.reduce((s, v) => s + v, 0)), round2(1000.02 * 1.1));
  assert.equal(priced[0], 0.01);
  assert.equal(priced[1], 0.01);
});

test('the quote\'s own pre-tax total is preferred to a recomputed one', () => {
  const pricing = customerPricingOf({ overheadPercent: 0.1 });
  // A stored figure that does NOT match the rates. The stored one wins,
  // because it is what totalCost was built from.
  const preTax = preTaxTotalOf({ preTaxTotal: 9999.99, directCost: 1000 }, pricing);
  assert.equal(preTax, 9999.99);
});

/* ── the whole document, end to end ───────────────────────────────────────── */

/**
 * A job priced the way the estimator prices one: 10% overhead, 10% profit,
 * 5% contingency, 8.75% tax on materials, and a credit for the tiles the
 * customer bought themselves.
 */
const margins = applyMargins({
  materialsSubtotal: 4000,
  laborSubtotal: 6000,
  additionalCostsSubtotal: 125,
  creditsSubtotal: 500,
  overheadPercent: 0.1,
  profitPercent: 0.1,
  contingencyPercent: 0.05,
  taxRatePercent: 0.0875,
});

const pricedQuote = {
  id: 'q-priced',
  number: 'Q-2026-0100',
  clientName: 'Jane Homeowner',
  materials: [
    { id: 'm1', name: 'Lumber', quantity: 100, unit: 'each', unitCost: 25, totalCost: 2500, phase: 'Framing' },
    { id: 'm2', name: 'Fixings', quantity: 30, unit: 'box', unitCost: 50, totalCost: 1500, phase: 'Framing' },
  ],
  labor: [
    { id: 'l1', role: 'Carpenter', hours: 60, hourlyRate: 70, totalCost: 4200, phase: 'Framing' },
    { id: 'l2', role: 'Labourer', hours: 36, hourlyRate: 50, totalCost: 1800, phase: 'Strip out' },
  ],
  additionalCosts: [{ id: 'a1', name: 'Skip hire', amount: 125, phase: 'Strip out' }],
  credits: [{ id: 'c1', description: 'Tiles supplied by you', amount: 500 }],
  ...margins,
  materialsSubtotal: 4000,
  laborSubtotal: 6000,
  additionalCostsSubtotal: 125,
  creditsSubtotal: 500,
};

test('the sections, the tax and the credit make the total the customer is asked for', () => {
  const out = customerQuoteView(pricedQuote);
  const sum = round2(
    out.materialsSubtotal + out.laborSubtotal + out.otherCostsSubtotal
    + out.taxAmount - out.creditsSubtotal,
  );
  assert.equal(sum, out.totalCost);
  // And the total is the stored one, untouched.
  assert.equal(out.totalCost, margins.totalCost);
});

test('the markup is in the prices, and is nowhere named', () => {
  const out = customerQuoteView(pricedQuote);
  // 4000 of materials at 1.25.
  assert.equal(out.materialsSubtotal, 5000);
  assert.equal(out.laborSubtotal, 7500);
  assert.equal(out.otherCostsSubtotal, 156.25);
  const body = JSON.stringify(out);
  for (const leak of ['overhead', 'profit', 'contingency', 'margin', 'directCost']) {
    assert.ok(!body.toLowerCase().includes(leak.toLowerCase()), `${leak} must not travel`);
  }
});

test('the lines add up to the section above them', () => {
  const out = customerQuoteView(pricedQuote);
  const materials = round2(out.materials.reduce((s, m) => s + m.totalCost, 0));
  const labor = round2(out.labor.reduce((s, l) => s + l.totalCost, 0));
  assert.equal(materials, out.materialsSubtotal);
  assert.equal(labor, out.laborSubtotal);
});

test('quantity times the unit price is the amount printed beside it', () => {
  const out = customerQuoteView(pricedQuote);
  for (const m of out.materials) {
    assert.equal(round2(m.quantity * m.unitCost), m.totalCost, `${m.name} does not multiply`);
  }
  for (const l of out.labor) {
    assert.equal(round2(l.hours * l.hourlyRate), l.totalCost, `${l.role} does not multiply`);
  }
});

test('the charge-out rate is shown, never what the trade costs us', () => {
  const out = customerQuoteView(pricedQuote);
  const carpenter = out.labor.find((l) => l.role === 'Carpenter');
  assert.ok(carpenter);
  // $70 an hour of cost sells at $87.50, and the cost figure is not in the payload.
  assert.equal(carpenter.hourlyRate, 87.5);
  assert.ok(!JSON.stringify(out).includes('"hourlyRate":70'));
});

/**
 * THE SECTION TOTAL IS THE INVARIANT. WHICH ROW CARRIES IT IS ERIC’S CALL.
 *
 * This test has asserted three different things about the hidden line, and
 * the same thing about the section, every time. That is the useful shape:
 * the sum is arithmetic and does not get a vote; the presentation moved
 * twice because it was a question for the person sending the quote.
 *
 *   originally  the row was dropped and the column fell short of the total
 *   2026-11-14  the row was kept, unnamed, paying its own 1500 x 1.25
 *   2026-11-19  *"i just want it added into the total it should always be
 *               hidden"* — no row, and its 1,875 rides on the visible line
 *
 * So the visible line is now 5,000 rather than 3,125: its own 2500 x 1.25
 * plus the withheld 1500 x 1.25. The section is 5,000 in all three.
 */
test('the hidden line pays into the section, and draws no row of its own', () => {
  const withHidden = {
    ...pricedQuote,
    materials: [
      { ...pricedQuote.materials[0] },
      { ...pricedQuote.materials[1], visible: false },
    ],
  };
  const out = customerQuoteView(withHidden);

  assert.equal(out.materials.length, 1, 'only the visible line is sent');
  assert.equal(
    out.materials[0].totalCost, 5000,
    'carrying its own 2500 x 1.25 and the withheld 1500 x 1.25 with it',
  );
  assert.equal(
    out.materials.filter((m: any) => m.detailWithheld).length, 0,
    'and nothing is flagged withheld, because nothing was sent for it',
  );

  /* Unchanged in every version of this test, which is the point. */
  assert.equal(
    out.materials.reduce((s: number, m: any) => s + m.totalCost, 0), 5000,
    'the column reaches the section total',
  );
  assert.equal(out.materialsSubtotal, 5000);
});

test('an excluded line is not charged for, priced or otherwise', () => {
  const withExcluded = {
    ...pricedQuote,
    materials: [
      { ...pricedQuote.materials[0] },
      { ...pricedQuote.materials[1], included: false },
    ],
  };
  const out = customerQuoteView(withExcluded);
  assert.equal(out.materials.length, 1);
  assert.equal(out.materials[0].totalCost, 3125);
});

test('a phase total is priced too — it is all a customer gets when lines are withheld', () => {
  const phased = {
    ...pricedQuote,
    customerSections: { materials: false, labor: false, processDetail: true },
    processSteps: [
      { id: 's1', stepNumber: 1, title: 'Framing', description: 'Build', estimatedDuration: '5 days' },
      { id: 's2', stepNumber: 2, title: 'Strip out', description: 'Clear', estimatedDuration: '2 days' },
    ],
  };
  const out = customerQuoteView(phased);
  const framing = out.processSteps.find((s) => s.title === 'Framing');
  assert.ok(framing);
  // 2500 + 1500 of materials and 4200 of labour, at 1.25.
  assert.equal(framing.cost, 10250);
});

test('a quote carrying no margin is unchanged, to the penny', () => {
  const plain = {
    id: 'q-plain',
    materials: [{ id: 'm1', name: 'Lumber', quantity: 10, unit: 'each', unitCost: 25, totalCost: 250 }],
    labor: [{ id: 'l1', role: 'Carpenter', hours: 10, hourlyRate: 70, totalCost: 700 }],
    materialsSubtotal: 250,
    laborSubtotal: 700,
    taxAmount: 0,
    totalCost: 950,
  };
  const out = customerQuoteView(plain);
  assert.equal(out.materialsSubtotal, 250);
  assert.equal(out.laborSubtotal, 700);
  assert.equal(out.materials[0].unitCost, 25);
  assert.equal(out.labor[0].hourlyRate, 70);
  assert.equal(out.totalCost, 950);
});

/* ── the discount, which comes off labour and nothing else ────────────────── */

test('the discount is taken on labour, never on materials', () => {
  // The priced figures a customer sees on the job above: $5,000 of materials,
  // $7,500 of labour. Ten per cent takes $750, not $1,250.
  assert.equal(labourDiscountAmount(7500, 10), 750);
});

test('materials, permits, tax and credits are not discountable', () => {
  const out = customerQuoteView(pricedQuote);
  const taken = labourDiscountAmount(out.laborSubtotal, 10);
  // Nothing in the deduction comes from anywhere but the labour row.
  assert.equal(taken, round2(out.laborSubtotal * 0.1));
  assert.ok(taken < round2((out.materialsSubtotal + out.laborSubtotal) * 0.1));
});

test('the discount does not rise because the markup moved into the prices', () => {
  // What a subscriber used to get: 10% of materials plus labour AT COST.
  const wasBefore = round2((4000 + 6000) * 0.1);
  const out = customerQuoteView(pricedQuote);
  const now = labourDiscountAmount(out.laborSubtotal, 10);
  assert.ok(now <= wasBefore, `${now} must not exceed the old ${wasBefore}`);
});

test('a quote with no labour on it earns no discount', () => {
  assert.equal(labourDiscountAmount(0, 10), 0);
  assert.equal(labourDiscountAmount(7500, 0), 0);
  assert.equal(labourDiscountAmount(undefined, 10), 0);
  assert.equal(labourDiscountAmount(7500, -5), 0);
});

test('the percentage divides into the labour figure the customer is shown', () => {
  const out = customerQuoteView(pricedQuote);
  const taken = labourDiscountAmount(out.laborSubtotal, 15);
  assert.equal(round2(taken / out.laborSubtotal * 100), 15);
});

/* ── invoicing: what is billed is what was agreed ─────────────────────────── */

/**
 * A quote with real margins on it, phased, of the shape the estimator emits.
 *
 * The existing `drawToInvoice` fixture deliberately carries NO margin, so its
 * lines and its total agree at cost and every assertion in that file passed
 * while every real invoice undercharged. This is the shape that was broken.
 */
const phasedMargins = applyMargins({
  materialsSubtotal: 4000,
  laborSubtotal: 6000,
  additionalCostsSubtotal: 0,
  creditsSubtotal: 0,
  overheadPercent: 0.1,
  profitPercent: 0.1,
  contingencyPercent: 0.05,
  taxRatePercent: 0,
});

const jobQuote = {
  id: 'q-job',
  taxRate: 0,
  materials: [
    { name: 'Lumber', quantity: 100, unitCost: 25, totalCost: 2500, phase: 'Framing' },
    { name: 'Fixings', quantity: 30, unitCost: 50, totalCost: 1500, phase: 'Strip out' },
  ],
  labor: [
    { role: 'Carpenter', hours: 60, hourlyRate: 70, totalCost: 4200, phase: 'Framing' },
    { role: 'Labourer', hours: 36, hourlyRate: 50, totalCost: 1800, phase: 'Strip out' },
  ],
  processSteps: [{ title: 'Strip out' }, { title: 'Framing' }],
  ...phasedMargins,
  materialsSubtotal: 4000,
  laborSubtotal: 6000,
};

test('invoice lines are billed at the price, not at what the job costs us', () => {
  const lines = invoiceLinesFromQuote(jobQuote as any);
  const summed = round2(lines.reduce((s, l) => s + l.quantity * l.unit_price, 0));
  // 10,000 of direct cost at 1.25 — the figure the customer approved, not the
  // 10,000 the lines used to come to.
  assert.equal(summed, 12500);
});

test('the invoice is for the agreed total once a signature says what that is', () => {
  assert.equal(invoiceAmountFromQuote(jobQuote as any), phasedMargins.totalCost);
  const signed = { ...jobQuote, agreedTotal: 11750 };
  assert.equal(invoiceAmountFromQuote(signed as any), 11750);
});

test('a schedule apportions the agreed total, not the list price', () => {
  assert.equal(contractTotalOf(jobQuote), phasedMargins.totalCost);
  assert.equal(contractTotalOf({ ...jobQuote, agreedTotal: 11750 }), 11750);
});

test('every draw on a quote with margins is invoiced to the cent', () => {
  const schedule = buildPaymentSchedule({
    phases: schedulePhasesOf(jobQuote),
    total: contractTotalOf(jobQuote),
    depositRate: 0.3,
  });
  for (const draw of schedule) {
    const payload = drawToInvoice({ quote: jobQuote, draw });
    const serverTotal = round2(
      round2(payload.line_items.reduce((s: number, l: any) => s + l.amount, 0))
      * (1 + payload.tax_rate / 100) - payload.discount_amount,
    );
    assert.equal(serverTotal, draw.amount, `${draw.label}: server ${serverTotal} vs draw ${draw.amount}`);
    assert.ok(payload.matchesDraw, `${draw.label} must reconcile`);
  }
});

test('the discount a customer agreed reaches the invoices for the job', () => {
  // 10% off the priced labour of 7,500 is 750, and the schedule apportions
  // what is left rather than the list price.
  const agreedTotal = round2(phasedMargins.totalCost - labourDiscountAmount(7500, 10));
  const signed = { ...jobQuote, agreedTotal };
  const schedule = buildPaymentSchedule({
    phases: schedulePhasesOf(signed),
    total: contractTotalOf(signed),
    depositRate: 0.3,
  });
  const billed = round2(schedule.reduce((s, d) => s + d.amount, 0));
  assert.equal(billed, agreedTotal);
  assert.equal(round2(phasedMargins.totalCost - billed), 750);
});

/* ── saved pricing holds until it is saved again ─────────────────────────── */

/**
 * Eric, 2026-11-19: *"when i save the edits i expect that the tax and profit
 * and everything on the invoice locks unless i change and save it again"*.
 *
 * `customerPricingOf` falls back to deriving the markup from the gap between
 * direct cost and the stored total, for legacy quotes that carry margin in
 * their totals and nowhere else. The fallback fired on a stated zero, which
 * is also what a deliberate "no margin" save looks like.
 */
test('a quote that never recorded a percentage still derives its markup', () => {
  // Jason as stored: 9,860.70 of cost under a total of 14,435.81, no percentages.
  const pricing = customerPricingOf({
    materialsSubtotal: 2943.2, laborSubtotal: 6917.5, preTaxTotal: 14435.81,
  });
  assert.ok(pricing.markup > 0.46, `markup came out ${pricing.markup}`);
});

test('a saved zero holds, and is not re-derived from a stale total', () => {
  /*
   * THE CASE THAT ACTUALLY BITES.
   *
   * Saving 0/0/0 writes preTaxTotal equal to directCost, so at that moment
   * the derivation agrees and the bug is invisible. Then a line is edited:
   * the subtotals move, the stored total does not, and a gap appears that
   * nobody chose. The document used to price itself back up by it.
   */
  const saved = {
    overheadPercent: 0, profitPercent: 0, contingencyPercent: 0,
    materialsSubtotal: 2943.2, laborSubtotal: 6917.5,
    directCost: 9860.7, preTaxTotal: 9860.7, totalCost: 9860.7,
  };
  assert.equal(customerPricingOf(saved).markup, 0, 'at the moment of saving');

  // A line comes off the quote afterwards. The stored total is now stale.
  const edited = { ...saved, materialsSubtotal: 2000, laborSubtotal: 5000, directCost: 7000 };
  assert.equal(
    customerPricingOf(edited).markup, 0,
    'the margin he removed came back on its own after an edit',
  );
});

test('a saved margin is used as saved, not re-derived', () => {
  const pricing = customerPricingOf({
    overheadPercent: 0.1, profitPercent: 0.1, contingencyPercent: 0.05,
    directCost: 10000, preTaxTotal: 99999,   // a total that disagrees
  });
  assert.equal(round2(pricing.markup), 0.25, 'the percentages win over the total');
  assert.equal(pricing.factor, 1.25);
});

test('an emptied box is not a saved zero', () => {
  /*
   * A cleared input posts '', which is an absence rather than a decision —
   * so a legacy quote whose fields were blanked still derives.
   */
  const pricing = customerPricingOf({
    overheadPercent: '', profitPercent: null, contingencyPercent: undefined,
    materialsSubtotal: 2943.2, laborSubtotal: 6917.5, preTaxTotal: 14435.81,
  });
  assert.ok(pricing.markup > 0.46, `markup came out ${pricing.markup}`);
});

test('one recorded percentage locks the other two at zero', () => {
  /*
   * Profit alone at 12%, overhead and contingency never written. The quote
   * has been priced, so the total is not asked for a second opinion.
   */
  const pricing = customerPricingOf({
    profitPercent: 0.12, directCost: 10000, preTaxTotal: 14435.81,
  });
  assert.equal(round2(pricing.markup), 0.12);
});

/* ── the labour a discount comes off ─────────────────────────────────────── */

/**
 * MICHAEL SAVERSE'S QUOTE, 2026-11-30, with his 10% "Family" grant.
 *
 * Eric: "the difference is the discount so place make the scheduler add that
 * into the total."
 *
 * `labourDiscountAmount` documents its own contract — "the labour figure passed
 * in is the one the CUSTOMER SEES, markup included, so the percentage divides
 * into the row printed above the discount". The PDF honoured it. The quote
 * editor passed the bare `laborSubtotal`, so one grant produced two discounts:
 *
 *     bare labour      15,140.00 × 10% = 1,514.00 → draws billed 52,031.47
 *     customer labour  22,762.90 × 10% = 2,276.29 → agreed total 51,269.18
 *
 * 762.29 apart — the markup on the discount — on a quote he had taken $17,000
 * against.
 */
const michaelQuote = {
  materialsSubtotal: 20474,
  laborSubtotal: 15140,
  laborBurdenAmount: 15140,
  additionalCostsSubtotal: 0,
  overheadPercent: 0.01,
  contingencyPercent: 0.01,
  preTaxTotal: 53545.47,
  totalCost: 53545.47,
  materials: [{ name: 'Materials', quantity: 1, unitCost: 20474, included: true }],
  labor: [{ role: 'Crew', hours: 1, hourlyRate: 15140, included: true }],
};

test('CUSTOMER LABOUR IS THE MARKED-UP FIGURE, not the bare subtotal', () => {
  const customerLabour = customerLabourOf(michaelQuote);
  assert.ok(
    customerLabour > michaelQuote.laborSubtotal,
    `expected more than the bare 15,140, got ${customerLabour}`,
  );
  /*
   * 22,762.91 is not a figure chosen here. It is what acceptance stamped on
   * his record as `agreedDiscount.labourShown` when his deposit settled, and
   * therefore what was printed on the document he read. His stored total is
   * 1.50349x the row baseline, so labour carries that spread too.
   */
  assert.equal(customerLabour, 22762.91);
});

test("AND THE DISCOUNT OFF IT MATCHES HIS AGREED TOTAL", () => {
  const discount = labourDiscountAmount(customerLabourOf(michaelQuote), 10);
  assert.equal(discount, 2276.29);
  // Which is exactly what `agreedTotal` was stamped at when his deposit settled.
  assert.equal(
    Math.round((michaelQuote.totalCost - discount) * 100) / 100,
    51269.18,
  );
});

test('the bare subtotal would have under-discounted by the markup', () => {
  // The bug, stated as arithmetic so a regression is recognisable.
  const wrong = labourDiscountAmount(michaelQuote.laborSubtotal, 10);
  const right = labourDiscountAmount(customerLabourOf(michaelQuote), 10);
  assert.equal(wrong, 1514);
  assert.equal(Math.round((right - wrong) * 100) / 100, 762.29);
});

test('an unticked labour row takes its share of the discount with it', () => {
  /*
   * Only when the labour is CARRIED BY THE LINES. `customerQuoteView` reads
   * a stored `laborSubtotal` in preference to summing rows — the comment at
   * its `laborCost` says why, and that precedence is deliberate: the stored
   * figure is what the total was built from. So the fixture here has no
   * stored subtotal, which is the shape a hand-assembled quote has, and the
   * shape where unticking a row is the only way the number can move.
   */
  const lines = (included: boolean) => ({
    materials: [{ name: 'Materials', quantity: 1, unitCost: 10000, totalCost: 10000, included: true }],
    additionalCostsSubtotal: 0,
    overheadPercent: 0.01,
    contingencyPercent: 0.01,
    labor: [
      { role: 'Crew', hours: 1, hourlyRate: 10000, totalCost: 10000, included: true },
      { role: 'Extra', hours: 1, hourlyRate: 5140, totalCost: 5140, included },
    ],
    /*
     * Materials are here because labour's customer price is its SHARE of the
     * total. On a quote that is nothing but labour the share is all of it
     * whichever rows are ticked, so the two readings come out identical and
     * the test proves nothing. There has to be something else on the quote
     * for labour's slice of it to shrink.
     */
    preTaxTotal: 25140,
    totalCost: 25140,
  });
  const all = customerLabourOf(lines(true));
  const some = customerLabourOf(lines(false));
  assert.ok(all > 0, `expected a base off the lines, got ${all}`);
  assert.ok(some < all, `unticked row should lower the base: ${some} vs ${all}`);
});

test('a stored labour subtotal outranks the rows, and that is the contract', () => {
  /*
   * Stated so the precedence is not "fixed" later by somebody reading the
   * test above and assuming rows always win. Michael's record stores
   * `laborSubtotal: 15140`; unticking a row on it changes the drawn column,
   * not the discount base, because the base has to agree with the
   * `agreedTotal` he has already paid against.
   */
  const withHidden = {
    ...michaelQuote,
    labor: [
      { role: 'Crew', hours: 1, hourlyRate: 10000, included: true },
      { role: 'Extra', hours: 1, hourlyRate: 5140, included: false },
    ],
  };
  assert.equal(customerLabourOf(withHidden), customerLabourOf(michaelQuote));
});

test('no labour, no discount base, and no crash', () => {
  for (const quote of [{}, null, undefined, { laborSubtotal: 0 }] as any[]) {
    assert.equal(customerLabourOf(quote), 0, JSON.stringify(quote));
    assert.equal(labourDiscountAmount(customerLabourOf(quote), 10), 0);
  }
});
