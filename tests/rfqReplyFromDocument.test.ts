/**
 * An RFQ reply read off a supplier's PDF, and what it must not quietly change.
 *
 * Eric, 2026-12-08, asked whether the vendor-quote reader should feed the RFQ
 * comparison: *"yes"*. Before this a reply was one hand-typed number per
 * supplier, so the table could say who was cheapest overall and nothing about
 * WHERE the difference was — which is the question that decides whether the
 * cheap quote is cheap or just missing a line.
 *
 * THE RULE WORTH A TEST
 *
 * `amount` stays the authority on what they quoted. It is not derived from the
 * line items and not reconciled against them. A supplier whose own lines do not
 * add up to their own printed total has given us a quote with a discrepancy in
 * it, and summing the lines would replace what they actually said with what we
 * think they meant — then award them on it.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const index = readFileSync('supabase/functions/server/index.tsx', 'utf8');
const tab = readFileSync('src/app/components/suppliers/SupplierRfqTab.tsx', 'utf8');
const reader = readFileSync('src/app/components/suppliers/RfqQuoteFromDocument.tsx', 'utf8');

const code = (src: string): string =>
  src.replace(/\/\*[\s\S]*?\*\//g, '').replace(/\{\/\*[\s\S]*?\*\/\}/g, '').replace(/^\s*\/\/.*$/gm, '');

/** The body of the RFQ quote route, which is where a reply is written. */
function quoteRoute(): string {
  const start = index.indexOf("supplier-rfqs/:id/quote");
  assert.ok(start > 0, 'the RFQ reply route has moved');
  const end = index.indexOf("supplier-rfqs/:id/award", start);
  assert.ok(end > start);
  return code(index.slice(start, end));
}

/* ── the authority on the figure ─────────────────────────────────────────── */

test("A SUPPLIER'S TOTAL IS NEVER REPLACED BY A SUM OF THEIR LINES", () => {
  const body = quoteRoute();

  /* `amount` comes from the request and from nowhere else. */
  assert.match(body, /const amount = Number\(body\.amount\)/);

  /* And nothing sums the lines into it. */
  assert.equal(
    /amount\s*=\s*[^;]*lines/.test(body),
    false,
    'amount must not be derived from the line items',
  );
  assert.equal(
    /lines[\s\S]{0,120}\.reduce\(/.test(body),
    false,
    'the lines must not be totalled here — a discrepancy is theirs to explain',
  );
});

test('A LINE WITH NO PRICE IS STORED AS NULL, NEVER AS ZERO', () => {
  const body = quoteRoute();
  /*
   * A zero would make the comparison table show a free material, which reads
   * as the cheapest line on the quote and is actually a gap in it.
   */
  assert.match(body, /unitCost:[\s\S]{0,140}>\s*0[\s\S]{0,80}:\s*null/);
  assert.match(body, /quantity:[\s\S]{0,140}>\s*0[\s\S]{0,60}:\s*null/);
});

test('A REPLY WITH NO DOCUMENT CARRIES NO lines FIELD AT ALL', () => {
  /*
   * Rather than an empty array, on both sides. The table decides whether to
   * offer the "N lines" control from the presence of the field, so an empty
   * array would advertise line items that are not there.
   */
  assert.match(quoteRoute(), /\.\.\.\(lines\.length \? \{ lines \} : \{\}\)/);
  assert.match(
    code(tab),
    /\.\.\.\(reading\?\.lines\?\.length \? \{ lines: reading\.lines \} : \{\}\)/,
    'a phoned-in price sends no lines',
  );
});

/* ── what the reader fills in, and what it must leave alone ─────────────── */

test('A TOTAL ALREADY TYPED OUTRANKS THE DOCUMENT', () => {
  /*
   * The receipt reader settled this rule in its own words — only what is still
   * empty — and it holds here for the same reason: a figure somebody typed is a
   * correction, and a correction beats a reading every time.
   */
  assert.match(
    code(tab),
    /amount:\s*prev\.amount \|\|/,
    'the reading fills the amount only when it is still blank',
  );
});

test('THE SUPPLIER IS PICKED BY A PERSON AND NEVER BY THE READING', () => {
  /*
   * A document prints the vendor's trading name; the form needs one of OUR
   * supplier records. Matching those by resemblance would file a quote against
   * the wrong company — and then award it.
   */
  const body = code(tab);
  assert.equal(
    /supplierId:\s*(r\.|reading)/.test(body),
    false,
    'the supplier id must not come from the reading',
  );
  assert.match(body, /value=\{quoteForm\.supplierId\}/, 'it stays a chosen field');
});

/* ── the reader reuses the path rather than building one ─────────────────── */

test('THE RFQ READER STORES THROUGH THE ROUTE THAT ALREADY STORES', () => {
  const body = code(reader);
  /*
   * No second bucket, no second record shape, no second guard. The RFQ's id
   * goes where a quote's id goes, because neither route cares what kind of
   * record the id names.
   */
  assert.match(body, /\/quotes\/\$\{encodeURIComponent\(rfqId\)\}\/attachments/);
  assert.match(body, /read-vendor-quote/);
});

test('THE RFQ READER ASKS FOR NO MATCHING, DELIBERATELY', () => {
  /*
   * An RFQ has no materials of ours to match against — we want their lines as
   * read, to set beside another supplier's. An empty list is what produces
   * that, and the route was changed to accept one rather than refuse it.
   */
  assert.match(code(reader), /materials:\s*\[\]/);

  const route = readFileSync('supabase/functions/server/quoteAttachments.ts', 'utf8');
  assert.equal(
    /Add the materials to the quote first/.test(code(route)),
    false,
    'that refusal belongs to the screen with the situation, not to the route',
  );
});

test('THE READER IS STILL BEHIND THE SAME GUARD AS EVERY OTHER CALLER', () => {
  /*
   * Worth asserting from this side too: a second caller is exactly when a guard
   * gets routed around, and this one reaches a supplier's pricing.
   */
  const body = code(reader);
  assert.match(body, /await authedHeaders\(\)/, 'the read call carries the session');
  assert.match(body, /session\?\.access_token/, 'and so does the upload');
  assert.equal(/publicAnonKey/.test(body), false, 'never the key in the bundle');
});
