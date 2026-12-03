/**
 * Turning a work request into a pipeline item.
 *
 * Eric, 2026-11-20: "the work request did not automativally generate a quote
 * and when i go into the project details i donthave an option to generate it
 * myself this needs to be fixed".
 *
 * Michael Saverse's request is the fixture, as stored: a design-intake shape
 * with snake_case fields, the form's default service type, no address, and a
 * description that is the only true thing on it.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  pipelineItemFrom, quoteIsSomebodysWork, draftQuoteFrom, itemNumberFor,
} from '../supabase/functions/server/pipelineHandoff.ts';

const NOW = '2026-11-20T18:00:00.000Z';

/** Michael's request, as `wr:wr_1795195448482_1wag8` holds it. */
const michael = (over: Record<string, unknown> = {}) => ({
  id: 'wr_1795195448482_1wag8',
  client_name: 'Michael Saverse',
  client_email: 'msaverse@yahoo.com',
  client_phone: '',
  description: 'Replace deck',
  serviceType: 'Full Home Renovation',
  project_type: 'residential',
  site_address: '',
  city: '',
  state: 'CA',
  status: 'pending',
  priority_level: 'standard',
  jobId: 'job_0576cada-9d7d-4f86-9796-e0ecc590778e',
  created_at: '2026-11-20T17:24:09.415Z',
  budget_range: { max: null, min: null, priority: 'quality' },
  ...over,
});

const draft = (over: Record<string, unknown> = {}) => ({
  workRequestId: 'wr_1795195448482_1wag8',
  generatedAt: NOW,
  confidence: 'medium',
  assumptions: ['Deck size assumed'],
  priceSummary: { confidence: 0.5 },
  quote: {
    materialItems: [{ name: 'Decking', quantity: 200, unitCost: 4.5, totalCost: 900 }],
    laborItems: [{ role: 'Carpenter', hours: 40, hourlyRate: 51.75, totalCost: 2070 }],
    processSteps: [{ title: 'Demolition', description: 'Remove existing deck' }],
    subtotals: { materials: 900, labor: 2070, tax: 0 },
    total: 3564,
  },
  ...over,
});

/* ── the item ────────────────────────────────────────────────────────────── */

test('a request becomes an item the pipeline board can read', () => {
  const item = pipelineItemFrom(michael(), draft(), null, NOW);
  assert.equal(item.id, 'wr_1795195448482_1wag8');
  assert.equal(item.stage, 'quote-draft');
  assert.equal(item.customerName, 'Michael Saverse');
  assert.equal(item.customerEmail, 'msaverse@yahoo.com');
  assert.equal(item.description, 'Replace deck');
  // No project name on the request, so the title is built from what there is.
  assert.equal(item.title, 'Full Home Renovation — Michael Saverse');
  // The job the work request already opened travels with it.
  assert.equal(item.jobId, 'job_0576cada-9d7d-4f86-9796-e0ecc590778e');
  assert.equal(item.workRequestId, 'wr_1795195448482_1wag8');
});

test('the estimated value comes from the quote, not from an empty budget', () => {
  // His budget_range is {max: null, min: null} — `Number(null)` is 0, and a 0
  // estimate on a real job is the absent-is-not-zero bug in another costume.
  const item = pipelineItemFrom(michael(), draft(), null, NOW);
  assert.equal(item.estimatedValue, 3564);
});

test('no quote draft yet is an item with no quote, not an item with a zero one', () => {
  const item = pipelineItemFrom(michael(), null, null, NOW);
  assert.equal(item.quote, undefined);
  assert.equal(item.estimatedValue, 0);
  // It still opens, which is the point — the board needs the row either way.
  assert.equal(item.customerName, 'Michael Saverse');
});

/* ── regenerating must not undo somebody's work ──────────────────────────── */

test('regenerating keeps the stage a person moved it to', () => {
  const existing = {
    id: 'wr_1795195448482_1wag8',
    itemNumber: 'WR-20261120-8218',
    stage: 'quote-sent',
    priority: 'high',
    assignedTo: 'eric@example.com',
  };
  const item = pipelineItemFrom(michael(), draft(), existing, NOW);
  assert.equal(item.stage, 'quote-sent', 'a regenerate must not drag it back to quote-draft');
  assert.equal(item.itemNumber, 'WR-20261120-8218', 'the number it was filed under is kept');
  assert.equal(item.assignedTo, 'eric@example.com', 'fields this does not derive survive');
  // And the new quote does land.
  assert.equal(item.quote.totalCost, 3564);
});

test('the item number is derived from the request, so it never renumbers', () => {
  assert.equal(itemNumberFor(michael()), 'WR-20261120-8218');
  assert.equal(itemNumberFor(michael()), itemNumberFor(michael()));
});

/* ── the draft quote ─────────────────────────────────────────────────────── */

test('no sequential quote number is minted for a draft', () => {
  const q = draftQuoteFrom(draft(), 'wr_1795195448482_1wag8', NOW);
  // `mintQuoteNumber` claims Q-2026-NNNN against a unique index. Burning one
  // on a draft nobody sends leaves a gap that reads as a deleted quote.
  assert.equal(q.number, undefined);
  // And it is not the browser's invented placeholder either.
  assert.notEqual(q.quoteNumber, 'Q-2026-001');
  assert.match(q.quoteNumber, /^QT-\d{8}-\d{4}$/);
});

