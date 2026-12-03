/**
 * A receipt added from a phone must not cost anybody the others.
 *
 * Eric, 2026-12-02: "as well ass add reciepts."
 *
 * The test that matters most here is the append one. The route that already
 * existed, `POST /job-financials/kv`, takes a key and a WHOLE value and writes
 * it last-wins, and `jobFinancialService` is a localStorage cache — so a phone
 * posting its own copy would have deleted every receipt added since that copy
 * was loaded.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  receiptFrom, appendReceipt, looksLikeDuplicate, receiptsTotal,
  RECEIPT_CEILING, PAID_WITH, RECEIPT_CATEGORIES,
} from '../supabase/functions/server/jobReceipt.ts';

const CONTEXT = {
  jobId: 'wr_1795195448482_1wag8',
  submittedBy: 'Codey.Parsons@yahoo.com',
  submittedByName: 'Codey Parsons',
  id: 'purchase_1',
  now: '2026-12-02T15:04:05.000Z',
};

const good = { vendor: 'Home Depot', totalCost: 148.32, description: 'Deck screws and joist hangers' };

/* ── the record ──────────────────────────────────────────────────────────── */

test('A RECEIPT FROM THE YARD BECOMES A JOB COST', () => {
  const { ok, receipt } = receiptFrom(good, CONTEXT);
  assert.equal(ok, true);
  assert.equal(receipt!.jobId, 'wr_1795195448482_1wag8');
  assert.equal(receipt!.vendor, 'Home Depot');
  assert.equal(receipt!.totalCost, 148.32);
  /* quantity × unitCost must multiply back to the total, because that is what
     job costing does with a PurchaseEntry. */
  assert.equal(receipt!.quantity * receipt!.unitCost, 148.32);
  assert.equal(receipt!.date, '2026-12-02', 'today, from the clock passed in');
  assert.equal(receipt!.status, 'submitted', 'a cost, not yet an approved reimbursement');
  assert.equal(receipt!.source, 'employee-portal');
});

test('WHO GETS PAID BACK COMES FROM THE TOKEN, never the body', () => {
  const { receipt } = receiptFrom(
    { ...good, ...({ submittedBy: 'someone.else@example.com', paidBy: 'Someone Else' } as any) },
    CONTEXT,
  );
  assert.equal(receipt!.submittedBy, 'codey.parsons@yahoo.com', 'lowercased, from the context');
  assert.equal(receipt!.paidBy, 'Codey Parsons');
});

test('out of their own pocket is reimbursable; the company card is not', () => {
  assert.equal(receiptFrom({ ...good, paidWith: 'personal' }, CONTEXT).receipt!.reimbursable, true);
  assert.equal(receiptFrom({ ...good, paidWith: 'cash' }, CONTEXT).receipt!.reimbursable, true);
  assert.equal(receiptFrom({ ...good, paidWith: 'company-card' }, CONTEXT).receipt!.reimbursable, false);
  assert.equal(receiptFrom({ ...good, paidWith: 'company-account' }, CONTEXT).receipt!.reimbursable, false);
  /* Unknown means personal — the direction that owes somebody money rather
     than quietly losing their claim. */
  assert.equal(receiptFrom({ ...good, paidWith: 'bitcoin' }, CONTEXT).receipt!.reimbursable, true);
  assert.equal(receiptFrom({ ...good, paidWith: 'bitcoin' }, CONTEXT).receipt!.paymentMethod, 'personal');
});

test('the money is read the way somebody types it', () => {
  for (const [typed, expected] of [['148.32', 148.32], ['$148.32', 148.32], ['1,148.32', 1148.32], [12, 12]] as any[]) {
    assert.equal(receiptFrom({ ...good, totalCost: typed }, CONTEXT).receipt!.totalCost, expected, String(typed));
  }
});

/* ── refusing, rather than coercing ──────────────────────────────────────── */

test('IT REFUSES INSTEAD OF INVENTING — they are holding the paper', () => {
  const cases: [any, RegExp][] = [
    [{ ...good, vendor: '' }, /who did you buy it from/i],
    [{ ...good, vendor: '   ' }, /who did you buy it from/i],
    [{ ...good, totalCost: '' }, /how much/i],
    [{ ...good, totalCost: 'abc' }, /how much/i],
    [{ ...good, totalCost: 0 }, /more than nothing/i],
    [{ ...good, totalCost: -20 }, /more than nothing/i],
    [{ ...good, totalCost: RECEIPT_CEILING + 1 }, /ask the office/i],
    [{ ...good, date: 'last tuesday' }, /not a date/i],
    [{ ...good, date: '2026-12-03' }, /future/i],
  ];
  for (const [input, expected] of cases) {
    const result = receiptFrom(input, CONTEXT);
    assert.equal(result.ok, false, JSON.stringify(input));
    assert.match(String(result.error), expected);
    assert.equal(result.receipt, undefined, 'nothing is returned on a refusal');
  }
});

test('no job and no signed-in person are both refusals', () => {
  assert.match(String(receiptFrom(good, { ...CONTEXT, jobId: '' }).error), /which job/i);
  assert.match(String(receiptFrom(good, { ...CONTEXT, submittedBy: '' }).error), /sign in/i);
});

