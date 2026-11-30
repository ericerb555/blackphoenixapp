/**
 * Calling back an invoice so the payment schedule can move again.
 *
 * The case that drove it is in production: Michael Saverse's fifth draw is
 * `invoiced` against `invoice:9013a561-…`, a record that does not exist, and
 * the editor renders the amount inputs only for a `pending` draw. So the row
 * froze and the schedule with it.
 *
 * The rule that matters most here is the one about money: a recall is not a
 * refund, and anything paid must be refused rather than quietly voided.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  recallVerdict, recalledDraw, voidedInvoice, withDrawRecalled, drawById,
  invoiceHasMoney, withDrawsFreedForInvoice,
} from '../supabase/functions/server/drawRecall.ts';

const STAMP = { at: '2026-11-30T02:00:00.000Z', by: 'ericerb555@proton.me' };

const draw = (over: any = {}) => ({
  id: 'd5', label: 'Final Clean-Up and Handover', amount: 475.6,
  status: 'invoiced', invoiceId: 'inv-1', ...over,
});

/* ── may it be called back? ──────────────────────────────────────────────── */

test('an invoiced draw with an unpaid invoice is recalled, and the invoice voided', () => {
  const v = recallVerdict(draw(), { id: 'inv-1', status: 'draft' });
  assert.equal(v.allowed, true);
  assert.equal(v.voidInvoice, true);
});

test('A PAID DRAW IS REFUSED — that is a refund, not a recall', () => {
  const v = recallVerdict(draw({ status: 'paid' }), { id: 'inv-1', status: 'paid' });
  assert.equal(v.allowed, false);
  assert.match(v.reason, /refund/i);
});

test('A PAID INVOICE IS REFUSED even when the draw has not caught up', () => {
  /*
   * The draw says invoiced and the invoice says paid — the webhook landed and
   * the schedule was not rewritten. Voiding here would leave real money
   * attached to a document saying nothing is owed.
   */
  for (const status of ['paid', 'partial', 'partially_paid', 'settled', 'completed']) {
    const v = recallVerdict(draw(), { id: 'inv-1', status });
    assert.equal(v.allowed, false, status);
    assert.match(v.reason, /refund/i, status);
  }
});

test('any positive amount paid refuses it, whatever the status says', () => {
  for (const key of ['amount_paid', 'amountPaid', 'paid_amount', 'paidAmount']) {
    const v = recallVerdict(draw(), { id: 'inv-1', status: 'sent', [key]: 100 });
    assert.equal(v.allowed, false, key);
  }
});

test('ABSENT IS NOT ZERO, and zero is not money', () => {
  // A record with no amount_paid must not read as paid, and one with 0 must
  // not read as paid either. Number(null) is 0, which is how this goes wrong.
  assert.equal(invoiceHasMoney({ status: 'sent' }), false);
  assert.equal(invoiceHasMoney({ status: 'sent', amount_paid: null }), false);
  assert.equal(invoiceHasMoney({ status: 'sent', amount_paid: 0 }), false);
  assert.equal(invoiceHasMoney({ status: 'sent', amount_paid: '' }), false);
  assert.equal(invoiceHasMoney({ status: 'sent', amount_paid: '0.00' }), false);
  assert.equal(invoiceHasMoney({ status: 'sent', amount_paid: 0.01 }), true);
  assert.equal(invoiceHasMoney(null), false);
});

test("A MISSING INVOICE STILL FREES THE DRAW — Michael's row", () => {
  /*
   * `invoice:9013a561-…` was never stored. Refusing because the invoice
   * cannot be found would leave the one genuinely broken schedule in
   * production stuck for good.
   */
  const v = recallVerdict(draw({ invoiceId: '9013a561-e043-433b-8d38-a296e7d9407e' }), null);
  assert.equal(v.allowed, true);
  assert.equal(v.voidInvoice, false, 'there is nothing to void');
  assert.match(v.note, /no longer exists/);
});

test('an already-void invoice frees the draw without voiding twice', () => {
  for (const status of ['void', 'voided', 'cancelled', 'canceled']) {
    const v = recallVerdict(draw(), { id: 'inv-1', status });
    assert.equal(v.allowed, true, status);
    assert.equal(v.voidInvoice, false, status);
  }
});

test('a pending draw has nothing to call back', () => {
  const v = recallVerdict(draw({ status: 'pending', invoiceId: undefined }), null);
  assert.equal(v.allowed, false);
  assert.match(v.reason, /nothing to call back/i);
});

test('a draw that is not there is refused, not invented', () => {
  assert.equal(recallVerdict(null, null).allowed, false);
  assert.equal(recallVerdict(undefined, { id: 'inv-1' }).allowed, false);
});

test('status is read case- and space-insensitively', () => {
  assert.equal(recallVerdict(draw({ status: ' PAID ' }), null).allowed, false);
  assert.equal(recallVerdict(draw(), { id: 'i', status: ' Paid ' }).allowed, false);
});

/* ── what the recall writes ──────────────────────────────────────────────── */

test('the freed draw is pending, and keeps a trail to the invoice it raised', () => {
  const freed = recalledDraw(draw(), STAMP);
  assert.equal(freed.status, 'pending');
  assert.equal('invoiceId' in freed, false, 'the live pointer must be gone');
  assert.equal(freed.recalledInvoiceId, 'inv-1', 'the trail must not be');
  assert.equal(freed.recalledAt, STAMP.at);
  assert.equal(freed.recalledBy, STAMP.by);
});

test('the amount and label survive — a recall is not a reset', () => {
  const freed = recalledDraw(draw(), STAMP);
  assert.equal(freed.amount, 475.6);
  assert.equal(freed.label, 'Final Clean-Up and Handover');
});

