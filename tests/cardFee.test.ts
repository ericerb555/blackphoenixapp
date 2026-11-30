/**
 * The card surcharge, and the sentence that has to match it.
 *
 * Eric: *"add a disclaimer that 3percent will be added when using a card to
 * process payment checks and cash are accepted as well."*
 *
 * A disclaimer and an arithmetic that disagree is the failure this codebase
 * has spent a week on, one document at a time. A notice reading "3% will be
 * added" above a total that does not include it is untrue; 3% in a total with
 * no line naming it is a surprise on a card statement. So both come from one
 * module and the tests hold them together.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  CARD_FEE_RATE, CARD_FEE_LABEL, CARD_FEE_LINE, CARD_FEE_NOTICE, CARD_FEE_NOTICE_SHORT,
  cardFeeFor, methodIsSurcharged,
} from '../src/app/lib/cardFee.ts';

/* ── the money ───────────────────────────────────────────────────────────── */

test('2.9% OF THE TRANSACTION PLUS 30 CENTS, on a card', () => {
  // Eric, 2026-11-30: "the percentage is 2.9 percent plus 30cents per
  // transaction". It was a flat 3%, which over-recovers on large payments
  // and under-recovers on small ones — and a surcharge above the cost of
  // acceptance is the half the card networks actually forbid.
  assert.equal(cardFeeFor(100, 'card'), 3.20);
  assert.equal(cardFeeFor(1000, 'card'), 29.30);
  assert.equal(cardFeeFor(5, 'card'), 0.45);
});

test('the fixed 30 cents is PER TRANSACTION, and dominates a small one', () => {
  // Worth stating as its own case: on a $5 payment the fixed part is two
  // thirds of the fee. A flat percentage would have charged 15 cents and
  // left 30 on the table every time.
  assert.equal(cardFeeFor(5, 'card'), 0.45);
  assert.equal(cardFeeFor(1, 'card'), 0.33);
});

test('rounded to the cent, once — after both parts are added', () => {
  // Rounding the percentage and the fixed fee separately can land a cent
  // away from what the processor takes, and matching it is the point of a
  // surcharge capped at the cost of acceptance.
  assert.equal(cardFeeFor(49.99, 'card'), 1.75);
  assert.equal(cardFeeFor(0.33, 'card'), 0.31);
  for (const amount of [1, 7.77, 123.45, 9999.99]) {
    const fee = cardFeeFor(amount, 'card');
    assert.equal(fee, Math.round(fee * 100) / 100, `${amount} produced sub-cent precision`);
  }
});

/* ── who pays it ─────────────────────────────────────────────────────────── */

test('cash and check carry no fee — the point of the disclaimer', () => {
  assert.equal(cardFeeFor(500, 'cash'), 0);
  assert.equal(cardFeeFor(500, 'check'), 0);
});

test('a bank transfer carries no fee either', () => {
  assert.equal(cardFeeFor(500, 'ach'), 0);
});

/**
 * Only the card method is surcharged, and nothing else is by accident.
 * A method nobody has decided about must not silently acquire a 3% charge.
 */
test('an unknown method is not surcharged', () => {
  for (const method of ['paypal', 'apple-pay', 'google-pay', 'bnpl', 'invoice', '', 'CARD']) {
    assert.equal(methodIsSurcharged(method), false, method || '(empty)');
    assert.equal(cardFeeFor(500, method), 0);
  }
  assert.equal(methodIsSurcharged('card'), true);
  assert.equal(methodIsSurcharged(null), false);
  assert.equal(methodIsSurcharged(undefined), false);
});

/* ── rubbish does not become a charge ────────────────────────────────────── */

test('nothing, or nonsense, is never a fee', () => {
  assert.equal(cardFeeFor(0, 'card'), 0);
  assert.equal(cardFeeFor(null, 'card'), 0);
  assert.equal(cardFeeFor(undefined, 'card'), 0);
  assert.equal(cardFeeFor(Number.NaN, 'card'), 0);
  assert.equal(cardFeeFor('abc' as any, 'card'), 0);
});

/**
 * A negative amount must not produce a negative fee. "Minus three dollars" on
 * a checkout screen is a discount nobody authorised.
 */
test('a negative amount is never a negative fee', () => {
  assert.equal(cardFeeFor(-500, 'card'), 0);
});

/* ── the words ───────────────────────────────────────────────────────────── */

test('the label is derived from the rate, not typed twice', () => {
  assert.equal(CARD_FEE_LABEL, '2.9% + $0.30');
  assert.equal(CARD_FEE_RATE, 0.029);
  assert.match(CARD_FEE_LINE, /2\.9% \+ \$0\.30/);
  assert.match(CARD_FEE_NOTICE, /2\.9% \+ \$0\.30/);
});

test('AND IT NEVER PRINTS 3%, which is what 2.9 rounds to', () => {
  // The label is built with one decimal place for exactly this reason.
  // A notice reading "3%" over a charge of 2.9% + 30c is the untruth this
  // change set out to remove, and it would read as correct to everyone.
  for (const s of [CARD_FEE_LABEL, CARD_FEE_LINE, CARD_FEE_NOTICE]) {
    assert.ok(!/(^|[^.\d])3%/.test(s), `still says 3%: ${s}`);
  }
});

/**
 * THE HALF THAT MAKES IT FAIR. A customer told there is a fee and not told
 * how to avoid it has been informed of a charge. One told cash and check are
 * accepted has been given a choice — which is what Eric asked for.
 */
test('the notice names the alternatives', () => {
  assert.match(CARD_FEE_NOTICE, /cash/i);
  assert.match(CARD_FEE_NOTICE, /check/i);
  assert.match(CARD_FEE_NOTICE_SHORT, /cash/i);
  assert.match(CARD_FEE_NOTICE_SHORT, /check/i);
});

/**
 * "CREDIT card", never bare "card", and this is law rather than wording.
 * Surcharging a DEBIT card is prohibited federally — the Durbin Amendment
 * and Regulation II — in every state. Credit surcharging is legal in New
 * Hampshire, capped at the cost of acceptance, and must be disclosed before
 * the customer commits.
 */
test('the notice and the line say CREDIT card', () => {
  assert.match(CARD_FEE_NOTICE, /credit card/i);
  assert.match(CARD_FEE_LINE, /credit card/i);
});

test('the rate stays within what the card networks allow', () => {
  // Network rules cap a surcharge at the merchant's cost of acceptance and
  // never above 4%. A rate edited past that is a compliance problem, not a
  // pricing decision.
  assert.ok(CARD_FEE_RATE > 0 && CARD_FEE_RATE <= 0.04, `${CARD_FEE_RATE} is out of bounds`);
});
