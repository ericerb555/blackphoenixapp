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

test('A FLAT 3% OF THE TRANSACTION PLUS 30 CENTS, on a card', () => {
  /*
   * Eric, 2026-11-30: *"flat 3"*.
   *
   * It was 2.9% + 30c for most of that day, which is what Stripe charges —
   * and that is exactly why it under-recovered: Stripe takes its percentage of
   * the WHOLE charge, surcharge included, while this is computed on the base.
   * A $17,000 deposit collected $493.30 against a $507.61 fee, so the company
   * ate $14.31.
   *
   * Flat 3% closes that and slightly over-recovers instead: about 13 cents per
   * $1,000 above roughly $67. Eric chose it over the exact gross-up with those
   * figures in front of him, and the module header records the trade-off.
   */
  assert.equal(cardFeeFor(100, 'card'), 3.30);
  assert.equal(cardFeeFor(1000, 'card'), 30.30);
  assert.equal(cardFeeFor(5, 'card'), 0.45);
});

test('and it now covers what Stripe takes, which is the point of the change', () => {
  /*
   * The regression this is here to catch is the one that cost $14.31: a
   * surcharge computed so that the TOTAL CHARGED, minus Stripe's own 2.9% + 30c
   * on that total, still leaves the amount the job was priced at.
   *
   * Stripe's rate is hard-coded here deliberately. It is THEIR number, not
   * ours, and writing it as a literal is what makes this a test of our
   * surcharge against their fee rather than a tautology.
   */
  const STRIPE_RATE = 0.029;
  const STRIPE_FIXED = 0.30;

  for (const amount of [100, 1000, 5000, 17000]) {
    const surcharge = cardFeeFor(amount, 'card');
    const charged = Math.round((amount + surcharge) * 100) / 100;
    const stripeTakes = Math.round((charged * STRIPE_RATE + STRIPE_FIXED) * 100) / 100;
    assert.ok(
      charged - stripeTakes >= amount,
      `on ${amount} the company nets ${(charged - stripeTakes).toFixed(2)}, which is short of ${amount}`,
    );
  }
});

test('the fixed 30 cents is PER TRANSACTION, and dominates a small one', () => {
  // Worth stating as its own case: on a $5 payment the fixed part is two
  // thirds of the fee. A flat percentage would have charged 15 cents and
  // left 30 on the table every time.
  assert.equal(cardFeeFor(5, 'card'), 0.45);
  assert.equal(cardFeeFor(1, 'card'), 0.33);
});

test('rounded to the cent, once — after both parts are added', () => {
  // Rounding the percentage and the fixed fee separately can land a cent away
  // from the figure, and a surcharge that does not add up to a whole number of
  // cents is a total that does not add up at all. 1.80 and not 1.75 since the
  // rate went to a flat 3%: 3% of 49.99 is 1.4997, plus the fixed 30 cents,
  // rounded once.
  assert.equal(cardFeeFor(49.99, 'card'), 1.80);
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
  assert.equal(CARD_FEE_LABEL, '3% + $0.30');
  assert.equal(CARD_FEE_RATE, 0.03);
  assert.match(CARD_FEE_LINE, /3% \+ \$0\.30/);
  assert.match(CARD_FEE_NOTICE, /3% \+ \$0\.30/);
});

test('WHAT IS PRINTED IS WHAT IS CHARGED, whatever the rate becomes', () => {
  /*
   * THE DURABLE FORM OF A TEST THAT USED TO SAY "never prints 3%".
   *
   * That version existed because the rate was 2.9% and the documents said 3%,
   * so printing "3%" was an untruth that read as correct to everyone. The rate
   * is 3% now, which makes "3%" the honest figure and the old assertion the
   * wrong shape — it would fail on a correct notice.
   *
   * So this asserts the invariant underneath both: every sentence shown to a
   * customer quotes the rate that is actually charged, derived from the
   * constant rather than typed. It holds at 2.9%, at 3%, and at whatever Eric
   * sets next.
   */
  const charged = Number((CARD_FEE_RATE * 100).toFixed(2)) + '%';
  for (const s of [CARD_FEE_LABEL, CARD_FEE_LINE, CARD_FEE_NOTICE]) {
    assert.ok(s.includes(charged), `does not quote the charged rate (${charged}): ${s}`);
  }

  /* And no sentence quotes a DIFFERENT percentage alongside it. */
  for (const s of [CARD_FEE_LABEL, CARD_FEE_LINE, CARD_FEE_NOTICE]) {
    const quoted = (s.match(/\d+(\.\d+)?%/g) || []);
    for (const q of quoted) {
      assert.equal(q, charged, `quotes ${q} as well as ${charged}: ${s}`);
    }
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
