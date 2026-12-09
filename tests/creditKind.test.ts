/**
 * A credit is a positive number with a direction.
 *
 * Eric, 2026-12-08: *"i just added reciepts but the one that was a credit it
 * wasnt added as a credit"*. It could not be: `JobDetail` refused anything not
 * positive, and every job total only added — so a supplier refund bounced at
 * the door, and typed in positive it INCREASED what the job had spent, which
 * is the worse outcome because it looks like it worked.
 *
 * The invoice already had the rule. This is that rule shared, so the two
 * cannot drift, and these are the properties that must not quietly change:
 * an absent `kind` still means a purchase, a magnitude is never a sign, and
 * the two halves of a split are both positive.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  kindOf, isCredit, magnitude, signedAmount, splitByKind,
} from '../src/app/lib/creditKind.ts';

test('ABSENT MEANS PURCHASE — every row already written has no kind', () => {
  /*
   * The load-bearing one. Reading a missing `kind` as anything else would
   * reinterpret costs that are already in a job's figures and invoices that
   * have already gone to customers.
   */
  assert.equal(kindOf({}), 'purchase');
  assert.equal(kindOf(null), 'purchase');
  assert.equal(kindOf(undefined), 'purchase');
  assert.equal(kindOf({ kind: '' }), 'purchase');
  assert.equal(kindOf({ kind: 'materials' }), 'purchase', 'an unknown kind is not a credit');
  assert.equal(isCredit({ totalCost: 90 }), false);
});

test('a credit is recognised however it is cased or padded', () => {
  for (const k of ['credit', 'Credit', ' CREDIT ']) {
    assert.equal(kindOf({ kind: k }), 'credit', JSON.stringify(k));
  }
});

test('THE AMOUNT IS A MAGNITUDE, never a sign', () => {
  /*
   * Typing -90 on a credit means the same as typing 90. If the sign carried
   * the meaning, a credit entered negative would cancel itself back into a
   * purchase and nothing could tell that from a typo.
   */
  assert.equal(magnitude({ totalCost: 90 }), 90);
  assert.equal(magnitude({ totalCost: -90 }), 90);
  assert.equal(signedAmount({ kind: 'credit', totalCost: -90 }), -90);
  assert.equal(signedAmount({ kind: 'credit', totalCost: 90 }), -90);
  assert.equal(signedAmount({ totalCost: 90 }), 90);
});

test('an invoice line prices as qty x rate, a receipt carries one total', () => {
  assert.equal(signedAmount({ qty: 3, rate: 25 }), 75);
  assert.equal(signedAmount({ kind: 'credit', qty: 3, rate: 25 }), -75);
  /* totalCost wins when present — a receipt has no qty. */
  assert.equal(signedAmount({ totalCost: 400, qty: 99, rate: 99 }), 400);
});

test('rubbish is zero rather than NaN, which would poison a total', () => {
  assert.equal(signedAmount({ totalCost: 'abc' as any }), 0);
  assert.equal(signedAmount({ qty: null, rate: undefined }), 0);
  assert.equal(signedAmount(null), 0);
  assert.equal(magnitude({ totalCost: '' }), 0);
});

test('BOTH HALVES OF A SPLIT ARE POSITIVE, and net carries the direction', () => {
  /*
   * A screen shows "spent $400, credits $90". Neither of those figures should
   * arrive carrying a minus sign of its own, or it gets printed twice.
   */
  const rows = [
    { totalCost: 400 },
    { kind: 'credit', totalCost: 90 },
    { totalCost: 60 },
  ];
  assert.deepEqual(splitByKind(rows), { spent: 460, credited: 90, net: 370 });
});

test('a credit larger than the purchases leaves a negative net, not a clamp', () => {
  /*
   * A job can genuinely be in credit — a return after the last purchase. The
   * figure must say so rather than floor at zero, which would hide money.
   */
  assert.deepEqual(
    splitByKind([{ totalCost: 50 }, { kind: 'credit', totalCost: 200 }]),
    { spent: 50, credited: 200, net: -150 },
  );
});

test('nothing in means zero out', () => {
  assert.deepEqual(splitByKind([]), { spent: 0, credited: 0, net: 0 });
  assert.deepEqual(splitByKind(null), { spent: 0, credited: 0, net: 0 });
});

/*
 * ─────────────────────────────────────────────────────────────────────────────
 * THE READER, AND THE WORD THAT MEANS TWO THINGS
 * ─────────────────────────────────────────────────────────────────────────────
 *
 * `paymentType: 'credit'` means a credit CARD — the prompt maps VISA and
 * MASTERCARD onto it. `kind: 'credit'` means the money came back. A card
 * refund is BOTH; a card purchase is paymentType credit and kind purchase.
 *
 * Deriving one from the other is the bug this change removes, and it is an
 * easy one to reintroduce while tidying, because the two fields sit next to
 * each other and share a value. So the source is asserted, not just the
 * behaviour.
 */
import { readFileSync as readSrc } from 'node:fs';

const reader = readSrc('supabase/functions/server/job-financials.tsx', 'utf8');

