/**
 * The $20 deposit that books a junk job.
 *
 * Eric, 2026-11-29: *"we will require a deposit to schedule 20bucks the the
 * rest do once loaded into the truck"*, *"non refundable"*, and *"the we should
 * add it into our schedule after deposite"*.
 *
 * WHAT THESE TESTS ARE PROTECTING
 *
 * Three things, and all three are money:
 *
 *   1. The figure and the words exist once. A deposit described one way on the
 *      page and another on the receipt is the dispute, and a non-refundable fee
 *      is only keepable where it was disclosed BEFORE the card.
 *   2. The deposit comes OFF the price. "the rest do once loaded" — so a
 *      customer who paid $20 and is charged the full amount on the day has
 *      been charged twice.
 *   3. Nothing goes on the schedule without it, from either side: the office
 *      booking a day and the customer accepting one reach the same gate.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import {
  JUNK_DEPOSIT_DOLLARS, JUNK_DEPOSIT_REFUNDABLE, JUNK_DEPOSIT_TERMS,
  JUNK_DEPOSIT_METADATA_KEY, junkDepositPaid, junkBalanceDue, junkDepositView,
  junkSchedulingGate, junkDepositStamp,
} from '../supabase/functions/server/junkDeposit.ts';
import { customerStageOf, withoutRateCard } from '../supabase/functions/server/estimatePortal.ts';

const NOW = '2026-11-29T18:00:00.000Z';

const confirmed = {
  id: 'est_1795137240769_1tzs30',
  status: 'confirmation-requested',
  confirmationRequestedAt: NOW,
  cost: { low: 720, likely: 1112, high: 1589 },
  anonContact: { name: 'Garage Cleanout', phone: '(603) 555-0199', email: '' },
};

/* ── the figure and the words ────────────────────────────────────────────── */

test('the deposit is twenty dollars, non-refundable, and says so', () => {
  assert.equal(JUNK_DEPOSIT_DOLLARS, 20, "Eric's figure");
  assert.equal(JUNK_DEPOSIT_REFUNDABLE, false, 'Eric: "non refundable"');

  const terms = JUNK_DEPOSIT_TERMS.toLowerCase();
  assert.ok(terms.includes('$20'), 'the terms have to name the figure');
  assert.ok(terms.includes('non-refundable'), 'a fee kept without saying so is not keepable');
  assert.ok(terms.includes('truck'), 'Eric: the rest is due once it is loaded into the truck');
});

/* ── it comes off the price ──────────────────────────────────────────────── */

test('the balance is the price less the deposit', () => {
  assert.equal(junkBalanceDue(confirmed), 1092, '1112 - 20, because the deposit is part of the price');
});

test('a job cheaper than the deposit owes nothing further, and an unpriced one says nothing', () => {
  assert.equal(junkBalanceDue({ cost: { likely: 15 } }), 0);
  assert.equal(junkBalanceDue({ cost: { likely: 0 } }), null, 'no price is not a zero balance');
  assert.equal(junkBalanceDue({}), null);
  assert.equal(junkBalanceDue(null), null);
});

/* ── what the customer is told, and what they are not ───────────────────── */

test('the customer view carries the terms and never the Stripe handles', () => {
  const stamped = junkDepositStamp(confirmed, {
    paidAt: NOW,
    sessionId: 'cs_test_a1b2c3',
    paymentIntentId: 'pi_test_d4e5f6',
    amountPaidCents: 2000,
    paymentId: 'pay-1',
  });

  const view = junkDepositView(stamped.record);
  assert.equal(view.paid, true);
  assert.equal(view.amount, 20);
  assert.equal(view.refundable, false);
  assert.equal(view.balanceDue, 1092);
  assert.equal(view.terms, JUNK_DEPOSIT_TERMS);

  const wire = JSON.stringify(view);
  assert.ok(!wire.includes('cs_test_a1b2c3'), 'the Stripe session id reached the customer');
  assert.ok(!wire.includes('pi_test_d4e5f6'), 'the payment intent reached the customer');
});

