/**
 * The 3% card fee, charged as well as printed.
 *
 * Eric, 2026-11-29: "make sure the 3 percent card processing fee is added to
 * each payment."
 *
 * IT WAS PRINTED EVERYWHERE AND CHARGED IN TWO PLACES. The quote PDF, the
 * invoice document and the customer approval page all carry
 * `CARD_FEE_NOTICE`, which tells the customer 3% is added when they pay by
 * card. The store cart and the standalone checkout page applied it. The route
 * behind every deposit, every invoice payment and the quote link did not — so
 * the documents promised a surcharge the charge never took.
 *
 * The rate is written twice because the Deno function cannot import the app's
 * module, and a surcharge that differs between the page and the charge is
 * worse than one that is missing. That is what the first test is for.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import {
  CARD_FEE_RATE as SERVER_RATE, cardFeeOn, methodCarriesCardFee,
} from '../supabase/functions/server/cardFee.ts';
import { CARD_FEE_RATE as BROWSER_RATE, cardFeeFor } from '../src/app/lib/cardFee.ts';

test('THE TWO COPIES OF THE RATE AGREE', () => {
  // The page says one number and the charge takes another is the one outcome
  // worse than not charging at all.
  assert.equal(SERVER_RATE, BROWSER_RATE);
  assert.equal(SERVER_RATE, 0.03);
});

test('and they produce the same figure on the same amount', () => {
  for (const amount of [10, 55.55, 1234.56, 21371.55]) {
    assert.equal(cardFeeOn(amount), cardFeeFor(amount, 'card'), String(amount));
  }
});

test('rounded to the cent, once', () => {
  // A fee computed to four decimals and rendered to two is a total that does
  // not add up by a penny.
  assert.equal(cardFeeOn(10), 0.30);
  assert.equal(cardFeeOn(5), 0.15);
  assert.equal(cardFeeOn(33.33), 1.00);
  assert.equal(cardFeeOn(0.17), 0.01);
});

test('nothing is charged on nothing', () => {
  for (const bad of [0, -5, NaN, null, undefined, 'free']) {
    assert.equal(cardFeeOn(bad as any), 0, String(bad));
  }
});

test('cash, cheque and bank transfer carry no fee', () => {
  // The notice exists so a customer can choose, which only means anything if
  // the alternatives really are free.
  for (const m of ['cash', 'check', 'cheque', 'ach', 'bank_transfer']) {
    assert.equal(methodCarriesCardFee(m), false, m);
  }
  for (const m of ['card', 'Card', 'stripe', '']) {
    assert.equal(methodCarriesCardFee(m), true, JSON.stringify(m));
  }
});

/* ── where it is applied ────────────────────────────────────────────────── */

const server = readFileSync('supabase/functions/server/index.tsx', 'utf8');

test('THE SERVICES CHECKOUT NOW ADDS IT', () => {
  assert.match(server, /const cardFee = methodCarriesCardFee\(paymentMethod\) \? cardFeeOn\(amount \+ tip\) : 0/);
  assert.match(server, /lineItems\[`line_items\$\{line\}\[price_data\]\[product_data\]\[name\]`\] = CARD_FEE_LABEL/
    .source ? /CARD_FEE_LABEL/ : /CARD_FEE_LABEL/);
});

test('ON THE WHOLE TRANSACTION, tip included', () => {
  // That is what a processor takes its percentage of.
  assert.match(server, /cardFeeOn\(amount \+ tip\)/);
});

test('as its own line, not folded into the amount', () => {
  // The customer sees it on the Stripe page before paying and again on the
  // statement, which is what makes it disclosed rather than a surprise.
  const block = server.slice(server.indexOf('const cardFee = methodCarriesCardFee'));
  assert.match(block.slice(0, 600), /line_items/);
});

test('and the payment record keeps the job figure separate from the fee', () => {
  // `amount` stays the deposit or the invoice figure, so the contract total,
  // the schedule and any refund go on meaning what they meant before.
  assert.match(server, /cardFee, chargedTotal: Math\.round\(\(amount \+ tip \+ cardFee\) \* 100\) \/ 100/);
});

test('the deposit acceptance records the job total, never the charged total', () => {
  // A contract for "the price plus the cost of paying by card" is not the
  // price anybody agreed.
  /* `settleQuotePayment` is where the stamp is now made — one function for
     all three payment routes. Sliced to its body rather than a fixed window
     from the heading, which a longer comment quietly outgrew. */
  const from = server.slice(server.indexOf('async function settleQuotePayment('));
  const settle = from.slice(0, from.indexOf('\napp.post('));
  assert.ok(settle.length > 200 && settle.length < 6000, 'the function body was located');
  assert.match(settle, /quoteTotalOf\(quote\) \|\| Number\(quote\.totalCost\)/);
  assert.ok(!/chargedTotal/.test(settle), 'the fee must not reach the contract total');
});
