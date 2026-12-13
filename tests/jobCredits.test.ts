/**
 * A CREDIT COMES OFF THE JOB — in the job's own figures, not only on screen.
 *
 * Eric, 2026-12-09: *"the reciept 11780 in micheals job is a credit we need a
 * way to make sure this is added cprrectly and make sure the scanner cant tell
 * purchace or credit"*.
 *
 * The scanner could already tell: `/job-financials/read-receipt` has returned
 * `kind: 'purchase' | 'credit'` since 2026-12-08, read from RETURN/REFUND/CREDIT
 * MEMO and a bracketed total, and deliberately never from `paymentType` — a
 * VISA refund is paymentType credit AND kind credit, a VISA purchase is
 * paymentType credit with kind purchase. `tests/creditKind` holds that rule.
 *
 * TWO THINGS WERE STILL WRONG, and both are about money rather than wording:
 *
 *   1. `recalculateJobFinancials` only ever ADDED. It writes `totalCosts` and
 *      therefore the profit on every job, so a $500 supplier refund made the
 *      job look $1,000 worse: $500 not taken off and $500 put on. `JobDetail`
 *      nets credits with `splitByKind`, so the screen and the stored summary
 *      disagreed.
 *   2. A receipt already recorded could only be DELETED. Correcting 11780
 *      meant destroying the supplier's record — photograph, invoice number,
 *      reading, who paid — and typing it again.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { receiptsTotal } from '../supabase/functions/server/jobReceipt.ts';
import { signedAmount } from '../src/app/lib/creditKind.ts';

const root = join(import.meta.dirname, '..');
const read = (p: string) => readFileSync(join(root, p), 'utf8').split('\r\n').join('\n');

const service = read('src/app/lib/services/jobFinancialService.tsx');
const detail = read('src/app/components/JobDetail.tsx');
/* The correction form moved here on 2026-12-12, so the three screens that list
   a job's receipts all offer it. Eric: *"why cant i edit the recipts from the
   active job?"* — the form existed, on one of the three. */
const row = read('src/app/components/JobReceiptRow.tsx');

/* ── the two sides of the same rule agree ───────────────────────────────── */

test('the server total and the client rule net a credit the same way', () => {
  const rows = [
    { totalCost: 1200 },                        // a purchase, no kind — the old shape
    { totalCost: 380.5, kind: 'purchase' },
    { totalCost: 90, kind: 'credit' },          // money back
  ];
  assert.equal(receiptsTotal(rows), 1490.5);
  const client = rows.reduce((t, r) => t + signedAmount(r as any), 0);
  assert.equal(Math.round(client * 100) / 100, receiptsTotal(rows));
});

test('a credit stored as a negative is still only one credit', () => {
  /* The sign must never be the thing that carries the meaning — a credit of
     -90 and a credit of 90 are the same fact, and both take 90 off. */
  assert.equal(receiptsTotal([{ totalCost: 100 }, { totalCost: -90, kind: 'credit' }]), 10);
  assert.equal(receiptsTotal([{ totalCost: 100 }, { totalCost: 90, kind: 'credit' }]), 10);
});

test('a row with no kind is a purchase, so nothing already recorded changes', () => {
  assert.equal(receiptsTotal([{ totalCost: 148.32 }, { totalCost: 2104.55 }]), 2252.87);
  assert.equal(receiptsTotal([{ totalCost: 10, kind: '' }]), 10);
  assert.equal(receiptsTotal([{ totalCost: 10, kind: null }]), 10);
});

/* ── and the job's stored figures use it ────────────────────────────────── */

test('the job total subtracts credits instead of adding them', () => {
  assert.match(service, /import \{ signedAmount \} from '\.\.\/creditKind';/,
    'the service has to read the one rule, not a second copy of it');
  assert.match(
    service,
    /purchases\.reduce\(\(sum, p\) => sum \+ signedAmount\(p as any\), 0\)/,
    'totalPurchases is adding every row again, so a refund makes a job look worse',
  );
  assert.ok(
    !/purchases\.reduce\(\(sum, p\) => sum \+ p\.totalCost, 0\)/.test(service),
    'the unsigned sum is still there',
  );
});

/* ── a recorded receipt can be corrected rather than destroyed ──────────── */

test('the service can correct a receipt in place', () => {
  assert.match(service, /updatePurchase\(jobId: string, id: string, patch: Partial<PurchaseEntry>\): void \{/);
  /* The amount is held as a magnitude whatever is typed. */
  assert.match(service, /next\.totalCost = Math\.round\(Math\.abs\(Number\(next\.totalCost\) \|\| 0\) \* 100\) \/ 100;/);
  /* The id and the job are not patchable — only this job is recalculated. */
  assert.match(service, /const next: PurchaseEntry = \{ \.\.\.was, \.\.\.patch, id, jobId \};/);
  /* And the totals move in the same write, or the correction is invisible. */
  const from = service.indexOf('updatePurchase(jobId: string');
  const body = service.slice(from, service.indexOf('deletePurchase(jobId: string'));
  assert.match(body, /this\.recalculateJobFinancials\(jobId\);/);
  assert.match(body, /logActivity/, 'a corrected cost that logs nothing cannot be traced');
});

test('the row offers the correction, and the amount keeps its direction', () => {
  assert.match(row, /jobFinancialService\.updatePurchase\(owningJob, String\(p\.id\), \{/);
  assert.match(row, /Credit \/ return/, 'there is no way to say which way the money went');
  /* A share of a split receipt is corrected AND removed on the job that holds
     the share, not on whichever job happens to be open. */
  assert.match(row, /const owningJob = String\(p\.jobId \|\| fallbackJobId\);/);
  assert.match(row, /jobFinancialService\.deletePurchase\(owningJob, String\(p\.id\)\);/);
  assert.ok(
    !/deletePurchase\(fallbackJobId/.test(row),
    'removing a share off the job on screen deletes nothing and says it worked',
  );
});

test('every screen that lists a job receipt renders that one row', () => {
  /* The whole of Eric's report: the form existed and the screen he was on did
     not have it. A second read-only list is how that happens again. */
  for (const file of [
    'src/app/components/JobDetail.tsx',
    'src/app/pages/JobTrackingHub.tsx',
    'src/app/pages/JobFinancialTracker.tsx',
  ]) {
    const src = read(file);
    assert.match(src, /JobReceiptRow/, `${file} lists receipts without the shared row`);
    assert.ok(
      !/purchase\.receiptUrl \&\&/.test(src),
      `${file} still draws its own read-only receipt`,
    );
  }
  /* And the form it replaced is gone from the screen it came from, rather than
     left behind as a second copy. */
  assert.ok(!/const \[fixing, setFixing\]/.test(detail), 'JobDetail kept its own correction form');
});

test('the reader still never derives the direction from the payment type', () => {
  /* The failure this whole area came from: VISA on the tender line is not a
     refund. Asserted here as well as in creditKind because it is the one
     sentence in the prompt that must not be edited away. */
  const financials = read('supabase/functions/server/job-financials.tsx');
  assert.match(financials, /kind is WHICH WAY THE MONEY WENT, and it is NOT paymentType/);
  assert.match(
    financials,
    /kind: String\(parsed\.kind \|\| ""\)\.toLowerCase\(\) === "credit" \? "credit" : "purchase"/,
  );
});
