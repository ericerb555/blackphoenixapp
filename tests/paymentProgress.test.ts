/**
 * What a job's money adds up to, on every screen that asks.
 *
 * Eric, 2026-11-30: "why dont i see the payment in the pipline once the
 * payment was accepted it should post in there".
 *
 * The figures here go on the pipeline card and in every portal, so the thing
 * worth testing is not the arithmetic — it is which SOURCE each figure comes
 * from. `paid` comes from payment records, because a schedule marked paid is
 * a claim and a payment record is the evidence. `next` comes from the
 * schedule, because that is what the customer agreed to. And where the two
 * disagree it is reported, because that disagreement is a real event: it
 * happened on 2026-11-30 when a paid deposit was ignored by the webhook and
 * the schedule went on saying the money was owed.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { paymentProgress, paymentHasLanded } from '../supabase/functions/server/paymentProgress.ts';

const quote = (draws: any[], over: Record<string, unknown> = {}) => ({
  id: 'qt-1', totalCost: 10, paymentSchedule: draws, ...over,
});
const twoStage = (over: any[] = []) => [
  { id: 'd1', label: 'Deposit', amount: 5, status: 'pending', trigger: 'On accepting this quote', ...(over[0] || {}) },
  { id: 'd2', label: 'Final payment', amount: 5, status: 'pending', trigger: 'On completion', ...(over[1] || {}) },
];
const paid = (over: Record<string, unknown> = {}) => ({
  quoteId: 'qt-1', status: 'paid', amount: 5, cardFee: 0.45, chargedTotal: 5.45,
  drawLabel: 'Deposit', paidAt: '2026-11-30T01:18:17.938Z', ...over,
});

test('nothing paid reads as nothing paid, and names what is next', () => {
  const p = paymentProgress(quote(twoStage()), []);
  assert.equal(p.contractTotal, 10);
  assert.equal(p.paidTotal, 0);
  assert.equal(p.remaining, 10);
  assert.equal(p.percentPaid, 0);
  assert.equal(p.next?.id, 'd1');
  assert.equal(p.next?.label, 'Deposit');
  assert.equal(p.lastPaid, null);
});

test("DENISE'S JOB, as the record actually stands", () => {
  const p = paymentProgress(
    quote(twoStage([{ status: 'paid', paidAt: '2026-11-30T01:18:17.938Z', paymentId: 'pay_1' }])),
    [paid({ id: 'pay_1' })],
  );
  assert.equal(p.paidTotal, 5);
  assert.equal(p.remaining, 5);
  assert.equal(p.percentPaid, 50);
  assert.equal(p.drawsPaid, 1);
  assert.equal(p.next?.id, 'd2', 'the final payment is what is next');
  assert.equal(p.lastPaid?.amount, 5);
  assert.equal(p.lastPaid?.label, 'Deposit');
  assert.equal(p.discrepancy, null);
});

test('PAID COMES FROM PAYMENTS, NOT FROM THE SCHEDULE SAYING SO', () => {
  // A schedule marked paid with no payment behind it is what the webhook bug
  // produced in reverse, and it must not report a job as half settled.
  const p = paymentProgress(quote(twoStage([{ status: 'paid' }])), []);
  assert.equal(p.paidTotal, 0, 'no payment record, no money');
  assert.ok(p.discrepancy, 'and the disagreement is reported');
  assert.match(String(p.discrepancy), /schedule shows \$5\.00 paid but only \$0\.00 is recorded/);
});

test('AND THE REVERSE — money in with the schedule still saying it is owed', () => {
  // This is exactly 2026-11-30: Stripe took $5.15, the webhook answered 200,
  // and the schedule went on saying the deposit was due.
  const p = paymentProgress(quote(twoStage()), [paid()]);
  assert.equal(p.paidTotal, 5);
  assert.match(String(p.discrepancy), /\$5\.00 has been received but the schedule only shows \$0\.00/);
});

test('A CHECKOUT NOBODY FINISHED IS NOT MONEY', () => {
  // It sat in exactly this state while the money was really in Stripe. Worth
  // surfacing as a count; never worth counting as paid.
  const p = paymentProgress(quote(twoStage()), [paid({ status: 'pending_confirmation' })]);
  assert.equal(p.paidTotal, 0);
  assert.equal(p.pendingCount, 1);
  assert.equal(p.remaining, 10);
});

test('THE CARD FEE AND THE TIP ARE NOT PART OF THE CONTRACT', () => {
  // A bar built on chargedTotal shows a job overpaid the moment somebody tips.
  const p = paymentProgress(quote(twoStage()), [paid({ amount: 5, cardFee: 0.45, tip: 40, chargedTotal: 45.45 })]);
  assert.equal(p.paidTotal, 5);
  assert.equal(p.remaining, 5);
  assert.equal(p.percentPaid, 50);
});

test('another job\'s payments never count towards this one', () => {
  const p = paymentProgress(quote(twoStage()), [paid({ quoteId: 'qt-OTHER' }), paid()]);
  assert.equal(p.paidTotal, 5);
});

test('the contract total prefers what the draws add up to', () => {
  // A stored total that disagrees with the schedule is the bug this project
  // has chased more than once; the draws are what the customer agreed to pay.
  const p = paymentProgress(quote(twoStage(), { totalCost: 99 }), []);
  assert.equal(p.contractTotal, 10);
  // With no schedule at all, the stored figure is all there is.
  assert.equal(paymentProgress(quote([], { totalCost: 99 }), []).contractTotal, 99);
});

test('fully paid reads as settled, with nothing next', () => {
  const p = paymentProgress(
    quote(twoStage([{ status: 'paid' }, { status: 'paid' }])),
    [paid({ id: 'p1' }), paid({ id: 'p2', drawLabel: 'Final payment' })],
  );
  assert.equal(p.paidTotal, 10);
  assert.equal(p.remaining, 0);
  assert.equal(p.percentPaid, 100);
  assert.equal(p.next, null);
  assert.equal(p.discrepancy, null);
});

test('overpayment does not produce a negative balance or a bar past 100', () => {
  const p = paymentProgress(quote(twoStage()), [paid({ amount: 25 })]);
  assert.equal(p.remaining, 0);
  assert.equal(p.percentPaid, 100);
});

test('a junk or empty quote does not throw', () => {
  for (const q of [null, undefined, {}, { paymentSchedule: 'soon' }, { id: 'x' }]) {
    assert.doesNotThrow(() => paymentProgress(q as any, []));
  }
  const p = paymentProgress(null as any, [paid()]);
  assert.equal(p.contractTotal, 0);
  assert.equal(p.percentPaid, 0, 'no contract figure means no bar, not a division by zero');
});

test('a draw with no amount is not offered as the next payment', () => {
  // The route would refuse it, so putting it on screen as "next" is a button
  // that cannot work.
  const p = paymentProgress(quote([
    { id: 'd1', label: 'Allowance TBC', amount: 0, status: 'pending' },
    { id: 'd2', label: 'Final payment', amount: 5, status: 'pending' },
  ]), []);
  assert.equal(p.next?.id, 'd2');
});

test('what counts as arrived', () => {
  for (const s of ['paid', 'completed', 'succeeded', 'PAID']) {
    assert.equal(paymentHasLanded({ status: s }), true, s);
  }
  for (const s of ['pending_confirmation', 'processing', 'failed', 'refunded', '', undefined]) {
    assert.equal(paymentHasLanded({ status: s }), false, String(s));
  }
});