test('an absent tax rate stays absent rather than becoming 8%', () => {
  const q = draftQuoteFrom(draft(), 'wr', NOW);
  // The browser copy hard-coded 0.08. `customerPricingOf` treats a recorded
  // rate as a decision, so a guessed one silently prices the job.
  assert.equal(q.taxRate, undefined);
});

test('a real tax rate from the estimator is kept', () => {
  const d = draft();
  (d.quote as any).taxRate = 0.0625;
  assert.equal(draftQuoteFrom(d, 'wr', NOW).taxRate, 0.0625);
});

test('the lines are carried across under the names the editor reads', () => {
  const q = draftQuoteFrom(draft(), 'wr', NOW);
  assert.equal(q.materials.length, 1);
  assert.equal(q.labor.length, 1);
  assert.equal(q.processSteps.length, 1);
  assert.equal(q.materialsSubtotal, 900);
  assert.equal(q.laborSubtotal, 2070);
  assert.equal(q.totalCost, 3564);
  // `total` and `totalCost` are written together: they are the pair that went
  // out of step on two live quotes and left one of them $3,064.43 wrong.
  assert.equal(q.total, q.totalCost);
});

test('a draft with no lines is still a usable record', () => {
  const q = draftQuoteFrom({ quote: {} }, 'wr', NOW);
  assert.deepEqual(q.materials, []);
  assert.deepEqual(q.labor, []);
  assert.equal(q.totalCost, 0);
  assert.equal(q.pricingBasis, 'estimator');
});

test('a missing work request id does not produce an item keyed on undefined', () => {
  // `pipeline.tsx:322` records that an item with no id becomes the key
  // `pipeline_undefined`.
  const item = pipelineItemFrom({ client_name: 'X' }, null, null, NOW);
  assert.equal(item.id, '');
});

/* ── who the quote is for ────────────────────────────────────────────────── */

/**
 * Eric, 2026-11-21: "yes fix the email".
 *
 * `draftQuoteFrom` built a quote with no customer on it at all — no name, no
 * email, no phone — while the pipeline ITEM wrapped around it carried all
 * three. So a drafted quote knew what the job was and not who it was for.
 *
 * That is not cosmetic. `customerQuoteView`, the discount resolver and the
 * plan-hours lookup all key on the quote's own email, so a plan discount or
 * an hour bank could never be found for a quote drafted this way, and a share
 * link would address nobody.
 *
 * Michael Saverse's quote is the live example: his request carries
 * msaverse@yahoo.com and his quote carried an empty string.
 */
const MICHAEL = {
  id: 'wr_1795195448482_1wag8',
  client_name: 'Michael Saverse',
  client_email: 'msaverse@yahoo.com',
  client_phone: '603-555-0101',
  site_address: '12 Probe Lane',
  serviceType: 'Full Home Renovation',
};

test('THE DRAFTED QUOTE CARRIES THE CUSTOMER', () => {
  const q = draftQuoteFrom(draft(), MICHAEL.id, NOW, MICHAEL);
  assert.equal(q.clientEmail, 'msaverse@yahoo.com');
  assert.equal(q.clientName, 'Michael Saverse');
  assert.equal(q.clientPhone, '603-555-0101');
  assert.equal(q.clientAddress, '12 Probe Lane');
});

test('it reads whichever spelling the request uses', () => {
  const camel = { id: 'wr', clientEmail: 'a@b.com', customerName: 'A B' };
  const snake = { id: 'wr', customer_email: 'c@d.com', customer_name: 'C D' };
  assert.equal(draftQuoteFrom(draft(), 'wr', NOW, camel).clientEmail, 'a@b.com');
  assert.equal(draftQuoteFrom(draft(), 'wr', NOW, camel).clientName, 'A B');
  assert.equal(draftQuoteFrom(draft(), 'wr', NOW, snake).clientEmail, 'c@d.com');
  assert.equal(draftQuoteFrom(draft(), 'wr', NOW, snake).clientName, 'C D');
});

test('a caller that passes no request still gets a quote', () => {
  // The quote matters more than the name on it.
  const q = draftQuoteFrom(draft(), 'wr', NOW);
  assert.equal(q.clientEmail, '');
  assert.ok(q.id);
});

test('the pipeline item and the quote inside it agree about the customer', () => {
  // They disagreeing is the whole bug: the item knew him, the quote did not.
  const item = pipelineItemFrom(MICHAEL, draft(), null, NOW);
  assert.equal(item.customerEmail, 'msaverse@yahoo.com');
  assert.equal(item.quote.clientEmail, item.customerEmail);
  assert.equal(item.quote.clientName, item.customerName);
});

/* ── a draft must never replace somebody's work ──────────────────────────── */