test('a reason is recorded when one is given, and not invented when not', () => {
  assert.equal(recalledDraw(draw(), STAMP).recallReason, undefined);
  const withReason = recalledDraw(draw(), { ...STAMP, reason: 'Schedule renegotiated' });
  assert.equal(withReason.recallReason, 'Schedule renegotiated');
});

test('a draw with no invoiceId records no phantom trail', () => {
  const freed = recalledDraw(draw({ invoiceId: '' }), STAMP);
  assert.equal('recalledInvoiceId' in freed, false);
});

test('THE INVOICE IS VOIDED, NOT DELETED — the number stays in the series', () => {
  const inv = {
    id: 'inv-1', invoice_number: 'INV-20261125-2E1262', total: 475.6,
    status: 'sent', balance_due: 475.6,
  };
  const dead = voidedInvoice(inv, STAMP);
  assert.equal(dead.status, 'void');
  assert.equal(dead.invoice_number, 'INV-20261125-2E1262', 'the number is issued; it stays');
  assert.equal(dead.total, 475.6, 'what was raised is a fact about the job');
  assert.equal(dead.voidedBy, STAMP.by);
  /* Not 0 — a zero balance is what a PAID invoice looks like. */
  assert.equal(dead.balance_due, null);
});

/* ── the schedule ────────────────────────────────────────────────────────── */

test('only the named draw changes', () => {
  const schedule = [
    { id: 'd1', status: 'pending', amount: 17000 },
    { id: 'd5', status: 'invoiced', amount: 475.6, invoiceId: 'inv-1' },
  ];
  const out = withDrawRecalled(schedule, 'd5', STAMP);
  assert.ok(out);
  assert.equal(out!.schedule[0].status, 'pending');
  assert.equal(out!.schedule[0].amount, 17000);
  assert.equal(out!.schedule[1].status, 'pending');
  assert.equal(out!.schedule.length, 2, 'nothing is added or dropped');
});

test('the input schedule is not mutated', () => {
  const schedule = [{ id: 'd5', status: 'invoiced', invoiceId: 'inv-1' }];
  withDrawRecalled(schedule, 'd5', STAMP);
  assert.equal(schedule[0].status, 'invoiced', 'the caller decides when to write');
  assert.equal(schedule[0].invoiceId, 'inv-1');
});

test('null when there is nothing to change, so a caller can tell', () => {
  assert.equal(withDrawRecalled([{ id: 'd1' }], 'nope', STAMP), null);
  assert.equal(withDrawRecalled([], 'd1', STAMP), null);
  assert.equal(withDrawRecalled(null, 'd1', STAMP), null);
  assert.equal(withDrawRecalled([{ id: 'd1' }], '', STAMP), null);
});

test('drawById finds a row and refuses to guess', () => {
  const schedule = [{ id: 'd1' }, { id: 'd5', label: 'Final' }];
  assert.equal(drawById(schedule, 'd5').label, 'Final');
  assert.equal(drawById(schedule, 'd9'), null);
  assert.equal(drawById(schedule, ''), null);
  assert.equal(drawById(null, 'd1'), null);
});

/* ── deleting an invoice must free its draw ──────────────────────────────── */

test('DELETING AN INVOICE FREES THE DRAW THAT POINTED AT IT', () => {
  /*
   * The prevention, not the cure. This is how Michael's row broke: the invoice
   * was deleted and `DELETE /invoices/:id` removed the record and nothing
   * else, so the schedule kept a frozen row pointing at a document that no
   * longer existed — and a frozen row renders no inputs.
   */
  const schedule = [
    { id: 'd4', status: 'pending', amount: 6069.87 },
    { id: 'd5', status: 'invoiced', amount: 475.6, invoiceId: 'inv-gone' },
  ];
  const out = withDrawsFreedForInvoice(schedule, 'inv-gone', STAMP);
  assert.ok(out);
  assert.deepEqual(out!.freed, ['d5']);
  assert.equal(out!.schedule[1].status, 'pending');
  assert.equal(out!.schedule[1].recalledInvoiceId, 'inv-gone');
  assert.equal(out!.schedule[1].amount, 475.6, 'the figure survives');
  assert.equal(out!.schedule[0].amount, 6069.87, 'and the other rows are untouched');
});

test('A PAID DRAW KEEPS ITS STATUS even when the invoice is deleted', () => {
  // The money is real whatever happens to the document. Marking it pending
  // would put it back on the list of things to bill.
  const schedule = [{ id: 'd1', status: 'paid', amount: 17000, invoiceId: 'inv-gone' }];
  assert.equal(withDrawsFreedForInvoice(schedule, 'inv-gone', STAMP), null);
  assert.equal(schedule[0].status, 'paid');
});

test('draws pointing at a different invoice are left alone', () => {
  const schedule = [{ id: 'd5', status: 'invoiced', invoiceId: 'inv-other' }];
  assert.equal(withDrawsFreedForInvoice(schedule, 'inv-gone', STAMP), null);
});

test('null when there is nothing to free, so the delete need not rewrite', () => {
  assert.equal(withDrawsFreedForInvoice([], 'inv-1', STAMP), null);
  assert.equal(withDrawsFreedForInvoice(null, 'inv-1', STAMP), null);
  assert.equal(withDrawsFreedForInvoice([{ id: 'd1' }], '', STAMP), null);
});

test('two rows on one invoice are both freed, not just the first', () => {
  // Should not happen; if it has, leaving one frozen against a deleted
  // document is exactly the state being repaired.
  const schedule = [
    { id: 'd2', status: 'invoiced', invoiceId: 'dup' },
    { id: 'd3', status: 'invoiced', invoiceId: 'dup' },
  ];
  const out = withDrawsFreedForInvoice(schedule, 'dup', STAMP);
  assert.deepEqual(out!.freed, ['d2', 'd3']);
});