test('an unpaid estimate still carries the terms, so the page can say them before the card', () => {
  const view = junkDepositView(confirmed);
  assert.equal(view.paid, false);
  assert.equal(view.paidAt, null);
  assert.equal(view.terms, JUNK_DEPOSIT_TERMS);
});

test('the estimate projection replaces the stored deposit block rather than spreading it', () => {
  const stamped = junkDepositStamp(confirmed, {
    paidAt: NOW, sessionId: 'cs_live_leak', paymentIntentId: 'pi_live_leak', amountPaidCents: 2000,
  });
  const wire = JSON.stringify(withoutRateCard(stamped.record));

  assert.ok(!wire.includes('cs_live_leak'), 'a forwarded portal link would carry the refund handle');
  assert.ok(!wire.includes('pi_live_leak'));
  assert.ok(wire.includes('non-refundable'), 'and the terms still travel');
});

/* ── the gate ────────────────────────────────────────────────────────────── */

test('nothing goes on the schedule before the deposit', () => {
  const gate = junkSchedulingGate(confirmed);
  assert.equal(gate.ok, false);
  assert.match(String(gate.error), /\$20 deposit/, 'the refusal has to say what is missing');
});

test('nothing goes on the schedule before the customer has asked us to confirm it', () => {
  const gate = junkSchedulingGate({ id: 'est_1', cost: { likely: 400 } });
  assert.equal(gate.ok, false);
  assert.match(String(gate.error), /submitted for review/);
});

test('confirmed and paid is bookable', () => {
  const paid = junkDepositStamp(confirmed, { paidAt: NOW, sessionId: 'cs_1' }).record;
  assert.deepEqual(junkSchedulingGate(paid), { ok: true });
});

test('the gate refuses an estimate that is not there', () => {
  assert.equal(junkSchedulingGate(null).ok, false);
  assert.equal(junkSchedulingGate({}).ok, false);
});

/* ── recording the payment ───────────────────────────────────────────────── */

test('a paid deposit is recorded once, and a Stripe retry changes nothing', () => {
  const first = junkDepositStamp(confirmed, {
    paidAt: NOW, sessionId: 'cs_1', paymentIntentId: 'pi_1', amountPaidCents: 2000, paymentId: 'pay-1',
  });
  assert.equal(first.changed, true);
  assert.equal(first.record.status, 'deposit-paid', 'paid is not the same as scheduled');
  assert.equal(first.record.deposit.paidAt, NOW);
  assert.equal(first.record.deposit.amountPaidCents, 2000, 'what Stripe says was taken is kept beside what we charged');
  assert.equal(junkDepositPaid(first.record), true);

  const retry = junkDepositStamp(first.record, {
    paidAt: '2026-12-01T00:00:00.000Z', sessionId: 'cs_2', paymentIntentId: 'pi_2',
  });
  assert.equal(retry.changed, false, 'a second delivery must not rewrite the payment');
  assert.equal(retry.record.deposit.paidAt, NOW, 'nor move when it was paid');
  assert.equal(retry.record.deposit.stripeSessionId, 'cs_1');
});

test('the status the customer reads while they wait for dates is its own sentence', () => {
  const { stage, says } = customerStageOf('deposit-paid');
  assert.equal(stage, 'deposit-paid');
  assert.match(says, /deposit/i);
  assert.match(says, /dates/i, 'they are waiting on dates, so the page should say so');
});

/* ── the wiring ──────────────────────────────────────────────────────────── */

