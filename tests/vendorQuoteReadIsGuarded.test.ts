/**
 * The three ways this feature could leak or lie, held shut.
 *
 * A supplier's quote is commercial information: it is the rate Black Phoenix
 * negotiates, and Eric's standing instruction is *"i dont want my buisness to
 * be leaked out of this app"*. These are source-text assertions rather than
 * behaviour, because the things they protect cannot be exercised without a
 * live Supabase session and a real PDF — and a guard that is only checked by
 * hand is a guard that eventually is not.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const server = readFileSync('supabase/functions/server/quoteAttachments.ts', 'utf8');
const panel = readFileSync('src/app/components/quotes/QuoteAttachmentsPanel.tsx', 'utf8');
const reviewer = readFileSync('src/app/components/quotes/VendorQuotePrices.tsx', 'utf8');
const registry = readFileSync('supabase/functions/server/agentRegistry.ts', 'utf8');

/** Comments stripped, so prose explaining a rule cannot satisfy a test for it. */
const code = (src: string): string =>
  src.replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '');

/* ── the guard ───────────────────────────────────────────────────────────── */

test('EVERY VENDOR-QUOTE ROUTE REFUSES BEFORE IT DOES ANYTHING', () => {
  const body = code(server);

  /*
   * The three routes this feature added, each of which hands back or records
   * supplier pricing. `requireStaff` here is the ADMINISTRATOR tier, not the
   * broader staff set — the same guard the attachment lister uses, because a
   * reader laxer than the lister is a way around the lister.
   */
  for (const route of [
    'read-vendor-quote',
    'vendor-quote-accepted',
    'cost-variances',
  ]) {
    const at = body.indexOf(route);
    assert.ok(at > 0, `${route} is not in the file`);

    /* The handler's first act. Taken from the route string to the next 400
       characters, which comfortably covers the opening lines of each. */
    const opening = body.slice(at, at + 400);
    assert.match(
      opening,
      /await requireStaff\(c\)/,
      `${route} must refuse a non-administrator before anything else`,
    );
  }
});

test('THE READER NEVER TRUSTS THE STORED CONTENT TYPE', () => {
  const body = code(server);
  /*
   * The bytes decide, as everywhere else in this file. A record could carry any
   * `mimeType` — it is chosen at upload — and dispatching on it would let a
   * caller aim a PDF at the image block, or the reverse. `looksLikePdf` reads
   * the signature; `sniffPhoto` reads the image header.
   */
  assert.match(body, /const isPdf = looksLikePdf\(bytes\)/);
  assert.match(body, /sniffPhoto\(bytes\)/);
  assert.equal(
    /media_type:\s*record\.mimeType/.test(body),
    false,
    'the stored mime type must never reach the model request',
  );
});

/* ── the money rule, at every layer ─────────────────────────────────────── */

test('NO LAYER OF THIS FEATURE CAN WRITE A CUSTOMER PRICE', () => {
  /*
   * `vendorQuoteLines.test.ts` holds the pure module to this. Here it is the
   * other two layers: the route that answers, and the screen that applies.
   *
   * The reviewer READS `unitPrice` to show what the customer is charged beside
   * what the vendor costs, which is the comparison the whole screen is for.
   * What must not exist anywhere is a write.
   */
  for (const [name, src] of [['route', server], ['reviewer', reviewer]] as const) {
    const body = code(src);
    assert.equal(
      /unitPrice\s*=\s*[^=]/.test(body),
      false,
      `${name}: nothing may assign unitPrice`,
    );
    assert.equal(
      /unitPrice:\s*(p\.proposedUnitCost|take\.unitCost|proposedUnitCost)/.test(body),
      false,
      `${name}: a customer price must never be set from a vendor cost`,
    );
  }
});

test('THE ACCEPTED SHAPE CARRIES A COST AND NOT A PRICE', () => {
  /*
   * `AcceptedCost` is the only thing that crosses from the reviewer into the
   * editor's quote state. If a price field ever appears on it, the editor would
   * have one to apply — so the shape itself is the gate.
   */
  /*
   * It became a UNION on 2026-12-13, when a line on their quote that matched
   * nothing of ours stopped being a read-only list and could be added:
   *
   *   { materialId: string, ... }   change what that material costs us
   *   { materialId: null, ... }     add the line, at cost
   *
   * Both arms still carry `unitCost` and neither carries a price. A new line
   * needs none: the markup in `quoteCustomerPrice.ts` is a flat fraction of
   * direct cost, so the quote prices it the moment it is on there.
   */
  const shape = /export type AcceptedCost =([\s\S]*?)export interface/.exec(reviewer);
  assert.ok(shape, 'AcceptedCost is the contract and must stay declared here');
  const fields = shape![1];
  assert.equal((fields.match(/unitCost: number/g) || []).length, 2, 'both arms carry a cost');
  assert.equal(/unitPrice/.test(fields), false, 'a price must not cross this boundary');
  assert.match(fields, /materialId: null;/, 'a line to add has no material of ours');
});

/* ── the screen cannot offer what it cannot do ──────────────────────────── */

test('PRICING IS OFFERED ONLY WHERE IT CAN ACTUALLY BE APPLIED', () => {
  const body = code(panel);
  /*
   * `StartQuoteModal` mounts this same panel and passes NO `onApplyCosts`, so
   * the button is absent there rather than present and unable to work. That is
   * still the whole gate — but requiring materials as well was dropped on
   * 2026-12-13: it hid the control on exactly the quote that needs it, the one
   * where the supply house has priced a job nobody has itemised yet. The
   * reader has always returned unmatched lines, and they can now be added.
   */
  assert.match(body, /const canPrice = !!onApplyCosts;/);
  assert.ok(
    !/const canPrice = !!onApplyCosts && !!materials\?\.length/.test(body),
    'requiring existing materials hides the control on the quote that needs it',
  );
  /* And the button and the reviewer are both behind it. */
  const buttons = body.match(/canPrice &&/g) || [];
  assert.ok(buttons.length >= 2, 'both the button and the review panel sit behind canPrice');
});

test('A VIDEO IS NEVER OFFERED AS A PRICE LIST, ON EITHER SIDE', () => {
  assert.match(code(panel), /a\.kind !== 'video'/, 'the button skips video');
  assert.match(
    code(server),
    /record\.kind === "video"/,
    'and the route refuses it too, because the button is not the guard',
  );
});

/* ── declared, which is the debt this project already has ───────────────── */

test('THE AGENT IS DECLARED AND NOT DELEGABLE', () => {
  const at = registry.indexOf("agent: 'vendor-quote-reader'");
  assert.ok(at > 0, 'an agent that writes to the ledger must be declared');

  const entry = registry.slice(at, at + 1200);
  assert.match(entry, /state: 'live'/);
  assert.match(entry, /NOT delegable/, 'it reads what we pay; a model must not run it unattended');
  /* `delegable: true` would let Phoenix call it on its own. */
  assert.equal(/delegable:\s*true/.test(entry.split('},')[0]), false);
});

test('THE AGENT NAME IN THE ROUTE IS THE NAME THE KILL SWITCH KNOWS', () => {
  /*
   * The stop switch keys on the agent string passed to `recordedAnthropic`. A
   * typo there would produce an agent that logs spend under a name nothing can
   * stop and nothing counts — which is exactly how three agents came to be
   * undeclared in this codebase.
   */
  assert.match(code(server), /agent: "vendor-quote-reader"/);
  assert.match(registry, /agent: 'vendor-quote-reader'/);
});
