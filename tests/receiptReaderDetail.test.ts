/**
 * THE RECEIPT NUMBER SURVIVES, AND A CARD NUMBER STILL DOES NOT.
 *
 * Eric, 2026-12-12: *"can we make sure the scanning of the document gets all
 * the detail it hasnt been getting the invoice numbers of the reciepts"*.
 *
 * The model was reading them. The server was deleting them: the card-number
 * belt removed "any run of four or more digits" from every free-text field,
 * and a receipt number is a run of four or more digits. Michael's job carries
 * the evidence — three rows whose invoice number is `-`, `Z6---` and `13`.
 *
 * Both halves are pinned here, because loosening the belt is exactly the kind
 * of change that can quietly go too far: the card forms must still be removed.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { redactCardNumbers, receiptDate } from '../supabase/functions/server/receiptReading.ts';

const root = join(import.meta.dirname, '..');
const read = (p: string) => readFileSync(join(root, p), 'utf8').split('\r\n').join('\n');

test('a receipt number comes through exactly as printed', () => {
  /* The three from the live job, and the shapes suppliers actually print. */
  assert.equal(redactCardNumbers('11780'), '11780');
  assert.equal(redactCardNumbers('892720'), '892720');
  assert.equal(redactCardNumbers('Z6-4471'), 'Z6-4471');
  assert.equal(redactCardNumbers('INV 0029-4471'), 'INV 0029-4471');
  assert.equal(redactCardNumbers('SO#123456'), 'SO#123456');
  assert.equal(redactCardNumbers('0001234567'), '0001234567');
});

test('a lumber line keeps its sizes and its product codes', () => {
  /* `x` was in the old character class, so `2x4x8` was five characters of
     digits-and-x and went out with the card numbers. */
  assert.equal(redactCardNumbers('2x4x8 SPF STUD'), '2x4x8 SPF STUD');
  assert.equal(redactCardNumbers('5/4x6-16 DECK BOARD'), '5/4x6-16 DECK BOARD');
  assert.equal(redactCardNumbers('ABW66Z - PA66TZDP 6X6 POST ANCHOR'), 'ABW66Z - PA66TZDP 6X6 POST ANCHOR');
  assert.equal(redactCardNumbers('GRK DECK ELITE SCREW 9X3" 350PK'), 'GRK DECK ELITE SCREW 9X3" 350PK');
  /* A store or branch number is detail, not a card. */
  assert.equal(redactCardNumbers('ALSIDE SUPPLY 123'), 'ALSIDE SUPPLY 123');
  assert.equal(redactCardNumbers('Store #417'), 'Store #417');
});

test('a card number never comes through, masked or bare', () => {
  for (const [input, why] of [
    ['VISA **** 4242', 'masked groups'],
    ['xxxx-xxxx-xxxx-4242', 'x-masked PAN'],
    ['411111******1111', 'middle-masked PAN'],
    ['•••• 1881', 'bullet-masked PAN'],
    ['4111111111111111', 'bare 16-digit PAN'],
    ['4111 1111 1111 1111', 'bare PAN in groups'],
    ['378282246310005', 'bare 15-digit Amex'],
  ] as Array<[string, string]>) {
    const out = redactCardNumbers(input) || '';
    assert.ok(!/\d{4}/.test(out.replace(/\D/g, '').slice(-4)) || !/\d{10,}/.test(out.replace(/\D/g, '')),
      `${why}: ${out}`);
    assert.ok(!out.includes('4242') && !out.includes('1881') && !/\d{13,}/.test(out.replace(/[ -]/g, '')),
      `${why} survived as ${out}`);
  }
});

test('a field that is nothing but punctuation is no field', () => {
  /* What the old belt left behind, and what must never be stored again. */
  assert.equal(redactCardNumbers('-'), null);
  assert.equal(redactCardNumbers('Z6---'), 'Z6');
  assert.equal(redactCardNumbers('  '), null);
  assert.equal(redactCardNumbers(null), null);
  assert.equal(redactCardNumbers(undefined), null);
  assert.equal(redactCardNumbers('VISA 4111111111111111'), 'VISA');
});

