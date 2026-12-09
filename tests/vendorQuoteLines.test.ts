/**
 * A vendor's quote may move what we PAY and must never move what we CHARGE.
 *
 * Eric, 2026-12-08: "when a quote is started and i edit i should be able to add
 * a venders quote to update materials pricing and the ai assistant should be
 * able to read it and update materials" — and, asked what a cost above the
 * quoted price should do to the customer's number: "take not for future".
 *
 * The first test below is the one that matters. Everything else in this feature
 * could be rebuilt; if `unitPrice` ever becomes writable from a vendor's PDF,
 * a customer sees our negotiated rate or a job gets priced off cost instead of
 * off the market, and nobody finds out until a margin is wrong.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  shapeReading, shapeMatches, buildProposals, preselect, varianceNotes,
  catalogueRows, materialLabel, CONFIDENT_MATCH, WILD_CHANGE,
  type QuoteMaterialRef, type MaterialCostProposal,
} from '../supabase/functions/server/vendorQuoteLines.ts';
import { readFileSync } from 'node:fs';

const MATERIALS: QuoteMaterialRef[] = [
  { id: 'm1', name: '2x10 pressure treated joist, 16ft', unit: 'each', quantity: 24, unitCost: 22.4, unitPrice: 31.5 },
  { id: 'm2', name: 'Joist hangers, LUS210', unit: 'each', quantity: 48, unitCost: 2.1, unitPrice: 3.4 },
  { id: 'm3', name: 'Composite decking, grey', unit: 'lin ft', quantity: 640, unitCost: 4.1, unitPrice: 6.2 },
];

/* ── THE RULE THE WHOLE FEATURE RESTS ON ─────────────────────────────────── */

test('A PROPOSAL CANNOT CARRY A CUSTOMER PRICE CHANGE', () => {
  const reading = shapeReading({
    vendor: 'Granite State Building Supply',
    lines: [{ description: 'SYP 2X10-16 PT GC', unitCost: 99.99, unit: 'each', readConfidence: 1 }],
  });
  const matches = shapeMatches(
    [{ ourMaterialId: 'm1', theirIndex: 0, confidence: 1, why: 'same size and treatment' }],
    MATERIALS,
  );
  const { proposals } = buildProposals(reading, MATERIALS, matches);
  const p = proposals[0];

  /* The vendor costs three times what the customer is being charged. Even then
     the only money this proposes to change is the cost. */
  assert.equal(p.proposedUnitCost, 99.99);
  assert.equal(p.unitPrice, 31.5, 'the quoted price is carried for comparison');
  assert.equal(p.costExceedsPrice, true);

  /* No field on a proposal may name a new customer price. Checked by shape
     rather than by value, because the danger is a field being ADDED later. */
  const fields = Object.keys(p);
  const priceWriters = fields.filter((f) => /^(proposedUnitPrice|newUnitPrice|unitPriceChange|price)$/.test(f));
  assert.deepEqual(priceWriters, [], `nothing may propose a customer price: found ${priceWriters.join(', ')}`);
});

test('A CUSTOMER PRICE IS NEVER DERIVED FROM A VENDOR COST', () => {
  /*
   * The source itself, because the threat is a FUTURE edit and no test of
   * today's return values can see one coming.
   *
   * `unitPrice` is legitimately assigned once, to read the quote's existing
   * price for comparison. What must never appear is a `unitPrice` taking its
   * value from anything this file learned from the vendor — a cost, a proposal,
   * a margin, a markup. That single line is the whole difference between
   * "a vendor quote updates what we pay" and "a vendor quote re-prices the
   * customer", and it would read as a one-word improvement.
   *
   * Comments are stripped first, so the prose above cannot satisfy or trip it.
   */
  const src = readFileSync(
    new URL('../supabase/functions/server/vendorQuoteLines.ts', import.meta.url),
    'utf8',
  ).replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '');

  const assignments = src.match(/unitPrice\s*[:=][^,;\n]*/g) || [];
  for (const line of assignments) {
    /* A type declaration, or the read of our own stored price. Nothing else. */
    const declared = /unitPrice\??\s*:\s*(number|null)/.test(line);
    const readsOurs = /material\??\.unitPrice|p\.unitPrice|unitPrice!/.test(line);
    const carries = /unitPrice[,:]\s*unitPrice\b/.test(line) || /^unitPrice,?$/.test(line.trim());
    assert.ok(
      declared || readsOurs || carries,
      `a customer price must not be derived here: "${line.trim()}"`,
    );
    assert.equal(
      /unitPrice\s*[:=][^,;\n]*(proposedUnitCost|unitCost|markup|margin|\*\s*1\.)/.test(line),
      false,
      `a customer price must never come from a cost: "${line.trim()}"`,
    );
  }
  assert.ok(assignments.length > 0, 'the guard is reading the file it thinks it is');
});