test('THE READER NEVER DERIVES DIRECTION FROM THE TENDER LINE', () => {
  assert.match(
    reader, /kind: String\(parsed\.kind \|\| ""\)\.toLowerCase\(\) === "credit"/,
    'the receipt direction must come from `kind`',
  );
  assert.ok(
    !/kind:\s*[^\n]*paymentType/.test(reader),
    'kind must not be computed from paymentType — a card purchase is not a refund',
  );
  /* And the prompt has to say so, because the model is the one being asked. */
  assert.match(reader, /kind is WHICH WAY THE MONEY WENT, and it is NOT paymentType/);
});

test('direction defaults to purchase, on the receipt and on every line', () => {
  /*
   * The one field the reader does not leave null. A missing direction would
   * leave the form with nothing chosen; a purchase offered as a purchase is
   * the status quo, and the control is right there to correct a return.
   */
  const defaults = reader.match(/=== "credit" \? "credit" : "purchase"/g) || [];
  assert.ok(defaults.length >= 2, `expected a default for the receipt and for items, found ${defaults.length}`);
});

test('an exchange ticket is reported rather than flattened', () => {
  /*
   * One receipt can hold both. The form saves one record, so the screen has to
   * say what it saw instead of quietly filing the whole ticket as whichever
   * side the total landed on.
   */
  assert.match(reader, /A RECEIPT CAN BE BOTH/);
  const screen = readSrc('src/app/components/JobDetail.tsx', 'utf8');
  assert.match(screen, /bought and \$\{credits\.length\} returned/);
});

test('a reading never overwrites a direction somebody chose', () => {
  /*
   * `kind` always has a value, so "has the person chosen" cannot be read off a
   * blank the way the other fields are. Attaching a second photo must not undo
   * a correction just made.
   */
  const screen = readSrc('src/app/components/JobDetail.tsx', 'utf8');
  assert.match(screen, /kind: touchedKind \? cur\.kind :/);
  assert.match(screen, /setTouchedKind\(true\)/, 'choosing marks it chosen');
  assert.match(screen, /setTouchedKind\(false\)/, 'a fresh form forgets the choice');
});

/*
 * ─────────────────────────────────────────────────────────────────────────────
 * THE RATE COMES FROM THE PERSON
 * ─────────────────────────────────────────────────────────────────────────────
 *
 * Eric, 2026-12-08: *"i shouldnt have to add the eymployees rates that should
 * be brought in automatically"*. The rates were already on the records — all
 * three of his people carry a pay and a bill rate — but logging hours wrote
 * `employeeId: ''` and took the name as free text, so the entry was not linked
 * to anybody and the rate had to be typed.
 *
 * Two properties are worth holding still. The entry has to carry the person's
 * id, or it can never pick a rate up later either. And the hourly figure must
 * be resolved on the SERVER: `employeeRates` knows a salary is divided by
 * 2,080, and a browser working that out again is a second copy of a payroll
 * rule — the copy that misses a fix is the one that costs a job wrongly.
 */
test('AN HOURS ENTRY IS LINKED TO THE PERSON, not just named', () => {
  const hub = readSrc('src/app/pages/JobTrackingHub.tsx', 'utf8');
  assert.match(hub, /employeeId: hoursForm\.employeeId/, 'the entry must carry the id');
  assert.ok(
    !/employeeId: '',\s*\n\s*employeeName: hoursForm/.test(hub),
    'the empty employeeId is what made the rate untraceable',
  );
});

test('the COST rate is taken, and it is resolved server-side', () => {
  const hub = readSrc('src/app/pages/JobTrackingHub.tsx', 'utf8');
  /* cost, not bill: a job's labour is what it cost us. */
  assert.match(hub, /who\?\.rates\?\.cost/);
  assert.ok(!/who\?\.rates\?\.bill/.test(hub), 'the bill rate belongs where a customer is charged');

  const server = readSrc('supabase/functions/server/time-tracking.tsx', 'utf8');
  assert.match(server, /rates: \{ cost: hourlyCostRate\(emp\), bill: hourlyBillRate\(emp\) \}/);
  /* The browser must not re-derive the salary rule. */
  assert.ok(!/2080|2,080/.test(hub), 'the salary-to-hourly rule stays on the server');
});

test('somebody with no rate is offered, and does not get a zero', () => {
  /*
   * A rate of zero costs their labour at nothing, which understates the job
   * and overstates its margin — the fault `jobOutcome` exists to prevent. The
   * roster says "no rate set" and leaves the box alone.
   */
  const hub = readSrc('src/app/pages/JobTrackingHub.tsx', 'utf8');
  assert.match(hub, /no rate set/);
  assert.match(hub, /rates\?\.cost != null \? String\(who\.rates\.cost\) : hoursForm\.rate/);
});

test('losing the roster costs convenience, never the ability to log hours', () => {
  const hub = readSrc('src/app/pages/JobTrackingHub.tsx', 'utf8');
  assert.match(hub, /roster\.length > 0 \?/, 'the typed box is still there when the list is empty');
});
