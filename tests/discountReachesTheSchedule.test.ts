/**
 * A discount has to reach the payment schedule, not just the quote.
 *
 * Eric, 2026-11-30: "when i have discounts added to the quote it needs to be
 * listed and deducted from payment scheduler".
 *
 * WHAT WAS WRONG. The editor apportioned `contractTotal`, which is the price
 * BEFORE any discount. So a 10% labour discount on a $20,000 job produced
 * draws adding up to $20,000 while the customer's own copy showed the
 * discounted figure and they signed for THAT — and every invoice raised off
 * those draws billed back the discount they had just been given. The
 * arithmetic was never wrong; it was apportioning the wrong number.
 *
 * `contractTotalOf` already prefers `agreedTotal` once a quote is signed,
 * which is why this never bit on a signed job. The gap was the window where
 * it matters most: the quote is being built, the discount has just been
 * added, and the schedule is written before anybody sees it.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { labourDiscountAmount } from '../supabase/functions/server/discounts.ts';
import { customerLabourOf } from '../supabase/functions/server/customerQuoteView.ts';
import { contractTotalOf } from '../src/app/lib/quoteToSchedule.ts';

const editor = readFileSync('src/app/components/QuoteToContractEditor.tsx', 'utf8')
  .split('\r\n').join('\n');

test('THE SCHEDULE APPORTIONS THE DISCOUNTED FIGURE', () => {
  // Every place the schedule divides up money now uses `scheduleBase`.
  assert.match(editor, /const scheduleBase = Math\.max\(0, Math\.round\(\(contractTotal - discountAmount\) \* 100\) \/ 100\);/);

  for (const call of [
    'withBalancedFinal(draws, scheduleBase)',
    'withBalancedFinal(paymentSchedule, scheduleBase)',
    'balanceDraws(paymentSchedule, scheduleBase)',
    'amountForPercent(scheduleBase, Number(value))',
    'total: scheduleBase,',
  ]) {
    assert.ok(editor.includes(call), `the schedule should use: ${call}`);
  }

  // And nothing in the schedule still divides up the pre-discount figure.
  for (const stale of [
    'withBalancedFinal(draws, contractTotal)',
    'balanceDraws(paymentSchedule, contractTotal)',
    'amountForPercent(contractTotal,',
  ]) {
    assert.ok(!editor.includes(stale), `should no longer use: ${stale}`);
  }
});

test('the discount panel still divides into the PRE-discount total', () => {
  /*
   * The percentage is OF the quote, so the panel that resolves it must keep
   * the undiscounted figure. Feeding it `scheduleBase` would compound: each
   * render would take a discount off an already-discounted number.
   */
  assert.match(editor, /total=\{contractTotal\}/);
});

test('AND IT IS LISTED, because a smaller set of draws looks like a fault', () => {
  // A schedule whose draws quietly add up to less than the quote's headline
  // total reads as an arithmetic error rather than a discount.
  const banner = editor.slice(editor.indexOf('THE DISCOUNT, ON THE SCHEDULE ITSELF'));
  const body = banner.slice(0, 2200);
  assert.match(body, /discountAmount > 0/, 'shown only when one applies');
  assert.match(body, /Quote total/);
  assert.match(body, /less discount/);
  assert.match(body, /Draws apportion/);
  // It names the percentage and what it is of, so the figure can be checked.
  assert.match(body, /% of labour/);
});