/* ── reading what they sent ──────────────────────────────────────────────── */

test('A LINE WITH NO PRICE IS DROPPED AND SAID, NEVER ZERO', () => {
  const reading = shapeReading({
    vendor: 'Beacon Supply',
    lines: [
      { description: 'Ice and water shield', unitCost: 0, readConfidence: 0.9 },
      { description: 'Drip edge, 10ft', unitCost: 12.5, readConfidence: 0.9 },
    ],
  });
  assert.equal(reading.lines.length, 1, 'the unpriced line is not a $0 material');
  assert.equal(reading.lines[0].description, 'Drip edge, 10ft');
  assert.ok(
    reading.notes.some((n) => n.includes('Ice and water shield')),
    'and it is named, because a dropped line is a cost that never reaches the quote',
  );
});

test('A LINE TOTAL AND A QUANTITY BECOME A UNIT COST', () => {
  /* The commonest shape on a supply-house quote: 12 pieces, $348.00, no
     per-piece figure printed. Dividing is arithmetic, so we do it. */
  const reading = shapeReading({
    vendor: 'Granite State',
    lines: [{ description: '2X10-16 PT', quantity: 12, lineTotal: 348, readConfidence: 1 }],
  });
  assert.equal(reading.lines[0].unitCost, 29);
});

test('AN EXPIRY THAT IS NOT A DATE IS NOT CARRIED', () => {
  assert.equal(shapeReading({ validUntil: '30 days' }).validUntil, undefined);
  assert.equal(shapeReading({ validUntil: '2027-01-15' }).validUntil, '2027-01-15');
});

/* ── matching ────────────────────────────────────────────────────────────── */

test('A MATCH NAMING A MATERIAL WE DO NOT HAVE IS REFUSED', () => {
  const matches = shapeMatches(
    [{ ourMaterialId: 'invented', theirIndex: 0, confidence: 1, why: '' }],
    MATERIALS,
  );
  assert.deepEqual(matches, [], 'money must not be written onto nothing');
});

test('ONE VENDOR LINE AND ONE MATERIAL ARE EACH CLAIMED ONCE', () => {
  const matches = shapeMatches([
    { ourMaterialId: 'm1', theirIndex: 0, confidence: 0.95, why: 'first' },
    /* the same vendor line again, onto a different material */
    { ourMaterialId: 'm2', theirIndex: 0, confidence: 0.6, why: 'second' },
    /* and the same material again, from a different vendor line */
    { ourMaterialId: 'm1', theirIndex: 1, confidence: 0.6, why: 'third' },
  ], MATERIALS);

  assert.equal(matches.length, 1);
  assert.equal(matches[0].why, 'first', 'the first, most confident match wins');
});

/* ── both directions reported ────────────────────────────────────────────── */

test('WHAT NOBODY PRICED AND WHAT NOBODY SCOPED BOTH COME BACK', () => {
  const reading = shapeReading({
    vendor: 'Granite State',
    lines: [
      { description: 'SYP 2X10-16 PT GC', unitCost: 24.1, unit: 'each', readConfidence: 1 },
      { description: 'Stair stringer bracket', unitCost: 8.95, unit: 'each', readConfidence: 1 },
    ],
  });
  const matches = shapeMatches(
    [{ ourMaterialId: 'm1', theirIndex: 0, confidence: 0.95, why: 'same' }],
    MATERIALS,
  );
  const set = buildProposals(reading, MATERIALS, matches);

  assert.deepEqual(set.newLineIndexes, [1], 'their unmatched line is offered, not dropped');
  assert.deepEqual(set.untouchedMaterialIds, ['m2', 'm3'], 'ours with nothing against them are named');
  assert.equal(set.proposals.length, 2);

  const brand = set.proposals[1];
  assert.equal(brand.materialId, null);
  assert.equal(brand.preselected, false, 'adding a line to a quote is never automatic');
});