/**
 * ERIC'S MICHAEL QUOTE, 2026-11-30. "what happend to my micheal quote 52 k
 * its not in the quote editor i just sent it to him why is it gone?"
 *
 * `pipelineItemFrom` preferred a draft over `existing` unconditionally, and the
 * draft handed to it was the CACHED one from 2026-11-21 —
 * `quote_draft:wr_1795195448482_1wag8`, $21,917.88, six materials, no schedule.
 * It replaced Q-2026-0007: $53,545.47, twenty materials, seven labour lines,
 * four draws, eight process steps, status `sent`, emailed to the customer
 * minutes earlier.
 *
 * The `quote:` record was untouched so the work survived, and the pipeline copy
 * was restored from it. But the editor reads the pipeline copy, so to Eric the
 * quote had simply vanished — and a regeneration would have taken it again.
 */
const MICHAEL_SENT_QUOTE = {
  id: 'qt-wr_1795195448482_1wag8',
  number: 'Q-2026-0007',
  status: 'sent',
  totalCost: 53545.47,
  materials: new Array(20).fill({ name: 'm', quantity: 1, unitCost: 1 }),
  labor: new Array(7).fill({ role: 'l', hours: 1, hourlyRate: 1 }),
  paymentSchedule: [
    { id: 'd1', label: 'Deposit — 30%', amount: 17000, status: 'pending' },
    { id: 'd2', label: 'Back Porch Rebuild', amount: 20000, status: 'pending' },
  ],
};

const CACHED_DRAFT = {
  generatedAt: '2026-11-21T21:21:57.676Z',
  quote: { total: 21917.88, materials: [], labor: [], subtotals: {} },
};

test("A CACHED DRAFT DOES NOT REPLACE A SENT, NUMBERED QUOTE", () => {
  const item = pipelineItemFrom(MICHAEL, CACHED_DRAFT, { quote: MICHAEL_SENT_QUOTE }, '2026-11-30T18:00:00Z');
  assert.equal(item.quote.number, 'Q-2026-0007', 'the real quote must survive');
  assert.equal(item.quote.totalCost, 53545.47, 'not 21917.88');
  assert.equal(item.quote.materials.length, 20);
  assert.equal(item.quote.paymentSchedule.length, 2);
});

test('and the item still reports the real value, not the draft figure', () => {
  // `estimatedValue` feeds the board's cards; leaving the draft's number there
  // would show the job at less than half its price.
  const item = pipelineItemFrom(MICHAEL, CACHED_DRAFT, { quote: MICHAEL_SENT_QUOTE }, '2026-11-30T18:00:00Z');
  assert.equal(item.estimatedValue, 53545.47);
});

test('each signal alone is enough to refuse the draft', () => {
  const cases: Array<[string, any]> = [
    ['a minted number', { number: 'Q-2026-0009' }],
    ['status sent', { status: 'sent' }],
    ['status approved', { status: 'approved' }],
    ['status signed', { status: 'signed' }],
    ['a payment schedule', { paymentSchedule: [{ id: 'd1', amount: 100, status: 'pending' }] }],
    ['a paid draw', { paymentSchedule: [{ id: 'd1', amount: 100, status: 'paid' }] }],
    ['an approval decision', { approvalStatus: 'approved' }],
  ];
  for (const [why, quote] of cases) {
    const item = pipelineItemFrom(MICHAEL, CACHED_DRAFT, { quote }, 'now');
    assert.equal(item.quote, quote, `${why} should have refused the draft`);
    assert.ok(quoteIsSomebodysWork(quote), why);
  }
});

test('AN UNTOUCHED AUTO-DRAFT IS STILL REPLACED, which is the point of the route', () => {
  /*
   * `draftQuoteFrom` stamps `status: 'draft'` and `approvalStatus: 'pending'`
   * and mints no number. A quote in exactly that state is ours, not a person's,
   * so regenerating must still work — otherwise the "generate a quote" button
   * stops doing anything the first time it is pressed twice.
   */
  const ours = {
    id: 'qt-x', status: 'draft', approvalStatus: 'pending',
    totalCost: 1000, materials: [], labor: [],
  };
  assert.equal(quoteIsSomebodysWork(ours), false);
  const item = pipelineItemFrom(MICHAEL, CACHED_DRAFT, { quote: ours }, 'now');
  assert.equal(item.quote.totalCost, 21917.88, 'the fresh draft applies');
});

test('an empty slot is filled, as before', () => {
  const item = pipelineItemFrom(MICHAEL, CACHED_DRAFT, null, 'now');
  assert.equal(item.quote.totalCost, 21917.88);
  assert.equal(quoteIsSomebodysWork(null), false);
  assert.equal(quoteIsSomebodysWork(undefined), false);
});

test('with no draft at all, the existing quote is kept either way', () => {
  const item = pipelineItemFrom(MICHAEL, null, { quote: MICHAEL_SENT_QUOTE }, 'now');
  assert.equal(item.quote.number, 'Q-2026-0007');
});

test('a blank status or number does not count as work', () => {
  // Empty strings are what an unsaved form posts; they are not a decision.
  assert.equal(quoteIsSomebodysWork({ number: '', status: '', paymentSchedule: [] }), false);
  assert.equal(quoteIsSomebodysWork({ number: '   ' }), false);
});
