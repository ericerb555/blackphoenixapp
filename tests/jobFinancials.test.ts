/**
 * How a job is doing, in money.
 *
 * This feeds a panel an owner makes decisions on, so the bar is the same as it
 * is for an invoice: every figure is a sum of records that can be shown, and
 * anything that cannot be counted is absent rather than estimated.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { jobFinancials, invoicesByJob } from '../src/app/lib/jobFinancials.ts';

test('a quoted job with nothing invoiced owes nothing and is all still to bill', () => {
  const f = jobFinancials(4632.4, []);
  assert.equal(f.quoted, 4632.4);
  assert.equal(f.invoiced, 0);
  assert.equal(f.paid, 0);
  assert.equal(f.outstanding, 0);
  assert.equal(f.toInvoice, 4632.4);
  assert.equal(f.overInvoiced, false);
});

test('one invoice, part paid', () => {
  const f = jobFinancials(4632.4, [
    { project_id: 'j1', total_amount: 4632.4, paid_amount: 1000, balance_due: 3632.4 },
  ]);
  assert.equal(f.invoiced, 4632.4);
  assert.equal(f.paid, 1000);
  assert.equal(f.outstanding, 3632.4);
  assert.equal(f.toInvoice, 0, 'the whole quote has been billed');
});

test('several invoices add up', () => {
  const f = jobFinancials(10000, [
    { total_amount: 3000, paid_amount: 3000, balance_due: 0 },
    { total_amount: 2000, paid_amount: 0, balance_due: 2000 },
  ]);
  assert.equal(f.invoiced, 5000);
  assert.equal(f.paid, 3000);
  assert.equal(f.outstanding, 2000);
  assert.equal(f.toInvoice, 5000);
  assert.equal(f.invoiceCount, 2);
});

test('the invoice’s own balance is trusted over recomputing it', () => {
  // A discount or write-off recorded on the invoice must not be argued with.
  const f = jobFinancials(1000, [{ total_amount: 1000, paid_amount: 200, balance_due: 500 }]);
  assert.equal(f.outstanding, 500, 'not 800');
});

test('with no balance recorded, it falls back to what is left', () => {
  const f = jobFinancials(1000, [{ total_amount: 1000, paid_amount: 200 }]);
  assert.equal(f.outstanding, 800);
});

test('an overpaid invoice does not produce a negative balance in the fallback', () => {
  const f = jobFinancials(1000, [{ total_amount: 1000, paid_amount: 1200 }]);
  assert.equal(f.outstanding, 0);
});

test('billing past the quote is flagged rather than hidden', () => {
  const f = jobFinancials(1000, [{ total_amount: 1500, paid_amount: 0, balance_due: 1500 }]);
  assert.equal(f.overInvoiced, true);
  assert.equal(f.toInvoice, -500, 'the sign says which way it went');
});

test('an unquoted job still reports what has been billed and paid', () => {
  const f = jobFinancials(null, [{ total_amount: 800, paid_amount: 800, balance_due: 0 }]);
  assert.equal(f.quoted, null);
  assert.equal(f.toInvoice, null, 'there is no quote to bill against, so this is not zero');
  assert.equal(f.invoiced, 800);
  assert.equal(f.paid, 800);
  assert.equal(f.overInvoiced, false, 'nothing to be over');
});

test('missing and unreadable figures count as nothing rather than NaN', () => {
  const f = jobFinancials(undefined, [
    { total_amount: null as any, paid_amount: undefined },
    { total_amount: 'not a number' as any },
  ]);
  assert.equal(f.invoiced, 0);
  assert.equal(f.paid, 0);
  assert.equal(f.outstanding, 0);
  assert.equal(Number.isNaN(f.invoiced), false);
});

test('nothing at all is a clean zero', () => {
  const f = jobFinancials(null, null);
  assert.deepEqual(
    { q: f.quoted, i: f.invoiced, p: f.paid, o: f.outstanding, t: f.toInvoice, c: f.invoiceCount },
    { q: null, i: 0, p: 0, o: 0, t: null, c: 0 },
  );
});

/* ── grouping ────────────────────────────────────────────────────────────── */

test('invoices group by the job they were raised against', () => {
  const byJob = invoicesByJob([
    { project_id: 'j1', total_amount: 100 },
    { project_id: 'j1', total_amount: 200 },
    { project_id: 'j2', total_amount: 300 },
  ]);
  assert.equal(byJob.get('j1')!.length, 2);
  assert.equal(byJob.get('j2')!.length, 1);
});

test('an invoice with no job belongs to no job, not to every job', () => {
  const byJob = invoicesByJob([
    { project_id: '', total_amount: 100 },
    { project_id: null, total_amount: 200 },
    { total_amount: 300 },
  ]);
  assert.equal(byJob.size, 0,
    'the two invoices in production carry no project_id; they must not attach themselves to something');
});

/* ── money that arrives without an invoice ───────────────────────────────── */

/**
 * ERIC'S DEMO QUOTE, 2026-11-30. Paid in full, reported as nothing paid.
 *
 * "the paid amount is shown as 0.00 and it fully paid can we make sure
 * everywhere in the app is synced to when payments hit we can not have miss
 * matching amounts this is very important."
 *
 * $10 quote, two $5 draws, both settled, both with payment records — and the
 * panel read `Paid 0.00`, because a draw paid from a quote link raises NO
 * invoice and every figure here came from invoices. Worse, `Still to bill`
 * showed the whole $10, which is the screen inviting the double charge he
 * named next: "i should not be able to bill out something already paid."
 */