/* ── pre-ticking, which is where the money is lost ───────────────────────── */

test('A CONFIDENT, SAME-UNIT, ORDINARY CHANGE ARRIVES TICKED', () => {
  const { preselected, holdReason } = preselect({
    isNew: false, confidence: 0.95, ourUnit: 'each', theirUnit: 'ea',
    currentUnitCost: 22.4, proposedUnitCost: 24.1,
  });
  assert.equal(preselected, true, '"ea" and "each" are the same unit');
  assert.equal(holdReason, undefined);
});

test('A UNIT MISMATCH IS NEVER PRE-TICKED', () => {
  /* The three-orders-of-magnitude mistake: a per-thousand-board-feet price
     applied to a material costed per piece. */
  const { preselected, holdReason } = preselect({
    isNew: false, confidence: 1, ourUnit: 'each', theirUnit: 'mbf',
    currentUnitCost: 22.4, proposedUnitCost: 1180,
  });
  assert.equal(preselected, false);
  assert.match(String(holdReason), /per mbf/);
});

test('A MISSING UNIT ON EITHER SIDE IS NOT A MISMATCH', () => {
  /* Most hand-written quotes omit the unit, and holding all of those back
     would make the feature useless. */
  assert.equal(preselect({
    isNew: false, confidence: 0.9, ourUnit: 'each', theirUnit: undefined,
    currentUnitCost: 22.4, proposedUnitCost: 23.9,
  }).preselected, true);
});

test('AN UNSURE MATCH SHOWS BUT DOES NOT TICK', () => {
  const unsure = CONFIDENT_MATCH - 0.01;
  assert.equal(preselect({
    isNew: false, confidence: unsure, ourUnit: 'each', theirUnit: 'each',
    currentUnitCost: 22.4, proposedUnitCost: 23,
  }).preselected, false);
});

test('A WILD SWING IN EITHER DIRECTION IS HELD BACK', () => {
  const up = preselect({
    isNew: false, confidence: 1, ourUnit: 'each', theirUnit: 'each',
    currentUnitCost: 22.4, proposedUnitCost: 22.4 * (1 + WILD_CHANGE) + 1,
  });
  assert.equal(up.preselected, false, 'a misread decimal point reads as a price rise');

  const down = preselect({
    isNew: false, confidence: 1, ourUnit: 'each', theirUnit: 'each',
    currentUnitCost: 22.4, proposedUnitCost: 22.4 / (1 + WILD_CHANGE) - 1,
  });
  assert.equal(down.preselected, false, 'and a bargain that good is usually a wrong line');
});

test('A BLURRED PHOTOGRAPH FLOORS A CONFIDENT MATCH', () => {
  const reading = shapeReading({
    vendor: 'Granite State',
    lines: [{ description: 'SYP 2X10-16 PT GC', unitCost: 24.1, unit: 'each', readConfidence: 0.4 }],
  });
  const matches = shapeMatches(
    [{ ourMaterialId: 'm1', theirIndex: 0, confidence: 1, why: 'certain' }],
    MATERIALS,
  );
  const { proposals } = buildProposals(reading, MATERIALS, matches);
  assert.ok(proposals[0].confidence < CONFIDENT_MATCH, 'reading badly caps matching well');
  assert.equal(proposals[0].preselected, false);
});

/* ── the arithmetic is ours, not the model's ─────────────────────────────── */

test('THE DELTA AND THE PERCENTAGE ARE COMPUTED HERE', () => {
  const reading = shapeReading({
    vendor: 'Granite State',
    /* The model is invited to lie about the difference; it is not consulted. */
    lines: [{ description: 'SYP 2X10-16 PT GC', unitCost: 28, unit: 'each', readConfidence: 1, delta: -999 }],
  });
  const matches = shapeMatches(
    [{ ourMaterialId: 'm1', theirIndex: 0, confidence: 0.95, why: '' }],
    MATERIALS,
  );
  const p = buildProposals(reading, MATERIALS, matches).proposals[0];
  assert.equal(p.currentUnitCost, 22.4);
  assert.equal(p.delta, 5.6);
  assert.equal(p.deltaPercent, 25);
});

