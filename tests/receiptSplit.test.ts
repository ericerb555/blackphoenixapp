/**
 * One dump ticket across several jobs, and the penny that has to land.
 *
 * Eric, 2026-12-08: *"i want to be able to add mutiple jobs to a dump reciept
 * it should allow me to spilt up the cost between the jobs to keep
 * accountability"*.
 *
 * The properties that must not quietly change: the shares have to account for
 * the whole ticket, because money that left the company and sits in nobody's
 * costs appears on no screen; the form types the OTHER jobs and this job keeps
 * the computed remainder, which is what stops $100 across three jobs coming to
 * $99.99; and a job named twice is refused rather than having its two rows
 * added, since one of them is almost always the job somebody forgot to
 * change.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { parseSplit, splitStamp, remainderFor, parseAmount } from '../src/app/lib/receiptSplit.ts';
import { signedAmount, splitByKind } from '../src/app/lib/creditKind.ts';

/* ── the shares have to account for the ticket ───────────────────────────── */

test('a split that adds up is accepted, to the cent', () => {
  const out = parseSplit(
    [{ jobId: 'wr_a', amount: 120 }, { jobId: 'wr_b', amount: 120 }, { jobId: 'wr_c', amount: 120 }],
    360,
  );
  assert.equal(out.ok, true);
  assert.deepEqual(out.legs, [
    { jobId: 'wr_a', amount: 120 },
    { jobId: 'wr_b', amount: 120 },
    { jobId: 'wr_c', amount: 120 },
  ]);
});

test('money left on no job is refused, and the difference is named', () => {
  const out = parseSplit([{ jobId: 'wr_a', amount: 100 }, { jobId: 'wr_b', amount: 240 }], 360);
  assert.equal(out.ok, false);
  assert.match(String(out.error), /\$340\.00/);
  assert.match(String(out.error), /\$360\.00/);
  assert.match(String(out.error), /\$20\.00 is on no job/);
});

test('shares over the ticket are refused too, and say by how much', () => {
  const out = parseSplit([{ jobId: 'wr_a', amount: 200 }, { jobId: 'wr_b', amount: 200 }], 360);
  assert.equal(out.ok, false);
  assert.match(String(out.error), /\$40\.00 more/);
});

test('a penny out is out', () => {
  const out = parseSplit([{ jobId: 'a', amount: 33.33 }, { jobId: 'b', amount: 33.33 }, { jobId: 'c', amount: 33.33 }], 100);
  assert.equal(out.ok, false);
  /* And the shape the form produces does pass: the other jobs are typed and
     THIS job keeps the remainder, so the penny has nowhere to go missing. */
  const typed = ['33.33', '33.33'];
  const left = remainderFor(100, typed);
  assert.equal(left, 33.34);
  const ok = parseSplit(
    [{ jobId: 'a', amount: typed[0] }, { jobId: 'b', amount: typed[1] }, { jobId: 'c', amount: left }],
    100,
  );
  assert.equal(ok.ok, true);
});

/* ── the refusals ────────────────────────────────────────────────────────── */

test('a split of one job is not a split', () => {
  const out = parseSplit([{ jobId: 'wr_a', amount: 360 }], 360);
  assert.equal(out.ok, false);
  assert.match(String(out.error), /at least two jobs/);
});

test('nothing to split across is said plainly', () => {
  assert.match(String(parseSplit([], 360).error), /Which jobs/);
  assert.match(String(parseSplit(null, 360).error), /Which jobs/);
  assert.match(String(parseSplit('wr_a,wr_b', 360).error), /Which jobs/);
});

test('the same job twice is refused, not added together', () => {
  const out = parseSplit([{ jobId: 'wr_a', amount: 180 }, { jobId: 'wr_a', amount: 180 }], 360);
  assert.equal(out.ok, false);
  assert.match(String(out.error), /twice/);
});

test('a row with no job, and a row with no share', () => {
  assert.match(String(parseSplit([{ jobId: '', amount: 180 }, { jobId: 'b', amount: 180 }], 360).error), /no job on it/);
  assert.match(String(parseSplit([{ jobId: 'a', amount: '' }, { jobId: 'b', amount: 180 }], 360).error), /no share typed on it/);
  assert.match(String(parseSplit([{ jobId: 'a', amount: 0 }, { jobId: 'b', amount: 360 }], 360).error), /no share\./);
  assert.match(String(parseSplit([{ jobId: 'a', amount: -10 }, { jobId: 'b', amount: 370 }], 360).error), /no share\./);
});