test('a past date is kept as the day on the paper', () => {
  const { receipt } = receiptFrom({ ...good, date: '2026-11-28' }, CONTEXT);
  assert.equal(receipt!.date, '2026-11-28');
  /* And a full timestamp is trimmed to its day — a receipt is from a day, not
     an instant, so a phone in another timezone cannot file it under tomorrow. */
  assert.equal(receiptFrom({ ...good, date: '2026-11-28T23:50:00Z' }, CONTEXT).receipt!.date, '2026-11-28');
});

test('an unknown category falls back to materials rather than being refused', () => {
  assert.equal(receiptFrom({ ...good, category: 'nonsense' }, CONTEXT).receipt!.category, 'materials');
  for (const category of RECEIPT_CATEGORIES) {
    assert.equal(receiptFrom({ ...good, category }, CONTEXT).receipt!.category, category);
  }
  assert.ok(PAID_WITH.length >= 3);
});

test('the description falls back to the vendor rather than being blank', () => {
  assert.equal(receiptFrom({ vendor: 'Irving', totalCost: 60 }, CONTEXT).receipt!.description, 'Irving');
});

test('a photograph travels when there is one, and is absent when not', () => {
  assert.equal(receiptFrom(good, CONTEXT).receipt!.receiptUrl, undefined);
  const withPhoto = receiptFrom(good, { ...CONTEXT, receiptUrl: 'storage://job-receipts/a.jpg' });
  assert.equal(withPhoto.receipt!.receiptUrl, 'storage://job-receipts/a.jpg');
});

/* ── the append, which is the whole point ────────────────────────────────── */

test('APPENDING NEVER LOSES WHAT WAS ALREADY THERE', () => {
  const mine = receiptFrom(good, CONTEXT).receipt!;
  const theirs = [
    { id: 'purchase_old_1', vendor: 'Kamco', totalCost: 2104.55, date: '2026-11-20' },
    { id: 'purchase_old_2', vendor: 'Irving', totalCost: 88.1, date: '2026-11-21' },
  ];
  const after = appendReceipt(theirs, mine);
  assert.equal(after.length, 3);
  assert.equal(after[0].id, 'purchase_old_1');
  assert.equal(after[1].id, 'purchase_old_2');
  assert.equal(after[2].id, 'purchase_1');
  /* The originals are untouched objects, not rebuilt ones. */
  assert.equal(after[0].totalCost, 2104.55);
});

test('the same receipt twice is one receipt', () => {
  const mine = receiptFrom(good, CONTEXT).receipt!;
  const once = appendReceipt([], mine);
  const twice = appendReceipt(once, mine);
  assert.equal(twice.length, 1, 'a double tap or a retry is not a second cost');
});

test('rubbish already stored is kept, not tidied away', () => {
  /* It is somebody's record even when this code cannot read it, and dropping
     rows on the way past is how a cost disappears. */
  const after = appendReceipt([null, 'junk', { noId: true }], receiptFrom(good, CONTEXT).receipt!);
  assert.equal(after.length, 4);
});

test('a missing or broken array is still appended to', () => {
  for (const before of [undefined, null, 'nope', 42, {}]) {
    const after = appendReceipt(before as any, receiptFrom(good, CONTEXT).receipt!);
    assert.equal(after.length, 1, JSON.stringify(before));
  }
});

/* ── the duplicate warning, which never blocks ───────────────────────────── */

test('the same shop, amount and day is flagged — and not refused', () => {
  const mine = receiptFrom(good, CONTEXT).receipt!;
  const already = [{ id: 'other', vendor: 'HOME DEPOT', totalCost: 148.32, date: '2026-12-02' }];
  assert.equal(looksLikeDuplicate(already, mine), true, 'case does not matter');
  /* Two identical receipts in a day do happen, so appending still works. */
  assert.equal(appendReceipt(already, mine).length, 2);
});

test('a different day, shop or amount is not a duplicate', () => {
  const mine = receiptFrom(good, CONTEXT).receipt!;
  assert.equal(looksLikeDuplicate([{ id: 'o', vendor: 'Home Depot', totalCost: 148.32, date: '2026-12-01' }], mine), false);
  assert.equal(looksLikeDuplicate([{ id: 'o', vendor: 'Lowes', totalCost: 148.32, date: '2026-12-02' }], mine), false);
  assert.equal(looksLikeDuplicate([{ id: 'o', vendor: 'Home Depot', totalCost: 148.33, date: '2026-12-02' }], mine), false);
  assert.equal(looksLikeDuplicate([], mine), false);
  assert.equal(looksLikeDuplicate(null, mine), false);
});

/* ── the total ───────────────────────────────────────────────────────────── */

test('the total is money, and rubbish counts as nothing rather than NaN', () => {
  assert.equal(receiptsTotal([{ totalCost: 148.32 }, { totalCost: 2104.55 }]), 2252.87);
  assert.equal(receiptsTotal([{ totalCost: 10 }, { totalCost: 'abc' }, null, {}]), 10);
  assert.equal(receiptsTotal([]), 0);
  assert.equal(receiptsTotal(null), 0);
});