test('the year the model invents is refused, not filed', () => {
  const today = '2026-12-12';
  /* The three in the live job. */
  assert.deepEqual(receiptDate('2020-12-08', today), { date: null, ignored: '2020-12-08' });
  assert.deepEqual(receiptDate('2012-08-26', today), { date: null, ignored: '2012-08-26' });
  /* Within two years is a receipt turning up late, not a misreading. */
  assert.deepEqual(receiptDate('2026-12-07', today), { date: '2026-12-07', ignored: null });
  assert.deepEqual(receiptDate('2025-03-04', today), { date: '2025-03-04', ignored: null });
  /* A till an hour ahead of this clock is not a misreading either. */
  assert.deepEqual(receiptDate('2026-12-13', today), { date: '2026-12-13', ignored: null });
  /* Next month is. */
  assert.deepEqual(receiptDate('2027-01-20', today), { date: null, ignored: '2027-01-20' });
  /* Rubbish is simply absent — there is nothing to report. */
  assert.deepEqual(receiptDate('last tuesday', today), { date: null, ignored: null });
  assert.deepEqual(receiptDate(null, today), { date: null, ignored: null });
});

test('the route reads these rules rather than keeping its own', () => {
  const route = read('supabase/functions/server/job-financials.tsx');
  assert.match(route, /import \{ redactCardNumbers, receiptDate \} from "\.\/receiptReading\.ts";/);
  assert.match(route, /const noCardDigits = redactCardNumbers;/);
  /* The old belt, which must not come back. */
  assert.ok(
    !/\[\\d\*x[^\]]*\]\{4,\}/.test(route),
    'the four-or-more-digits strip is back, and it eats receipt numbers',
  );
  /* Every free-text field still goes through the belt. */
  for (const field of ['vendor:', 'storeNumber:', 'invoiceNumber:', 'description:']) {
    const line = route.split('\n').find((l) => l.trim().startsWith(field)) || '';
    assert.match(line, /noCardDigits\(/, `${field} no longer passes through the card belt`);
  }
  /* And the prompt still asks for the number, and still says what today is. */
  assert.match(route, /invoiceNumber is THE NUMBER THAT IDENTIFIES THIS TICKET/);
  assert.match(route, /Today is \$\{new Date\(\)\.toISOString\(\)\.slice\(0, 10\)\}/);
});

test('a date the server refused is said on the screen', () => {
  const detail = read('src/app/components/JobDetail.tsx');
  assert.match(detail, /r\.dateIgnored/, 'a thrown-away date is silent, so the form looks like it read today');
});

test('a receipt number can be corrected on a row that lost one', () => {
  const row = read('src/app/components/JobReceiptRow.tsx');
  assert.match(row, /invoiceNumber: fix\.invoiceNumber\.trim\(\) \|\| undefined,/);
  assert.match(row, /placeholder="Receipt \/ invoice no\."/);
});

/* ── which model reads it ───────────────────────────────────────────────── */

test('the stronger model reads the receipt, with the cheaper one behind it', () => {
  const route = read('supabase/functions/server/job-financials.tsx');
  /* Eric, 2026-12-12: "yes use the stronger model for the scanning". */
  assert.match(route, /const MODELS = \["gpt-4\.1", "gpt-4\.1-mini"\] as const;/);
  /* The fallback exists because gpt-4o refuses vision outright on this
     account — a model being unavailable for vision has happened here. */
  assert.match(route, /if \(attempt\.ok\) \{ response = attempt; break; \}/);
  /* Every attempt is its own ledger row, and it names the model, or the
     dashboard shows one row that hides a retry. */
  assert.match(route, /operation: `read a receipt photo \(\$\{model\}\)`/);
  /* No hardcoded model left in the request body. */
  assert.ok(!/model: "gpt-4\.1-mini"/.test(route), 'the model is pinned in the body again');
  /* And both are priceable, or the spend ledger goes quiet about the one
     capability whose cost just went up. */
  const prices = read('supabase/functions/server/modelPricing.ts');
  assert.match(prices, /"gpt-4\.1":\s+\{ inputPerMTok: 2,/);
});
