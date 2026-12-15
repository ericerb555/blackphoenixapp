/**
 * A SUPPLIER'S QUOTE CAN PUT LINES ON OURS, not just reprice what is there.
 *
 * Eric, 2026-12-13, on the Robyn Lessard gate job: *"why didnt the scan read
 * the materials and add the into the correct location in the materials section
 * with each line item?"*
 *
 * Three things were true at once, and this file pins the two that are code:
 *
 *   1. the reader only ever proposed COSTS for materials already on the quote;
 *      a line of theirs that matched nothing was listed under "add them to the
 *      materials by hand if they belong". On a gate job quoted before the
 *      supply house priced it, that is every line.
 *   2. the "Read" control was hidden unless the quote ALREADY had materials —
 *      so the case that needs it most had no button.
 *
 * (The third was that his upload never reached the server at all: no storage
 * object was created that day. That is not a thing a test can hold.)
 *
 * WHAT MUST NOT LOOSEN: a new line goes on AT COST and carries no customer
 * price. The markup in `quoteCustomerPrice.ts` is a flat fraction of direct
 * cost, so the quote's own overhead, profit and contingency price it — the
 * standing rules are that a customer never sees the rate we negotiate and that
 * our price comes from the market, not from our cost.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { buildProposals, shapeReading } from '../supabase/functions/server/vendorQuoteLines.ts';

const root = join(import.meta.dirname, '..');
const read = (p: string) => readFileSync(join(root, p), 'utf8').split('\r\n').join('\n');

const panel = read('src/app/components/quotes/VendorQuotePrices.tsx');
const attachments = read('src/app/components/quotes/QuoteAttachmentsPanel.tsx');
const editor = read('src/app/components/QuoteToContractEditor.tsx');

/* ── the server already proposes them; this is the half that was missing ─── */

test('a quote with no materials of its own still yields a line per item', () => {
  const reading = shapeReading({
    vendor: 'Hammond Lumber',
    lines: [
      { description: '4x4x8 PT POST', quantity: 2, unit: 'each', unitCost: 18.49, readConfidence: 0.9 },
      { description: 'GATE HARDWARE KIT', quantity: 1, unit: 'each', unitCost: 64.2, readConfidence: 0.9 },
    ],
  });
  const set = buildProposals(reading, [], []);
  assert.equal(set.proposals.length, 2, 'every line of theirs is a proposal');
  assert.deepEqual(set.newLineIndexes, [0, 1]);
  for (const p of set.proposals) {
    assert.equal(p.materialId, null, 'nothing to match against means every line is new');
    assert.equal(p.preselected, false, 'a new line is never pre-ticked');
  }
  assert.equal(set.proposals[0].proposedUnitCost, 18.49);
  assert.equal(set.proposals[0].quantity, 2);
});

/* ── the review screen ───────────────────────────────────────────────────── */