const root = join(import.meta.dirname, '..');
const read = (p: string) => readFileSync(join(root, p), 'utf8');
const strip = (c: string) => c.replace(/\/\*[\s\S]*?\*\//g, '').replace(/\{\/\*[\s\S]*?\*\/\}/g, '').replace(/^\s*\/\/.*$/gm, '');

test('the booking route asks the gate rather than carrying its own copy of the rule', () => {
  const code = strip(read('supabase/functions/server/trash-estimator.tsx'));
  assert.match(code, /junkSchedulingGate\(record\)/, 'the schedule route does not check the deposit');
  assert.match(code, /if \(!gate\.ok\)/, 'the gate is read but not enforced');
});

test('the deposit figure on the card screen comes from the constant, never from the browser', () => {
  const code = strip(read('supabase/functions/server/index.tsx'));

  assert.match(code, /junk-deposit\/by-token\/:token\/pay/, 'there is no route to pay a deposit');
  assert.match(code, /junk-deposit\/complete/, 'there is no return leg');
  assert.match(code, /junk-deposit\/webhook/, 'there is no webhook leg');

  const payRoute = code.slice(
    code.indexOf("junk-deposit/by-token/:token/pay"),
    code.indexOf("junk-deposit/complete"),
  );
  assert.match(payRoute, /centsOf\(JUNK_DEPOSIT_DOLLARS\)/, 'the amount is not the one module that holds it');
  assert.ok(
    !/unit_amount'\]: String\(.*body/.test(payRoute),
    'a figure from the request body reaches the card screen',
  );
  /* The estimate is read from the stored token, never from the request. */
  assert.match(payRoute, /estimate:\$\{record\.quoteId\}/, 'the estimate id comes from somewhere other than the token');
});

test('the deposit prefix is public at the wall, or every payment answers 401', () => {
  const code = read('supabase/functions/server/index.tsx');
  assert.match(code, /'\/junk-deposit\/',/, 'the prefix is not listed, so the payer is refused');
});

test('the webhook claims a junk deposit by the metadata both files share', () => {
  const hook = read('supabase/functions/stripe-webhooks/index.ts');
  assert.match(hook, /import \{ JUNK_DEPOSIT_METADATA_KEY \} from '\.\.\/server\/junkDeposit\.ts'/,
    'the key is retyped rather than imported, so the two can drift');
  assert.match(strip(hook), /metadata\?\.\[JUNK_DEPOSIT_METADATA_KEY\]/, 'nothing routes the event to us');
  assert.match(strip(hook), /forwardTo\('junk-deposit\/webhook', raw\)/, 'the original bytes are not forwarded');

  /* And the stamp the pay route puts on the session is that same key. */
  const server = strip(read('supabase/functions/server/index.tsx'));
  assert.match(server, /metadata\[\$\{JUNK_DEPOSIT_METADATA_KEY\}\]/, 'the session is not stamped with it');
  assert.equal(JUNK_DEPOSIT_METADATA_KEY, 'junk_estimate_id');
});

test('a customer who closed the page before paying can be sent another link', () => {
  const code = strip(read('supabase/functions/server/trash-estimator.tsx'));

  /*
   * THE DEADLOCK THIS CLOSES. The portal link is minted once and only its hash
   * is kept, and the deposit is paid ON the portal. The only other route that
   * minted one was `offer-slots`, which refuses until the deposit is paid: no
   * link, no deposit; no deposit, no link. The gate's own refusal says "send
   * the customer their link", which there was no way to do.
   */
  assert.match(code, /post\("\/estimates\/:id\/portal-link"/, 'there is no way to send another link');

  const route = code.slice(code.indexOf('/estimates/:id/portal-link'), code.indexOf('/estimates/:id/offer-slots'));
  assert.match(route, /isStaffActor\(c\)/, 'anybody can mint a link to somebody’s estimate');
  assert.match(route, /confirmationRequestedAt/, 'a link can be made for a price nobody submitted');
  assert.ok(
    !route.includes('junkSchedulingGate'),
    'gating the link on the deposit is the deadlock this route exists to break',
  );
  assert.match(route, /JUNK_DEPOSIT_TERMS/, 'the message leaves out what the deposit is');
});

test('the customer can actually reach it: the portal pays and the return leg confirms', () => {
  const portal = read('src/app/pages/MyEstimate.tsx');
  assert.match(portal, /junk-deposit\/by-token\//, 'the portal has no way to pay');
  assert.match(portal, /e\.deposit\.terms/, 'the page words the terms itself instead of showing the ones sent');
  assert.ok(
    !/\b20\b/.test(strip(portal).replace(/\d{4}-\d{2}-\d{2}/g, '')),
    'the figure is hardcoded in the page as well as the server',
  );

  const complete = read('src/app/pages/PaymentComplete.tsx');
  assert.match(complete, /isJunk/, 'the return leg does not know a junk deposit from an invoice');
  assert.match(complete, /junk-deposit\/complete/, 'the return leg confirms nothing');
});
