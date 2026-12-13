/**
 * THE MONEY PAGES DEGRADE INSTEAD OF THROWING.
 *
 * `tasks/found-not-fixed.md`, 2026-12-07: twenty-five pages threw rather than
 * degraded when the API handed them a shape they did not expect, and the entry
 * says to start with `estimates`, `invoice` and `pricing-and-packages` —
 * the first two are money documents and the third is where prices are made.
 *
 *   estimates / invoice      Cannot read properties of undefined (reading 'reduce')
 *   pricing-and-packages     Cannot read properties of undefined (reading 'fulfils')
 *
 * A real API does return the unexpected: a half-written draft with no lines, a
 * renamed field, an error body shaped like a list. These pages took the whole
 * screen down; now they show what they have.
 *
 * Pinned as source rules rather than rendered output because the throw was
 * never about rendering — it was about trusting a payload. The sweep that
 * found it is `npm run smoke -- --mobile --only estimates,invoice,pricing-and-packages`,
 * which installs a fixture answering every API GET with one generic body.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

const root = join(import.meta.dirname, '..');
const read = (p: string) => readFileSync(join(root, p), 'utf8').split('\r\n').join('\n');

const invoice = read('src/app/pages/InvoiceBuilder.tsx');
const pricing = read('src/app/components/PricingOverview.tsx');

test('a document arriving without its lines is still a document', () => {
  /* Shaped at the one door every server row comes through — twenty-nine
     places in this file read `.items`, so the fix belongs there. */
  assert.match(invoice, /items: Array\.isArray\(raw\?\.items\) \? raw\.items : \[\],/);
  assert.match(invoice, /taxRate: Number\(raw\?\.taxRate\) \|\| 0,/);
  assert.match(invoice, /data\.quotes\.map\(asInvoice\)/);
});

test('nothing reads .items without a guard any more', () => {
  /* The exact expression that threw: `inv.items.reduce` and
     `current?.items.reduce`, where the optional chain stops at the object and
     the property it reads is the undefined one. */
  assert.ok(
    !/\binv\.items\.reduce\(/.test(invoice),
    'an unguarded inv.items.reduce is back — that is the throw, verbatim',
  );
  assert.ok(
    !/current\?\.items\.reduce\(/.test(invoice),
    'current?.items.reduce only guards `current`, not `items`',
  );
});

test('one place works out what a document is worth', () => {
  /* The list row and the two summary figures each had their own copy of the
     arithmetic. The row's copy was also WRONG: `qty * rate` counts a credit
     line as money owed, so a document with a return on it listed higher than
     it totalled when opened. See `lib/creditKind`. */
  assert.match(invoice, /const total = docTotal\(inv\);/);
  assert.match(invoice, /\.reduce\(\(s, inv\) => s \+ docTotal\(inv\), 0\)/);
  assert.ok(
    !/a \+ i\.qty \* i\.rate/.test(invoice),
    'the list row is back to its own arithmetic, which ignores credits',
  );
});

test('a status this screen does not model still gets a chip', () => {
  /* `STATUS_CONFIG[inv.status].bg` on a document whose status is `pending` or
     `approved` — both of which other screens write — took the page down. */
  assert.match(invoice, /const statusChip = \(status: unknown\) =>/);
  assert.match(invoice, /const sc = statusChip\(inv\.status\);/);
  assert.ok(
    !/const sc = STATUS_CONFIG\[/.test(invoice),
    'the direct lookup is back, and an unknown status throws again',
  );
});

test('the readiness report is read as one, not cast as one', () => {
  /* `success: true` was taken as proof of the whole shape, and
     `fulfilment.live.fulfils` was read three lines later. */
  assert.match(pricing, /const verdict = \(v: any\)/);
  assert.match(pricing, /if \(!cancelled && body\?\.success && live && test\)/);
  assert.ok(
    !/setFulfilment\(body as Fulfilment\)/.test(pricing),
    'the body is being cast to Fulfilment again',
  );
  /* Still silent when the answer is not a readiness report — the rule this
     effect already followed for a failed request. */
  assert.match(pricing, /Silent by design\. See above\./);
});
