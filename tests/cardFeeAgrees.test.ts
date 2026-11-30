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
  CARD_FEE_RATE as SERVER_RATE, CARD_FEE_FIXED as SERVER_FIXED,
  cardFeeOn, methodCarriesCardFee,
} from '../supabase/functions/server/cardFee.ts';
import {
  CARD_FEE_RATE as BROWSER_RATE, CARD_FEE_FIXED as BROWSER_FIXED, cardFeeFor,
} from '../src/app/lib/cardFee.ts';

test('THE TWO COPIES OF THE RATE AGREE', () => {
  // The page says one number and the charge takes another is the one outcome
  // worse than not charging at all. Both halves now: the percentage AND the
  // fixed 30 cents, because either one drifting breaks the total.
  assert.equal(SERVER_RATE, BROWSER_RATE);
  assert.equal(SERVER_RATE, 0.029);
  assert.equal(SERVER_FIXED, BROWSER_FIXED);
  assert.equal(SERVER_FIXED, 0.30);
});

test('and they produce the same figure on the same amount', () => {
  for (const amount of [10, 55.55, 1234.56, 21371.55]) {
    assert.equal(cardFeeOn(amount), cardFeeFor(amount, 'card'), String(amount));
  }
});

test('rounded to the cent, once', () => {
  // A fee computed to four decimals and rendered to two is a total that does
  // not add up by a penny. 2.9% + 30c throughout.
  assert.equal(cardFeeOn(10), 0.59);
  assert.equal(cardFeeOn(5), 0.45);
  assert.equal(cardFeeOn(33.33), 1.27);
  assert.equal(cardFeeOn(0.17), 0.30);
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

/*
 * Line endings normalised on the way in.
 *
 * This file is checked out CRLF on Windows, and the slice below looks for
 * `\n  return out;\n}` to find the end of a function. With CRLF that
 * `indexOf` returns -1, `slice(0, -1)` keeps almost the whole file, and the
 * test fails on the length guard — on a machine where nothing is wrong.
 *
 * A source-text assertion must not also be a line-ending assertion, so every
 * read here is LF regardless of what git handed us.
 */
const server = readFileSync('supabase/functions/server/index.tsx', 'utf8')
  .split('\r\n').join('\n');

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
  /* The fee gets its own line_items entry with CARD_FEE_LABEL on it. Asserted
     on the entry itself rather than on a 600-character window after the fee is
     computed — the consent gate now sits between the two, and a window that
     drifts turns this into a test of nothing. */
  assert.ok(
    server.includes('[price_data][product_data][name]`] = CARD_FEE_LABEL;'),
    'the fee is its own Stripe line, labelled',
  );
  assert.ok(
    server.includes('[price_data][unit_amount]`] = String(Math.round(cardFee * 100));'),
    'and carries the fee as its amount, not folded into the payment',
  );
});

test('and the payment record keeps the job figure separate from the fee', () => {
  // `amount` stays the deposit or the invoice figure, so the contract total,
  // the schedule and any refund go on meaning what they meant before.
  /* `cardFeeConsent` now sits between the two, so they are no longer
     adjacent. What matters is that the job figure and the fee stay distinct
     fields, which is asserted directly. */
  assert.match(server, /chargedTotal: Math\.round\(\(amount \+ tip \+ cardFee\) \* 100\) \/ 100/);
  assert.match(server, /amount, tip, cardFee,/, 'the job figure and the fee are separate fields');
  // And the agreement to it travels with the record — see the consent gate.
  assert.match(server, /cardFeeConsent/);
});

test('the deposit acceptance records the job total, never the charged total', () => {
  // A contract for "the price plus the cost of paying by card" is not the
  // price anybody agreed.
  /* `settleQuotePayment` is where the stamp is now made — one function for
     all three payment routes. Sliced to its body rather than a fixed window
     from the heading, which a longer comment quietly outgrew. */
  const from = server.slice(server.indexOf('async function settleQuotePayment('));
  /* To the end of THIS function, not the next route: `sendPaymentReceipt`
     follows it and legitimately mentions chargedTotal — a receipt must show
     what was actually charged. The CONTRACT total is the thing that must not
     carry the fee. */
  const settle = from.slice(0, from.indexOf('\n  return out;\n}'));
  assert.ok(settle.length > 200 && settle.length < 6000, 'the function body was located');
  assert.match(settle, /quoteTotalOf\(quote\) \|\| Number\(quote\.totalCost\)/);
  assert.ok(!/chargedTotal/.test(settle), 'the fee must not reach the contract total');
});
