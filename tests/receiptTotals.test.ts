/**
 * A TOTAL READ TOO HIGH, SAID WHILE THE PAPER IS STILL IN THEIR HAND.
 *
 * Eric, 2026-12-12: *"reciept scanned in higher that it really is"*. The reader
 * suggests the subtotal, the tax and the total, and all three land in the form
 * — so when the two printed lines do not make the total, one of them was
 * misread and the screen can say so before the figure is in a job's costs.
 *
 * A NOTE AND NEVER A REFUSAL. Real receipts carry deposits, rounding lines and
 * second taxes, so a form that refused to save anything that did not add up
 * would be wrong more often than the reader is. These tests pin that: a
 * disagreement returns a number to show, nothing else.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { printedLinesTotal, dateLooksMisread, receiptDay } from '../src/app/lib/receiptTotals.ts';

const root = join(import.meta.dirname, '..');
const read = (p: string) => readFileSync(join(root, p), 'utf8').split('\r\n').join('\n');

test('a total the printed lines do not make is reported', () => {
  /* The misread that started it: a decimal point in the wrong place. */
  assert.equal(printedLinesTotal(1740, 120, 18600), 1860);
  assert.equal(printedLinesTotal(100, 7.5, 1075), 107.5);
});

test('a total the lines do make says nothing', () => {
  assert.equal(printedLinesTotal(1740, 120, 1860), null);
  /* A cent of rounding is not a misread. */
  assert.equal(printedLinesTotal(100, 7.01, 107), null);
  assert.equal(printedLinesTotal(100, 0, 100), null);
});

test('nothing is claimed when a line was not captured', () => {
  /* The usual case: a faded till roll where only the total could be read. A
     reader that leaves a field blank must not produce a warning out of it. */
  assert.equal(printedLinesTotal(null, null, 1860), null);
  assert.equal(printedLinesTotal(1740, null, 1860), null);
  assert.equal(printedLinesTotal(undefined, 120, 1860), null);
  assert.equal(printedLinesTotal('', '', 1860), null);
  assert.equal(printedLinesTotal(0, 0, 1860), null);
  assert.equal(printedLinesTotal('rubbish', 'rubbish', 1860), null);
});

test('a credit is a magnitude here too', () => {
  /* Stored positive with its direction in `kind` — see lib/creditKind. A
     refund of 107.50 read against its own printed lines must not look like a
     mismatch of twice the money. */
  assert.equal(printedLinesTotal(100, 7.5, -107.5), null);
});

test('both screens read this one rule rather than their own arithmetic', () => {
  for (const file of ['src/app/components/JobReceiptRow.tsx', 'src/app/components/JobDetail.tsx']) {
    const src = read(file);
    assert.match(src, /printedLinesTotal/, `${file} does not check what the lines make`);
    assert.ok(
      !/subtotal\) \+ Number\(/.test(src),
      `${file} adds the printed lines itself instead of using the rule`,
    );
  }
  /* And it stays a note: the save path must not refuse on it. */
  const detail = read('src/app/components/JobDetail.tsx');
  const from = detail.indexOf('const saveReceipt');
  const save = from < 0 ? '' : detail.slice(from, from + 4000);
  assert.ok(
    !/printedLinesTotal/.test(save),
    'the check has become a gate on saving, which it must never be',
  );
});

/* ── the date, and the year the reader keeps inventing ──────────────────── */

test('a date six years out is flagged, and a late receipt is not', () => {
  const today = '2026-12-12';
  /* The three already in Michael's job. */
  assert.equal(dateLooksMisread('2020-12-08', today), true);
  assert.equal(dateLooksMisread('2012-08-26', today), true);
  assert.equal(dateLooksMisread('2023-12-03', today), true);
  /* This week, and a receipt turning up late. */
  assert.equal(dateLooksMisread('2026-12-07', today), false);
  assert.equal(dateLooksMisread('2025-06-30', today), false);
  /* Tomorrow is a timezone; next month is not. */
  assert.equal(dateLooksMisread('2026-12-13', today), false);
  assert.equal(dateLooksMisread('2027-02-01', today), true);
  /* Nothing to say about a field that is not a date. */
  assert.equal(dateLooksMisread('', today), false);
  assert.equal(dateLooksMisread(null, today), false);
});

test('the day is read off the string, never off a clock', () => {
  /* `new Date('2026-12-08').toLocaleDateString()` is 12/7/2026 in New
     Hampshire, which is how a receipt stored as the 8th was reported as the
     7th. There is no timezone in splitting a string. */
  assert.equal(receiptDay('2026-12-08'), '12/8/2026');
  assert.equal(receiptDay('2020-12-08'), '12/8/2020');
  assert.equal(receiptDay('2026-01-01T09:00:00Z'), '1/1/2026');
  assert.equal(receiptDay('not a date'), 'not a date');
  assert.equal(receiptDay(null), '');
});

test('the row shows the day and flags a misread year', () => {
  const row = read('src/app/components/JobReceiptRow.tsx');
  assert.match(row, /receiptDay\(p\.date\)/, 'the row is parsing the date with a clock again');
  assert.match(row, /dateLooksMisread\(p\.date/);
  assert.ok(
    !/new Date\(p\.date\)/.test(row),
    'new Date(p.date) is back, and it reports the wrong day west of Greenwich',
  );
});