test('a ticket of nothing has nothing to split', () => {
  assert.match(String(parseSplit([{ jobId: 'a', amount: 1 }, { jobId: 'b', amount: 1 }], 0).error), /How much was the receipt/);
});

test('typed money with a dollar sign and a comma is read', () => {
  const out = parseSplit([{ jobId: 'a', amount: '$1,200.50' }, { jobId: 'b', amount: '799.50' }], 2000);
  assert.equal(out.ok, true);
  assert.deepEqual(out.legs?.map((l) => l.amount), [1200.5, 799.5]);
});

/* ── the remainder this job keeps ───────────────────────────────────────── */

test('the remainder is what is left after the other jobs', () => {
  assert.equal(remainderFor(360, ['120', '120']), 120);
  assert.equal(remainderFor(100, ['33.33', '33.33']), 33.34);
  /* A box not yet typed counts as nothing typed, so the figure on the screen
     while somebody is mid-type is the whole ticket less what IS there. */
  assert.equal(remainderFor(360, ['120', '']), 240);
  /* Over the ticket goes negative, which is what the screen says in words. */
  assert.equal(remainderFor(360, ['200', '200']), -40);
});

test('a blank share is missing and not zero', () => {
  assert.ok(Number.isNaN(parseAmount('')));
  assert.ok(Number.isNaN(parseAmount('   ')));
  assert.equal(parseAmount('$1,200.50'), 1200.5);
  assert.equal(parseAmount(0), 0);
});

/* ── the stamp that ties the legs together ───────────────────────────────── */

test('every leg can find the others, and the ticket total', () => {
  const stamp = splitStamp('purchase_1', 360, [
    { jobId: 'wr_a', amount: 120 },
    { jobId: 'wr_b', amount: 240 },
  ]);
  assert.deepEqual(stamp, {
    receiptId: 'purchase_1',
    receiptTotal: 360,
    jobIds: ['wr_a', 'wr_b'],
  });
});

/* ── a credit splits the same way, because it is a magnitude ─────────────── */

test('a credit splits by magnitude, and the direction stays on the row', () => {
  /*
   * Eric, 2026-12-08: *"do the credit split too"*. `creditKind.ts` settled
   * that a credit is a positive number with a direction, so the split needs no
   * arithmetic of its own: a $90 refund across two jobs is $60 and $30, and
   * each leg says `kind: 'credit'`.
   */
  const out = parseSplit([{ jobId: 'a', amount: 60 }, { jobId: 'b', amount: 30 }], 90);
  assert.equal(out.ok, true);

  const legs = (out.legs || []).map((l) => ({ ...l, kind: 'credit' as const, totalCost: l.amount }));
  /* Positive on the row, negative in effect — and the two legs net to the
     whole credit, not to twice it or to nothing. */
  assert.deepEqual(legs.map((l) => l.totalCost), [60, 30]);
  assert.deepEqual(legs.map(signedAmount), [-60, -30]);

  const { spent, credited, net } = splitByKind(legs);
  assert.equal(spent, 0);
  assert.equal(credited, 90);
  assert.equal(net, -90);
});

test('a credit is never expressed as a negative share', () => {
  /* Putting the direction in the sign AND in `kind` is how a refund stops
     being tellable from a minus somebody typed. */
  const out = parseSplit([{ jobId: 'a', amount: -60 }, { jobId: 'b', amount: -30 }], 90);
  assert.equal(out.ok, false);
  assert.match(String(out.error), /no share\./);
});

test('the form carries the kind onto every leg, and groups a credit as one', () => {
  /*
   * Asserted on the source because there is no DOM here, and this is the wire
   * that makes the whole thing work: a leg written without `kind` is a refund
   * recorded as a purchase, which INCREASES what the job spent — the exact
   * fault `creditKind.ts` was written for.
   */
  const form = readFileSync('src/app/components/JobDetail.tsx', 'utf8');
  const split = form.slice(form.indexOf('for (const leg of checked.legs)'), form.indexOf('setSplitRows([]);'));
  assert.match(split, /kind: receipt\.kind/, 'a leg must carry the direction');
  assert.match(split, /receipt\.kind === 'credit' \? 'Credit' : 'Materials'/, 'a credit is its own category');
  assert.match(split, /splitOf: stamp/);
  /* And the refusal that used to stand here is gone. */
  assert.doesNotMatch(form, /A credit cannot be split yet/);
});
