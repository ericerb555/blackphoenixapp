/**
 * Paying the deposit is the signature.
 *
 * Eric, 2026-11-29: "i would like to send the link if the say they want to do
 * it and once that is recieved it will be a signed quote".
 *
 * A customer who has paid a deposit against a priced quote has done something
 * more deliberate than drawing on a phone screen, and making them then go back
 * and sign is a step that only loses deals.
 *
 * It decides when a CONTRACT EXISTS, so every rule is pinned here rather than
 * left to four lines at a call site.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { acceptanceFromDeposit } from '../supabase/functions/server/depositAcceptance.ts';

const NOW = '2026-11-29T12:00:00.000Z';
const quote = () => ({ id: 'Q-1', clientName: 'Denise Erb', totalCost: 10, status: 'sent' });
const payment = () => ({
  id: 'pay-1', quoteId: 'Q-1', depositBasis: 'schedule',
  amount: 10, status: 'paid', customerEmail: 'denise@example.test',
});

test('A PAID DEPOSIT APPROVES THE QUOTE', () => {
  const stamp = acceptanceFromDeposit(quote(), payment(), 10, NOW);
  assert.equal(stamp?.status, 'approved');
  assert.equal(stamp?.agreedTotal, 10);
  assert.equal(stamp?.agreedAt, NOW);
  assert.equal(stamp?.acceptedByDepositAt, NOW);
});

test('and it answers in BOTH fields the quote keeps', () => {
  // `status` and `approvalStatus` are two fields for one question. The editor
  // reads approvalStatus in eleven places and status in none, so a stamp that
  // set only status left a paid quote looking unapproved on the one screen the
  // office works from. Measured on Michael's: status approved, approvalStatus
  // null, job already active.
  const stamp = acceptanceFromDeposit(quote(), payment(), 10, NOW);
  assert.equal(stamp?.status, 'approved');
  assert.equal(stamp?.approvalStatus, 'approved');
});

test('and the record says it was accepted by PAYING, not by signing', () => {
  // A year later this has to say what happened, rather than implying somebody
  // drew a signature that nobody has.
  const stamp = acceptanceFromDeposit(quote(), payment(), 10, NOW);
  assert.equal(stamp?.signature.method, 'deposit');
  assert.equal(stamp?.signature.signatureData, null);
  assert.equal(stamp?.signature.signerName, 'Denise Erb');
  assert.equal(stamp?.signature.paymentId, 'pay-1');
  assert.equal(stamp?.signature.amount, 10);
});

test('IT MUST BE THIS QUOTE', () => {
  assert.equal(acceptanceFromDeposit(quote(), { ...payment(), quoteId: 'Q-2' }, 10, NOW), null);
  assert.equal(acceptanceFromDeposit(quote(), { ...payment(), quoteId: '' }, 10, NOW), null);
  assert.equal(acceptanceFromDeposit({ ...quote(), id: '' }, payment(), 10, NOW), null);
});

test('and it must be a DEPOSIT, not an invoice payment that names the quote', () => {
  assert.equal(acceptanceFromDeposit(quote(), { ...payment(), depositBasis: '' }, 10, NOW), null);
  assert.equal(acceptanceFromDeposit(quote(), { ...payment(), depositBasis: null }, 10, NOW), null);
});

test('an unpaid or zero payment accepts nothing', () => {
  assert.equal(acceptanceFromDeposit(quote(), { ...payment(), status: 'pending_confirmation' }, 10, NOW), null);
  assert.equal(acceptanceFromDeposit(quote(), { ...payment(), amount: 0 }, 10, NOW), null);
});

test('A REAL SIGNATURE IS NEVER OVERWRITTEN', () => {
  // A deposit arriving after they signed is a payment, not a second agreement.
  const signed = { ...quote(), signature: { signedAt: '2026-11-28T09:00:00.000Z', decision: 'approved' } };
  assert.equal(acceptanceFromDeposit(signed, payment(), 10, NOW), null);
});

test('AND A REJECTED QUOTE IS NOT FLIPPED BY A PAYMENT', () => {
  // The two mean opposite things, and the customer's own words win.
  assert.equal(acceptanceFromDeposit({ ...quote(), status: 'rejected' }, payment(), 10, NOW), null);
});

test('it is idempotent — a second confirmation changes nothing', () => {
  const first = acceptanceFromDeposit(quote(), payment(), 10, NOW);
  const after = { ...quote(), ...first };
  assert.equal(acceptanceFromDeposit(after, payment(), 10, '2026-11-29T13:00:00.000Z'), null);
});

test('the agreed total comes from the caller, not from the payment', () => {
  // The deposit is a fraction of the job; writing it as the contract total
  // would be a contract for the deposit.
  const stamp = acceptanceFromDeposit(
    { ...quote(), totalCost: 21371.55 }, { ...payment(), amount: 6411.47 }, 21371.55, NOW,
  );
  assert.equal(stamp?.agreedTotal, 21371.55);
  assert.equal(stamp?.signature.amount, 6411.47);
});

test('a nameless quote still gets a signer', () => {
  const stamp = acceptanceFromDeposit({ id: 'Q-1', totalCost: 10 }, payment(), 10, NOW);
  assert.equal(stamp?.signature.signerName, 'denise@example.test');
  const nobody = acceptanceFromDeposit({ id: 'Q-1' }, { ...payment(), customerEmail: '' }, 10, NOW);
  assert.equal(nobody?.signature.signerName, 'Customer');
});

test('rubbish in returns null rather than throwing', () => {
  assert.equal(acceptanceFromDeposit(null, payment(), 10, NOW), null);
  assert.equal(acceptanceFromDeposit(quote(), null as any, 10, NOW), null);
});