test('the arithmetic is the SHARED function, not a second copy', () => {
  // Two screens computing a price two ways is how they come to disagree.
  assert.match(editor, /import \{ labourDiscountAmount \}/);
  assert.match(editor, /const discountAmount = labourDiscountAmount\(/);
  /*
   * And the BASE is the shared one too. This assertion used to read
   * `Number((currentQuote as any)?.laborSubtotal) || 0` — the bare cost of
   * the labour, not the figure printed on the customer's copy. The comment
   * beside it already said "labour at the customer price"; the code did not
   * do that, and the test froze the wrong half in place.
   */
  assert.match(editor, /customerLabourOf\(currentQuote\),/, 'labour at the customer price');
  assert.ok(
    !editor.includes('Number((currentQuote as any)?.laborSubtotal) || 0,'),
    'the bare subtotal must not be the discount base',
  );
  assert.match(editor, /quoteDiscount\?\.percent \|\| 0,/, 'and the resolved percentage');
});

/* ── the arithmetic itself, on the figures that caused this ──────────────── */

test('a 10% labour discount comes off the draws, not the headline', () => {
  const quote = { totalCost: 20000, laborSubtotal: 8000 };
  const discount = labourDiscountAmount(quote.laborSubtotal, 10);
  assert.equal(discount, 800);
  const base = Math.max(0, Math.round((contractTotalOf(quote) - discount) * 100) / 100);
  assert.equal(contractTotalOf(quote), 20000, 'the quote still says what it says');
  assert.equal(base, 19200, 'and the draws add up to what is actually owed');
});

test('a discount bigger than the job cannot produce negative draws', () => {
  // The cap lives where the percentage is resolved, but the floor belongs
  // here: a schedule of negative draws would invoice money back out.
  const quote = { totalCost: 500, laborSubtotal: 5000 };
  const discount = labourDiscountAmount(quote.laborSubtotal, 100);
  const base = Math.max(0, Math.round((contractTotalOf(quote) - discount) * 100) / 100);
  assert.equal(base, 0);
});

test('no discount leaves the schedule exactly as it was', () => {
  // The common case, and it must not move by a penny.
  const quote = { totalCost: 13643.09, laborSubtotal: 8000 };
  const discount = labourDiscountAmount(quote.laborSubtotal, 0);
  assert.equal(discount, 0);
  assert.equal(
    Math.max(0, Math.round((contractTotalOf(quote) - discount) * 100) / 100),
    13643.09,
  );
});

test('a SIGNED quote keeps apportioning what the customer agreed to', () => {
  /*
   * `agreedTotal` is stamped at signature so a grant expiring next month
   * cannot change the price of a job somebody already agreed. Subtracting
   * today's discount from it again would discount it twice — which is why
   * the stamp wins in `contractTotalOf` and the discount resolves to nothing
   * on a signed quote.
   */
  const signed = { agreedTotal: 18000, totalCost: 20000, laborSubtotal: 8000 };
  assert.equal(contractTotalOf(signed), 18000);
});

/* ── back to the invoice a draw raised ──────────────────────────────────── */

test('AN INVOICED DRAW LINKS TO THAT INVOICE, not to a list', () => {
  /*
   * Eric, 2026-11-30: "i can pull that ivoice back in the quote editor yet?"
   * and then "yes add the deep link to open that invoice".
   *
   * Raising an invoice from a draw marked it `invoiced` and stored the invoice
   * id on it — the trail was in the data and nothing surfaced it, so the only
   * way back was the invoices page and a hunt by customer name.
   */
  assert.match(editor, /\(draw as any\)\.invoiceId && \(/, 'only a draw that raised one');
  assert.match(editor, /\/invoices-new\?invoice=\$\{encodeURIComponent\(String\(\(draw as any\)\.invoiceId\)\)\}/);
  // The job filter rides along, so closing the preview leaves this job's
  // invoices on screen rather than every invoice ever raised.
  assert.match(editor, /&project=\$\{encodeURIComponent\(String\(workRequest\.id \|\| ''\)\)\}/);
});

test('the invoices page opens it AFTER the list has loaded', () => {
  /*
   * The invoices arrive asynchronously. A lookup that ran once on mount would
   * find nothing and silently do nothing, which is indistinguishable from a
   * broken link — so the effect depends on the list and waits for it.
   */
  const page = readFileSync('src/app/pages/InvoicesNew.tsx', 'utf8')
    .split('\r\n').join('\n');
  assert.match(page, /\}, \[deepLinkedInvoice, invoices\]\);/, 'it waits for the invoices');
  assert.match(page, /if \(!deepLinkedInvoice \|\| openedDeepLink\.current \|\| !invoices\.length\) return;/);

  // Once per id: without the guard, closing the preview re-opens it on the
  // next render and the only way out of the screen is the back button.
  assert.match(page, /const openedDeepLink = useRef\(false\);/);
  assert.match(page, /openedDeepLink\.current = true;/);

  // Matched on either the id or the human invoice number, because a link
  // pasted from a document carries the number.
  assert.match(page, /String\(inv\?\.invoice_number \|\| ''\) === deepLinkedInvoice/);

  // A miss is SAID, not swallowed. "Nothing happened" is the one response
  // that leaves somebody clicking the link again.
  assert.match(page, /That invoice could not be found\./);
});


/* ── Michael Saverse, 2026-11-30, and why the base had to change ─────────── */

test('THE DRAWS FOOT TO THE TOTAL HE ACCEPTED, not 762.29 above it', () => {
  /*
   * Eric: "the difference is the discount so place make the scheduler add
   * that into the total."
   *
   * The difference he means is 53,545.47 - 51,269.18 = 2,276.29, his 10%
   * "Family" grant. His record carries it, stamped at acceptance:
   *
   *     agreedDiscount: { percent: 10, amount: 2276.29, labourShown: 22762.91 }
   *     agreedTotal:    51,269.18
   *
   * The schedule was taking 10% of the BARE labour, 1,514.00, so his four
   * draws came to 52,031.47 — 762.29 more than the figure he had already
   * paid a $17,000 deposit against. The markup on the discount, billed back.
   */
  const michael = {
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

  const discount = labourDiscountAmount(customerLabourOf(michael), 10);
  assert.equal(discount, 2276.29, 'the grant, as acceptance stamped it');

  const base = Math.max(0, Math.round((contractTotalOf(michael) - discount) * 100) / 100);
  assert.equal(base, 51269.18, 'which is his agreedTotal to the penny');

  /* And the old base, kept as arithmetic so the regression is recognisable. */
  const wasBilling = Math.round((contractTotalOf(michael) - labourDiscountAmount(15140, 10)) * 100) / 100;
  assert.equal(wasBilling, 52031.47);
  assert.equal(Math.round((wasBilling - base) * 100) / 100, 762.29);
});

test('a quote with no discount is untouched by any of this', () => {
  /*
   * The common case. `customerLabourOf` is a read, not a write, and at zero
   * percent it cannot move a figure however it answers.
   */
  const quote = { totalCost: 13643.09, laborSubtotal: 8000, preTaxTotal: 13643.09 };
  assert.equal(labourDiscountAmount(customerLabourOf(quote), 0), 0);
  assert.equal(contractTotalOf(quote), 13643.09);
});