const draw = (amount: number, over: Record<string, unknown> = {}) =>
  ({ amount, status: 'paid', ...over });

test("A QUOTE PAID BY ITS DRAWS READS AS PAID, not as nothing", () => {
  const f = jobFinancials(10, [], [draw(5), draw(5)]);
  assert.equal(f.paid, 10);
  assert.equal(f.directPaid, 10);
  assert.equal(f.invoiced, 0, 'no invoice was ever raised, and that is fine');
  assert.equal(f.stillToCollect, 0, 'they owe nothing');
});

test('AND IT IS NOT STILL BILLABLE', () => {
  const f = jobFinancials(10, [], [draw(5), draw(5)]);
  assert.equal(f.toInvoice, 0, 'nothing left to bill — the money is in');
});

test('a part-paid schedule bills only the rest', () => {
  const f = jobFinancials(10, [], [draw(5)]);
  assert.equal(f.paid, 5);
  assert.equal(f.stillToCollect, 5);
  assert.equal(f.toInvoice, 5, 'the unpaid half only');
});

test('A PAYMENT AGAINST AN INVOICE IS NOT COUNTED TWICE', () => {
  /*
   * The invoice already carries it in `paid_amount`. Counting both would
   * report double the money — a worse mismatch than the one being fixed.
   */
  const f = jobFinancials(
    1000,
    [{ total_amount: 1000, paid_amount: 400, balance_due: 600 }],
    [draw(400, { invoiceId: 'inv-1' })],
  );
  assert.equal(f.paid, 400, 'once, not 800');
  assert.equal(f.directPaid, 0);
  assert.equal(f.stillToCollect, 600);
});

test('snake_case invoice_id keeps a payment out of the direct total too', () => {
  const f = jobFinancials(100, [], [draw(50, { invoice_id: 'inv-2' })]);
  assert.equal(f.directPaid, 0);
});

test('ONLY MONEY THAT ARRIVED COUNTS', () => {
  // A started checkout is an intention. Counting it would report money the
  // bank has never seen, which is how a job looks paid and is not.
  for (const status of ['pending_confirmation', 'processing', 'failed', 'expired', 'demo', '']) {
    const f = jobFinancials(10, [], [draw(5, { status })]);
    assert.equal(f.directPaid, 0, status || '(blank)');
    assert.equal(f.stillToCollect, 10, status || '(blank)');
  }
  for (const status of ['paid', 'completed', 'succeeded', 'PAID', ' Paid ']) {
    assert.equal(jobFinancials(10, [], [draw(5, { status })]).directPaid, 5, status);
  }
});

test('collecting more than the quote is flagged, not hidden', () => {
  const f = jobFinancials(10, [], [draw(5), draw(5), draw(5)]);
  assert.equal(f.paid, 15);
  assert.equal(f.overInvoiced, true, 'over-collected counts as over-billed');
  assert.equal(f.stillToCollect, 0, 'never negative — they do not owe us less than nothing');
  assert.equal(f.toInvoice, -5, 'and the sign still says which way it went');
});

test('no payments passed at all behaves exactly as before', () => {
  // The argument is optional; every existing caller must be unaffected.
  const withNone = jobFinancials(1000, [{ total_amount: 400, paid_amount: 400, balance_due: 0 }]);
  const withEmpty = jobFinancials(1000, [{ total_amount: 400, paid_amount: 400, balance_due: 0 }], []);
  assert.deepEqual(withNone, withEmpty);
  assert.equal(withNone.paid, 400);
  assert.equal(withNone.directPaid, 0);
  assert.equal(withNone.toInvoice, 600);
});

test('rubbish in the payment list is ignored rather than thrown over', () => {
  const f = jobFinancials(10, [], [null, undefined, {}, draw(5)] as any);
  assert.equal(f.directPaid, 5);
});

test('the direct figure may be passed as a NUMBER, for the board', () => {
  /*
   * The pipeline holds one `PaymentProgress` per quote rather than the payment
   * rows — fetching per card would be thirty requests — and that object
   * already reports `directPaidTotal`, summed by the same rule on the server.
   * Passing the number keeps the browser from summing payments a second time,
   * which is the fault this codebase keeps paying for.
   */
  const rows = jobFinancials(10, [], [draw(5), draw(5)]);
  const asNumber = jobFinancials(10, [], 10);
  assert.equal(asNumber.paid, rows.paid);
  assert.equal(asNumber.directPaid, rows.directPaid);
  assert.equal(asNumber.stillToCollect, rows.stillToCollect);
  assert.equal(asNumber.toInvoice, rows.toInvoice);
});

test('a nonsense direct figure is nothing, not NaN and not negative', () => {
  for (const bad of [NaN, -50, 'lots' as any, null, undefined]) {
    const f = jobFinancials(10, [], bad as any);
    assert.equal(f.directPaid, 0, String(bad));
    assert.equal(f.stillToCollect, 10, String(bad));
  }
});