/* ── the note for the future, which is Eric's answer ─────────────────────── */

test('A COST ABOVE THE QUOTED PRICE IS RECORDED AND NOT ACTED ON', () => {
  const accepted: MaterialCostProposal[] = [{
    materialId: 'm1', materialName: '2x10 pressure treated joist, 16ft',
    theirIndex: 0, theirDescription: 'SYP 2X10-16 PT GC', unit: 'each',
    currentUnitCost: 22.4, proposedUnitCost: 34.9, delta: 12.5, deltaPercent: 55.8,
    unitPrice: 31.5, costExceedsPrice: true, confidence: 0.95, why: '', preselected: false,
  }];
  const notes = varianceNotes(accepted, 'Granite State Building Supply');

  assert.equal(notes.length, 1);
  assert.equal(notes[0].quotedUnitPrice, 31.5, 'what the customer is still charged');
  assert.equal(notes[0].vendorUnitCost, 34.9);
  assert.equal(notes[0].marginPerUnit, -3.4, 'built at a loss, per unit, stated');
  assert.match(notes[0].note, /left alone/, 'the note says the price was not moved');
  assert.match(notes[0].note, /next time/, 'and that the fix is the next quote');
});

test('A COST THAT STILL LEAVES MARGIN PRODUCES NO NOTE', () => {
  const accepted: MaterialCostProposal[] = [{
    materialId: 'm1', materialName: 'joist', theirIndex: 0, theirDescription: 'SYP',
    currentUnitCost: 22.4, proposedUnitCost: 24.1, delta: 1.7, deltaPercent: 7.6,
    unitPrice: 31.5, costExceedsPrice: false, confidence: 0.95, why: '', preselected: true,
  }];
  assert.deepEqual(varianceNotes(accepted, 'Granite State'), []);
});

/* ── what persists for the next quote ────────────────────────────────────── */

test('ONLY LINES WITH A SKU REACH THE CATALOGUE', () => {
  const accepted: MaterialCostProposal[] = [
    {
      materialId: 'm1', materialName: 'joist', theirIndex: 0,
      theirDescription: 'SYP 2X10-16 PT GC', sku: 'SYP21016PT', unit: 'each',
      currentUnitCost: 22.4, proposedUnitCost: 24.1, delta: 1.7, deltaPercent: 7.6,
      unitPrice: 31.5, costExceedsPrice: false, confidence: 0.95, why: '', preselected: true,
    },
    {
      materialId: 'm2', materialName: 'hangers', theirIndex: 1,
      theirDescription: 'hand written line, no part number', unit: 'each',
      currentUnitCost: 2.1, proposedUnitCost: 2.3, delta: 0.2, deltaPercent: 9.5,
      unitPrice: 3.4, costExceedsPrice: false, confidence: 0.9, why: '', preselected: true,
    },
  ];
  const rows = catalogueRows(accepted);

  assert.equal(rows.length, 1, 'without a SKU a re-quote cannot update its own row');
  assert.equal(rows[0].sku, 'SYP21016PT');
  assert.equal(rows[0].price, 24.1, "the vendor's price, which is our cost");
  assert.equal(rows[0].line, 1, 'numbered so a rejection points at a row');
});

/* ── small things that have each broken something before ─────────────────── */

test('A MATERIAL NAMED ONLY IN ITS DESCRIPTION STILL HAS A NAME', () => {
  assert.equal(materialLabel({ id: 'x', description: 'Blocking between joists' }), 'Blocking between joists');
  assert.equal(materialLabel({ id: 'x' }), 'Material');
});

test('RUBBISH FROM THE MODEL IS A READING WITH NOTHING IN IT, NOT A THROW', () => {
  for (const junk of [null, undefined, 'a sentence', 42, [], { lines: 'no' }]) {
    const reading = shapeReading(junk);
    assert.deepEqual(reading.lines, []);
    assert.equal(reading.vendor, '');
  }
});