test('a line that matched nothing can be ticked', () => {
  /* It used to be a read-only list. The checkbox and the toggle are the fix. */
  assert.match(panel, /\{brandNew\.map\(\(p\) => \{/);
  assert.match(panel, /onChange=\{\(\) => toggle\(p\.theirIndex\)\}[\s\S]{0,200}accent-emerald-500/);
  assert.ok(
    !/Add them to the materials by hand if they belong/.test(panel),
    'the "do it by hand" text is back, which means the lines are unapplicable again',
  );
});

test('a ticked new line is handed over with everything needed to build it', () => {
  assert.match(panel, /materialId: null as null,/);
  assert.match(panel, /description: p\.theirDescription,/);
  assert.match(panel, /quantity: p\.quantity \?\? null,/);
  assert.match(panel, /unit: p\.unit \?\? null,/);
  /* And the accepted set is no longer filtered down to matched rows only. */
  assert.match(panel, /const accepted = proposals\.filter\(\(p\) => chosen\.has\(p\.theirIndex\)\);/);
  assert.ok(
    !/proposals\.filter\(\(p\) => p\.materialId && chosen\.has/.test(panel),
    'new lines are being filtered out of the accepted set again',
  );
});

/* ── the editor ──────────────────────────────────────────────────────────── */

test('the editor appends a new material at cost', () => {
  assert.match(editor, /const added: MaterialItem\[\] = accepted/);
  assert.match(editor, /materials: \[\.\.\.updated, \.\.\.added\]/);
  /* At cost, with the supplier stamped on it. */
  assert.match(editor, /totalCost: Math\.round\(quantity \* unitCost \* 100\) \/ 100,/);
  assert.match(editor, /\.\.\.\(a\.supplier \? \{ supplier: a\.supplier \} : \{\}\),/);
});

test('nothing here sets a customer price', () => {
  /* The one thing a reviewer should check has not loosened. A material's
     customer price is derived from cost by the quote's markup; a per-line
     price written here would either expose our rate or re-price off cost. */
  const from = editor.indexOf('const applyVendorCosts');
  const body = editor.slice(from, editor.indexOf('\n  };', from));
  assert.ok(!/unitPrice/.test(body), 'applyVendorCosts is setting a customer price');
  assert.ok(!/totalPrice/.test(body), 'applyVendorCosts is setting a customer price');
  /* And no markup arithmetic of its own — the word appears in the note above
     the function explaining why there is none, so this looks for the code. */
  assert.ok(!/\* \(1 \+/.test(body), 'applyVendorCosts is scaling a figure by a rate');
  assert.ok(!/applyMargins\(|markupOf\(|customerPricingOf\(/.test(body), 'applyVendorCosts is pricing');
});

test('a multi-phase quote says to set the phase rather than guessing one', () => {
  /* The payment schedule draws one invoice per phase, so an untagged line is
     spread across every phase by weight. One phase is unambiguous; several is
     a question for a person, not for this. */
  const from = editor.indexOf('const applyVendorCosts');
  const body = editor.slice(from, editor.indexOf('\n  };', from));
  assert.match(body, /const onlyPhase = phases\.length === 1 \? phases\[0\] : '';/);
  assert.match(body, /set the phase on the new lines/);
});

/* ── and the button exists on the quote that needs it ────────────────────── */

test('the read control no longer requires the quote to have materials first', () => {
  assert.match(attachments, /const canPrice = !!onApplyCosts;/);
  assert.ok(
    !/const canPrice = !!onApplyCosts && !!materials\?\.length;/.test(attachments),
    'the button is hidden again on a quote with no materials — the case that needs it',
  );
  /* And it says what it does, and that a document is welcome. */
  assert.match(attachments, /Read into materials/);
  /* The one button became two on 2026-12-14 — an iPhone hides a PDF behind
     its media action sheet, so the document picker is its own control. */
  assert.match(attachments, /Add photos or video/);
  assert.match(attachments, /Add a PDF/);
  /*
   * And the control is there whether or not the quote is being edited: reading
   * now TURNS EDITING ON rather than requiring it first. Eric, 2026-12-15,
   * after attaching one and seeing nothing: *"why havent you fixed it and
   * brought the line items into the materials quote section?"* — an invisible
   * precondition reads as a broken feature.
   */
  assert.match(attachments, /onBeforeRead\?\.\(\);/);
  assert.match(editor, /onBeforeRead=\{\(\) => \{/);
  assert.match(editor, /if \(!editMode\) setEditMode\(true\);/);
  assert.ok(
    !/onApplyCosts=\{editMode \? applyVendorCosts : undefined\}/.test(editor),
    'the apply path is edit-mode-only again, which hides the control that needs it',
  );
});

test('attaching a document starts the read, and the reviewer reads itself', () => {
  /* Three acts for one intention — attach, find Read, press Read again — and
     the first two were invisible. A PDF on a quote is a price list. */
  assert.match(attachments, /const doc = added\.find\(\(a\) => a\.kind === 'document'\);/);
  assert.match(attachments, /if \(doc && canPrice\) \{/);
  const reviewer = read('src/app/components/quotes/VendorQuotePrices.tsx');
  assert.match(reviewer, /const started = useRef\(false\);/);
  assert.match(reviewer, /void read\(\);/);
  /* Once, though: the read costs money and a double-invoked effect would
     spend it twice. */
  assert.match(reviewer, /if \(started\.current\) return;/);
});
